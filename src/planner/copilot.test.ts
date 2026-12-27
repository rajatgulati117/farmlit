import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { MOCK_BALCONY_PROFILE as balcony, MOCK_HOUSEHOLD_PROFILE as household } from '@/types/fixtures';
import { interpretDesignRequest, mergeConstraints, readRequest, type RawRequest } from './copilot';
import { generateFarmletPlans } from './plans';

const EMPTY: RawRequest = { budgetWords: '', budgetInr: 0, priorityWords: '', priority: 'unchanged', keepFree: [], preferCrops: [], avoidCrops: [], avoidSystems: [] };
const read = (request: string, raw: Partial<RawRequest>, budget = 5000) => readRequest({ ...EMPTY, ...raw }, request, budget);

const realFetch = globalThis.fetch;
const realKey = process.env.SARVAM_API_KEY;
afterEach(() => {
  globalThis.fetch = realFetch;
  if (realKey === undefined) delete process.env.SARVAM_API_KEY; else process.env.SARVAM_API_KEY = realKey;
});
/** Answers each call with the next reply, and counts the calls. */
function fakeSarvam(replies: string[]): { calls: number } {
  const seen = { calls: 0 };
  process.env.SARVAM_API_KEY = 'test';
  globalThis.fetch = (async () => Response.json({ choices: [{ message: { content: replies[seen.calls++] } }] })) as typeof fetch;
  return seen;
}

test('settings the family never asked for are dropped', () => {
  // Both came from the live model: a cheapest-plan goal nobody asked for, and the old budget repeated.
  assert.deepEqual(read('No towers please', { priority: 'lowest_cost', priorityWords: 'cheap', budgetInr: 5000, avoidSystems: ['vertical_tower'] }), { avoidSystems: ['vertical_tower'] });
  assert.deepEqual(read('my budget is 5000', { budgetWords: 'budget is 5000', budgetInr: 5000 }), {});
  assert.deepEqual(read('Budget 2,000 only!', { budgetWords: 'budget 2000 only', budgetInr: 2000, priority: 'lowest_cost', priorityWords: 'budget' }), { budgetCapInr: 2000 });
  assert.deepEqual(read('x', { priority: 'x', budgetInr: NaN, keepFree: ['roof', 'toString'], preferCrops: ['mango'], avoidSystems: null } as unknown as Partial<RawRequest>), {});
});

test('a request changes the plan, and requests add up', () => {
  const first = mergeConstraints({}, read('left side free, less work, lettuce, no tomato', {
    priority: 'least_work', priorityWords: 'less work', keepFree: ['left_end'], preferCrops: ['lettuce'], avoidCrops: ['cherry_tomato'],
  }), 'en');
  const plan = generateFarmletPlans(balcony, { ...household, monthlyBudgetCapInr: 0 }, first)[0];
  assert.equal(plan.goal, 'least_work');
  assert.ok(plan.placements.every(({ cropId }) => cropId !== 'cherry_tomato'));
  assert.match(first.explanation!, /left end free.*Butterhead Lettuce.*Cherry Tomato/);
  const second = mergeConstraints(first, read('3000 max and tomato is ok', { budgetWords: '3000 max', budgetInr: 3000, preferCrops: ['cherry_tomato'] }), 'hi');
  assert.deepEqual([second.priority, second.budgetCapInr, second.avoidCrops, second.extraKeepOutZones?.length], ['least_work', 3000, [], 1]);
  assert.match(second.explanation!, /₹3,000/);
});

test('an empty or broken reply is tried again, and an unclear request asks a question', async () => {
  const towers = JSON.stringify({ ...EMPTY, avoidSystems: ['vertical_tower'] });
  for (const bad of [JSON.stringify(EMPTY), '{"budgetWords": ""\n\n\n']) {
    const seen = fakeSarvam([bad, towers]);
    assert.deepEqual((await interpretDesignRequest('no towers', balcony, household)).avoidSystems, ['vertical_tower']);
    assert.equal(seen.calls, 2);
  }
  const seen = fakeSarvam([JSON.stringify(EMPTY), JSON.stringify(EMPTY)]);
  const unclear = await interpretDesignRequest('cricket score?', balcony, { ...household, preferredLanguage: 'en' }, { budgetCapInr: 3000 });
  assert.equal(seen.calls, 2);
  assert.equal(unclear.budgetCapInr, 3000);
  assert.match(unclear.explanation!, /What should I change/);
  fakeSarvam(['{', '{', '{']);
  await assert.rejects(interpretDesignRequest('no towers', balcony, household), /not valid JSON/);
});
