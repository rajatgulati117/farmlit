'use client';

import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Sparkles,
  Sprout,
} from 'lucide-react';
import type { PlannedFarmlet } from '@/planner';
import { useFarmletStore } from '@/store/useFarmletStore';
import {
  formatAnnualSavingsRange,
  formatMonthlySavingsRange,
  formatPaybackRange,
} from '@/lib/formatSavings';

export function LockedStudioHome() {
  const {
    plans,
    lockedPlanId,
    selectedPlanId,
    unlockForRedesign,
    setMainTab,
    completedTaskIds,
    toggleTaskCompleted,
    careSchedules,
    household,
    crops,
  } = useFarmletStore();

  const [showCrops, setShowCrops] = useState(false);

  const plan = (plans.find(
    (p) => p.id === (lockedPlanId ?? selectedPlanId)
  ) ?? plans[0]) as PlannedFarmlet | undefined;

  const schedule = plan ? careSchedules[plan.id] : undefined;

  const nextTask = useMemo(() => {
    if (!schedule) return null;
    return schedule.tasks.find((t) => !completedTaskIds.includes(t.id)) ?? null;
  }, [schedule, completedTaskIds]);

  const harvestInfo = useMemo(() => {
    const batches = plan?.sowingPlan;
    const harvestDay =
      Array.isArray(batches) && batches.length > 0
        ? Math.min(...batches.map((b) => b.firstHarvestDay))
        : 21;
    const cropLabel =
      Array.isArray(batches) && batches.length > 0
        ? [...new Set(batches.map((b) => b.cropId))]
            .slice(0, 2)
            .map((id) => crops[id]?.name.split(' (')[0] ?? id)
            .join(' & ')
        : 'Palak & Dhaniya';

    const totalTasks = schedule?.tasks.length ?? 1;
    const doneTasks = schedule
      ? schedule.tasks.filter((t) => completedTaskIds.includes(t.id)).length
      : 0;
    const progressPct = Math.min(
      100,
      Math.max(8, Math.round((doneTasks / Math.max(1, totalTasks)) * 100))
    );
    const estDaysLeft = Math.max(
      0,
      Math.round(harvestDay * (1 - doneTasks / Math.max(1, totalTasks)))
    );

    return { harvestDay, cropLabel, progressPct, estDaysLeft };
  }, [plan, crops, schedule, completedTaskIds]);

  if (!plan) return null;

  const monthlyRange = formatMonthlySavingsRange(plan);
  const annualRange = formatAnnualSavingsRange(plan);
  const paybackText = formatPaybackRange(plan);

  const currentWeeklySpend = household.items.reduce(
    (sum, item) => sum + (item.weeklySpendInr ?? 0),
    0
  );
  const currentMonthlySpend = Math.round(currentWeeklySpend * 4.33);
  const totalTasks = schedule?.tasks.length ?? 0;
  const doneCount = schedule
    ? schedule.tasks.filter((t) => completedTaskIds.includes(t.id)).length
    : 0;

  return (
    <div className="space-y-3.5">
      {/* Active Plan Title + Redesign */}
      <div className="flex items-start justify-between gap-2">
        <div>
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700">
            <CheckCircle2 className="h-3 w-3" />
            Active Farmlit
          </span>
          <h2 className="mt-1 text-base font-extrabold tracking-tight text-gray-900">
            {plan.title}
          </h2>
        </div>

        <button
          type="button"
          onClick={unlockForRedesign}
          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 transition hover:bg-gray-50"
        >
          <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
          Redesign
        </button>
      </div>

      {/* 1. Today's Next Care Task */}
      <div className="rounded-2xl border border-gray-200 bg-white p-3.5 shadow-2xs">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
            Today&apos;s Next Care Task
          </span>
          <button
            type="button"
            onClick={() => setMainTab('coach')}
            className="text-[11px] font-semibold text-gray-500 hover:text-emerald-700 tabular-nums"
          >
            All tasks ({doneCount}/{totalTasks}) →
          </button>
        </div>

        {nextTask ? (
          <div className="mt-2 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-bold leading-snug text-gray-900">
                {nextTask.title}
              </div>
              <div className="mt-1 flex items-center gap-2 text-[11px] text-gray-500">
                <span className="rounded-md bg-[#f5f6f8] px-1.5 py-0.5 font-semibold text-gray-700">
                  Week {nextTask.week} · Day {nextTask.day}
                </span>
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Clock className="h-3 w-3 text-gray-400" />
                  {nextTask.estimatedMinutes} min
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => toggleTaskCompleted(nextTask.id)}
              className="shrink-0 rounded-xl bg-emerald-600 px-3 py-2 text-[11px] font-bold text-white transition hover:bg-emerald-700 active:scale-[0.98]"
            >
              Done
            </button>
          </div>
        ) : (
          <div className="mt-2 text-xs font-semibold text-emerald-700">
            All caught up! Great job tending your Farmlit.
          </div>
        )}
      </div>

      {/* 2. Countdown to First Harvest */}
      <div className="rounded-2xl border border-emerald-200/90 bg-emerald-50/60 p-3.5 tabular-nums">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white text-emerald-600 ring-1 ring-emerald-200">
              <Sprout className="h-4 w-4" />
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                First Harvest Countdown
              </div>
              <div className="text-sm font-extrabold text-emerald-950">
                ~{harvestInfo.estDaysLeft} days to go
              </div>
            </div>
          </div>
          <div className="text-right">
            <div className="text-[11px] font-bold text-emerald-800">
              Target Day {harvestInfo.harvestDay}
            </div>
            <div className="text-[10px] text-emerald-700/80">
              {harvestInfo.cropLabel}
            </div>
          </div>
        </div>
        <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-white/90">
          <div
            className="h-full rounded-full bg-emerald-600 transition-all duration-300"
            style={{ width: `${harvestInfo.progressPct}%` }}
          />
        </div>
      </div>

      {/* 3. Quick Learn Today */}
      <button
        type="button"
        onClick={() => setMainTab('coach')}
        className="flex w-full items-start gap-3 rounded-2xl border border-gray-200 bg-white p-3.5 text-left transition hover:border-emerald-300 hover:bg-emerald-50/20"
      >
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600 ring-1 ring-amber-200/80">
          <BookOpen className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700">
              Quick Learn · 3 min
            </span>
            <ArrowRight className="h-3.5 w-3.5 text-gray-400" />
          </div>
          <div className="mt-0.5 text-xs font-bold text-gray-900">
            pH &amp; Nutrients Made Ridiculously Simple
          </div>
          <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-gray-500">
            Keep water pH between 5.8 and 6.4 every Sunday so your plants drink
            cleanly with zero yellowing.
          </p>
        </div>
      </button>

      {/* 4. Single, Deduplicated Savings Snapshot Card (with Honest Savings Range!) */}
      <div className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4 tabular-nums">
        <div className="flex items-center justify-between">
          <div className="text-xs font-bold text-gray-900">
            Your Savings Snapshot
          </div>
          <span className="text-[11px] text-gray-500">
            Sabzi spend ₹{currentMonthlySpend.toLocaleString('en-IN')}/mo
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#f5f6f8] p-2.5">
          <div>
            <div className="text-[10px] font-medium text-gray-500">
              Monthly Net
            </div>
            <div
              className={`mt-0.5 text-xs font-extrabold leading-snug ${
                monthlyRange.tone === 'negative'
                  ? 'text-rose-600'
                  : monthlyRange.tone === 'mixed'
                    ? 'text-amber-800'
                    : 'text-emerald-700'
              }`}
            >
              {monthlyRange.text}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-medium text-gray-500">
              Annual Net
            </div>
            <div className="mt-0.5 text-xs font-extrabold leading-snug text-gray-900">
              {annualRange.text}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-medium text-gray-500">Payback</div>
            <div className="mt-0.5 text-xs font-extrabold leading-snug text-sky-700">
              {paybackText}
            </div>
          </div>
        </div>

        <div className="text-[10px] text-gray-400">
          Setup ₹{plan.economics.setupCostInr.toLocaleString('en-IN')} ·
          Nutrients &amp; seeds ₹
          {plan.economics.monthlyElectricityAndNutrientInr}/mo (electricity
          free)
        </div>

        <div>
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-gray-700">
              Growable Kitchen Coverage
            </span>
            <span className="font-bold text-emerald-700">
              {plan.coveragePercent}%
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#f5f6f8]">
            <div
              className="h-full rounded-full bg-emerald-600"
              style={{
                width: `${Math.min(100, Math.max(0, plan.coveragePercent))}%`,
              }}
            />
          </div>
        </div>

        {/* Collapsible Weekly Crops List */}
        <div className="border-t border-gray-100 pt-2.5">
          <button
            type="button"
            onClick={() => setShowCrops((prev) => !prev)}
            className="flex w-full items-center justify-between text-xs font-semibold text-gray-700 hover:text-gray-900"
          >
            <span>Target Weekly Crops ({household.items.length} items)</span>
            {showCrops ? (
              <ChevronUp className="h-4 w-4 text-gray-400" />
            ) : (
              <ChevronDown className="h-4 w-4 text-gray-400" />
            )}
          </button>

          {showCrops && (
            <div className="mt-2.5 divide-y divide-gray-100">
              {household.items.map((item, idx) => (
                <div
                  key={`${item.cropId ?? item.cropName}-${idx}`}
                  className="flex items-center justify-between py-2 text-xs first:pt-0 last:pb-0"
                >
                  <div className="flex flex-wrap items-center gap-1.5 pr-2">
                    <span className="font-medium text-gray-800">
                      {item.cropName}
                    </span>
                    {item.cropId === null && (
                      <span className="rounded-full bg-[#f5f6f8] px-2 py-0.5 text-[10px] text-gray-500">
                        Not hydro-growable
                      </span>
                    )}
                  </div>
                  <span className="shrink-0 text-gray-500">
                    {item.weeklyGrams}g/wk ·{' '}
                    <span className="font-semibold text-emerald-700">
                      ₹{item.weeklySpendInr ?? 0}/wk
                    </span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
