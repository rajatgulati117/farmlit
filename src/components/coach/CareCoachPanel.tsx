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
      <div className="text-xs text-slate-400">
        No care schedule generated for this plan yet.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div>
        <h2 className="text-sm font-semibold text-emerald-50">
          {schedule.totalWeeks}-Week Care Coach
        </h2>
        <p className="text-xs text-slate-400">
          Step-by-step setup & harvest timeline with Bulbul voice guides
        </p>
      </div>

      <div className="space-y-2.5">
        {schedule.tasks.map((task) => {
          const done = completedTaskIds.includes(task.id);
          const isSpeaking = speakingTaskId === task.id;

          return (
            <div
              key={task.id}
              className={`rounded-xl border p-3 transition ${
                done
                  ? 'border-emerald-500/30 bg-emerald-950/30 opacity-75'
                  : 'border-slate-800 bg-slate-900/60'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <button
                  type="button"
                  onClick={() => toggleTaskCompleted(task.id)}
                  className="mt-0.5 shrink-0 text-emerald-400"
                  aria-label={`Mark ${task.title} complete`}
                >
                  {done ? (
                    <CheckCircle2 className="h-4 w-4" />
                  ) : (
                    <Circle className="h-4 w-4 text-slate-500" />
                  )}
                </button>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                      Week {task.week} · Day {task.day}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                      <Clock className="h-3 w-3" />
                      {task.estimatedMinutes}m
                    </span>
                  </div>

                  <div
                    className={`mt-0.5 text-xs font-semibold ${
                      done ? 'line-through text-slate-400' : 'text-slate-100'
                    }`}
                  >
                    {task.title}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-300">
                    {task.instructions}
                  </p>

                  <button
                    type="button"
                    onClick={() => handlePlayVoice(task.id, task.voiceScript)}
                    className={`mt-2 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                      isSpeaking
                        ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/40'
                        : 'bg-slate-800 text-emerald-300 hover:bg-slate-700'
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
