'use client';

import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpenCheck,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  HelpCircle,
  Loader2,
  Search,
  ThumbsDown,
  ThumbsUp,
  Volume2,
} from 'lucide-react';
import type { LeafDiagnosis } from '@/types/contracts';
import { useFarmletStore } from '@/store/useFarmletStore';
import {
  playSpeech,
  prepareImageForVision,
  stopSpeaking,
} from '@/lib/clientMedia';
import {
  insertUserDiagnosis,
  rateUserDiagnosis,
} from '@/lib/supabase/persistence';

type DoctorSubTab = 'diagnose' | 'signs';
type SignCategory = 'All' | 'Leaves' | 'Roots & Water' | 'Pests & Heat';
type LeafLocationClue = 'lower_older' | 'upper_new' | 'whole_plant' | 'unsure';

const LOCATION_CLUES: { id: LeafLocationClue; label: string }[] = [
  { id: 'lower_older', label: 'Bottom / Older Leaves' },
  { id: 'upper_new', label: 'New Top Leaves' },
  { id: 'whole_plant', label: 'Whole Plant' },
  { id: 'unsure', label: 'Not Sure' },
];

interface SymptomSign {
  id: string;
  category: Exclude<SignCategory, 'All'>;
  icon: string;
  bg: string;
  title: string;
  short: string;
  whatToCheck: string;
  quickFix: string;
}

const SYMPTOM_SIGNS: SymptomSign[] = [
  {
    id: 'sign-yellow',
    category: 'Leaves',
    icon: '🟡',
    bg: 'bg-amber-50',
    title: 'Yellowing Lower Leaves',
    short: 'Nitrogen low or pH > 6.8',
    whatToCheck:
      'Look at the oldest outer leaves first. If they fade evenly from bright green to pale yellow while new center leaves stay green, nitrogen uptake is blocked.',
    quickFix:
      'Check pH strip (target 5.8–6.4) and refresh half the tank with fresh Hydro A+B mix.',
  },
  {
    id: 'sign-iron',
    category: 'Leaves',
    icon: '🌿',
    bg: 'bg-lime-50',
    title: 'Yellow New Top Leaves with Green Veins',
    short: 'Iron lockout from high pH (>6.5)',
    whatToCheck:
      'Brand-new top shoots turn bright yellow while leaf veins stay dark green and older bottom leaves look normal.',
    quickFix:
      'Lower tank pH to 5.8–6.0 using vinegar or pH-Down; mix 50% RO water if borewell water is hard.',
  },
  {
    id: 'sign-tips',
    category: 'Leaves',
    icon: '🟤',
    bg: 'bg-orange-50',
    title: 'Brown, Crispy Leaf Edges',
    short: 'Nutrient mix too strong (High EC)',
    whatToCheck:
      'Edges look scorched or papery, especially after hot sunny days when water evaporates faster than nutrients.',
    quickFix:
      'Top up 2–3 liters of plain water immediately — never add more fertilizer when tips are brown.',
  },
  {
    id: 'sign-droop',
    category: 'Pests & Heat',
    icon: '🥀',
    bg: 'bg-rose-50',
    title: 'Droopy Leaves at 2 PM',
    short: 'Summer heat pause vs. Pump off',
    whatToCheck:
      'First listen for your pump hum! If the pump is running fine and leaves perk up by 6 PM, it is normal afternoon heat pause.',
    quickFix:
      'If pump is off, check timer plug. If heat pause, drop one sealed frozen water bottle into the tank.',
  },
  {
    id: 'sign-roots',
    category: 'Roots & Water',
    icon: '🫧',
    bg: 'bg-sky-50',
    title: 'Slimy Brown Roots or Algae',
    short: 'Light leak or warm tank (>28°C)',
    whatToCheck:
      'Healthy hydroponic roots look creamy white and smell fresh. Brown/slimy roots mean the water got too warm or sunlight entered the tank.',
    quickFix:
      'Keep lid tightly closed, shade the reservoir with a light cloth, and do a fresh water swap.',
  },
  {
    id: 'sign-mildew',
    category: 'Pests & Heat',
    icon: '🤍',
    bg: 'bg-gray-100',
    title: 'White Powdery Spots on Leaves',
    short: 'Early mildew from humid stillness',
    whatToCheck:
      'Looks like faint talcum powder dusted on top of leaves, common during monsoon weeks.',
    quickFix:
      'Snip the spotted leaf cleanly and spray remaining leaves with 1/2 tsp baking soda + 1/2 tsp neem oil in 1L water at dusk.',
  },
];

export function DrSpinachPanel() {
  const {
    leafDiagnosis,
    setLeafDiagnosis,
    diagnosisHistory,
    setDiagnosisHistory,
    prependDiagnosisHistory,
    household,
    balcony,
    plans,
    lockedPlanId,
    selectedPlanId,
    crops,
    authUser,
  } = useFarmletStore();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [subTab, setSubTab] = useState<DoctorSubTab>('diagnose');
  const [previewName, setPreviewName] = useState<string | null>(null);
  const [selectedCropId, setSelectedCropId] = useState<string>('');
  const [leafLocation, setLeafLocation] =
    useState<LeafLocationClue>('lower_older');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filterCat, setFilterCat] = useState<SignCategory>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedSignId, setExpandedSignId] = useState<string>('sign-yellow');

  const activePlan =
    plans.find((p) => p.id === (lockedPlanId ?? selectedPlanId)) ?? plans[0];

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
          leafLocation,
          systemType: activePlan?.primarySystem,
          avgDailySunHours: balcony.avgDailySunHours,
        }),
      });
      const data = (await res.json()) as {
        diagnosis?: LeafDiagnosis;
        error?: string;
      };
      if (!res.ok || !data.diagnosis) {
        throw new Error(
          data.error ?? 'Leaf diagnosis failed (check SARVAM_API_KEY).'
        );
      }
      setLeafDiagnosis(data.diagnosis);

      if (authUser) {
        const saved = await insertUserDiagnosis(authUser.id, data.diagnosis);
        if (saved) prependDiagnosisHistory(saved);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Leaf diagnosis failed.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleRateHistory = async (id: string, helpful: boolean) => {
    setDiagnosisHistory(
      diagnosisHistory.map((row) =>
        row.id === id ? { ...row, helpful } : row
      )
    );
    await rateUserDiagnosis(id, helpful);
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

  const visibleSigns = SYMPTOM_SIGNS.filter((s) => {
    const matchesCat = filterCat === 'All' || s.category === filterCat;
    const q = searchQuery.trim().toLowerCase();
    const matchesQuery =
      !q ||
      s.title.toLowerCase().includes(q) ||
      s.short.toLowerCase().includes(q) ||
      s.whatToCheck.toLowerCase().includes(q) ||
      s.quickFix.toLowerCase().includes(q);
    return matchesCat && matchesQuery;
  });

  return (
    <div className="mx-auto max-w-2xl px-4 py-4 space-y-4">
      {/* Sub-tabs: Diagnose Leaf | Signs to Look For */}
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#f5f6f8] p-1">
        <button
          type="button"
          onClick={() => setSubTab('diagnose')}
          className={`min-h-[36px] rounded-lg text-xs font-bold transition ${
            subTab === 'diagnose'
              ? 'bg-white text-gray-900 shadow-2xs'
              : 'text-gray-500 hover:text-gray-800'
          }`}
        >
          Diagnose Leaf
        </button>
        <button
          type="button"
          onClick={() => setSubTab('signs')}
          className={`min-h-[36px] rounded-lg text-xs font-bold transition ${
            subTab === 'signs'
              ? 'bg-white text-gray-900 shadow-2xs'
              : 'text-gray-500 hover:text-gray-800'
          }`}
        >
          Signs to Look For
        </button>
      </div>

      {subTab === 'diagnose' ? (
        <div className="space-y-4">
          <div>
            <h2 className="text-lg font-extrabold tracking-tight text-gray-900">
              Dr. Spinach — VLM + Agronomy RAG Checkup
            </h2>
            <p className="mt-0.5 text-xs text-gray-500">
              Combines visual leaf analysis with your balcony&apos;s{' '}
              {balcony.avgDailySunHours}h sun, system setup, and food-safe
              hydroponic protocols.
            </p>
          </div>

          <select
            value={selectedCropId}
            onChange={(e) => setSelectedCropId(e.target.value)}
            className="min-h-[44px] w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-xs font-medium text-gray-800 outline-none focus:border-emerald-500"
            aria-label="Optional crop selector"
          >
            <option value="">Auto-detect crop (or pick your crop)</option>
            {Object.values(crops).map((crop) => (
              <option key={crop.id} value={crop.id}>
                {crop.name} ({crop.hindiName})
              </option>
            ))}
          </select>

          {/* 1-Tap Metadata Clue (Mobile vs Immobile Nutrient Signal) */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-gray-600">
              Where on the plant are the affected leaves?
            </div>
            <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search yellow leaves, bugs, brown tips..."
              className="h-10 w-full rounded-xl border border-gray-200 bg-white pl-8 pr-3 text-xs text-gray-900 placeholder:text-gray-400 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
              {LOCATION_CLUES.map((clue) => (
                <button
                  key={clue.id}
                  type="button"
                  onClick={() => setLeafLocation(clue.id)}
                  className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition ${
                    leafLocation === clue.id
                      ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                      : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                  }`}
                >
                  {clue.label}
                </button>
              ))}
            </div>
          </div>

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
            className="flex min-h-[82px] w-full items-center justify-center gap-2.5 rounded-2xl border-2 border-dashed border-emerald-300 bg-emerald-50/50 px-4 py-5 text-xs font-bold text-emerald-800 transition hover:bg-emerald-50 disabled:opacity-50"
          >
            {isAnalyzing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin text-emerald-600" />
                Inspecting leaf markers &amp; matching protocols...
              </>
            ) : (
              <>
                <Camera className="h-4 w-4 text-emerald-600" />
                {previewName
                  ? `Analyzed: ${previewName}`
                  : 'Capture / Upload Daylight Close-Up'}
              </>
            )}
          </button>

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
              {error}
            </div>
          )}

          {leafDiagnosis && (
            <div className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ${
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
                  {leafDiagnosis.confidenceLevel && (
                    <span className="rounded-full border border-gray-200 bg-[#f5f6f8] px-2 py-0.5 text-[10px] font-semibold capitalize text-gray-600">
                      {leafDiagnosis.confidenceLevel} confidence
                    </span>
                  )}
                </div>

                {leafDiagnosis.cropId && (
                  <span className="rounded-full bg-[#f5f6f8] px-2.5 py-0.5 text-[10px] font-semibold text-gray-600">
                    {leafDiagnosis.cropId}
                  </span>
                )}
              </div>

              <p className="text-xs font-semibold leading-relaxed text-gray-900">
                {leafDiagnosis.summary}
              </p>

              {/* Visual Markers Spotted (Explainability) */}
              {leafDiagnosis.observedMarkers &&
                leafDiagnosis.observedMarkers.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-gray-400">
                      <Eye className="h-3 w-3" />
                      What Dr. Spinach Spotted
                    </div>
                    <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search yellow leaves, bugs, brown tips..."
              className="h-10 w-full rounded-xl border border-gray-200 bg-white pl-8 pr-3 text-xs text-gray-900 placeholder:text-gray-400 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
                      {leafDiagnosis.observedMarkers.map((marker, idx) => (
                        <span
                          key={idx}
                          className="rounded-lg border border-gray-200 bg-[#f5f6f8] px-2 py-1 text-[11px] text-gray-700"
                        >
                          {marker}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

              <div className="space-y-2 rounded-xl bg-[#f5f6f8] p-3 text-xs">
                <div>
                  <span className="font-semibold text-gray-800">
                    Probable Cause:{' '}
                  </span>
                  <span className="text-gray-600">
                    {leafDiagnosis.probableCause}
                  </span>
                </div>
                <div>
                  <span className="font-semibold text-emerald-700">
                    Food-Safe Balcony Fix:{' '}
                  </span>
                  <span className="text-gray-800">
                    {leafDiagnosis.immediateAction}
                  </span>
                </div>
                {leafDiagnosis.matchedProtocolTitle && (
                  <div className="flex items-center gap-1.5 border-t border-gray-200/80 pt-2 text-[10px] font-medium text-gray-500">
                    <BookOpenCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    <span>
                      Grounded in RAG Protocol:{' '}
                      <strong className="text-gray-700">
                        {leafDiagnosis.matchedProtocolTitle}
                      </strong>
                    </span>
                  </div>
                )}
              </div>

              {leafDiagnosis.followUpQuestion && (
                <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50/70 p-3 text-xs text-sky-900">
                  <HelpCircle className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />
                  <div>
                    <span className="font-bold">Quick Double-Check: </span>
                    {leafDiagnosis.followUpQuestion}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handleSpeak}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-4 py-1.5 text-xs font-bold text-emerald-700 transition hover:bg-emerald-100"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  {isSpeaking ? 'Stop Audio' : 'Hear Remedy (Bulbul)'}
                </button>

                {leafDiagnosis.followUpDays && (
                  <span className="text-[11px] font-medium text-gray-400">
                    Recheck in {leafDiagnosis.followUpDays} days
                  </span>
                )}
              </div>
            </div>
          )}

          {diagnosisHistory.length > 0 && (
            <div className="space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-gray-400">
                Saved Checkup History · Did the fix work?
              </div>
              {diagnosisHistory.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold text-gray-900">
                      {item.crop_id ?? 'Plant'} —{' '}
                      {item.status.replace(/_/g, ' ')}
                    </div>
                    <div className="truncate text-[11px] text-gray-500">
                      {item.matched_protocol ?? item.summary}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleRateHistory(item.id, true)}
                      className={`rounded-lg p-1.5 transition ${
                        item.helpful === true
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'text-gray-400 hover:bg-gray-100 hover:text-gray-700'
                      }`}
                      aria-label="Fix worked"
                      title="Fix worked"
                    >
                      <ThumbsUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRateHistory(item.id, false)}
                      className={`rounded-lg p-1.5 transition ${
                        item.helpful === false
                          ? 'bg-rose-100 text-rose-700'
                          : 'text-gray-400 hover:bg-gray-100 hover:text-gray-700'
                      }`}
                      aria-label="Fix did not work"
                      title="Fix did not work"
                    >
                      <ThumbsDown className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <h2 className="text-lg font-extrabold tracking-tight text-gray-900">
              Signs to Look For
            </h2>
            <p className="mt-0.5 text-xs text-gray-500">
              Spot early plant signals in 10 seconds before they hurt your
              harvest.
            </p>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search yellow leaves, bugs, brown tips..."
              className="h-10 w-full rounded-xl border border-gray-200 bg-white pl-8 pr-3 text-xs text-gray-900 placeholder:text-gray-400 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              ['All', 'Leaves', 'Roots & Water', 'Pests & Heat'] as const
            ).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setFilterCat(cat)}
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                  filterCat === cat
                    ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                    : 'border-gray-200 bg-white text-gray-600'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="space-y-2.5">
            {visibleSigns.map((sign) => {
              const expanded = expandedSignId === sign.id;
              return (
                <div
                  key={sign.id}
                  className="rounded-2xl border border-gray-200 bg-white p-4 transition"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedSignId(expanded ? '' : sign.id)
                    }
                    className="flex w-full items-center gap-3 text-left"
                  >
                    <div
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-lg ${sign.bg}`}
                    >
                      {sign.icon}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-bold text-gray-900">
                        {sign.title}
                      </div>
                      <div className="text-xs text-gray-500">{sign.short}</div>
                    </div>
                    {expanded ? (
                      <ChevronDown className="h-4 w-4 text-gray-400" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-gray-400" />
                    )}
                  </button>

                  {expanded && (
                    <div className="mt-3 space-y-2.5 border-t border-gray-100 pt-3 text-xs leading-relaxed text-gray-700">
                      <div>
                        <strong className="text-gray-900">
                          What to check:{' '}
                        </strong>
                        {sign.whatToCheck}
                      </div>
                      <div>
                        <strong className="text-emerald-700">
                          Quick fix:{' '}
                        </strong>
                        {sign.quickFix}
                      </div>
                      <button
                        type="button"
                        onClick={() => setSubTab('diagnose')}
                        className="mt-1 flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                      >
                        <Camera className="h-3.5 w-3.5" />
                        Spot this on your plant? Snap a Photo
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
