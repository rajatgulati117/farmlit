'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Droplets,
  IndianRupee,
  Loader2,
  Lock,
  Sparkles,
  Volume2,
} from 'lucide-react';
import { NEVER_PAYS_BACK_WEEKS } from '@/planner';
import { useFarmletStore } from '@/store/useFarmletStore';
import { playSpeech, stopSpeaking } from '@/lib/clientMedia';
import { AskAiRedesignBar } from '@/components/studio/AskAiRedesignBar';

export function PlansPanel() {
  const {
    plans,
    selectedPlanId,
    setSelectedPlanId,
    household,
    designMessage,
    lockCurrentPlan,
  } = useFarmletStore();
  const [adviceText, setAdviceText] = useState<string | null>(null);
  const [isLoadingAdvice, setIsLoadingAdvice] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);

  const selectedPlan =
    plans.find((p) => p.id === selectedPlanId) ?? plans[0];

  const handleHearAdvice = async () => {
    if (isSpeaking) {
      stopSpeaking();
      setIsSpeaking(false);
      return;
    }
    setIsLoadingAdvice(true);
    try {
      const res = await fetch('/api/plan/advice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plans, household }),
      });
      const data = (await res.json()) as { explanation?: string };
      const text = data.explanation;
      if (text) {
        setAdviceText(text);
        setIsSpeaking(true);
        void playSpeech(text, household.preferredLanguage, undefined, () =>
          setIsSpeaking(false)
        );
      }
    } finally {
      setIsLoadingAdvice(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold tracking-tight text-gray-900">
            {plans.length} Tailored Farmlet {plans.length === 1 ? 'Plan' : 'Plans'}
          </h2>
          <p className="mt-0.5 text-xs text-gray-500">
            Compare plans, tweak with Ask AI, then lock in to unlock Carrot Coach
          </p>
        </div>

        {plans.length > 0 && (
          <button
            type="button"
            onClick={handleHearAdvice}
            disabled={isLoadingAdvice}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50"
          >
            {isLoadingAdvice ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Volume2 className="h-3.5 w-3.5" />
            )}
            {isSpeaking ? 'Stop' : 'AI Pitch'}
          </button>
        )}
      </div>

      {/* Ask AI to Redesign Co-Pilot */}
      <AskAiRedesignBar />

      {designMessage && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs leading-relaxed text-amber-900">
          {designMessage}
        </div>
      )}

      {adviceText && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs leading-relaxed text-emerald-900">
          {adviceText}
        </div>
      )}

      {plans.length === 0 ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-800">
          No hydroponic plans fit your current constraints. Try adjusting your
          request in Ask AI above or updating your balcony dimensions.
        </div>
      ) : (
        <>
          <div className="space-y-3">
            {plans.map((plan, idx) => {
              const isSelected = plan.id === selectedPlanId;
              const totalPods = plan.structures.reduce(
                (sum, s) => sum + s.podCount,
                0
              );
              const neverPaysBack =
                plan.economics.paybackWeeks >= NEVER_PAYS_BACK_WEEKS;

              return (
                <button
                  key={plan.id}
                  type="button"
                  onClick={() => setSelectedPlanId(plan.id)}
                  className={`w-full rounded-2xl border p-4 text-left transition ${
                    isSelected
                      ? 'border-emerald-600 bg-white ring-1 ring-emerald-600/20 shadow-sm'
                      : 'border-gray-200 bg-white hover:border-gray-300 hover:shadow-xs'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold tracking-tight text-gray-900">
                          {plan.title}
                        </span>
                        {idx === 0 && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[10px] font-semibold text-amber-700 ring-1 ring-amber-200/80">
                            <Sparkles className="h-2.5 w-2.5" />
                            Recommended
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-gray-500">{plan.tagline}</p>
                    </div>

                    {isSelected && (
                      <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
                    )}
                  </div>

                  <div className="mt-3.5 grid grid-cols-3 gap-2 rounded-xl bg-[#f5f6f8] p-3 text-xs tabular-nums">
                    <div>
                      <div className="text-[10px] font-medium text-gray-500">
                        Setup Cost
                      </div>
                      <div className="mt-0.5 text-sm font-semibold text-gray-900">
                        ₹{plan.economics.setupCostInr.toLocaleString('en-IN')}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-medium text-gray-500">
                        Net Savings/mo
                      </div>
                      <div
                        className={`mt-0.5 text-sm font-semibold ${
                          plan.economics.monthlyNetSavingsInr >= 0
                            ? 'text-emerald-600'
                            : 'text-rose-600'
                        }`}
                      >
                        {plan.economics.monthlyNetSavingsInr >= 0 ? '+' : ''}₹
                        {plan.economics.monthlyNetSavingsInr.toLocaleString(
                          'en-IN'
                        )}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-medium text-gray-500">
                        Payback
                      </div>
                      <div className="mt-0.5 text-sm font-semibold text-sky-700">
                        {neverPaysBack
                          ? 'N/A'
                          : `${plan.economics.paybackWeeks} wks`}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-gray-600 tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <Droplets className="h-3.5 w-3.5 text-sky-600" />
                      {totalPods} pods
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Cpu className="h-3.5 w-3.5 text-emerald-600" />
                      {plan.coveragePercent}% coverage
                    </span>
                    <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-700">
                      <IndianRupee className="h-3 w-3" />
                      {plan.economics.annualNetSavingsInr.toLocaleString(
                        'en-IN'
                      )}
                      /yr
                    </span>
                  </div>

                  {plan.warnings && plan.warnings.length > 0 && (
                    <div className="mt-3 space-y-1 rounded-xl border border-amber-200 bg-amber-50/80 p-2.5 text-[11px] text-amber-800">
                      {plan.warnings.map((w, wIdx) => (
                        <div key={wIdx} className="flex items-start gap-1.5">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                          <span>{w}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          {selectedPlan && (
            <button
              type="button"
              onClick={lockCurrentPlan}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 active:scale-[0.99]"
            >
              <Lock className="h-4 w-4" />
              Lock In &ldquo;{selectedPlan.title}&rdquo; &amp; Start Setup
            </button>
          )}
        </>
      )}
    </div>
  );
}
