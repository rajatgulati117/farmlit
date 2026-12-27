'use client';

import React, { useEffect, useState } from 'react';
import {
  Sparkles,
  MoveHorizontal,
  Download,
  IndianRupee,
  Sun,
  Layers,
} from 'lucide-react';
import { useFarmletStore } from '@/store/useFarmletStore';
import type { FarmletPlan } from '@/types/contracts';

const PLAN_RENDERS: Record<FarmletPlan['id'], string> = {
  budget_diy: '/renders/plan-budget_diy.jpg',
  vertical_tower: '/renders/plan-vertical_tower.jpg',
  automated_nft: '/renders/plan-automated_nft.jpg',
};

export function ConceptRenderView() {
  const { balcony, plans, selectedPlanId, household, uploadedBalconyPhoto } =
    useFarmletStore();

  const selectedPlan = plans.find((p) => p.id === selectedPlanId) ?? plans[0];

  const [sliderPercent, setSliderPercent] = useState(55);
  const [archNote, setArchNote] = useState<string | null>(null);
  const [isLoadingNote, setIsLoadingNote] = useState(false);

  const beforeSrc = uploadedBalconyPhoto ?? '/renders/balcony-before.jpg';
  const afterSrc = selectedPlan
    ? PLAN_RENDERS[selectedPlan.id]
    : '/renders/plan-vertical_tower.jpg';

  useEffect(() => {
    if (!selectedPlan) return;
    let active = true;
    setIsLoadingNote(true);
    fetch('/api/render/concept', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ balcony, plan: selectedPlan, household }),
    })
      .then((res) => res.json())
      .then((data: { architecturalNote?: string }) => {
        if (active && data.architecturalNote) {
          setArchNote(data.architecturalNote);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setIsLoadingNote(false);
      });
    return () => {
      active = false;
    };
  }, [balcony, selectedPlan, household]);

  const handleDownload = () => {
    const link = document.createElement('a');
    link.href = afterSrc;
    link.download = `farmlit-${selectedPlan?.id ?? 'render'}.jpg`;
    link.click();
  };

  return (
    <div className="relative h-full w-full select-none overflow-hidden bg-stone-950">
      {/* After Image (Full Background) */}
      <img
        src={afterSrc}
        alt={`${selectedPlan?.title ?? 'Farmlit'} AI architectural render`}
        className="h-full w-full object-cover"
        draggable={false}
      />

      {/* Before Image (Clipped Left Side) */}
      <div
        className="absolute inset-0 overflow-hidden"
        style={{ clipPath: `inset(0 ${100 - sliderPercent}% 0 0)` }}
      >
        <img
          src={beforeSrc}
          alt="Before balcony photo"
          className="h-full w-full object-cover"
          draggable={false}
        />
      </div>

      {/* Vertical Divider Line + Handle */}
      <div
        className="pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-white/90 shadow-[0_0_16px_rgba(0,0,0,0.65)]"
        style={{ left: `${sliderPercent}%` }}
      >
        <div className="absolute left-1/2 top-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-gray-200 bg-white/95 text-gray-800 shadow-lg backdrop-blur-md">
          <MoveHorizontal className="h-4 w-4" />
        </div>
      </div>

      {/* Invisible Full-Area Range Input for Butter-Smooth Mouse & Touch Swipe */}
      <input
        type="range"
        min={5}
        max={95}
        value={sliderPercent}
        onChange={(e) => setSliderPercent(Number(e.target.value))}
        aria-label="Before and after balcony comparison slider"
        className="absolute inset-0 z-10 h-full w-full cursor-ew-resize opacity-0"
      />

      {/* Corner Before / After Badges */}
      <div className="pointer-events-none absolute left-4 top-16 z-20 rounded-full border border-white/60 bg-white/85 px-3 py-1 text-[11px] font-semibold tracking-wide text-gray-800 shadow-sm backdrop-blur-md">
        BEFORE · Empty Balcony
      </div>
      <div className="pointer-events-none absolute right-4 top-16 z-20 inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-white/90 px-3 py-1 text-[11px] font-semibold tracking-wide text-emerald-800 shadow-sm backdrop-blur-md">
        <Sparkles className="h-3 w-3 text-emerald-600" />
        AFTER · {selectedPlan?.title}
      </div>

      {/* Bottom Architectural Caption + Metrics Bar */}
      <div className="pointer-events-none absolute inset-x-4 bottom-4 z-20 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div className="pointer-events-auto max-w-lg rounded-2xl border border-white/60 bg-white/88 p-3.5 text-gray-900 shadow-lg backdrop-blur-xl">
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-emerald-700">
            <span className="inline-flex items-center gap-1 font-semibold">
              <Layers className="h-3.5 w-3.5" />
              {selectedPlan?.title}
            </span>
            <span className="inline-flex items-center gap-1 font-medium tabular-nums">
              <IndianRupee className="h-3 w-3" />
              Setup ₹
              {selectedPlan?.economics.setupCostInr.toLocaleString('en-IN')}
            </span>
            <span className="inline-flex items-center gap-1 font-medium text-amber-700">
              <Sun className="h-3 w-3" />
              {balcony.avgDailySunHours}h sun
            </span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-gray-700">
            {isLoadingNote
              ? 'Composing architectural brief with Sarvam 105B...'
              : archNote}
          </p>
        </div>

        <button
          type="button"
          onClick={handleDownload}
          className="pointer-events-auto inline-flex items-center gap-1.5 self-start rounded-full border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-900 shadow-md transition hover:bg-gray-50 sm:self-end"
        >
          <Download className="h-3.5 w-3.5" />
          Save Render
        </button>
      </div>
    </div>
  );
}
