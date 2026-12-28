/**
 * What the planner adds to the shared contract (see SYNC_LOG.md). Purely additive: every
 * PlannedFarmlet is a valid FarmletPlan.
 */
import type {
  CustomStructureSpec, FarmletPlan, HouseholdConsumeProfile, HydroStructure3D, HydroSystemType, NutrientZone, ReasoningStep,
} from '@/types/contracts';
import type { FeedGroup } from '@/data/crops';

export interface Vec3Ft { x: number; y: number; z: number }

export interface PlumbingLayout {
  /** The main tank. `tanks` on the plan lists all of them. */
  reservoir: {
    positionFt: Vec3Ft;
    sizeFt: { width: number; height: number; depth: number };
    liters: number;
  };
  /** The main water pump. Absent when nothing in the plan needs one. */
  waterPump?: { positionFt: Vec3Ft; modelLabel: string; gph: number; watts: number; timerSchedule: string };
  airPump?: { positionFt: Vec3Ft; modelLabel: string; litersPerMin: number; watts: number };
  tubes: { id: string; role: 'supply' | 'return' | 'air'; diameterMm: number; pathFt: Vec3Ft[] }[];
}

/** `most_plants` is the default: fill the space first, then save as much as possible */
export type DesignPriority = 'most_plants' | 'most_savings' | 'lowest_cost' | 'least_work' | 'most_food';

/** Same 0..1 floor fractions as Obstruction.bounds */
export interface KeepOutZone {
  label: string;
  bounds: { x: number; z: number; width: number; depth: number };
}

/** What a redesign request changes. Leave a field out to keep what the family already said. */
export interface DesignConstraints {
  priority?: DesignPriority;
  budgetCapInr?: number;
  extraKeepOutZones?: KeepOutZone[];
  preferCrops?: string[];
  avoidCrops?: string[];
  avoidSystems?: HydroSystemType[];
  /** One or two sentences to show or read back to the family */
  explanation?: string;
}

/** Every tank is mixed separately, so crops only share one if their feed ranges meet. */
export interface TankPlan {
  structureId: string;
  liters: number;
  feed: FeedGroup;
  ecRange: [number, number];
  phRange: [number, number];
  cropIds: string[];
}

/** How a made-to-measure structure is built. Missing on the four standard units. */
export interface CustomSpec extends Omit<CustomStructureSpec, 'layoutStyle'> {
  /** Distance between plants along a channel. Half a foot when missing. */
  podSpacingFt?: number;
}

/** All the tanks that hold one feed. Crops in different zones must never share water. */
export interface PlannedZone extends NutrientZone {
  structureIds: string[];
  plants: number;
}

export interface PlannedStructure extends HydroStructure3D {
  customSpec?: CustomStructureSpec & CustomSpec;
}

/** Plants of one crop that are sown together. Days count from the day the family starts. */
export interface SowingBatch {
  cropId: string;
  plants: number;
  /** The week it is sown in, starting at 1 */
  week: number;
  sowDay: number;
  moveInDay: number;
  firstHarvestDay: number;
  /** Days between harvests of this batch */
  repeatDays: number;
  /** The whole plant is taken, so new seeds go in on harvest day */
  resowAfterHarvest: boolean;
  /** Estimate once the plants are established */
  gramsPerHarvest: number;
}

/** Why a crop is in the plan */
export interface CropReason {
  cropId: string;
  plants: number;
  /** Short sentences for the family */
  reason: string;
  /** The published growing guide that lists this crop, where there is one */
  source?: string;
}

/** What a family may really save, low first. `economics` holds the middle estimate. */
export interface SavingsRange {
  monthlyNetInr: [number, number];
  annualNetInr: [number, number];
  /** Soonest first; NEVER_PAYS_BACK_WEEKS when that end of the range loses money */
  paybackWeeks: [number, number];
}

export interface PlannedFarmlet extends FarmletPlan {
  structures: PlannedStructure[];
  /** What this plan is the best at. `id` is only a stable slot name. */
  goal: DesignPriority;
  plumbing: PlumbingLayout;
  tanks: TankPlan[];
  nutrientZones: PlannedZone[];
  reasoningSteps: ReasoningStep[];
  /** `ai` when a language model proposed the structures; the checks and numbers are always code */
  designedBy: 'ai' | 'solver';
  /** Estimated hands-on minutes on a normal day. Our own estimate, not measured. */
  careMinutesPerDay: number;
  /** Things the user should know before choosing, such as low sun or no socket */
  warnings: string[];
  /** `usableSqFt` is about what is left after doors, obstructions, AC air and a 2 ft path */
  space: { plants: number; equipmentSqFt: number; usableSqFt: number; usedPercent: number };
  /** Share of the harvest, by weight, that is more than the family now buys */
  surplusPercent: number;
  /** What to sow in which week, earliest first. The care schedule is built from it. */
  sowingPlan: SowingBatch[];
  /** One for each crop, in the order of `harvest` */
  cropReasons: CropReason[];
  /** Show this wherever savings are shown, because yields and prices are estimates */
  savingsRange: SavingsRange;
  /** Why the plan looks the way it does */
  reasons: string[];
  /** Estimated monthly harvest per crop, and how much of it replaces shopping */
  harvest: { cropId: string; pods: number; monthlyGrams: number; usedGrams: number; monthlySavingsInr: number }[];
}

export type DesignStatus =
  | 'ok'
  /** Nothing fits the budget; `plans` holds only the cheapest one */
  | 'over_budget'
  /** Something grows, but no design saves more than it costs to run */
  | 'no_saving'
  /** Equipment does not fit while keeping doors and a walkway clear */
  | 'no_space'
  /** There is space, but too little sun for anything they want */
  | 'no_light';

export interface FarmletDesign {
  status: DesignStatus; message: string; plans: PlannedFarmlet[];
  /** Only set by `designFarmletWithAi`: whether the model designed the first plan, how much better it is, and why not if it did not */
  ai?: {
    used: boolean; model?: string; note: string;
    /** How the model's plan differs from the one the planner made by itself. All zero means it only matched it. */
    gain?: { plants: number; monthlyInr: number; setupInr: number };
  };
}

/** Answers from the live interview. Optional, so any HouseholdConsumeProfile still works. */
export interface FarmPreferences {
  wantsToGrow?: string[];
  doesNotWant?: string[];
  caretaker?: string;
  careMinutesPerDay?: number;
}

export type PlannerHousehold = HouseholdConsumeProfile & FarmPreferences;

/** A reply to a family's question about a plan */
export interface PlanAnswer {
  /** `change_request`: they want a different plan, so offer the redesign box with the same words */
  kind: 'answered' | 'change_request' | 'not_known';
  answer: string;
  /** Missing when no model could answer and the plan's own summary is shown instead */
  model?: string;
}
