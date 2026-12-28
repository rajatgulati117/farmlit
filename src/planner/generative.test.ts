import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { CROP_EXTRAS, CROPS, type CropId } from '@/data/crops';
import type { BalconyProfile } from '@/types/contracts';
import { MOCK_BALCONY_PROFILE as balcony, MOCK_HOUSEHOLD_PROFILE as household } from '@/types/fixtures';
import { channelsOf } from './custom';
import { checkAndRepair, designFarmletWithAi, plainReason, type Proposal } from './generative';
import { createSpace, usableFloorSqFt } from './layout';
import { designFarmlet, readBrief } from './plans';
import { CROP_CARDS } from './rag/crops';
import { HARDWARE_FACTS } from './rag/hardware';

const free = { ...household, monthlyBudgetCapInr: 0 };
const wall: Proposal = {
  system: 'nft_wall', tiers: 6, channelsPerTier: 2, podsPerChannel: 10, tierSpacingFt: 1, podSpacingFt: 0.5,
  centerXFt: 4.9, centerZFt: 3.4, alongSideWall: false, feed: 'medium', crops: ['palak', 'pudina'],
};
const repair = (proposals: Proposal[], b: BalconyProfile = balcony, h = free) => checkAndRepair(createSpace(b), readBrief(b, h, {}), proposals);

const realFetch = globalThis.fetch, saved = { ...process.env };
afterEach(() => { globalThis.fetch = realFetch; process.env = { ...saved }; });
/** Answers each call with the next reply: a string is the model's text, a number is an HTTP error */
function fakeModel(replies: (string | number | { finish: string })[]) {
  const calls: { url: string; body: { model: string; reasoning_effort: string; messages: { content: string }[] } }[] = [];
  process.env.SARVAM_API_KEY = 'test';
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init.body)) });
    const reply = replies[calls.length - 1];
    if (typeof reply === 'number') return new Response('no', { status: reply });
    return Response.json({ choices: [typeof reply === 'string' ? { message: { content: reply }, finish_reason: 'stop' } : { message: { content: '' }, finish_reason: reply.finish }] });
  }) as typeof fetch;
  return calls;
}

test('every crop and hardware fact is complete', () => {
  assert.equal(CROP_CARDS.length, Object.keys(CROPS).length);
  for (const card of CROP_CARDS) assert.ok(card.rootDepthCm > 0 && card.canopyHeightCm > 0 && card.note, card.id);
  assert.equal(new Set(HARDWARE_FACTS.map(({ id }) => id)).size, HARDWARE_FACTS.length);
  for (const { text, source } of HARDWARE_FACTS) assert.ok(text && source);
});

test('an 8 x 4 ft balcony can hold more than 150 plants, and none is crowded or in the dark', () => {
  const [plan] = designFarmlet(balcony, free).plans;
  assert.ok(plan.space.plants >= 150, `${plan.space.plants}`);
  const wide = plan.structures.find(({ customSpec }) => customSpec && customSpec.channelsPerTier > 1)!;
  assert.ok(wide);
  for (const { cropId, positionFt: p } of plan.placements) {
    const crop = CROPS[cropId as CropId];
    const near = plan.placements.filter(({ positionFt: q }) => q !== p && Math.abs(q.y - p.y) < 0.01 && Math.hypot(q.x - p.x, q.z - p.z) * 30.48 < crop.spacingCm - 0.1);
    assert.equal(near.length, 0, `${cropId} is crowded`);
    assert.ok(p.y <= 6.5 && p.x > 0 && p.x < 8 && p.z > 0 && p.z < 4);
  }
});

test('crops that need different feeds never share a tank, and electricity is free', () => {
  for (const plan of designFarmlet(balcony, free).plans) {
    for (const tank of plan.tanks) {
      assert.equal(new Set(tank.cropIds.map((id) => CROP_EXTRAS[id as CropId].feedGroup)).size, 1);
      assert.ok(tank.ecRange[0] <= tank.ecRange[1] && tank.phRange[0] <= tank.phRange[1]);
    }
    assert.equal(plan.nutrientZones.reduce((sum, zone) => sum + zone.plants, 0), plan.placements.length);
    assert.deepEqual(plan.reasoningSteps.map(({ stage }) => stage), ['volume_map', 'agronomy_rag', 'nutrient_zones', 'structure_synthesis', 'fit_validation']);
    // Feed, topping up and reseeding only: about 2 rupees a leafy plant and 26 a fruiting one, plus tank changes
    const fruiting = plan.placements.filter(({ cropId }) => CROPS[cropId as CropId].category === 'fruiting').length;
    const litres = plan.tanks.reduce((sum, { liters }) => sum + liters, 0);
    const feedOnly = litres * (30 / 21) * 0.8 + fruiting * 25.5 + (plan.placements.length - fruiting) * 3.9;
    assert.ok(Math.abs(plan.economics.monthlyElectricityAndNutrientInr - feedOnly) <= 1);
  }
});

test('a sound proposal is built as it is', () => {
  const { kits, repairs } = repair([wall]);
  assert.deepEqual(repairs, []);
  assert.equal(kits[0].pods.length, 120);
  assert.deepEqual([kits[0].spot.x, kits[0].spot.z], [4.9, 3.4]);
  assert.equal(channelsOf(kits[0].spec!).length, 12);
});

test('a proposal that breaks a rule is moved, made smaller or left out', () => {
  const problem = (change: Partial<Proposal>, ...before: Proposal[]) => {
    const { kits, repairs } = repair([...before, { ...wall, ...change }]);
    const { length, width } = balcony.dimensionsFt;
    for (const { spot: s } of kits) assert.ok(s.x - s.width / 2 >= -0.02 && s.x + s.width / 2 <= length + 0.02 && s.z - s.depth / 2 >= -0.02 && s.z + s.depth / 2 <= width + 0.02);
    return { kits, text: repairs.join() };
  };
  assert.match(problem({ centerXFt: 40 }).text, /moved.*outside/);
  assert.match(problem({ centerXFt: 3, centerZFt: 2 }).text, /AC air/);
  assert.match(problem({ centerZFt: 2 }).text, /moved/);
  assert.match(problem({ podsPerChannel: 15 }).text, /made smaller/);
  assert.match(problem({}, wall).text, /NFT wall 2/);
  const silly = problem({ tiers: 99, channelsPerTier: 0, podsPerChannel: NaN, tierSpacingFt: -4, centerXFt: NaN });
  assert.ok(silly.kits.every(({ pods }) => pods.every(({ y }) => y <= 6.5)));
  assert.deepEqual(repair([wall], { ...balcony, hasPowerOutletNearby: false }).kits, []);
});

test('the model designs the first plan, and its slips are corrected', async () => {
  const calls = fakeModel([JSON.stringify({ reason: 'One tall wall by the railing gets the best light. It has 999 plants.', structures: [{ ...wall, channelsPerTier: 3, centerXFt: 4 }] })]);
  const design = await designFarmletWithAi(balcony, free);
  assert.ok(design.ai?.used, design.ai?.note);
  assert.equal(design.plans[0].designedBy, 'ai');
  assert.ok(design.plans[0].space.plants >= 150);
  const told = design.plans[0].reasoningSteps.map(({ summary }) => summary).join(' ');
  assert.match(told, /best light/);
  assert.doesNotMatch(told, /999/);
  assert.equal(new Set(design.plans.map(({ id }) => id)).size, design.plans.length);
  assert.equal(calls[0].url, 'https://api.sarvam.ai/v2/chat/completions');
  assert.deepEqual([calls[0].body.model, calls[0].body.reasoning_effort], ['glm5.3-flash', 'low']);
});

test('when the model fails, the family still gets our own plan', async () => {
  const own = designFarmlet(balcony, free);
  for (const replies of [[500, 500], [{ finish: 'length' }, '{"structures": ['], ['{"reason":"x","structures":[]}', '{"reason":"x","structures":[{"system":"hoverboard"}]}']]) {
    const calls = fakeModel(replies);
    const design = await designFarmletWithAi(balcony, free);
    assert.equal(calls.length, 2);
    assert.equal(design.ai?.used, false);
    assert.deepEqual(design.plans, own.plans);
  }
  delete process.env.SARVAM_API_KEY;
  assert.equal((await designFarmletWithAi(balcony, free)).ai?.used, false);
});

test('the model and address come from the environment', async () => {
  process.env.SARVAM_TOKEN_FACTORY_MODEL = 'glm5.3';
  process.env.SARVAM_TOKEN_FACTORY_URL = 'https://example.test/v9/';
  const calls = fakeModel([500, 500]);
  await designFarmletWithAi(balcony, free);
  assert.deepEqual(calls.map(({ body }) => body.model), ['glm5.3', 'glm5.3-flash']);
  assert.equal(calls[0].url, 'https://example.test/v9/chat/completions');
});

test('a budget and refused crops also bind the model', async () => {
  fakeModel([JSON.stringify({ reason: '', structures: [wall, wall, { ...wall, system: 'tower' }] })]);
  const { plans } = await designFarmletWithAi(balcony, { ...household, monthlyBudgetCapInr: 12_000, doesNotWant: ['palak'] });
  for (const plan of plans) {
    assert.ok(plan.economics.setupCostInr <= 12_000);
    assert.ok(plan.placements.every(({ cropId }) => cropId !== 'palak'));
  }
});

test('the reason keeps plain words only', () => {
  assert.equal(plainReason('It suits you. It holds 200 plants! It is *bold*. Light is best there.'), 'It suits you. Light is best there.');
  assert.equal(plainReason(null), '');
  assert.ok(usableFloorSqFt(createSpace(balcony)) > 0);
});
