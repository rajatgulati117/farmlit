import type { FrequencyType, HouseholdConsumeProfile, LanguagePreference, ProduceConsumptionItem } from '@/types/contracts';
import type { RegionalLanguage } from '@/data/crop-names';

/**
 * Approved additions, kept here until `contracts.ts` has them (see SYNC_LOG.md).
 * `cropId` is null at runtime for produce we cannot grow, such as aloo.
 */
export type ConsumptionItem = ProduceConsumptionItem & {
  spokenQuantity?: string;
  source?: 'voice' | 'bill' | 'manual';
};

/** Emitted after every user turn, before the reply is spoken. */
export interface InterviewUpdate {
  sessionId: string;
  turn: number;
  userTranscript: string;
  assistantText: string;
  profile: Partial<HouseholdConsumeProfile>;
  changedFields: (keyof HouseholdConsumeProfile)[];
  interviewComplete: boolean;
}

export type SlotKey = 'householdSize' | 'produce' | 'quantities' | 'experience' | 'budget';

/** The words that justify a stored value. No quote, no value. */
export interface Evidence { turn: number; quote: string }
export interface Known<T> { value: T; evidence: Evidence }

/** What the live call can be held in. Proposed for `contracts.ts` (see SYNC_LOG.md). */
export type VoiceLanguage = LanguagePreference | RegionalLanguage;

export interface HeardItem {
  key: string;
  cropId: string | null;
  name: string;
  priceInrPerKg?: number;
  gramsPerPurchase?: number;
  frequency?: FrequencyType;
  /** From a bill, where the weekly amount is already known */
  weeklyGrams?: number;
  weeklySpendInr?: number;
  spokenQuantity?: string;
  source: 'voice' | 'bill' | 'manual';
  evidence?: Evidence;
}

/** Plain JSON: the server keeps nothing, so the client sends this back each turn. */
export interface InterviewState {
  sessionId: string;
  language: LanguagePreference;
  turn: number;
  householdSize?: Known<number>;
  experience?: Known<HouseholdConsumeProfile['experienceLevel']>;
  budget?: Known<number>;
  items: HeardItem[];
  /** Questions the user answered with "not sure"; they are not asked again */
  unsure: SlotKey[];
  /** Times each question was actually heard */
  asks: Partial<Record<SlotKey, number>>;
  pending: SlotKey | null;
  transcript: { speaker: 'assistant' | 'user'; text: string }[];
  complete: boolean;
}

/** What the live voice agent sends over Daily after each question and answer. */
export interface LiveInterviewMessage {
  type: 'farmlit-interview';
  turn: number;
  /** Set when this message follows an answer */
  userTranscript: string;
  /** Set when this message follows a question */
  assistantText: string;
  /** The agenda item being asked, or null between questions */
  pending: string | null;
  complete: boolean;
  state: {
    language: VoiceLanguage;
    householdSize?: number;
    experience?: HouseholdConsumeProfile['experienceLevel'];
    budget?: number;
    caretaker?: string;
    careMinutesPerDay?: number;
    wantsToGrow: string[];
    doesNotWant: string[];
    items: HeardItem[];
  };
}
