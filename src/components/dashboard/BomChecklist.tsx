'use client';

import React from 'react';
import { CheckSquare, Square, ShoppingBag } from 'lucide-react';
import { useFarmletStore } from '@/store/useFarmletStore';
import type { BomItem } from '@/types/contracts';

const CATEGORY_LABELS: Record<BomItem['category'], string> = {
  structure: 'Structure & Containers',
  plumbing_motor: 'Plumbing & Motor',
  nutrients_media: 'Nutrients & Media',
  seeds: 'Seeds & Starters',
};

export function BomChecklist() {
  const { plans, selectedPlanId, checkedBomKeys, toggleBomChecked } =
    useFarmletStore();

  const plan = plans.find((p) => p.id === selectedPlanId) ?? plans[0];

  if (!plan) {
    return (
      <div className="rounded-2xl border border-gray-200 bg-white p-4 text-xs text-gray-500">
        Select a plan to view its Bill of Materials.
      </div>
    );
  }

  const totalCost = plan.bom.reduce((sum, item) => sum + item.estimatedCostInr, 0);
  const checkedCost = plan.bom.reduce((sum, item, idx) => {
    const key = `${plan.id}-${idx}`;
    return checkedBomKeys.includes(key) ? sum + item.estimatedCostInr : sum;
  }, 0);
  const progressPct = totalCost > 0 ? Math.round((checkedCost / totalCost) * 100) : 0;

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-gray-900">
            Bill of Materials
          </h2>
          <p className="mt-0.5 text-xs text-gray-500">
            {plan.title} · Local Indian hardware &amp; hydro parts
          </p>
        </div>
        <div className="shrink-0 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-right tabular-nums">
          <div className="text-[10px] font-medium text-emerald-700">
            Total Est.
          </div>
          <div className="text-sm font-bold text-emerald-800">
            ₹{totalCost.toLocaleString('en-IN')}
          </div>
        </div>
      </div>

      {/* Acquisition Progress Bar */}
      <div className="rounded-2xl border border-gray-200 bg-white p-3.5 tabular-nums">
        <div className="flex items-center justify-between text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium text-gray-700">
            <ShoppingBag className="h-3.5 w-3.5 text-emerald-600" />
            Acquired ₹{checkedCost.toLocaleString('en-IN')}
          </span>
          <span className="text-gray-500">
            Remaining ₹{(totalCost - checkedCost).toLocaleString('en-IN')}
          </span>
        </div>
        <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#f5f6f8]">
          <div
            className="h-full rounded-full bg-emerald-600 transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      <div className="space-y-2.5">
        {plan.bom.map((item, idx) => {
          const key = `${plan.id}-${idx}`;
          const checked = checkedBomKeys.includes(key);
          return (
            <button
              key={key}
              type="button"
              onClick={() => toggleBomChecked(key)}
              className={`flex min-h-[56px] w-full items-start gap-3 rounded-2xl border p-3.5 text-left transition ${
                checked
                  ? 'border-emerald-200 bg-emerald-50/40'
                  : 'border-gray-200 bg-white hover:border-gray-300'
              }`}
            >
              {checked ? (
                <CheckSquare className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
              ) : (
                <Square className="mt-0.5 h-5 w-5 shrink-0 text-gray-300" />
              )}

              <div className="min-w-0 flex-1">
                <div
                  className={`text-xs font-semibold leading-snug ${
                    checked ? 'line-through text-gray-400' : 'text-gray-900'
                  }`}
                >
                  {item.name}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] text-gray-500">
                  <span className="rounded-full bg-[#f5f6f8] px-2 py-0.5 font-medium text-gray-600">
                    {CATEGORY_LABELS[item.category]}
                  </span>
                  <span className="tabular-nums">Qty: {item.quantity}</span>
                </div>
              </div>

              <div className="shrink-0 text-xs font-semibold text-gray-900 tabular-nums">
                ₹{item.estimatedCostInr.toLocaleString('en-IN')}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
