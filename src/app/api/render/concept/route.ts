import { NextResponse } from 'next/server';
import type {
  BalconyProfile,
  FarmletPlan,
  HouseholdConsumeProfile,
} from '@/types/contracts';
import { describeEquipment } from '@/components/three/equipment';
import { chat, hasSarvamKey, SARVAM_MODELS } from '@/lib/sarvam';

export const runtime = 'nodejs';

const DIRECTION_NAMES: Record<BalconyProfile['compassDirection'], string> = {
  N: 'north',
  NE: 'north-east',
  E: 'east',
  SE: 'south-east',
  S: 'south',
  SW: 'south-west',
  W: 'west',
  NW: 'north-west',
};

/** Written in code because the model sometimes called the setup cost a saving */
function describeMoney(plan: FarmletPlan): string {
  const rupees = (amount: number) => `₹${amount.toLocaleString('en-IN')}`;
  const { setupCostInr, monthlyNetSavingsInr: monthly } = plan.economics;
  const setup = `It costs ${rupees(setupCostInr)} to set up`;
  if (monthly > 0) return `${setup} and saves about ${rupees(monthly)} a month.`;
  if (monthly < 0) {
    return `${setup}, and about ${rupees(-monthly)} a month more to run than it saves.`;
  }
  return `${setup}, and as much to run as it saves.`;
}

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

    const { balcony, plan } = body;
    const moneySentence = describeMoney(plan);
    const fallbackNote = `Your ${balcony.dimensionsFt.length}×${balcony.dimensionsFt.width} ft ${balcony.compassDirection}-facing balcony has room for ${describeEquipment(plan)}, using ${balcony.avgDailySunHours} hrs of daily sun to cover ~${plan.coveragePercent}% of your household's growable greens and herbs while keeping a clean walkway. ${moneySentence}`;

    if (!hasSarvamKey()) {
      return NextResponse.json({ architecturalNote: fallbackNote });
    }

    try {
      const balconySentence = await chat(
        [
          {
            role: 'system',
            content:
              'You explain a balcony micro-farmlet plan to an Indian homeowner. Write exactly 1 short, plain sentence on how the equipment suits the balcony and its light. Use only the facts given. Do not describe the shape, size or features of the equipment, and do not add reasons. Do not mention money. Do not describe a picture. Plain text, no markdown.',
          },
          {
            role: 'user',
            content: [
              `Balcony: ${balcony.dimensionsFt.length} by ${balcony.dimensionsFt.width} ft, facing ${DIRECTION_NAMES[balcony.compassDirection]}, ${balcony.avgDailySunHours} hours of sun a day`,
              `Equipment: ${describeEquipment(plan)}`,
            ].join('\n'),
          },
        ],
        { model: SARVAM_MODELS.dialogue, maxTokens: 180, temperature: 0.5 }
      );

      return NextResponse.json({
        architecturalNote: balconySentence.trim()
          ? `${balconySentence.trim()} ${moneySentence}`
          : fallbackNote,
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
