'use client';

import React, { useState } from 'react';
import { Loader2, RotateCcw, Send, Sparkles, Undo2 } from 'lucide-react';
import type { DesignConstraints, FarmletDesign } from '@/planner';
import { useFarmletStore } from '@/store/useFarmletStore';

const QUICK_TWEAKS = [
  { label: 'Keep under ₹3,500', prompt: 'Keep my total setup budget under 3500 rupees' },
  { label: '+ Add Green Chillies', prompt: 'I want more green chillies in my plan' },
  { label: 'Less daily work', prompt: 'Make it easy with less daily work' },
  { label: 'Leave right side free', prompt: 'Keep the right end empty for drying clothes' },
];

export function AskAiRedesignBar() {
  const {
    balcony,
    household,
    designConstraints,
    previousConstraints,
    applyRedesign,
    undoRedesign,
    clearRedesign,
  } = useFarmletStore();

  const [prompt, setPrompt] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasActiveConstraints = Object.keys(designConstraints).some(
    (k) => k !== 'explanation'
  );

  const submitRequest = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || isLoading) return;
    setIsLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/plan/redesign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: trimmed,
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
      setPrompt('');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Redesign failed. Keeping current plans.'
      );
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-3.5 shadow-2xs space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-900">
          <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
          Ask AI to Redesign
        </div>
        <div className="flex items-center gap-1.5">
          {previousConstraints && (
            <button
              type="button"
              onClick={undoRedesign}
              className="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-[#f5f6f8] px-2.5 py-1 text-[10px] font-semibold text-gray-700 hover:bg-gray-200"
            >
              <Undo2 className="h-3 w-3" />
              Undo
            </button>
          )}
          {hasActiveConstraints && (
            <button
              type="button"
              onClick={clearRedesign}
              className="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-white px-2.5 py-1 text-[10px] font-semibold text-gray-500 hover:text-gray-800"
            >
              <RotateCcw className="h-3 w-3" />
              Start over
            </button>
          )}
        </div>
      </div>

      {designConstraints.explanation && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs leading-relaxed text-emerald-900">
          {designConstraints.explanation}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {error}
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        {QUICK_TWEAKS.map((tweak) => (
          <button
            key={tweak.label}
            type="button"
            disabled={isLoading}
            onClick={() => void submitRequest(tweak.prompt)}
            className="rounded-full border border-gray-200 bg-[#f5f6f8] px-2.5 py-1 text-[11px] font-medium text-gray-700 transition hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800 disabled:opacity-50"
          >
            {tweak.label}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submitRequest(prompt);
        }}
        className="flex items-center gap-2"
      >
        <input
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          disabled={isLoading}
          placeholder="e.g. No tomatoes, add methi, keep left side free..."
          className="h-10 flex-1 rounded-xl border border-gray-200 bg-[#f5f6f8] px-3 text-xs text-gray-900 placeholder:text-gray-400 focus:border-emerald-500 focus:bg-white focus:outline-none"
        />
        <button
          type="submit"
          disabled={isLoading || !prompt.trim()}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white transition hover:bg-emerald-700 disabled:opacity-40"
          aria-label="Send redesign request"
        >
          {isLoading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Send className="h-4 w-4" />
          )}
        </button>
      </form>
    </div>
  );
}
