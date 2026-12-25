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

  const totalCost = plan.bom.reduce((sum, item) => sum + item.estimatedCostInr, 0);
  const checkedCost = plan.bom.reduce((sum, item, idx) => {
    const key = `${plan.id}-${idx}`;
    return checkedBomKeys.includes(key) ? sum + item.estimatedCostInr : sum;
  }, 0);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-emerald-50">
            Bill of Materials — {plan.title}
          </h2>
          <p className="text-xs text-slate-400">
            Local Indian hardware & hydroponic sourcing list
          </p>
        </div>
        <div className="rounded-lg bg-emerald-500/15 px-2.5 py-1 text-right">
          <div className="text-[10px] text-emerald-300">Total Est.</div>
          <div className="text-xs font-bold text-emerald-200">
            ₹{totalCost.toLocaleString('en-IN')}
          </div>
        </div>
      </div>

      <div className="space-y-2">
        {plan.bom.map((item, idx) => {
          const key = `${plan.id}-${idx}`;
          const checked = checkedBomKeys.includes(key);
          return (
            <button
              key={key}
              type="button"
              onClick={() => toggleBomChecked(key)}
              className={`flex w-full items-start gap-2.5 rounded-xl border p-3 text-left transition ${
                checked
                  ? 'border-emerald-500/30 bg-emerald-950/30 opacity-75'
                  : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
              }`}
            >
              {checked ? (
                <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              ) : (
                <Square className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
              )}

              <div className="min-w-0 flex-1">
                <div
                  className={`text-xs font-medium ${
                    checked ? 'line-through text-slate-400' : 'text-slate-100'
                  }`}
                >
                  {item.name}
                </div>
                <div className="mt-1 flex items-center gap-2 text-[10px] text-slate-400">
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">
                    {CATEGORY_LABELS[item.category]}
                  </span>
                  <span>Qty: {item.quantity}</span>
                </div>
              </div>

              <div className="shrink-0 text-xs font-semibold text-emerald-300">
                ₹{item.estimatedCostInr.toLocaleString('en-IN')}
              </div>
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-300">
        <span className="inline-flex items-center gap-1.5">
          <ShoppingBag className="h-3.5 w-3.5 text-emerald-400" />
          Acquired: ₹{checkedCost.toLocaleString('en-IN')}
        </span>
        <span>
          Remaining: ₹{(totalCost - checkedCost).toLocaleString('en-IN')}
        </span>
      </div>
    </div>
  );
}
