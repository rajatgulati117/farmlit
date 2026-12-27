'use client';

import React, { useEffect } from 'react';
import dynamic from 'next/dynamic';
import {
  Box,
  CalendarCheck,
  Camera,
  LogOut,
  Mic,
  Receipt,
  Sparkles,
  Sprout,
  Stethoscope,
  User,
} from 'lucide-react';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { useFarmletStore, type MainTab } from '@/store/useFarmletStore';
import { SupabaseSessionSync } from '@/components/auth/SupabaseSessionSync';
import { StudioColdStart } from '@/components/studio/StudioColdStart';
import { LockedStudioHome } from '@/components/studio/LockedStudioHome';
import { SceneHUD } from '@/components/three/SceneHUD';
import { ConceptRenderView } from '@/components/three/ConceptRenderView';
import { PlansPanel } from '@/components/dashboard/PlansPanel';
import { RoiTracker } from '@/components/dashboard/RoiTracker';
import { CarrotCoachPanel } from '@/components/coach/CarrotCoachPanel';
import { DrSpinachPanel } from '@/components/coach/DrSpinachPanel';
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

const NAV_TABS: {
  id: MainTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'studio', label: 'Studio', icon: Box },
  { id: 'coach', label: 'Carrot Coach', icon: CalendarCheck },
  { id: 'doctor', label: 'Dr. Spinach', icon: Stethoscope },
];

export default function HomePage() {
  const {
    balcony,
    household,
    crops,
    plans,
    selectedPlanId,
    lockedPlanId,
    xrayMode,
    showSunHeatmap,
    showHazardZones,
    sunHourOfDay,
    cameraPreset,
    cameraRequestNonce,
    setInspectedItem,
    studioViewMode,
    setStudioViewMode,
    mainTab,
    setMainTab,
    studioPhase,
    setStudioPhase,
    setActiveModal,
    authUser,
  } = useFarmletStore();

  const activePlanId =
    studioPhase === 'locked' && lockedPlanId ? lockedPlanId : selectedPlanId;
  const selectedPlan =
    plans.find((p) => p.id === activePlanId) ?? plans[0];

  useEffect(() => {
    void useFarmletStore.persist.rehydrate();
  }, []);

  const handleSignOut = async () => {
    const supabase = getSupabaseBrowserClient();
    if (supabase) {
      await supabase.auth.signOut();
    }
    setStudioPhase('welcome');
    setMainTab('studio');
  };

  const isColdStart =
    studioPhase === 'welcome' ||
    studioPhase === 'voice' ||
    studioPhase === 'signin' ||
    studioPhase === 'bill' ||
    studioPhase === 'balcony';

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-white text-gray-900">
      <SupabaseSessionSync />

      {/* Crisp Minimalist Light Header */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-gray-200/80 bg-white/95 px-4 py-2.5 backdrop-blur-md lg:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-50 ring-1 ring-emerald-600/15">
            <Sprout className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-extrabold tracking-tight text-gray-900">
                Farmlit
              </h1>
              {!isColdStart && (
                <span className="truncate rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-semibold text-gray-600">
                  {balcony.dimensionsFt.length}×{balcony.dimensionsFt.width} ft ·{' '}
                  {balcony.compassDirection}
                </span>
              )}
            </div>
            <p className="hidden text-[11px] text-gray-500 sm:block">
              {studioPhase === 'locked'
                ? 'Active Balcony Micro-Farmlet'
                : 'Your Balcony Agro-Engineer'}
            </p>
          </div>
        </div>

        {/* Desktop 3-Tab Segmented Navigation */}
        <nav className="hidden items-center gap-1 rounded-full border border-gray-200 bg-[#f5f6f8] p-1 lg:flex">
          {NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = mainTab === tab.id;
            const showCoachDot = tab.id === 'coach' && Boolean(lockedPlanId);
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMainTab(tab.id)}
                className={`relative inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-bold transition ${
                  active
                    ? 'bg-white text-emerald-700 shadow-2xs'
                    : 'text-gray-500 hover:text-gray-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
                {showCoachDot && (
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Right Actions: Quick Intake (post cold-start) + Auth Pill */}
        <div className="flex shrink-0 items-center gap-1.5">
          {!isColdStart && (
            <>
              <button
                type="button"
                onClick={() => setActiveModal('voice')}
                className="inline-flex h-8 items-center gap-1 rounded-full border border-gray-200 bg-white px-2.5 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                title="Voice Interview"
              >
                <Mic className="h-3.5 w-3.5 text-emerald-600" />
                <span className="hidden sm:inline">Voice</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveModal('balcony')}
                className="inline-flex h-8 items-center gap-1 rounded-full border border-gray-200 bg-white px-2.5 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                title="Rescan Balcony"
              >
                <Camera className="h-3.5 w-3.5 text-sky-600" />
              </button>
              <button
                type="button"
                onClick={() => setActiveModal('bill')}
                className="inline-flex h-8 items-center gap-1 rounded-full border border-gray-200 bg-white px-2.5 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                title="Scan Bill"
              >
                <Receipt className="h-3.5 w-3.5 text-amber-600" />
              </button>
            </>
          )}

          {authUser ? (
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
              title={`Signed in as ${authUser.email ?? authUser.name} — Click to sign out`}
            >
              <User className="h-3.5 w-3.5" />
              <span className="max-w-[76px] truncate">
                {authUser.name ?? 'Account'}
              </span>
              <LogOut className="h-3 w-3 text-emerald-600" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setMainTab('studio');
                setStudioPhase('signin');
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 text-xs font-semibold text-gray-700 hover:bg-gray-50"
            >
              Sign in
            </button>
          )}
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* TAB 1: STUDIO */}
        {mainTab === 'studio' &&
          (isColdStart ? (
            <div className="min-h-0 flex-1 overflow-y-auto bg-white">
              <StudioColdStart />
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
              {/* 3D CAD / Example Viewport */}
              <section className="relative h-[340px] shrink-0 bg-[#f5f6f8] sm:h-[400px] lg:h-full lg:flex-1 lg:border-r lg:border-gray-200/80">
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

              {/* Right Panel: Plans + Ask AI (before lock) OR Active Studio Home + ROI (after lock) */}
              <aside className="min-h-0 flex-1 bg-[#f5f6f8]/60 p-4 lg:w-[440px] lg:flex-none lg:overflow-y-auto xl:w-[470px]">
                {studioPhase === 'plans' ? (
                  <PlansPanel />
                ) : (
                  <div className="space-y-6">
                    <LockedStudioHome />
                    <RoiTracker />
                  </div>
                )}
              </aside>
            </div>
          ))}

        {/* TAB 2: CARROT COACH */}
        {mainTab === 'coach' && (
          <div className="min-h-0 flex-1 overflow-y-auto bg-[#f5f6f8]/50">
            <CarrotCoachPanel />
          </div>
        )}

        {/* TAB 3: DR. SPINACH */}
        {mainTab === 'doctor' && (
          <div className="min-h-0 flex-1 overflow-y-auto bg-[#f5f6f8]/50">
            <DrSpinachPanel />
          </div>
        )}
      </main>

      {/* Mobile 3-Tab Bottom Navigation Bar */}
      <nav className="pb-safe grid shrink-0 grid-cols-3 border-t border-gray-200/90 bg-white/95 px-2 pt-1.5 backdrop-blur-lg lg:hidden">
        {NAV_TABS.map((item) => {
          const Icon = item.icon;
          const active = mainTab === item.id;
          const showDot = item.id === 'coach' && Boolean(lockedPlanId);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setMainTab(item.id)}
              className={`relative flex min-h-[50px] flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-bold transition ${
                active ? 'text-emerald-700' : 'text-gray-400 hover:text-gray-700'
              }`}
            >
              <div
                className={`relative flex h-7 w-12 items-center justify-center rounded-full transition ${
                  active ? 'bg-emerald-50' : ''
                }`}
              >
                <Icon className="h-4 w-4" />
                {showDot && (
                  <span className="absolute right-2.5 top-1 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-white" />
                )}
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
