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
  isBalcony: true, lengthFt: 9, widthFt: 4, heightFt: 9, hasOverhang: true, hasRailing: true, hasPowerOutlet: true, hasFreeWall: true,
  shadeLevel: 'open', notes: ['Tiled floor'],
  obstructions: [
    { type: 'ac_unit', label: 'AC unit', x: 0, z: 0, width: 0.25, depth: 0.3 },
    { type: 'pigeon_net', label: 'Net', x: 0, z: 0.95, width: 3, depth: 0.05 },
    { type: 'pillar', label: 'Nonsense', x: 5, z: Number.NaN, width: 0, depth: 0 },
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
