'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Droplets,
  IndianRupee,
  Loader2,
  Sparkles,
  Volume2,
} from 'lucide-react';
import { NEVER_PAYS_BACK_WEEKS } from '@/planner';
import { useFarmletStore } from '@/store/useFarmletStore';
import { playSpeech, stopSpeaking } from '@/lib/clientMedia';

export function PlansPanel() {
  const { plans, selectedPlanId, setSelectedPlanId, household } =
    useFarmletStore();
  const [adviceText, setAdviceText] = useState<string | null>(null);
  const [isLoadingAdvice, setIsLoadingAdvice] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);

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

  if (plans.length === 0) {
    return (
      <div className="rounded-xl border border-amber-500/30 bg-amber-950/30 p-4 text-xs text-amber-200">
        No hydroponic plans fit your current balcony dimensions or crop list. Try
        updating your balcony scan or adding leafy greens/herbs in the Voice
        Interview.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-emerald-50">
            {plans.length} Tailored Farmlet {plans.length === 1 ? 'Plan' : 'Plans'}
          </h2>
          <p className="text-xs text-slate-400">
            Select a plan to preview its 3D layout, plumbing X-Ray & ₹ ROI
          </p>
        </div>

        <button
          type="button"
          onClick={handleHearAdvice}
          disabled={isLoadingAdvice}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
        >
          {isLoadingAdvice ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Volume2 className="h-3.5 w-3.5" />
          )}
          {isSpeaking ? 'Stop' : 'AI Pitch'}
        </button>
      </div>

      {adviceText && (
        <div className="rounded-xl border border-emerald-500/25 bg-emerald-950/30 p-3 text-xs leading-relaxed text-emerald-100">
          {adviceText}
        </div>
      )}

      <div className="space-y-2.5">
        {plans.map((plan) => {
          const isSelected = plan.id === selectedPlanId;
          const totalPods = plan.structures.reduce((sum, s) => sum + s.podCount, 0);
          const neverPaysBack =
            plan.economics.paybackWeeks >= NEVER_PAYS_BACK_WEEKS;

          return (
            <button
              key={plan.id}
              type="button"
              onClick={() => setSelectedPlanId(plan.id)}
              className={`w-full rounded-xl border p-3.5 text-left transition ${
                isSelected
                  ? 'border-emerald-400/70 bg-emerald-950/50 shadow-lg shadow-emerald-950/40'
                  : 'border-slate-800 bg-slate-900/60 hover:border-emerald-500/30 hover:bg-slate-900'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-emerald-50">
                      {plan.title}
                    </span>
                    {plan.id === 'vertical_tower' && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                        <Sparkles className="h-2.5 w-2.5" />
                        Best ROI/SqFt
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-400">{plan.tagline}</p>
                </div>

                {isSelected && (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                )}
              </div>

              <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg bg-slate-950/60 p-2 text-xs">
                <div>
                  <div className="text-[10px] text-slate-400">Setup Cost</div>
                  <div className="font-semibold text-slate-100">
                    ₹{plan.economics.setupCostInr.toLocaleString('en-IN')}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Net Savings/mo</div>
                  <div
                    className={`font-semibold ${
                      plan.economics.monthlyNetSavingsInr >= 0
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                    }`}
                  >
                    {plan.economics.monthlyNetSavingsInr >= 0 ? '+' : ''}₹
                    {plan.economics.monthlyNetSavingsInr.toLocaleString('en-IN')}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Payback</div>
                  <div className="font-semibold text-sky-300">
                    {neverPaysBack
                      ? 'Does not pay back'
                      : `${plan.economics.paybackWeeks} wks`}
                  </div>
                </div>
              </div>

              <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <Droplets className="h-3 w-3 text-sky-400" />
                  {totalPods} pods
                </span>
                <span className="inline-flex items-center gap-1">
                  <Cpu className="h-3 w-3 text-emerald-400" />
                  {plan.coveragePercent}% kitchen coverage
                </span>
                <span className="inline-flex items-center gap-1 text-emerald-300">
                  <IndianRupee className="h-3 w-3" />
                  {plan.economics.annualNetSavingsInr.toLocaleString('en-IN')}/yr
                </span>
              </div>

              {plan.warnings && plan.warnings.length > 0 && (
                <div className="mt-2.5 space-y-1 rounded-lg border border-amber-500/20 bg-amber-950/30 p-2 text-[11px] text-amber-200">
                  {plan.warnings.map((w, idx) => (
                    <div key={idx} className="flex items-start gap-1.5">
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
