/**
 * Food names and quantities, as spoken. Ported from Alfred's lexicon.py:
 * exact alias first, then a near miss only when it points at a single food.
 */
import type { FrequencyType } from '@/types/contracts';
import { CROP_EXTRAS, CROP_IDS, CROPS, type CropId } from '@/data/crops';
import { REGIONAL_NAMES } from '@/data/crop-names';

export interface Produce {
  /** Stable identity for merging. Tamatar and cherry tomato differ here. */
  key: string;
  /** null when it is not one of the 16 crops we can grow */
  cropId: CropId | null;
  name: string;
  /** Set when the usual price differs from the crop we would grow instead */
  priceInrPerKg?: number;
}

const OTHER_PRODUCE: [key: string, name: string, aliases: string[]][] = [
  ['potato', 'Potato (Aloo)', ['aloo', 'alu', 'aaloo', 'potato', 'potatoes', 'आलू']],
  ['onion', 'Onion (Pyaaz)', ['pyaz', 'pyaaz', 'onion', 'onions', 'प्याज', 'प्याज़']],
  ['garlic', 'Garlic (Lahsun)', ['lahsun', 'lehsun', 'garlic', 'लहसुन']],
  ['ginger', 'Ginger (Adrak)', ['adrak', 'ginger', 'अदरक']],
  ['lemon', 'Lemon (Nimbu)', ['nimbu', 'neembu', 'lemon', 'lemons', 'नींबू', 'निम्बू']],
  ['okra', 'Okra (Bhindi)', ['bhindi', 'okra', 'lady finger', 'ladies finger', 'भिंडी']],
  ['cauliflower', 'Cauliflower (Gobhi)', ['gobhi', 'gobi', 'phool gobhi', 'cauliflower', 'गोभी', 'फूलगोभी']],
  ['cabbage', 'Cabbage (Patta Gobhi)', ['patta gobhi', 'band gobhi', 'cabbage', 'पत्ता गोभी']],
  ['curry_leaf', 'Curry Leaf (Kadi Patta)', ['curry leaf', 'curry leaves', 'curry patta', 'kadi patta', 'kari patta', 'kadhi patta', 'कड़ी पत्ता', 'करी पत्ता']],
  ['carrot', 'Carrot (Gajar)', ['gajar', 'carrot', 'carrots', 'गाजर']],
  ['peas', 'Peas (Matar)', ['matar', 'mutter', 'peas', 'green peas', 'मटर']],
  ['bottle_gourd', 'Bottle Gourd (Lauki)', ['lauki', 'ghiya', 'doodhi', 'bottle gourd', 'लौकी']],
  ['bitter_gourd', 'Bitter Gourd (Karela)', ['karela', 'bitter gourd', 'करेला']],
  ['radish', 'Radish (Mooli)', ['mooli', 'muli', 'radish', 'मूली']],
  ['beans', 'Beans', ['beans', 'french beans', 'बीन्स']],
  ['banana', 'Banana (Kela)', ['kela', 'kele', 'banana', 'bananas', 'केला', 'केले']],
  ['apple', 'Apple (Seb)', ['seb', 'apple', 'apples', 'सेब']],
  ['tulsi', 'Tulsi', ['tulsi', 'holy basil', 'तुलसी']],
];

/** Lowercase, unify Indian letter forms and digits, and drop punctuation. */
export function fold(value: string): string {
  return value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f\u093c\u09bc\u0a3c\u0abc\u0b3c\u200b-\u200d]/g, '')
    // The Indian scripts sit 0x80 apart, each with its digits in the same place.
    .replace(/(?![\u0964\u0965])[\u0966-\u0d6f]/g, (letter) => {
      const digit = (letter.charCodeAt(0) - 0x0966) % 0x80;
      return digit < 10 ? String(digit) : letter;
    })
    .replace(/(\d)[,](?=\d)/g, '$1')
    .replace(/(?<!\d)\.|\.(?!\d)|[!-\-/:-@[-`{-~।’‘“”₹]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ALIASES = new Map<string, Produce>();
for (const id of CROP_IDS) {
  const produce: Produce = { key: id, cropId: id, name: CROPS[id].name };
  for (const alias of [...CROP_EXTRAS[id].aliases, id.replace('_', ' ')]) ALIASES.set(fold(alias), produce);
}
for (const [key, name, aliases] of OTHER_PRODUCE) {
  for (const alias of aliases) ALIASES.set(fold(alias), { key, cropId: null, name });
}
// Ordinary tomatoes can be replaced by home-grown cherry tomatoes, but only
// save what ordinary tomatoes cost.
for (const alias of ['tamatar', 'tomato', 'tomatoes', 'टमाटर']) {
  ALIASES.set(fold(alias), { key: 'tomato', cropId: 'cherry_tomato', name: 'Tomato (Tamatar)', priceInrPerKg: 40 });
}
for (const [key, names] of Object.entries(REGIONAL_NAMES)) {
  const produce = [...ALIASES.values()].find((item) => item.key === key);
  if (!produce) throw new Error(`crop-names.ts names an unknown food: ${key}`);
  for (const alias of Object.values(names).flatMap((list) => list.split('|'))) {
    const taken = ALIASES.get(fold(alias));
    if (taken && taken.key !== key) throw new Error(`"${alias}" is both ${taken.key} and ${key}`);
    ALIASES.set(fold(alias), produce);
  }
}
/** Everything the Python voice agent needs, so both sides share one food list. */
export function produceTable() {
  const rows = new Map<string, Produce & { hindiName?: string; bunchGrams?: number; pieceGrams?: number; names: Record<string, string>; aliases: string[] }>();
  for (const [alias, produce] of ALIASES) {
    const extras = produce.cropId === produce.key ? CROP_EXTRAS[produce.cropId] : undefined;
    const row = rows.get(produce.key) ?? {
      ...produce,
      ...(produce.cropId === produce.key && { hindiName: CROPS[produce.cropId].hindiName }),
      ...(extras?.bunchGrams && { bunchGrams: extras.bunchGrams }),
      ...(extras?.pieceGrams && { pieceGrams: extras.pieceGrams }),
      names: Object.fromEntries(Object.entries(REGIONAL_NAMES[produce.key] ?? {}).map(([lang, list]) => [lang, list.split('|')[0]])),
      aliases: [],
    };
    row.aliases.push(alias);
    rows.set(produce.key, row);
  }
  return { produce: [...rows.values()], keyterms: STT_KEYTERMS };
}
const LONGEST_ALIAS = Math.max(...[...ALIASES.keys()].map((alias) => alias.split(' ').length));

function editDistance(a: string, b: string, ceiling: number): number {
  if (Math.abs(a.length - b.length) > ceiling) return ceiling + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current.push(Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    previous = current;
  }
  return previous[b.length];
}

/** One spoken name to one food, or null when unknown or ambiguous. */
export function resolveProduce(term: string): Produce | null {
  const key = fold(term);
  const exact = ALIASES.get(key);
  if (exact) return exact;
  // Short words sit one edit from genuinely different foods, so never guess.
  if (key.length < 5) return null;
  const ceiling = key.length < 7 ? 1 : 2;
  let nearest = ceiling + 1;
  const matches = new Map<string, Produce>();
  for (const [alias, produce] of ALIASES) {
    const distance = editDistance(key, alias, ceiling);
    if (distance > ceiling || distance > nearest) continue;
    if (distance < nearest) matches.clear();
    nearest = distance;
    matches.set(produce.key, produce);
  }
  return matches.size === 1 ? [...matches.values()][0] : null;
}

/** Every food named in a sentence, longest name first, with its word position. */
export function findProduce(text: string): { produce: Produce; start: number; end: number }[] {
  const words = fold(text).split(' ');
  const found: { produce: Produce; start: number; end: number }[] = [];
  for (let start = 0; start < words.length; start++) {
    for (let size = Math.min(LONGEST_ALIAS, words.length - start); size > 0; size--) {
      const produce = ALIASES.get(words.slice(start, start + size).join(' '));
      if (!produce) continue;
      found.push({ produce, start, end: start + size });
      start += size - 1;
      break;
    }
  }
  return found;
}

// --- quantities -------------------------------------------------------------

export const UNITS = ['g', 'kg', 'pav', 'bunch', 'piece', 'unknown'] as const;
export type Unit = (typeof UNITS)[number];

/** Grams in one purchase, or null when the amount is missing or absurd. */
export function toGrams(amount: number, unit: Unit, produce: Produce): number | null {
  const extras = produce.cropId && produce.key === produce.cropId ? CROP_EXTRAS[produce.cropId] : undefined;
  const perUnit: Record<Unit, number> = {
    g: 1, kg: 1000, pav: 250, bunch: extras?.bunchGrams ?? 200, piece: extras?.pieceGrams ?? 100, unknown: 0,
  };
  const grams = Math.round(amount * perUnit[unit]);
  return grams >= 1 && grams <= 20_000 ? grams : null;
}

export const PURCHASES_PER_WEEK: Record<FrequencyType, number> = {
  daily: 7, few_times_week: 3, weekly: 1, occasional: 0.5,
};

/** Hints for Saaras, so it hears vegetable names rather than similar words. */
export const STT_KEYTERMS: string[] = [
  ...CROP_IDS.map((id) => CROPS[id].hindiName),
  'palak', 'methi', 'dhaniya', 'pudina', 'hari mirch', 'tamatar', 'baingan', 'kheera', 'sarson ka saag',
  'kadi patta', 'chaulai', 'shimla mirch', 'lettuce', 'bok choy', 'basil', 'cherry tomato', 'spring onion', 'gaddi', 'गड्डी', 'पाव',
];
