'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Sprout,
  Mic,
  Camera,
  Receipt,
  Layers,
  ClipboardList,
  IndianRupee,
  HeartHandshake,
  CalendarCheck,
  Stethoscope,
  RotateCcw,
  Box,
  Sparkles,
} from 'lucide-react';
import {
  useFarmletStore,
  type ActiveTab,
  type MobileSection,
} from '@/store/useFarmletStore';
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
      <div className="flex h-full w-full items-center justify-center bg-[#f5f6f8] text-xs font-medium text-gray-500">
        Loading 3D Studio...
      </div>
    ),
  }
);

const DESKTOP_TABS: {
  id: ActiveTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'plans', label: 'Plans', icon: Layers },
  { id: 'roi', label: '₹ ROI', icon: IndianRupee },
  { id: 'bom', label: 'BOM', icon: ClipboardList },
  { id: 'coach', label: 'Coach', icon: CalendarCheck },
  { id: 'doctor', label: 'Leaf Dr', icon: Stethoscope },
];

const MOBILE_NAV: {
  id: MobileSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'studio', label: 'Studio', icon: Box },
  { id: 'plans', label: 'Plans', icon: Layers },
  { id: 'roi', label: '₹ ROI', icon: IndianRupee },
  { id: 'bom', label: 'BOM', icon: ClipboardList },
  { id: 'care', label: 'Care', icon: HeartHandshake },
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
    mobileSection,
    setMobileSection,
    setActiveModal,
    isDemoMode,
    resetToDemo,
  } = useFarmletStore();

  const [mobileCareSubTab, setMobileCareSubTab] = useState<'coach' | 'doctor'>(
    'coach'
  );

  const selectedPlan = plans.find((p) => p.id === selectedPlanId) ?? plans[0];

  useEffect(() => {
    void useFarmletStore.persist.rehydrate();
  }, []);

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-white text-gray-900">
      {/* Crisp Minimalist Light Header */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-gray-200/80 bg-white/95 px-3.5 py-2.5 backdrop-blur-md lg:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-50 ring-1 ring-emerald-600/15">
            <Sprout className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-bold tracking-tight text-gray-900">
                Farmlit
              </h1>
              <span className="truncate rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-medium text-gray-600">
                {isDemoMode ? 'Bengaluru SE' : 'Custom Plan'}
              </span>
              {!isDemoMode && (
                <button
                  type="button"
                  onClick={resetToDemo}
                  className="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-white px-2 py-0.5 text-[10px] font-medium text-gray-600 hover:bg-gray-50"
                  title="Reset to Demo Preset"
                >
                  <RotateCcw className="h-2.5 w-2.5" />
                  Demo
                </button>
              )}
            </div>
            <p className="hidden text-[11px] text-gray-500 sm:block tabular-nums">
              Family of {household.householdSize} · Budget Cap ₹
              {household.monthlyBudgetCapInr.toLocaleString('en-IN')}
            </p>
          </div>
        </div>

        {/* Crisp Light Intake Pills */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveModal('voice')}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-emerald-600 px-3 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 active:scale-[0.98]"
          >
            <Mic className="h-3.5 w-3.5" />
            <span>Voice</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveModal('balcony')}
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 text-xs font-medium text-gray-700 shadow-xs transition hover:bg-gray-50 active:scale-[0.98]"
          >
            <Camera className="h-3.5 w-3.5 text-emerald-600" />
            <span className="hidden sm:inline">Balcony</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveModal('bill')}
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 text-xs font-medium text-gray-700 shadow-xs transition hover:bg-gray-50 active:scale-[0.98]"
          >
            <Receipt className="h-3.5 w-3.5 text-amber-600" />
            <span className="hidden sm:inline">Bill</span>
          </button>
        </div>
      </header>

      {/* Main Workspace: Mobile Single-Focus View + Desktop Split-Screen */}
      <main className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Studio Viewport (Full height on Mobile when 'studio' active; Left pane on Desktop) */}
        <section
          className={`relative min-h-0 flex-1 bg-[#f5f6f8] lg:block lg:border-r lg:border-gray-200/80 ${
            mobileSection === 'studio' ? 'block' : 'hidden'
          }`}
        >
          {/* Top-Center Mode Switcher: 3D CAD vs example picture */}
          <div className="pointer-events-none absolute inset-x-0 top-3.5 z-30 flex justify-center">
            <div className="pointer-events-auto inline-flex items-center gap-0.5 rounded-full border border-gray-200/90 bg-white/85 p-1 shadow-sm backdrop-blur-xl">
              <button
                type="button"
                onClick={() => setStudioViewMode('3d')}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-[11px] font-semibold transition ${
                  studioViewMode === '3d'
                    ? 'bg-gray-900 text-white shadow-xs'
                    : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                <Box className="h-3 w-3" />
                3D CAD
              </button>
              <button
                type="button"
                onClick={() => setStudioViewMode('render')}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-[11px] font-semibold transition ${
                  studioViewMode === 'render'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                <Sparkles className="h-3 w-3" />
                Example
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
                <div className="flex h-full w-full items-center justify-center bg-[#f5f6f8] text-xs text-gray-500">
                  No plan fits the current constraints.
                </div>
              )}
            </>
          )}
        </section>

        {/* Right Panel on Desktop / Full Screen Section on Mobile */}
        <aside
          className={`min-h-0 flex-1 flex-col bg-white lg:flex lg:w-[430px] lg:flex-none xl:w-[460px] ${
            mobileSection === 'studio' ? 'hidden' : 'flex'
          }`}
        >
          {/* Desktop Segmented Tab Bar */}
          <nav className="hidden shrink-0 grid-cols-5 gap-1 border-b border-gray-200/80 bg-[#f5f6f8] p-1.5 lg:grid">
            {DESKTOP_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex flex-col items-center justify-center gap-1 rounded-xl py-1.5 text-[11px] font-medium transition ${
                    active
                      ? 'bg-white text-emerald-700 shadow-xs ring-1 ring-gray-200/80'
                      : 'text-gray-500 hover:text-gray-800'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Mobile Care Sub-Tab Switcher (Coach | Leaf Dr) */}
          {mobileSection === 'care' && (
            <div className="shrink-0 border-b border-gray-200/80 bg-white px-4 py-2.5 lg:hidden">
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#f5f6f8] p-1">
                <button
                  type="button"
                  onClick={() => setMobileCareSubTab('coach')}
                  className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                    mobileCareSubTab === 'coach'
                      ? 'bg-white text-gray-900 shadow-xs'
                      : 'text-gray-500'
                  }`}
                >
                  Care Coach
                </button>
                <button
                  type="button"
                  onClick={() => setMobileCareSubTab('doctor')}
                  className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                    mobileCareSubTab === 'doctor'
                      ? 'bg-white text-gray-900 shadow-xs'
                      : 'text-gray-500'
                  }`}
                >
                  Leaf Doctor
                </button>
              </div>
            </div>
          )}

          {/* Panel Content */}
          <div className="min-h-0 flex-1 overflow-y-auto bg-[#f5f6f8]/60 p-4">
            {/* Desktop renders activeTab; Mobile renders mobileSection */}
            <div className="hidden lg:block">
              {activeTab === 'plans' && <PlansPanel />}
              {activeTab === 'roi' && <RoiTracker />}
              {activeTab === 'bom' && <BomChecklist />}
              {activeTab === 'coach' && <CareCoachPanel />}
              {activeTab === 'doctor' && <LeafDoctorPanel />}
            </div>

            <div className="lg:hidden">
              {mobileSection === 'plans' && <PlansPanel />}
              {mobileSection === 'roi' && <RoiTracker />}
              {mobileSection === 'bom' && <BomChecklist />}
              {mobileSection === 'care' &&
                (mobileCareSubTab === 'coach' ? (
                  <CareCoachPanel />
                ) : (
                  <LeafDoctorPanel />
                ))}
            </div>
          </div>
        </aside>
      </main>

      {/* Native Mobile Bottom Navigation Bar */}
      <nav className="pb-safe grid shrink-0 grid-cols-5 border-t border-gray-200/90 bg-white/95 px-1 pt-1.5 backdrop-blur-lg lg:hidden">
        {MOBILE_NAV.map((item) => {
          const Icon = item.icon;
          const active = mobileSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setMobileSection(item.id)}
              className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-semibold transition ${
                active ? 'text-emerald-700' : 'text-gray-400 hover:text-gray-700'
              }`}
            >
              <div
                className={`flex h-7 w-12 items-center justify-center rounded-full transition ${
                  active ? 'bg-emerald-50' : ''
                }`}
              >
                <Icon className="h-4 w-4" />
              </div>
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Light Bottom-Sheet Intake Modals */}
      <VoiceInterviewModal />
      <BalconyScanModal />
      <BillScanModal />
    </div>
  );
}
