'use client';

import React, { useMemo, useState } from 'react';
import {
  Eye,
  Clock,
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
  { id: 'inside', label: 'Eye level' },
  { id: 'iso', label: 'Overview' },
  { id: 'blueprint', label: 'Top-Down' },
  { id: 'plumbing', label: 'Plumbing' },
  { id: 'eye', label: 'Front' },
];

export function SceneHUD() {
  const {
    balcony,
    plans,
    crops,
    selectedPlanId,
    xrayMode,
    sunHourOfDay,
    cameraPreset,
    inspectedItem,
    toggleXrayMode,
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

  const glassSurface =
    'border-gray-200/90 bg-white/85 text-gray-800 shadow-sm backdrop-blur-xl';

  return (
    <>
      {/* Top Floating Light Glass Bar */}
      <div className="pointer-events-none absolute inset-x-0 top-14 z-10 flex flex-wrap items-start justify-between gap-2 px-3.5 sm:top-3.5">
        {/* Left: Compact Telemetry + Expandable Checks Pill */}
        <div className="pointer-events-auto flex flex-col items-start gap-2">
          <div
            className={`flex items-center gap-2 rounded-full border px-3 py-1.5 ${glassSurface}`}
          >
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            <span className="text-[11px] font-semibold text-gray-900 tabular-nums">
              {balcony.dimensionsFt.length}×{balcony.dimensionsFt.width} ft ·{' '}
              {balcony.compassDirection}
            </span>

            {rules.length > 0 && (
              <>
                <span className="h-3 w-px bg-gray-200" />
                <button
                  type="button"
                  onClick={() => setRulesExpanded((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold transition ${
                    hasWarn
                      ? 'bg-amber-50 text-amber-700'
                      : 'bg-emerald-50 text-emerald-700'
                  }`}
                >
                  {hasWarn ? (
                    <AlertTriangle className="h-3 w-3" />
                  ) : (
                    <CheckCircle2 className="h-3 w-3" />
                  )}
                  {passCount}/{rules.length}
                  {rulesExpanded ? (
                    <ChevronUp className="h-3 w-3" />
                  ) : (
                    <ChevronDown className="h-3 w-3" />
                  )}
                </button>
              </>
            )}
          </div>

          {rulesExpanded && rules.length > 0 && (
            <div
              className={`w-64 space-y-2 rounded-2xl border p-3 ${glassSurface}`}
            >
              {rules.map((rule) => (
                <div
                  key={rule.id}
                  className="flex items-start gap-2 text-[11px]"
                >
                  {rule.status === 'pass' ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                  )}
                  <div>
                    <div className="font-semibold text-gray-900">
                      {rule.label}
                    </div>
                    <div className="text-[10px] leading-snug text-gray-500">
                      {rule.detail}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {xrayMode && (
            <div
              className={`inline-flex items-center gap-2.5 rounded-full border px-3 py-1 text-[10px] font-medium text-gray-700 ${glassSurface}`}
            >
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-sky-500" /> Supply
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-teal-500" /> Return
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-amber-500" /> Air
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-orange-500" /> Pump
              </span>
            </div>
          )}
        </div>

        {/* Right: X-Ray Toggle + Studio Light Angle */}
        <div className="pointer-events-auto flex flex-col items-end gap-2">
          <div className={`flex items-center rounded-full border p-1 ${glassSurface}`}>
            <button
              type="button"
              onClick={toggleXrayMode}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                xrayMode
                  ? 'bg-sky-600 text-white shadow-xs'
                  : 'text-gray-700 hover:bg-gray-100'
              }`}
            >
              <Eye className="h-3.5 w-3.5" />
              X-Ray
            </button>
          </div>

          <div
            className={`hidden items-center gap-2 rounded-full border px-3 py-1 text-xs sm:flex ${glassSurface}`}
          >
            <Clock className="h-3.5 w-3.5 text-amber-500" />
            <span className="w-10 text-[11px] font-semibold text-gray-700 tabular-nums">
              {formattedHour}
            </span>
            <input
              type="range"
              min={7}
              max={18}
              step={1}
              value={sunHourOfDay}
              onChange={(e) => setSunHourOfDay(Number(e.target.value))}
              className="h-1 w-20 cursor-pointer accent-emerald-600"
              aria-label="Studio light hour"
            />
          </div>
        </div>
      </div>

      {/* Bottom Floating Camera Dock */}
      <div className="pointer-events-none absolute inset-x-0 bottom-3.5 z-10 flex items-end justify-center px-4">
        <div
          className={`pointer-events-auto flex items-center gap-0.5 rounded-full border p-1 ${glassSurface}`}
        >
          {CAMERA_PRESETS.map((preset) => {
            const active = cameraPreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => setCameraPreset(preset.id)}
                className={`whitespace-nowrap rounded-full px-2 py-1.5 text-[11px] font-semibold transition sm:px-3 ${
                  active
                    ? 'bg-gray-900 text-white shadow-xs'
                    : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Click-to-Inspect Light Frosted Card */}
      {inspectedItem && (
        <div
          className={`pointer-events-auto absolute bottom-16 right-3.5 z-20 w-64 rounded-2xl border p-3.5 shadow-lg ${glassSurface}`}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-gray-900">
                {inspectedItem.title}
              </div>
              <div className="text-[10px] text-gray-500">
                {inspectedItem.subtitle}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setInspectedItem(null)}
              className="rounded-full p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
              aria-label="Close inspector"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-2.5 grid grid-cols-2 gap-1.5">
            {inspectedItem.stats.map((st, idx) => (
              <div
                key={idx}
                className="rounded-xl bg-[#f5f6f8] px-2.5 py-1.5 text-[10px]"
              >
                <div className="text-gray-500">{st.label}</div>
                <div className="font-semibold text-gray-900 tabular-nums">
                  {st.value}
                </div>
              </div>
            ))}
          </div>

          {inspectedItem.note && (
            <div className="mt-2 text-[10px] leading-snug text-gray-500">
              {inspectedItem.note}
            </div>
          )}
        </div>
      )}
    </>
  );
}
