import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { MOCK_BALCONY_PROFILE as balcony, MOCK_HOUSEHOLD_PROFILE as household } from '@/types/fixtures';
import { askAboutPlan, explainPlans, numbersIn } from './advice';
import { compareSavings } from './compare';
import { designFarmlet } from './plans';

const home = { ...household, preferredLanguage: 'en' as const };
const { plans } = designFarmlet(balcony, { ...home, monthlyBudgetCapInr: 5000 });
const [losing] = designFarmlet(balcony, { ...home, monthlyBudgetCapInr: 0 }).plans;
const realFetch = globalThis.fetch, saved = { ...process.env };
afterEach(() => { globalThis.fetch = realFetch; process.env = { ...saved }; });

function fakeModel(replies: (string | object)[]) {
  const calls: { model: string; messages: { role: string; content: string }[] }[] = [];
  process.env.SARVAM_API_KEY = 'test';
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)));
    const reply = replies[calls.length - 1] ?? '';
    return Response.json({ choices: [{ message: { content: typeof reply === 'string' ? reply : JSON.stringify(reply) }, finish_reason: 'stop' }] });
  }) as typeof fetch;
  return calls;
}
const say = (answer: string, kind = 'answered') => ({ kind, answer });
const parts = (more = {}) => ({ cannotGrow: '', grows: 'Palak grows in a tower.', warning: 'Fix the tower to a wall.', ...more });

test('numbers are read with Indian commas and in Indian scripts', () => {
  assert.deepEqual(numbersIn('₹1,20,500 and 2.5 kg, १२३ रुपये, ௧௨ plants'), [120500, 2.5, 123, 12]);
});

test('GLM explains the plan, and our own code tells the money', async () => {
  const { economics: { setupCostInr: cost }, savingsRange: { monthlyNetInr: [low, high] } } = plans[0];
  let calls = fakeModel([parts()]);
  assert.equal(await explainPlans(plans, home), `Palak grows in a tower. Setup is about ${cost} rupees. It could save about ${low} to ${high} rupees a month. Fix the tower to a wall.`);
  assert.equal(calls[0].model, 'glm5.3-flash');
  assert.match(calls[0].messages[1].content, /brightest spot gets about [\d.]+ hours of sun/);
  assert.doesNotMatch(JSON.stringify(calls), /Mummy|caretaker/);
  // The second model gets one try after an invented number or a long speech, and then the template answers.
  calls = fakeModel([parts({ grows: 'It holds 98765 plants.' }), parts({ warning: 'very '.repeat(40) })]);
  assert.match(await explainPlans(plans, home), new RegExp(`I suggest .*${cost} rupees`));
  assert.deepEqual(calls.map(({ model }) => model), ['glm5.3-flash', 'glm5.3']);
});

test('a loss and a crop that cannot grow are always told', async () => {
  const loss = -losing.economics.monthlyNetSavingsInr, [worst, best] = losing.savingsRange.monthlyNetInr.map(Math.abs);
  assert.ok(loss > 0 && best < worst);
  fakeModel([parts()]);
  assert.match(await explainPlans([losing], home), new RegExp(`about ${best} to ${worst} rupees a month more to run than it saves`));
  // GLM is not given the money, so repeating it counts as an invented number.
  const calls = fakeModel([parts({ warning: `It loses ${loss} rupees a month.` }), parts()]);
  assert.match(await explainPlans([losing], home), new RegExp(`${losing.surplusPercent}% of the harvest is more than you buy now, so plan to share or sell it\\. Fix the tower to a wall\\.$`));
  assert.ok(!numbersIn(calls[0].messages[1].content).includes(loss));
  assert.match(calls[0].messages[1].content, /more than you buy now/);
  // When only a good month saves money, both ends are told.
  const mixed = { ...losing, savingsRange: { ...losing.savingsRange, monthlyNetInr: [-40, 110] as [number, number] } };
  fakeModel([parts()]);
  assert.match(await explainPlans([mixed], home), /good month it could save about 110 rupees, and in a poor month it could cost about 40 rupees more/);
  const wants = { ...home, wantsToGrow: ['strawberry'] };
  fakeModel([parts(), parts({ cannotGrow: 'Strawberries need more sun.' })]);
  assert.match(await explainPlans(plans, wants), /^Strawberries need more sun\. Palak/);
  const hindi = { cannotGrow: '', grows: 'आप टावर में पालक उगाएँगे।', warning: 'टावर को दीवार से कसवाएँ।' };
  fakeModel([{ ...hindi, grows: 'हम पालक उगा सकती हूँ।' }, hindi]);
  assert.match(await explainPlans([losing], { ...home, preferredLanguage: 'hi' }), /^आप टावर में पालक उगाएँगे।.*कसवाएँ।$/);
  // English stays English: the model is given no Hindi, and a reply with a Hindi sentence is refused.
  const english = fakeModel([parts({ grows: hindi.grows }), parts()]);
  assert.match(await explainPlans([losing], home), /^Palak grows in a tower\./);
  assert.equal(english.length, 2);
  assert.doesNotMatch(JSON.stringify(english[0].messages), /\p{Script=Devanagari}/u);
  // Hindi has to come in its own script, because it is read aloud
  fakeModel([parts(), parts()]);
  assert.match(await explainPlans([losing], { ...home, preferredLanguage: 'hi' }), new RegExp(`^मेरा सुझाव.*${best} से ${worst} रुपये ज़्यादा`));
});

test('questions get an answer, a hand-over to redesign, or an honest no', async () => {
  const calls = fakeModel([say('I can redraw it for 3000 rupees.', 'change_request')]);
  const changed = await askAboutPlan('Can you do it for 3000?', plans[0], home, { others: plans, before: [{ question: 'Why palak?', answer: 'You buy it.' }] });
  assert.equal(changed.kind, 'change_request');
  assert.deepEqual(calls[0].messages.map(({ role }) => role), ['system', 'user', 'assistant', 'user']);
  assert.match(calls[0].messages[0].content, /Week 2: sow \d+.*first harvest about \d+ days/s);
  fakeModel([]);
  const none = await askAboutPlan('Why?', plans[0], home);
  assert.deepEqual([none.kind, none.model], ['not_known', undefined]);
  assert.match(none.answer, /cannot answer that right now/);
});

test('one amount cannot be used for two things, and a plan that saves is offered', async () => {
  const [most, least] = losing.savingsRange.monthlyNetInr.map(Math.abs), middle = -losing.economics.monthlyNetSavingsInr;
  const calls = fakeModel([say(`It costs ${least} rupees to run, so it loses ${least} rupees.`), say(`It loses ${least} to ${most} rupees a month.`)]);
  const others = plans.map((plan) => ({ ...plan, id: 'other' as typeof plan.id }));
  const { answer } = await askAboutPlan('Why does it lose money?', losing, home, { others });
  assert.equal(answer, `It loses ${least} to ${most} rupees a month.`);
  assert.match(calls[0].messages[0].content, /"planThatSavesMoney":"[^"]*saves about \d+ to \d+ rupees a month/);
  // The single middle figure is not among the facts, so an answer that gives it is refused.
  fakeModel([say(`It loses ${middle} rupees a month.`), say('It loses money.')]);
  assert.equal((await askAboutPlan('Why does it lose money?', losing, home, { others })).answer, 'It loses money.');
});

test('a plan made before the last update, without the newer fields, still gets words', async () => {
  const { savingsRange, sowingPlan, cropReasons, ...rest } = losing;
  assert.ok(savingsRange && sowingPlan && cropReasons);
  const old = rest as typeof losing, loss = -losing.economics.monthlyNetSavingsInr;
  fakeModel([parts()]);
  assert.match(await explainPlans([old], home), new RegExp(`costs about ${loss} rupees a month more`));
  fakeModel([say('It loses money.')]);
  assert.equal((await askAboutPlan('Why?', old, home, { others: [old] })).answer, 'It loses money.');
  assert.match(compareSavings([old])!.note, new RegExp(`costs about ₹${loss} a month more`));
});
