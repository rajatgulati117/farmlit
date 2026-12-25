'use client';

import React from 'react';
import { TrendingUp, Zap, Calendar, Wallet } from 'lucide-react';
import { NEVER_PAYS_BACK_WEEKS } from '@/planner';
import { useFarmletStore } from '@/store/useFarmletStore';

export function RoiTracker() {
  const { plans, selectedPlanId, household } = useFarmletStore();
  const plan = plans.find((p) => p.id === selectedPlanId) ?? plans[0];

  if (!plan) {
    return (
      <div className="text-xs text-slate-400">
        Select or generate a plan to view ₹ ROI details.
      </div>
    );
  }

  const { economics } = plan;
  const neverPaysBack = economics.paybackWeeks >= NEVER_PAYS_BACK_WEEKS;

  const currentWeeklySpend = household.items.reduce(
    (sum, item) => sum + (item.weeklySpendInr ?? 0),
    0
  );
  const currentMonthlySpend = Math.round(currentWeeklySpend * 4.33);

  return (
    <div className="space-y-3.5">
      <div>
        <h2 className="text-sm font-semibold text-emerald-50">
          ₹ Household ROI & Savings (Est.)
        </h2>
        <p className="text-xs text-slate-400">
          Based on {household.householdSize}-person household produce spend
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-xl border border-emerald-500/25 bg-emerald-950/40 p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-emerald-300">
            <TrendingUp className="h-3.5 w-3.5" />
            Monthly Net Savings
          </div>
          <div className="mt-1 text-xl font-bold text-emerald-200">
            ₹{economics.monthlyNetSavingsInr.toLocaleString('en-IN')}
          </div>
          <div className="mt-0.5 text-[10px] text-slate-400">
            Gross ₹{economics.monthlyGrossSavingsInr} − ₹
            {economics.monthlyElectricityAndNutrientInr} running cost
          </div>
        </div>

        <div className="rounded-xl border border-sky-500/25 bg-sky-950/30 p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-sky-300">
            <Calendar className="h-3.5 w-3.5" />
            Payback Period
          </div>
          <div className="mt-1 text-xl font-bold text-sky-200">
            {neverPaysBack ? 'N/A' : `${economics.paybackWeeks} weeks`}
          </div>
          <div className="mt-0.5 text-[10px] text-slate-400">
            {neverPaysBack
              ? 'Does not pay back on current items'
              : `Setup: ₹${economics.setupCostInr.toLocaleString('en-IN')}`}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
            <Wallet className="h-3.5 w-3.5 text-amber-400" />
            Current Sabzi Spend
          </div>
          <div className="mt-1 text-base font-semibold text-slate-100">
            ₹{currentMonthlySpend.toLocaleString('en-IN')}/mo
          </div>
          <div className="mt-0.5 text-[10px] text-slate-400">
            ~₹{currentWeeklySpend}/week across {household.items.length} items
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
            <Zap className="h-3.5 w-3.5 text-emerald-400" />
            Annual Net Savings
          </div>
          <div className="mt-1 text-base font-semibold text-emerald-300">
            ₹{economics.annualNetSavingsInr.toLocaleString('en-IN')}/yr
          </div>
          <div className="mt-0.5 text-[10px] text-slate-400">
            Covers {plan.coveragePercent}% of growable produce
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
        <div className="mb-2 text-xs font-medium text-slate-200">
          Target Weekly Household Items
        </div>
        <div className="space-y-1.5">
          {household.items.map((item, idx) => (
            <div
              key={`${item.cropId ?? item.cropName}-${idx}`}
              className="flex items-center justify-between text-xs"
            >
              <span className="text-slate-300">
                {item.cropName}
                {item.cropId === null && (
                  <span className="ml-1.5 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                    Not hydro-growable
                  </span>
                )}
              </span>
              <span className="text-slate-400">
                {item.weeklyGrams}g/wk ·{' '}
                <span className="text-emerald-300">
                  ₹{item.weeklySpendInr ?? 0}/wk
                </span>
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
