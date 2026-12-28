import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { CROP_EXTRAS, CROPS, type CropId } from '@/data/crops';
import type { BalconyProfile } from '@/types/contracts';
import { MOCK_BALCONY_PROFILE as balcony, MOCK_HOUSEHOLD_PROFILE as household } from '@/types/fixtures';
import { channelsOf } from './custom';
import { checkAndRepair, designFarmletWithAi, plainReason, type Proposal } from './generative';
import { createSpace } from './layout';
import { designFarmlet, readBrief } from './plans';
import { CROP_CARDS } from './rag/crops';
import { HARDWARE_FACTS } from './rag/hardware';

const free = { ...household, monthlyBudgetCapInr: 0 };
const wall: Proposal = {
  system: 'nft_wall', tiers: 6, channelsPerTier: 2, podsPerChannel: 10, tierSpacingFt: 1,
  place: 'railing', feed: 'medium', crops: ['palak', 'pudina'], why: 'It stands in the best light.',
};
const repair = (proposals: Proposal[], b: BalconyProfile = balcony, h = free) => checkAndRepair(createSpace(b), readBrief(b, h, {}), proposals);

const realFetch = globalThis.fetch, saved = { ...process.env };
const designs = (...sets: Partial<Proposal>[][]) => JSON.stringify({ designs: sets.map((structures) => ({ structures })) });
const bucket: Partial<Proposal> = { system: 'bucket', tiers: 1, channelsPerTier: 1, podsPerChannel: 1, tierSpacingFt: 1, place: 'railing', feed: 'strong', crops: ['cherry_tomato'], why: 'Tomatoes save the most.' };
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

test('a sound proposal is built as asked, at the side it was meant for', () => {
  const { kits, repairs, whys } = repair([wall]);
  assert.deepEqual(repairs, []);
  assert.deepEqual(whys, [wall.why]);
  assert.equal(kits[0].pods.length, 120);
  assert.ok(kits[0].spot.z > 2.5, 'by the railing');
  assert.equal(channelsOf(kits[0].spec!).length, 12);
  const [turned] = repair([{ ...wall, podsPerChannel: 5, place: 'right_end' }], { ...balcony, obstructions: [], dimensionsFt: { length: 9, width: 7, height: 9 } }).kits;
  assert.ok(turned.spot.turned && turned.spot.x > 7);
  // Lettuce needs 18 cm, so its plants stand further apart.
  assert.ok(repair([{ ...wall, channelsPerTier: 1, feed: 'mild', crops: ['lettuce'] }]).kits[0].pitchCm! >= 18);
});

test('a proposal that breaks a rule is made smaller or left out', () => {
  assert.match(repair([{ ...wall, podsPerChannel: 15 }]).repairs.join(), /made smaller, because there was no free spot/);
  assert.match(repair([wall, wall]).repairs.join(), /NFT wall 2/);
  assert.match(repair([wall], balcony, { ...household, monthlyBudgetCapInr: 6000 }).repairs.join(), /budget/);
  const silly = repair([{ ...wall, tiers: 99, channelsPerTier: 0, podsPerChannel: NaN, tierSpacingFt: -4, place: 'roof' as never }]);
  assert.ok(silly.kits.every(({ pods }) => pods.every(({ y }) => y <= 6.5)));
  assert.deepEqual(repair([wall], { ...balcony, hasPowerOutletNearby: false }).kits, []);
});

test('the model designs the first plan, and its slips are corrected', async () => {
  const calls = fakeModel([designs([{ ...wall, channelsPerTier: 3, podsPerChannel: 15, why: 'It has the best light. It holds 999 plants.' }], [bucket])]);
  const design = await designFarmletWithAi(balcony, free);
  assert.ok(design.ai?.used, design.ai?.note);
  assert.equal(design.plans[0].designedBy, 'ai');
  assert.ok(design.plans[0].space.plants >= 150);
  const told = design.plans[0].reasoningSteps.map(({ summary }) => summary).join(' ');
  assert.match(told, /best light/);
  assert.match(told, /made smaller/);
  assert.doesNotMatch(told, /999/);
  assert.equal(new Set(design.plans.map(({ id }) => id)).size, design.plans.length);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.sarvam.ai/v2/chat/completions');
  assert.deepEqual([calls[0].body.model, calls[0].body.reasoning_effort], ['glm5.3-flash', 'low']);
});

test('the model can beat our own planner, and is told prices but not our layout', async () => {
  const grams: Partial<Record<CropId, number>> = { palak: 750, methi: 400, chaulai: 400, sarson: 400 };
  const greens = Object.keys(grams) as CropId[];
  const home = { ...free, wantsToGrow: greens, items: greens.map((cropId) => ({ cropId, cropName: cropId, frequency: 'weekly' as const, weeklyGrams: grams[cropId]!, weeklySpendInr: Math.round((grams[cropId]! / 1000) * CROPS[cropId].avgMarketPriceInrPerKg) })) };
  // The demo balcony's door and AC, on a larger floor
  const large = {
    ...balcony, dimensionsFt: { length: 10, width: 5, height: 9 },
    obstructions: balcony.obstructions.map((o) => ({ ...o, bounds: { ...o.bounds, x: o.type === 'door_swing' ? 0.98 - o.bounds.width * 0.8 : o.bounds.x, width: o.bounds.width * 0.8, depth: o.bounds.depth * 0.8 } })),
  };
  const calls = fakeModel([designs([{ ...wall, channelsPerTier: 3, podsPerChannel: 15, crops: ['palak', 'chaulai', 'sarson'], why: '' }])]);
  const { ai } = await designFarmletWithAi(large, home);
  assert.ok(ai?.used && Object.values(ai.gain!).some(Boolean), ai?.note);
  const asked = calls[0].body.messages.map(({ content }) => content).join();
  assert.match(asked, /palak: .*saves \d+ a month/);
  assert.doesNotMatch(asked, /DWC Crate/);
});

test('a plan that is worse on money is not used, even with as many plants', async () => {
  const dark = { ...balcony, hasPowerOutletNearby: false }, home = { ...household, monthlyBudgetCapInr: 5000 };
  for (const crop of ['strawberry', 'capsicum']) {
    fakeModel([designs(Array.from({ length: 18 }, () => ({ ...bucket, crops: [crop] })))]);
    const design = await designFarmletWithAi(dark, home), own = designFarmlet(dark, home);
    assert.ok(design.plans[0].economics.monthlyNetSavingsInr >= own.plans[0].economics.monthlyNetSavingsInr);
    assert.ok(design.plans[0].space.plants >= own.plans[0].space.plants * 0.95);
  }
});

test('when the model fails, the family still gets our own plan', async () => {
  const own = designFarmlet(balcony, free);
  for (const replies of [[500, 500], [{ finish: 'length' }, '{"designs": ['], ['{"designs":[]}', '{"designs":[{"structures":[]}]}'], ['{}', '{"designs":[{"structures":[{"system":"hoverboard"}]}]}']]) {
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
  fakeModel([designs([wall, wall, { ...wall, system: 'tower' }])]);
  const { plans } = await designFarmletWithAi(balcony, { ...household, monthlyBudgetCapInr: 12_000, doesNotWant: ['palak'] });
  for (const plan of plans) {
    assert.ok(plan.economics.setupCostInr <= 12_000);
    assert.ok(plan.placements.every(({ cropId }) => cropId !== 'palak'));
  }
});

test('the second model starts when the first is slow, and the first good answer wins', async () => {
  process.env.SARVAM_API_KEY = 'test';
  const asked: string[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const { model } = JSON.parse(String(init.body)); asked.push(model);
    if (model === 'glm5.3-flash') return new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(new Error('stopped'))));
    return Response.json({ choices: [{ message: { content: designs([{ ...wall, channelsPerTier: 3, podsPerChannel: 11 }]) } }] });
  }) as typeof fetch;
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const waiting = designFarmletWithAi(balcony, free);
    for (let i = 0; i < 20; i++) { await new Promise(setImmediate); mock.timers.tick(1000); }
    const { ai } = await waiting;
    assert.deepEqual(asked, ['glm5.3-flash', 'glm5.3']);
    assert.equal(ai?.model, 'glm5.3');
  } finally { mock.timers.reset(); }
});

test('a reason is shown only when it is whole, plain and true of its unit', () => {
  const say = (text: unknown) => plainReason(text, 'rail', ['palak', 'pudina']);
  assert.equal(say('It holds 200 plants! It is *bold*. Spinach gets the best light by the house wall. More.'), 'Spinach gets the best light by the house wall.');
  assert.equal(say('The low crate sits beside it.'), '');
  assert.equal(say('Tomato loves the sun here.'), '');
  assert.equal(say('This sentence never ends'), '');
  assert.equal(say(null), '');
});

test('families get what they asked for on every balcony that has the room and the sun', () => {
  const shop = (ids: CropId[]) => ({
    ...household, monthlyBudgetCapInr: 0, wantsToGrow: ids,
    items: ids.map((cropId) => ({ cropId, cropName: cropId, frequency: 'weekly' as const, weeklyGrams: 300, weeklySpendInr: 0 })),
  });
  const fruit = shop(['cherry_tomato', 'green_chilli', 'capsicum', 'brinjal', 'strawberry']);
  const salad = shop(['lettuce', 'cherry_tomato', 'cucumber', 'spring_onion', 'basil']);
  for (const home of [fruit, salad]) for (const b of [balcony, { ...balcony, hasPowerOutletNearby: false }]) {
    const [plan] = designFarmlet(b, home).plans;
    assert.deepEqual(home.wantsToGrow.filter((id) => !plan.harvest.some(({ cropId }) => cropId === id)), []);
  }
  // Extra plants they never mentioned are pointed out, and so is a crop that lacks sun.
  assert.match(designFarmlet(balcony, fruit).plans[0].warnings.join(), /crops you did not mention/);
  const shade = { ...balcony, avgDailySunHours: 2.5, sunZones: [] };
  assert.match(designFarmlet(shade, fruit).plans[0].warnings.join(), /not get enough sun for Cherry Tomato/);
});

test('three crops in one bucket become three buckets, and a dear wall gets smaller until it is affordable', () => {
  assert.equal(repair([{ ...wall, ...bucket, crops: ['cherry_tomato', 'cherry_tomato', 'green_chilli'] }]).kits.length, 3);
  const { kits } = repair([{ ...wall, channelsPerTier: 3 }], balcony, { ...household, monthlyBudgetCapInr: 20_000 });
  assert.ok(kits[0].pods.length >= 110, `${kits[0].pods.length}`);
  // Six tiers only fit with the smallest gap
  assert.equal(repair([{ ...wall, tierSpacingFt: 1.2 }]).kits[0].spec!.tiers, 6);
});

test('a wall is priced at its full length, both for the model and against the budget', async () => {
  const tight = { ...household, monthlyBudgetCapInr: 5000 };
  // The whole budget goes on one wall, and there is still money for its seeds.
  const calls = fakeModel([designs([{ ...wall, podsPerChannel: 15, crops: ['palak', 'chaulai', 'pudina'] }])]);
  const { ai, plans: [plan] } = await designFarmletWithAi(balcony, tight);
  assert.notEqual(ai?.note, 'The proposed designs did not pass the checks.');
  assert.ok(plan.economics.setupCostInr <= 5000);
  const [, pods, price] = calls[0].body.messages[1].content.match(/nft_wall, 6 tiers x 3 channels[^:]*: (\d+) plants, (\d+) rupees/)!;
  assert.ok(Number(price) > Number(pods) * 100, `${price} rupees for ${pods} plants`);
});

test('without a socket, crates are turned so that four fit, and a plan says when nothing asked for can grow', () => {
  const greens = { ...household, monthlyBudgetCapInr: 0, wantsToGrow: ['palak', 'methi'] };
  assert.ok(designFarmlet({ ...balcony, hasPowerOutletNearby: false }, greens).plans[0].space.plants >= 24);
  const small = { ...balcony, dimensionsFt: { length: 5, width: 3, height: 9 }, obstructions: [] };
  const [plan] = designFarmlet(small, { ...greens, experienceLevel: 'beginner' as const }).plans;
  assert.match(plan.warnings.join(), /does not suit what you asked for/);
});
