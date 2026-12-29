import { NEVER_PAYS_BACK_WEEKS, type PlannedFarmlet } from '@/planner';
import type { FarmletPlan } from '@/types/contracts';

type PlanLike = FarmletPlan | PlannedFarmlet;

function getRange(plan: PlanLike) {
  const maybe = plan as Partial<PlannedFarmlet>;
  if (maybe.savingsRange) return maybe.savingsRange;
  const e = plan.economics;
  return {
    monthlyNetInr: [e.monthlyNetSavingsInr, e.monthlyNetSavingsInr] as [number, number],
    annualNetInr: [e.annualNetSavingsInr, e.annualNetSavingsInr] as [number, number],
    paybackWeeks: [e.paybackWeeks, e.paybackWeeks] as [number, number],
  };
}

const fmt = (n: number) => `₹${Math.abs(Math.round(n)).toLocaleString('en-IN')}`;

export function formatMoneyRange(
  [low, high]: [number, number],
  suffix = '/mo'
): { text: string; tone: 'positive' | 'mixed' | 'negative' } {
  if (low < 0 && high > 0) {
    return {
      text: `Loses up to ${fmt(low)} or saves up to ${fmt(high)}${suffix}`,
      tone: 'mixed',
    };
  }
  if (high <= 0 && low < 0) {
    const a = Math.min(Math.abs(low), Math.abs(high));
    const b = Math.max(Math.abs(low), Math.abs(high));
    return {
      text: a === b ? `−${fmt(b)}${suffix}` : `Loses ${fmt(a)} to ${fmt(b)}${suffix}`,
      tone: 'negative',
    };
  }
  const a = Math.max(0, Math.round(low));
  const b = Math.max(a, Math.round(high));
  if (a === b) {
    return { text: `+${fmt(a)}${suffix}`, tone: 'positive' };
  }
  return { text: `${fmt(a)} to ${fmt(b)}${suffix}`, tone: 'positive' };
}

export function formatMonthlySavingsRange(plan: PlanLike) {
  return formatMoneyRange(getRange(plan).monthlyNetInr, '/mo');
}

export function formatAnnualSavingsRange(plan: PlanLike) {
  return formatMoneyRange(getRange(plan).annualNetInr, '/yr');
}

export function formatPaybackRange(plan: PlanLike): string {
  const [soonest, latest] = getRange(plan).paybackWeeks;
  if (soonest >= NEVER_PAYS_BACK_WEEKS) return 'Does not pay back';
  if (latest >= NEVER_PAYS_BACK_WEEKS) {
    return `${soonest} wks+ (may not pay back)`;
  }
  if (soonest === latest) return `${soonest} wks`;
  return `${soonest}–${latest} wks`;
}
