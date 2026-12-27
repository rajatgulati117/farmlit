'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Box, ChevronDown, ChevronUp, Download, IndianRupee, Layers, Sun } from 'lucide-react';
import { useFarmletStore } from '@/store/useFarmletStore';
import type { FarmletPlan } from '@/types/contracts';
import { describeEquipment } from './equipment';

type Phase =
  | { step: 'preparing' }
  | { step: 'taking'; share: number }
  | { step: 'done'; seconds: number }
  | { step: 'failed' };

/** A light-traced photo of the family's own plan, taken from the angle they last looked at in 3D */
export function PhotoView({
  plan: selectedPlan,
}: {
  plan: FarmletPlan | undefined;
}) {
  const {
    balcony,
    crops,
    household,
    sunHourOfDay,
    setStudioViewMode,
  } = useFarmletStore();

  const [planNote, setPlanNote] = useState<string | null>(null);
  const [isLoadingNote, setIsLoadingNote] = useState(false);
  // Closed at first, so the panel does not cover the photo
  const [showNote, setShowNote] = useState(false);

  const frameRef = useRef<HTMLDivElement | null>(null);
  const [phase, setPhase] = useState<Phase>({ step: 'preparing' });

  useEffect(() => {
    const frame = frameRef.current;
    if (!selectedPlan || !frame) return;
    const stop = new AbortController();
    setPhase({ step: 'preparing' });
    // Loaded only here, so the rest of the app stays light
    import('./real/photo')
      .then(({ takePhoto }) =>
        takePhoto({
          frame,
          balcony,
          plan: selectedPlan,
          crops,
          sunHourOfDay,
          signal: stop.signal,
          onProgress: ({ share, seconds, done }) =>
            setPhase(done ? { step: 'done', seconds } : { step: 'taking', share }),
        })
      )
      .catch((error) => {
        if (stop.signal.aborted) return;
        console.warn('Photo failed', error);
        stop.abort();
        setPhase({ step: 'failed' });
      });
    return () => stop.abort();
  }, [balcony, selectedPlan, crops, sunHourOfDay]);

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

  const handleDownload = () => {
    frameRef.current?.querySelector('canvas')?.toBlob(
      (blob) => {
        if (!blob) return;
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = 'my-farmlit-balcony.jpg';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
      },
      'image/jpeg',
      0.93
    );
  };

  return (
    <div className="relative h-full w-full select-none overflow-hidden bg-stone-100">
      <div
        ref={frameRef}
        role="img"
        aria-label={`Photo of your balcony with ${describeEquipment(selectedPlan)}`}
        className="h-full w-full [&>canvas]:h-full [&>canvas]:w-full [&>canvas]:object-cover"
      />

      <div className="pointer-events-none absolute inset-x-4 top-16 z-20 flex">
        <div
          role="status"
          className="rounded-2xl border border-white/60 bg-white/90 px-3 py-1.5 text-[11px] text-gray-700 shadow-sm backdrop-blur-md"
        >
          {phase.step === 'preparing' && 'Setting up the camera...'}
          {phase.step === 'taking' && (
            <>
              <span className="font-semibold text-gray-900 tabular-nums">
                Taking the photo: {Math.round(phase.share * 100)}%.
              </span>{' '}
              It gets sharper as it goes.
            </>
          )}
          {phase.step === 'done' && (
            <>
              <span className="font-semibold text-gray-900">
                Your plan on your balcony.
              </span>{' '}
              Computer-made, took {Math.round(phase.seconds)} seconds.
            </>
          )}
          {phase.step === 'failed' &&
            'This device could not take the photo. The 3D view shows the same plan.'}
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-4 bottom-4 z-20 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        {/* Phones have a short view, and show the plan's details right below it */}
        <div className="pointer-events-auto hidden max-w-lg rounded-2xl border border-white/60 bg-white/90 px-3.5 py-2.5 text-gray-900 shadow-lg backdrop-blur-xl sm:block">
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
            <button
              type="button"
              onClick={() => setShowNote((open) => !open)}
              aria-expanded={showNote}
              className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-gray-600 hover:text-gray-900"
            >
              About this plan
              {showNote ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronUp className="h-3 w-3" />
              )}
            </button>
          )}
          {showNote && (isLoadingNote || planNote) && (
            <p className="mt-1 text-xs leading-relaxed text-gray-700">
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
            Change the angle in 3D
          </button>
          <button
            type="button"
            onClick={handleDownload}
            aria-label="Save photo"
            disabled={phase.step !== 'done'}
            className="inline-flex items-center rounded-full border border-gray-200 bg-white px-3 py-2 text-gray-900 shadow-md transition hover:bg-gray-50 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
