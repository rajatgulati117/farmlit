import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { extractDocument, SarvamError, chatJson, transcribe } from '@/lib/sarvam';
import { generateFarmletPlans } from '@/planner';
import { MOCK_HOUSEHOLD_PROFILE } from '@/types/fixtures';
import { assembleBalcony, analyzeBalcony, NotABalconyError, type RawBalcony, type RawItem } from './balcony';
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

/** Corners as [y, x]. The far edge is half as wide as the near one, so the picture's lower third is half the depth. */
const floor = { nearLeft: [1000, 0], nearRight: [1000, 1000], farRight: [500, 750], farLeft: [500, 250] };
const item = (extra: Partial<RawItem>): RawItem =>
  ({ photo: 1, box_2d: [0, 0, 0, 0], standsFree: false, reachFt: 1, lengthFt: 2, bottomFt: 0, topFt: 7, ...extra });

const raw: RawBalcony = {
  isBalcony: true, lengthFt: 9, widthFt: 4, heightFt: 9, hasOverhang: true, hasRailing: true, hasPowerOutlet: true, hasFreeWall: true,
  shadeLevel: 'open', notes: ['Tiled floor'],
  photos: [{ view: 'facing_railing', floor }],
  found: {
    acOutdoorUnit: { present: true, items: [item({ box_2d: [600, 0, 1000, 250], standsFree: true, topFt: 2 })] },
    pigeonNet: { present: true, items: [item({ box_2d: [0, 350, 550, 650], reachFt: 0.2, topFt: 9 })] },
    pillar: { present: true, items: [item({ box_2d: [Number.NaN, 5, 0, 0] })] },
  },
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
  assert.equal(profile.usableAreaSqFt, 30, 'the net takes no floor space');
  assert.equal(profile.dimensionConfidence, 'estimated');
  assert.equal(profile.sunSource, 'fallback');
  assert.ok(generateFarmletPlans(profile, MOCK_HOUSEHOLD_PROFILE).length > 0);
});

test('ledges, beams and doors land in the right place, and a beam overhead leaves the floor free', async () => {
  const along = (view: 'railing_on_left' | 'railing_on_right'): RawBalcony => {
    const railing = view === 'railing_on_right' ? [500, 750, 1000, 1000] : [500, 0, 1000, 250];
    return {
      ...raw, photos: [{ view, floor }],
      beam: { photo: 1, box_2d: view === 'railing_on_right' ? [0, 700, 100, 800] : [0, 200, 100, 300] },
      found: {
        kerbOrLedge: { present: true, items: [item({ box_2d: railing, reachFt: 0.5, lengthFt: 12, topFt: 0.5 })] },
        hingedDoor: { present: true, items: [item({ box_2d: [100, 550, 500, 700], lengthFt: 3 })] },
        furnitureOrStoredItems: { present: true, items: [item({ box_2d: [600, 333, 667, 450], standsFree: true, topFt: 1.5 })] },
      },
    };
  };
  const scan = (view: 'railing_on_left' | 'railing_on_right') => assembleBalcony(along(view), { compassDirection: 'E', measuredFt: { length: 12, width: 5 } });
  const right = await scan('railing_on_right');
  const left = await scan('railing_on_left');
  const at = (profile: typeof right, label: string) => profile.obstructions.find((o) => o.label === label)!;

  assert.deepEqual(at(right, 'Ledge').bounds, { x: 0, z: 0.9, width: 1, depth: 0.1 });
  assert.deepEqual(at(left, 'Ledge').bounds, at(right, 'Ledge').bounds, 'the railing is always at z = 1');
  assert.equal(at(right, 'Hinged door').bounds.x, 0, 'the far end is on the left once you face a railing on your right');
  assert.equal(at(left, 'Hinged door').bounds.x, 0.79);
  // Two thirds of the way up the picture is half way along the floor.
  const stool = at(left, 'Furniture or stored items').bounds;
  assert.ok(Math.abs(stool.x - 0.5) < 0.01, String(stool.x));

  assert.deepEqual([at(right, 'Beam overhead').type, at(right, 'Beam overhead').heightFt], ['protrusion', { from: 7.5, to: 9 }]);
  const noBeam = await assembleBalcony({ ...along('railing_on_right'), beam: undefined }, { compassDirection: 'E', measuredFt: { length: 12, width: 5 } });
  assert.equal(right.usableAreaSqFt, noBeam.usableAreaSqFt);
  const plans = generateFarmletPlans(right, MOCK_HOUSEHOLD_PROFILE);
  assert.deepEqual(plans, generateFarmletPlans(noBeam, MOCK_HOUSEHOLD_PROFILE));
  assert.ok(plans.length > 0);
  for (const { structures } of plans) for (const { positionFt: p, sizeFt: s } of structures) {
    assert.ok(p.z + s.depth / 2 <= 4.5 + 1e-6, 'off the kerb');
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
