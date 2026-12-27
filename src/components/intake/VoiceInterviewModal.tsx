'use client';

import React, { useEffect, useRef, useState } from 'react';
import Daily, { type DailyCall } from '@daily-co/daily-js';
import {
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Send,
  X,
  Volume2,
  CheckCircle2,
  Loader2,
  MessageSquare,
} from 'lucide-react';
import type { VoiceLanguage } from '@/types/contracts';
import type { InterviewState, InterviewUpdate } from '@/voice/types';
import {
  appLanguage,
  isLiveMessage,
  readLiveMessage,
  startLiveCall,
  type LiveProfile,
} from '@/voice/live';
import { useFarmletStore } from '@/store/useFarmletStore';
import { playSpeech, stopSpeaking } from '@/lib/clientMedia';

type InterviewMode = 'live' | 'clip';
type LiveStatus = 'idle' | 'connecting' | 'connected' | 'ended';

interface TranscriptLine {
  speaker: 'assistant' | 'user';
  text: string;
}

const VOICE_LANGUAGES: { code: VoiceLanguage; label: string }[] = [
  { code: 'hinglish', label: 'Hinglish' },
  { code: 'hi', label: 'हिन्दी (Hindi)' },
  { code: 'en', label: 'English' },
  { code: 'bn', label: 'বাংলা (Bengali)' },
  { code: 'ta', label: 'தமிழ் (Tamil)' },
  { code: 'te', label: 'తెలుగు (Telugu)' },
  { code: 'mr', label: 'मराठी (Marathi)' },
  { code: 'gu', label: 'ગુજરાતી (Gujarati)' },
  { code: 'kn', label: 'ಕನ್ನಡ (Kannada)' },
  { code: 'ml', label: 'മലയാളം (Malayalam)' },
  { code: 'pa', label: 'ਪੰਜਾਬੀ (Punjabi)' },
  { code: 'or', label: 'ଓଡ଼ିଆ (Odia)' },
];

export function VoiceInterviewModal() {
  const { activeModal, setActiveModal, household, mergeHouseholdProfile } =
    useFarmletStore();

  const [language, setLanguage] = useState<VoiceLanguage>(
    household.preferredLanguage
  );
  const [mode, setMode] = useState<InterviewMode>('live');
  const [liveStatus, setLiveStatus] = useState<LiveStatus>('idle');
  const [isMuted, setIsMuted] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState<TranscriptLine[]>([]);
  const [liveComplete, setLiveComplete] = useState(false);
  const [liveProfile, setLiveProfile] = useState<LiveProfile>({});

  // Fallback clip/text state
  const [interviewState, setInterviewState] = useState<InterviewState | null>(
    null
  );
  const [textInput, setTextInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const callRef = useRef<DailyCall | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const liveProfileRef = useRef<LiveProfile>({});
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  const destroyCall = async () => {
    const call = callRef.current;
    callRef.current = null;
    if (call) {
      try {
        await call.leave();
      } catch {
        // ignore leave errors on teardown
      }
      call.destroy();
    }
    if (audioElRef.current) {
      audioElRef.current.srcObject = null;
    }
  };

  const startClipSession = async (lang: VoiceLanguage) => {
    const clipLang = appLanguage(lang);
    setIsLoading(true);
    setError(null);
    stopSpeaking();
    try {
      const billSeed = household.items.filter((i) => i.source === 'bill');
      const res = await fetch('/api/voice/interview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'start',
          language: clipLang,
          seedItems: billSeed,
        }),
      });
      const data = (await res.json()) as {
        state?: InterviewState;
        update?: InterviewUpdate;
        audioBase64?: string | null;
        error?: string;
      };
      if (!res.ok || !data.state || !data.update) {
        throw new Error(data.error ?? 'Could not start interview.');
      }
      setInterviewState(data.state);
      void playSpeech(data.update.assistantText, clipLang, data.audioBase64);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to start interview.'
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleStartLiveCall = async () => {
    setError(null);
    setLiveStatus('connecting');
    setLiveTranscript([]);
    setLiveComplete(false);
    liveProfileRef.current = {};
    setLiveProfile({});
    await destroyCall();

    try {
      const billSeed = household.items.filter((i) => i.source === 'bill');
      const { roomUrl, token } = await startLiveCall(language, billSeed);

      const call = Daily.createCallObject({
        audioSource: true,
        videoSource: false,
      });
      callRef.current = call;

      call.on('app-message', ({ data }) => {
        if (!isLiveMessage(data)) return;
        const update = readLiveMessage(data, liveProfileRef.current);
        liveProfileRef.current = update.profile;
        setLiveProfile(update.profile);
        mergeHouseholdProfile(update.profile);

        if (update.userTranscript) {
          setLiveTranscript((prev) => [
            ...prev,
            { speaker: 'user', text: update.userTranscript },
          ]);
        }
        if (update.assistantText) {
          setLiveTranscript((prev) => [
            ...prev,
            { speaker: 'assistant', text: update.assistantText },
          ]);
        }
        if (update.interviewComplete) {
          setLiveComplete(true);
        }
      });

      call.on('track-started', ({ track, participant }) => {
        if (!participant?.local && track.kind === 'audio' && audioElRef.current) {
          audioElRef.current.srcObject = new MediaStream([track]);
          void audioElRef.current.play().catch(() => {});
        }
      });

      call.on('participant-left', (ev) => {
        if (!ev?.participant?.local) {
          setLiveStatus('ended');
          void destroyCall();
        }
      });

      await call.join({ url: roomUrl, token });
      setLiveStatus('connected');
      setIsMuted(false);
    } catch (err) {
      await destroyCall();
      setLiveStatus('idle');
      const msg =
        err instanceof Error ? err.message : 'Live voice agent unavailable.';
      setError(`${msg} — switched to text/clip fallback.`);
      setMode('clip');
      void startClipSession(language);
    }
  };

  const handleEndLiveCall = async () => {
    await destroyCall();
    setLiveStatus('ended');
  };

  const handleToggleMute = () => {
    const call = callRef.current;
    if (!call) return;
    const next = !isMuted;
    call.setLocalAudio(!next);
    setIsMuted(next);
  };

  useEffect(() => {
    if (activeModal !== 'voice') {
      stopSpeaking();
      void destroyCall();
      setLiveStatus('idle');
    }
  }, [activeModal]);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: 'smooth',
    });
  }, [liveTranscript.length, interviewState?.transcript.length]);

  if (activeModal !== 'voice') return null;

  const applyClipUpdate = (
    state: InterviewState,
    update: InterviewUpdate,
    audioBase64?: string | null
  ) => {
    setInterviewState(state);
    if (Object.keys(update.profile).length > 0) {
      mergeHouseholdProfile(update.profile);
    }
    void playSpeech(update.assistantText, state.language, audioBase64);
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!interviewState || !textInput.trim() || isLoading) return;
    const text = textInput.trim();
    setTextInput('');
    setIsLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/voice/interview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'turn',
          state: interviewState,
          text,
          questionHeard: true,
        }),
      });
      const data = (await res.json()) as {
        state?: InterviewState;
        update?: InterviewUpdate;
        audioBase64?: string | null;
        error?: string;
      };
      if (!res.ok || !data.state || !data.update) {
        throw new Error(data.error ?? 'Could not process reply.');
      }
      applyClipUpdate(data.state, data.update, data.audioBase64);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error sending message.');
    } finally {
      setIsLoading(false);
    }
  };

  const toggleRecording = async () => {
    if (isRecording) {
      mediaRecorderRef.current?.stop();
      setIsRecording(false);
      return;
    }
    if (!interviewState) return;
    setError(null);
    stopSpeaking();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        if (blob.size === 0) return;

        setIsLoading(true);
        try {
          const form = new FormData();
          form.append('state', JSON.stringify(interviewState));
          form.append('audio', blob, 'turn.webm');
          form.append('questionHeard', 'true');

          const res = await fetch('/api/voice/interview', {
            method: 'POST',
            body: form,
          });
          const data = (await res.json()) as {
            state?: InterviewState;
            update?: InterviewUpdate;
            audioBase64?: string | null;
            error?: string;
          };
          if (!res.ok || !data.state || !data.update) {
            throw new Error(data.error ?? 'Audio transcription failed.');
          }
          applyClipUpdate(data.state, data.update, data.audioBase64);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Voice upload failed.');
        } finally {
          setIsLoading(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch {
      setError('Microphone permission denied. You can type below instead.');
    }
  };

  const activeItems =
    mode === 'live'
      ? liveProfile.items ?? []
      : interviewState?.items.map((i) => ({
          cropId: i.cropId,
          cropName: i.name,
        })) ?? [];

  const transcriptToShow =
    mode === 'live' ? liveTranscript : interviewState?.transcript ?? [];

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-gray-900/30 p-0 backdrop-blur-xs sm:items-center sm:p-4">
      <audio ref={audioElRef} autoPlay playsInline className="hidden" />

      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-gray-200 bg-white shadow-2xl sm:max-h-[85vh] sm:rounded-2xl">
        {/* Mobile Drag Handle */}
        <div className="mx-auto mt-2.5 h-1.5 w-10 shrink-0 rounded-full bg-gray-200 sm:hidden" />

        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-gray-100 px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold tracking-tight text-gray-900">
              Kitchen-Table Voice Interview
            </h2>
            <p className="truncate text-[11px] text-gray-500">
              {mode === 'live'
                ? 'Live Sarvam voice call · 3D balcony updates as you speak'
                : 'Text & clip fallback · 3D balcony updates per turn'}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <select
              value={language}
              disabled={liveStatus === 'connected' || liveStatus === 'connecting'}
              onChange={(e) => {
                const next = e.target.value as VoiceLanguage;
                setLanguage(next);
                if (mode === 'clip') void startClipSession(next);
              }}
              className="rounded-lg border border-gray-200 bg-[#f5f6f8] px-2.5 py-1.5 text-xs font-medium text-gray-800 outline-none focus:border-emerald-500 disabled:opacity-50"
              aria-label="Interview language"
            >
              {VOICE_LANGUAGES.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                stopSpeaking();
                void destroyCall();
                setActiveModal(null);
              }}
              className="flex h-8 w-8 items-center justify-center rounded-full text-gray-400 transition hover:bg-gray-100 hover:text-gray-700"
              aria-label="Close voice interview"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Transcript / Live Call Area */}
        <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto bg-[#fafafa] p-5">
          {mode === 'live' && liveStatus === 'idle' && transcriptToShow.length === 0 && (
            <div className="flex flex-col items-center justify-center space-y-3 py-8 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 ring-1 ring-emerald-200">
                <Phone className="h-6 w-6 text-emerald-600" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-gray-900">
                  Ready for a live voice chat in{' '}
                  <span className="capitalize text-emerald-700">{language}</span>
                </p>
                <p className="max-w-xs text-xs leading-relaxed text-gray-500">
                  Tap below to connect your mic. Our bot will ask about your
                  family size, favorite sabzis, and budget.
                </p>
              </div>
            </div>
          )}

          {transcriptToShow.map((msg, i) => (
            <div
              key={i}
              className={`flex ${
                msg.speaker === 'user' ? 'justify-end' : 'justify-start'
              }`}
            >
              <div
                className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                  msg.speaker === 'user'
                    ? 'bg-emerald-600 text-white'
                    : 'border border-gray-200 bg-white text-gray-800 shadow-2xs'
                }`}
              >
                {msg.text}
              </div>
            </div>
          ))}

          {(isLoading || liveStatus === 'connecting') && (
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-700">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {liveStatus === 'connecting'
                ? 'Connecting to live voice bot (a few seconds)...'
                : 'Thinking...'}
            </div>
          )}
        </div>

        {/* Captured Produce Chips */}
        {activeItems.length > 0 && (
          <div className="border-t border-gray-100 bg-white px-5 py-2.5">
            <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-gray-400">
              Captured Produce
            </div>
            <div className="flex flex-wrap gap-1.5">
              {activeItems.map((item, idx) => (
                <span
                  key={`${item.cropId ?? item.cropName}-${idx}`}
                  className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-200/80"
                >
                  {item.cropName}
                  {item.cropId === null && ' (cannot grow)'}
                </span>
              ))}
            </div>
          </div>
        )}

        {error && (
          <div className="border-t border-rose-200 bg-rose-50 px-5 py-2 text-[11px] font-medium text-rose-700">
            {error}
          </div>
        )}

        {/* Controls */}
        <div className="pb-safe space-y-2.5 border-t border-gray-100 bg-white p-4">
          {mode === 'live' ? (
            <div className="flex items-center gap-2">
              {liveStatus === 'idle' || liveStatus === 'ended' ? (
                <button
                  type="button"
                  onClick={handleStartLiveCall}
                  className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-emerald-700"
                >
                  <Phone className="h-4 w-4" />
                  {liveStatus === 'ended'
                    ? 'Start New Voice Call'
                    : 'Start Live Voice Call'}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handleToggleMute}
                    disabled={liveStatus === 'connecting'}
                    className={`flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold transition ${
                      isMuted
                        ? 'border-amber-300 bg-amber-50 text-amber-800'
                        : 'border-emerald-300 bg-emerald-50 text-emerald-800'
                    }`}
                  >
                    {isMuted ? (
                      <>
                        <MicOff className="h-4 w-4" /> Muted (Tap to Unmute)
                      </>
                    ) : (
                      <>
                        <Mic className="h-4 w-4 animate-pulse text-emerald-600" />{' '}
                        Live Mic On
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleEndLiveCall}
                    className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
                  >
                    <PhoneOff className="h-4 w-4" />
                    End
                  </button>
                </>
              )}
            </div>
          ) : interviewState?.complete ? (
            <button
              type="button"
              onClick={() => {
                stopSpeaking();
                setActiveModal(null);
              }}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              <CheckCircle2 className="h-4 w-4" />
              View Updated 3D Farmlet Plans
            </button>
          ) : (
            <form onSubmit={handleSendText} className="flex items-center gap-2">
              <button
                type="button"
                onClick={toggleRecording}
                disabled={isLoading}
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition ${
                  isRecording
                    ? 'animate-pulse bg-rose-600 text-white'
                    : 'border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                }`}
                title={isRecording ? 'Stop recording' : 'Record voice clip'}
              >
                {isRecording ? (
                  <MicOff className="h-4 w-4" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </button>

              <input
                type="text"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                placeholder="Type reply (e.g. 4 people, palak & dhaniya)..."
                className="h-11 flex-1 rounded-xl border border-gray-200 bg-[#f5f6f8] px-3.5 text-xs text-gray-900 placeholder:text-gray-400 focus:border-emerald-500 focus:bg-white focus:outline-none"
              />

              <button
                type="submit"
                disabled={isLoading || !textInput.trim()}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white transition hover:bg-emerald-700 disabled:opacity-40"
                aria-label="Send reply"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          )}

          {liveComplete && mode === 'live' && (
            <button
              type="button"
              onClick={() => {
                void destroyCall();
                setActiveModal(null);
              }}
              className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              Interview Complete — View Updated 3D Plans
            </button>
          )}

          <div className="flex items-center justify-between pt-0.5 text-[11px] text-gray-500">
            <span className="inline-flex items-center gap-1">
              <Volume2 className="h-3.5 w-3.5 text-gray-400" />
              {mode === 'live'
                ? 'Powered by Daily + Sarvam'
                : 'Clip / text fallback'}
            </span>
            <button
              type="button"
              onClick={() => {
                if (mode === 'live') {
                  void destroyCall();
                  setLiveStatus('idle');
                  setMode('clip');
                  void startClipSession(language);
                } else {
                  stopSpeaking();
                  setMode('live');
                }
              }}
              className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              {mode === 'live' ? 'Use text / clip instead' : 'Switch to live call'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
