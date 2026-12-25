'use client';

import type { LanguagePreference } from '@/types/contracts';

/**
 * Resizes an image File to at most `maxDimension` px and returns raw base64 + mimeType
 * (without the `data:` prefix, as required by Claude Code's src/vision/ analyzers).
 */
export async function prepareImageForVision(
  file: File,
  maxDimension = 1600
): Promise<{ base64: string; mimeType: 'image/jpeg' | 'image/png' }> {
  const mimeType: 'image/jpeg' | 'image/png' =
    file.type === 'image/png' ? 'image/png' : 'image/jpeg';

  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize canvas for image resize.');
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const dataUrl = canvas.toDataURL(mimeType, 0.85);
  const base64 = dataUrl.split(',')[1] ?? '';
  return { base64, mimeType };
}

let activeAudio: HTMLAudioElement | null = null;

export function stopSpeaking() {
  if (activeAudio) {
    activeAudio.pause();
    activeAudio = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

/**
 * Plays base64 WAV from Sarvam Bulbul if available, or falls back to browser SpeechSynthesis.
 */
export async function playSpeech(
  text: string,
  language: LanguagePreference,
  precomputedBase64?: string | null,
  onEnd?: () => void
) {
  stopSpeaking();

  let base64 = precomputedBase64;
  if (base64 === undefined) {
    try {
      const res = await fetch('/api/voice/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, language }),
      });
      if (res.ok) {
        const data = (await res.json()) as { audioBase64?: string | null };
        base64 = data.audioBase64 ?? null;
      }
    } catch {
      base64 = null;
    }
  }

  if (base64) {
    const audio = new Audio(`data:audio/wav;base64,${base64}`);
    activeAudio = audio;
    audio.onended = () => {
      activeAudio = null;
      onEnd?.();
    };
    audio.onerror = () => {
      activeAudio = null;
      onEnd?.();
    };
    await audio.play();
    return;
  }

  // Fallback to Web Speech API when Sarvam key is not configured
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = language === 'hi' ? 'hi-IN' : 'en-IN';
    utterance.onend = () => onEnd?.();
    utterance.onerror = () => onEnd?.();
    window.speechSynthesis.speak(utterance);
  } else {
    onEnd?.();
  }
}
