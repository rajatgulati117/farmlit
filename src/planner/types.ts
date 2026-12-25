/**
 * Planner additions approved by Raj on 2026-12-25 (see SYNC_LOG.md), kept here
 * until Antigravity applies them to `contracts.ts`. Purely additive: every
 * PlannedFarmlet is a valid FarmletPlan.
 */
import type { FarmletPlan, HouseholdConsumeProfile } from '@/types/contracts';

export interface Vec3Ft { x: number; y: number; z: number }

export interface PlumbingLayout {
  reservoir: {
    positionFt: Vec3Ft;
    sizeFt: { width: number; height: number; depth: number };
    liters: number;
  };
  /** Absent for DWC crates, which have no water pump */
  waterPump?: { positionFt: Vec3Ft; modelLabel: string; gph: number; watts: number; timerSchedule: string };
  airPump?: { positionFt: Vec3Ft; modelLabel: string; litersPerMin: number; watts: number };
  tubes: { id: string; role: 'supply' | 'return' | 'air'; diameterMm: number; pathFt: Vec3Ft[] }[];
}

export interface PlannedFarmlet extends FarmletPlan {
  plumbing: PlumbingLayout;
  /** Estimated hands-on minutes on a normal day. Our own estimate, not measured. */
  careMinutesPerDay: number;
  /** Things the user should know before choosing, such as low sun or no socket */
  warnings: string[];
  /** Estimated monthly harvest per crop, and how much of it replaces shopping */
  harvest: { cropId: string; pods: number; monthlyGrams: number; usedGrams: number; monthlySavingsInr: number }[];
}

/** Answers from the live interview. Optional, so any HouseholdConsumeProfile still works. */
export interface FarmPreferences {
  wantsToGrow?: string[];
  doesNotWant?: string[];
  caretaker?: string;
  careMinutesPerDay?: number;
}

export type PlannerHousehold = HouseholdConsumeProfile & FarmPreferences;
