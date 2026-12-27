import { NextResponse } from 'next/server';
import { hasSarvamKey, SARVAM_MODELS } from '@/lib/sarvam';
import type { LanguagePreference } from '@/types/contracts';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      question?: string;
      lessonTitle?: string;
      planTitle?: string;
      language?: LanguagePreference;
    };

    const question = body.question?.trim();
    if (!question) {
      return NextResponse.json({ error: 'Question is required.' }, { status: 400 });
    }

    const lang = body.language ?? 'hinglish';
    const langInstruction =
      lang === 'hi'
        ? 'Reply in simple natural Hindi (Devanagari script).'
        : lang === 'en'
          ? 'Reply in clear, friendly English.'
          : 'Reply in natural Indian Hinglish (English + simple Hindi words in Latin script).';

    if (!hasSarvamKey()) {
      return NextResponse.json({
        answer:
          'Great question! Keep your water pH around 6.0, ensure the pump runs on schedule, and top up plain water every 2–3 days in warm weather.',
      });
    }

    const res = await fetch('https://api.sarvam.ai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-subscription-key': process.env.SARVAM_API_KEY ?? '',
      },
      body: JSON.stringify({
        model: SARVAM_MODELS.dialogue,
        temperature: 0.3,
        max_tokens: 180,
        messages: [
          {
            role: 'system',
            content: `You are Carrot Coach, a warm, practical Indian balcony hydroponics teacher. Give a short, actionable answer (2-3 sentences max) for a beginner using a ${body.planTitle ?? 'balcony hydroponic'} setup. Current lesson: ${body.lessonTitle ?? 'Hydroponics Basics'}. ${langInstruction}`,
          },
          { role: 'user', content: question },
        ],
      }),
    });

    if (!res.ok) {
      throw new Error(`Sarvam API returned ${res.status}`);
    }

    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const answer =
      data.choices?.[0]?.message?.content?.trim() ??
      'Keep your water pH between 5.8 and 6.4 and check the tank level every few days.';

    return NextResponse.json({ answer });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Carrot Coach could not answer right now.',
      },
      { status: 500 }
    );
  }
}
