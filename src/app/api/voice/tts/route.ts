import { NextResponse } from 'next/server';
import type { LanguagePreference } from '@/types/contracts';
import { speakLine } from '@/voice';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      text?: string;
      language?: LanguagePreference;
    };

    if (!body.text || !body.text.trim()) {
      return NextResponse.json({ error: 'Text is required.' }, { status: 400 });
    }

    const audioBase64 = await speakLine(body.text, body.language ?? 'hinglish');
    return NextResponse.json({ audioBase64 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'TTS failed.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
