/**
 * The kitchen-table interview. Stateless on the server: each call takes the
 * previous state and returns the next, so it works from any route handler.
 */
import type { HouseholdConsumeProfile, LanguagePreference } from '@/types/contracts';
import { hasSarvamKey, speak, transcribe } from '@/lib/sarvam';
import { extractOffline, extractWithSarvam, type Extractor, type TurnFacts } from './extract';
import { PURCHASES_PER_WEEK, STT_KEYTERMS } from './lexicon';
import { buildProfile } from './profile';
import { LINES, nextSlot, questionFor } from './policy';
import type { ConsumptionItem, InterviewState, InterviewUpdate } from './types';

export interface TurnResult { state: InterviewState; update: InterviewUpdate }

export interface TurnOptions {
  /** False when the user started talking before the last question had played */
  questionHeard?: boolean;
  /** Called as soon as the profile changes, before any speech is generated */
  onUpdate?: (update: InterviewUpdate) => void;
  extractor?: Extractor;
}

const changed = (before: Partial<HouseholdConsumeProfile>, after: Partial<HouseholdConsumeProfile>) =>
  (Object.keys(after) as (keyof HouseholdConsumeProfile)[]).filter(
    (key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]),
  );

// --- turns ------------------------------------------------------------------

function applyFacts(state: InterviewState, facts: TurnFacts): void {
  const evidence = (quote: string) => ({ turn: state.turn, quote });
  if (facts.householdSize) state.householdSize = { value: facts.householdSize.value, evidence: evidence(facts.householdSize.quote) };
  if (facts.experience) state.experience = { value: facts.experience.value, evidence: evidence(facts.experience.quote) };
  if (facts.budget) state.budget = { value: facts.budget.value, evidence: evidence(facts.budget.quote) };

  for (const fact of facts.items) {
    let item = state.items.find(({ key }) => key === fact.produce.key);
    if (!item) {
      item = { ...fact.produce, source: 'voice' };
      state.items.push(item);
    }
    item.evidence = evidence(fact.quote);
    if (fact.frequency) item.frequency = fact.frequency;
    if (fact.gramsPerPurchase) {
      // What they just said replaces an earlier answer or a bill's estimate.
      item.gramsPerPurchase = fact.gramsPerPurchase;
      item.spokenQuantity = fact.spokenQuantity;
      item.source = 'voice';
      delete item.weeklyGrams;
      delete item.weeklySpendInr;
    }
    if (fact.spendInr) item.weeklySpendInr = Math.round(fact.spendInr * PURCHASES_PER_WEEK[item.frequency ?? 'weekly']);
  }
  state.items = state.items.filter(({ key }) => !facts.removedKeys.includes(key));
  state.unsure = [...new Set([...state.unsure, ...facts.unsure])];
}

/** Picks the next line and records it. Returns what the assistant should say. */
function reply(state: InterviewState, opening: string): string {
  state.pending = nextSlot(state);
  state.complete = state.pending === null;
  const line = state.pending ? questionFor(state, state.pending) : LINES.closing[state.language];
  const text = [opening, line].filter(Boolean).join(' ');
  state.transcript.push({ speaker: 'assistant', text });
  return text;
}

/** Pass `seedItems` from a scanned bill to skip what it already answers. */
export function startInterview(
  language: LanguagePreference = 'hinglish',
  seedItems: ConsumptionItem[] = [],
): TurnResult {
  const state: InterviewState = {
    sessionId: crypto.randomUUID(), language, turn: 0, unsure: [], asks: {}, pending: null, transcript: [], complete: false,
    items: seedItems.map((item) => ({
      key: item.cropId ?? item.cropName.toLowerCase(), cropId: item.cropId, name: item.cropName,
      frequency: item.frequency, weeklyGrams: item.weeklyGrams, weeklySpendInr: item.weeklySpendInr, source: item.source ?? 'bill',
    })),
  };
  const assistantText = reply(state, LINES.greeting[language]);
  const profile = buildProfile(state);
  return {
    state,
    update: {
      sessionId: state.sessionId, turn: 0, userTranscript: '', assistantText, profile,
      changedFields: changed({}, profile), interviewComplete: false,
    },
  };
}

/** One user turn as text. */
export async function handleTurn(previous: InterviewState, transcript: string, options: TurnOptions = {}): Promise<TurnResult> {
  const before = buildProfile(previous);
  const state = structuredClone(previous);
  const said = transcript.trim().slice(0, 2000);
  let opening = LINES.notHeard[state.language];

  if (!state.complete) {
    state.turn += 1;
    if (said) {
      let facts: TurnFacts;
      const extractor = options.extractor ?? (hasSarvamKey() ? extractWithSarvam : extractOffline);
      try {
        facts = await extractor(state, said);
      } catch (error) {
        console.warn('[voice] Sarvam extraction failed, using keyword matching:', error);
        facts = await extractOffline(state, said);
      }
      state.transcript.push({ speaker: 'user', text: said });
      applyFacts(state, facts);
      opening = facts.acknowledgement;
      // Silence, a request to repeat, or talking over the question is not an attempt.
      if (state.pending && options.questionHeard !== false && !facts.wantsRepeat) {
        state.asks[state.pending] = (state.asks[state.pending] ?? 0) + 1;
      }
    }
  }

  const assistantText = state.complete ? LINES.closing[state.language] : reply(state, opening);
  const profile = buildProfile(state);
  const update: InterviewUpdate = {
    sessionId: state.sessionId, turn: state.turn, userTranscript: said, assistantText, profile,
    changedFields: changed(before, profile), interviewComplete: state.complete,
  };
  options.onUpdate?.(update);
  return { state, update };
}

/** Speech for a line, or null if Bulbul fails; the text is still usable. */
export async function speakLine(text: string, language: LanguagePreference): Promise<string | null> {
  try {
    return await speak(text, language);
  } catch (error) {
    console.warn('[voice] no speech for this turn:', error);
    return null;
  }
}

/** One user turn as audio (30 seconds at most): Saaras, then the turn, then Bulbul. */
export async function handleAudioTurn(
  state: InterviewState, audio: Blob, options: TurnOptions = {},
): Promise<TurnResult & { audioBase64: string | null }> {
  const { transcript } = await transcribe(audio, { keyterms: STT_KEYTERMS });
  const result = await handleTurn(state, transcript, options);
  return { ...result, audioBase64: await speakLine(result.update.assistantText, state.language) };
}
