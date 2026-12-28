import type { AgronomyKbEntry } from '@/types/contracts';

/**
 * Fetches grounded hydroponic agronomy knowledge chunks from Supabase `agronomy_kb`
 * for both the GLM 5.3 Generative Brain and Dr. Spinach's VLM + RAG diagnostic pipeline.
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

const FALLBACK_DIAGNOSTIC_PROTOCOLS: AgronomyKbEntry[] = [
  {
    id: 'diag-nitrogen-ph-lockout',
    topic: 'diagnostic_protocol',
    title: 'Nitrogen Deficiency / High-pH Lockout (Older Lower Leaves)',
    tags: ['yellowing', 'lower_older', 'uniform_yellow', 'nitrogen', 'ph'],
    content:
      'Older lower leaves turn pale uniform yellow while new center leaves stay green. Test pH (target 5.8–6.4 using 1/4 tsp vinegar if >6.8) and top up half-strength Hydro A+B nutrients.',
    structured_specs: { status: 'nutrient_deficiency', followUpDays: 4 },
  },
  {
    id: 'diag-high-ec-tip-burn',
    topic: 'diagnostic_protocol',
    title: 'Nutrient Burn / High-EC Salt Spike (Crispy Brown Tips)',
    tags: ['brown_tips', 'crispy_edges', 'tip_burn', 'ec'],
    content:
      'Crispy brown leaf edges from water evaporation concentrating salts. Dilute reservoir with 2–4 L plain water immediately; do not add fertilizer.',
    structured_specs: { status: 'nutrient_deficiency', followUpDays: 3 },
  },
  {
    id: 'diag-heat-pause-vs-pump',
    topic: 'diagnostic_protocol',
    title: 'Afternoon Heat Wilting vs. Pump / Oxygen Failure',
    tags: ['drooping', 'wilting', 'heat', 'pump'],
    content:
      'Limp leaves without spots. Check pump hum and water level; if leaves perk up by 6 PM, drop a sealed frozen water bottle into the tank at 2 PM on hot days.',
    structured_specs: { status: 'light_stress', followUpDays: 1 },
  },
  {
    id: 'diag-powdery-mildew',
    topic: 'diagnostic_protocol',
    title: 'Powdery Mildew (White Dusty Spots)',
    tags: ['white_spots', 'powder', 'mildew', 'fungus'],
    content:
      'White dusty patches on upper leaves. Snip spotted leaves, improve airflow, and mist at dusk with 1/2 tsp baking soda + 1/2 tsp neem oil in 1L water.',
    structured_specs: { status: 'pest_or_rot', followUpDays: 4 },
  },
  {
    id: 'diag-healthy-baseline',
    topic: 'diagnostic_protocol',
    title: 'Healthy Hydroponic Plant Baseline',
    tags: ['healthy', 'green', 'firm'],
    content:
      'Even rich green color and firm stems with zero spotting. Keep your current pH/water routine and harvest outer leaves in the morning.',
    structured_specs: { status: 'healthy', followUpDays: 7 },
  },
];

/**
 * Retrieves top matching hydroponic diagnostic protocols from Supabase `agronomy_kb`
 * using tag overlap first, then falling back to all diagnostic protocols if no tags hit.
 */
export async function fetchDiagnosticProtocols(
  tags: string[],
  limit = 4
): Promise<AgronomyKbEntry[]> {
  const cleanTags = [
    ...new Set(
      tags
        .map((t) => t.toLowerCase().replace(/[^a-z0-9_]/g, ''))
        .filter((t) => t.length >= 2)
    ),
  ];

  let matched = cleanTags.length
    ? await fetchAgronomyKnowledge({
        topics: ['diagnostic_protocol'],
        tags: cleanTags,
        limit,
      })
    : [];

  if (matched.length < 2) {
    const all = await fetchAgronomyKnowledge({
      topics: ['diagnostic_protocol'],
      limit: 10,
    });
    if (all.length > 0) {
      const seen = new Set(matched.map((m) => m.id));
      for (const entry of all) {
        if (!seen.has(entry.id) && matched.length < Math.max(limit, 5)) {
          matched.push(entry);
          seen.add(entry.id);
        }
      }
    }
  }

  return matched.length > 0 ? matched : FALLBACK_DIAGNOSTIC_PROTOCOLS;
}
