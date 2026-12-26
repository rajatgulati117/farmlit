import { NextResponse } from 'next/server';
import type {
  BalconyProfile,
  FarmletPlan,
  HouseholdConsumeProfile,
} from '@/types/contracts';
import { chat, hasSarvamKey, SARVAM_MODELS } from '@/lib/sarvam';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      balcony?: BalconyProfile;
      plan?: FarmletPlan;
      household?: HouseholdConsumeProfile;
    };

    if (!body.balcony || !body.plan) {
      return NextResponse.json(
        { error: 'Balcony and plan are required.' },
        { status: 400 }
      );
    }

    const { balcony, plan, household } = body;
    const fallbackNote = `Your ${balcony.dimensionsFt.length}×${balcony.dimensionsFt.width} ft ${balcony.compassDirection}-facing balcony is styled with the ${plan.title}, utilizing ${balcony.avgDailySunHours} hrs of daily sun to cover ~${plan.coveragePercent}% of your household's growable greens and herbs while keeping a clean walkway.`;

    if (!hasSarvamKey()) {
      return NextResponse.json({ architecturalNote: fallbackNote });
    }

    try {
      const architecturalNote = await chat(
        [
          {
            role: 'system',
            content:
              'You are an architectural designer presenting a before/after balcony micro-farmlet render to an Indian homeowner. Write 2 crisp, evocative sentences describing how the system fits the balcony light, aesthetics, and daily savings. Plain text, no markdown.',
          },
          {
            role: 'user',
            content: JSON.stringify({
              balconyFt: balcony.dimensionsFt,
              direction: balcony.compassDirection,
              sunHours: balcony.avgDailySunHours,
              plan: plan.title,
              setupCostInr: plan.economics.setupCostInr,
              monthlyNetSavingsInr: plan.economics.monthlyNetSavingsInr,
              coveragePercent: plan.coveragePercent,
              householdSize: household?.householdSize ?? 4,
            }),
          },
        ],
        { model: SARVAM_MODELS.dialogue, maxTokens: 180, temperature: 0.5 }
      );

      return NextResponse.json({
        architecturalNote: architecturalNote || fallbackNote,
      });
    } catch {
      return NextResponse.json({ architecturalNote: fallbackNote });
    }
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Concept render brief failed.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
