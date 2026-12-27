/**
 * "Ask AI to redesign". SERVER ONLY. Sarvam-105B turns a request in any language
 * into DesignConstraints; the design itself stays in plans.ts, so the model can
 * change the rules of a plan but never its numbers.
 */
import type { BalconyProfile, HydroSystemType, LanguagePreference } from '@/types/contracts';
import { CROP_EXTRAS, CROP_IDS, CROPS, isCropId, type CropId } from '@/data/crops';
import { chatJson, SARVAM_MODELS, SarvamError, type ChatMessage, type JsonSchema } from '@/lib/sarvam';
import { findProduce } from '@/voice/lexicon';
import type { DesignConstraints, DesignPriority, KeepOutZone, PlannerHousehold } from './types';

const THIRD = 1 / 3;
/** Named places, because models pick a name reliably and guess coordinates badly. */
const PLACES = {
  left_end: { label: 'Left end', bounds: { x: 0, z: 0, width: THIRD, depth: 1 } },
  right_end: { label: 'Right end', bounds: { x: 1 - THIRD, z: 0, width: THIRD, depth: 1 } },
  middle: { label: 'Middle', bounds: { x: THIRD, z: 0, width: THIRD, depth: 1 } },
  railing_side: { label: 'Railing side', bounds: { x: 0, z: 0.5, width: 1, depth: 0.5 } },
  wall_side: { label: 'House wall side', bounds: { x: 0, z: 0, width: 1, depth: 0.5 } },
  left_railing_corner: { label: 'Left corner by the railing', bounds: { x: 0, z: 0.5, width: THIRD, depth: 0.5 } },
  right_railing_corner: { label: 'Right corner by the railing', bounds: { x: 1 - THIRD, z: 0.5, width: THIRD, depth: 0.5 } },
  left_wall_corner: { label: 'Left corner by the house wall', bounds: { x: 0, z: 0, width: THIRD, depth: 0.5 } },
  right_wall_corner: { label: 'Right corner by the house wall', bounds: { x: 1 - THIRD, z: 0, width: THIRD, depth: 0.5 } },
} satisfies Record<string, KeepOutZone>;
type Place = keyof typeof PLACES;

const PRIORITIES: DesignPriority[] = ['most_plants', 'most_savings', 'lowest_cost', 'least_work', 'most_food'];
const SYSTEMS: HydroSystemType[] = ['dwc', 'vertical_tower', 'nft', 'dutch_bucket'];
const MAX_BUDGET_INR = 500_000;
const MAX_REQUEST_CHARS = 1000;
/** A reply is about 100 tokens. A small limit cuts off the rare one that never closes its JSON. */
const MAX_TOKENS = 400;
const ATTEMPTS = 3;

export interface RawRequest {
  /** The words the setting comes from, copied from the request, so an invented setting can be dropped */
  budgetWords: string;
  budgetInr: number;
  priorityWords: string;
  priority: DesignPriority | 'unchanged';
  keepFree: Place[];
  preferCrops: string[];
  avoidCrops: string[];
  avoidSystems: HydroSystemType[];
}

const list = (values: readonly string[]): JsonSchema => ({ type: 'array', items: { type: 'string', enum: values } });
const properties: Record<keyof RawRequest, JsonSchema> = {
  budgetWords: { type: 'string' }, budgetInr: { type: 'number' },
  priorityWords: { type: 'string' }, priority: { type: 'string', enum: [...PRIORITIES, 'unchanged'] },
  keepFree: list(Object.keys(PLACES)),
  preferCrops: list(CROP_IDS), avoidCrops: list(CROP_IDS),
  avoidSystems: list(SYSTEMS),
};
const SCHEMA: JsonSchema = { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };

const NOTHING: RawRequest = {
  budgetWords: '', budgetInr: 0, priorityWords: '', priority: 'unchanged',
  keepFree: [], preferCrops: [], avoidCrops: [], avoidSystems: [],
};

const SYSTEM_PROMPT = `You fill in a settings form from a family's request about their balcony garden. The request can be in any Indian language or a mix. Never ask questions. Fill in every setting the request mentions, even if other parts are vague, and leave the rest at "", 0, "unchanged" or [].

- budgetWords, budgetInr: only if they mention money. Copy their words, then give the new most they will spend on setup, in rupees. For "1000 less", subtract from the current budget.
- priorityWords, priority: only if they say what matters most. Copy their words, then choose: most_plants (fill the whole balcony, as many plants of any kind as fit), most_savings (save more money), lowest_cost (cheap to set up), least_work (easy, less daily care), most_food (a bigger harvest of what they eat). Refusing a system is not a priority. Wanting more of a named crop, such as "methi zyada" or "more mint", is not a priority either: put it in preferCrops only and leave priority "unchanged".
- keepFree: places to leave empty. Left and right are as seen from the house door, facing the railing.
- preferCrops: crops they want, or want more of. avoidCrops: crops they do not want. Use only these ids: ${CROP_IDS.map((id) => `${id} (${CROP_EXTRAS[id].aliases.filter((name) => /^[a-z ]+$/.test(name)).slice(0, 3).join(', ')})`).join('; ')}. Any tomato is cherry_tomato. Leafy greens in general are palak and chaulai.
- avoidSystems: equipment they do not want. dwc = crates or tubs, vertical_tower = towers, nft = rails or pipes, dutch_bucket = buckets.

If the request has nothing to do with the garden, leave everything empty.`;

const describeRequest = (prompt: string, length: number, width: number, budget: number): string =>
  `Balcony: ${length} ft along the railing, ${width} ft deep. Current budget: ${budget > 0 ? `${budget} rupees` : 'none set'}.\nRequest: ${prompt}`;

/** Worked examples. Without them the model often asked a question instead of filling in the form. */
const EXAMPLES: [string, number, Partial<RawRequest>][] = [
  ['I need the right side empty for drying clothes, and I hate brinjal', 5000, { keepFree: ['right_end'], avoidCrops: ['brinjal'] }],
  ['budget 500 badha do, aur mujhe roz kam mehnat chahiye', 4000, { budgetWords: 'budget 500 badha do', budgetInr: 4500, priorityWords: 'roz kam mehnat', priority: 'least_work' }],
  ['பைப் சிஸ்டம் வேண்டாம், புதினா நிறைய வேண்டும்', 6000, { preferCrops: ['pudina'], avoidSystems: ['nft'] }],
  ['When is the next train to Pune?', 5000, {}],
  ['मुझे बाल्टियाँ नहीं चाहिए, 3500 से ज़्यादा खर्च नहीं करूँगा', 0, { budgetWords: '3500 से ज़्यादा खर्च नहीं', budgetInr: 3500, avoidSystems: ['dutch_bucket'] }],
];

const messagesFor = (prompt: string, balcony: BalconyProfile, budget: number): ChatMessage[] => [
  { role: 'system', content: SYSTEM_PROMPT },
  ...EXAMPLES.flatMap(([ask, at, reply]): ChatMessage[] => [
    { role: 'user', content: describeRequest(ask, 8, 4, at) },
    { role: 'assistant', content: JSON.stringify({ ...NOTHING, ...reply }) },
  ]),
  { role: 'user', content: describeRequest(prompt, balcony.dimensionsFt.length, balcony.dimensionsFt.width, budget) },
];

const lettersOnly = (text: string): string => text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
const isQuoted = (words: unknown, request: string): boolean =>
  typeof words === 'string' && lettersOnly(words).length > 0 && lettersOnly(request).includes(lettersOnly(words));

/** Only what this request asks for, with every value checked. A schema is a request, not a guarantee. */
export function readRequest(raw: RawRequest, request: string, budgetNow: number): DesignConstraints {
  const from = <T extends string>(value: unknown, ok: (item: string) => item is T): T[] =>
    Array.isArray(value) ? [...new Set(value.filter((item): item is T => typeof item === 'string' && ok(item)))] : [];
  const avoidCrops = from(raw.avoidCrops, (id): id is CropId => isCropId(id));
  const preferCrops = from(raw.preferCrops, (id): id is CropId => isCropId(id)).filter((id) => !avoidCrops.includes(id));
  const places = from(raw.keepFree, (id): id is Place => Object.hasOwn(PLACES, id));
  const avoidSystems = from(raw.avoidSystems, (id): id is HydroSystemType => (SYSTEMS as string[]).includes(id));
  const budget = Number.isFinite(raw.budgetInr) && raw.budgetInr > 0 && isQuoted(raw.budgetWords, request)
    ? Math.min(MAX_BUDGET_INR, Math.round(raw.budgetInr)) : 0;
  const newBudget = budget && budget !== budgetNow ? budget : 0;
  const priority = PRIORITIES.find((value) => value === raw.priority && isQuoted(raw.priorityWords, request));
  // "More palak" is about one crop. The model sometimes reads it as more plants or more food overall.
  const onlyOneCrop = (priority === 'most_plants' || priority === 'most_food') && findProduce(raw.priorityWords).length > 0;
  return {
    // A spending limit is not a wish for the cheapest plan, though the model often adds one.
    ...(priority && !onlyOneCrop && !(newBudget && priority === 'lowest_cost') && { priority }),
    ...(newBudget && { budgetCapInr: newBudget }),
    ...(places.length && { extraKeepOutZones: places.map((place) => PLACES[place]) }),
    ...(preferCrops.length && { preferCrops }),
    ...(avoidCrops.length && { avoidCrops }),
    ...(avoidSystems.length && { avoidSystems }),
  };
}

const GOAL_WORDS: Record<DesignPriority, Record<LanguagePreference, string>> = {
  most_plants: { en: 'fit as many plants as possible', hi: 'ज़्यादा से ज़्यादा पौधे', hinglish: 'ज़्यादा से ज़्यादा plants' },
  most_savings: { en: 'aim for the most savings', hi: 'सबसे ज़्यादा बचत पर ध्यान', hinglish: 'सबसे ज़्यादा saving पर focus' },
  lowest_cost: { en: 'aim for the lowest setup cost', hi: 'सबसे कम खर्च पर ध्यान', hinglish: 'सबसे कम setup cost पर focus' },
  least_work: { en: 'aim for the least daily work', hi: 'रोज़ की कम मेहनत पर ध्यान', hinglish: 'कम daily मेहनत पर focus' },
  most_food: { en: 'aim for the most food', hi: 'सबसे ज़्यादा उपज पर ध्यान', hinglish: 'सबसे ज़्यादा harvest पर focus' },
};
const SYSTEM_WORDS: Record<HydroSystemType, Record<LanguagePreference, string>> = {
  dwc: { en: 'crates', hi: 'क्रेट', hinglish: 'crates' },
  vertical_tower: { en: 'towers', hi: 'टावर', hinglish: 'towers' },
  nft: { en: 'rails', hi: 'पाइप वाली रेल', hinglish: 'rails' },
  dutch_bucket: { en: 'fruit buckets', hi: 'फल वाली बाल्टियाँ', hinglish: 'fruit buckets' },
};
const PLACE_WORDS: Record<string, Record<LanguagePreference, string>> = {
  'Left end': { en: 'the left end', hi: 'बायाँ हिस्सा', hinglish: 'left side' },
  'Right end': { en: 'the right end', hi: 'दायाँ हिस्सा', hinglish: 'right side' },
  'Middle': { en: 'the middle', hi: 'बीच का हिस्सा', hinglish: 'बीच का हिस्सा' },
  'Railing side': { en: 'the railing side', hi: 'रेलिंग की तरफ़ का हिस्सा', hinglish: 'railing side' },
  'House wall side': { en: 'the house wall side', hi: 'दीवार की तरफ़ का हिस्सा', hinglish: 'दीवार वाली side' },
  'Left corner by the railing': { en: 'the left corner by the railing', hi: 'रेलिंग के पास बायाँ कोना', hinglish: 'railing के पास left corner' },
  'Right corner by the railing': { en: 'the right corner by the railing', hi: 'रेलिंग के पास दायाँ कोना', hinglish: 'railing के पास right corner' },
  'Left corner by the house wall': { en: 'the left corner by the house wall', hi: 'दीवार के पास बायाँ कोना', hinglish: 'दीवार के पास left corner' },
  'Right corner by the house wall': { en: 'the right corner by the house wall', hi: 'दीवार के पास दायाँ कोना', hinglish: 'दीवार के पास right corner' },
};
const UNCLEAR: Record<LanguagePreference, string> = {
  en: 'What should I change? You can name a budget, a crop, a kind of equipment, or a place to keep free.',
  hi: 'क्या बदलना है? आप बजट, कोई फ़सल, कोई सिस्टम, या खाली रखने की जगह बता सकते हैं।',
  hinglish: 'क्या change करना है? आप budget, कोई crop, कोई system, या खाली रखने की जगह बता सकते हैं।',
};

/** Written here and not by the model, so it always matches what will really change. */
function explain(asked: DesignConstraints, language: LanguagePreference): string {
  const say = (en: string, hi: string, hinglish: string) => ({ en, hi, hinglish })[language];
  const crops = (ids: string[]) =>
    ids.map((id) => (language === 'en' ? CROPS[id as CropId].name.replace(/\s*\(.*\)/, '') : CROPS[id as CropId].hindiName)).join(', ');
  const parts = [
    asked.priority && GOAL_WORDS[asked.priority][language],
    asked.budgetCapInr && ((amount) => say(`keep setup within ${amount}`, `खर्च ${amount} के अंदर`, `setup ${amount} के अंदर`))(`₹${asked.budgetCapInr.toLocaleString('en-IN')}`),
    asked.extraKeepOutZones && ((places) => say(`keep ${places} free`, `${places} खाली`, `${places} खाली`))(asked.extraKeepOutZones.map(({ label }) => PLACE_WORDS[label][language]).join(', ')),
    asked.preferCrops && say(`give ${crops(asked.preferCrops)} a place first`, `${crops(asked.preferCrops)} को पहले जगह`, `${crops(asked.preferCrops)} को पहले जगह`),
    asked.avoidCrops && say(`leave out ${crops(asked.avoidCrops)}`, `${crops(asked.avoidCrops)} नहीं`, `${crops(asked.avoidCrops)} नहीं`),
    asked.avoidSystems && ((names) => say(`use no ${names}`, `${names} नहीं`, `${names} नहीं`))(asked.avoidSystems.map((system) => SYSTEM_WORDS[system][language]).join(', ')),
  ].filter(Boolean);
  if (!parts.length) return UNCLEAR[language];
  return `${say('Changes: ', 'बदलाव: ', 'Changes: ')}${parts.join('; ')}${language === 'en' ? '.' : '।'}`;
}

/** Adds a request to the earlier ones. Where they disagree, the newer one wins. */
export function mergeConstraints(current: DesignConstraints, asked: DesignConstraints, language: LanguagePreference): DesignConstraints {
  const union = <T>(a: T[] = [], b: T[] = []): T[] => [...new Set([...a, ...b])];
  const zones = [...(current.extraKeepOutZones ?? []), ...(asked.extraKeepOutZones ?? [])];
  return {
    ...current,
    ...(asked.priority && { priority: asked.priority }),
    ...(asked.budgetCapInr && { budgetCapInr: asked.budgetCapInr }),
    extraKeepOutZones: zones.filter((zone, i) => zones.findIndex(({ label }) => label === zone.label) === i),
    preferCrops: union(current.preferCrops?.filter((id) => !asked.avoidCrops?.includes(id)), asked.preferCrops),
    avoidCrops: union(current.avoidCrops?.filter((id) => !asked.preferCrops?.includes(id)), asked.avoidCrops),
    avoidSystems: union(current.avoidSystems, asked.avoidSystems),
    explanation: explain(asked, language),
  };
}

/**
 * Pass the result to `designFarmlet(balcony, household, constraints)`. Send the
 * previous constraints as `current` so that requests add up. When the request
 * was unclear, nothing changes and `explanation` is a question. Throws
 * SarvamError when Sarvam cannot be reached; keep the old plans on screen then.
 */
export async function interpretDesignRequest(
  prompt: string, balcony: BalconyProfile, household: PlannerHousehold, current: DesignConstraints = {},
  model: string = SARVAM_MODELS.reasoning,
): Promise<DesignConstraints> {
  const request = prompt.trim().slice(0, MAX_REQUEST_CHARS);
  const budget = current.budgetCapInr ?? household.monthlyBudgetCapInr;
  let asked: DesignConstraints | null = null;
  let failure: unknown;
  // The same request sometimes comes back empty or cut off, so look again before giving up.
  for (let attempt = 0; request && attempt < ATTEMPTS; attempt++) {
    try {
      const raw = await chatJson<RawRequest>(
        messagesFor(request, balcony, budget), { name: 'design_request', schema: SCHEMA },
        { model, temperature: 0.1 + attempt * 0.2, maxTokens: MAX_TOKENS, timeoutMs: 15_000, retries: 1 },
      );
      const found = readRequest(raw, request, budget);
      const emptyBefore = asked !== null;
      asked = found;
      if (Object.keys(found).length || emptyBefore) break; // two empty readings mean it really is unclear
    } catch (error) {
      failure = error;
      if (error instanceof SarvamError && error.status && error.status < 500 && error.status !== 429) break;
    }
  }
  if (request && !asked) throw failure;
  return mergeConstraints(current, asked ?? {}, household.preferredLanguage);
}
