'use client';

import React, { useRef, useState } from 'react';
import { Camera, Volume2, AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import type { LeafDiagnosis } from '@/types/contracts';
import { useFarmletStore } from '@/store/useFarmletStore';
import { playSpeech, prepareImageForVision, stopSpeaking } from '@/lib/clientMedia';

export function LeafDoctorPanel() {
  const { leafDiagnosis, setLeafDiagnosis, household, crops } = useFarmletStore();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [previewName, setPreviewName] = useState<string | null>(null);
  const [selectedCropId, setSelectedCropId] = useState<string>('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPreviewName(file.name);
    setIsAnalyzing(true);
    setError(null);

    try {
      const image = await prepareImageForVision(file);
      const res = await fetch('/api/vision/leaf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image,
          ...(selectedCropId && { cropId: selectedCropId }),
          language: household.preferredLanguage,
        }),
      });
      const data = (await res.json()) as {
        diagnosis?: LeafDiagnosis;
        error?: string;
      };
      if (!res.ok || !data.diagnosis) {
        throw new Error(data.error ?? 'Leaf diagnosis failed (check SARVAM_API_KEY).');
      }
      setLeafDiagnosis(data.diagnosis);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Leaf diagnosis failed.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleSpeak = () => {
    if (!leafDiagnosis) return;
    if (isSpeaking) {
      stopSpeaking();
      setIsSpeaking(false);
      return;
    }
    setIsSpeaking(true);
    void playSpeech(
      leafDiagnosis.voiceScript,
      household.preferredLanguage,
      undefined,
      () => setIsSpeaking(false)
    );
  };

  return (
    <div className="space-y-3.5">
      <div>
        <h2 className="text-sm font-semibold text-emerald-50">
          Leaf Doctor (Sarvam Vision)
        </h2>
        <p className="text-xs text-slate-400">
          Upload a close-up leaf photo for instant deficiency & pH diagnosis
        </p>
      </div>

      <select
        value={selectedCropId}
        onChange={(e) => setSelectedCropId(e.target.value)}
        className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-200"
        aria-label="Optional crop selector"
      >
        <option value="">Auto-detect crop (or select crop)</option>
        {Object.values(crops).map((crop) => (
          <option key={crop.id} value={crop.id}>
            {crop.name} ({crop.hindiName})
          </option>
        ))}
      </select>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFileSelect}
        className="hidden"
      />

      <button
        type="button"
        disabled={isAnalyzing}
        onClick={() => fileInputRef.current?.click()}
        className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-emerald-500/40 bg-emerald-950/20 px-4 py-4 text-xs font-medium text-emerald-200 transition hover:bg-emerald-950/40 disabled:opacity-50"
      >
        {isAnalyzing ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
            Diagnosing leaf...
          </>
        ) : (
          <>
            <Camera className="h-4 w-4 text-emerald-400" />
            {previewName ? `Analyzed: ${previewName}` : 'Upload / Capture Leaf Photo'}
          </>
        )}
      </button>

      {error && (
        <div className="rounded-xl bg-rose-950/50 px-3 py-2 text-xs text-rose-300">
          {error}
        </div>
      )}

      {leafDiagnosis && (
        <div className="rounded-xl border border-amber-500/30 bg-slate-900/70 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300">
              {leafDiagnosis.status === 'healthy' ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              ) : (
                <AlertTriangle className="h-4 w-4 text-amber-400" />
              )}
              {leafDiagnosis.status.replace(/_/g, ' ').toUpperCase()}
            </span>
            {leafDiagnosis.cropId && (
              <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300">
                {leafDiagnosis.cropId}
              </span>
            )}
          </div>

          <p className="text-xs font-medium text-slate-100">
            {leafDiagnosis.summary}
          </p>

          <div className="rounded-lg bg-slate-950/70 p-2.5 text-xs space-y-1.5">
            <div>
              <span className="font-semibold text-slate-300">Probable Cause: </span>
              <span className="text-slate-400">{leafDiagnosis.probableCause}</span>
            </div>
            <div>
              <span className="font-semibold text-emerald-300">Action: </span>
              <span className="text-slate-200">{leafDiagnosis.immediateAction}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSpeak}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25"
          >
            <Volume2 className="h-3.5 w-3.5" />
            {isSpeaking ? 'Stop Audio' : 'Hear Hinglish Remedy'}
          </button>
        </div>
      )}
    </div>
  );
}
