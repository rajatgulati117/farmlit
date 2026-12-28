'use client';

import type {
  BalconyProfile,
  FarmletPlan,
  HouseholdConsumeProfile,
  LeafDiagnosis,
} from '@/types/contracts';
import type { DesignConstraints } from '@/planner';
import { getSupabaseBrowserClient } from './client';

export type OnboardingStep =
  | 'welcome'
  | 'voice'
  | 'bill'
  | 'balcony'
  | 'plans'
  | 'locked';

export interface PersistedFarmletRow {
  user_id: string;
  onboarding_step: OnboardingStep;
  household: HouseholdConsumeProfile | Record<string, never>;
  balcony: BalconyProfile | Record<string, never>;
  design_constraints: DesignConstraints | Record<string, never>;
  selected_plan_id: FarmletPlan['id'] | null;
  locked_plan_id: FarmletPlan['id'] | null;
  completed_task_ids: string[];
  checked_bom_keys: string[];
  completed_lesson_ids: string[];
  updated_at?: string;
}

export interface PersistedDiagnosisRow {
  id: string;
  user_id: string;
  crop_id: string | null;
  status: LeafDiagnosis['status'];
  summary: string;
  probable_cause: string;
  immediate_action: string;
  voice_script: string;
  confidence?: string | null;
  matched_protocol?: string | null;
  observed_markers?: string[] | null;
  helpful?: boolean | null;
  created_at: string;
}

export async function loadUserFarmlet(
  userId: string
): Promise<PersistedFarmletRow | null> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return null;

  const { data, error } = await supabase
    .from('user_farmlets')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();

  if (error || !data) return null;
  return data as PersistedFarmletRow;
}

export async function saveUserFarmlet(
  row: Omit<PersistedFarmletRow, 'updated_at'>
): Promise<boolean> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return false;

  const { error } = await supabase.from('user_farmlets').upsert(
    {
      ...row,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id' }
  );

  return !error;
}

export async function loadUserDiagnoses(
  userId: string
): Promise<PersistedDiagnosisRow[]> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('leaf_diagnoses')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(10);

  if (error || !data) return [];
  return data as PersistedDiagnosisRow[];
}

export async function insertUserDiagnosis(
  userId: string,
  diagnosis: LeafDiagnosis
): Promise<PersistedDiagnosisRow | null> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return null;

  const { data, error } = await supabase
    .from('leaf_diagnoses')
    .insert({
      user_id: userId,
      crop_id: diagnosis.cropId ?? null,
      status: diagnosis.status,
      summary: diagnosis.summary,
      probable_cause: diagnosis.probableCause,
      immediate_action: diagnosis.immediateAction,
      voice_script: diagnosis.voiceScript,
      confidence: diagnosis.confidenceLevel ?? null,
      matched_protocol: diagnosis.matchedProtocolTitle ?? null,
      observed_markers: diagnosis.observedMarkers ?? [],
    })
    .select('*')
    .single();

  if (error || !data) return null;
  return data as PersistedDiagnosisRow;
}

export async function rateUserDiagnosis(
  diagnosisId: string,
  helpful: boolean
): Promise<boolean> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return false;

  const { error } = await supabase
    .from('leaf_diagnoses')
    .update({ helpful })
    .eq('id', diagnosisId);

  return !error;
}
