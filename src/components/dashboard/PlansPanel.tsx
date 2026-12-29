'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Droplets,
  IndianRupee,
  Leaf,
  Loader2,
  Lock,
  Sparkles,
  Volume2,
} from 'lucide-react';
import { compareSavings, type PlannedFarmlet } from '@/planner';
import { useFarmletStore } from '@/store/useFarmletStore';
import { playSpeech, stopSpeaking } from '@/lib/clientMedia';
import {
  formatAnnualSavingsRange,
  formatMonthlySavingsRange,
  formatPaybackRange,
} from '@/lib/formatSavings';
import { AskAiRedesignBar } from '@/components/studio/AskAiRedesignBar';
import { AskAboutPlanBox } from '@/components/studio/AskAboutPlanBox';

export function PlansPanel() {
  const {
    plans,
    selectedPlanId,
    setSelectedPlanId,
    household,
    crops,
    designMessage,
    lockCurrentPlan,
  } = useFarmletStore();
  const [adviceText, setAdviceText] = useState<string | null>(null);
  const [isLoadingAdvice, setIsLoadingAdvice] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);

  const plannedList = plans as PlannedFarmlet[];
  const selectedPlan =
    plannedList.find((p) => p.id === selectedPlanId) ?? plannedList[0];

  const comparison = useMemo(() => {
    try {
      return plannedList.length > 0 ? compareSavings(plannedList) : null;
    } catch {
      return null;
    }
  }, [plannedList]);

  const fullyPlantedWeek = useMemo(() => {
    const batches = selectedPlan?.sowingPlan;
    if (!Array.isArray(batches) || batches.length === 0) return null;
    const maxMoveInDay = Math.max(...batches.map((b) => b.moveInDay ?? 0));
    return maxMoveInDay > 0 ? Math.max(1, Math.ceil(maxMoveInDay / 7)) : null;
  }, [selectedPlan]);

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
            Compare plans, ask questions, or tweak with Ask AI before locking in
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

      {/* Two Side-by-Side Comparison Cards: Fullest vs. Best Saver */}
      {comparison && (
        <div className="space-y-2">
          <div
            className={`grid gap-2.5 ${
              comparison.saver ? 'grid-cols-2' : 'grid-cols-1'
            }`}
          >
            {[
              { tag: 'Fullest Balcony', item: comparison.fullest },
              ...(comparison.saver
                ? [{ tag: 'Best ₹ Saver', item: comparison.saver }]
                : []),
            ].map(({ tag, item }) => {
              const active = item.id === selectedPlanId;
              const monthly = formatMonthlySavingsRange(item);
              const plants =
                item.space?.plants ??
                item.structures.reduce((s, st) => s + st.podCount, 0);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedPlanId(item.id)}
                  className={`flex flex-col justify-between rounded-2xl border p-3 text-left transition tabular-nums ${
                    active
                      ? 'border-emerald-600 bg-emerald-50/40 ring-1 ring-emerald-600/20'
                      : 'border-gray-200 bg-white hover:border-gray-300'
                  }`}
                >
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                      {tag}
                    </div>
                    <div className="mt-0.5 text-xs font-bold text-gray-900">
                      {plants} plants · ₹
                      {item.economics.setupCostInr.toLocaleString('en-IN')}
                    </div>
                  </div>
                  <div
                    className={`mt-2 text-[11px] font-semibold leading-snug ${
                      monthly.tone === 'negative'
                        ? 'text-rose-600'
                        : monthly.tone === 'mixed'
                          ? 'text-amber-800'
                          : 'text-emerald-700'
                    }`}
                  >
                    {monthly.text}
                  </div>
                </button>
              );
            })}
          </div>
          {comparison.note && (
            <p className="px-1 text-[11px] leading-relaxed text-gray-500">
              {comparison.note}
            </p>
          )}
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
            {plannedList.map((plan, idx) => {
              const isSelected = plan.id === selectedPlanId;
              const totalPods =
                plan.space?.plants ??
                plan.structures.reduce((sum, s) => sum + s.podCount, 0);
              const monthly = formatMonthlySavingsRange(plan);
              const annual = formatAnnualSavingsRange(plan);
              const paybackText = formatPaybackRange(plan);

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
                        Est. Net/mo
                      </div>
                      <div
                        className={`mt-0.5 text-xs font-bold leading-snug ${
                          monthly.tone === 'negative'
                            ? 'text-rose-600'
                            : monthly.tone === 'mixed'
                              ? 'text-amber-800'
                              : 'text-emerald-600'
                        }`}
                      >
                        {monthly.text}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-medium text-gray-500">
                        Payback
                      </div>
                      <div className="mt-0.5 text-xs font-semibold leading-snug text-sky-700">
                        {paybackText}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-gray-600 tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <Droplets className="h-3.5 w-3.5 text-sky-600" />
                      {totalPods} plants
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Cpu className="h-3.5 w-3.5 text-emerald-600" />
                      {plan.coveragePercent}% coverage
                    </span>
                    <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-700">
                      <IndianRupee className="h-3 w-3" />
                      {annual.text}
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
            <>
              {fullyPlantedWeek && (
                <div className="rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-[11px] text-gray-500">
                  3D view is shown fully planted (reached from{' '}
                  <strong className="text-gray-800">
                    Week {fullyPlantedWeek}
                  </strong>{' '}
                  via staggered weekly sowing).
                </div>
              )}

              {/* Why These Crops (safely handles missing cropReasons or source) */}
              {Array.isArray(selectedPlan.cropReasons) &&
                selectedPlan.cropReasons.length > 0 && (
                  <div className="rounded-2xl border border-gray-200 bg-white p-4 space-y-3">
                    <div className="inline-flex items-center gap-1.5 text-xs font-bold text-gray-900">
                      <Leaf className="h-3.5 w-3.5 text-emerald-600" />
                      Why These Crops
                    </div>
                    <div className="divide-y divide-gray-100">
                      {selectedPlan.cropReasons.map((cr, idx) => {
                        const cropName =
                          crops[cr.cropId]?.name ?? cr.cropId;
                        return (
                          <div
                            key={`${cr.cropId}-${idx}`}
                            className="py-2.5 text-xs first:pt-0 last:pb-0"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-gray-900">
                                {cropName}
                              </span>
                              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 tabular-nums">
                                {cr.plants}{' '}
                                {cr.plants === 1 ? 'plant' : 'plants'}
                              </span>
                            </div>
                            <p className="mt-1 leading-relaxed text-gray-600">
                              {cr.reason}
                            </p>
                            {cr.source && (
                              <div className="mt-1 text-[10px] text-gray-400">
                                Feed range checked against: {cr.source}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

              {/* Ask About This Plan (GLM 5.3 + verified numbers + sign-in + rate limit) */}
              <AskAboutPlanBox plan={selectedPlan} />

              <button
                type="button"
                onClick={lockCurrentPlan}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 active:scale-[0.99]"
              >
                <Lock className="h-4 w-4" />
                Lock In &ldquo;{selectedPlan.title}&rdquo; &amp; Start Setup
              </button>
            </>
          )}
        </>
      )}
    </div>
  );
}
