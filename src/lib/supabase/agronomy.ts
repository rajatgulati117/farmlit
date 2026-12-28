import type { AgronomyKbEntry } from '@/types/contracts';

/**
 * Fetches grounded hydroponic agronomy knowledge chunks from Supabase `agronomy_kb`
 * for the GLM 5.3 Generative Agro-Engineer Brain (RAG).
 * Safe to call from server routes (`src/planner/` or `src/app/api/`).
 */
export async function fetchAgronomyKnowledge(options?: {
  topics?: AgronomyKbEntry['topic'][];
  tags?: string[];
  limit?: number;
}): Promise<AgronomyKbEntry[]> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!url || !key) {
    return [];
  }

  const params = new URLSearchParams();
  params.set('select', 'id,topic,title,tags,content,structured_specs');
  if (options?.topics?.length) {
    params.set('topic', `in.(${options.topics.join(',')})`);
  }
  if (options?.tags?.length) {
    params.set('tags', `ov.{${options.tags.join(',')}}`);
  }
  if (options?.limit) {
    params.set('limit', String(options.limit));
  }

  try {
    const res = await fetch(`${url}/rest/v1/agronomy_kb?${params.toString()}`, {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
      },
      cache: 'no-store',
    });
    if (!res.ok) return [];
    const data = (await res.json()) as AgronomyKbEntry[];
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}
