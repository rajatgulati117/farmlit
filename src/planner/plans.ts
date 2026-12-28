/**
 * The design brain. It tries many combinations of crates, towers, rails and
 * buckets, drops every one that breaks a rule, and keeps the best for each goal.
 * The first plan fills the space with as many plants as the rules allow.
 * Deterministic: the same balcony and household always give the same plans.
 *
 * Savings only count produce the household already buys. A pod that grows more
 * than the family eats is never counted as money saved.
 */
import type { BalconyProfile, FarmletPlan, PlantPlacement3D } from '@/types/contracts';
import { CROP_EXTRAS, CROP_LIST, CROPS, isCropId, type CropId, type FeedGroup } from '@/data/crops';
import {
  createSpace, findSpot, forget, nothingPlaced, round, sunHoursAt, usableFloorSqFt, withUnit, zoneAt,
  type Arrangement, type Placed, type Space, type SpotOptions, type SpotRequest,
} from './layout';
import {
  billOfMaterials, buildKit, kitSizes, litresOf, needsSocket, PITCH_CM, plumbingFor, structuresFor, systemOf,
  type KitCounts, type KitType, type PlacedKit,
} from './kits';
import { buildable, buildCustom, hasRoom, sizeOf, towerTiersFor, wallTiersFor, type CustomUnit } from './custom';
import { TOWER, WALL } from './rag/hardware';
import { explainDesign, reasonFor, zoneId, zonesFor, type DesignNotes } from './reasoning';
import { planSowing } from './sowing';
import type { DesignConstraints, DesignPriority, FarmletDesign, PlannedFarmlet, PlannerHousehold, TankPlan } from './types';

const WEEKS_PER_MONTH = 52 / 12;
/** Water-soluble A+B feed, mixed at 5 ml of each stock per litre */
const NUTRIENT_INR_PER_LITRE = 0.8;
/** Estimates. A fruiting plant drinks far more than a leafy one. */
const LITRES_PER_DAY = { leafy: 0.1, fruiting: 1 };
const RESEED_INR_PER_POD_PER_MONTH = 1.5;
export const SEED_PACKET_INR = 40;
const SUN_HOURS_NEEDED = { full: 6, partial: 4, low: 2.5 } as const;
/** Our estimates for still water, compared with an air pump. Fruiting roots need more air. */
const STILL_WATER_YIELD = { leafy: 0.85, fruiting: 0.6 };
/** Light left for plants directly behind taller equipment. Our estimate. */
const SHADED_SHARE = 0.6;
/** An extra unit must earn back its cost in this time to be worth adding */
export const WORTHWHILE_MONTHS = 36;
/** The other two plans must still save at least this share of the best plan */
const USEFUL_SHARE = 0.5;
/** Plans with nearly the most plants count as equally full, so that savings can choose between them */
export const EQUALLY_FULL = 0.95;
/** In a small garden 5% is less than one plant, so there a plant or two fewer also counts, down to this share. */
const FEW_PLANTS = 2, LEAST_FULL = 0.85;
export const isAboutAsFull = (plants: number, most: number): boolean =>
  plants >= most * EQUALLY_FULL || (plants >= most - FEW_PLANTS && plants >= most * LEAST_FULL);
/** Keeps planning quick on terraces far larger than a balcony */
const MAX_FILL_UNITS = 30;
/** Buckets hold one plant each but save the most, so try giving a few of them the best light */
const STARTING_BUCKETS = 3, MOST_STARTING_BUCKETS = 8;
/** More daily work than this is worth a warning, even when nobody set a limit */
const LONG_CARE_MINUTES = 30;
/** Up to this many towers, every number of them is tried */
const LONG_CHAIN = 8;
/** More than this is a farm, not a balcony, and slows the 3D view */
const MAX_CUSTOM_PODS = 600;
/** Up to this size it pays to try several ways of placing the same units */
const SMALL_BALCONY_SQFT = 60;
const HEAVY_WATER_LITRES = 100;
const MAX_KITS: KitCounts = { crate: 4, tower: 3, rail: 2, bucket: 8 };
/** `paybackWeeks` when a plan never pays for itself; JSON cannot carry Infinity */
export const NEVER_PAYS_BACK_WEEKS = 9999;

/** A monthly saving this much bigger makes a plan worth showing beside one with the same equipment */
const CLEARLY_MORE_INR = 20;
/**
 * How far the harvest and shop prices may be from our estimates. A judgement,
 * not a measurement: in Virginia Tech's trials (SPES-466) spinach averaged 35%
 * more with extra light, and differed about fourfold between types of system.
 */
const HARVEST_MAY_VARY = 0.3, PRICES_MAY_VARY = 0.1;

const inr = (amount: number): string => `₹${Math.round(amount).toLocaleString('en-IN')}`;
const isFruiting = (id: CropId): boolean => CROPS[id].category === 'fruiting';
const shortName = (id: string): string => CROPS[id as CropId].name.replace(/\s*\(.*\)/, '');

// --- what the family needs --------------------------------------------------

interface Demand { grams: Map<CropId, number>; pricePerKg: Map<CropId, number>; assumed: boolean }

function monthlyDemand(consume: PlannerHousehold): Demand {
  const demand: Demand = { grams: new Map(), pricePerKg: new Map(), assumed: false };
  for (const item of consume.items) {
    if (!isCropId(item.cropId) || !(item.weeklyGrams > 0)) continue;
    const before = demand.grams.get(item.cropId) ?? 0;
    const added = item.weeklyGrams * WEEKS_PER_MONTH;
    // What they told us they pay beats our table, unless it is clearly a slip.
    const table = CROPS[item.cropId].avgMarketPriceInrPerKg;
    const paid = item.weeklySpendInr ? (item.weeklySpendInr / item.weeklyGrams) * 1000 : table;
    const price = paid >= table / 5 && paid <= table * 4 ? paid : table;
    // Two items can share a crop (tamatar and cherry tomato), so average by weight.
    const averaged = (before * (demand.pricePerKg.get(item.cropId) ?? 0) + added * price) / (before + added);
    demand.grams.set(item.cropId, before + added);
    demand.pricePerKg.set(item.cropId, averaged);
  }
  if (!demand.grams.size) {
    demand.assumed = true;
    for (const id of ['palak', 'dhaniya', 'pudina', 'green_chilli'] as const) {
      const weekly = CROP_EXTRAS[id].typicalWeeklyGramsPerPerson * Math.max(1, consume.householdSize);
      demand.grams.set(id, weekly * WEEKS_PER_MONTH);
      demand.pricePerKg.set(id, CROPS[id].avgMarketPriceInrPerKg);
    }
  }
  return demand;
}

/** The household and any redesign request, merged into one set of rules. */
export interface Brief {
  demand: Demand;
  wanted: CropId[];
  crops: CropId[];
  /** Anything they have not refused, for slots that nothing they buy can use */
  spareCrops: CropId[];
  allowed: Record<KitType, boolean>;
  budget: number;
  careMinutes: number;
  priority: DesignPriority;
}

export function readBrief(balcony: BalconyProfile, consume: PlannerHousehold, ask: DesignConstraints): Brief {
  const demand = monthlyDemand(consume);
  const prefer = (ask.preferCrops ?? []).filter(isCropId);
  // The newest word wins: asking for a crop now overrides an earlier refusal.
  const unwanted = new Set([...(consume.doesNotWant ?? []).filter((id) => !prefer.includes(id as CropId)), ...(ask.avoidCrops ?? [])]);
  const wanted = [...new Set([...prefer, ...(consume.wantsToGrow ?? []).filter(isCropId)])].filter((id) => !unwanted.has(id));
  const crops = CROP_LIST.map(({ id }) => id as CropId).filter((id) => !unwanted.has(id) && (demand.grams.has(id) || wanted.includes(id)));
  const spareCrops = CROP_LIST.map(({ id }) => id as CropId).filter((id) => !unwanted.has(id));
  const allow = (type: KitType) =>
    !ask.avoidSystems?.includes(systemOf(type)) &&
    (balcony.hasPowerOutletNearby || !needsSocket(type)) &&
    // Rail plants wilt within hours if the pump stops, so not for a first garden.
    !(type === 'rail' && consume.experienceLevel === 'beginner');
  return {
    demand, wanted, crops, spareCrops,
    allowed: { crate: allow('crate'), tower: allow('tower'), rail: allow('rail'), bucket: allow('bucket') },
    budget: ask.budgetCapInr ?? consume.monthlyBudgetCapInr,
    careMinutes: consume.careMinutesPerDay ?? 0,
    priority: ask.priority ?? 'most_plants',
  };
}

// --- choosing crops ---------------------------------------------------------

/** 0 when a crop would struggle, otherwise the share of its full yield. */
function lightFactor(id: CropId, hours: number): number {
  const ratio = hours / SUN_HOURS_NEEDED[CROPS[id].sunlightNeeded];
  return ratio < 0.5 ? 0 : Math.min(1, ratio);
}

export const podRunningCost = (id: CropId): number =>
  (isFruiting(id) ? LITRES_PER_DAY.fruiting : LITRES_PER_DAY.leafy) * 30 * NUTRIENT_INR_PER_LITRE + RESEED_INR_PER_POD_PER_MONTH;

const suits = (id: CropId, type: KitType, kit: Pick<PlacedKit, 'pitchCm' | 'headroomCm'> = {}): boolean =>
  hasRoom(id, kit, PITCH_CM[type]) && (CROPS[id].recommendedSystem === 'dutch_bucket') === (type === 'bucket');

/** Tall crops do not fit under the next tier, but the top tier has open air above it */
const fitsTier = (id: CropId, kit: PlacedKit, pod: number): boolean =>
  !kit.headroomCm || kit.light?.[pod] === 1 || CROPS[id].visual.canopyHeightCm <= kit.headroomCm;

/** Fruit they buy or asked for that this balcony has the sun for */
const fruitFor = ({ crops }: Brief, balcony: BalconyProfile): CropId[] => {
  const brightest = Math.max(balcony.avgDailySunHours, ...balcony.sunZones.map(({ estimatedSunHours }) => estimatedSunHours));
  return crops.filter((id) => suits(id, 'bucket') && lightFactor(id, brightest) > 0);
};

interface Planting {
  /** Per kit, per pod; null is an empty slot */
  crops: (CropId | null)[][];
  feeds: FeedGroup[];
  grown: Map<CropId, { pods: number; grams: number }>;
  wantedMet: number;
  valueInr: number;
}

/** Taller equipment on the railing side takes light from what stands behind it. */
const shades = (front: PlacedKit, back: PlacedKit): boolean =>
  front !== back && front.topFt > back.topFt + 0.5 &&
  front.spot.z - front.spot.depth / 2 >= back.spot.z + back.spot.depth / 2 - 1e-6 &&
  Math.abs(front.spot.x - back.spot.x) < front.spot.width / 2;

/** Hours of sun at a pod's place. The tiers of a wall share their places, and the same places are tried many times. */
const sunByPlace = new WeakMap<BalconyProfile, Map<number, number>>();
function openSun(balcony: BalconyProfile, x: number, z: number): number {
  let known = sunByPlace.get(balcony);
  if (!known) sunByPlace.set(balcony, (known = new Map()));
  // Pods stand on whole hundredths of a foot
  const key = Math.round(x * 100) * 100_000 + Math.round(z * 100);
  let hours = known.get(key);
  if (hours === undefined) known.set(key, (hours = sunHoursAt(balcony, x, z)));
  return hours;
}

/** Hours of sun at each pod, allowing for taller equipment on the railing side. */
export function podSun(balcony: BalconyProfile, kits: PlacedKit[]): number[][] {
  return kits.map((kit) => {
    const shaded = kits.some((other) => shades(other, kit));
    return kit.pods.map(({ x, z }, p) => openSun(balcony, x, z) * (shaded ? SHADED_SHARE : 1) * (kit.light?.[p] ?? 1));
  });
}

function plant(kits: PlacedKit[], sun: number[][], feeds: (FeedGroup | null)[], brief: Brief, still: boolean, full: boolean): Planting {
  const { demand, wanted } = brief;
  const grown: Planting['grown'] = new Map();
  const met = new Set<CropId>();
  let valueInr = 0;
  const crops = kits.map((kit, k) => {
    const yieldOf = (id: CropId, light: number) =>
      CROPS[id].yieldGramsPerPodPerMonth * light * (still && !needsSocket(kit.type) ? STILL_WATER_YIELD[isFruiting(id) ? 'fruiting' : 'leafy'] : 1);
    const canUse = (id: CropId) => suits(id, kit.type, { pitchCm: kit.pitchCm }) && (!feeds[k] || CROP_EXTRAS[id].feedGroup === feeds[k]);
    // A design can name the crops for a unit. What the family asked for is always welcome.
    const named = (ids: CropId[]) => {
      const usable = ids.filter(canUse);
      const picked = kit.cropIds ? usable.filter((id) => kit.cropIds!.includes(id) || wanted.includes(id)) : usable;
      return picked.length ? picked : usable;
    };
    const choices = named(brief.crops);
    const spare = full ? named(brief.spareCrops) : [];
    return kit.pods.map((_, p) => {
      const enough = kit.type === 'bucket' ? 1 : 2;
      let best: CropId | null = null, bestGrams = 0, bestValue = 0, bestNet = 0;
      for (const id of choices) {
        const light = lightFactor(id, sun[k][p]);
        if (!light || !fitsTier(id, kit, p)) continue;
        const grams = yieldOf(id, light);
        const sofar = grown.get(id);
        const value = Math.min(grams, Math.max(0, (demand.grams.get(id) ?? 0) - (sofar?.grams ?? 0))) / 1000 * (demand.pricePerKg.get(id) ?? 0);
        // A crop they asked for gets its first pods before savings are considered.
        const asked = wanted.includes(id) && (sofar?.pods ?? 0) < enough;
        const net = value - podRunningCost(id) + (asked ? 1e6 - wanted.indexOf(id) : 0);
        if (net > bestNet) { best = id; bestGrams = grams; bestValue = value; bestNet = net; }
      }
      if (!best) {
        // Beyond what saves money, spread the extra plants over the foods they buy.
        const lit = spare.filter((id) => lightFactor(id, sun[k][p]) > 0 && fitsTier(id, kit, p));
        const liked = lit.filter((id) => demand.grams.has(id));
        const extra = (id: CropId) => (grown.get(id)?.grams ?? 0) / (demand.grams.get(id) ?? 1);
        best = (liked.length ? liked : lit).reduce<CropId | null>((a, b) => (a && extra(a) <= extra(b) ? a : b), null);
        if (best) {
          bestGrams = yieldOf(best, lightFactor(best, sun[k][p]));
          bestValue = Math.min(bestGrams, Math.max(0, (demand.grams.get(best) ?? 0) - (grown.get(best)?.grams ?? 0))) / 1000 * (demand.pricePerKg.get(best) ?? 0);
        }
      }
      if (!best) return null;
      const sofar = grown.get(best) ?? { pods: 0, grams: 0 };
      grown.set(best, { pods: sofar.pods + 1, grams: sofar.grams + bestGrams });
      if (wanted.includes(best)) met.add(best);
      valueInr += bestValue;
      return best;
    });
  });
  return {
    crops, grown, wantedMet: met.size, valueInr,
    feeds: crops.map((row, k) => feeds[k] ?? CROP_EXTRAS[row.find((id) => id) ?? 'cherry_tomato'].feedGroup),
  };
}

const better = (a: Planting, b: Planting | null): boolean =>
  !b || a.wantedMet > b.wantedMet || (a.wantedMet === b.wantedMet && a.valueInr > b.valueInr + 1e-9);

/** Each shared tank holds one feed strength. Tries every mix, or goes tank by tank when there are many. */
function plantBest(kits: PlacedKit[], sun: number[][], brief: Brief, still: boolean, full: boolean): Planting {
  const feeds: (FeedGroup | null)[] = kits.map(({ feed }) => feed ?? null);
  const shared = kits.flatMap(({ type }, k) => (type === 'bucket' || feeds[k] ? [] : [k]));
  if (!shared.length) return plant(kits, sun, feeds, brief, still, full);
  let best: Planting | null = null;
  if (shared.length <= 4) {
    for (let mix = 0; mix < 2 ** shared.length; mix++) {
      shared.forEach((k, bit) => { feeds[k] = mix & (1 << bit) ? 'mild' : 'medium'; });
      const tried = plant(kits, sun, feeds, brief, still, full);
      if (better(tried, best)) best = tried;
    }
    return best!;
  }
  shared.forEach((k) => { feeds[k] = 'medium'; });
  best = plant(kits, sun, feeds, brief, still, full);
  for (const k of shared) {
    feeds[k] = 'mild';
    const tried = plant(kits, sun, feeds, brief, still, full);
    if (better(tried, best)) best = tried;
    else feeds[k] = 'medium';
  }
  return best;
}

// --- costing and searching --------------------------------------------------

export interface Candidate {
  /** False when crates and buckets use still water instead of an air pump */
  aired: boolean;
  kits: PlacedKit[];
  planting: Planting;
  setupInr: number;
  runningInr: number;
  netInr: number;
  plants: number;
  usedGrams: number;
  careMinutes: number;
  /** Monthly saving after spreading the setup cost over WORTHWHILE_MONTHS */
  worthInr: number;
}

export const setupCost = (kits: PlacedKit[], aired: boolean, seedPackets: number): number =>
  billOfMaterials(kits, aired).reduce((sum, part) => sum + part.estimatedCostInr, SEED_PACKET_INR * seedPackets);

export const careMinutes = (kits: PlacedKit[], pods: number[]): number =>
  kits.reduce((sum, { type }, k) => sum + (type === 'rail' ? pods[k] * 0.15 : type === 'bucket' ? 1 : pods[k] * 0.3), 5);

export function cost(kits: PlacedKit[], sun: number[][], brief: Brief, aired: boolean, full = false): Candidate | null {
  const planting = plantBest(kits, sun, brief, !aired, full);
  // Equipment with nothing growing in it is never worth buying.
  if (planting.crops.some((row) => row.every((id) => !id))) return null;
  const pods = kits.map((_, k) => planting.crops[k].filter(Boolean).length);
  const setupInr = setupCost(kits, aired, planting.grown.size);
  const tankLitres = kits.reduce((sum, kit) => sum + litresOf(kit), 0);
  const runningInr = Math.round(
    // Raj's rule (2026-12-28): electricity counts as free for now.
    tankLitres * (30 / 21) * NUTRIENT_INR_PER_LITRE +
    [...planting.grown].reduce((sum, [id, crop]) => sum + crop.pods * podRunningCost(id), 0),
  );
  const care = careMinutes(kits, pods);
  const netInr = Math.round(planting.valueInr) - runningInr;
  return {
    aired, kits, planting, setupInr, runningInr, netInr, careMinutes: Math.round(care),
    plants: pods.reduce((sum, count) => sum + count, 0),
    usedGrams: [...planting.grown].reduce((sum, [id, { grams }]) => sum + Math.min(grams, brief.demand.grams.get(id) ?? 0), 0),
    worthInr: netInr - setupInr / WORTHWHILE_MONTHS,
  };
}

/** The most units that could be useful, from what the family eats. */
function kitLimits(brief: Brief): KitCounts & { leafyPods: number } {
  const podsFor = (id: CropId) =>
    Math.max(brief.wanted.includes(id) ? 1 : 0, Math.ceil((brief.demand.grams.get(id) ?? 0) / CROPS[id].yieldGramsPerPodPerMonth));
  const total = (type: KitType) => brief.crops.filter((id) => suits(id, type)).reduce((sum, id) => sum + podsFor(id), 0);
  const leafyPods = total('crate');
  const limit = (type: KitType, perKit: number, pods: number) => (brief.allowed[type] ? Math.min(MAX_KITS[type], Math.ceil(pods / perKit) + (perKit > 1 && pods ? 1 : 0)) : 0);
  return {
    leafyPods, crate: limit('crate', 6, leafyPods), tower: limit('tower', 12, leafyPods),
    rail: limit('rail', 12, leafyPods), bucket: limit('bucket', 1, total('bucket')),
  };
}

/**
 * Walks the tree of combinations. Units are placed one after another, so each
 * branch reuses the positions already found. Two orders, because either the
 * buckets or the large units may deserve the sunniest floor.
 */
function search(space: Space, brief: Brief): { candidates: Candidate[]; fitted: boolean } {
  const { balcony } = space;
  const ceiling = balcony.dimensionsFt.height;
  const limits = kitLimits(brief);
  const candidates: Candidate[] = [];
  let fitted = false;

  const explore = (order: KitType[], kits: PlacedKit[], at: Arrangement) => {
    if (kits.length) {
      const sun = podSun(balcony, kits);
      const hasAirChoice = balcony.hasPowerOutletNearby && kits.some((kit) => !needsSocket(kit.type));
      for (const aired of hasAirChoice ? [true, false] : [balcony.hasPowerOutletNearby]) {
        const candidate = cost(kits, sun, brief, aired);
        if (candidate) candidates.push(candidate);
      }
    }
    const last = kits.at(-1)?.type;
    for (const type of order.slice(last ? order.indexOf(last) : 0)) {
      if (kits.filter((kit) => kit.type === type).length >= limits[type]) continue;
      const leafySlots = kits.reduce((sum, kit) => sum + (kit.type === 'bucket' ? 0 : kit.pods.length), 0);
      // Two feed strengths can leave part of one tank spare, hence the margin.
      if (type !== 'bucket' && leafySlots >= limits.leafyPods + 6) continue;
      for (const size of kitSizes(type, ceiling)) {
        const spot = findSpot(space, size, at);
        if (!spot) continue;
        fitted = true;
        explore(order, [...kits, buildKit(type, spot, ceiling)], withUnit(at, spot));
        break;
      }
    }
  };
  explore(['bucket', 'rail', 'tower', 'crate'], [], nothingPlaced());
  if (limits.bucket && limits.leafyPods) explore(['rail', 'tower', 'crate', 'bucket'], [], nothingPlaced());
  return { candidates, fitted };
}

/** Each unit is built once per position, with the light its darkest plant gets */
interface Unit extends PlacedKit { darkest: number }
/**
 * Units on the floor and every unit tried next. Different budgets, care times
 * and pumps lead to the same positions, so each position is searched once.
 */
interface Branch { kits: Unit[]; at: Arrangement; next: Map<string, Branch | null> }
const emptyFloor = (): Branch => ({ kits: [], at: nothingPlaced(), next: new Map() });

interface Filled { plans: Candidate[]; hitUnitLimit: boolean }

/**
 * Packs the floor. Towers hold the most plants per square foot, so each branch
 * starts with a few buckets and then towers (or rails where towers cannot go),
 * and fills what is left with smaller units until space, budget or care time
 * runs out. Money can go further on crates, so with a limit in play every
 * number of towers is tried. Pass the same `floor` to compare briefs that
 * differ only in budget or care time.
 */
function fill(space: Space, brief: Brief, floor: Branch): Filled {
  const { balcony } = space;
  const ceiling = balcony.dimensionsFt.height;
  const { budget, careMinutes: maxMinutes } = brief;
  const hoursNeeded = (type: KitType) => {
    const usable = brief.spareCrops.filter((id) => suits(id, type));
    return usable.length ? Math.min(...usable.map((id) => SUN_HOURS_NEEDED[CROPS[id].sunlightNeeded])) / 2 : Infinity;
  };
  const needs: Record<KitType, number> = { crate: hoursNeeded('crate'), tower: hoursNeeded('tower'), rail: hoursNeeded('rail'), bucket: hoursNeeded('bucket') };

  const built = new Map<string, Unit>();
  const unitAt = (type: KitType, spot: Placed): Unit => {
    const key = `${type}${spot.x},${spot.z},${spot.width},${spot.depth}`;
    let unit = built.get(key);
    if (!unit) {
      const kit = buildKit(type, spot, ceiling);
      unit = { ...kit, darkest: Math.min(...kit.pods.map(({ x, z }) => sunHoursAt(balcony, x, z))) };
      built.set(key, unit);
    }
    return unit;
  };
  const lit = (unit: Unit, shaded: boolean) => unit.darkest * (shaded ? SHADED_SHARE : 1) >= needs[unit.type];
  const isShaded = (unit: Unit, among: Unit[]) => among.some((other) => shades(other, unit));

  const found = new Map<string, { kits: Unit[]; aired: boolean }>();
  let hitUnitLimit = false;
  const podsIn = (kits: PlacedKit[]) => kits.reduce((sum, { pods }) => sum + pods.length, 0);
  // Without a budget, air pumps change the yield but not what fits.
  const airOptions = balcony.hasPowerOutletNearby ? (budget > 0 ? [true, false] : [true]) : [false];

  for (const aired of airOptions) {
    for (const style of ['snug', 'sunny'] as const) {
      let limited = false;
      const add = (from: Branch, type: KitType): Branch | null => {
        const { kits } = from;
        if (!brief.allowed[type] || needs[type] === Infinity) return null;
        if (kits.length >= MAX_FILL_UNITS) { hitUnitLimit = true; return null; }
        for (const size of kitSizes(type, ceiling)) {
          const sample = [...kits, buildKit(type, { x: 0, z: 0, width: size.width, depth: size.depth, turned: false }, ceiling)];
          const tooDear = budget > 0 && setupCost(sample, aired, 1) > budget;
          const tooLong = maxMinutes > 0 && Math.round(careMinutes(sample, sample.map(({ pods }) => pods.length))) > maxMinutes;
          if (tooDear || tooLong) { limited = true; continue; }
          const key = `${style}${type}${size.width}`;
          let next = from.next.get(key);
          if (next === undefined) {
            const spot = findSpot(space, size, from.at, {
              style,
              // Every plant must get enough light, including those the new unit would shade.
              accept: (at) => {
                const unit = unitAt(type, at);
                return lit(unit, isShaded(unit, kits)) && kits.every((kit) => !shades(unit, kit) || lit(kit, true));
              },
            });
            next = spot && { kits: [...kits, unitAt(type, spot)], at: withUnit(from.at, spot), next: new Map() };
            from.next.set(key, next);
          }
          if (next) return next;
        }
        return null;
      };
      /** Fills what is left after `from`, and returns how many plants that makes. */
      const finish = (from: Branch, types: KitType[]): number => {
        let all = from;
        const added: Branch[] = [];
        for (const type of types) for (let more = add(all, type); more; more = add(all, type)) added.push(all = more);
        for (const { at } of added) forget(at);
        if (all.kits.length) found.set(`${aired}${all.kits.map(({ type, spot }) => `${type}${spot.x},${spot.z}`).join()}`, { kits: all.kits, aired });
        return podsIn(all.kits);
      };

      let start = floor;
      for (let buckets = 0; buckets <= STARTING_BUCKETS; buckets++) {
        const canTower = add(start, 'tower') !== null;
        const [main, rest]: [KitType, KitType[]] = canTower ? ['tower', ['rail', 'crate', 'bucket']] : ['rail', ['crate', 'bucket']];
        const chain = [start];
        limited = false;
        for (let more = add(start, main); more; more = add(more, main)) chain.push(more);
        // With no limit reached, only the branches with the most large units can be the fullest.
        const branches = limited || budget > 0 || maxMinutes > 0 ? chain : chain.slice(-2);
        // A long chain only happens on a large terrace. Try every few, then all those near the fullest.
        const step = branches.length > LONG_CHAIN ? Math.ceil(branches.length / LONG_CHAIN) + 1 : 1;
        const plants = new Map<number, number>();
        const tryBranch = (i: number) => { if (branches[i] && !plants.has(i)) plants.set(i, finish(branches[i], rest)); };
        for (let i = branches.length - 1; i >= 0; i -= step) tryBranch(i);
        tryBranch(0);
        const [fullest] = [...plants].reduce((a, b) => (b[1] > a[1] ? b : a));
        for (let i = fullest - step + 1; i < fullest + step; i++) tryBranch(i);
        const next = add(start, 'bucket');
        if (!next) break;
        start = next;
      }
    }
  }

  const all = [...found.values()];
  const most = Math.max(0, ...all.map(({ kits }) => podsIn(kits)));
  const plans = all
    // Wanted fruit needs a bucket even where a tower would hold more plants, so keep a few emptier ones.
    .filter(({ kits }) => podsIn(kits) >= most * (brief.wanted.length ? 0.6 : 0.8))
    .sort((a, b) => podsIn(b.kits) - podsIn(a.kits)).slice(0, 24)
    .flatMap(({ kits, aired }) => (balcony.hasPowerOutletNearby && !(budget > 0) ? [true, false] : [aired]).flatMap((air) => {
      // Seed packets are only known once the plants are chosen, and can tip a plan over the budget.
      for (let left: PlacedKit[] = kits; left.length; left = left.slice(0, -1)) {
        const plan = cost(left, podSun(balcony, left), brief, air, true);
        if (plan && (!(budget > 0) || plan.setupInr <= budget)) return [plan];
      }
      return [];
    }));
  return { plans, hitUnitLimit };
}

/** The least sun that some crop the family has not refused can use in this kind of unit */
const sunNeeded = new WeakMap<Brief, Map<string, number>>();
function leastSunFor(brief: Brief, kit: PlacedKit): number {
  let known = sunNeeded.get(brief);
  if (!known) sunNeeded.set(brief, (known = new Map()));
  const key = `${kit.type}${kit.pitchCm}/${kit.headroomCm}/${kit.feed}`;
  let hours = known.get(key);
  if (hours === undefined) {
    const crops = brief.spareCrops.filter((id) => suits(id, kit.type, kit) && (!kit.feed || CROP_EXTRAS[id].feedGroup === kit.feed));
    known.set(key, (hours = Math.min(Infinity, ...crops.map((id) => SUN_HOURS_NEEDED[CROPS[id].sunlightNeeded] / 2))));
  }
  return hours;
}

/**
 * Every pod in a unit must suit some crop the family has not refused, even
 * where a taller unit shades it. With `added`, `kits` already passed, so only
 * the new unit and those it shades are looked at.
 */
export function isLit(balcony: BalconyProfile, brief: Brief, kits: PlacedKit[], added?: PlacedKit): boolean {
  const all = added ? [...kits, added] : kits;
  return all.every((kit) => {
    if (added && kit !== added && !shades(added, kit)) return true;
    const share = all.some((other) => shades(other, kit)) ? SHADED_SHARE : 1, need = leastSunFor(brief, kit);
    return kit.pods.every(({ x, z }, p) => openSun(balcony, x, z) * share * (kit.light?.[p] ?? 1) >= need);
  });
}

/** Whether these units could be bought and looked after. Seeds are counted later. */
export const isWithinLimits = (kits: PlacedKit[], { budget, careMinutes: most }: Brief): boolean =>
  (!(budget > 0) || setupCost(kits, false, 1) <= budget) &&
  (!most || Math.round(careMinutes(kits, kits.map(({ pods }) => pods.length))) <= most);

/** Prices a set of units, with and without an air pump, and drops the last ones until it meets the limits. */
export function priced(balcony: BalconyProfile, brief: Brief, kits: PlacedKit[]): Candidate[] {
  return (balcony.hasPowerOutletNearby ? [true, false] : [false]).flatMap((aired) => {
    for (let left = kits; left.length; left = left.slice(0, -1)) {
      const plan = cost(left, podSun(balcony, left), brief, aired, true);
      if (plan && (!(brief.budget > 0) || plan.setupInr <= brief.budget) && (!brief.careMinutes || plan.careMinutes <= brief.careMinutes)) return [plan];
    }
    return [];
  });
}

/**
 * Packs the floor with made-to-measure walls and towers, then crates and
 * buckets in what is left. Starts from `placed`, so it can also finish off a
 * design that leaves room. Tries wide and narrow walls, and long and short
 * ones: short walls have a tank each, so they can hold plants that need
 * different feeds. `quick` places units in one way only, for a rough count.
 */
export function pack(space: Space, brief: Brief, placed: PlacedKit[] = [], quick = false): Candidate[] {
  const { balcony } = space;
  const ceiling = balcony.dimensionsFt.height;
  const { allowed } = brief;
  const wallTiers = allowed.rail ? wallTiersFor(ceiling, WALL.tierSpacingFt[0]) : 0;
  const towerTiers = allowed.tower ? towerTiersFor(ceiling) : 0;
  const base = placed.reduce((at, { spot }) => withUnit(at, spot), nothingPlaced());

  type Size = { request: ReturnType<typeof sizeOf>; build: (spot: Placed) => PlacedKit };
  const custom = (unit: CustomUnit): Size[] => {
    const fits = buildable(unit, ceiling);
    return fits ? [{ request: sizeOf(fits), build: (spot) => buildCustom(fits, spot) }] : [];
  };
  const standard = (type: KitType): Size[] =>
    (allowed[type] ? kitSizes(type, ceiling).map((request) => ({ request, build: (spot: Placed) => buildKit(type, spot, ceiling) })) : []);
  const walls = (channelsPerTier: number, longest: number, tiers: number, podSpacingFt: number = WALL.podSpacingFt[0]): Size[] => {
    const sizes: Size[] = [];
    for (let podsPerChannel = longest; tiers && podsPerChannel >= WALL.podsPerChannel[0]; podsPerChannel--) {
      sizes.push(...custom({ type: 'rail', spec: { tiers, channelsPerTier, podsPerChannel, podSpacingFt, tierSpacingFt: WALL.tierSpacingFt[0] } }));
    }
    return sizes;
  };
  const towers = towerTiers ? custom({ type: 'tower', spec: { tiers: towerTiers, channelsPerTier: 1, podsPerChannel: TOWER.podsPerTier, tierSpacingFt: TOWER.tierSpacingFt } }) : [];
  const small = [...standard('tower'), ...standard('crate')];

  const [, widest] = WALL.channelsPerTier, [, longest] = WALL.podsPerChannel;
  const heights = brief.budget > 0 || brief.careMinutes ? [wallTiers, wallTiers - 2, 2].filter((tiers) => tiers > 1) : [wallTiers];
  const fillers: Size[][][] = [[towers, small, standard('bucket')]];
  for (const tiers of wallTiers ? heights : []) {
    for (let channels = widest; channels >= 1; channels--) {
      for (const reach of [longest, Math.ceil(longest / 2) - 2]) fillers.push([walls(channels, reach, tiers), towers, small, standard('bucket')]);
      // The strip a wide wall leaves free can still take a narrow one.
      if (channels > 1) fillers.push([walls(channels, longest, tiers), ...Array.from({ length: channels - 1 }, (_, i) => walls(channels - 1 - i, longest, tiers)), towers, small, standard('bucket')]);
    }
  }

  // Lettuce and other wide plants need more room in a wall than the usual spacing gives.
  const wide = brief.crops.filter((id) => !isFruiting(id) && CROPS[id].recommendedSystem !== 'dutch_bucket' && CROPS[id].spacingCm > WALL.podSpacingFt[0] * 30.48);
  if (wide.length && wallTiers) {
    const spacing = Math.ceil((Math.max(...wide.map((id) => CROPS[id].spacingCm)) / 30.48) * 20) / 20;
    for (const tiers of heights) for (const channels of [widest - 1, 1]) fillers.push([walls(channels, longest, tiers, spacing), towers, small, standard('bucket')]);
  }

  // Fruit only grows in buckets, so they need their place before large units take the floor:
  // one for each kind of fruit, or as many as the family would eat.
  const fruit = allowed.bucket && !placed.length ? fruitFor(brief, balcony) : [];
  const eaten = fruit.reduce((sum, id) => sum + Math.max(1, Math.ceil((brief.demand.grams.get(id) ?? 0) / CROPS[id].yieldGramsPerPodPerMonth)), 0);
  const recipes = [...new Set([0, fruit.length, eaten])].flatMap((count) => {
    const first = Math.min(count, MOST_STARTING_BUCKETS);
    return fillers.map((filler) => [{ sizes: standard('bucket'), most: first }, ...filler.map((sizes) => ({ sizes, most: MAX_FILL_UNITS }))]);
  });
  // On a small floor, a few crates first can leave just enough room for the buckets.
  if (allowed.crate && fruit.length) for (const most of [1, 2, 3]) recipes.push([{ sizes: standard('crate'), most }, { sizes: standard('bucket'), most: MAX_FILL_UNITS }]);

  // Units leave different gaps depending on where they start, so try more than one way to place them.
  // A large terrace reaches the most plants we allow either way, and there it would only cost time.
  const { length, width } = balcony.dimensionsFt;
  const along = ({ width: w, depth: d }: SpotRequest, x: number): Placed => ({ x, z: width - d / 2, width: w, depth: d, turned: false });
  const across = (request: SpotRequest, x: number): Placed => (request.canTurn ? { x, z: width - request.width / 2, width: request.depth, depth: request.width, turned: true } : along(request, x));
  const fromEnds = (turn: number): number => (turn % 2 ? 0 : length);
  const ways: ((request: SpotRequest, turn: number) => SpotOptions)[] = [
    () => ({ style: 'snug' }),
    ...(!quick && length * width <= SMALL_BALCONY_SQFT ? [
      (request: SpotRequest, turn: number) => ({ near: along(request, fromEnds(turn)) }),
      (request: SpotRequest, turn: number) => ({ near: across(request, fromEnds(turn)) }),
    ] : []),
  ];

  // Many recipes begin with the same units, so each step from one set of units to the next is worked out once.
  interface Step { kits: PlacedKit[]; at: Arrangement; pods: number; next: Map<string, Step | null> }
  const step = (from: Step, { request, build }: Size, turn: number): Step | null => {
    const sample = build({ x: 0, z: 0, width: request.width, depth: request.depth, turned: false });
    const key = `${sample.type}${request.width}x${request.depth}x${request.clearHeightFt}/${sample.pods.length}`;
    let next = from.next.get(key);
    if (next === undefined) {
      const { kits, at } = from, pods = from.pods + sample.pods.length;
      const spot = pods <= MAX_CUSTOM_PODS && isWithinLimits([...kits, sample], brief)
        ? findSpot(space, request, at, { ...ways[turn](request, kits.length), accept: (to) => isLit(balcony, brief, kits, build(to)) }) : null;
      next = spot && { kits: [...kits, build(spot)], at: withUnit(at, spot), pods, next: new Map() };
      from.next.set(key, next);
    }
    return next;
  };

  const seen = new Set<string>();
  return ways.flatMap((_, turn) => {
    const start: Step = { kits: placed, at: base, pods: placed.reduce((sum, { pods }) => sum + pods.length, 0), next: new Map() };
    return recipes.flatMap((recipe) => {
      let now = start;
      for (const { sizes, most } of recipe) {
        const before = now.kits.length;
        // Longest first. Once a size no longer fits, it never will again.
        for (let s = 0; s < sizes.length && now.kits.length < MAX_FILL_UNITS && now.kits.length - before < most;) {
          const next = step(now, sizes[s], turn);
          if (next) now = next; else s++;
        }
      }
      const { kits } = now;
      const key = kits.map(({ type, spot, pods }) => `${type}${pods.length}@${spot.x},${spot.z}`).join();
      if (!kits.length || seen.has(key)) return [];
      seen.add(key);
      return priced(balcony, brief, kits);
    });
  });
}

/** The fullest plan; among plans that are about as full, the one that saves the most once its setup cost is spread over WORTHWHILE_MONTHS. */
export function pickFullest(from: Candidate[]): Candidate | undefined {
  const wantedMet = Math.max(0, ...from.map(({ planting }) => planting.wantedMet));
  const suitable = from.filter(({ planting }) => planting.wantedMet === wantedMet);
  const most = Math.max(0, ...suitable.map(({ plants }) => plants));
  return pickBest(suitable.filter(({ plants }) => isAboutAsFull(plants, most)), ({ worthInr }) => worthInr);
}

export const SCORE: Record<Exclude<DesignPriority, 'most_plants'>, (plan: Candidate) => number> = {
  most_savings: (plan) => plan.worthInr,
  lowest_cost: (plan) => -plan.setupInr,
  least_work: (plan) => -plan.careMinutes + plan.worthInr / 10_000,
  most_food: (plan) => plan.usedGrams + plan.worthInr / 10_000,
};

function pickBest(from: Candidate[], score: (plan: Candidate) => number): Candidate | undefined {
  let best: Candidate | undefined;
  for (const plan of from) {
    if (!best || plan.planting.wantedMet > best.planting.wantedMet ||
      (plan.planting.wantedMet === best.planting.wantedMet && score(plan) > score(best))) best = plan;
  }
  return best;
}

// --- writing the plan -------------------------------------------------------

const GOALS: Record<DesignPriority, { title: string; order: DesignPriority[] }> = {
  most_plants: { title: 'Most Plants', order: ['most_plants', 'most_savings', 'lowest_cost', 'least_work'] },
  most_savings: { title: 'Most Savings', order: ['most_savings', 'most_plants', 'lowest_cost'] },
  lowest_cost: { title: 'Lowest Cost', order: ['lowest_cost', 'most_savings', 'most_plants'] },
  least_work: { title: 'Least Work', order: ['least_work', 'most_savings', 'most_plants'] },
  most_food: { title: 'Most Food', order: ['most_food', 'most_plants', 'most_savings'] },
};

const KIT_WORDS: Record<KitType, [string, string]> = {
  rail: ['rail', 'rails'], tower: ['tower', 'towers'], crate: ['crate', 'crates'], bucket: ['fruit bucket', 'fruit buckets'],
};
export function describe(kits: PlacedKit[]): string {
  const walls = kits.filter(({ type, spec }) => type === 'rail' && spec).length;
  const parts = [
    ...(walls ? [`${walls} NFT ${walls > 1 ? 'walls' : 'wall'}`] : []),
    ...(Object.keys(KIT_WORDS) as KitType[]).flatMap((type) => {
      const count = kits.filter((kit) => kit.type === type && !(type === 'rail' && kit.spec)).length;
      return count ? [`${count} ${KIT_WORDS[type][count > 1 ? 1 : 0]}`] : [];
    }),
  ];
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
}

/** Slot names the app already uses for its pictures, matched to the equipment where possible. */
function assignIds(chosen: { plan: Candidate }[]): FarmletPlan['id'][] {
  const free: FarmletPlan['id'][] = ['automated_nft', 'vertical_tower', 'budget_diy'];
  const take = (id: FarmletPlan['id']) => free.splice(free.indexOf(id), 1)[0];
  const ids = chosen.map(({ plan }) => {
    const has = (type: KitType) => plan.kits.some((kit) => kit.type === type);
    const natural = has('rail') ? 'automated_nft' : has('tower') ? 'vertical_tower' : 'budget_diy';
    return free.includes(natural) ? take(natural) : null;
  });
  return ids.map((id) => id ?? take(free[free.length - 1]));
}

function tanksFor(plan: Candidate, structures: PlannedFarmlet['structures']): TankPlan[] {
  return structures.map(({ id, reservoirLiters }, k) => {
    const cropIds = [...new Set(plan.planting.crops[k].filter((crop) => crop !== null))];
    const range = (key: 'ecRange' | 'phRange'): [number, number] => [
      Math.max(...cropIds.map((crop) => CROPS[crop][key][0])), Math.min(...cropIds.map((crop) => CROPS[crop][key][1])),
    ];
    return { structureId: id, liters: reservoirLiters, feed: plan.planting.feeds[k], ecRange: range('ecRange'), phRange: range('phRange'), cropIds };
  });
}

export function write(
  plan: Candidate, id: FarmletPlan['id'], goal: DesignPriority,
  space: Space, brief: Brief, unlimited: Candidate | undefined, limit: string, notes: DesignNotes = {},
): PlannedFarmlet {
  const { balcony } = space;
  const usableSqFt = usableFloorSqFt(space);
  const { kits, planting, setupInr, runningInr, netInr } = plan;
  const { demand } = brief;
  const powered = balcony.hasPowerOutletNearby;
  const structures = structuresFor(kits, plan.aired);

  const placements: PlantPlacement3D[] = [];
  let pod = 0;
  kits.forEach((kit, k) => kit.pods.forEach((positionFt, p) => {
    pod++;
    const cropId = planting.crops[k][p];
    if (cropId) placements.push({ podId: `${id}-pod-${pod}`, cropId, positionFt, sunZoneId: zoneAt(balcony, positionFt.x, positionFt.z)?.id ?? 'unzoned' });
  }));

  const harvest = [...planting.grown].map(([cropId, { pods, grams }]) => {
    const usedGrams = Math.min(grams, demand.grams.get(cropId) ?? 0);
    return {
      cropId, pods, monthlyGrams: Math.round(grams), usedGrams: Math.round(usedGrams),
      monthlySavingsInr: Math.round((usedGrams / 1000) * (demand.pricePerKg.get(cropId) ?? 0)),
    };
  }).sort((a, b) => b.monthlySavingsInr - a.monthlySavingsInr);

  const bom = billOfMaterials(kits, plan.aired);
  bom.push({
    name: `Seeds: ${harvest.map(({ cropId }) => CROPS[cropId].name).join(', ')}`, quantity: `${harvest.length} pkts`,
    estimatedCostInr: SEED_PACKET_INR * harvest.length, category: 'seeds',
  });

  // Nothing is saved until a batch is ready, so the average wait counts too, by how much each batch saves.
  const sowingPlan = planSowing({ placements, harvest });
  const shares = sowingPlan.map(({ cropId, plants, firstHarvestDay }) => {
    const crop = harvest.find((other) => other.cropId === cropId)!;
    return { saves: (crop.monthlySavingsInr * plants) / crop.pods, days: firstHarvestDay };
  });
  const firstHarvestWeeks = shares.reduce((sum, { saves, days }) => sum + saves * days, 0) / Math.max(1, shares.reduce((sum, { saves }) => sum + saves, 0)) / 7;
  const sowingWeeks = Math.max(...sowingPlan.map(({ week }) => week));
  const paybackOf = (monthlyInr: number) => (monthlyInr > 0
    ? Math.min(NEVER_PAYS_BACK_WEEKS, Math.ceil(firstHarvestWeeks + setupInr / (monthlyInr / WEEKS_PER_MONTH)))
    : NEVER_PAYS_BACK_WEEKS);
  const paybackWeeks = paybackOf(netInr);
  // A bigger harvest saves nothing more once a crop covers what they buy, so a very full plan has a narrow range.
  const netWhen = (harvestShare: number, priceShare: number) => [...planting.grown].reduce((sum, [crop, { grams }]) =>
    sum + (Math.min(grams * harvestShare, demand.grams.get(crop) ?? 0) / 1000) * (demand.pricePerKg.get(crop) ?? 0) * priceShare, 0) - runningInr;
  const low = Math.floor(netWhen(1 - HARVEST_MAY_VARY, 1 - PRICES_MAY_VARY) / 10) * 10;
  const high = Math.ceil(netWhen(1 + HARVEST_MAY_VARY, 1 + PRICES_MAY_VARY) / 10) * 10;
  const spend = [...demand.grams].reduce((sum, [crop, grams]) => sum + (grams / 1000) * demand.pricePerKg.get(crop)!, 0);
  const gross = netInr + runningInr;

  const litres = kits.reduce((sum, kit) => sum + litresOf(kit), 0);
  const slots = pod - placements.length;
  const missing = brief.wanted.filter((crop) => !planting.grown.has(crop));
  const brightest = Math.max(balcony.avgDailySunHours, ...balcony.sunZones.map(({ estimatedSunHours }) => estimatedSunHours));
  const nothingAsked = missing.length > 0 && missing.length === brief.wanted.length;
  const tooDark = missing.filter((crop) => !lightFactor(crop, brightest)), noRoom = missing.filter((crop) => !tooDark.includes(crop));
  const extras = demand.assumed ? [] : placements.filter(({ cropId }) => !brief.crops.includes(cropId as CropId));
  const top = harvest.filter(({ monthlySavingsInr }) => monthlySavingsInr > 0).slice(0, 2);
  const equipmentSqFt = kits.reduce((sum, { spot }) => sum + spot.width * spot.depth, 0);
  const grownGrams = harvest.reduce((sum, crop) => sum + crop.monthlyGrams, 0);
  const surplusPercent = grownGrams ? Math.round((1 - harvest.reduce((sum, crop) => sum + crop.usedGrams, 0) / grownGrams) * 100) : 0;
  const usedPercent = Math.min(100, Math.round((equipmentSqFt / Math.max(1, usableSqFt)) * 100));
  const extraCost = unlimited && goal !== 'most_plants' ? unlimited.setupInr - setupInr : 0;
  const extraSaving = unlimited && goal !== 'most_plants' ? unlimited.netInr - netInr : 0;

  const tanks = tanksFor(plan, structures);
  const nutrientZones = zonesFor(tanks, placements, structures);
  const sun = podSun(balcony, kits);
  const cropReasons = harvest.map(({ cropId, pods, monthlySavingsInr }) => reasonFor({
    cropId, plants: pods, asked: brief.wanted.includes(cropId), savesInr: monthlySavingsInr, guessed: demand.assumed,
    hours: planting.crops.flatMap((row, k) => sun[k].filter((_, p) => row[p] === cropId)),
    neighbours: nutrientZones.find(({ cropIds }) => cropIds.includes(cropId))!.cropIds.filter((id) => id !== cropId),
  }));
  structures.forEach((structure, k) => { structure.nutrientZoneId = zoneId(tanks[k].feed); });

  return {
    id, goal, title: GOALS[goal].title,
    nutrientZones, designedBy: notes.model ? 'ai' : 'solver', ...(notes.model && { modelUsed: notes.model }), energyCostIgnored: true,
    reasoningSteps: explainDesign({ space, usableSqFt, demand: demand.grams, spareCrops: brief.spareCrops, structures, plants: placements.length, zones: nutrientZones, notes }),
    tagline: `${describe(kits)}, ${placements.length} plant${placements.length > 1 ? 's' : ''}`,
    primarySystem: systemOf((['rail', 'tower', 'crate', 'bucket'] as const).find((type) => kits.some((kit) => kit.type === type))!),
    structures, placements, bom, plumbing: plumbingFor(kits, plan.aired), tanks, harvest, sowingPlan, cropReasons,
    space: { plants: placements.length, equipmentSqFt: round(equipmentSqFt, 1), usableSqFt: round(Math.max(equipmentSqFt, usableSqFt), 1), usedPercent },
    surplusPercent,
    savingsRange: { monthlyNetInr: [low, high], annualNetInr: [low * 12, high * 12], paybackWeeks: [paybackOf(high), paybackOf(low)] },
    careMinutesPerDay: plan.careMinutes,
    economics: {
      setupCostInr: setupInr, monthlyElectricityAndNutrientInr: runningInr, monthlyGrossSavingsInr: gross,
      monthlyNetSavingsInr: netInr, annualNetSavingsInr: netInr * 12, paybackWeeks,
    },
    coveragePercent: spend ? Math.min(100, Math.round((gross / spend) * 100)) : 0,
    reasons: [
      ...(goal === 'most_plants' ? [`${placements.length} plant${placements.length > 1 ? 's' : ''} on about ${usedPercent}% of the floor that is free once a path is left. ${limit}`] : []),
      ...(top.length ? [`${top.map(({ cropId, monthlySavingsInr }) => `${shortName(cropId)} replaces about ${inr(monthlySavingsInr)}`).join(' and ')} of shopping a month.`] : []),
      `It replaces ${inr(gross)} of the ${inr(spend)} a month you spend on food we can grow.`,
      ...(sowingWeeks > 1 ? [`Sowing is spread over the first ${sowingWeeks} weeks, so that the harvest comes a little at a time and not all at once.`] : []),
      'Every door opens fully and a 2 ft wide path reaches all the plants.',
      ...(new Set(planting.feeds).size > 1 ? ['Plants that need different feed strengths have separate tanks.'] : []),
      ...(powered && !plan.aired && kits.some(({ type }) => !needsSocket(type)) ? ['Crates and buckets use still water here, because an air pump would not earn back its price.'] : []),
      ...(extraCost > 0 && extraSaving >= 20 ? [`Spending ${inr(extraCost)} more on setup could save about ${inr(extraSaving)} more a month.`] : []),
    ],
    warnings: [
      ...((balcony.dimensionConfidence === 'estimated') ? ['The balcony size is a guess from the photo. Measure the length and width before buying anything.'] : []),
      ...(brief.budget > 0 && setupInr > brief.budget ? [`Setup is ${inr(setupInr - brief.budget)} over your budget. This is the cheapest plan we could make.`] : []),
      ...(!powered ? ['No socket nearby, so this uses still water, which grows a little less. A weatherproof socket would allow towers and rails.'] : []),
      ...(nothingAsked ? [`This balcony does not suit what you asked for: none of it both fits and gets enough sun here. The plan shows plants that do.`] : []),
      ...(tooDark.length ? [`This balcony does not get enough sun for ${tooDark.map(shortName).join(', ')}.`] : []),
      ...(noRoom.length && !nothingAsked ? [`${noRoom.map(shortName).join(', ')} did not fit with the rest${brief.budget > 0 || brief.careMinutes ? ' within these limits' : ''}.`] : []),
      ...(extras.length && !nothingAsked ? [`${extras.length} of the ${placements.length} plants fill leftover space with crops you did not mention: ${[...new Set(extras.map(({ cropId }) => shortName(cropId as CropId)))].join(', ')}.`] : []),
      ...(brief.careMinutes && plan.careMinutes > brief.careMinutes ? [`Needs about ${plan.careMinutes} minutes a day, more than the ${brief.careMinutes} you have.`] : []),
      ...(!brief.careMinutes && plan.careMinutes > LONG_CARE_MINUTES ? [`Needs about ${plan.careMinutes} minutes of care a day.`] : []),
      ...(netInr <= 0 ? ['This costs more to run than it saves.'] : []),
      ...(netInr > 0 && paybackWeeks > WORTHWHILE_MONTHS * WEEKS_PER_MONTH ? ['This takes more than 3 years to pay for itself.'] : []),
      ...(surplusPercent >= 10 ? [`About ${surplusPercent}% of the harvest is more than you buy now. We do not count it as savings, so plan to share or sell it.`] : []),
      ...(kits.some(({ spec, topFt }) => spec && topFt > 5) ? ['Tall racks must be fixed to a wall and kept from children who might climb them. Ask a fitter to check the fixing.'] : []),
      ...(slots ? [`${slots} plant ${slots > 1 ? 'slots are' : 'slot is'} spare, because more plants there would not save you money.`] : []),
      ...(litres >= HEAVY_WATER_LITRES ? [`The water alone weighs about ${litres} kg when full. Check with your building that the balcony can take it.`] : []),
      ...(demand.assumed ? ['Based on typical vegetables until you tell us what you buy.'] : []),
    ],
  };
}

const EMPTY = {
  no_space: 'Nothing fits while keeping the doors and a 2 ft walkway clear.',
  no_light: 'This balcony gets too little sun for the food you want to grow.',
};

/**
 * Up to three plans, best for the family's priority first, plus a status to
 * explain an empty or compromised result. `ask` carries a redesign request.
 */
export function designFarmlet(balcony: BalconyProfile, consume: PlannerHousehold, ask: DesignConstraints = {}): FarmletDesign {
  const brief = readBrief(balcony, consume, ask);
  const space = createSpace(balcony, ask.extraKeepOutZones);
  const { candidates, fitted } = search(space, brief);
  const floor = emptyFloor();
  const { plans: filled, hitUnitLimit } = fillAnyWay(space, brief, floor);
  if (!candidates.length && !filled.length && !fitted) return { status: 'no_space', message: EMPTY.no_space, plans: [] };

  const within = (plans: Candidate[]) => {
    const affordable = plans.filter((plan) => !(brief.budget > 0) || plan.setupInr <= brief.budget);
    const quick = affordable.filter((plan) => !brief.careMinutes || plan.careMinutes <= brief.careMinutes);
    return quick.length ? quick : affordable;
  };
  const full = within(filled);
  // With little care time, a unit left partly empty can hold more plants than a smaller full one.
  const most = Math.max(0, ...full.map(({ plants }) => plants));
  const fullest = pickFullest([...full, ...within(candidates).filter(({ plants }) => plants > most)]);
  const finish = (chosen: { goal: DesignPriority; plan: Candidate }[], limit = '') => {
    const ids = assignIds(chosen);
    const unlimited = pickBest(candidates, SCORE.most_savings);
    return chosen.map(({ goal, plan }, i) => write(plan, ids[i], goal, space, brief, unlimited, limit));
  };

  const usable = within(candidates);
  if (!usable.length && !fullest) {
    if (!candidates.length) return { status: 'no_light', message: EMPTY.no_light, plans: [] };
    const saving = candidates.filter(({ netInr }) => netInr > 0);
    const plan = (saving.length ? saving : candidates).reduce((a, b) => (b.setupInr < a.setupInr ? b : a));
    return {
      status: 'over_budget', plans: finish([{ goal: 'lowest_cost', plan }]),
      message: `Nothing fits a budget of ${inr(brief.budget)}. The cheapest plan costs ${inr(plan.setupInr)}.`,
    };
  }

  const limit = fullest ? whatStopsMore(space, brief, floor, fullest, hitUnitLimit) : '';
  const saving = usable.filter(({ netInr }) => netInr > 0);
  if (!saving.length && !(fullest && fullest.netInr > 0)) {
    const plan = fullest ?? pickBest(usable, ({ netInr }) => netInr)!;
    return {
      status: 'no_saving', message: 'Plants can grow here, but they would cost more to run than they save.',
      plans: finish([{ goal: fullest ? 'most_plants' : 'lowest_cost', plan }], limit),
    };
  }

  const bestNet = pickBest(saving.length ? saving : [fullest!], SCORE.most_savings)!;
  // "Cheap" and "easy" only help if the plan still does a fair share of the job.
  const useful = saving.filter((plan) => plan.netInr >= bestNet.netInr * USEFUL_SHARE && plan.netInr <= bestNet.netInr);
  const chosen: { goal: DesignPriority; plan: Candidate }[] = [];
  for (const goal of GOALS[brief.priority].order) {
    if (chosen.length === 3) break;
    // Most food means most of what they buy, whichever way the plan was made.
    const plan = goal === 'most_plants' ? fullest
      : pickBest(goal === 'most_savings' ? saving : goal === 'most_food' ? [...saving, ...within(filled)] : useful, SCORE[goal]);
    if (!plan) continue;
    // Two walls or towers can read the same and differ a lot in size, so a plan that clearly saves more is kept.
    const same = chosen.some((other) => describe(other.plan.kits) === describe(plan.kits) && !(goal === 'most_savings' && plan.netInr >= other.plan.netInr + CLEARLY_MORE_INR));
    const outdone = goal === 'most_savings' && chosen.some((other) => other.plan.netInr > plan.netInr);
    if (!same && !outdone) chosen.push({ goal, plan });
  }
  return { status: 'ok', message: '', plans: finish(chosen, limit) };
}

/** Standard units and made-to-measure ones. Whichever holds more plants wins later. */
function fillAnyWay(space: Space, brief: Brief, floor: Branch, quick = false): Filled {
  const { plans, hitUnitLimit } = fill(space, brief, floor);
  const custom = pack(space, brief, [], quick);
  return { plans: [...plans, ...custom], hitUnitLimit: hitUnitLimit || custom.some(({ plants }) => plants > MAX_CUSTOM_PODS * EQUALLY_FULL) };
}

/** Says in one sentence why the fullest plan holds no more plants. */
function whatStopsMore(space: Space, brief: Brief, floor: Branch, fullest: Candidate, hitUnitLimit: boolean): string {
  const without = (change: Partial<Brief>) => pickFullest(fillAnyWay(space, { ...brief, ...change }, floor, true).plans);
  const richer = brief.budget > 0 ? without({ budget: 0 }) : undefined;
  const easier = brief.careMinutes ? without({ careMinutes: 0 }) : undefined;
  const gain = (plan?: Candidate) => (plan && plan.plants > fullest.plants * 1.05 ? plan.plants : 0);
  if (richer && gain(richer) >= gain(easier) && gain(richer)) return `The budget of ${inr(brief.budget)} stops it there: at least ${richer.plants} plants would fit for ${inr(richer.setupInr)}.`;
  if (easier && gain(easier)) return `The ${brief.careMinutes} minutes a day you have stop it there: at least ${easier.plants} plants would fit, and need about ${easier.careMinutes}.`;
  if (hitUnitLimit) return `We stop at ${MAX_FILL_UNITS} units or ${MAX_CUSTOM_PODS} plants, which is far more than one family can look after.`;
  return 'The rest is the 2 ft path, or gaps too small or too dark for another unit.';
}

export const generateFarmletPlans = (balcony: BalconyProfile, consume: PlannerHousehold, ask?: DesignConstraints): PlannedFarmlet[] =>
  designFarmlet(balcony, consume, ask).plans;
