import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CROP_LIST, CROPS, isCropId } from '@/data/crops';
import { MOCK_BALCONY_PROFILE as balcony, MOCK_HOUSEHOLD_PROFILE as household } from '@/types/fixtures';
import { recommendPlan } from './advice';
import { generateCareSchedule } from './care';
import { generateFarmletPlans, NEVER_PAYS_BACK_WEEKS } from './plans';

const plans = generateFarmletPlans(balcony, household);

test('crop database has 16 well-formed crops', () => {
  assert.equal(CROP_LIST.length, 16);
  for (const crop of CROP_LIST) {
    assert.ok(crop.ecRange[0] < crop.ecRange[1] && crop.phRange[0] < crop.phRange[1], crop.id);
    assert.ok(!('aliases' in crop), 'extras must not leak into CropSpec');
  }
});

test('three plans, in the price bands from the brief', () => {
  assert.deepEqual(plans.map((p) => p.id), ['budget_diy', 'vertical_tower', 'automated_nft']);
  const [a, b, c] = plans.map((p) => p.economics.setupCostInr);
  assert.ok(a >= 1500 && a <= 2200, `A ${a}`);
  assert.ok(b >= 3500 && b <= 4800, `B ${b}`);
  assert.ok(c >= 6500 && c <= 9000, `C ${c}`);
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
  assert.deepEqual(generateFarmletPlans(dark, household), []);
  const tiny = { ...balcony, dimensionsFt: { length: 2.5, width: 2, height: 9 }, obstructions: [] };
  assert.ok(!generateFarmletPlans(tiny, household).some((p) => p.id === 'automated_nft'));
  const [crate] = generateFarmletPlans({ ...balcony, hasPowerOutletNearby: false }, household);
  assert.equal(crate.plumbing.airPump, undefined);
  const early = generateFarmletPlans(balcony, { ...household, items: [] });
  assert.equal(early.length, 3);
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
      const explained = plan.warnings.some((line) => line.includes('no suitable spot'));
      assert.ok(planted !== explained, `${wanted} in ${plan.id}`);
    }
  }
});

test('experience and time change the recommendation', () => {
  const rich = { ...household, monthlyBudgetCapInr: 50_000 };
  assert.notEqual(recommendPlan(plans, { ...rich, experienceLevel: 'beginner' })?.primarySystem, 'nft');
  const quickest = Math.min(...plans.map((plan) => plan.careMinutesPerDay));
  const pick = recommendPlan(plans, { ...rich, experienceLevel: 'experienced', careMinutesPerDay: quickest });
  assert.equal(pick?.careMinutesPerDay, quickest);
  const [plan] = generateFarmletPlans(balcony, { ...household, careMinutesPerDay: 1 });
  assert.ok(plan.warnings.some((line) => line.includes('minutes a day')));
});
