'use client';

import React, { useRef, useState } from 'react';
import { Camera, Compass, Loader2, X } from 'lucide-react';
import type { BalconyProfile, CompassDirection } from '@/types/contracts';
import { useFarmletStore } from '@/store/useFarmletStore';
import { prepareImageForVision } from '@/lib/clientMedia';

const DIRECTIONS: CompassDirection[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

export function BalconyScanModal() {
  const { activeModal, setActiveModal, setBalcony, setUploadedBalconyPhoto } =
    useFarmletStore();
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
      setActiveModal(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Balcony scan failed.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
      <form
        onSubmit={handleAnalyze}
        className="w-full max-w-md rounded-2xl border border-emerald-500/30 bg-slate-900 p-5 shadow-2xl space-y-4"
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-emerald-50">
              Scan Your Balcony
            </h2>
            <p className="text-[11px] text-slate-400">
              Upload 1–3 photos to generate your 3D layout & sun zones
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActiveModal(null)}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800"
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
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-sky-500/40 bg-sky-950/20 px-4 py-5 text-xs font-medium text-sky-200 hover:bg-sky-950/40"
        >
          <Camera className="h-4 w-4 text-sky-400" />
          {files.length > 0
            ? `${files.length} photo(s) selected`
            : 'Choose 1–3 Balcony Photos'}
        </button>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 flex items-center gap-1 text-[11px] text-slate-300">
              <Compass className="h-3 w-3 text-amber-400" />
              Facing Direction
            </label>
            <select
              value={compass}
              onChange={(e) => setCompass(e.target.value as CompassDirection)}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
            >
              {DIRECTIONS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-slate-300">
              Scale Reference (optional)
            </label>
            <input
              type="text"
              value={scaleAnchor}
              onChange={(e) => setScaleAnchor(e.target.value)}
              placeholder="e.g. 1 ft floor tiles"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-[11px] text-slate-300">
              Length in ft (optional)
            </label>
            <input
              type="number"
              step="0.5"
              value={lengthFt}
              onChange={(e) => setLengthFt(e.target.value)}
              placeholder="e.g. 8"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-slate-300">
              Width in ft (optional)
            </label>
            <input
              type="number"
              step="0.5"
              value={widthFt}
              onChange={(e) => setWidthFt(e.target.value)}
              placeholder="e.g. 4"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500"
            />
          </div>
        </div>

        {error && (
          <div className="rounded-xl bg-rose-950/50 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={isLoading}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          {isLoading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Analyzing Balcony & Sunlight...
            </>
          ) : (
            'Build My 3D Balcony'
          )}
        </button>
      </form>
    </div>
  );
}
