import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  askAboutPlan,
  type AskedBefore,
  type PlannedFarmlet,
  type PlannerHousehold,
} from '@/planner';

export const runtime = 'nodejs';

const MAX_QUESTIONS_PER_HOUR = 20;
const WINDOW_MS = 60 * 60 * 1000;
const userHits = new Map<string, number[]>();

function checkRateLimit(userId: string): { allowed: boolean; remaining: number } {
  const now = Date.now();
  const recent = (userHits.get(userId) ?? []).filter((ts) => now - ts < WINDOW_MS);
  if (recent.length >= MAX_QUESTIONS_PER_HOUR) {
    userHits.set(userId, recent);
    return { allowed: false, remaining: 0 };
  }
  recent.push(now);
  userHits.set(userId, recent);
  return { allowed: true, remaining: MAX_QUESTIONS_PER_HOUR - recent.length };
}

async function verifyUser(req: Request): Promise<string | null> {
  const authHeader = req.headers.get('authorization') ?? '';
  const token = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : '';
  if (!token) return null;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;

  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) return null;
  return data.user.id;
}

export async function POST(req: Request) {
  try {
    const userId = await verifyUser(req);
    if (!userId) {
      return NextResponse.json(
        { error: 'Please sign in to ask questions about your plan.' },
        { status: 401 }
      );
    }

    const limit = checkRateLimit(userId);
    if (!limit.allowed) {
      return NextResponse.json(
        {
          error:
            'You have reached the hourly question limit (20/hour). Please try again shortly.',
        },
        { status: 429 }
      );
    }

    const body = (await req.json()) as {
      question?: string;
      plan?: PlannedFarmlet;
      household?: PlannerHousehold;
      others?: PlannedFarmlet[];
      before?: AskedBefore[];
    };

    if (!body.question?.trim() || !body.plan || !body.household) {
      return NextResponse.json(
        { error: 'Missing question, plan, or household profile.' },
        { status: 400 }
      );
    }

    const reply = await askAboutPlan(
      body.question.trim(),
      body.plan,
      body.household,
      {
        others: body.others,
        before: (body.before ?? []).slice(-3),
      }
    );

    return NextResponse.json({
      ...reply,
      remainingQuestions: limit.remaining,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Could not answer your question right now.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
