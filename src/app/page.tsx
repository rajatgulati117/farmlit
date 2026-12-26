'use client';

import React, { useEffect } from 'react';
import dynamic from 'next/dynamic';
import {
  Sprout,
  Mic,
  Camera,
  Receipt,
  Layers,
  ClipboardList,
  IndianRupee,
  CalendarCheck,
  Stethoscope,
  RotateCcw,
  Box,
  Sparkles,
} from 'lucide-react';
import { useFarmletStore, type ActiveTab } from '@/store/useFarmletStore';
import { SceneHUD } from '@/components/three/SceneHUD';
import { ConceptRenderView } from '@/components/three/ConceptRenderView';
import { PlansPanel } from '@/components/dashboard/PlansPanel';
import { BomChecklist } from '@/components/dashboard/BomChecklist';
import { RoiTracker } from '@/components/dashboard/RoiTracker';
import { CareCoachPanel } from '@/components/coach/CareCoachPanel';
import { LeafDoctorPanel } from '@/components/coach/LeafDoctorPanel';
import { VoiceInterviewModal } from '@/components/intake/VoiceInterviewModal';
import { BalconyScanModal } from '@/components/intake/BalconyScanModal';
import { BillScanModal } from '@/components/intake/BillScanModal';

const BalconyScene = dynamic(
  () => import('@/components/three/BalconyScene').then((m) => m.BalconyScene),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full items-center justify-center bg-[#08110d] text-xs text-emerald-300">
        Loading 3D Balcony Studio...
      </div>
    ),
  }
);

const TABS: {
  id: ActiveTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'plans', label: 'Plans', icon: Layers },
  { id: 'bom', label: 'BOM', icon: ClipboardList },
  { id: 'roi', label: '₹ ROI', icon: IndianRupee },
  { id: 'coach', label: 'Coach', icon: CalendarCheck },
  { id: 'doctor', label: 'Leaf Dr', icon: Stethoscope },
];

export default function HomePage() {
  const {
    balcony,
    household,
    crops,
    plans,
    selectedPlanId,
    xrayMode,
    showSunHeatmap,
    showHazardZones,
    sunHourOfDay,
    cameraPreset,
    cameraRequestNonce,
    setInspectedItem,
    studioViewMode,
    setStudioViewMode,
    activeTab,
    setActiveTab,
    setActiveModal,
    isDemoMode,
    resetToDemo,
  } = useFarmletStore();

  const selectedPlan = plans.find((p) => p.id === selectedPlanId) ?? plans[0];

  useEffect(() => {
    void useFarmletStore.persist.rehydrate();
  }, []);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#0b1410] text-emerald-50">
      {/* Top Bar */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-emerald-500/15 bg-slate-950/80 px-4 py-2.5 backdrop-blur">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/20 ring-1 ring-emerald-400/40">
            <Sprout className="h-4 w-4 text-emerald-400" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-bold tracking-tight text-emerald-50">
                Farmlit
              </h1>
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                {isDemoMode ? 'Demo Mode · Bengaluru SE' : 'Live Custom Plan'}
              </span>
              {!isDemoMode && (
                <button
                  type="button"
                  onClick={resetToDemo}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-700 px-2 py-0.5 text-[10px] text-slate-300 hover:border-emerald-500/40"
                  title="Reset to Demo Preset"
                >
                  <RotateCcw className="h-2.5 w-2.5" />
                  Demo
                </button>
              )}
            </div>
            <p className="text-[11px] text-slate-400">
              Family of {household.householdSize} · Budget Cap ₹
              {household.monthlyBudgetCapInr.toLocaleString('en-IN')}
            </p>
          </div>
        </div>

        {/* Intake Action Triggers */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveModal('voice')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/25"
          >
            <Mic className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Voice Interview</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveModal('balcony')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-emerald-500/40"
          >
            <Camera className="h-3.5 w-3.5 text-sky-400" />
            <span className="hidden sm:inline">Scan Balcony</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveModal('bill')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-emerald-500/40"
          >
            <Receipt className="h-3.5 w-3.5 text-amber-400" />
            <span className="hidden sm:inline">Scan Bill</span>
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <main className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Left/Top: 3D Balcony Studio + AI Studio Render */}
        <section className="relative h-[44vh] w-full shrink-0 border-b border-emerald-500/15 lg:h-full lg:flex-1 lg:border-b-0 lg:border-r">
          {/* Top-Center Mode Switcher: 3D CAD Studio vs AI Studio Render */}
          <div className="pointer-events-none absolute inset-x-0 top-3.5 z-30 flex justify-center">
            <div className="pointer-events-auto inline-flex items-center gap-1 rounded-full border border-white/20 bg-slate-950/75 p-1 shadow-xl backdrop-blur-xl">
              <button
                type="button"
                onClick={() => setStudioViewMode('3d')}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                  studioViewMode === '3d'
                    ? 'bg-white text-stone-900 shadow-sm'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Box className="h-3 w-3" />
                3D CAD
              </button>
              <button
                type="button"
                onClick={() => setStudioViewMode('render')}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                  studioViewMode === 'render'
                    ? 'bg-emerald-400 text-slate-950 shadow-sm'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Sparkles className="h-3 w-3" />
                AI Render
              </button>
            </div>
          </div>

          {studioViewMode === 'render' ? (
            <ConceptRenderView />
          ) : (
            <>
              <SceneHUD />
              {selectedPlan ? (
                <BalconyScene
                  balcony={balcony}
                  plan={selectedPlan}
                  crops={crops}
                  xrayMode={xrayMode}
                  showSunHeatmap={showSunHeatmap}
                  showHazardZones={showHazardZones}
                  sunHourOfDay={sunHourOfDay}
                  cameraPreset={cameraPreset}
                  cameraRequestNonce={cameraRequestNonce}
                  onInspect={setInspectedItem}
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-[#08110d] text-xs text-slate-400">
                  No plan fits the current constraints.
                </div>
              )}
            </>
          )}
        </section>

        {/* Right/Bottom: Dashboard & Coach Panel */}
        <aside className="flex min-h-0 w-full flex-1 flex-col bg-slate-950/40 lg:w-[420px] lg:flex-none xl:w-[460px]">
          <nav className="grid shrink-0 grid-cols-5 gap-1 border-b border-emerald-500/15 bg-slate-950/70 p-1.5">
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex flex-col items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-medium transition ${
                    active
                      ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                      : 'text-slate-400 hover:bg-slate-900 hover:text-slate-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {activeTab === 'plans' && <PlansPanel />}
            {activeTab === 'bom' && <BomChecklist />}
            {activeTab === 'roi' && <RoiTracker />}
            {activeTab === 'coach' && <CareCoachPanel />}
            {activeTab === 'doctor' && <LeafDoctorPanel />}
          </div>
        </aside>
      </main>

      {/* Intake Modals */}
      <VoiceInterviewModal />
      <BalconyScanModal />
      <BillScanModal />
    </div>
  );
}
