'use client';

import React, { useState } from 'react';
import { Volume2, CheckCircle2, Circle, Clock } from 'lucide-react';
import { useFarmletStore } from '@/store/useFarmletStore';
import { playSpeech, stopSpeaking } from '@/lib/clientMedia';

export function CareCoachPanel() {
  const {
    selectedPlanId,
    careSchedules,
    completedTaskIds,
    toggleTaskCompleted,
    household,
  } = useFarmletStore();

  const [speakingTaskId, setSpeakingTaskId] = useState<string | null>(null);
  const schedule = careSchedules[selectedPlanId];

  const handlePlayVoice = (taskId: string, script: string) => {
    if (speakingTaskId === taskId) {
      stopSpeaking();
      setSpeakingTaskId(null);
      return;
    }
    setSpeakingTaskId(taskId);
    void playSpeech(script, household.preferredLanguage, undefined, () =>
      setSpeakingTaskId(null)
    );
  };

  if (!schedule) {
    return (
      <div className="rounded-2xl border border-gray-200 bg-white p-4 text-xs text-gray-500">
        No care schedule generated for this plan yet.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-semibold tracking-tight text-gray-900">
          {schedule.totalWeeks}-Week Care Coach
        </h2>
        <p className="mt-0.5 text-xs text-gray-500">
          Step-by-step setup &amp; harvest timeline with Bulbul voice guides
        </p>
      </div>

      <div className="space-y-3">
        {schedule.tasks.map((task) => {
          const done = completedTaskIds.includes(task.id);
          const isSpeaking = speakingTaskId === task.id;

          return (
            <div
              key={task.id}
              className={`rounded-2xl border p-4 transition ${
                done
                  ? 'border-emerald-200 bg-emerald-50/40'
                  : 'border-gray-200 bg-white'
              }`}
            >
              <div className="flex items-start gap-3">
                <button
                  type="button"
                  onClick={() => toggleTaskCompleted(task.id)}
                  className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition hover:bg-emerald-50"
                  aria-label={`Mark ${task.title} complete`}
                >
                  {done ? (
                    <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                  ) : (
                    <Circle className="h-5 w-5 text-gray-300" />
                  )}
                </button>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700">
                      Week {task.week} · Day {task.day}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-gray-400 tabular-nums">
                      <Clock className="h-3 w-3" />
                      {task.estimatedMinutes}m
                    </span>
                  </div>

                  <div
                    className={`mt-2 text-sm font-semibold ${
                      done ? 'line-through text-gray-400' : 'text-gray-900'
                    }`}
                  >
                    {task.title}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-gray-600">
                    {task.instructions}
                  </p>

                  <button
                    type="button"
                    onClick={() => handlePlayVoice(task.id, task.voiceScript)}
                    className={`mt-3 inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                      isSpeaking
                        ? 'border-amber-300 bg-amber-50 text-amber-800'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                    }`}
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    {isSpeaking ? 'Stop Voice Guide' : 'Play Voice Guide'}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
