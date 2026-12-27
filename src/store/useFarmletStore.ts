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
import { generateCareSchedule, generateFarmletPlans } from '@/planner';

export type ActiveTab = 'plans' | 'bom' | 'roi' | 'coach' | 'doctor';
export type MobileSection = 'studio' | 'plans' | 'roi' | 'bom' | 'care';
export type ActiveModal = 'voice' | 'balcony' | 'bill' | null;
export type CameraPreset = 'iso' | 'blueprint' | 'plumbing' | 'eye';
export type StudioViewMode = '3d' | 'render';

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

const initialPlans = generateFarmletPlans(
  MOCK_BALCONY_PROFILE,
  MOCK_HOUSEHOLD_PROFILE
);
const initialSchedules = buildSchedules(
  initialPlans,
  MOCK_HOUSEHOLD_PROFILE.preferredLanguage
);
const defaultPlanId =
  initialPlans.find((p) => p.id === 'vertical_tower')?.id ??
  initialPlans[0]?.id ??
  'vertical_tower';

interface FarmletState {
  balcony: BalconyProfile;
  household: HouseholdConsumeProfile;
  crops: Record<string, CropSpec>;
  plans: FarmletPlan[];
  selectedPlanId: FarmletPlan['id'];
  careSchedules: Partial<Record<FarmletPlan['id'], CareSchedule>>;
  completedTaskIds: string[];
  checkedBomKeys: string[];
  leafDiagnosis: LeafDiagnosis | null;
  isDemoMode: boolean;

  // 3D viewport toggles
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

  // UI state
  activeTab: ActiveTab;
  mobileSection: MobileSection;
  activeModal: ActiveModal;
  isVoiceActive: boolean;

  // Actions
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
  setBalcony: (balcony: BalconyProfile) => void;
  setHousehold: (household: HouseholdConsumeProfile) => void;
  mergeHouseholdProfile: (partial: Partial<HouseholdConsumeProfile>) => void;
  mergeBillItems: (items: ProduceConsumptionItem[]) => void;
  setLeafDiagnosis: (diagnosis: LeafDiagnosis | null) => void;
  setVoiceActive: (active: boolean) => void;
  resetToDemo: () => void;
}

export const useFarmletStore = create<FarmletState>()(
  persist(
    (set) => ({
      balcony: MOCK_BALCONY_PROFILE,
      household: MOCK_HOUSEHOLD_PROFILE,
      crops: CROPS,
      plans: initialPlans,
      selectedPlanId: defaultPlanId,
      careSchedules: initialSchedules,
      completedTaskIds: [],
      checkedBomKeys: [],
      leafDiagnosis: MOCK_LEAF_DIAGNOSIS,
      isDemoMode: true,

      xrayMode: false,
      showSunHeatmap: false,
      showHazardZones: true,
      showLabels: false,
      sunHourOfDay: 10,
      cameraPreset: 'iso',
      cameraRequestNonce: 0,
      inspectedItem: null,
      studioViewMode: '3d',
      uploadedBalconyPhoto: null,

      activeTab: 'plans',
      mobileSection: 'studio',
      activeModal: null,
      isVoiceActive: false,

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

      setBalcony: (balcony) =>
        set((s) => {
          const plans = generateFarmletPlans(balcony, s.household);
          const selectedPlanId = plans.some((p) => p.id === s.selectedPlanId)
            ? s.selectedPlanId
            : (plans[0]?.id ?? 'budget_diy');
          return {
            balcony,
            plans,
            selectedPlanId,
            careSchedules: buildSchedules(plans, s.household.preferredLanguage),
            inspectedItem: null,
            isDemoMode: false,
          };
        }),

      setHousehold: (household) =>
        set((s) => {
          const plans = generateFarmletPlans(s.balcony, household);
          const selectedPlanId = plans.some((p) => p.id === s.selectedPlanId)
            ? s.selectedPlanId
            : (plans[0]?.id ?? 'budget_diy');
          return {
            household,
            plans,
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
          const plans = generateFarmletPlans(s.balcony, household);
          const selectedPlanId = plans.some((p) => p.id === s.selectedPlanId)
            ? s.selectedPlanId
            : (plans[0]?.id ?? 'budget_diy');
          return {
            household,
            plans,
            selectedPlanId,
            careSchedules: buildSchedules(plans, household.preferredLanguage),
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
          const plans = generateFarmletPlans(s.balcony, household);
          const selectedPlanId = plans.some((p) => p.id === s.selectedPlanId)
            ? s.selectedPlanId
            : (plans[0]?.id ?? 'budget_diy');
          return {
            household,
            plans,
            selectedPlanId,
            careSchedules: buildSchedules(plans, household.preferredLanguage),
            isDemoMode: false,
          };
        }),

      setLeafDiagnosis: (leafDiagnosis) => set({ leafDiagnosis }),
      setVoiceActive: (isVoiceActive) => set({ isVoiceActive }),

      resetToDemo: () =>
        set({
          balcony: MOCK_BALCONY_PROFILE,
          household: MOCK_HOUSEHOLD_PROFILE,
          plans: initialPlans,
          selectedPlanId: initialPlans[0]?.id ?? 'vertical_tower',
          careSchedules: initialSchedules,
          completedTaskIds: [],
          checkedBomKeys: [],
          leafDiagnosis: MOCK_LEAF_DIAGNOSIS,
          inspectedItem: null,
          isDemoMode: true,
        }),
    }),
    {
      name: 'farmlit-storage-v2',
      skipHydration: true,
      partialize: (state) => ({
        balcony: state.balcony,
        household: state.household,
        selectedPlanId: state.selectedPlanId,
        completedTaskIds: state.completedTaskIds,
        checkedBomKeys: state.checkedBomKeys,
        leafDiagnosis: state.leafDiagnosis,
        isDemoMode: state.isDemoMode,
      }),
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        const plans = generateFarmletPlans(state.balcony, state.household);
        state.plans = plans;
        state.careSchedules = buildSchedules(
          plans,
          state.household.preferredLanguage
        );
        if (!plans.some((p) => p.id === state.selectedPlanId)) {
          state.selectedPlanId = plans[0]?.id ?? 'budget_diy';
        }
      },
    }
  )
);
