/** Sarvam-105B explains the plans in the family's language. The maths stays in plans.ts. */
import type { HouseholdConsumeProfile } from '@/types/contracts';
import { chat, SARVAM_MODELS } from '@/lib/sarvam';
import { NEVER_PAYS_BACK_WEEKS } from './plans';
import type { PlannedFarmlet, PlannerHousehold } from './types';

const LANGUAGE = {
  en: 'simple Indian English',
  hi: 'simple spoken Hindi in Devanagari',
  hinglish: 'everyday Hinglish, with Hindi words in Devanagari and English words in Latin script',
};

/**
 * Narrows by budget, then by the time they have, then steers first-timers away
 * from NFT, whose plants wilt within hours if the pump stops. A step that would
 * rule out everything is skipped. Best payback wins among what is left.
 */
export function recommendPlan(plans: PlannedFarmlet[], consume: PlannerHousehold): PlannedFarmlet | undefined {
  const { monthlyBudgetCapInr: budget, careMinutesPerDay: minutes, experienceLevel } = consume;
  const rules: ((plan: PlannedFarmlet) => boolean)[] = [
    (plan) => !budget || plan.economics.setupCostInr <= budget,
    (plan) => !minutes || plan.careMinutesPerDay <= minutes,
    (plan) => experienceLevel !== 'beginner' || plan.primarySystem !== 'nft',
  ];
  const choices = rules.reduce((left, rule) => {
    const kept = left.filter(rule);
    return kept.length ? kept : left;
  }, plans);
  return [...choices].sort(
    (a, b) => a.economics.paybackWeeks - b.economics.paybackWeeks || a.economics.setupCostInr - b.economics.setupCostInr,
  )[0];
}

function fallback(plan: PlannedFarmlet, language: HouseholdConsumeProfile['preferredLanguage']): string {
  const { setupCostInr: cost, monthlyNetSavingsInr: saves } = plan.economics;
  if (language === 'en') return `I suggest the ${plan.title}. Setup is about ${cost} rupees, and it could save about ${Math.max(0, saves)} rupees a month.`;
  if (language === 'hi') return `मेरा सुझाव है ${plan.title}। लगाने का खर्च लगभग ${cost} रुपये है, और हर महीने लगभग ${Math.max(0, saves)} रुपये बच सकते हैं।`;
  return `मेरा suggestion है ${plan.title}। Setup लगभग ${cost} रुपये का है, और हर महीने लगभग ${Math.max(0, saves)} रुपये save हो सकते हैं।`;
}

/** A short spoken recommendation. Falls back to a template if Sarvam is unavailable. */
export async function explainPlans(plans: PlannedFarmlet[], consume: PlannerHousehold): Promise<string> {
  const pick = recommendPlan(plans, consume);
  if (!pick) return '';
  const facts = plans.map(({ title, economics: e, coveragePercent, careMinutesPerDay, warnings }) => ({
    title, setupInr: e.setupCostInr, netSavingInrPerMonth: e.monthlyNetSavingsInr,
    paybackWeeks: e.paybackWeeks === NEVER_PAYS_BACK_WEEKS ? 'does not pay back' : e.paybackWeeks,
    coveragePercent, careMinutesPerDay, warnings,
  }));
  try {
    return await chat([
      {
        role: 'system',
        content: `You advise an Indian family on balcony hydroponics. Reply in ${LANGUAGE[consume.preferredLanguage]}, 3 short sentences, to be read aloud. Use only the numbers given, call them estimates, and mention the most important warning. No markdown.`,
      },
      { role: 'user', content: JSON.stringify({ recommended: pick.title, plans: facts, household: { size: consume.householdSize, experience: consume.experienceLevel, budgetInr: consume.monthlyBudgetCapInr, caretaker: consume.caretaker, minutesPerDay: consume.careMinutesPerDay } }) },
    ], { model: SARVAM_MODELS.reasoning, maxTokens: 3000, temperature: 0.4 });
  } catch (error) {
    console.warn('[planner] using the template explanation:', error);
    return fallback(pick, consume.preferredLanguage);
  }
}
