import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BalconyProfile, Obstruction } from '@/types/contracts';
import { CROP_EXTRAS, CROP_LIST, CROPS, isCropId, type CropId } from '@/data/crops';
import { MOCK_BALCONY_PROFILE as balcony, MOCK_HOUSEHOLD_PROFILE as household } from '@/types/fixtures';
import { recommendPlan } from './advice';
import { generateCareSchedule } from './care';
import { compareSavings } from './compare';
import { designFarmlet, generateFarmletPlans, NEVER_PAYS_BACK_WEEKS } from './plans';
import { CROP_CARDS } from './rag/crops';
import { planSowing } from './sowing';
import type { PlannedFarmlet } from './types';

const plans = generateFarmletPlans(balcony, household);

test('crop database has 16 well-formed crops', () => {
  assert.equal(CROP_LIST.length, 16);
  for (const crop of CROP_LIST) {
    assert.ok(crop.ecRange[0] < crop.ecRange[1] && crop.phRange[0] < crop.phRange[1], crop.id);
    assert.ok(!('aliases' in crop), 'extras must not leak into CropSpec');
  }
});

const roomy = { ...household, monthlyBudgetCapInr: 0 };
const open = (length: number, width: number, extra: Partial<BalconyProfile> = {}): BalconyProfile =>
  ({ ...balcony, dimensionsFt: { length, width, height: 9 }, obstructions: [], ...extra });
const eats = (times: number) => ({
  ...roomy, items: household.items.map((item) => ({ ...item, weeklyGrams: item.weeklyGrams * times, weeklySpendInr: item.weeklySpendInr! * times })),
});

test('crops that share a feed group can share a tank', () => {
  for (const group of ['mild', 'medium']) {
    const crops = CROP_LIST.filter(({ id }) => CROP_EXTRAS[id as CropId].feedGroup === group);
    for (const key of ['ecRange', 'phRange'] as const) {
      assert.ok(Math.max(...crops.map((c) => c[key][0])) <= Math.min(...crops.map((c) => c[key][1])), `${group} ${key}`);
    }
  }
  for (const plan of generateFarmletPlans(open(16, 6), eats(2))) {
    assert.equal(plan.tanks.length, plan.structures.length);
    for (const { ecRange, phRange, structureId } of plan.tanks) {
      assert.ok(ecRange[0] <= ecRange[1] && phRange[0] <= phRange[1], structureId);
    }
  }
});

test('plans grow with the family, and with the balcony when the family needs it', () => {
  const saved = (b: BalconyProfile, h: typeof roomy) => generateFarmletPlans(b, h, { priority: 'most_savings' })[0].economics.monthlyNetSavingsInr;
  assert.ok(saved(open(16, 6), eats(3)) > saved(open(16, 6), roomy) * 1.5);
  assert.ok(saved(open(16, 6), eats(3)) > saved(open(5, 3), eats(3)));
});

test('budget is a hard limit, and an impossible one is explained', () => {
  for (const budget of [1000, 2000, 5000, 10_000]) {
    const { status, plans: found } = designFarmlet(balcony, { ...household, monthlyBudgetCapInr: budget });
    assert.equal(status, 'ok');
    for (const plan of found) assert.ok(plan.economics.setupCostInr <= budget, `${budget}: ${plan.economics.setupCostInr}`);
  }
  const broke = designFarmlet(balcony, { ...household, monthlyBudgetCapInr: 300 });
  assert.equal(broke.status, 'over_budget');
  assert.equal(broke.plans.length, 1);
  assert.match(broke.message, /300/);
});

test('the first plan holds the most plants, and every limit still applies', () => {
  const sizes = [[5, 3], [8, 4], [10, 3], [12, 5]] as const;
  for (const [length, width] of sizes) {
    for (const h of [roomy, eats(3), { ...household, monthlyBudgetCapInr: 3000 }, { ...roomy, careMinutesPerDay: 15 }]) {
      const [first, ...others] = generateFarmletPlans(open(length, width), h);
      assert.equal(first.goal, 'most_plants');
      assert.equal(first.space.plants, first.placements.length);
      // Plans within 5% count as equally full, and then the better saving wins.
      for (const other of others) assert.ok(first.space.plants >= other.space.plants * 0.95, `${length}x${width}: ${other.goal} holds more`);
      // With little care time, a partly empty unit can beat a smaller full one.
      if (!('careMinutesPerDay' in h)) assert.equal(first.placements.length, first.structures.reduce((sum, s) => sum + s.podCount, 0), 'no empty slots');
      if (h.monthlyBudgetCapInr) assert.ok(first.economics.setupCostInr <= h.monthlyBudgetCapInr);
      if ('careMinutesPerDay' in h) assert.ok(first.careMinutesPerDay <= 15);
    }
  }
});

test('more money or a bigger balcony never means fewer plants', () => {
  const count = (b: BalconyProfile, budget: number) => generateFarmletPlans(b, { ...household, monthlyBudgetCapInr: budget })[0].space.plants;
  const byBudget = [1000, 2000, 5000, 10_000, 20_000].map((budget) => count(balcony, budget));
  assert.deepEqual(byBudget, [...byBudget].sort((a, b) => a - b));
  const bySize = ([[5, 3], [8, 4], [12, 5]] as const).map(([length, width]) => count(open(length, width), 0));
  assert.deepEqual(bySize, [...bySize].sort((a, b) => a - b));
});

test('a large terrace with a large budget is planned quickly and still filled', () => {
  const started = performance.now();
  const [plan] = generateFarmletPlans(open(20, 14), { ...household, monthlyBudgetCapInr: 100_000 });
  const seconds = (performance.now() - started) / 1000;
  // This once took 17 to 23 seconds. It now takes about 2 here, so 7 leaves room for a slow computer.
  assert.ok(seconds < 7, `took ${seconds.toFixed(1)} seconds`);
  assert.ok(plan.space.plants >= 520, `${plan.space.plants} plants`);
});

test('a plan that grows more than the family eats says so', () => {
  const [plan] = generateFarmletPlans(open(12, 5), roomy);
  assert.ok(plan.surplusPercent > 50);
  assert.ok(plan.warnings.some((line) => line.includes(`${plan.surplusPercent}% of the harvest`)));
  if (plan.economics.monthlyNetSavingsInr < 0) assert.ok(plan.warnings.includes('This costs more to run than it saves.'));
});

test('the plan called Most Savings saves the most, and ids are unique', () => {
  for (const h of [household, roomy, eats(2)]) {
    const found = generateFarmletPlans(balcony, h, { priority: 'most_savings' });
    assert.equal(found[0].goal, 'most_savings');
    assert.equal(new Set(found.map(({ id }) => id)).size, found.length);
    assert.ok(found.every((p) => p.economics.monthlyNetSavingsInr <= found[0].economics.monthlyNetSavingsInr));
  }
});

/** Independent of layout.ts: can a 2 ft square slide from the door to beside every unit? */
function walkable(b: BalconyProfile, plan: PlannedFarmlet, door: { x: number; z: number }): boolean {
  const { length, width } = b.dimensionsFt;
  const boxes = plan.structures.map(({ positionFt: p, sizeFt: s }) => [p.x - s.width / 2, p.x + s.width / 2, p.z - s.depth / 2, p.z + s.depth / 2]);
  const clear = (x: number, z: number) => x >= 1 && x <= length - 1 && z >= 1 && z <= width - 1 &&
    boxes.every(([x0, x1, z0, z1]) => x + 1 <= x0 + 1e-6 || x - 1 >= x1 - 1e-6 || z + 1 <= z0 + 1e-6 || z - 1 >= z1 - 1e-6);
  const seen = new Set<string>();
  const queue = [door];
  while (queue.length) {
    const { x, z } = queue.pop()!;
    if (seen.has(`${x},${z}`) || !clear(x, z)) continue;
    seen.add(`${x},${z}`);
    queue.push({ x: x + 0.25, z }, { x: x - 0.25, z }, { x, z: z + 0.25 }, { x, z: z - 0.25 });
  }
  const stood = [...seen].map((key) => key.split(',').map(Number));
  return boxes.every(([x0, x1, z0, z1]) => stood.some(([x, z]) =>
    Math.max(x0 - x, x - x1, 0) <= 3 && Math.max(z0 - z, z - z1, 0) <= 3));
}

test('a 2 ft walkway always reaches every unit', () => {
  for (const [length, width] of [[5, 3], [8, 4], [10, 3], [12, 5], [4, 9], [24, 8]]) {
    const b = open(length, width);
    for (const plan of generateFarmletPlans(b, eats(2))) assert.ok(walkable(b, plan, { x: length / 2, z: 1 }), `${length}x${width} ${plan.tagline}`);
  }
  assert.equal(designFarmlet(open(8, 1.8), household).status, 'no_space');
});

test('low beams, AC air and requested empty areas are respected', () => {
  const bounds = { x: 0, z: 0, width: 1, depth: 1 };
  const under = (from: number) => generateFarmletPlans(
    { ...open(8, 4), obstructions: [{ type: 'protrusion', label: 'Beam', bounds, heightFt: { from, to: 9 } } as Obstruction] }, roomy);
  assert.ok(under(7).some((p) => p.structures.some(({ systemType }) => systemType === 'vertical_tower')));
  // A beam at 4 ft is too low for a tower or a fruiting plant, and to walk under.
  assert.deepEqual(under(4), []);
  for (const plan of generateFarmletPlans(balcony, roomy)) {
    const ac = balcony.obstructions.find(({ type }) => type === 'ac_unit')!.bounds;
    for (const { positionFt: p, sizeFt: s } of plan.structures) {
      assert.ok(p.x - s.width / 2 >= (ac.x + ac.width) * 8 - 0.01 || p.z - s.depth / 2 >= (ac.z + ac.depth) * 4 + 2 - 0.01, 'in the AC air');
    }
  }
  const zone = { label: 'Left', bounds: { x: 0, z: 0, width: 0.4, depth: 1 } };
  for (const plan of generateFarmletPlans(open(8, 4), roomy, { extraKeepOutZones: [zone] })) {
    for (const { positionFt: p, sizeFt: s } of plan.structures) assert.ok(p.x - s.width / 2 >= 3.2 - 0.01);
  }
});

test('a rail along a side wall keeps its plants inside its footprint', () => {
  const [plan] = generateFarmletPlans(open(3.6, 12), roomy, { avoidSystems: ['vertical_tower', 'dwc', 'dutch_bucket'] });
  assert.ok(plan.structures.some(({ rotationYDeg }) => rotationYDeg === 90));
  for (const { positionFt: p } of plan.placements) {
    assert.ok(plan.structures.some(({ positionFt: at, sizeFt: size }) =>
      Math.abs(p.x - at.x) <= size.width / 2 && Math.abs(p.z - at.z) <= size.depth / 2));
  }
});

test('structures stay inside the balcony, clear of obstructions and each other', () => {
  const { length, width, height } = balcony.dimensionsFt;
  for (const plan of plans) {
    const boxes = plan.structures.map(({ positionFt: p, sizeFt: s }) => ({ x0: p.x - s.width / 2, x1: p.x + s.width / 2, z0: p.z - s.depth / 2, z1: p.z + s.depth / 2, h: s.height }));
    const blocked = balcony.obstructions.map(({ bounds: b }) => ({ x0: b.x * length, x1: (b.x + b.width) * length, z0: b.z * width, z1: (b.z + b.depth) * width }));
    boxes.forEach((box, i) => {
      assert.ok(box.x0 >= 0 && box.x1 <= length && box.z0 >= 0 && box.z1 <= width && box.h <= height, plan.id);
      for (const other of [...blocked, ...boxes.slice(i + 1)]) {
        const clash = box.x0 < other.x1 - 0.02 && other.x0 < box.x1 - 0.02 && box.z0 < other.z1 - 0.02 && other.z0 < box.z1 - 0.02;
        assert.ok(!clash, `${plan.id} structure ${i} overlaps`);
      }
    });
    for (const { positionFt: p } of plan.placements) {
      assert.ok(boxes.some((b) => p.x >= b.x0 && p.x <= b.x1 && p.z >= b.z0 && p.z <= b.z1), 'pod sits on a structure');
    }
  }
});

test('the money adds up and surplus is never counted as savings', () => {
  for (const plan of plans) {
    const e = plan.economics;
    assert.equal(e.setupCostInr, plan.bom.reduce((sum, item) => sum + item.estimatedCostInr, 0));
    assert.equal(e.monthlyNetSavingsInr, e.monthlyGrossSavingsInr - e.monthlyElectricityAndNutrientInr);
    assert.equal(e.annualNetSavingsInr, e.monthlyNetSavingsInr * 12);
    for (const crop of plan.harvest) {
      const item = household.items.find(({ cropId }) => cropId === crop.cropId);
      assert.ok(crop.usedGrams <= Math.ceil((item?.weeklyGrams ?? 0) * (52 / 12)), crop.cropId);
    }
    assert.ok(plan.coveragePercent >= 0 && plan.coveragePercent <= 100);
  }
});

test('fruiting crops only go in buckets', () => {
  for (const plan of plans) {
    const buckets = plan.structures.filter((s) => s.systemType === 'dutch_bucket').length;
    const fruiting = plan.placements.filter(({ cropId }) => isCropId(cropId) && CROPS[cropId].category === 'fruiting').length;
    assert.ok(fruiting <= buckets, plan.id);
  }
});

test('hard balconies: dark, tiny, unpowered, or with no interview yet', () => {
  const dark = { ...balcony, avgDailySunHours: 1, sunZones: balcony.sunZones.map((z) => ({ ...z, estimatedSunHours: 1, exposure: 'low' as const })) };
  assert.equal(designFarmlet(dark, household).status, 'no_light');
  for (const plan of generateFarmletPlans({ ...balcony, hasPowerOutletNearby: false }, household)) {
    assert.ok(!plan.plumbing.airPump && !plan.plumbing.waterPump);
    assert.ok(plan.structures.every(({ pumpSpec }) => pumpSpec.watts === 0));
  }
  const early = generateFarmletPlans(balcony, { ...household, items: [] });
  assert.ok(early.length > 0);
  assert.ok(early.every((p) => p.warnings.some((w) => w.startsWith('Based on typical'))));
  assert.doesNotThrow(() => JSON.stringify(early));
});

test('care schedule is ordered, in range, and speaks the chosen language', () => {
  for (const plan of plans) {
    const schedule = generateCareSchedule(plan, 'hi');
    const { tasks } = schedule;
    assert.equal(new Set(tasks.map((t) => t.id)).size, tasks.length, 'ids are unique');
    tasks.forEach((task, i) => {
      assert.equal(task.week, Math.ceil(task.day / 7));
      assert.ok(task.day <= schedule.totalWeeks * 7 && (!i || task.day >= tasks[i - 1].day));
      assert.match(task.voiceScript, /[\u0900-\u097F]/);
    });
    for (const id of new Set(plan.placements.map((p) => p.cropId))) {
      const name = CROPS[id as keyof typeof CROPS].name.replace(/\s*\(.*\)/, '');
      assert.ok(tasks.some((t) => t.category === 'harvest' && t.title.includes(name)), `${id} is harvested`);
    }
  }
});

if (process.env.SHOW) {
  for (const p of plans) console.log(p.id, p.economics, p.coveragePercent, p.warnings, p.harvest, p.structures.map((s) => [s.id, s.positionFt]), p.economics.paybackWeeks === NEVER_PAYS_BACK_WEEKS);
}

test('sowing is spread over weeks without changing how much is grown', () => {
  const [full] = generateFarmletPlans(open(12, 5), { ...eats(2), wantsToGrow: ['lettuce', 'dhaniya', 'methi', 'cherry_tomato'] });
  for (const plan of [...plans, full]) {
    for (const { cropId, pods, monthlyGrams } of plan.harvest) {
      const batches = plan.sowingPlan.filter((batch) => batch.cropId === cropId);
      assert.equal(batches.reduce((sum, { plants }) => sum + plants, 0), pods);
      assert.equal(new Set(batches.map(({ week }) => week)).size, batches.length);
      // Over a year of steady harvests, the batches add up to the planner's own monthly figure.
      const monthly = batches.reduce((sum, { gramsPerHarvest, repeatDays }) => sum + (gramsPerHarvest * 365) / 12 / repeatDays, 0);
      assert.ok(Math.abs(monthly - monthlyGrams) <= batches.length * 3, `${cropId}: ${monthly} and ${monthlyGrams}`);
    }
    // Every sowing, move and first harvest in the plan is a task on that day.
    const { tasks, totalWeeks } = generateCareSchedule(plan, 'en');
    for (const { cropId, plants, sowDay, firstHarvestDay } of plan.sowingPlan) {
      const line = `${CROPS[cropId as CropId].name.replace(/\s*\(.*\)/, '')} (${plants})`;
      assert.ok(tasks.some(({ id, title }) => id.endsWith(`d${sowDay}-sow`) && title.includes(line)), `sow ${line}`);
      if (firstHarvestDay <= totalWeeks * 7) assert.ok(tasks.some(({ id, title }) => id.endsWith(`d${firstHarvestDay}-harvest`) && title.includes(line)), `harvest ${line}`);
    }
  }
  assert.ok(full.sowingPlan.some(({ week }) => week > 3));
  const lettuce = (count: number) => planSowing({ placements: Array.from({ length: count }, (_, i) => ({ podId: `${i}`, cropId: 'lettuce', positionFt: { x: 0, y: 0, z: 0 }, sunZoneId: '' })) });
  assert.deepEqual(lettuce(12).map(({ plants, week }) => [plants, week]), [[2, 1], [2, 2], [2, 3], [2, 4], [2, 5], [2, 6]]);
  assert.deepEqual(lettuce(2).map(({ week, firstHarvestDay }) => [week, firstHarvestDay]), [[1, 42], [4, 63]]);
});

test('savings come as a range around the middle estimate', () => {
  for (const plan of [...plans, ...generateFarmletPlans(balcony, roomy), ...generateFarmletPlans(open(12, 5), eats(3))]) {
    const { economics: e, savingsRange: { monthlyNetInr: [low, high], paybackWeeks: [soonest, latest] } } = plan;
    assert.ok(low <= e.monthlyNetSavingsInr && e.monthlyNetSavingsInr <= high && low < high, `${low} ${e.monthlyNetSavingsInr} ${high}`);
    assert.ok(soonest <= e.paybackWeeks && e.paybackWeeks <= latest);
    assert.ok(low >= -e.monthlyElectricityAndNutrientInr - 10, 'it cannot lose more than it costs to run');
  }
});

test('the plan that saves most stands beside the fullest one, or its absence is explained', () => {
  const big = compareSavings(generateFarmletPlans(open(10, 5), roomy))!;
  assert.equal(big.fullest.goal, 'most_plants');
  assert.ok(big.saver && big.saver.economics.monthlyNetSavingsInr > 0 && big.fullest.economics.monthlyNetSavingsInr < 0);
  assert.match(big.note, /^Most Plants holds \d+ plants and costs about .* Most Savings holds \d+ and could save /);
  const alone = [big.fullest], good = { ...big.saver, goal: 'most_plants' as const };
  assert.match(compareSavings(alone)!.note, /^No plan is likely to save money here/);
  assert.match(compareSavings([good])!.note, /^The fullest plan also saves the most/);
  assert.equal(compareSavings([{ ...good, goal: 'lowest_cost' }]), null);
  assert.equal(compareSavings([]), null);
});

test('every crop in a plan has a reason from the knowledge base', () => {
  for (const { cropReasons } of generateFarmletPlans(balcony, { ...household, items: [] })) assert.ok(cropReasons.every(({ reason }) => !reason.includes('You buy it')));
  for (const plan of [...plans, ...generateFarmletPlans(open(12, 5), { ...roomy, wantsToGrow: ['lettuce', 'cherry_tomato'] })]) {
    assert.deepEqual(plan.cropReasons.map(({ cropId, plants }) => [cropId, plants]), plan.harvest.map(({ cropId, pods }) => [cropId, pods]));
    for (const { cropId, reason } of plan.cropReasons) {
      assert.ok(reason.includes(CROP_CARDS.find(({ id }) => id === cropId)!.note), cropId);
      assert.match(reason, /^(You asked for it|You buy it now|It fills space).* Its plants get about [\d.]+( to [\d.]+)? hours of sun\./);
if (['lettuce', 'cherry_tomato'].includes(cropId) && !plans.includes(plan)) assert.match(reason, /^You asked for it/);
    }
  }
});

test('crops they do not want are never planted', () => {
  const crops = new Set(plans.flatMap((plan) => plan.placements.map(({ cropId }) => cropId)));
  const [refused] = crops;
  for (const plan of generateFarmletPlans(balcony, { ...household, doesNotWant: [refused] })) {
    assert.ok(plan.placements.every(({ cropId }) => cropId !== refused));
  }
});

test('a crop they ask for is planted where it can grow, and explained where it cannot', () => {
  for (const wanted of ['bok_choy', 'brinjal', 'strawberry', 'chaulai', 'capsicum']) {
    for (const plan of generateFarmletPlans(balcony, { ...household, wantsToGrow: [wanted] })) {
      const planted = plan.placements.some(({ cropId }) => cropId === wanted);
      const explained = plan.warnings.some((line) => line.startsWith('There is no suitable spot'));
      assert.ok(planted !== explained, `${wanted} in ${plan.id}`);
    }
  }
});

test('experience and care time shape the plans', () => {
  for (const plan of generateFarmletPlans(open(16, 6), { ...eats(3), experienceLevel: 'beginner' })) {
    assert.ok(plan.structures.every(({ systemType }) => systemType !== 'nft'));
  }
  for (const plan of generateFarmletPlans(balcony, { ...roomy, careMinutesPerDay: 9 })) assert.ok(plan.careMinutesPerDay <= 9);
  const [rushed] = generateFarmletPlans(balcony, { ...household, careMinutesPerDay: 1 });
  assert.ok(rushed.warnings.some((line) => line.includes('minutes a day')));
  assert.equal(recommendPlan(plans), plans[0]);
});
