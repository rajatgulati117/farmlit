import { NextResponse } from 'next/server';
import { analyzeGroceryBill } from '@/vision';
import type { ImageInput } from '@/lib/sarvam';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      image?: ImageInput;
      coversDays?: number;
    };

    if (!body.image?.base64 || !body.image?.mimeType) {
      return NextResponse.json(
        { error: 'Bill image is required.' },
        { status: 400 }
      );
    }

    const result = await analyzeGroceryBill(body.image, {
      coversDays: body.coversDays ?? 7,
    });
    return NextResponse.json({ items: result.items });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Bill scan failed.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
