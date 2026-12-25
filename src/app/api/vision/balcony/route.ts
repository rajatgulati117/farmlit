import { NextResponse } from 'next/server';
import { analyzeBalcony, NotABalconyError, type BalconyMetadata } from '@/vision';
import type { ImageInput } from '@/lib/sarvam';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      images?: ImageInput[];
      metadata?: BalconyMetadata;
    };

    if (!body.images?.length || !body.metadata?.compassDirection) {
      return NextResponse.json(
        { error: 'At least one balcony image and compassDirection are required.' },
        { status: 400 }
      );
    }

    const balcony = await analyzeBalcony(body.images, body.metadata);
    return NextResponse.json({ balcony });
  } catch (error) {
    if (error instanceof NotABalconyError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    const message = error instanceof Error ? error.message : 'Balcony scan failed.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
