import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { extractDocument, SarvamError, chatJson, transcribe } from '@/lib/sarvam';
import { generateFarmletPlans } from '@/planner';
import { MOCK_HOUSEHOLD_PROFILE } from '@/types/fixtures';
import { assembleBalcony, analyzeBalcony, NotABalconyError, type RawBalcony } from './balcony';
import { billToItems } from './bill';
import { settleDiagnosis } from './leaf';
import { classifySun, directSunHours } from './sunlight';

const realFetch = globalThis.fetch;
const realKey = process.env.SARVAM_API_KEY;
afterEach(() => {
  globalThis.fetch = realFetch;
  if (realKey === undefined) delete process.env.SARVAM_API_KEY; else process.env.SARVAM_API_KEY = realKey;
});
/** Replays canned replies and records requests; nothing leaves the machine. */
function stub(...replies: [number, unknown][]) {
  process.env.SARVAM_API_KEY = 'test-key';
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    const [status, body] = replies[Math.min(calls.length, replies.length) - 1];
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return calls;
}
const reply = (value: unknown) => ({ choices: [{ message: { content: JSON.stringify(value) } }] });
const photo = { base64: 'aGk=', mimeType: 'image/jpeg' as const };

const raw: RawBalcony = {
  isBalcony: true, view: 'facing_railing', lengthFt: 9, widthFt: 4, heightFt: 9, hasOverhang: true, hasRailing: true, hasPowerOutlet: true, hasFreeWall: true,
  shadeLevel: 'open', notes: ['Tiled floor'],
  obstructions: [
    { type: 'ac_unit', label: 'AC unit', alongFrom: 0, alongTo: 0.25, acrossFrom: 0, acrossTo: 0.3, bottomFt: 0, topFt: 2 },
    { type: 'pigeon_net', label: 'Net', alongFrom: 0, alongTo: 3, acrossFrom: 0.95, acrossTo: 1, bottomFt: 0, topFt: 9 },
    { type: 'pillar', label: 'Nonsense', alongFrom: 5, alongTo: 5, acrossFrom: Number.NaN, acrossTo: 0, bottomFt: 0, topFt: 0 },
  ],
};

test('sun follows orientation, depth and shade', () => {
  const base = { latitude: 13, heightFt: 9, hasOverhang: true, shadeLevel: 'open' as const, sunnyShare: 0.75 };
  const at = (facing: 'N' | 'E' | 'S' | 'W', depth = 0.7, extra = {}) => directSunHours(depth, { ...base, facing, ...extra });
  assert.ok(at('S') > at('N'), `${at('S')} vs ${at('N')}`);
  assert.ok(Math.abs(at('E') - at('W')) < 0.5, 'east and west mirror each other');
  assert.ok(at('E') > 2.5 && at('E') < 6, String(at('E')));
  assert.ok(at('E', 3.5) < at('E'), 'the inner wall gets less');
  assert.ok(at('E', 0.7, { shadeLevel: 'heavy' }) < at('E'));
  assert.deepEqual([6, 5.9, 3, 2.9].map(classifySun), ['full', 'partial', 'partial', 'low']);
});

test('a scan becomes a clean profile the planner can use', async () => {
  const profile = await assembleBalcony(raw, { compassDirection: 'SE', measuredFt: { length: 8 } });
  assert.deepEqual(profile.dimensionsFt, { length: 8, width: 4, height: 9 });
  assert.equal(profile.obstructions.length, 2, 'the unusable one is dropped');
  assert.ok(profile.obstructions.every(({ bounds: b }) => b.x + b.width <= 1 && b.z + b.depth <= 1));
  assert.equal(profile.usableAreaSqFt, 29.6, 'the net takes no floor space');
  assert.equal(profile.dimensionConfidence, 'estimated');
  assert.equal(profile.sunSource, 'fallback');
  assert.ok(generateFarmletPlans(profile, MOCK_HOUSEHOLD_PROFILE).length > 0);
});

test('ledges and protrusions: placed from any camera position, and a beam overhead leaves the floor free', async () => {
  const item = { alongFrom: 0.8, alongTo: 1, acrossFrom: 0, acrossTo: 0.5, bottomFt: 0, topFt: 9 };
  const kerb = { type: 'ledge' as const, label: 'Kerb', alongFrom: 0, alongTo: 1, acrossFrom: 0.9, acrossTo: 1, bottomFt: 0, topFt: 0.5 };
  const beam = { ...item, type: 'protrusion' as const, label: 'Beam', alongFrom: 0, acrossTo: 1, bottomFt: 8 };
  const scan = (view: RawBalcony['view'], ...obstructions: RawBalcony['obstructions']) =>
    assembleBalcony({ ...raw, view, obstructions }, { compassDirection: 'E', measuredFt: { length: 12, width: 5 } });
  const boxedPipe = { ...item, type: 'protrusion' as const, label: 'Boxed pipe' };
  assert.equal((await scan('railing_on_left', boxedPipe)).obstructions[0].bounds.x, 0.8);
  assert.equal((await scan('railing_on_right', boxedPipe)).obstructions[0].bounds.x, 0, 'the far end is on the left once you face the railing');

  const profile = await scan('railing_on_right', kerb, beam, boxedPipe);
  assert.deepEqual(profile.obstructions.map(({ type }) => type), ['ledge', 'protrusion', 'protrusion']);
  assert.equal(profile.usableAreaSqFt, 48, '60 sq ft less the kerb and the pipe, not the beam');
  const plans = generateFarmletPlans(profile, MOCK_HOUSEHOLD_PROFILE);
  assert.equal(plans.length, 3);
  for (const { structures } of plans) for (const { positionFt: p, sizeFt: s } of structures) {
    assert.ok(p.z + s.depth / 2 <= 4.5 + 1e-6, 'off the kerb');
    assert.ok(p.x - s.width / 2 >= 2.4 - 1e-6 || p.z - s.depth / 2 >= 2.5 - 1e-6, 'clear of the pipe');
  }
});

test('unreadable photos still give a usable, clearly labelled profile', async () => {
  delete process.env.SARVAM_API_KEY;
  const profile = await analyzeBalcony([photo], { compassDirection: 'E' });
  assert.match(profile.notes[0], /could not be read/);
  stub([200, reply({ ...raw, isBalcony: false })]);
  await assert.rejects(analyzeBalcony([photo], { compassDirection: 'E' }), NotABalconyError);
});

test('bills keep fresh produce only and add up', () => {
  const items = billToItems([
    { name: 'Fresh Palak (Spinach)', pack_size: '250 g', count: 2, line_total_inr: 50 },
    { name: 'Coriander Powder 100 g', count: 1, line_total_inr: 45 },
    { name: 'Tomato Hybrid 1 kg', line_total_inr: 38 },
    { name: 'धनिया', pack_size: '1 bunch', line_total_inr: 15 },
    { name: 'Amul Milk', pack_size: '500 ml', line_total_inr: 34 },
    { name: 'Palak', pack_size: '1 bunch', line_total_inr: 20 },
  ]);
  assert.deepEqual(items.map((i) => [i.cropId, i.weeklyGrams, i.weeklySpendInr]), [
    ['palak', 750, 70], ['cherry_tomato', 1000, 38], ['dhaniya', 100, 15],
  ]);
  assert.equal(billToItems([{ name: 'Palak 250g' }], 14)[0].weeklyGrams, 125);
});

test('an unsure leaf diagnosis becomes "unclear"', () => {
  const sure = { isPlant: true, confidence: 0.8, status: 'light_stress' as const, summary: 's', probableCause: 'p', immediateAction: 'a' };
  assert.equal(settleDiagnosis(sure).status, 'light_stress');
  assert.equal(settleDiagnosis({ ...sure, confidence: 0.2 }).status, 'unclear');
  assert.equal(settleDiagnosis({ ...sure, isPlant: false }).status, 'unclear');
});

test('client: retries a 503, not a 403, and never leaks the key', async () => {
  let calls = stub([503, {}], [200, reply({ ok: 1 })]);
  assert.deepEqual(await chatJson([], { name: 'x', schema: {} }), { ok: 1 });
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /\/v2\/chat\/completions$/);
  calls = stub([403, { error: 'bad key' }]);
  await assert.rejects(chatJson([], { name: 'x', schema: {} }), (e: SarvamError) => e.status === 403 && !e.message.includes('test-key'));
  assert.equal(calls.length, 1);
});

test('client: speech and document requests match the documented shape', async () => {
  let calls = stub([200, { transcript: ' पालक ', language_code: 'hi-IN' }]);
  assert.equal((await transcribe(new Blob(['x']), { keyterms: ['पालक'] })).transcript, 'पालक');
  const form = calls[0].init.body as FormData;
  assert.deepEqual([form.get('model'), form.get('mode'), form.get('keyterms')], ['saaras:v4', 'codemix', '["पालक"]']);

  calls = stub([201, { job_id: 'j1' }], [200, { status: 'running' }], [200, { status: 'completed' }], [200, { result: { items: [] } }]);
  assert.deepEqual(await extractDocument(photo, { type: 'object' }, { pollMs: 1 }), { items: [] });
  assert.deepEqual(calls.map((c) => c.url.split('/doc-ai/v1/job/')[1]), ['extract', 'j1/status', 'j1/status', 'j1/results']);
  assert.equal((calls[0].init.body as FormData).get('model'), 'sarvam-vision-v1');
});
