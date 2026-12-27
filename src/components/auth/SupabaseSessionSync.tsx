'use client';

import { useEffect, useRef } from 'react';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import {
  loadUserDiagnoses,
  loadUserFarmlet,
  saveUserFarmlet,
  type OnboardingStep,
} from '@/lib/supabase/persistence';
import { useFarmletStore, type StudioPhase } from '@/store/useFarmletStore';

function toOnboardingStep(phase: StudioPhase): OnboardingStep {
  if (phase === 'signin') return 'voice';
  return phase;
}

export function SupabaseSessionSync() {
  const {
    authUser,
    setAuthUser,
    setAuthReady,
    hydrateFromCloud,
    studioPhase,
    household,
    balcony,
    designConstraints,
    selectedPlanId,
    lockedPlanId,
    completedTaskIds,
    checkedBomKeys,
    completedLessonIds,
  } = useFarmletStore();

  const hydratedUserIdRef = useRef<string | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    const init = async () => {
      // Ensure local persisted state hydrates BEFORE any auth state mutation
      if (!useFarmletStore.persist.hasHydrated()) {
        await useFarmletStore.persist.rehydrate();
      }
      if (cancelled) return;

      const supabase = getSupabaseBrowserClient();
      if (!supabase) {
        setAuthReady(true);
        return;
      }

      const syncUser = async (
        user: { id: string; email?: string | null; user_metadata?: Record<string, unknown> } | null
      ) => {
        if (cancelled) return;
        if (!user) {
          hydratedUserIdRef.current = null;
          setAuthUser(null);
          setAuthReady(true);
          return;
        }

        const name =
          typeof user.user_metadata?.full_name === 'string'
            ? user.user_metadata.full_name
            : user.email?.split('@')[0] ?? 'Gardener';

        setAuthUser({ id: user.id, email: user.email ?? null, name });

        if (hydratedUserIdRef.current !== user.id) {
          hydratedUserIdRef.current = user.id;
          const [farmlet, history] = await Promise.all([
            loadUserFarmlet(user.id),
            loadUserDiagnoses(user.id),
          ]);
          if (!cancelled && farmlet) {
            hydrateFromCloud(farmlet, history);
          }
        }
        if (!cancelled) setAuthReady(true);
      };

      const { data } = await supabase.auth.getUser();
      await syncUser(data.user);

      if (cancelled) return;
      const {
        data: { subscription },
      } = supabase.auth.onAuthStateChange((_event, session) => {
        void syncUser(session?.user ?? null);
      });
      unsubscribe = () => subscription.unsubscribe();
    };

    void init();

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [setAuthUser, setAuthReady, hydrateFromCloud]);

  // Debounced auto-save whenever signed-in user updates their Farmlit state
  useEffect(() => {
    if (!authUser) return;

    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      void saveUserFarmlet({
        user_id: authUser.id,
        onboarding_step: toOnboardingStep(studioPhase),
        household,
        balcony,
        design_constraints: designConstraints,
        selected_plan_id: selectedPlanId,
        locked_plan_id: lockedPlanId,
        completed_task_ids: completedTaskIds,
        checked_bom_keys: checkedBomKeys,
        completed_lesson_ids: completedLessonIds,
      });
    }, 800);

    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [
    authUser,
    studioPhase,
    household,
    balcony,
    designConstraints,
    selectedPlanId,
    lockedPlanId,
    completedTaskIds,
    checkedBomKeys,
    completedLessonIds,
  ]);

  return null;
}
