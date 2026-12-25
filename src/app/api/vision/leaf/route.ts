import { NextResponse } from 'next/server';
import type { LanguagePreference } from '@/types/contracts';
import { diagnoseLeaf } from '@/vision';
import type { ImageInput } from '@/lib/sarvam';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      image?: ImageInput;
      cropId?: string;
      language?: LanguagePreference;
    };

    if (!body.image?.base64 || !body.image?.mimeType) {
      return NextResponse.json({ error: 'Leaf image is required.' }, { status: 400 });
    }

    const diagnosis = await diagnoseLeaf(
      body.image,
      body.cropId,
      body.language ?? 'hinglish'
    );
    return NextResponse.json({ diagnosis });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Leaf diagnosis failed.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
