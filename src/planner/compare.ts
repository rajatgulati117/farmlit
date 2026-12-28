/** Sets the fullest plan beside the one that saves the most, and says plainly when there is no such choice. */
import type { PlannedFarmlet, SavingsRange } from './types';

/** A page left open while the app is updated still holds plans without a range, so those give their one estimate. */
export function rangeOf({ savingsRange, economics: e }: PlannedFarmlet): SavingsRange {
  const both = (value: number): [number, number] => [value, value];
  return savingsRange ?? { monthlyNetInr: both(e.monthlyNetSavingsInr), annualNetInr: both(e.annualNetSavingsInr), paybackWeeks: both(e.paybackWeeks) };
}

export interface SavingsComparison {
  fullest: PlannedFarmlet;
  /** Missing when the fullest plan already saves the most, or when nothing saves */
  saver?: PlannedFarmlet;
  /** One or two sentences to show under the two plans, or in place of the second one */
  note: string;
}

const inr = (amount: number): string => `₹${Math.abs(amount).toLocaleString('en-IN')}`;

const span = (from: number, to: number): string => (from === to ? `about ${inr(to)}` : from === 0 ? `up to ${inr(to)}` : `about ${inr(from)} to ${inr(to)}`);

/** "could save about ₹50 to ₹350 a month", or the loss in the same form */
function result([low, high]: [number, number]): string {
  if (low >= 0) return `could save ${span(low, high)} a month`;
  if (high <= 0) return `costs ${span(-high || 0, -low)} a month more to run than it saves`;
  return `could save up to ${inr(high)} in a good month, or cost up to ${inr(low)} more than it saves in a poor one`;
}

/** Works on the plans the app already holds. Null when no plan was made to fill the space, such as over budget. */
export function compareSavings(plans: PlannedFarmlet[]): SavingsComparison | null {
  const fullest = plans.find(({ goal }) => goal === 'most_plants');
  if (!fullest) return null;
  const net = (plan: PlannedFarmlet) => plan.economics.monthlyNetSavingsInr;
  const saver = plans.reduce((best, plan) => (net(plan) > net(best) ? plan : best), fullest);
  const range = (plan: PlannedFarmlet) => result(rangeOf(plan).monthlyNetInr);
  if (saver !== fullest && net(saver) > 0) {
    return {
      fullest, saver,
      note: `${fullest.title} holds ${fullest.space.plants} plants and ${range(fullest)}. ${saver.title} holds ${saver.space.plants} and ${range(saver)}.`,
    };
  }
  return net(fullest) > 0
    ? { fullest, note: `The fullest plan also saves the most here, so there is no separate money-saving plan. It ${range(fullest)}.` }
    : { fullest, note: `No plan is likely to save money here. The fullest one ${range(fullest)}.` };
}
