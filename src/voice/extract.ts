/**
 * One user turn in, structured facts out. Sarvam-105B Conversations does the
 * understanding; everything it returns must quote the user's own words, and a
 * fact whose quote is not in the transcript is dropped (Alfred's evidence rule).
 */
import type { FrequencyType, HouseholdConsumeProfile } from '@/types/contracts';
import { chatJson, type JsonSchema } from '@/lib/sarvam';
import { findProduce, fold, resolveProduce, toGrams, UNITS, type Produce, type Unit } from './lexicon';
import type { InterviewState, SlotKey } from './types';

type Experience = HouseholdConsumeProfile['experienceLevel'];

export interface TurnFacts {
  householdSize?: { value: number; quote: string };
  experience?: { value: Experience; quote: string };
  budget?: { value: number; quote: string };
  items: {
    produce: Produce;
    gramsPerPurchase?: number;
    frequency?: FrequencyType;
    spendInr?: number;
    spokenQuantity?: string;
    quote: string;
  }[];
  removedKeys: string[];
  unsure: SlotKey[];
  wantsRepeat: boolean;
  acknowledgement: string;
}

export type Extractor = (state: InterviewState, transcript: string) => Promise<TurnFacts>;

const FREQUENCIES: FrequencyType[] = ['daily', 'few_times_week', 'weekly', 'occasional'];
const EXPERIENCES: Experience[] = ['beginner', 'diy_comfortable', 'experienced'];
const SLOT_KEYS: SlotKey[] = ['householdSize', 'produce', 'quantities', 'experience', 'budget'];

const object = (properties: Record<string, JsonSchema>): JsonSchema => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});
const string = { type: 'string' };
const number = { type: 'number' };
const quoted = (value: JsonSchema) => object({ value, quote: string });

const SCHEMA = object({
  householdSize: quoted(number),
  experience: quoted({ type: 'string', enum: [...EXPERIENCES, 'unknown'] }),
  budgetInr: quoted(number),
  items: {
    type: 'array',
    items: object({
      name: string,
      amount: number,
      unit: { type: 'string', enum: [...UNITS] },
      frequency: { type: 'string', enum: [...FREQUENCIES, 'unknown'] },
      spendInrPerPurchase: number,
      spokenQuantity: string,
      quote: string,
    }),
  },
  removedItems: { type: 'array', items: string },
  unsureAbout: { type: 'array', items: { type: 'string', enum: SLOT_KEYS } },
  wantsRepeat: { type: 'boolean' },
  acknowledgement: string,
});

interface RawTurn {
  householdSize: { value: number; quote: string };
  experience: { value: Experience | 'unknown'; quote: string };
  budgetInr: { value: number; quote: string };
  items: {
    name: string; amount: number; unit: Unit; frequency: FrequencyType | 'unknown';
    spendInrPerPurchase: number; spokenQuantity: string; quote: string;
  }[];
  removedItems: string[];
  unsureAbout: SlotKey[];
  wantsRepeat: boolean;
  acknowledgement: string;
}

const REPLY_LANGUAGE = { en: 'English', hi: 'Hindi in Devanagari', hinglish: 'Hinglish (Hindi words in Devanagari, English words in Latin script)' };

const prompt = (state: InterviewState): string => `You extract facts from one spoken reply in an interview about an Indian family's vegetable shopping. The reply may be in any Indian language or code-mixed.

Rules:
- Only record what the user says in the LATEST reply. Earlier lines are context for short answers like "do gaddi".
- Every quote must be copied exactly from the latest reply. If something was not said, use 0, "unknown" or an empty string.
- householdSize: people eating at home. budgetInr: what they can spend on setup, in rupees ("paanch hazaar" is 5000).
- experience: beginner (never grew plants), diy_comfortable (some pots or handy with tools), experienced (has done hydroponics or serious gardening).
- items: one per vegetable, herb or fruit they buy. amount and unit are per purchase: "ek gaddi" is 1 bunch, "aadha kilo" is 0.5 kg, "ek pav" is 1 pav. frequency is how often they buy: daily, few_times_week (2 to 5 times), weekly, occasional (less than weekly).
- If a quantity answer covers items already known, list those items again by name.
- removedItems: foods they say they do not buy after all.
- unsureAbout: topics they say they do not know.
- wantsRepeat: true only if they ask you to repeat or did not understand.
- acknowledgement: at most 8 warm words in ${REPLY_LANGUAGE[state.language]}. Never ask a question.

Known items: ${state.items.map((item) => item.name).join(', ') || 'none'}
Question just asked about: ${state.pending ?? 'nothing'}`;

const inRange = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

/** Turns a model reply into facts, discarding anything unsupported or absurd. */
export function verifyFacts(raw: RawTurn, transcript: string): TurnFacts {
  const heard = ` ${fold(transcript)} `;
  const said = (quote: unknown): quote is string =>
    typeof quote === 'string' && fold(quote) !== '' && heard.includes(` ${fold(quote)} `);

  const items: TurnFacts['items'] = [];
  for (const item of raw.items ?? []) {
    if (!said(item.quote)) continue;
    const produce = resolveProduce(item.name) ?? findProduce(item.name)[0]?.produce;
    const name = item.name.trim().slice(0, 40);
    if (!produce && !name) continue;
    // Unknown foods are kept as "cannot grow" rather than guessed at.
    const known = produce ?? { key: fold(name), cropId: null, name };
    const grams = inRange(item.amount, 0.01, 20_000) ? toGrams(item.amount, item.unit, known) : null;
    items.push({
      produce: known,
      quote: item.quote,
      ...(grams && { gramsPerPurchase: grams }),
      ...(grams && said(item.spokenQuantity) && { spokenQuantity: item.spokenQuantity.trim() }),
      ...(FREQUENCIES.includes(item.frequency as FrequencyType) && { frequency: item.frequency as FrequencyType }),
      ...(inRange(item.spendInrPerPurchase, 1, 5000) && { spendInr: item.spendInrPerPurchase }),
    });
  }

  const { householdSize: size, experience, budgetInr: budget } = raw;
  const acknowledgement = (raw.acknowledgement ?? '').trim();
  return {
    ...(inRange(size?.value, 1, 30) && said(size.quote) && { householdSize: { value: Math.round(size.value), quote: size.quote } }),
    ...(EXPERIENCES.includes(experience?.value as Experience) && said(experience.quote) && { experience: { value: experience.value as Experience, quote: experience.quote } }),
    ...(inRange(budget?.value, 100, 500_000) && said(budget.quote) && { budget: { value: Math.round(budget.value), quote: budget.quote } }),
    items,
    removedKeys: (raw.removedItems ?? []).filter(said).flatMap((name) => resolveProduce(name)?.key ?? []),
    unsure: (raw.unsureAbout ?? []).filter((key) => SLOT_KEYS.includes(key)),
    wantsRepeat: raw.wantsRepeat === true,
    // The policy owns the questions, so an acknowledgement that asks one is dropped.
    acknowledgement: acknowledgement.length <= 90 && !/[?？]/.test(acknowledgement) ? acknowledgement : '',
  };
}

export const extractWithSarvam: Extractor = async (state, transcript) => {
  const context = state.transcript.slice(-6).map(({ speaker, text }) => `${speaker}: ${text}`).join('\n');
  const raw = await chatJson<RawTurn>(
    [
      { role: 'system', content: prompt(state) },
      { role: 'user', content: `Earlier:\n${context}\n\nLATEST reply:\n${transcript}` },
    ],
    { name: 'interview_turn', schema: SCHEMA },
    { temperature: 0, timeoutMs: 12_000, retries: 1 },
  );
  return verifyFacts(raw, transcript);
};

// --- offline fallback -------------------------------------------------------

const NUMBER_WORDS: Record<string, number> = Object.fromEntries(
  ([
    [0.5, 'aadha adha half आधा'], [1, 'ek one a एक'], [2, 'do two दो'], [3, 'teen tin three तीन'],
    [4, 'char chaar four चार'], [5, 'panch paanch five पांच पाँच'], [6, 'chhe chhah che six छह छः छे'],
    [7, 'saat seven सात'], [8, 'aath eight आठ'], [9, 'nau nine नौ'], [10, 'das ten दस'],
  ] as [number, string][]).flatMap(([value, words]) => words.split(' ').map((word) => [fold(word), value])),
);
const UNIT_WORDS: Record<string, Unit> = Object.fromEntries(
  ([
    ['g', 'g gm gms gram grams ग्राम'], ['kg', 'kg kgs kilo kilos किलो'], ['pav', 'pav paav पाव'],
    ['bunch', 'gaddi gaddiyan gucchi guchhi bunch bunches गड्डी गुच्छा गड्डियां'], ['piece', 'piece pieces pcs पीस'],
  ] as [Unit, string][]).flatMap(([unit, words]) => words.split(' ').map((word) => [fold(word), unit])),
);
const FREQUENCY_PATTERNS: [RegExp, FrequencyType][] = [
  [/\b(daily|roz|rozana|every ?day)\b|रोज/, 'daily'],
  [/\b(2|3|4|5|do|teen|char|two|three|four) (baar|bar|times|x)\b|(दो|तीन|चार|2|3|4|5) बार/, 'few_times_week'],
  [/\b(weekly|hafte|hafta|week)\b|हफ्ते|हफ्ता/, 'weekly'],
  [/\b(kabhi|sometimes|month|mahine|occasionally)\b|कभी|महीने/, 'occasional'],
];

function numberIn(words: string[]): number | undefined {
  for (let i = 0; i < words.length; i++) {
    const value = /^\d+(\.\d+)?$/.test(words[i]) ? Number(words[i]) : NUMBER_WORDS[words[i]];
    if (value === undefined) continue;
    if (/^(hazar|hazaar|thousand|हजार)$/.test(words[i + 1] ?? '')) return value * 1000;
    return value;
  }
  return undefined;
}

/**
 * Keyword matching for when Sarvam is unreachable, so a flaky connection slows
 * the interview down instead of ending it. Understands far less than the model.
 */
export const extractOffline: Extractor = async (state, transcript) => {
  const text = fold(transcript);
  const words = text.split(' ');
  const frequency = FREQUENCY_PATTERNS.find(([pattern]) => pattern.test(text))?.[1];
  const mentions = findProduce(transcript);
  const facts: TurnFacts = { items: [], removedKeys: [], unsure: [], wantsRepeat: false, acknowledgement: '' };

  const amountIn = (from: number, to: number) => {
    for (let i = from; i < to; i++) {
      const joined = /^(\d+(?:\.\d+)?)(g|gm|kg)$/.exec(words[i]);
      if (joined) return { amount: Number(joined[1]), unit: UNIT_WORDS[joined[2]], spoken: words[i] };
      const unit = UNIT_WORDS[words[i]];
      if (unit) return { amount: (i > from ? numberIn([words[i - 1]]) : undefined) ?? 1, unit, spoken: words.slice(Math.max(from, i - 1), i + 1).join(' ') };
    }
    return undefined;
  };
  mentions.forEach(({ produce, start, end }, i) => {
    const before = i ? mentions[i - 1].end : 0;
    const after = mentions[i + 1]?.start ?? words.length;
    const quantity = amountIn(before, start) ?? (i === mentions.length - 1 ? amountIn(end, after) : undefined);
    const grams = quantity && toGrams(quantity.amount, quantity.unit, produce);
    facts.items.push({
      produce, quote: words.slice(start, end).join(' '), frequency,
      ...(grams && { gramsPerPurchase: grams, spokenQuantity: quantity.spoken }),
    });
  });

  const value = numberIn(words);
  if (/\b(pata nahi|not sure|dont know|don t know)\b|पता नहीं/.test(text) && state.pending) facts.unsure.push(state.pending);
  else if (state.pending === 'householdSize' && inRange(value, 1, 30)) facts.householdSize = { value, quote: transcript };
  else if (state.pending === 'budget' && inRange(value, 100, 500_000)) facts.budget = { value, quote: transcript };
  else if (state.pending === 'experience') {
    const beginner = /\b(first|never|no|nahi|pehli|beginner)\b|पहली|नहीं/.test(text);
    if (beginner || /\b(yes|haan|han|some|grown|gamle)\b|हां|हाँ|गमले/.test(text)) {
      facts.experience = { value: beginner ? 'beginner' : 'diy_comfortable', quote: transcript };
    }
  }
  return facts;
};
