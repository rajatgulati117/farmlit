/**
 * What to ask next. Ported from Alfred's mission.py and policy.py: there is no
 * cursor to advance, so the answer is recomputed from the state every time, and
 * a question only counts as asked once the user has heard it.
 */
import type { LanguagePreference } from '@/types/contracts';
import { CROPS, isCropId } from '@/data/crops';
import type { HeardItem, InterviewState, SlotKey } from './types';

const MAX_TURNS = 12;

/** In asking order, with how many heard attempts each question gets. */
const SLOTS: { key: SlotKey; maxAsks: number }[] = [
  { key: 'householdSize', maxAsks: 2 },
  { key: 'produce', maxAsks: 2 },
  { key: 'quantities', maxAsks: 1 },
  { key: 'experience', maxAsks: 1 },
  { key: 'budget', maxAsks: 2 },
];

export const lacksQuantity = (item: HeardItem): boolean =>
  item.cropId !== null && item.weeklyGrams === undefined && (!item.gramsPerPurchase || !item.frequency);

function isAnswered(state: InterviewState, key: SlotKey): boolean {
  if (state.unsure.includes(key)) return true;
  switch (key) {
    case 'householdSize': return state.householdSize !== undefined;
    case 'produce': return state.items.length > 0;
    case 'quantities': return !state.items.some(lacksQuantity);
    case 'experience': return state.experience !== undefined;
    case 'budget': return state.budget !== undefined;
  }
}

/** The next question, or null when the interview is over. */
export function nextSlot(state: InterviewState): SlotKey | null {
  if (state.turn >= MAX_TURNS) return null;
  return SLOTS.find(({ key, maxAsks }) => !isAnswered(state, key) && (state.asks[key] ?? 0) < maxAsks)?.key ?? null;
}

type Lines = Record<LanguagePreference, string>;

const QUESTIONS: Record<Exclude<SlotKey, 'quantities'>, Lines> = {
  householdSize: {
    en: 'How many people eat at home every day?',
    hi: 'आपके घर में रोज़ कितने लोग खाना खाते हैं?',
    hinglish: 'आपके घर में daily कितने लोग खाना खाते हैं?',
  },
  produce: {
    en: 'Which vegetables, herbs and fruits do you buy most often? Tell me roughly how much, too.',
    hi: 'आप कौन सी सब्ज़ियाँ, हरे पत्ते और फल सबसे ज़्यादा खरीदते हैं? मोटे तौर पर कितना, यह भी बताइए।',
    hinglish: 'आप कौन सी सब्ज़ियाँ, herbs और fruits सबसे ज़्यादा खरीदते हैं? Roughly कितना, ये भी बताइए।',
  },
  experience: {
    en: 'Have you grown plants before, or would this be your first time?',
    hi: 'क्या आपने पहले पौधे उगाए हैं, या यह पहली बार होगा?',
    hinglish: 'क्या आपने पहले plants उगाए हैं, या ये first time होगा?',
  },
  budget: {
    en: 'How much are you comfortable spending to set this up?',
    hi: 'इसे लगाने में आप कितना खर्च करना चाहेंगे?',
    hinglish: 'इसका setup लगाने में आप कितना खर्च करना चाहेंगे?',
  },
};

export function questionFor(state: InterviewState, slot: SlotKey): string {
  if (slot !== 'quantities') return QUESTIONS[slot][state.language];
  const missing = state.items.filter(lacksQuantity).slice(0, 3).map(({ name, cropId, key }) =>
    state.language !== 'en' && cropId === key && isCropId(cropId) ? CROPS[cropId].hindiName : name.replace(/\s*\(.*\)/, ''),
  );
  return {
    en: `How much ${missing.join(', ')} do you buy at a time, and how often?`,
    hi: `${missing.join(', ')} आप एक बार में कितना लेते हैं, और कितनी बार?`,
    hinglish: `${missing.join(', ')} आप एक बार में कितना लेते हैं, और week में कितनी बार?`,
  }[state.language];
}

export const LINES: Record<'greeting' | 'notHeard' | 'closing', Lines> = {
  greeting: {
    en: 'Namaste! Let us plan your balcony farm.',
    hi: 'नमस्ते! चलिए आपकी बालकनी का खेत प्लान करते हैं।',
    hinglish: 'नमस्ते! चलिए आपका balcony farm plan करते हैं।',
  },
  notHeard: {
    en: 'Sorry, I did not catch that.',
    hi: 'माफ़ कीजिए, मैं सुन नहीं पाया।',
    hinglish: 'Sorry, मैं सुन नहीं पाया।',
  },
  closing: {
    en: 'Thank you! Your three farm plans are ready.',
    hi: 'धन्यवाद! आपके तीनों प्लान तैयार हैं।',
    hinglish: 'Thank you! आपके तीनों farm plans ready हैं।',
  },
};
