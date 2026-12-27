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
      <div className="rounded-2xl border border-gray-200 bg-white p-4 text-xs text-gray-500">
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
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-semibold tracking-tight text-gray-900">
          ₹ Household ROI &amp; Savings
        </h2>
        <p className="mt-0.5 text-xs text-gray-500">
          Estimated for {household.householdSize}-person household produce spend
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 tabular-nums">
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-700">
            <TrendingUp className="h-3.5 w-3.5" />
            Monthly Net Savings
          </div>
          <div className="mt-1.5 text-2xl font-bold tracking-tight text-emerald-800">
            ₹{economics.monthlyNetSavingsInr.toLocaleString('en-IN')}
          </div>
          <div className="mt-1 text-[10px] leading-snug text-emerald-700/80">
            Gross ₹{economics.monthlyGrossSavingsInr} − ₹
            {economics.monthlyElectricityAndNutrientInr} running cost
          </div>
        </div>

        <div className="rounded-2xl border border-sky-200 bg-sky-50/70 p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-sky-700">
            <Calendar className="h-3.5 w-3.5" />
            Payback Period
          </div>
          <div className="mt-1.5 text-2xl font-bold tracking-tight text-sky-900">
            {neverPaysBack ? 'N/A' : `${economics.paybackWeeks} wks`}
          </div>
          <div className="mt-1 text-[10px] leading-snug text-sky-700/80">
            {neverPaysBack
              ? 'Does not pay back on current items'
              : `Setup: ₹${economics.setupCostInr.toLocaleString('en-IN')}`}
          </div>
        </div>

        <div className="rounded-2xl border border-gray-200 bg-white p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-gray-500">
            <Wallet className="h-3.5 w-3.5 text-amber-500" />
            Current Sabzi Spend
          </div>
          <div className="mt-1.5 text-lg font-semibold text-gray-900">
            ₹{currentMonthlySpend.toLocaleString('en-IN')}
            <span className="text-xs font-normal text-gray-400">/mo</span>
          </div>
          <div className="mt-1 text-[10px] text-gray-500">
            ~₹{currentWeeklySpend}/wk across {household.items.length} items
          </div>
        </div>

        <div className="rounded-2xl border border-gray-200 bg-white p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-gray-500">
            <Zap className="h-3.5 w-3.5 text-emerald-600" />
            Annual Net Savings
          </div>
          <div className="mt-1.5 text-lg font-semibold text-emerald-700">
            ₹{economics.annualNetSavingsInr.toLocaleString('en-IN')}
            <span className="text-xs font-normal text-emerald-600/70">/yr</span>
          </div>
          <div className="mt-1 text-[10px] text-gray-500">
            Covers {plan.coveragePercent}% of growable produce
          </div>
        </div>
      </div>

      {/* Kitchen Coverage Progress Bar */}
      <div className="rounded-2xl border border-gray-200 bg-white p-4">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-gray-900">
            Growable Kitchen Coverage
          </span>
          <span className="font-semibold text-emerald-600 tabular-nums">
            {plan.coveragePercent}%
          </span>
        </div>
        <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#f5f6f8]">
          <div
            className="h-full rounded-full bg-emerald-600 transition-all duration-300"
            style={{ width: `${Math.min(100, Math.max(0, plan.coveragePercent))}%` }}
          />
        </div>
      </div>

      <div className="rounded-2xl border border-gray-200 bg-white p-4">
        <div className="mb-3 text-xs font-semibold text-gray-900">
          Target Weekly Household Items
        </div>
        <div className="divide-y divide-gray-100">
          {household.items.map((item, idx) => (
            <div
              key={`${item.cropId ?? item.cropName}-${idx}`}
              className="flex items-center justify-between py-2.5 text-xs first:pt-0 last:pb-0"
            >
              <div className="flex flex-wrap items-center gap-1.5 pr-2">
                <span className="font-medium text-gray-800">
                  {item.cropName}
                </span>
                {item.cropId === null && (
                  <span className="rounded-full bg-[#f5f6f8] px-2 py-0.5 text-[10px] font-medium text-gray-500">
                    Not hydro-growable
                  </span>
                )}
              </div>
              <span className="shrink-0 text-gray-500 tabular-nums">
                {item.weeklyGrams}g/wk ·{' '}
                <span className="font-semibold text-emerald-700">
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
