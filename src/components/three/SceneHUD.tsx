'use client';

import React, { useMemo, useState } from 'react';
import {
  Eye,
  Sun,
  Clock,
  ShieldAlert,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  X,
} from 'lucide-react';
import {
  useFarmletStore,
  type CameraPreset,
} from '@/store/useFarmletStore';
import { evaluateEngineeringRules } from './rules';

const CAMERA_PRESETS: { id: CameraPreset; label: string }[] = [
  { id: 'iso', label: 'Isometric' },
  { id: 'blueprint', label: 'Blueprint' },
  { id: 'plumbing', label: 'Plumbing' },
  { id: 'eye', label: 'Eye-Level' },
];

export function SceneHUD() {
  const {
    balcony,
    plans,
    crops,
    selectedPlanId,
    xrayMode,
    showSunHeatmap,
    showHazardZones,
    sunHourOfDay,
    cameraPreset,
    inspectedItem,
    toggleXrayMode,
    toggleSunHeatmap,
    toggleHazardZones,
    setSunHourOfDay,
    setCameraPreset,
    setInspectedItem,
  } = useFarmletStore();

  const [rulesExpanded, setRulesExpanded] = useState(false);

  const selectedPlan = plans.find((p) => p.id === selectedPlanId) ?? plans[0];

  const rules = useMemo(
    () =>
      selectedPlan
        ? evaluateEngineeringRules(balcony, selectedPlan, crops)
        : [],
    [balcony, selectedPlan, crops]
  );

  const passCount = rules.filter((r) => r.status === 'pass').length;
  const hasWarn = passCount < rules.length;

  const formattedHour =
    sunHourOfDay === 12
      ? '12 PM'
      : sunHourOfDay > 12
        ? `${sunHourOfDay - 12} PM`
        : `${sunHourOfDay} AM`;

  // Adaptive Frosted Glass Theme (Light Studio Glass vs Dark MEP Glass)
  const glassSurface = xrayMode
    ? 'border-white/15 bg-slate-950/65 text-slate-100 shadow-lg shadow-black/30'
    : 'border-stone-900/10 bg-white/70 text-stone-800 shadow-md shadow-stone-900/5';

  const subtleText = xrayMode ? 'text-slate-400' : 'text-stone-500';
  const idleBtn = xrayMode
    ? 'text-slate-300 hover:bg-white/10'
    : 'text-stone-600 hover:bg-stone-900/5';

  return (
    <>
      {/* Top Floating Minimalist Glass Bar */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-wrap items-start justify-between gap-2.5 p-3.5">
        {/* Left: Compact Telemetry + Expandable Engineering Rule Pill */}
        <div className="pointer-events-auto flex flex-col items-start gap-2">
          <div
            className={`flex items-center gap-2.5 rounded-full border px-3.5 py-1.5 backdrop-blur-xl transition-colors duration-300 ${glassSurface}`}
          >
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            <span className="text-xs font-semibold tracking-tight">
              {balcony.dimensionsFt.length}×{balcony.dimensionsFt.width} ft ·{' '}
              {balcony.compassDirection}
            </span>
            <span className={`text-[11px] ${subtleText}`}>
              {balcony.avgDailySunHours}h sun
            </span>

            {rules.length > 0 && (
              <>
                <span
                  className={`h-3 w-px ${xrayMode ? 'bg-white/15' : 'bg-stone-900/15'}`}
                />
                <button
                  type="button"
                  onClick={() => setRulesExpanded((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition ${
                    hasWarn
                      ? xrayMode
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'bg-amber-500/15 text-amber-800'
                      : xrayMode
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-emerald-600/15 text-emerald-800'
                  }`}
                >
                  {hasWarn ? (
                    <AlertTriangle className="h-3 w-3" />
                  ) : (
                    <CheckCircle2 className="h-3 w-3" />
                  )}
                  {passCount}/{rules.length} Checks
                  {rulesExpanded ? (
                    <ChevronUp className="h-3 w-3" />
                  ) : (
                    <ChevronDown className="h-3 w-3" />
                  )}
                </button>
              </>
            )}
          </div>

          {/* Expandable Rule Details Card */}
          {rulesExpanded && rules.length > 0 && (
            <div
              className={`w-64 rounded-2xl border p-2.5 backdrop-blur-xl transition-colors duration-300 space-y-1.5 ${glassSurface}`}
            >
              {rules.map((rule) => (
                <div
                  key={rule.id}
                  className="flex items-start gap-2 text-[11px]"
                >
                  {rule.status === 'pass' ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                  )}
                  <div>
                    <div className="font-semibold leading-tight">
                      {rule.label}
                    </div>
                    <div className={`text-[10px] leading-snug ${subtleText}`}>
                      {rule.detail}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Plumbing X-Ray Color Legend */}
          {xrayMode && (
            <div className="inline-flex items-center gap-3 rounded-full border border-sky-400/25 bg-slate-950/70 px-3 py-1 text-[10px] text-slate-200 backdrop-blur-xl">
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

        {/* Right: Minimalist Segmented Controls + Sun Slider */}
        <div className="pointer-events-auto flex flex-col items-end gap-2">
          <div
            className={`flex items-center gap-1 rounded-full border p-1 backdrop-blur-xl transition-colors duration-300 ${glassSurface}`}
          >
            <button
              type="button"
              onClick={toggleXrayMode}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition ${
                xrayMode
                  ? 'bg-sky-500 text-slate-950 shadow-sm'
                  : idleBtn
              }`}
            >
              <Eye className="h-3.5 w-3.5" />
              X-Ray
            </button>

            <button
              type="button"
              onClick={toggleSunHeatmap}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition ${
                showSunHeatmap
                  ? xrayMode
                    ? 'bg-amber-400/25 text-amber-200'
                    : 'bg-amber-500/20 text-amber-900'
                  : idleBtn
              }`}
            >
              <Sun className="h-3.5 w-3.5" />
              Sun
            </button>

            <button
              type="button"
              onClick={toggleHazardZones}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition ${
                showHazardZones
                  ? xrayMode
                    ? 'bg-rose-500/25 text-rose-200'
                    : 'bg-rose-500/15 text-rose-800'
                  : idleBtn
              }`}
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              Hazards
            </button>
          </div>

          <div
            className={`flex items-center gap-2 rounded-full border px-3 py-1 text-xs backdrop-blur-xl transition-colors duration-300 ${glassSurface}`}
          >
            <Clock className="h-3.5 w-3.5 text-amber-500" />
            <span className="w-10 text-[11px] font-semibold">
              {formattedHour}
            </span>
            <input
              type="range"
              min={7}
              max={18}
              step={1}
              value={sunHourOfDay}
              onChange={(e) => setSunHourOfDay(Number(e.target.value))}
              className="h-1 w-20 cursor-pointer accent-amber-500"
              aria-label="Sun hour of day"
            />
          </div>
        </div>
      </div>

      {/* Bottom Floating Camera Dock & Click-to-Inspect Card */}
      <div className="pointer-events-none absolute inset-x-0 bottom-3.5 z-10 flex items-end justify-center px-14">
        <div
          className={`pointer-events-auto flex items-center gap-1 rounded-full border p-1 backdrop-blur-xl transition-colors duration-300 ${glassSurface}`}
        >
          {CAMERA_PRESETS.map((preset) => {
            const active = cameraPreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => setCameraPreset(preset.id)}
                className={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                  active
                    ? xrayMode
                      ? 'bg-emerald-400 text-slate-950 shadow-sm'
                      : 'bg-stone-900 text-white shadow-sm'
                    : idleBtn
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Bottom-Right Click-to-Inspect Glass Card */}
      {inspectedItem && (
        <div
          className={`pointer-events-auto absolute bottom-16 right-3.5 z-20 w-64 rounded-2xl border p-3.5 backdrop-blur-xl transition-all duration-200 ${glassSurface}`}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-semibold">{inspectedItem.title}</div>
              <div className={`text-[10px] ${subtleText}`}>
                {inspectedItem.subtitle}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setInspectedItem(null)}
              className={`rounded-full p-1 transition ${idleBtn}`}
              aria-label="Close inspector"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-2.5 grid grid-cols-2 gap-1.5">
            {inspectedItem.stats.map((st, idx) => (
              <div
                key={idx}
                className={`rounded-xl px-2.5 py-1.5 text-[10px] ${
                  xrayMode ? 'bg-white/5' : 'bg-stone-900/5'
                }`}
              >
                <div className={subtleText}>{st.label}</div>
                <div className="font-semibold">{st.value}</div>
              </div>
            ))}
          </div>

          {inspectedItem.note && (
            <div className={`mt-2 text-[10px] leading-snug ${subtleText}`}>
              {inspectedItem.note}
            </div>
          )}
        </div>
      )}
    </>
  );
}
