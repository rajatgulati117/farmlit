'use client';

import React from 'react';
import { Eye, Sun, Tag, Clock } from 'lucide-react';
import { useFarmletStore } from '@/store/useFarmletStore';

export function SceneHUD() {
  const {
    balcony,
    plans,
    selectedPlanId,
    xrayMode,
    showSunHeatmap,
    showLabels,
    sunHourOfDay,
    toggleXrayMode,
    toggleSunHeatmap,
    toggleLabels,
    setSunHourOfDay,
  } = useFarmletStore();

  const selectedPlan = plans.find((p) => p.id === selectedPlanId) ?? plans[0];

  const formattedHour =
    sunHourOfDay === 12
      ? '12 PM'
      : sunHourOfDay > 12
        ? `${sunHourOfDay - 12} PM`
        : `${sunHourOfDay} AM`;

  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-wrap items-start justify-between gap-3 p-4">
      {/* Left: Balcony Telemetry & Active Spec Badges */}
      <div className="pointer-events-auto space-y-2">
        <div className="rounded-xl border border-emerald-500/20 bg-slate-950/80 px-3.5 py-2.5 backdrop-blur-md">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
            {balcony.dimensionsFt.length}×{balcony.dimensionsFt.width} ft Balcony ·{' '}
            {balcony.compassDirection} Facing
          </div>
          <div className="mt-1 flex items-center gap-3 text-[11px] text-slate-300">
            <span>Usable: {balcony.usableAreaSqFt} sq ft</span>
            <span>·</span>
            <span>Avg Sun: {balcony.avgDailySunHours} hrs/day</span>
          </div>
        </div>

        {showLabels && selectedPlan && (
          <div className="rounded-xl border border-emerald-500/20 bg-slate-950/80 px-3 py-2 text-[11px] backdrop-blur-md space-y-1">
            {selectedPlan.structures.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-3">
                <span className="font-medium text-emerald-200">{s.label}</span>
                <span className="text-sky-300">
                  {s.pumpSpec.watts}W · {s.reservoirLiters}L
                </span>
              </div>
            ))}
          </div>
        )}

        {xrayMode && (
          <div className="flex items-center gap-3 rounded-xl border border-sky-500/25 bg-slate-950/85 px-3 py-1.5 text-[10px] text-slate-300 backdrop-blur-md">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-sky-400" /> Supply
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-teal-400" /> Return
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-amber-400" /> Air
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-orange-500" /> Pump
            </span>
          </div>
        )}
      </div>

      {/* Right: 3D Viewport Controls */}
      <div className="pointer-events-auto flex flex-col items-end gap-2">
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-emerald-500/20 bg-slate-950/80 p-1.5 backdrop-blur-md">
          <button
            type="button"
            onClick={toggleXrayMode}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
              xrayMode
                ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/40'
                : 'text-slate-300 hover:bg-slate-800/80'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            Plumbing X-Ray
          </button>

          <button
            type="button"
            onClick={toggleSunHeatmap}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
              showSunHeatmap
                ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/40'
                : 'text-slate-300 hover:bg-slate-800/80'
            }`}
          >
            <Sun className="h-3.5 w-3.5" />
            Sun Heatmap
          </button>

          <button
            type="button"
            onClick={toggleLabels}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
              showLabels
                ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/40'
                : 'text-slate-300 hover:bg-slate-800/80'
            }`}
          >
            <Tag className="h-3.5 w-3.5" />
            Specs
          </button>
        </div>

        <div className="flex items-center gap-2.5 rounded-xl border border-emerald-500/20 bg-slate-950/80 px-3 py-1.5 text-xs text-slate-300 backdrop-blur-md">
          <Clock className="h-3.5 w-3.5 text-amber-400" />
          <span className="w-12 font-medium text-amber-200">{formattedHour}</span>
          <input
            type="range"
            min={7}
            max={18}
            step={1}
            value={sunHourOfDay}
            onChange={(e) => setSunHourOfDay(Number(e.target.value))}
            className="h-1.5 w-24 cursor-pointer accent-amber-400"
            aria-label="Sun hour of day"
          />
        </div>
      </div>
    </div>
  );
}
