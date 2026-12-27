'use client';

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type {
  BalconyProfile,
  CareSchedule,
  CropSpec,
  FarmletPlan,
  HouseholdConsumeProfile,
  LeafDiagnosis,
  ProduceConsumptionItem,
} from '@/types/contracts';
import {
  MOCK_BALCONY_PROFILE,
  MOCK_HOUSEHOLD_PROFILE,
  MOCK_LEAF_DIAGNOSIS,
} from '@/types/fixtures';
import { CROPS } from '@/data/crops';
import {
  designFarmlet,
  generateCareSchedule,
  type DesignConstraints,
  type FarmletDesign,
} from '@/planner';
import type {
  OnboardingStep,
  PersistedDiagnosisRow,
  PersistedFarmletRow,
} from '@/lib/supabase/persistence';

export type MainTab = 'studio' | 'coach' | 'doctor';
export type StudioPhase =
  | 'welcome'
  | 'voice'
  | 'signin'
  | 'bill'
  | 'balcony'
  | 'plans'
  | 'locked';

// Legacy aliases kept for compatibility with untouched components
export type ActiveTab = 'plans' | 'bom' | 'roi' | 'coach' | 'doctor';
export type MobileSection = 'studio' | 'plans' | 'roi' | 'bom' | 'care';
export type ActiveModal = 'voice' | 'balcony' | 'bill' | null;
export type CameraPreset = 'inside' | 'iso' | 'blueprint' | 'plumbing' | 'eye';
export type StudioViewMode = '3d' | 'render';

export interface AuthUserSummary {
  id: string;
  email: string | null;
  name: string | null;
}

export interface InspectedItem {
  kind: 'pod' | 'structure' | 'obstacle';
  title: string;
  subtitle: string;
  stats: { label: string; value: string }[];
  note?: string;
}

function buildSchedules(
  plans: FarmletPlan[],
  language: HouseholdConsumeProfile['preferredLanguage']
): Partial<Record<FarmletPlan['id'], CareSchedule>> {
  const schedules: Partial<Record<FarmletPlan['id'], CareSchedule>> = {};
  for (const plan of plans) {
    schedules[plan.id] = generateCareSchedule(plan, language);
  }
  return schedules;
}

const initialDesign = designFarmlet(MOCK_BALCONY_PROFILE, MOCK_HOUSEHOLD_PROFILE);
const initialPlans = initialDesign.plans;
const initialSchedules = buildSchedules(
  initialPlans,
  MOCK_HOUSEHOLD_PROFILE.preferredLanguage
);
const defaultPlanId = initialPlans[0]?.id ?? 'vertical_tower';

interface FarmletState {
  // Core domain state
  balcony: BalconyProfile;
  household: HouseholdConsumeProfile;
  crops: Record<string, CropSpec>;
  plans: FarmletPlan[];
  designStatus: FarmletDesign['status'];
  designMessage: string | null;
  designConstraints: DesignConstraints;
  previousConstraints: DesignConstraints | null;
  selectedPlanId: FarmletPlan['id'];
  lockedPlanId: FarmletPlan['id'] | null;
  careSchedules: Partial<Record<FarmletPlan['id'], CareSchedule>>;
  completedTaskIds: string[];
  checkedBomKeys: string[];
  completedLessonIds: string[];
  leafDiagnosis: LeafDiagnosis | null;
  diagnosisHistory: PersistedDiagnosisRow[];
  isDemoMode: boolean;

  // Auth & Cloud Sync state
  authUser: AuthUserSummary | null;
  isAuthReady: boolean;

  // New 3-Tab + Cold Start Navigation
  mainTab: MainTab;
  studioPhase: StudioPhase;
  voiceCompleted: boolean;
  billCompleted: boolean;
  balconyCompleted: boolean;

  // 3D viewport toggles (consumed by untouched src/components/three/)
  xrayMode: boolean;
  showSunHeatmap: boolean;
  showHazardZones: boolean;
  showLabels: boolean;
  sunHourOfDay: number;
  cameraPreset: CameraPreset;
  cameraRequestNonce: number;
  inspectedItem: InspectedItem | null;
  studioViewMode: StudioViewMode;
  uploadedBalconyPhoto: string | null;

  // Legacy UI fields
  activeTab: ActiveTab;
  mobileSection: MobileSection;
  activeModal: ActiveModal;
  isVoiceActive: boolean;

  // Actions
  setMainTab: (tab: MainTab) => void;
  setStudioPhase: (phase: StudioPhase) => void;
  setAuthUser: (user: AuthUserSummary | null) => void;
  setAuthReady: (ready: boolean) => void;
  markVoiceCompleted: () => void;
  markBillCompleted: () => void;
  markBalconyCompleted: () => void;
  lockCurrentPlan: () => void;
  unlockForRedesign: () => void;

  setSelectedPlanId: (id: FarmletPlan['id']) => void;
  setActiveTab: (tab: ActiveTab) => void;
  setMobileSection: (section: MobileSection) => void;
  setActiveModal: (modal: ActiveModal) => void;
  toggleXrayMode: () => void;
  toggleSunHeatmap: () => void;
  toggleHazardZones: () => void;
  toggleLabels: () => void;
  setSunHourOfDay: (hour: number) => void;
  setCameraPreset: (preset: CameraPreset) => void;
  setInspectedItem: (item: InspectedItem | null) => void;
  setStudioViewMode: (mode: StudioViewMode) => void;
  setUploadedBalconyPhoto: (dataUrl: string | null) => void;
  toggleTaskCompleted: (taskId: string) => void;
  toggleBomChecked: (key: string) => void;
  toggleLessonCompleted: (lessonId: string) => void;

  setBalcony: (balcony: BalconyProfile) => void;
  setHousehold: (household: HouseholdConsumeProfile) => void;
  mergeHouseholdProfile: (partial: Partial<HouseholdConsumeProfile>) => void;
  mergeBillItems: (items: ProduceConsumptionItem[]) => void;

  applyRedesign: (constraints: DesignConstraints, design: FarmletDesign) => void;
  undoRedesign: () => void;
  clearRedesign: () => void;

  setLeafDiagnosis: (diagnosis: LeafDiagnosis | null) => void;
  setDiagnosisHistory: (history: PersistedDiagnosisRow[]) => void;
  prependDiagnosisHistory: (row: PersistedDiagnosisRow) => void;
  setVoiceActive: (active: boolean) => void;
  hydrateFromCloud: (
    row: PersistedFarmletRow,
    history: PersistedDiagnosisRow[]
  ) => void;
  resetToColdStart: () => void;
  resetToDemo: () => void;
}

export const useFarmletStore = create<FarmletState>()(
  persist(
    (set) => ({
      balcony: MOCK_BALCONY_PROFILE,
      household: MOCK_HOUSEHOLD_PROFILE,
      crops: CROPS,
      plans: initialPlans,
      designStatus: initialDesign.status,
      designMessage: initialDesign.message ?? null,
      designConstraints: {},
      previousConstraints: null,
      selectedPlanId: defaultPlanId,
      lockedPlanId: null,
      careSchedules: initialSchedules,
      completedTaskIds: [],
      checkedBomKeys: [],
      completedLessonIds: [],
      leafDiagnosis: MOCK_LEAF_DIAGNOSIS,
      diagnosisHistory: [],
      isDemoMode: true,

      authUser: null,
      isAuthReady: false,

      mainTab: 'studio',
      studioPhase: 'welcome',
      voiceCompleted: false,
      billCompleted: false,
      balconyCompleted: false,

      xrayMode: false,
      showSunHeatmap: false,
      showHazardZones: true,
      showLabels: false,
      sunHourOfDay: 8,
      cameraPreset: 'inside',
      cameraRequestNonce: 0,
      inspectedItem: null,
      studioViewMode: '3d',
      uploadedBalconyPhoto: null,

      activeTab: 'plans',
      mobileSection: 'studio',
      activeModal: null,
      isVoiceActive: false,

      setMainTab: (mainTab) => set({ mainTab }),
      setStudioPhase: (studioPhase) => set({ studioPhase }),
      setAuthUser: (authUser) => set({ authUser }),
      setAuthReady: (isAuthReady) => set({ isAuthReady }),
      markVoiceCompleted: () => set({ voiceCompleted: true }),
      markBillCompleted: () => set({ billCompleted: true }),
      markBalconyCompleted: () => set({ balconyCompleted: true }),

      lockCurrentPlan: () =>
        set((s) => ({
          lockedPlanId: s.selectedPlanId,
          studioPhase: 'locked',
          mainTab: 'studio',
        })),

      unlockForRedesign: () =>
        set({
          studioPhase: 'plans',
          mainTab: 'studio',
        }),

      setSelectedPlanId: (id) =>
        set({ selectedPlanId: id, inspectedItem: null }),
      setActiveTab: (tab) => set({ activeTab: tab }),
      setMobileSection: (mobileSection) => set({ mobileSection }),
      setActiveModal: (activeModal) => set({ activeModal }),
      toggleXrayMode: () => set((s) => ({ xrayMode: !s.xrayMode })),
      toggleSunHeatmap: () =>
        set((s) => ({ showSunHeatmap: !s.showSunHeatmap })),
      toggleHazardZones: () =>
        set((s) => ({ showHazardZones: !s.showHazardZones })),
      toggleLabels: () => set((s) => ({ showLabels: !s.showLabels })),
      setSunHourOfDay: (hour) => set({ sunHourOfDay: hour }),
      setCameraPreset: (cameraPreset) =>
        set((s) => ({
          cameraPreset,
          cameraRequestNonce: s.cameraRequestNonce + 1,
        })),
      setInspectedItem: (inspectedItem) => set({ inspectedItem }),
      setStudioViewMode: (studioViewMode) => set({ studioViewMode }),
      setUploadedBalconyPhoto: (uploadedBalconyPhoto) =>
        set({ uploadedBalconyPhoto }),

      toggleTaskCompleted: (taskId) =>
        set((s) => ({
          completedTaskIds: s.completedTaskIds.includes(taskId)
            ? s.completedTaskIds.filter((id) => id !== taskId)
            : [...s.completedTaskIds, taskId],
        })),

      toggleBomChecked: (key) =>
        set((s) => ({
          checkedBomKeys: s.checkedBomKeys.includes(key)
            ? s.checkedBomKeys.filter((k) => k !== key)
            : [...s.checkedBomKeys, key],
        })),

      toggleLessonCompleted: (lessonId) =>
        set((s) => ({
          completedLessonIds: s.completedLessonIds.includes(lessonId)
            ? s.completedLessonIds.filter((id) => id !== lessonId)
            : [...s.completedLessonIds, lessonId],
        })),

      setBalcony: (balcony) =>
        set((s) => {
          const design = designFarmlet(balcony, s.household, s.designConstraints);
          const plans = design.plans;
          const selectedPlanId = plans[0]?.id ?? 'budget_diy';
          return {
            balcony,
            plans,
            designStatus: design.status,
            designMessage: design.message ?? null,
            selectedPlanId,
            careSchedules: buildSchedules(plans, s.household.preferredLanguage),
            inspectedItem: null,
            balconyCompleted: true,
            isDemoMode: false,
          };
        }),

      setHousehold: (household) =>
        set((s) => {
          const design = designFarmlet(s.balcony, household, s.designConstraints);
          const plans = design.plans;
          const selectedPlanId = plans[0]?.id ?? 'budget_diy';
          return {
            household,
            plans,
            designStatus: design.status,
            designMessage: design.message ?? null,
            selectedPlanId,
            careSchedules: buildSchedules(plans, household.preferredLanguage),
            isDemoMode: false,
          };
        }),

      mergeHouseholdProfile: (partial) =>
        set((s) => {
          const household: HouseholdConsumeProfile = {
            ...s.household,
            ...partial,
            items: partial.items ?? s.household.items,
          };
          const design = designFarmlet(s.balcony, household, s.designConstraints);
          const plans = design.plans;
          const selectedPlanId = plans[0]?.id ?? 'budget_diy';
          return {
            household,
            plans,
            designStatus: design.status,
            designMessage: design.message ?? null,
            selectedPlanId,
            careSchedules: buildSchedules(plans, household.preferredLanguage),
            voiceCompleted: true,
            isDemoMode: false,
          };
        }),

      mergeBillItems: (billItems) =>
        set((s) => {
          const existingByKey = new Map(
            s.household.items.map((item) => [
              item.cropId ?? item.cropName.toLowerCase(),
              item,
            ])
          );
          for (const item of billItems) {
            const key = item.cropId ?? item.cropName.toLowerCase();
            existingByKey.set(key, item);
          }
          const household: HouseholdConsumeProfile = {
            ...s.household,
            items: Array.from(existingByKey.values()),
          };
          const design = designFarmlet(s.balcony, household, s.designConstraints);
          const plans = design.plans;
          const selectedPlanId = plans[0]?.id ?? 'budget_diy';
          return {
            household,
            plans,
            designStatus: design.status,
            designMessage: design.message ?? null,
            selectedPlanId,
            careSchedules: buildSchedules(plans, household.preferredLanguage),
            billCompleted: true,
            isDemoMode: false,
          };
        }),

      applyRedesign: (constraints, design) =>
        set((s) => {
          const plans = design.plans;
          return {
            previousConstraints: s.designConstraints,
            designConstraints: constraints,
            plans,
            designStatus: design.status,
            designMessage: design.message ?? null,
            selectedPlanId: plans[0]?.id ?? s.selectedPlanId,
            careSchedules: buildSchedules(plans, s.household.preferredLanguage),
            inspectedItem: null,
          };
        }),

      undoRedesign: () =>
        set((s) => {
          if (!s.previousConstraints) return s;
          const restored = s.previousConstraints;
          const design = designFarmlet(s.balcony, s.household, restored);
          const plans = design.plans;
          return {
            designConstraints: restored,
            previousConstraints: null,
            plans,
            designStatus: design.status,
            designMessage: design.message ?? null,
            selectedPlanId: plans[0]?.id ?? s.selectedPlanId,
            careSchedules: buildSchedules(plans, s.household.preferredLanguage),
            inspectedItem: null,
          };
        }),

      clearRedesign: () =>
        set((s) => {
          const design = designFarmlet(s.balcony, s.household, {});
          const plans = design.plans;
          return {
            designConstraints: {},
            previousConstraints: null,
            plans,
            designStatus: design.status,
            designMessage: design.message ?? null,
            selectedPlanId: plans[0]?.id ?? s.selectedPlanId,
            careSchedules: buildSchedules(plans, s.household.preferredLanguage),
            inspectedItem: null,
          };
        }),

      setLeafDiagnosis: (leafDiagnosis) => set({ leafDiagnosis }),
      setDiagnosisHistory: (diagnosisHistory) => set({ diagnosisHistory }),
      prependDiagnosisHistory: (row) =>
        set((s) => ({ diagnosisHistory: [row, ...s.diagnosisHistory].slice(0, 10) })),
      setVoiceActive: (isVoiceActive) => set({ isVoiceActive }),

      hydrateFromCloud: (row, history) =>
        set((s) => {
          const household =
            row.household && 'items' in row.household
              ? (row.household as HouseholdConsumeProfile)
              : s.household;
          const balcony =
            row.balcony && 'dimensionsFt' in row.balcony
              ? (row.balcony as BalconyProfile)
              : s.balcony;
          const constraints =
            (row.design_constraints as DesignConstraints) ?? {};
          const design = designFarmlet(balcony, household, constraints);
          const plans = design.plans;
          const lockedPlanId = row.locked_plan_id ?? null;
          const selectedPlanId =
            lockedPlanId ??
            (row.selected_plan_id &&
            plans.some((p) => p.id === row.selected_plan_id)
              ? row.selected_plan_id
              : (plans[0]?.id ?? 'budget_diy'));

          const validStep = (step: OnboardingStep): StudioPhase => {
            if (lockedPlanId) return 'locked';
            return step;
          };

          return {
            household,
            balcony,
            designConstraints: constraints,
            plans,
            designStatus: design.status,
            designMessage: design.message ?? null,
            selectedPlanId,
            lockedPlanId,
            careSchedules: buildSchedules(plans, household.preferredLanguage),
            completedTaskIds: Array.isArray(row.completed_task_ids)
              ? row.completed_task_ids
              : [],
            checkedBomKeys: Array.isArray(row.checked_bom_keys)
              ? row.checked_bom_keys
              : [],
            completedLessonIds: Array.isArray(row.completed_lesson_ids)
              ? row.completed_lesson_ids
              : [],
            diagnosisHistory: history,
            studioPhase: validStep(row.onboarding_step),
            isDemoMode: false,
          };
        }),

      resetToColdStart: () =>
        set({
          balcony: MOCK_BALCONY_PROFILE,
          household: MOCK_HOUSEHOLD_PROFILE,
          plans: initialPlans,
          designStatus: initialDesign.status,
          designMessage: initialDesign.message ?? null,
          designConstraints: {},
          previousConstraints: null,
          selectedPlanId: initialPlans[0]?.id ?? 'vertical_tower',
          lockedPlanId: null,
          careSchedules: initialSchedules,
          completedTaskIds: [],
          checkedBomKeys: [],
          completedLessonIds: [],
          studioPhase: 'welcome',
          mainTab: 'studio',
          voiceCompleted: false,
          billCompleted: false,
          balconyCompleted: false,
          inspectedItem: null,
          isDemoMode: true,
        }),

      resetToDemo: () =>
        set({
          balcony: MOCK_BALCONY_PROFILE,
          household: MOCK_HOUSEHOLD_PROFILE,
          plans: initialPlans,
          designStatus: initialDesign.status,
          designMessage: initialDesign.message ?? null,
          designConstraints: {},
          previousConstraints: null,
          selectedPlanId: initialPlans[0]?.id ?? 'vertical_tower',
          lockedPlanId: null,
          careSchedules: initialSchedules,
          completedTaskIds: [],
          checkedBomKeys: [],
          completedLessonIds: [],
          leafDiagnosis: MOCK_LEAF_DIAGNOSIS,
          inspectedItem: null,
          isDemoMode: true,
        }),
    }),
    {
      name: 'farmlit-storage-v3',
      skipHydration: true,
      partialize: (state) => ({
        balcony: state.balcony,
        household: state.household,
        designConstraints: state.designConstraints,
        selectedPlanId: state.selectedPlanId,
        lockedPlanId: state.lockedPlanId,
        completedTaskIds: state.completedTaskIds,
        checkedBomKeys: state.checkedBomKeys,
        completedLessonIds: state.completedLessonIds,
        leafDiagnosis: state.leafDiagnosis,
        studioPhase: state.studioPhase,
        voiceCompleted: state.voiceCompleted,
        billCompleted: state.billCompleted,
        balconyCompleted: state.balconyCompleted,
        isDemoMode: state.isDemoMode,
      }),
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        const design = designFarmlet(
          state.balcony,
          state.household,
          state.designConstraints ?? {}
        );
        state.plans = design.plans;
        state.designStatus = design.status;
        state.designMessage = design.message ?? null;
        state.careSchedules = buildSchedules(
          design.plans,
          state.household.preferredLanguage
        );
        if (!design.plans.some((p) => p.id === state.selectedPlanId)) {
          state.selectedPlanId = design.plans[0]?.id ?? 'budget_diy';
        }
      },
    }
  )
);
