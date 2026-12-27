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
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-semibold tracking-tight text-gray-900">
          Leaf Doctor (AI Vision)
        </h2>
        <p className="mt-0.5 text-xs text-gray-500">
          Upload a close-up leaf photo for instant deficiency &amp; pH diagnosis
        </p>
      </div>

      <select
        value={selectedCropId}
        onChange={(e) => setSelectedCropId(e.target.value)}
        className="min-h-[44px] w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-xs font-medium text-gray-800 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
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
        className="flex min-h-[72px] w-full items-center justify-center gap-2.5 rounded-2xl border-2 border-dashed border-emerald-300 bg-emerald-50/50 px-4 py-5 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-50 disabled:opacity-50"
      >
        {isAnalyzing ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin text-emerald-600" />
            Diagnosing leaf...
          </>
        ) : (
          <>
            <Camera className="h-4 w-4 text-emerald-600" />
            {previewName ? `Analyzed: ${previewName}` : 'Upload / Capture Leaf Photo'}
          </>
        )}
      </button>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
          {error}
        </div>
      )}

      {leafDiagnosis && (
        <div className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                leafDiagnosis.status === 'healthy'
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-amber-50 text-amber-800'
              }`}
            >
              {leafDiagnosis.status === 'healthy' ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
              )}
              {leafDiagnosis.status.replace(/_/g, ' ').toUpperCase()}
            </span>
            {leafDiagnosis.cropId && (
              <span className="rounded-full bg-[#f5f6f8] px-2.5 py-0.5 text-[10px] font-medium text-gray-600">
                {leafDiagnosis.cropId}
              </span>
            )}
          </div>

          <p className="text-xs font-semibold leading-relaxed text-gray-900">
            {leafDiagnosis.summary}
          </p>

          <div className="space-y-2 rounded-xl bg-[#f5f6f8] p-3 text-xs">
            <div>
              <span className="font-semibold text-gray-800">Probable Cause: </span>
              <span className="text-gray-600">{leafDiagnosis.probableCause}</span>
            </div>
            <div>
              <span className="font-semibold text-emerald-700">Action: </span>
              <span className="text-gray-800">{leafDiagnosis.immediateAction}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSpeak}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-4 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100"
          >
            <Volume2 className="h-3.5 w-3.5" />
            {isSpeaking ? 'Stop Audio' : 'Hear Hinglish Remedy'}
          </button>
        </div>
      )}
    </div>
  );
}
