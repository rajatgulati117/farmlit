import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { extractOffline, verifyFacts } from './extract';
import { handleTurn, startInterview } from './interview';
import { findProduce, fold, resolveProduce, toGrams } from './lexicon';
import type { InterviewUpdate } from './types';
import { isLiveMessage, readLiveMessage } from './live';
import { produceTable } from './lexicon';
import type { LiveInterviewMessage } from './types';

const offline = { extractor: extractOffline };
const blank = {
  householdSize: { value: 0, quote: '' }, experience: { value: 'unknown' as const, quote: '' }, budgetInr: { value: 0, quote: '' },
  items: [], removedItems: [], unsureAbout: [], wantsRepeat: false, acknowledgement: '',
};
const item = { name: 'palak', amount: 1, unit: 'bunch' as const, frequency: 'daily' as const, spendInrPerPurchase: 0, spokenQuantity: 'ek gaddi', quote: 'ek gaddi palak' };

test('names resolve across scripts, and tamatar is not priced as cherry tomato', () => {
  assert.equal(resolveProduce('पालक')?.key, 'palak');
  assert.equal(resolveProduce('कड़ी पत्ता')?.cropId, null);
  assert.equal(resolveProduce('Shimla Mirch')?.cropId, 'capsicum');
  assert.equal(resolveProduce('लाल साग')?.cropId, 'chaulai');
  assert.equal(resolveProduce('dhanniya')?.key, 'dhaniya');
  assert.equal(resolveProduce('xyz'), null);
  const tomato = resolveProduce('टमाटर')!;
  assert.deepEqual([tomato.cropId, tomato.priceInrPerKg], ['cherry_tomato', 40]);
  assert.deepEqual(findProduce('hari mirch aur shimla mirch').map((m) => m.produce.key), ['green_chilli', 'capsicum']);
  assert.equal(toGrams(1, 'bunch', resolveProduce('palak')!), 250);
  assert.equal(toGrams(0.5, 'kg', tomato), 500);
  assert.equal(fold('₹5,000, ०.५ किलो।'), '5000 0.5 किलो');
});

test('facts without the user\'s own words are dropped', () => {
  const facts = verifyFacts({
    ...blank,
    householdSize: { value: 4, quote: 'chaar log' },
    budgetInr: { value: 5000, quote: 'five thousand' },
    items: [item, { ...item, name: 'methi', quote: 'methi bhi' }],
    acknowledgement: 'Great! How many people?',
  }, 'Hum chaar log hain, roz ek gaddi palak lete hain');
  assert.equal(facts.householdSize?.value, 4);
  assert.equal(facts.budget, undefined);
  assert.deepEqual(facts.items.map((i) => [i.produce.key, i.gramsPerPurchase]), [['palak', 250]]);
  assert.equal(facts.acknowledgement, '');
});

test('a full Hinglish interview updates the profile on every turn', async () => {
  const updates: InterviewUpdate[] = [];
  const options = { ...offline, onUpdate: (u: InterviewUpdate) => updates.push(u) };
  let { state } = startInterview('hinglish');
  assert.equal(state.pending, 'householdSize');
  for (const line of ['हम चार लोग हैं', 'रोज एक गड्डी पालक और 250g टमाटर, aur aloo', 'pehli baar', 'paanch hazaar']) {
    ({ state } = await handleTurn(state, line, options));
  }
  assert.equal(updates.length, 4);
  assert.deepEqual(updates[0].changedFields, ['householdSize']);
  assert.deepEqual(updates[1].changedFields, ['items']);
  assert.equal(updates[1].interviewComplete, false);
  const { profile } = updates[3];
  assert.equal(updates[3].interviewComplete, true);
  assert.deepEqual([profile.householdSize, profile.experienceLevel, profile.monthlyBudgetCapInr], [4, 'beginner', 5000]);
  const items = Object.fromEntries(profile.items!.map((i) => [i.cropName, i]));
  assert.equal(items['Spinach (Palak)'].weeklyGrams, 1750);
  assert.equal(items['Tomato (Tamatar)'].weeklySpendInr, 70);
  assert.equal(items['Potato (Aloo)'].cropId, null);
});

test('missing quantities are asked for once, then estimated', async () => {
  let { state, update } = await handleTurn(startInterview('en').state, 'four of us', offline);
  ({ state, update } = await handleTurn(state, 'spinach and mint', offline));
  assert.equal(state.pending, 'quantities');
  assert.match(update.assistantText, /Spinach, Mint/);
  assert.equal(update.profile.items![0].weeklyGrams, 500, 'an estimate shows immediately');
  ({ state } = await handleTurn(state, 'hmm', offline));
  assert.equal(state.pending, 'experience');
});

test('a question only counts once heard, and the interview always ends', async () => {
  const start = startInterview('en').state;
  const talkedOver = await handleTurn(start, 'hello', { ...offline, questionHeard: false });
  assert.deepEqual(talkedOver.state.asks, {});
  const silence = await handleTurn(start, '  ', offline);
  assert.deepEqual(silence.state.asks, {});
  assert.match(silence.update.assistantText, /did not catch/);
  assert.equal(start.turn, 0, 'the caller\'s state is never mutated');
  let state = start;
  let turns = 0;
  while (!state.complete && turns < 30) { ({ state } = await handleTurn(state, '', offline)); turns++; }
  assert.ok(turns <= 12, String(turns));
});

test('a failing model falls back instead of losing the turn', async () => {
  const { state } = await handleTurn(startInterview('en').state, '5 people', { extractor: async () => { throw new Error('503'); } });
  assert.equal(state.householdSize?.value, 5);
});

test('corrections and removals win; bill items skip the produce question', async () => {
  const seeded = startInterview('en', [{ cropId: 'palak', cropName: 'Spinach (Palak)', frequency: 'weekly', weeklyGrams: 500, weeklySpendInr: 40, source: 'bill' }]);
  const { state } = await handleTurn(seeded.state, '4', offline);
  assert.equal(state.pending, 'experience');
  const corrected = await handleTurn(state, 'ek gaddi palak', { extractor: async () => verifyFacts({ ...blank, items: [item] }, 'ek gaddi palak') });
  assert.equal(corrected.update.profile.items![0].weeklyGrams, 1750);
  const removed = await handleTurn(corrected.state, 'no palak', { extractor: async () => verifyFacts({ ...blank, removedItems: ['palak'] }, 'no palak') });
  assert.equal(removed.state.items.length, 0);
});

test('the voice agent has the current food list', () => {
  const file = JSON.parse(readFileSync('services/voice-agent/src/interview_service/produce.json', 'utf8'));
  assert.deepEqual(file, JSON.parse(JSON.stringify(produceTable())), 'run: npx tsx services/voice-agent/scripts/export-produce.ts');
});

test('a live message becomes a profile the planner accepts', () => {
  const message: LiveInterviewMessage = {
    type: 'farmlit-interview', turn: 8, userTranscript: 'haan', assistantText: '', pending: null, complete: true,
    state: {
      language: 'hinglish', householdSize: 4, budget: 5000, careMinutesPerDay: 20, wantsToGrow: ['strawberry'], doesNotWant: ['methi'],
      items: [{ key: 'palak', cropId: 'palak', name: 'Spinach (Palak)', source: 'voice', frequency: 'few_times_week', weeklyGrams: 1000, weeklySpendInr: 80 }],
    },
  };
  assert.ok(isLiveMessage(message) && !isLiveMessage({ type: 'other' }) && !isLiveMessage(null));
  const { profile, changedFields, interviewComplete } = readLiveMessage(message, { householdSize: 4 });
  assert.equal(interviewComplete, true);
  assert.equal(profile.items?.[0].weeklyGrams, 1000);
  assert.equal(profile.experienceLevel, 'beginner');
  assert.deepEqual(profile.wantsToGrow, ['strawberry']);
  assert.ok(!changedFields.includes('householdSize') && changedFields.includes('items'));
  // The care plan has no Tamil or Bengali yet, and must not be asked for it.
  for (const [spoken, app] of [['ta', 'en'], ['bn', 'hinglish'], ['hi', 'hi']] as const) {
    assert.equal(readLiveMessage({ ...message, state: { ...message.state, language: spoken } }).profile.preferredLanguage, app);
  }
});
