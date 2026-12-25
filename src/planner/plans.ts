/**
 * The 3-plan optimizer. Deterministic: the same balcony and household always
 * give the same plans, so it is cheap enough to re-run after every voice turn.
 *
 * Savings only count produce the household already buys. A pod that grows more
 * than the family eats is shown as harvest but never counted as money saved.
 */
import type {
  BalconyProfile, BomItem, CropSpec, FarmletPlan, HouseholdConsumeProfile,
  HydroStructure3D, HydroSystemType, PlantPlacement3D,
} from '@/types/contracts';
import { CROP_EXTRAS, CROP_LIST, CROPS, isCropId } from '@/data/crops';
import { findSpot, round, sunHoursAt, zoneAt, type Footprint } from './layout';
import type { PlannedFarmlet, PlannerHousehold, PlumbingLayout, Vec3Ft } from './types';

const WEEKS_PER_MONTH = 52 / 12;
const INR_PER_KWH = 8;
/** Water-soluble A+B feed, mixed at 5 ml of each stock per litre */
const NUTRIENT_INR_PER_LITRE = 0.8;
const TOP_UP_LITRES_PER_POD_PER_DAY = 0.1;
const RESEED_INR_PER_POD_PER_MONTH = 1.5;
const SUN_HOURS_NEEDED = { full: 6, partial: 4, low: 2.5 } as const;
/** `paybackWeeks` when a plan never pays for itself; JSON cannot carry Infinity */
export const NEVER_PAYS_BACK_WEEKS = 9999;

type Pod = { positionFt: Vec3Ft; system: HydroSystemType; pitchCm: number };

interface Draft {
  id: FarmletPlan['id'];
  title: string;
  tagline: string;
  primarySystem: HydroSystemType;
  structures: HydroStructure3D[];
  pods: Pod[];
  plumbing: PlumbingLayout;
  bom: BomItem[];
  /** Energy per day across all pumps */
  wattHoursPerDay: number;
  warnings: string[];
}

const bomItem = (
  name: string, quantity: string, estimatedCostInr: number, category: BomItem['category'],
): BomItem => ({ name, quantity, estimatedCostInr: Math.round(estimatedCostInr), category });

// --- Plan A: DWC crates -----------------------------------------------------

function draftCrates(balcony: BalconyProfile): Draft | null {
  const size = { width: 2, height: 0.9, depth: 1.3 };
  const liters = 28;
  const placed: Footprint[] = [];
  for (let i = 0; i < 2; i++) {
    const spot = findSpot(balcony, size, placed);
    if (spot) placed.push(spot);
  }
  if (!placed.length) return null;

  const powered = balcony.hasPowerOutletNearby;
  const count = placed.length;
  const pumpAt = { x: round(placed[0].x), y: size.height, z: round(placed[0].z - size.depth / 2) };
  return {
    id: 'budget_diy',
    title: 'Budget DIY Crate (DWC)',
    tagline: 'Lowest cost: storage crates, net pots and a small air pump',
    primarySystem: 'dwc',
    structures: placed.map((spot, i) => ({
      id: `dwc-crate-${i + 1}`,
      systemType: 'dwc',
      label: `DWC Crate ${'AB'[i]}`,
      positionFt: { x: spot.x, y: 0, z: spot.z },
      sizeFt: size,
      podCount: 6,
      reservoirLiters: liters,
      pumpSpec: powered
        ? { modelLabel: i ? 'Shared air line' : '5W dual-outlet air pump', gph: 0, watts: i ? 0 : 5, timerSchedule: 'Air pump on 24/7' }
        : { modelLabel: 'None (passive Kratky)', gph: 0, watts: 0, timerSchedule: 'No power needed' },
    })),
    pods: placed.flatMap((spot) =>
      [-0.27, 0.27].flatMap((dz) =>
        [-0.66, 0, 0.66].map((dx) => ({
          positionFt: { x: round(spot.x + dx), y: size.height, z: round(spot.z + dz) },
          system: 'dwc' as const,
          pitchCm: 16,
        })),
      ),
    ),
    plumbing: {
      reservoir: {
        positionFt: { x: placed[0].x, y: 0, z: placed[0].z }, sizeFt: size, liters: liters * count,
      },
      ...(powered && {
        airPump: { positionFt: pumpAt, modelLabel: '5W dual-outlet air pump', litersPerMin: 4, watts: 5 },
      }),
      tubes: powered
        ? placed.map((spot, i) => ({
            id: `air-${i + 1}`, role: 'air' as const, diameterMm: 4,
            pathFt: [pumpAt, { x: spot.x, y: size.height, z: pumpAt.z }, { x: spot.x, y: 0.1, z: spot.z }],
          }))
        : [],
    },
    bom: [
      bomItem('30L food-grade crate with lid', `${count} pcs`, 350 * count, 'structure'),
      bomItem('Foil tape to keep light out of the crates', '1 roll', 80, 'structure'),
      ...(powered ? [bomItem('5W dual-outlet air pump, tubing and air stones', '1 kit', 380, 'plumbing_motor')] : []),
      bomItem('Net pots with cocopeat-perlite plugs', `${6 * count} pcs`, 12 * 6 * count, 'nutrients_media'),
      bomItem('Water-soluble A+B nutrients', '1 starter set', 250, 'nutrients_media'),
      bomItem('pH test drops', '1 kit', 100, 'nutrients_media'),
    ],
    wattHoursPerDay: powered ? 5 * 24 : 0,
    warnings: powered ? [] : ['No socket nearby, so this uses the passive Kratky method. Growth is a little slower.'],
  };
}

// --- Plan B: vertical tower -------------------------------------------------

function draftTower(balcony: BalconyProfile): Draft | null {
  const spot = findSpot(balcony, { width: 1.5, depth: 1.5 }, []);
  const tiers = Math.min(5, Math.floor((balcony.dimensionsFt.height - 2.5) / 0.75));
  if (!spot || tiers < 3) return null;

  const baseHeight = 1.2;
  const height = round(baseHeight + 0.4 + tiers * 0.75);
  const podCount = tiers * 4;
  const liters = 40;
  const pump = {
    modelLabel: '18W submersible pump (1.8 m lift)', gph: 210, watts: 18,
    timerSchedule: '15 min on, 30 min off, 6 AM to 8 PM; 15 min every 2 hours at night',
  };
  return {
    id: 'vertical_tower',
    title: 'Vertical Balcony Tower',
    tagline: `${podCount} pods in the floor space of a small stool`,
    primarySystem: 'vertical_tower',
    structures: [{
      id: 'tower-1', systemType: 'vertical_tower', label: `Vertical Tower (${podCount} pods)`,
      positionFt: { x: spot.x, y: 0, z: spot.z },
      sizeFt: { width: 1.5, height, depth: 1.5 },
      podCount, reservoirLiters: liters, pumpSpec: pump,
    }],
    pods: Array.from({ length: podCount }, (_, i) => {
      const tier = Math.floor(i / 4);
      const angle = ((i % 4) + (tier % 2) / 2) * (Math.PI / 2);
      return {
        positionFt: {
          x: round(spot.x + 0.5 * Math.cos(angle)),
          y: round(baseHeight + 0.4 + tier * 0.75),
          z: round(spot.z + 0.5 * Math.sin(angle)),
        },
        system: 'vertical_tower' as const,
        pitchCm: 20,
      };
    }),
    plumbing: {
      reservoir: {
        positionFt: { x: spot.x, y: 0, z: spot.z },
        sizeFt: { width: 1.5, height: baseHeight, depth: 1.5 }, liters,
      },
      waterPump: { positionFt: { x: spot.x, y: 0.1, z: spot.z }, ...pump },
      // Water rises up the core and falls back past the roots, inside the column.
      tubes: [
        { id: 'riser', role: 'supply', diameterMm: 16, pathFt: [{ x: spot.x, y: 0.2, z: spot.z }, { x: spot.x, y: height, z: spot.z }] },
        { id: 'fall', role: 'return', diameterMm: 90, pathFt: [{ x: spot.x + 0.2, y: height, z: spot.z }, { x: spot.x + 0.2, y: baseHeight, z: spot.z }] },
      ],
    },
    bom: [
      bomItem(`Food-grade UPVC tower kit, ${podCount} pods`, '1 tower', 600 + 75 * podCount, 'structure'),
      bomItem('40L reservoir base', '1 pc', 500, 'structure'),
      bomItem('18W submersible pump with riser pipe', '1 kit', 600, 'plumbing_motor'),
      bomItem('Cycle timer socket', '1 pc', 350, 'plumbing_motor'),
      bomItem('Net pots with cocopeat-perlite plugs', `${podCount} pcs`, 12 * podCount, 'nutrients_media'),
      bomItem('Water-soluble A+B nutrients', '1 set', 350, 'nutrients_media'),
      bomItem('pH test drops', '1 kit', 100, 'nutrients_media'),
    ],
    wattHoursPerDay: 18 * (14 / 3 + 1.25),
    warnings: [],
  };
}

// --- Plan C: NFT rail + Dutch buckets ---------------------------------------

function draftNft(balcony: BalconyProfile, wantsBuckets: number): Draft | null {
  const POD_PITCH_FT = 0.62;
  const depth = 1.5;
  let spot: Footprint | null = null;
  let length = 5;
  for (; length >= 3 && !spot; length--) spot = findSpot(balcony, { width: length, depth }, []);
  if (!spot) return null;
  length = spot.width;

  const placed = [spot];
  const buckets: Footprint[] = [];
  for (let i = 0; i < wantsBuckets; i++) {
    const bucket = findSpot(balcony, { width: 1, depth: 1 }, placed);
    // Fruiting crops are not worth a bucket below half their light needs.
    if (!bucket || sunHoursAt(balcony, bucket.x, bucket.z) < SUN_HOURS_NEEDED.full / 2) break;
    buckets.push(bucket);
    placed.push(bucket);
  }

  const { x: cx, z: cz } = spot;
  const perChannel = Math.floor(length / POD_PITCH_FT);
  const tiers = [0, 1, 2].map((i) => ({ y: 1.6 + i * 0.95, z: round(cz + 0.45 - i * 0.45) }));
  const left = round(cx - length / 2 + 0.1);
  const right = round(cx + length / 2 - 0.1);
  const liters = 50;
  const reservoirSize = { width: 2, height: 1.2, depth: 1.3 };
  const pump = {
    modelLabel: '25W submersible pump', gph: 260, watts: 25,
    timerSchedule: 'Continuous 6 AM to 8 PM; 15 min per hour at night',
  };
  const podCount = perChannel * tiers.length;
  const start: Vec3Ft = { x: cx, y: 0.2, z: cz };
  const bucketHeight = 1;

  return {
    id: 'automated_nft',
    title: 'Automated NFT Rail',
    tagline: buckets.length
      ? 'Timer-run channels for greens, plus buckets for fruiting plants'
      : 'Timer-run channels for a steady supply of greens',
    primarySystem: 'nft',
    structures: [
      {
        id: 'nft-rack-1', systemType: 'nft', label: `3-Tier NFT Rail (${podCount} pods)`,
        positionFt: { x: cx, y: 0, z: cz }, sizeFt: { width: length, height: 3.8, depth },
        podCount, reservoirLiters: liters, pumpSpec: pump,
      },
      ...buckets.map((bucket, i): HydroStructure3D => ({
        id: `dutch-bucket-${i + 1}`, systemType: 'dutch_bucket', label: `Dutch Bucket ${i + 1}`,
        positionFt: { x: bucket.x, y: 0, z: bucket.z },
        sizeFt: { width: 1, height: bucketHeight, depth: 1 }, podCount: 1,
        // Fed from the shared 50L tank, so it adds no reservoir or pump of its own.
        reservoirLiters: 0,
        pumpSpec: { modelLabel: 'Fed by the main pump', gph: 0, watts: 0, timerSchedule: 'Follows the main pump' },
      })),
    ],
    pods: [
      ...tiers.flatMap((tier) =>
        Array.from({ length: perChannel }, (_, i) => ({
          positionFt: { x: round(cx + (i - (perChannel - 1) / 2) * POD_PITCH_FT), y: round(tier.y), z: tier.z },
          system: 'nft' as const,
          pitchCm: 19,
        })),
      ),
      ...buckets.map((bucket) => ({
        positionFt: { x: bucket.x, y: bucketHeight, z: bucket.z },
        system: 'dutch_bucket' as const,
        pitchCm: 45,
      })),
    ],
    plumbing: {
      reservoir: { positionFt: { x: cx, y: 0, z: cz }, sizeFt: reservoirSize, liters },
      waterPump: { positionFt: start, ...pump },
      tubes: [
        ...tiers.map((tier, i) => ({
          id: `nft-supply-${i + 1}`, role: 'supply' as const, diameterMm: 12,
          pathFt: [start, { x: left, y: 0.2, z: cz }, { x: left, y: round(tier.y), z: tier.z }],
        })),
        ...tiers.map((tier, i) => ({
          id: `nft-return-${i + 1}`, role: 'return' as const, diameterMm: 25,
          pathFt: [{ x: right, y: round(tier.y), z: tier.z }, { x: right, y: 1.3, z: cz }, { x: cx, y: 1.2, z: cz }],
        })),
        ...buckets.flatMap((bucket, i) => [
          {
            id: `bucket-supply-${i + 1}`, role: 'supply' as const, diameterMm: 8,
            pathFt: [start, { x: bucket.x, y: 0.2, z: cz }, { x: bucket.x, y: bucketHeight, z: bucket.z }],
          },
          {
            id: `bucket-return-${i + 1}`, role: 'return' as const, diameterMm: 16,
            pathFt: [{ x: bucket.x, y: 0.15, z: bucket.z }, { x: cx, y: 0.15, z: cz }],
          },
        ]),
      ],
    },
    bom: [
      bomItem(`Food-grade NFT channel, ${length} ft, with end caps`, '3 pcs', 3 * 140 * length, 'structure'),
      bomItem('Powder-coated 3-tier stand', '1 pc', 1400, 'structure'),
      bomItem('50L reservoir with lid', '1 pc', 550, 'structure'),
      ...(buckets.length ? [bomItem('Dutch bucket with drip fitting and clay balls', `${buckets.length} pcs`, 380 * buckets.length, 'structure')] : []),
      bomItem('25W submersible pump', '1 pc', 750, 'plumbing_motor'),
      bomItem('Supply and return tubing with fittings', '1 set', 450, 'plumbing_motor'),
      bomItem('Programmable timer socket', '1 pc', 350, 'plumbing_motor'),
      bomItem('Digital EC and pH meters', '1 set', 700, 'nutrients_media'),
      bomItem('Net pots with cocopeat-perlite plugs', `${podCount} pcs`, 12 * podCount, 'nutrients_media'),
      bomItem('Water-soluble A+B nutrients', '1 large set', 500, 'nutrients_media'),
    ],
    wattHoursPerDay: 25 * (14 + 2.5),
    warnings: [],
  };
}

// --- choosing crops ---------------------------------------------------------

function suits(crop: CropSpec, pod: Pod): boolean {
  if (crop.spacingCm > pod.pitchCm) return false;
  const needsBucket = crop.recommendedSystem === 'dutch_bucket';
  return needsBucket === (pod.system === 'dutch_bucket');
}

/** 0 when a crop would struggle, otherwise the share of its full yield. */
function lightFactor(crop: CropSpec, hours: number): number {
  const ratio = hours / SUN_HOURS_NEEDED[crop.sunlightNeeded];
  return ratio < 0.5 ? 0 : Math.min(1, ratio);
}

interface Demand { grams: Map<string, number>; pricePerKg: Map<string, number>; assumed: boolean }

function monthlyDemand(consume: PlannerHousehold): Demand {
  const demand: Demand = { grams: new Map(), pricePerKg: new Map(), assumed: false };
  for (const item of consume.items) {
    if (!isCropId(item.cropId) || item.weeklyGrams <= 0) continue;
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

function finish(draft: Draft, balcony: BalconyProfile, consume: PlannerHousehold, demand: Demand): PlannedFarmlet {
  const grown = new Map<string, { pods: number; grams: number }>();
  const placements: PlantPlacement3D[] = [];

  const unwanted = new Set(consume.doesNotWant ?? []);
  const wantedCrops = (consume.wantsToGrow ?? []).filter((id) => isCropId(id) && !unwanted.has(id)).map((id) => CROPS[id as keyof typeof CROPS]);

  draft.pods.forEach((pod, index) => {
    const { x, z } = pod.positionFt;
    const hours = sunHoursAt(balcony, x, z);
    let best: { crop: CropSpec; grams: number; score: number } | null = null;
    const fits = (crop: CropSpec) => !unwanted.has(crop.id) && suits(crop, pod) && lightFactor(crop, hours) > 0;
    // A crop they asked for gets its first pods before savings are considered.
    const asked = wantedCrops.find((crop) => fits(crop) && (grown.get(crop.id)?.pods ?? 0) < (pod.system === 'dutch_bucket' ? 1 : 2));
    for (const crop of asked ? [asked] : CROP_LIST) {
      const light = lightFactor(crop, hours);
      if (!fits(crop)) continue;
      const grams = crop.yieldGramsPerPodPerMonth * light;
      const sofar = grown.get(crop.id) ?? { pods: 0, grams: 0 };
      const unmet = Math.max(0, (demand.grams.get(crop.id) ?? 0) - sofar.grams);
      const value = (Math.min(grams, unmet) / 1000) * (demand.pricePerKg.get(crop.id) ?? 0);
      // With nothing left to replace, spread spare pods over what they like,
      // then over new crops. The tiny scores never outrank a real saving.
      // Easing off as a need is met keeps low-value daily herbs in the mix.
      const eased = value * (0.5 + 0.5 * (unmet / (demand.grams.get(crop.id) || 1)));
      const score = eased || (demand.grams.has(crop.id) ? 0.002 : 0.001) / (1 + sofar.pods);
      if (!best || score > best.score) best = { crop, grams, score };
    }
    if (!best) return;
    const sofar = grown.get(best.crop.id) ?? { pods: 0, grams: 0 };
    grown.set(best.crop.id, { pods: sofar.pods + 1, grams: sofar.grams + best.grams });
    placements.push({
      podId: `${draft.id}-pod-${index + 1}`,
      cropId: best.crop.id,
      positionFt: pod.positionFt,
      sunZoneId: zoneAt(balcony, x, z)?.id ?? 'unzoned',
    });
  });

  const harvest = [...grown].map(([cropId, { pods, grams }]) => {
    const usedGrams = Math.min(grams, demand.grams.get(cropId) ?? 0);
    return {
      cropId, pods, monthlyGrams: Math.round(grams), usedGrams: Math.round(usedGrams),
      monthlySavingsInr: Math.round((usedGrams / 1000) * (demand.pricePerKg.get(cropId) ?? 0)),
    };
  });

  const missing = wantedCrops.filter(({ id }) => !grown.has(id)).map(({ name }) => name);
  const careMinutesPerDay = draft.primarySystem === 'nft'
    ? Math.round(5 + placements.length * 0.15)
    : Math.round(5 + placements.length * 0.3);

  const bom = [
    ...draft.bom,
    bomItem(`Seeds: ${harvest.map(({ cropId }) => CROPS[cropId as keyof typeof CROPS].name).join(', ')}`, `${harvest.length} pkts`, 40 * harvest.length, 'seeds'),
  ];
  const setupCostInr = bom.reduce((sum, item) => sum + item.estimatedCostInr, 0);

  const liters = draft.plumbing.reservoir.liters;
  const solutionLitres = liters * (30 / 21) + placements.length * TOP_UP_LITRES_PER_POD_PER_DAY * 30;
  const running = Math.round(
    (draft.wattHoursPerDay * 30 / 1000) * INR_PER_KWH +
    solutionLitres * NUTRIENT_INR_PER_LITRE +
    placements.length * RESEED_INR_PER_POD_PER_MONTH,
  );
  const gross = harvest.reduce((sum, crop) => sum + crop.monthlySavingsInr, 0);
  const net = gross - running;
  // Nothing is saved until the first crop is ready, so that wait counts too.
  const firstHarvestWeeks = Math.min(...harvest.map(({ cropId }) => CROPS[cropId as keyof typeof CROPS].daysToFirstHarvest)) / 7;
  const paybackWeeks = net > 0
    ? Math.min(NEVER_PAYS_BACK_WEEKS, Math.ceil(firstHarvestWeeks + setupCostInr / (net / WEEKS_PER_MONTH)))
    : NEVER_PAYS_BACK_WEEKS;

  const wanted = [...demand.grams].reduce((sum, [id, grams]) => sum + (grams / 1000) * demand.pricePerKg.get(id)!, 0);
  const extraPods = harvest.filter(({ usedGrams }) => !usedGrams).reduce((sum, { pods }) => sum + pods, 0);

  return {
    id: draft.id, title: draft.title, tagline: draft.tagline, primarySystem: draft.primarySystem,
    structures: draft.structures, placements, bom, plumbing: draft.plumbing, harvest, careMinutesPerDay,
    economics: {
      setupCostInr,
      monthlyElectricityAndNutrientInr: running,
      monthlyGrossSavingsInr: gross,
      monthlyNetSavingsInr: net,
      annualNetSavingsInr: net * 12,
      paybackWeeks,
    },
    coveragePercent: wanted ? Math.round((gross / wanted) * 100) : 0,
    warnings: [
      ...draft.warnings,
      ...(draft.wattHoursPerDay && !balcony.hasPowerOutletNearby ? ['This needs a weatherproof socket on the balcony.'] : []),
      ...(consume.monthlyBudgetCapInr > 0 && setupCostInr > consume.monthlyBudgetCapInr ? [`Setup is ₹${setupCostInr - consume.monthlyBudgetCapInr} over your budget.`] : []),
      ...(missing.length ? [`This setup has no suitable spot for ${missing.join(', ')}.`] : []),
      ...(consume.careMinutesPerDay && careMinutesPerDay > consume.careMinutesPerDay ? [`Needs about ${careMinutesPerDay} minutes a day, more than the ${consume.careMinutesPerDay} you have.`] : []),
      ...(net <= 0 ? ['At this size it costs more to run than it saves.'] : []),
      ...(placements.length < draft.pods.length ? [`${draft.pods.length - placements.length} pods are left empty because they get too little sun.`] : []),
      ...(extraPods ? [`${extraPods} pods grow crops you do not buy now. They are not counted as savings.`] : []),
      ...(demand.assumed ? ['Based on typical vegetables until you tell us what you buy.'] : []),
    ],
  };
}

/**
 * Up to three plans, always in A, B, C order. A plan that physically cannot fit
 * the balcony, or where nothing would grow, is left out.
 */
export function generateFarmletPlans(balcony: BalconyProfile, consume: PlannerHousehold): PlannedFarmlet[] {
  const demand = monthlyDemand(consume);
  const bucketCrops = [...new Set([...demand.grams.keys(), ...(consume.wantsToGrow ?? [])])].filter((id) => !consume.doesNotWant?.includes(id) && isCropId(id) && CROPS[id].recommendedSystem === 'dutch_bucket');
  const drafts = [
    draftCrates(balcony),
    draftTower(balcony),
    draftNft(balcony, Math.min(3, Math.max(2, bucketCrops.length))),
  ];
  return drafts
    .filter((draft): draft is Draft => draft !== null)
    .map((draft) => finish(draft, balcony, consume, demand))
    .filter((plan) => plan.placements.length > 0);
}
