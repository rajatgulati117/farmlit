'use client';

import React, { useState } from 'react';
import {
  Loader2,
  Lock,
  MessageCircleQuestion,
  Send,
  Sparkles,
  Volume2,
} from 'lucide-react';
import type {
  DesignConstraints,
  FarmletDesign,
  PlanAnswer,
  PlannedFarmlet,
} from '@/planner';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { useFarmletStore } from '@/store/useFarmletStore';
import { playSpeech, stopSpeaking } from '@/lib/clientMedia';

interface QaEntry {
  question: string;
  answer: string;
  kind: PlanAnswer['kind'];
}

const SAMPLE_QUESTIONS = [
  'Why these crops?',
  'How much work per day?',
  'When is my first harvest?',
];

export function AskAboutPlanBox({ plan }: { plan: PlannedFarmlet }) {
  const {
    plans,
    balcony,
    household,
    authUser,
    setStudioPhase,
    setMainTab,
    designConstraints,
    applyRedesign,
  } = useFarmletStore();

  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState<QaEntry[]>([]);
  const [isAsking, setIsAsking] = useState(false);
  const [isRedesigning, setIsRedesigning] = useState(false);
  const [speakingIdx, setSpeakingIdx] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const others = (plans as PlannedFarmlet[]).filter((p) => p.id !== plan.id);

  const handleAsk = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || isAsking) return;

    const supabase = getSupabaseBrowserClient();
    const token = supabase
      ? (await supabase.auth.getSession()).data.session?.access_token
      : null;

    if (!token) {
      setError('Please sign in to ask questions about your plan.');
      return;
    }

    setIsAsking(true);
    setError(null);

    try {
      const res = await fetch('/api/plan/ask', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          question: trimmed,
          plan,
          household,
          others,
          before: history.slice(-3).map(({ question: q, answer: a }) => ({
            question: q,
            answer: a,
          })),
        }),
      });

      const data = (await res.json()) as Partial<PlanAnswer> & { error?: string };
      if (!res.ok || !data.answer) {
        throw new Error(data.error ?? 'Could not answer right now.');
      }

      setHistory((prev) => [
        ...prev,
        {
          question: trimmed,
          answer: data.answer!,
          kind: data.kind ?? 'answered',
        },
      ]);
      setQuestion('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not answer right now.');
    } finally {
      setIsAsking(false);
    }
  };

  const handleTriggerRedesign = async (promptText: string) => {
    if (isRedesigning) return;
    setIsRedesigning(true);
    setError(null);
    try {
      const res = await fetch('/api/plan/redesign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: promptText,
          balcony,
          household,
          current: designConstraints,
        }),
      });
      const data = (await res.json()) as {
        constraints?: DesignConstraints;
        design?: FarmletDesign;
        error?: string;
      };
      if (!res.ok || !data.constraints || !data.design) {
        throw new Error(data.error ?? 'Could not redesign right now.');
      }
      applyRedesign(data.constraints, data.design);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Redesign failed.');
    } finally {
      setIsRedesigning(false);
    }
  };

  const toggleSpeak = (idx: number, text: string) => {
    if (speakingIdx === idx) {
      stopSpeaking();
      setSpeakingIdx(null);
      return;
    }
    setSpeakingIdx(idx);
    void playSpeech(text, household.preferredLanguage, undefined, () =>
      setSpeakingIdx(null)
    );
  };

  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-xs font-bold text-gray-900">
          <MessageCircleQuestion className="h-4 w-4 text-emerald-600" />
          Ask About This Plan
        </div>
        <span className="text-[10px] font-semibold text-gray-400">
          GLM 5.3 · Verified Numbers
        </span>
      </div>

      {!authUser ? (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-[#f5f6f8] px-3 py-2.5 text-xs text-gray-600">
          <span className="inline-flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-gray-400" />
            Sign in to ask questions about this plan.
          </span>
          <button
            type="button"
            onClick={() => {
              setMainTab('studio');
              setStudioPhase('signin');
            }}
            className="shrink-0 rounded-full bg-emerald-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-emerald-700"
          >
            Sign in
          </button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5">
            {SAMPLE_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={isAsking}
                onClick={() => void handleAsk(q)}
                className="rounded-full border border-gray-200 bg-[#f5f6f8] px-2.5 py-1 text-[11px] font-medium text-gray-700 transition hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800 disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </div>

          {history.length > 0 && (
            <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1">
              {history.map((entry, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-gray-100 bg-[#f5f6f8] p-3 text-xs space-y-1.5"
                >
                  <div className="font-semibold text-gray-900">
                    Q: {entry.question}
                  </div>
                  <div className="leading-relaxed text-gray-700">
                    {entry.answer}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => toggleSpeak(idx, entry.answer)}
                      className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-white px-2.5 py-1 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-50"
                    >
                      <Volume2 className="h-3 w-3" />
                      {speakingIdx === idx ? 'Stop' : 'Listen'}
                    </button>

                    {entry.kind === 'change_request' && (
                      <button
                        type="button"
                        disabled={isRedesigning}
                        onClick={() => void handleTriggerRedesign(entry.question)}
                        className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-3 py-1 text-[10px] font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {isRedesigning ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Sparkles className="h-3 w-3" />
                        )}
                        Ask AI to Redesign
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleAsk(question);
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              disabled={isAsking}
              placeholder="Ask anything about this plan..."
              className="h-10 flex-1 rounded-xl border border-gray-200 bg-[#f5f6f8] px-3 text-xs text-gray-900 placeholder:text-gray-400 focus:border-emerald-500 focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={isAsking || !question.trim()}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white transition hover:bg-emerald-700 disabled:opacity-40"
              aria-label="Ask about this plan"
            >
              {isAsking ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
            </button>
          </form>
        </>
      )}
    </div>
  );
}
