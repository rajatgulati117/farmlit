import { NextResponse } from 'next/server';
import type { LanguagePreference } from '@/types/contracts';
import {
  handleAudioTurn,
  handleTurn,
  speakLine,
  startInterview,
  type ConsumptionItem,
  type InterviewState,
} from '@/voice';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    const contentType = req.headers.get('content-type') ?? '';

    if (contentType.includes('multipart/form-data')) {
      const form = await req.formData();
      const stateRaw = form.get('state');
      const audio = form.get('audio');
      const questionHeard = form.get('questionHeard') !== 'false';

      if (typeof stateRaw !== 'string' || !(audio instanceof Blob)) {
        return NextResponse.json(
          { error: 'Expected state JSON and audio file.' },
          { status: 400 }
        );
      }

      const state = JSON.parse(stateRaw) as InterviewState;
      const result = await handleAudioTurn(state, audio, { questionHeard });
      return NextResponse.json(result);
    }

    const body = (await req.json()) as
      | {
          action: 'start';
          language?: LanguagePreference;
          seedItems?: ConsumptionItem[];
        }
      | {
          action: 'turn';
          state: InterviewState;
          text: string;
          questionHeard?: boolean;
        };

    if (body.action === 'start') {
      const language = body.language ?? 'hinglish';
      const result = startInterview(language, body.seedItems ?? []);
      const audioBase64 = await speakLine(result.update.assistantText, language);
      return NextResponse.json({ ...result, audioBase64 });
    }

    if (body.action === 'turn') {
      const result = await handleTurn(body.state, body.text, {
        questionHeard: body.questionHeard ?? true,
      });
      const audioBase64 = await speakLine(
        result.update.assistantText,
        result.state.language
      );
      return NextResponse.json({ ...result, audioBase64 });
    }

    return NextResponse.json({ error: 'Invalid action.' }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Interview request failed.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
