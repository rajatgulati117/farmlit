'use client';

import React from 'react';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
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
    checkedBomKeys,
    completedTaskIds,
    careSchedules,
  } = useFarmletStore();

  const plan =
    plans.find((p) => p.id === (lockedPlanId ?? selectedPlanId)) ?? plans[0];

  if (!plan) return null;

  const { economics } = plan;
  const monthlyRange = formatMonthlySavingsRange(plan);
  const annualRange = formatAnnualSavingsRange(plan);
  const paybackText = formatPaybackRange(plan);

  const schedule = careSchedules[plan.id];
  const totalTasks = schedule?.tasks.length ?? 0;
  const doneTasks = schedule
    ? schedule.tasks.filter((t) => completedTaskIds.includes(t.id)).length
    : 0;
  const boughtBom = plan.bom.filter((_, idx) =>
    checkedBomKeys.includes(`${plan.id}-${idx}`)
  ).length;

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700">
            <CheckCircle2 className="h-3 w-3" />
            Active Farmlit Plan
          </span>
          <h2 className="mt-1.5 text-lg font-extrabold tracking-tight text-gray-900">
            {plan.title}
          </h2>
          <p className="text-xs text-gray-500">{plan.tagline}</p>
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

      {/* KPI Savings Grid */}
      <div className="grid grid-cols-2 gap-3 tabular-nums">
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700">
            <TrendingUp className="h-3.5 w-3.5" />
            Est. Monthly Savings
          </div>
          <div
            className={`mt-1 text-base font-extrabold leading-snug ${
              monthlyRange.tone === 'negative'
                ? 'text-rose-700'
                : 'text-emerald-900'
            }`}
          >
            {monthlyRange.text}
          </div>
          <div className="mt-0.5 text-[10px] text-emerald-700/80">
            {annualRange.text}
          </div>
        </div>

        <div className="rounded-2xl border border-gray-200 bg-white p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-500">
            <Calendar className="h-3.5 w-3.5 text-sky-600" />
            Payback Target
          </div>
          <div className="mt-1 text-base font-extrabold leading-snug text-gray-900">
            {paybackText}
          </div>
          <div className="mt-0.5 text-[10px] text-gray-500">
            Setup ₹{economics.setupCostInr.toLocaleString('en-IN')}
          </div>
        </div>
      </div>

      {/* Next Up in Carrot Coach */}
      <div className="rounded-2xl border border-gray-200 bg-white p-4 space-y-2.5">
        <div className="text-xs font-bold text-gray-900">
          Next Up in Carrot Coach
        </div>
        <p className="text-xs text-gray-500">
          Hardware BOM: <strong>{boughtBom}/{plan.bom.length}</strong> acquired
          {' · '}Care steps: <strong>{doneTasks}/{totalTasks}</strong> done
        </p>
        <button
          type="button"
          onClick={() => setMainTab('coach')}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-700"
        >
          Open Carrot Coach
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
