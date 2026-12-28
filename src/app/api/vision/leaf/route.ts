import { NextResponse } from 'next/server';
import type {
  HydroSystemType,
  LanguagePreference,
  LeafDiagnosis,
} from '@/types/contracts';
import { diagnoseLeaf } from '@/vision';
import { hasSarvamKey, SARVAM_MODELS, type ImageInput } from '@/lib/sarvam';
import { fetchDiagnosticProtocols } from '@/lib/supabase/agronomy';

export const runtime = 'nodejs';

type LeafLocationClue = 'lower_older' | 'upper_new' | 'whole_plant' | 'unsure';

interface VisualObservation {
  photoQualityOk: boolean;
  photoQualityNote: string;
  detectedCrop: string;
  observedMarkers: string[];
  symptomTags: string[];
  leafAgeVisible: LeafLocationClue;
}

function extractJsonObject<T>(raw: string): T | null {
  const cleaned = raw
    .replace(/```json\s*/gi, '')
    .replace(/```/g, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}

async function callSarvamChat(body: Record<string, unknown>): Promise<string> {
  const res = await fetch('https://api.sarvam.ai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'api-subscription-key': process.env.SARVAM_API_KEY ?? '',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`Sarvam API returned ${res.status}`);
  }
  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  return data.choices?.[0]?.message?.content?.trim() ?? '';
}

/**
 * 3-Stage VLM + Metadata Fusion + Supabase Agronomy RAG Pipeline for Dr. Spinach:
 *  Stage 1: Gemma 4 VLM runs Photo Quality Gate & Visual Symptom Decomposition
 *  Stage 2: Supabase `agronomy_kb` retrieves verified hydroponic diagnostic protocols
 *  Stage 3: Sarvam 105B grounds the final diagnosis strictly in retrieved protocols + balcony metadata
 * Falls back cleanly to `diagnoseLeaf` from `src/vision` if any stage fails.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      image?: ImageInput;
      cropId?: string;
      language?: LanguagePreference;
      leafLocation?: LeafLocationClue;
      systemType?: HydroSystemType;
      avgDailySunHours?: number;
    };

    if (!body.image?.base64 || !body.image?.mimeType) {
      return NextResponse.json(
        { error: 'Leaf image is required.' },
        { status: 400 }
      );
    }

    const language: LanguagePreference = body.language ?? 'hinglish';
    const leafLocation: LeafLocationClue = body.leafLocation ?? 'unsure';

    if (!hasSarvamKey()) {
      const fallback = await diagnoseLeaf(body.image, body.cropId, language);
      return NextResponse.json({ diagnosis: fallback });
    }

    try {
      // STAGE 1: Visual Symptom Decomposition (Gemma 4 VLM — observations only!)
      const dataUrl = `data:${body.image.mimeType};base64,${body.image.base64}`;
      const obsRaw = await callSarvamChat({
        model: SARVAM_MODELS.photo,
        temperature: 0.1,
        max_tokens: 320,
        messages: [
          {
            role: 'system',
            content:
              'You are a careful hydroponic plant pathologist inspecting a balcony leaf photo. Do NOT diagnose a cure yet. Return ONLY valid JSON with keys: {"photoQualityOk": boolean, "photoQualityNote": string, "detectedCrop": string, "observedMarkers": string[] (2-4 short objective visual observations), "symptomTags": string[] (pick from: yellowing, lower_older, upper_new, uniform_yellow, interveinal, brown_tips, crispy_edges, drooping, wilting, white_spots, powder, curling, bugs, black_bottom, leggy, healthy), "leafAgeVisible": "lower_older"|"upper_new"|"whole_plant"|"unsure"}.',
          },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `Inspect this leaf photo. User hint: crop=${body.cropId ?? 'auto'}, leafLocation=${leafLocation}. List exact visual markers and whether the photo is clear enough to judge color and edges.`,
              },
              { type: 'image_url', image_url: { url: dataUrl } },
            ],
          },
        ],
      });

      const obs = extractJsonObject<VisualObservation>(obsRaw);
      if (!obs) {
        throw new Error('Could not parse VLM visual observations');
      }

      // Photo Quality Gate — reject dark/blurry photos honestly instead of guessing
      if (!obs.photoQualityOk) {
        const unclear: LeafDiagnosis = {
          cropId: body.cropId || obs.detectedCrop || undefined,
          status: 'unclear',
          confidenceLevel: 'low',
          observedMarkers: obs.observedMarkers?.length
            ? obs.observedMarkers
            : ['Photo is too blurry, dark, or far away to read leaf color accurately'],
          summary:
            obs.photoQualityNote ||
            'This photo is a bit too dark or blurry for a reliable leaf checkup.',
          probableCause: 'Camera focus or dim lighting hides true yellowing and edge details.',
          immediateAction:
            'Hold your phone 15–20 cm from a single affected leaf in bright daylight and snap a fresh close-up.',
          voiceScript:
            language === 'en'
              ? 'This photo is a bit blurry or dark. Please hold your phone about 15 centimeters from the leaf in bright daylight and try again.'
              : 'यह फोटो थोड़ी धुंधली या कम रोशनी में है। कृपया दिन की रोशनी में पत्ते के पास से एक साफ़ क्लोज़-अप फोटो लेकर दोबारा कोशिश करें।',
        };
        return NextResponse.json({ diagnosis: unclear });
      }

      // STAGE 2: Supabase Agronomy RAG Retrieval
      const retrievalTags = [
        ...(obs.symptomTags ?? []),
        ...(body.cropId ? [body.cropId] : []),
        ...(leafLocation !== 'unsure' ? [leafLocation] : []),
        ...(obs.leafAgeVisible && obs.leafAgeVisible !== 'unsure'
          ? [obs.leafAgeVisible]
          : []),
      ];
      const protocols = await fetchDiagnosticProtocols(retrievalTags, 4);

      const protocolContext = protocols
        .map(
          (p, i) =>
            `[Protocol ${i + 1}: ${p.title}]\n${p.content}`
        )
        .join('\n\n');

      const langGuide =
        language === 'hi'
          ? 'Write voiceScript in warm, simple Hindi (Devanagari).'
          : language === 'en'
            ? 'Write voiceScript in warm, clear English.'
            : 'Write voiceScript in natural Indian Hinglish (simple conversational Hindi+English in Latin script).';

      // STAGE 3: Grounded Diagnosis & Remedy (Sarvam 105B + Metadata Fusion)
      const diagRaw = await callSarvamChat({
        model: SARVAM_MODELS.dialogue,
        temperature: 0.2,
        max_tokens: 450,
        messages: [
          {
            role: 'system',
            content: `You are Dr. Spinach, Farmlit's Indian balcony hydroponic plant doctor.
You MUST ground your diagnosis strictly in the verified RAG protocols provided below. NEVER recommend harsh chemical pesticides — only food-safe kitchen/balcony fixes from the protocols.
Return ONLY valid JSON with exact keys:
{
  "cropId": string | null,
  "status": "healthy" | "nutrient_deficiency" | "light_stress" | "pest_or_rot" | "unclear",
  "confidenceLevel": "high" | "medium" | "low",
  "matchedProtocolTitle": string (exact title of the protocol you matched),
  "summary": string (1 crisp sentence),
  "probableCause": string (1-2 sentences citing balcony/system metadata when relevant),
  "immediateAction": string (clear 2-minute food-safe balcony fix),
  "followUpQuestion": string | null (ONLY if confidence is medium/low, ask 1 short clarifying question),
  "followUpDays": number (1 to 7),
  "voiceScript": string (2-3 spoken sentences for Bulbul TTS. ${langGuide})
}`,
          },
          {
            role: 'user',
            content: `VISUAL MARKERS FROM PHOTO:
- Detected crop: ${body.cropId || obs.detectedCrop || 'unknown'}
- Markers: ${(obs.observedMarkers ?? []).join('; ')}
- Leaf location clue: ${leafLocation !== 'unsure' ? leafLocation : obs.leafAgeVisible}

BALCONY & SYSTEM METADATA:
- Hydroponic system: ${body.systemType ?? 'balcony hydroponics'}
- Average daily sunlight: ${body.avgDailySunHours ? `${body.avgDailySunHours} hours/day` : 'unknown'}

VERIFIED HYDROPONIC RAG PROTOCOLS:
${protocolContext}`,
          },
        ],
      });

      const parsed = extractJsonObject<LeafDiagnosis>(diagRaw);
      if (!parsed || !parsed.summary || !parsed.immediateAction) {
        throw new Error('Could not parse grounded diagnosis JSON');
      }

      const diagnosis: LeafDiagnosis = {
        cropId: body.cropId || parsed.cropId || obs.detectedCrop || undefined,
        status: parsed.status ?? 'unclear',
        confidenceLevel: parsed.confidenceLevel ?? 'medium',
        observedMarkers: obs.observedMarkers ?? [],
        matchedProtocolTitle:
          parsed.matchedProtocolTitle ?? protocols[0]?.title,
        summary: parsed.summary,
        probableCause: parsed.probableCause,
        immediateAction: parsed.immediateAction,
        followUpQuestion: parsed.followUpQuestion || undefined,
        followUpDays: parsed.followUpDays ?? 3,
        voiceScript: parsed.voiceScript || parsed.immediateAction,
      };

      return NextResponse.json({ diagnosis });
    } catch {
      // Graceful fallback to Claude Code's direct vision helper if multi-stage fails
      const fallback = await diagnoseLeaf(body.image, body.cropId, language);
      return NextResponse.json({ diagnosis: fallback });
    }
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Leaf diagnosis failed.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
