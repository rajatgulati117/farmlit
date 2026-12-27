'use client';

import React, { useRef, useState } from 'react';
import { Camera, Compass, Loader2, X } from 'lucide-react';
import type { BalconyProfile, CompassDirection } from '@/types/contracts';
import { useFarmletStore } from '@/store/useFarmletStore';
import { prepareImageForVision } from '@/lib/clientMedia';

const DIRECTIONS: CompassDirection[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

export function BalconyScanModal() {
  const {
    activeModal,
    setActiveModal,
    setBalcony,
    setUploadedBalconyPhoto,
    studioPhase,
    setStudioPhase,
  } = useFarmletStore();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [files, setFiles] = useState<File[]>([]);
  const [compass, setCompass] = useState<CompassDirection>('SE');
  const [scaleAnchor, setScaleAnchor] = useState('');
  const [lengthFt, setLengthFt] = useState('');
  const [widthFt, setWidthFt] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (activeModal !== 'balcony') return null;

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!files.length) {
      setError('Please select at least 1 balcony photo.');
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const images = await Promise.all(
        files.slice(0, 3).map((f) => prepareImageForVision(f))
      );

      const measuredFt: Partial<BalconyProfile['dimensionsFt']> = {};
      if (Number(lengthFt) > 0) measuredFt.length = Number(lengthFt);
      if (Number(widthFt) > 0) measuredFt.width = Number(widthFt);

      const res = await fetch('/api/vision/balcony', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          images,
          metadata: {
            compassDirection: compass,
            ...(scaleAnchor.trim() && { scaleAnchor: scaleAnchor.trim() }),
            ...(Object.keys(measuredFt).length > 0 && { measuredFt }),
          },
        }),
      });

      const data = (await res.json()) as {
        balcony?: BalconyProfile;
        error?: string;
      };
      if (!res.ok || !data.balcony) {
        throw new Error(data.error ?? 'Balcony scan failed (check SARVAM_API_KEY).');
      }

      if (images[0]) {
        setUploadedBalconyPhoto(
          `data:${images[0].mimeType};base64,${images[0].base64}`
        );
      }
      setBalcony(data.balcony);
      if (studioPhase === 'balcony') {
        setStudioPhase('plans');
      }
      setActiveModal(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Balcony scan failed.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-gray-900/30 p-0 backdrop-blur-xs sm:items-center sm:p-4">
      <form
        onSubmit={handleAnalyze}
        className="pb-safe w-full max-w-md space-y-4 rounded-t-3xl border border-gray-200 bg-white p-5 shadow-2xl sm:rounded-2xl"
      >
        {/* Mobile Drag Handle */}
        <div className="mx-auto -mt-1.5 h-1.5 w-10 rounded-full bg-gray-200 sm:hidden" />

        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-gray-900">
              Scan Your Balcony
            </h2>
            <p className="mt-0.5 text-xs text-gray-500">
              Upload 1–3 photos to generate your 3D layout &amp; sun zones
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActiveModal(null)}
            className="flex h-8 w-8 items-center justify-center rounded-full text-gray-400 transition hover:bg-gray-100 hover:text-gray-700"
            aria-label="Close balcony scanner"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
          className="hidden"
        />

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="flex min-h-[84px] w-full items-center justify-center gap-2.5 rounded-2xl border-2 border-dashed border-sky-300 bg-sky-50/50 px-4 py-5 text-xs font-semibold text-sky-800 transition hover:bg-sky-50"
        >
          <Camera className="h-4 w-4 text-sky-600" />
          {files.length > 0
            ? `${files.length} photo(s) selected`
            : 'Choose 1–3 Balcony Photos'}
        </button>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1.5 flex items-center gap-1 text-xs font-medium text-gray-700">
              <Compass className="h-3.5 w-3.5 text-amber-500" />
              Facing Direction
            </label>
            <select
              value={compass}
              onChange={(e) => setCompass(e.target.value as CompassDirection)}
              className="min-h-[42px] w-full rounded-xl border border-gray-200 bg-[#f5f6f8] px-3 py-2 text-xs font-medium text-gray-900 outline-none focus:border-emerald-500 focus:bg-white"
            >
              {DIRECTIONS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-gray-700">
              Scale Reference
            </label>
            <input
              type="text"
              value={scaleAnchor}
              onChange={(e) => setScaleAnchor(e.target.value)}
              placeholder="e.g. 1 ft floor tiles"
              className="min-h-[42px] w-full rounded-xl border border-gray-200 bg-[#f5f6f8] px-3 py-2 text-xs text-gray-900 placeholder:text-gray-400 outline-none focus:border-emerald-500 focus:bg-white"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-gray-700">
              Length in ft *
            </label>
            <input
              type="number"
              required
              min="2"
              step="0.5"
              value={lengthFt}
              onChange={(e) => setLengthFt(e.target.value)}
              placeholder="e.g. 8"
              className="min-h-[42px] w-full rounded-xl border border-gray-200 bg-[#f5f6f8] px-3 py-2 text-xs text-gray-900 placeholder:text-gray-400 outline-none focus:border-emerald-500 focus:bg-white tabular-nums"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-gray-700">
              Width in ft *
            </label>
            <input
              type="number"
              required
              min="2"
              step="0.5"
              value={widthFt}
              onChange={(e) => setWidthFt(e.target.value)}
              placeholder="e.g. 4"
              className="min-h-[42px] w-full rounded-xl border border-gray-200 bg-[#f5f6f8] px-3 py-2 text-xs text-gray-900 placeholder:text-gray-400 outline-none focus:border-emerald-500 focus:bg-white tabular-nums"
            />
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={isLoading}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
        >
          {isLoading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Analyzing Balcony &amp; Sunlight...
            </>
          ) : (
            'Build My 3D Balcony'
          )}
        </button>
      </form>
    </div>
  );
}
