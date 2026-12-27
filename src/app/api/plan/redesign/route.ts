import { NextResponse } from 'next/server';
import type { BalconyProfile, HouseholdConsumeProfile } from '@/types/contracts';
import {
  designFarmlet,
  interpretDesignRequest,
  type DesignConstraints,
} from '@/planner';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      prompt?: string;
      balcony?: BalconyProfile;
      household?: HouseholdConsumeProfile;
      current?: DesignConstraints;
    };

    if (!body.prompt?.trim() || !body.balcony || !body.household) {
      return NextResponse.json(
        { error: 'Missing prompt, balcony, or household profile.' },
        { status: 400 }
      );
    }

    const constraints = await interpretDesignRequest(
      body.prompt.trim(),
      body.balcony,
      body.household,
      body.current
    );

    const design = designFarmlet(body.balcony, body.household, constraints);

    return NextResponse.json({ constraints, design });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Could not redesign plan right now.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
