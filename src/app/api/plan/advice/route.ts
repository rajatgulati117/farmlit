import { NextResponse } from 'next/server';
import type { HouseholdConsumeProfile } from '@/types/contracts';
import { explainPlans, type PlannedFarmlet } from '@/planner';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      plans?: PlannedFarmlet[];
      household?: HouseholdConsumeProfile;
    };

    if (!body.plans?.length || !body.household) {
      return NextResponse.json(
        { error: 'Plans and household profile are required.' },
        { status: 400 }
      );
    }

    const explanation = await explainPlans(body.plans, body.household);
    return NextResponse.json({ explanation });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Plan advice failed.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
