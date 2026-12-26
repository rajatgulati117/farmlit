/**
 * Browser side of the live voice call. Safe to import from a client component:
 * it holds no keys and only talks to the local voice agent.
 */
import type { HouseholdConsumeProfile, InterviewUpdate, LanguagePreference } from '@/types/contracts';
import type { FarmPreferences } from '@/planner/types';
import { buildProfile } from './profile';
import type { ConsumptionItem, LiveInterviewMessage, VoiceLanguage } from './types';

export const VOICE_AGENT_URL = process.env.NEXT_PUBLIC_VOICE_AGENT_URL ?? 'http://localhost:8788';

export interface LiveCall { roomUrl: string; token: string; expiresAt: number }
export type LiveProfile = Partial<HouseholdConsumeProfile> & FarmPreferences;
export type LiveUpdate = Omit<InterviewUpdate, 'profile'> & { profile: LiveProfile };

/** Opens a private room with the bot in it. Join it with `@daily-co/daily-js`. */
export async function startLiveCall(language: VoiceLanguage, seedItems: ConsumptionItem[] = []): Promise<LiveCall> {
  const response = await fetch(`${VOICE_AGENT_URL}/interviews/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      language,
      seedItems: seedItems.slice(0, 25).map(({ cropId, cropName, frequency, weeklyGrams, weeklySpendInr, source }) => ({
        cropId, cropName, frequency, weeklyGrams: weeklyGrams > 0 ? weeklyGrams : undefined, weeklySpendInr, source: source ?? 'bill',
      })),
    }),
  });
  if (!response.ok) throw new Error(`The voice agent could not start the call (${response.status})`);
  return (await response.json()) as LiveCall;
}

export const isLiveMessage = (data: unknown): data is LiveInterviewMessage =>
  typeof data === 'object' && data !== null && (data as { type?: unknown }).type === 'farmlit-interview';

/**
 * The language for the rest of the app, which so far is written only in
 * English, Hindi and Hinglish. The southern languages get English.
 */
export const appLanguage = (language: VoiceLanguage): LanguagePreference =>
  language === 'en' || language === 'hi' || language === 'hinglish'
    ? language
    : ['ta', 'te', 'kn', 'ml'].includes(language) ? 'en' : 'hinglish';

/** Turns one app message into the same shape the clip interview produces. */
export function readLiveMessage(message: LiveInterviewMessage, before: LiveProfile = {}): LiveUpdate {
  const { state } = message;
  const heard = <T,>(value: T | undefined) => (value === undefined ? undefined : { value, evidence: { turn: message.turn, quote: '' } });
  const profile: LiveProfile = {
    ...buildProfile({
      language: appLanguage(state.language), items: state.items, complete: message.complete,
      householdSize: heard(state.householdSize), experience: heard(state.experience), budget: heard(state.budget),
    }),
    wantsToGrow: state.wantsToGrow,
    doesNotWant: state.doesNotWant,
    ...(state.caretaker && { caretaker: state.caretaker }),
    ...(state.careMinutesPerDay && { careMinutesPerDay: state.careMinutesPerDay }),
  };
  const changedFields = (Object.keys(profile) as (keyof LiveProfile)[]).filter(
    (key) => JSON.stringify(profile[key]) !== JSON.stringify(before[key]),
  ) as InterviewUpdate['changedFields'];
  return {
    sessionId: 'live', turn: message.turn, userTranscript: message.userTranscript,
    assistantText: message.assistantText, profile, changedFields, interviewComplete: message.complete,
  };
}
