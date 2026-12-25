/** Leaf doctor: Gemma 4 looks at the leaf, Sarvam-105B says it in the family's language. */
import type { LanguagePreference, LeafDiagnosis } from '@/types/contracts';
import { CROPS, isCropId } from '@/data/crops';
import { chat, chatJson, imageContent, SARVAM_MODELS, type ImageInput, type JsonSchema } from '@/lib/sarvam';

const STATUSES: LeafDiagnosis['status'][] = ['healthy', 'nutrient_deficiency', 'light_stress', 'pest_or_rot', 'unclear'];

const SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    isPlant: { type: 'boolean' },
    confidence: { type: 'number' },
    status: { type: 'string', enum: STATUSES },
    summary: { type: 'string' },
    probableCause: { type: 'string' },
    immediateAction: { type: 'string' },
  },
  required: ['isPlant', 'confidence', 'status', 'summary', 'probableCause', 'immediateAction'],
  additionalProperties: false,
};

export type RawLeaf = Omit<LeafDiagnosis, 'cropId' | 'voiceScript'> & { isPlant: boolean; confidence: number };

const UNCLEAR: Omit<LeafDiagnosis, 'cropId' | 'voiceScript'> = {
  status: 'unclear',
  summary: 'The photo is not clear enough to diagnose.',
  probableCause: 'Blur, low light, or no leaf in view.',
  immediateAction: 'Take a close, well-lit photo of one affected leaf, then check the water pH while you wait.',
};

const FALLBACK_SCRIPT: Record<Exclude<LanguagePreference, 'en'>, Record<LeafDiagnosis['status'], string>> = {
  hi: {
    healthy: 'आपका पौधा स्वस्थ दिख रहा है। ऐसे ही देखभाल करते रहिए।',
    nutrient_deficiency: 'पौधे में पोषण की कमी लग रही है। पहले पानी का pH जाँचिए, फिर पोषक घोल।',
    light_stress: 'पौधे को रोशनी की परेशानी लग रही है। उसकी जगह बदलकर देखिए।',
    pest_or_rot: 'कीड़े या सड़न के निशान लग रहे हैं। खराब पत्ते हटाइए और जड़ें देखिए।',
    unclear: 'फ़ोटो साफ़ नहीं है। अच्छी रोशनी में एक पत्ते की पास से फ़ोटो लीजिए।',
  },
  hinglish: {
    healthy: 'आपका plant healthy दिख रहा है। ऐसे ही care करते रहिए।',
    nutrient_deficiency: 'Plant में nutrients की कमी लग रही है। पहले पानी का pH check कीजिए, फिर nutrient solution।',
    light_stress: 'Plant को light की problem लग रही है। उसकी जगह change करके देखिए।',
    pest_or_rot: 'Pest या rot के निशान लग रहे हैं। खराब पत्ते हटाइए और roots check कीजिए।',
    unclear: 'Photo clear नहीं है। अच्छी light में एक पत्ते की close-up photo लीजिए।',
  },
};

/** A low-confidence guess is worse than asking for a better photo. */
export const settleDiagnosis = (raw: RawLeaf): Omit<LeafDiagnosis, 'cropId' | 'voiceScript'> =>
  !raw.isPlant || !STATUSES.includes(raw.status) || raw.status === 'unclear' || !(raw.confidence >= 0.4)
    ? UNCLEAR
    : { status: raw.status, summary: raw.summary, probableCause: raw.probableCause, immediateAction: raw.immediateAction };

async function voiceScript(diagnosis: Omit<LeafDiagnosis, 'cropId' | 'voiceScript'>, language: LanguagePreference): Promise<string> {
  const english = `${diagnosis.summary} ${diagnosis.immediateAction}`;
  if (language === 'en') return english;
  if (diagnosis.status === 'unclear') return FALLBACK_SCRIPT[language].unclear;
  const style = language === 'hi' ? 'simple spoken Hindi in Devanagari' : 'everyday Hinglish, with Hindi words in Devanagari and English words in Latin script';
  try {
    return await chat([
      { role: 'system', content: `Rewrite this plant advice in ${style}, in 2 short sentences to be read aloud. Keep every number. Add nothing new. No markdown.` },
      { role: 'user', content: english },
    ], { maxTokens: 400 });
  } catch (error) {
    console.warn('[vision] using a template voice script:', error);
    return FALLBACK_SCRIPT[language][diagnosis.status];
  }
}

/** Throws SarvamError if the photo cannot be analysed at all; ask the user to retry. */
export async function diagnoseLeaf(
  image: ImageInput, cropId?: string, language: LanguagePreference = 'hinglish',
): Promise<LeafDiagnosis> {
  const crop = isCropId(cropId) ? CROPS[cropId] : undefined;
  const raw = await chatJson<RawLeaf>(
    [{
      role: 'user',
      content: imageContent(`You are a hydroponics plant doctor. ${crop ? `This is ${crop.name}, grown in water at pH ${crop.phRange.join('-')} and EC ${crop.ecRange.join('-')} mS/cm.` : 'This is a home hydroponic plant.'}
Look at the leaf and pick the single most likely status. Base it only on what is visible: old leaves yellowing first suggests nitrogen or magnesium; new leaves yellowing with green veins suggests iron, usually from high pH; brown crisp edges suggest strong solution or calcium; pale leggy growth suggests low light; bleached patches suggest harsh sun; spots, webs, insects or slime suggest pest or rot.
summary: what you see. probableCause: the likely reason, including pH if relevant. immediateAction: one or two safe steps to do today, checking pH before adding nutrients. Never suggest chemical pesticides; this is food. One sentence each, plain English.
confidence: 0 to 1. Use below 0.4 if the photo is blurry or ambiguous.`, [image]),
    }],
    { name: 'leaf_diagnosis', schema: SCHEMA },
    { model: SARVAM_MODELS.photo, temperature: 0.1, timeoutMs: 45_000, retries: 1 },
  );
  const diagnosis = settleDiagnosis(raw);
  return { ...(crop && { cropId: crop.id }), ...diagnosis, voiceScript: await voiceScript(diagnosis, language) };
}
