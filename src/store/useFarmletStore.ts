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
export type ActiveModal = 'voice' | 'balcony' | 'bill' | null;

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
  showLabels: boolean;
  sunHourOfDay: number;

  // UI state
  activeTab: ActiveTab;
  activeModal: ActiveModal;
  isVoiceActive: boolean;

  // Actions
  setSelectedPlanId: (id: FarmletPlan['id']) => void;
  setActiveTab: (tab: ActiveTab) => void;
  setActiveModal: (modal: ActiveModal) => void;
  toggleXrayMode: () => void;
  toggleSunHeatmap: () => void;
  toggleLabels: () => void;
  setSunHourOfDay: (hour: number) => void;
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
      selectedPlanId: initialPlans[0]?.id ?? 'vertical_tower',
      careSchedules: initialSchedules,
      completedTaskIds: [],
      checkedBomKeys: [],
      leafDiagnosis: MOCK_LEAF_DIAGNOSIS,
      isDemoMode: true,

      xrayMode: false,
      showSunHeatmap: true,
      showLabels: true,
      sunHourOfDay: 10,

      activeTab: 'plans',
      activeModal: null,
      isVoiceActive: false,

      setSelectedPlanId: (id) => set({ selectedPlanId: id }),
      setActiveTab: (tab) => set({ activeTab: tab }),
      setActiveModal: (activeModal) => set({ activeModal }),
      toggleXrayMode: () => set((s) => ({ xrayMode: !s.xrayMode })),
      toggleSunHeatmap: () =>
        set((s) => ({ showSunHeatmap: !s.showSunHeatmap })),
      toggleLabels: () => set((s) => ({ showLabels: !s.showLabels })),
      setSunHourOfDay: (hour) => set({ sunHourOfDay: hour }),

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
          isDemoMode: true,
        }),
    }),
    {
      name: 'farmlit-storage-v1',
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
