/**
 * Shared Sarvam API client. SERVER ONLY: it reads SARVAM_API_KEY, so import it
 * from route handlers, never from a 'use client' module.
 *
 * Endpoints and model IDs checked against docs.sarvam.ai on 2026-12-25.
 */
import type { LanguagePreference } from '@/types/contracts';

const BASE_URL = 'https://api.sarvam.ai';

export const SARVAM_MODELS = {
  /** Saaras: speech to text */
  stt: 'saaras:v4',
  /** Bulbul: text to speech */
  tts: 'bulbul:v4-flash',
  /** Real-time dialogue and per-turn extraction (no reasoning, low latency) */
  dialogue: 'sarvam-105b-conversations',
  /** Slower, higher-quality writing. This is the model behind the Indus app. */
  reasoning: 'sarvam-105b',
  /** Photos (balcony, leaves). Sarvam-hosted; takes base64 images only. */
  photo: 'gemma4',
  /** Sarvam Vision: documents such as grocery bills */
  document: 'sarvam-vision-v1',
} as const;

type Effort = 'low' | 'high' | 'max';
/** Any OpenAI-style address works: with or without /chat/completions at the end */
const factoryUrl = (): string =>
  `${(process.env.SARVAM_TOKEN_FACTORY_URL?.trim() || `${BASE_URL}/v2`).replace(/\/+$/, '').replace(/\/chat\/completions$/, '')}/chat/completions`;

/**
 * GLM 5.3 on Sarvam's Token Factory explains plans and answers questions about
 * them (src/planner/advice.ts). Tried in order. Set
 * SARVAM_TOKEN_FACTORY_MODEL to put another model first, and
 * SARVAM_TOKEN_FACTORY_EFFORT to low, high or max.
 *
 * Measured 2026-12-28 with a short prompt: Flash on low answers in about 7 s,
 * GLM 5.3 on low in about 11 s. A prompt with room to puzzle takes far longer. GLM 5.3 on high took 90 s and spent every token on thinking.
 */
export function designerModels(): (ChatOptions & { model: string })[] {
  const chosen = process.env.SARVAM_TOKEN_FACTORY_MODEL?.trim();
  const effort = (['low', 'high', 'max'] as const).find((value) => value === process.env.SARVAM_TOKEN_FACTORY_EFFORT?.trim()) ?? 'low';
  return [...new Set([...(chosen ? [chosen] : []), 'glm5.3-flash', 'glm5.3'])].slice(0, 2).map((model) => ({
    model, url: factoryUrl(), reasoningEffort: effort, temperature: 0.4, maxTokens: 6000, timeoutMs: 25_000, retries: 0,
  }));
}

const TTS_SPEAKERS: Record<LanguagePreference, string> = {
  en: 'simran_en_customer',
  hi: 'ishita_hi_ads',
  hinglish: 'shubh_enhi_ads',
};

export class SarvamError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'SarvamError';
  }
}

export interface ImageInput {
  /** Raw base64, without a data: prefix */
  base64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
}

export type JsonSchema = Record<string, unknown>;

export const hasSarvamKey = (): boolean => Boolean(process.env.SARVAM_API_KEY);

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface RequestOptions {
  method?: 'GET' | 'POST';
  json?: unknown;
  /** A factory, because a consumed FormData body cannot be re-sent on retry */
  form?: () => FormData;
  headers?: Record<string, string>;
  timeoutMs?: number;
  retries?: number;
  signal?: AbortSignal;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const key = process.env.SARVAM_API_KEY;
  if (!key) throw new SarvamError('SARVAM_API_KEY is not set. Add it to .env.local.');
  const { method = 'POST', json, form, headers, timeoutMs = 30_000, retries = 2, signal } = options;

  for (let attempt = 0; ; attempt++) {
    let failure: SarvamError;
    let retryAfterMs = 0;
    try {
      const response = await fetch(path.startsWith('/') ? BASE_URL + path : path, {
        method,
        headers: {
          'api-subscription-key': key,
          ...(json === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...headers,
        },
        body: json === undefined ? form?.() : JSON.stringify(json),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
      });
      if (response.ok) return (await response.json()) as T;
      const detail = (await response.text()).slice(0, 300);
      retryAfterMs = Number(response.headers.get('retry-after')) * 1000 || 0;
      failure = new SarvamError(
        `Sarvam ${path} returned ${response.status}: ${detail}`,
        response.status,
        response.status === 429 || response.status >= 500,
      );
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      failure = new SarvamError(`Sarvam ${path} failed: ${reason}`, undefined, true);
    }
    if (!failure.retryable || attempt >= retries) throw failure;
    await sleep(Math.min(5_000, retryAfterMs || 400 * 2 ** attempt));
  }
}

// --- chat -------------------------------------------------------------------

export type ChatContent =
  | string
  | ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[];

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: ChatContent;
}

export interface ChatOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  retries?: number;
  /** GLM only. Thinking counts towards maxTokens and cannot be turned off. */
  reasoningEffort?: Effort;
  /** Full address, when it is not Sarvam's usual one */
  url?: string;
  /** Stops the call early */
  signal?: AbortSignal;
}

interface ChatResponse {
  choices?: { message?: { content?: string | null }; finish_reason?: string }[];
}

async function complete(
  messages: ChatMessage[],
  { model = SARVAM_MODELS.dialogue, temperature = 0.2, maxTokens = 1500, timeoutMs, retries, reasoningEffort, url, signal }: ChatOptions,
  extra: Record<string, unknown> = {},
): Promise<string> {
  const response = await request<ChatResponse>(url ?? '/v2/chat/completions', {
    json: { model, messages, temperature, max_tokens: maxTokens, ...(reasoningEffort && { reasoning_effort: reasoningEffort }), ...extra },
    timeoutMs,
    retries,
    signal,
  });
  const choice = response.choices?.[0];
  const content = choice?.message?.content?.trim();
  if (!content) throw new SarvamError(`${model} returned no text (${choice?.finish_reason ?? 'unknown'})`);
  return content;
}

export const chat = (messages: ChatMessage[], options: ChatOptions = {}): Promise<string> =>
  complete(messages, options);

/**
 * Chat with a JSON-Schema-constrained reply. The result is `unknown`-shaped in
 * practice: callers must still range-check values before trusting them.
 */
export async function chatJson<T>(
  messages: ChatMessage[],
  schema: { name: string; schema: JsonSchema },
  options: ChatOptions = {},
): Promise<T> {
  // Spelled out in the prompt too: with response_format alone, Sarvam was measured
  // opening an object and then sending blank lines until it ran out of tokens.
  const instructions: ChatMessage = {
    role: 'system',
    content: `Reply with JSON matching this schema:\n${JSON.stringify(schema.schema)}`,
  };
  const [first, ...rest] = messages;
  const prompted: ChatMessage[] = first?.role === 'system' && typeof first.content === 'string'
    ? [{ role: 'system', content: `${first.content}\n\n${instructions.content}` }, ...rest]
    : [instructions, ...messages];
  const text = await complete(prompted, options, {
    response_format: { type: 'json_schema', json_schema: { ...schema, strict: true } },
  });
  try {
    return JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '')) as T;
  } catch {
    throw new SarvamError(`${schema.name}: the reply was not valid JSON`);
  }
}

/** One request may carry at most 10 MiB, base64 included. */
const MAX_IMAGE_CHARS = 9.5 * 1024 * 1024;

export function imageContent(prompt: string, images: ImageInput[]): ChatContent {
  const total = images.reduce((sum, image) => sum + image.base64.length, 0);
  if (total > MAX_IMAGE_CHARS) {
    throw new SarvamError('Photos are too large. Resize them to about 1600 px before uploading.', 413);
  }
  return [
    { type: 'text', text: prompt },
    ...images.map((image) => ({
      type: 'image_url' as const,
      image_url: { url: `data:${image.mimeType};base64,${image.base64}` },
    })),
  ];
}

// --- speech -----------------------------------------------------------------

export interface Transcription {
  transcript: string;
  languageCode: string | null;
}

/** Saaras. Clips must be 30 seconds or shorter. */
export async function transcribe(
  audio: Blob,
  options: { keyterms?: string[]; languageCode?: string; fileName?: string } = {},
): Promise<Transcription> {
  const response = await request<{ transcript: string; language_code: string | null }>('/speech-to-text', {
    form: () => {
      const form = new FormData();
      form.append('file', audio, options.fileName ?? 'turn.webm');
      form.append('model', SARVAM_MODELS.stt);
      form.append('mode', 'codemix');
      form.append('language_code', options.languageCode ?? 'unknown');
      if (options.keyterms?.length) {
        form.append('keyterms', JSON.stringify(options.keyterms.slice(0, 50)));
      }
      return form;
    },
  });
  return { transcript: response.transcript.trim(), languageCode: response.language_code };
}

/** Bulbul. Returns base64 WAV, ready for `new Audio('data:audio/wav;base64,' + ...)`. */
export async function speak(text: string, language: LanguagePreference): Promise<string> {
  const response = await request<{ audios: string[] }>('/text-to-speech', {
    json: {
      text: text.slice(0, 2500),
      model: SARVAM_MODELS.tts,
      language_code: language === 'en' ? 'en-IN' : 'hi-IN',
      speaker: TTS_SPEAKERS[language],
    },
  });
  const audio = response.audios?.[0];
  if (!audio) throw new SarvamError('Bulbul returned no audio');
  return audio;
}

// --- documents --------------------------------------------------------------

/** Sarvam Vision Extract: submit, poll to a terminal status, return the fields. */
export async function extractDocument<T>(
  image: ImageInput,
  schema: JsonSchema,
  options: { instructions?: string; language?: string; timeoutMs?: number; pollMs?: number } = {},
): Promise<T> {
  const { timeoutMs = 60_000, pollMs = 1_500 } = options;
  if (image.mimeType === 'image/webp') {
    throw new SarvamError('Sarvam Vision accepts JPEG or PNG bills, not WebP.', 415);
  }
  const extension = image.mimeType === 'image/png' ? 'png' : 'jpg';
  const job = await request<{ job_id: string }>('/doc-ai/v1/job/extract', {
    // Makes a retried submission return the same job instead of billing twice.
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    form: () => {
      const form = new FormData();
      const bytes = Buffer.from(image.base64, 'base64');
      form.append('file', new Blob([bytes], { type: image.mimeType }), `bill.${extension}`);
      form.append('schema', JSON.stringify(schema));
      form.append('model', SARVAM_MODELS.document);
      form.append('auto_orient', 'true');
      if (options.language) form.append('language', options.language);
      if (options.instructions) form.append('instructions', options.instructions);
      return form;
    },
  });

  const path = `/doc-ai/v1/job/${encodeURIComponent(job.job_id)}`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { status, error } = await request<{ status: string; error?: { message?: string } }>(
      `${path}/status`,
      { method: 'GET' },
    );
    if (status === 'completed' || status === 'partially_completed') {
      return (await request<{ result: T }>(`${path}/results`, { method: 'GET' })).result;
    }
    if (status === 'failed' || status === 'rejected') {
      throw new SarvamError(`Sarvam Vision could not read the bill: ${error?.message ?? status}`);
    }
    await sleep(pollMs);
  }
  throw new SarvamError('Sarvam Vision took too long to read the bill', undefined, true);
}
