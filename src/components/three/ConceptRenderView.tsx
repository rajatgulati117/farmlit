'use client';

import React, { useEffect, useState } from 'react';
import { Box, Download, IndianRupee, Layers, Sun } from 'lucide-react';
import { useFarmletStore } from '@/store/useFarmletStore';
import type { HydroSystemType } from '@/types/contracts';
import { describeEquipment } from './equipment';

/**
 * Saved pictures of the kinds of equipment. None of them shows a family's own
 * plan or balcony, so each one says what is in it.
 */
const TOWER_PICTURE = {
  src: '/renders/plan-vertical_tower.jpg',
  shows: '1 tower and 2 fruit buckets',
};
const EXAMPLE_PICTURES: Record<HydroSystemType, { src: string; shows: string }> = {
  dwc: { src: '/renders/plan-budget_diy.jpg', shows: '2 crates' },
  vertical_tower: TOWER_PICTURE,
  nft: {
    src: '/renders/plan-automated_nft.jpg',
    shows: '1 three-tier rail and 2 fruit pots',
  },
  // No picture shows buckets alone; this one has two of them.
  dutch_bucket: TOWER_PICTURE,
};

export function ConceptRenderView() {
  const { balcony, plans, selectedPlanId, household, setStudioViewMode } =
    useFarmletStore();

  const selectedPlan = plans.find((p) => p.id === selectedPlanId) ?? plans[0];

  const [planNote, setPlanNote] = useState<string | null>(null);
  const [isLoadingNote, setIsLoadingNote] = useState(false);

  useEffect(() => {
    if (!selectedPlan) return;
    let active = true;
    setPlanNote(null);
    setIsLoadingNote(true);
    fetch('/api/render/concept', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ balcony, plan: selectedPlan, household }),
    })
      .then((res) => res.json())
      .then((data: { architecturalNote?: string }) => {
        if (active && data.architecturalNote) {
          setPlanNote(data.architecturalNote);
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

  if (!selectedPlan) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#f5f6f8] text-xs text-gray-500">
        No plan fits the current constraints.
      </div>
    );
  }

  const picture = EXAMPLE_PICTURES[selectedPlan.primarySystem];

  const handleDownload = () => {
    const link = document.createElement('a');
    link.href = picture.src;
    link.download = 'farmlit-example.jpg';
    link.click();
  };

  return (
    <div className="relative h-full w-full select-none overflow-hidden bg-stone-100">
      <img
        src={picture.src}
        alt={`Example balcony with ${picture.shows}`}
        className="h-full w-full object-cover"
        draggable={false}
      />

      <div className="pointer-events-none absolute inset-x-4 top-16 z-20 flex">
        <div className="rounded-2xl border border-white/60 bg-white/90 px-3 py-1.5 text-[11px] text-gray-700 shadow-sm backdrop-blur-md">
          <span className="font-semibold text-gray-900">
            AI example, not your balcony.
          </span>{' '}
          Shows {picture.shows}.
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-4 bottom-4 z-20 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div className="pointer-events-auto max-w-lg rounded-2xl border border-white/60 bg-white/90 p-3.5 text-gray-900 shadow-lg backdrop-blur-xl">
          <div className="text-xs font-semibold">
            Your plan: {describeEquipment(selectedPlan)},{' '}
            {selectedPlan.placements.length} plants
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-emerald-700">
            <span className="inline-flex items-center gap-1 font-semibold">
              <Layers className="h-3.5 w-3.5" />
              {selectedPlan.title}
            </span>
            <span className="inline-flex items-center gap-1 font-medium tabular-nums">
              <IndianRupee className="h-3 w-3" />
              Setup ₹
              {selectedPlan.economics.setupCostInr.toLocaleString('en-IN')}
            </span>
            <span className="inline-flex items-center gap-1 font-medium text-amber-700">
              <Sun className="h-3 w-3" />
              {balcony.avgDailySunHours}h sun
            </span>
          </div>
          {(isLoadingNote || planNote) && (
            <p className="mt-1.5 text-xs leading-relaxed text-gray-700">
              {isLoadingNote
                ? 'Writing a note on your plan with Sarvam 105B...'
                : planNote}
            </p>
          )}
        </div>

        <div className="pointer-events-auto flex shrink-0 gap-2 self-start sm:self-end">
          <button
            type="button"
            onClick={() => setStudioViewMode('3d')}
            className="inline-flex items-center gap-1.5 rounded-full bg-gray-900 px-4 py-2 text-xs font-semibold text-white shadow-md transition hover:bg-gray-800"
          >
            <Box className="h-3.5 w-3.5" />
            See your plan in 3D
          </button>
          <button
            type="button"
            onClick={handleDownload}
            aria-label="Save example picture"
            className="inline-flex items-center rounded-full border border-gray-200 bg-white px-3 py-2 text-gray-900 shadow-md transition hover:bg-gray-50"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
