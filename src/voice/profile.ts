/** Turns what was heard into the shared household profile. Pure, so the browser can use it. */
import type { HouseholdConsumeProfile } from '@/types/contracts';
import { CROP_EXTRAS, CROPS, isCropId } from '@/data/crops';
import { PURCHASES_PER_WEEK } from './lexicon';
import type { ConsumptionItem, HeardItem, InterviewState } from './types';

/** Used only at the end, for questions the user could not answer. */
const DEFAULTS = { householdSize: 3, experience: 'beginner', budget: 5000 } as const;

function toConsumption(item: HeardItem, householdSize: number): ConsumptionItem {
  const frequency = item.frequency ?? 'weekly';
  const crop = isCropId(item.cropId) ? CROPS[item.cropId] : undefined;
  const typical = isCropId(item.cropId) ? CROP_EXTRAS[item.cropId].typicalWeeklyGramsPerPerson * householdSize : 0;
  const weeklyGrams = Math.round(
    item.weeklyGrams ?? (item.gramsPerPurchase ? item.gramsPerPurchase * PURCHASES_PER_WEEK[frequency] : typical),
  );
  const price = item.priceInrPerKg ?? crop?.avgMarketPriceInrPerKg;
  const spend = item.weeklySpendInr ?? (price ? (weeklyGrams / 1000) * price : undefined);
  return {
    // null means "cannot grow". The cast goes once contracts.ts allows null.
    cropId: item.cropId as ConsumptionItem['cropId'],
    cropName: item.name,
    frequency,
    weeklyGrams,
    ...(spend !== undefined && { weeklySpendInr: Math.round(spend) }),
    ...(item.spokenQuantity && { spokenQuantity: item.spokenQuantity }),
    source: item.source,
  };
}

function summarise(profile: HouseholdConsumeProfile): string {
  const buys = profile.items.map((item) => item.cropName).join(', ') || 'no items named';
  return `Household of ${profile.householdSize}. Buys: ${buys}. Experience: ${profile.experienceLevel.replace('_', ' ')}. Setup budget ₹${profile.monthlyBudgetCapInr}.`;
}

/** What is known so far; every field is filled in once the interview is over. */
export function buildProfile(
  state: Pick<InterviewState, 'language' | 'items' | 'complete' | 'householdSize' | 'experience' | 'budget'>,
): Partial<HouseholdConsumeProfile> {
  const size = state.householdSize?.value ?? DEFAULTS.householdSize;
  const items = state.items.map((item) => toConsumption(item, size));
  if (state.complete) {
    const profile: HouseholdConsumeProfile = {
      householdSize: size,
      preferredLanguage: state.language,
      experienceLevel: state.experience?.value ?? DEFAULTS.experience,
      monthlyBudgetCapInr: state.budget?.value ?? DEFAULTS.budget,
      items,
      interviewComplete: true,
    };
    return { ...profile, transcriptSummary: summarise(profile) };
  }
  return {
    preferredLanguage: state.language,
    interviewComplete: false,
    ...(state.householdSize && { householdSize: size }),
    ...(state.experience && { experienceLevel: state.experience.value }),
    ...(state.budget && { monthlyBudgetCapInr: state.budget.value }),
    ...(items.length > 0 && { items }),
  };
}
