'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Receipt,
  Loader2,
  X,
  Plus,
  Trash2,
  Volume2,
  Sparkles,
  Mic,
  ArrowRight,
  ShieldCheck,
  AlertCircle,
  Upload,
} from 'lucide-react';
import type { ProduceConsumptionItem } from '@/types/contracts';
import { useFarmletStore } from '@/store/useFarmletStore';
import {
  playSpeech,
  prepareImageForVision,
  stopSpeaking,
} from '@/lib/clientMedia';

type ScanStage = 'upload' | 'scanning' | 'review';

interface SelectedBill {
  id: string;
  file: File;
  previewUrl: string;
}

const DURATION_OPTIONS = [
  { days: 3, label: '3 Days', sub: 'Top-up' },
  { days: 7, label: '1 Week', sub: 'Weekly shop' },
  { days: 14, label: '2 Weeks', sub: 'Fortnightly' },
] as const;

function mergeScannedItems(
  lists: ProduceConsumptionItem[][]
): ProduceConsumptionItem[] {
  const byKey = new Map<string, ProduceConsumptionItem>();
  for (const list of lists) {
    for (const item of list) {
      const key = item.cropId ?? item.cropName.toLowerCase();
      const prev = byKey.get(key);
      if (!prev) {
        byKey.set(key, { ...item, source: 'bill' });
      } else {
        byKey.set(key, {
          ...prev,
          weeklyGrams: prev.weeklyGrams + item.weeklyGrams,
          weeklySpendInr:
            (prev.weeklySpendInr ?? 0) + (item.weeklySpendInr ?? 0),
          source: 'bill',
        });
      }
    }
  }
  return Array.from(byKey.values());
}

export function BillScanModal() {
  const {
    activeModal,
    setActiveModal,
    mergeBillItems,
    setActiveTab,
    crops,
    household,
  } = useFarmletStore();

  const fileInputRef = useRef<HTMLInputElement>(null);

  const [stage, setStage] = useState<ScanStage>('upload');
  const [bills, setBills] = useState<SelectedBill[]>([]);
  const [coversDays, setCoversDays] = useState<number>(7);
  const [progressText, setProgressText] = useState('');
  const [reviewedItems, setReviewedItems] = useState<ProduceConsumptionItem[]>(
    []
  );
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);

  // Manual quick-add state
  const [manualCropId, setManualCropId] = useState<string>('palak');
  const [manualGrams, setManualGrams] = useState<string>('250');
  const [manualSpend, setManualSpend] = useState<string>('40');

  useEffect(() => {
    if (activeModal !== 'bill') {
      stopSpeaking();
      setIsSpeaking(false);
    }
  }, [activeModal]);

  useEffect(() => {
    return () => {
      bills.forEach((b) => URL.revokeObjectURL(b.previewUrl));
    };
  }, [bills]);

  const growableItems = useMemo(
    () => reviewedItems.filter((item) => item.cropId !== null),
    [reviewedItems]
  );

  const nonGrowableItems = useMemo(
    () => reviewedItems.filter((item) => item.cropId === null),
    [reviewedItems]
  );

  const growableWeeklySpend = useMemo(
    () =>
      growableItems.reduce((sum, item) => sum + (item.weeklySpendInr ?? 0), 0),
    [growableItems]
  );

  const growableMonthlySpend = Math.round(growableWeeklySpend * 4.33);

  if (activeModal !== 'bill') return null;

  const handleClose = () => {
    stopSpeaking();
    setIsSpeaking(false);
    setActiveModal(null);
  };

  const handleReset = () => {
    stopSpeaking();
    setIsSpeaking(false);
    setStage('upload');
    setReviewedItems([]);
    setWarnings([]);
    setError(null);
  };

  const handleFilesAdded = (fileList: FileList | null) => {
    if (!fileList) return;
    setError(null);
    const incoming = Array.from(fileList).slice(0, Math.max(0, 3 - bills.length));
    const next: SelectedBill[] = incoming.map((file) => ({
      id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 7)}`,
      file,
      previewUrl: URL.createObjectURL(file),
    }));
    setBills((prev) => [...prev, ...next].slice(0, 3));
  };

  const handleRemoveBill = (id: string) => {
    setBills((prev) => {
      const target = prev.find((b) => b.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((b) => b.id !== id);
    });
  };

  const handleScan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (bills.length === 0) {
      setError('Please select 1 to 3 grocery or sabzi bill photos.');
      return;
    }

    setStage('scanning');
    setError(null);
    setWarnings([]);

    const collected: ProduceConsumptionItem[][] = [];
    const scanWarnings: string[] = [];

    for (let i = 0; i < bills.length; i++) {
      const bill = bills[i];
      setProgressText(
        `Reading bill ${i + 1} of ${bills.length} with Sarvam Vision...`
      );

      try {
        const image = await prepareImageForVision(bill.file);
        const res = await fetch('/api/vision/bill', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image, coversDays }),
        });

        const data = (await res.json()) as {
          items?: ProduceConsumptionItem[];
          error?: string;
        };

        if (!res.ok || !Array.isArray(data.items)) {
          throw new Error(data.error ?? `Could not read ${bill.file.name}`);
        }
        collected.push(data.items);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : `Failed to read ${bill.file.name}`;
        scanWarnings.push(`${bill.file.name}: ${msg}`);
      }
    }

    setProgressText('Matching fresh produce & calculating weekly ₹ spend...');

    if (collected.length === 0) {
      setStage('upload');
      setError(
        scanWarnings[0] ?? 'Bill scan failed. Please check SARVAM_API_KEY.'
      );
      return;
    }

    const merged = mergeScannedItems(collected);
    setReviewedItems(merged);
    setWarnings(scanWarnings);
    setStage('review');
  };

  const handleUpdateItem = (
    index: number,
    patch: Partial<Pick<ProduceConsumptionItem, 'weeklyGrams' | 'weeklySpendInr'>>
  ) => {
    setReviewedItems((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item))
    );
  };

  const handleRemoveItem = (index: number) => {
    setReviewedItems((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleAddManualItem = () => {
    const crop = crops[manualCropId];
    if (!crop) return;
    const grams = Math.max(50, Number(manualGrams) || 250);
    const spend = Math.max(0, Number(manualSpend) || 0);

    setReviewedItems((prev) => {
      const existingIdx = prev.findIndex((i) => i.cropId === crop.id);
      if (existingIdx >= 0) {
        return prev.map((item, idx) =>
          idx === existingIdx
            ? {
                ...item,
                weeklyGrams: item.weeklyGrams + grams,
                weeklySpendInr: (item.weeklySpendInr ?? 0) + spend,
              }
            : item
        );
      }
      return [
        ...prev,
        {
          cropId: crop.id,
          cropName: crop.name,
          frequency: 'weekly',
          weeklyGrams: grams,
          weeklySpendInr: spend,
          source: 'bill',
        },
      ];
    });
  };

  const handleSpeakSummary = () => {
    if (isSpeaking) {
      stopSpeaking();
      setIsSpeaking(false);
      return;
    }
    const lang = household.preferredLanguage;
    const names = growableItems
      .slice(0, 4)
      .map((i) => i.cropName.split(' (')[0])
      .join(', ');

    const script =
      growableItems.length === 0
        ? lang === 'en'
          ? 'We read your bill, but did not find any balcony-growable greens or herbs on it.'
          : 'हमने आपका bill read किया, लेकिन इसमें balcony में उगाने वाले greens या herbs नहीं मिले।'
        : lang === 'en'
          ? `We found ${growableItems.length} balcony-growable items on your bill, including ${names}. You spend about ${growableWeeklySpend} rupees a week, or roughly ${growableMonthlySpend} rupees a month on them.`
          : lang === 'hi'
            ? `आपके बिल में ${growableItems.length} ऐसी चीज़ें मिलीं जो बालकनी में उग सकती हैं। इन पर आपका लगभग ${growableWeeklySpend} रुपये हफ़्ते का, यानी करीब ${growableMonthlySpend} रुपये महीने का खर्च आता है।`
            : `आपके bill में ${growableItems.length} balcony-growable items मिले, जैसे ${names}। इन पर आपका लगभग ${growableWeeklySpend} rupees per week, यानी करीब ${growableMonthlySpend} rupees per month खर्च होता है।`;

    setIsSpeaking(true);
    void playSpeech(script, lang, undefined, () => setIsSpeaking(false));
  };

  const handleApply = (goToVoice: boolean) => {
    stopSpeaking();
    setIsSpeaking(false);
    if (reviewedItems.length > 0) {
      mergeBillItems(reviewedItems);
    }
    if (goToVoice) {
      setActiveModal('voice');
    } else {
      setActiveTab('roi');
      setActiveModal(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
      <div className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-emerald-500/30 bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 ring-1 ring-amber-400/30">
              <Receipt className="h-4 w-4 text-amber-400" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-emerald-50">
                Scan Sabzi / Grocery Bill
              </h2>
              <p className="text-[11px] text-slate-400">
                {stage === 'upload' &&
                  'Upload 1–3 Blinkit, Zepto, BigBasket, or local market bills'}
                {stage === 'scanning' &&
                  'Extracting fresh produce with Sarvam Vision'}
                {stage === 'review' &&
                  'Review & confirm what Sarvam Vision found before applying'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            aria-label="Close bill scanner"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {stage === 'upload' && (
            <form id="bill-upload-form" onSubmit={handleScan} className="space-y-4">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/*"
                multiple
                onChange={(e) => handleFilesAdded(e.target.files)}
                className="hidden"
              />

              {/* Dropzone */}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={bills.length >= 3}
                className="flex w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-amber-500/40 bg-amber-950/15 px-4 py-6 text-center transition hover:bg-amber-950/30 disabled:opacity-50"
              >
                <Upload className="h-5 w-5 text-amber-400" />
                <div className="text-xs font-medium text-amber-100">
                  {bills.length >= 3
                    ? 'Maximum 3 bills selected'
                    : 'Tap to upload 1–3 bill screenshots or photos'}
                </div>
                <div className="text-[11px] text-slate-400">
                  JPEG or PNG · Works with Blinkit, Zepto, Instamart & paper bills
                </div>
              </button>

              {/* Preview Strip */}
              {bills.length > 0 && (
                <div className="grid grid-cols-3 gap-2.5">
                  {bills.map((bill) => (
                    <div
                      key={bill.id}
                      className="group relative overflow-hidden rounded-xl border border-slate-700 bg-slate-950"
                    >
                      <img
                        src={bill.previewUrl}
                        alt={bill.file.name}
                        className="h-24 w-full object-cover opacity-85"
                      />
                      <button
                        type="button"
                        onClick={() => handleRemoveBill(bill.id)}
                        className="absolute right-1.5 top-1.5 rounded-full bg-slate-950/80 p-1 text-slate-200 hover:bg-rose-600"
                        aria-label={`Remove ${bill.file.name}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                      <div className="truncate px-2 py-1 text-[10px] text-slate-300">
                        {bill.file.name}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Duration Pill Selector */}
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-200">
                  How long does an order like this usually last?
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {DURATION_OPTIONS.map((opt) => {
                    const active = coversDays === opt.days;
                    return (
                      <button
                        key={opt.days}
                        type="button"
                        onClick={() => setCoversDays(opt.days)}
                        className={`rounded-xl border px-3 py-2 text-left transition ${
                          active
                            ? 'border-emerald-400/70 bg-emerald-950/50 text-emerald-100'
                            : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        <div className="text-xs font-semibold">{opt.label}</div>
                        <div className="text-[10px] text-slate-400">
                          {opt.sub}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Privacy Reassurance */}
              <div className="flex items-center gap-2 rounded-xl bg-slate-950/60 px-3 py-2 text-[11px] text-slate-400">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span>
                  Names, phone numbers, addresses, taxes, and delivery fees are
                  automatically ignored.
                </span>
              </div>

              {error && (
                <div className="flex items-start gap-2 rounded-xl bg-rose-950/50 px-3 py-2.5 text-xs text-rose-300">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}
            </form>
          )}

          {stage === 'scanning' && (
            <div className="flex flex-col items-center justify-center space-y-4 py-10 text-center">
              <div className="flex items-center gap-2">
                {bills.map((bill) => (
                  <img
                    key={bill.id}
                    src={bill.previewUrl}
                    alt={bill.file.name}
                    className="h-20 w-16 rounded-lg border border-amber-400/40 object-cover opacity-80"
                  />
                ))}
              </div>
              <Loader2 className="h-7 w-7 animate-spin text-emerald-400" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-emerald-50">
                  {progressText || 'Scanning with Sarvam Vision...'}
                </p>
                <p className="text-xs text-slate-400">
                  Bill OCR takes a few seconds — filtering out packaged items &
                  normalizing weights.
                </p>
              </div>
            </div>
          )}

          {stage === 'review' && (
            <div className="space-y-4">
              {/* "Aha!" Savings Card */}
              <div className="rounded-xl border border-emerald-500/30 bg-gradient-to-br from-emerald-950/70 to-slate-950 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-300">
                      <Sparkles className="h-3.5 w-3.5" />
                      Balcony-Growable Spend Spotted
                    </div>
                    <div className="mt-1 text-2xl font-bold text-emerald-100">
                      ₹{growableWeeklySpend.toLocaleString('en-IN')}
                      <span className="text-xs font-normal text-slate-300">
                        {' '}
                        / week (~₹{growableMonthlySpend.toLocaleString('en-IN')}
                        /mo)
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400">
                      Across {growableItems.length} growable{' '}
                      {growableItems.length === 1 ? 'crop' : 'crops'} from{' '}
                      {bills.length} {bills.length === 1 ? 'bill' : 'bills'}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleSpeakSummary}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition ${
                      isSpeaking
                        ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/40'
                        : 'bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
                    }`}
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    {isSpeaking ? 'Stop' : 'Hear Summary'}
                  </button>
                </div>
              </div>

              {warnings.length > 0 && (
                <div className="rounded-xl border border-amber-500/25 bg-amber-950/30 p-2.5 text-[11px] text-amber-200 space-y-1">
                  {warnings.map((w, idx) => (
                    <div key={idx}>{w}</div>
                  ))}
                </div>
              )}

              {/* Growable Items List */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-emerald-200">
                    Growable on Your Balcony ({growableItems.length})
                  </h3>
                  <span className="text-[10px] text-slate-400">
                    Tap values to adjust
                  </span>
                </div>

                {growableItems.length === 0 ? (
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">
                    No balcony-growable greens, herbs, or fruiting veggies were
                    detected on this receipt. Add items manually below or scan a
                    sabzi bill.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {reviewedItems.map((item, idx) => {
                      if (item.cropId === null) return null;
                      return (
                        <div
                          key={`${item.cropId}-${idx}`}
                          className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-medium text-slate-100">
                              {item.cropName}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {item.frequency.replace(/_/g, ' ')}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min={0}
                              step={50}
                              value={item.weeklyGrams}
                              onChange={(e) =>
                                handleUpdateItem(idx, {
                                  weeklyGrams: Math.max(
                                    0,
                                    Number(e.target.value)
                                  ),
                                })
                              }
                              className="w-16 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-right text-xs text-slate-100"
                              aria-label={`${item.cropName} weekly grams`}
                            />
                            <span className="text-[10px] text-slate-400">g</span>

                            <span className="ml-1 text-[10px] text-slate-400">
                              ₹
                            </span>
                            <input
                              type="number"
                              min={0}
                              step={5}
                              value={item.weeklySpendInr ?? 0}
                              onChange={(e) =>
                                handleUpdateItem(idx, {
                                  weeklySpendInr: Math.max(
                                    0,
                                    Number(e.target.value)
                                  ),
                                })
                              }
                              className="w-16 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-right text-xs text-emerald-300"
                              aria-label={`${item.cropName} weekly spend`}
                            />

                            <button
                              type="button"
                              onClick={() => handleRemoveItem(idx)}
                              className="ml-1 rounded-lg p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                              aria-label={`Remove ${item.cropName}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Non-Growable Staples Found */}
              {nonGrowableItems.length > 0 && (
                <div className="space-y-1.5">
                  <h3 className="text-xs font-medium text-slate-400">
                    Other Produce Detected ({nonGrowableItems.length} · Not
                    Hydro-Growable)
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {reviewedItems.map((item, idx) => {
                      if (item.cropId !== null) return null;
                      return (
                        <span
                          key={`${item.cropName}-${idx}`}
                          className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-950/70 px-2.5 py-1 text-[11px] text-slate-400"
                        >
                          {item.cropName} ({item.weeklyGrams}g · ₹
                          {item.weeklySpendInr ?? 0}/wk)
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(idx)}
                            className="hover:text-rose-400"
                            aria-label={`Remove ${item.cropName}`}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Quick Manual Add */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3 space-y-2">
                <div className="text-[11px] font-medium text-slate-300">
                  Missed an item on a blurry bill? Add it quickly:
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={manualCropId}
                    onChange={(e) => setManualCropId(e.target.value)}
                    className="min-w-[140px] flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                  >
                    {Object.values(crops).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={50}
                    step={50}
                    value={manualGrams}
                    onChange={(e) => setManualGrams(e.target.value)}
                    placeholder="g/wk"
                    className="w-20 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
                    aria-label="Manual weekly grams"
                  />
                  <input
                    type="number"
                    min={0}
                    step={5}
                    value={manualSpend}
                    onChange={(e) => setManualSpend(e.target.value)}
                    placeholder="₹/wk"
                    className="w-20 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-emerald-300"
                    aria-label="Manual weekly spend"
                  />
                  <button
                    type="button"
                    onClick={handleAddManualItem}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-emerald-300 hover:bg-slate-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="border-t border-slate-800 bg-slate-950/80 px-5 py-3">
          {stage === 'upload' && (
            <button
              type="submit"
              form="bill-upload-form"
              disabled={bills.length === 0}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-40"
            >
              <Receipt className="h-4 w-4" />
              Scan {bills.length > 0 ? `${bills.length} ` : ''}
              {bills.length === 1 ? 'Bill' : 'Bills'} with Sarvam Vision
            </button>
          )}

          {stage === 'review' && (
            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={handleReset}
                className="rounded-xl border border-slate-700 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                Rescan
              </button>
              <button
                type="button"
                onClick={() => handleApply(true)}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-950/50 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-900/50"
              >
                <Mic className="h-3.5 w-3.5" />
                Apply & Start Voice Interview
              </button>
              <button
                type="button"
                onClick={() => handleApply(false)}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                Apply & View ₹ ROI
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
