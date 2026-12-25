/** Balcony photos to a BalconyProfile. Gemma 4 (on Sarvam) reads the photos; sunlight.ts does the sun. */
import type { Obstruction } from '@/types/contracts';
import { chatJson, imageContent, SARVAM_MODELS, type ImageInput, type JsonSchema } from '@/lib/sarvam';
import { buildSunZones, fetchSunnyShare } from './sunlight';
import type { BalconyMetadata, MountZone, ScannedBalcony, ShadeLevel } from './types';

/** What the approved contract adds to Obstruction.type */
const OBSTRUCTION_TYPES = ['ac_unit', 'door_swing', 'drain', 'railing', 'pillar', 'grill', 'pigeon_net', 'other'] as const;
type ObstructionType = (typeof OBSTRUCTION_TYPES)[number];
const PERIMETER: ObstructionType[] = ['railing', 'grill', 'pigeon_net'];

const FALLBACK_FT = { length: 8, width: 4, height: 9 };
const LIMITS_FT = { length: [2, 40], width: [1.5, 20], height: [6, 14] } as const;

const object = (properties: Record<string, JsonSchema>): JsonSchema => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});
const number = { type: 'number' };
const boolean = { type: 'boolean' };

const SCHEMA = object({
  isBalcony: boolean,
  lengthFt: number, widthFt: number, heightFt: number,
  hasOverhang: boolean, hasRailing: boolean, hasPowerOutlet: boolean, hasFreeWall: boolean,
  shadeLevel: { type: 'string', enum: ['open', 'partial', 'heavy'] },
  obstructions: {
    type: 'array',
    items: object({
      type: { type: 'string', enum: [...OBSTRUCTION_TYPES] }, label: { type: 'string' },
      x: number, z: number, width: number, depth: number,
    }),
  },
  notes: { type: 'array', items: { type: 'string' } },
});

export interface RawBalcony {
  isBalcony: boolean;
  lengthFt: number; widthFt: number; heightFt: number;
  hasOverhang: boolean; hasRailing: boolean; hasPowerOutlet: boolean; hasFreeWall: boolean;
  shadeLevel: ShadeLevel;
  obstructions: { type: ObstructionType; label: string; x: number; z: number; width: number; depth: number }[];
  notes: string[];
}

export class NotABalconyError extends Error {
  constructor() {
    super('These photos do not look like a balcony. Please try again from the doorway.');
    this.name = 'NotABalconyError';
  }
}

const prompt = (metadata: BalconyMetadata) => `These photos show one Indian apartment balcony. Measure it for a small hydroponic garden.

Imagine standing at the door looking out. length runs left to right along the railing; width runs from the house wall out to the railing; height is floor to ceiling. All in feet.
${metadata.scaleAnchor ? `Scale reference in the photo: ${metadata.scaleAnchor}. Use it to work out sizes.` : 'Judge sizes from familiar objects: a door is about 7 ft tall, a railing about 3.5 ft.'}

obstructions: anything on the floor or edge that takes space (AC outdoor unit, the area a door swings through, drain, pillar, washing machine as "other", grill, pigeon net). Give each as fractions from 0 to 1: x and z are the corner nearest the left end and the house wall, width is along the length, depth is towards the railing.
shadeLevel: how much nearby buildings or trees block the sky: open, partial or heavy.
hasOverhang: true if a slab or roof covers the balcony. Only report a power outlet you can see.
notes: up to 3 short practical observations. Do not describe people or anything private.
isBalcony: false if the photos do not show a balcony, terrace or similar outdoor space.`;

const clamp = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.min(max, Math.max(min, value)) : fallback;
const unit = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
const tidy = (value: number, places = 1) => Number(value.toFixed(places));

/** Everything after the model call. `raw` is null when the photos could not be read. */
export async function assembleBalcony(raw: RawBalcony | null, metadata: BalconyMetadata): Promise<ScannedBalcony> {
  const size = (key: 'length' | 'width' | 'height', seen?: number) =>
    tidy(clamp(metadata.measuredFt?.[key] ?? seen, LIMITS_FT[key][0], LIMITS_FT[key][1], FALLBACK_FT[key]));
  const dimensionsFt = { length: size('length', raw?.lengthFt), width: size('width', raw?.widthFt), height: size('height', raw?.heightFt) };
  const { length, width, height } = dimensionsFt;

  const obstructions = (raw?.obstructions ?? []).flatMap((item) => {
    const x = unit(item.x);
    const z = unit(item.z);
    const bounds = { x, z, width: tidy(Math.min(unit(item.width), 1 - x), 2), depth: tidy(Math.min(unit(item.depth), 1 - z), 2) };
    if (!OBSTRUCTION_TYPES.includes(item.type) || !bounds.width || !bounds.depth) return [];
    // grill and pigeon_net are approved but may not be in contracts.ts yet.
    return [{ type: item.type as Obstruction['type'], label: item.label.slice(0, 60), bounds }];
  });
  const blockedShare = obstructions
    .filter(({ type }) => !PERIMETER.includes(type as ObstructionType))
    .reduce((sum, { bounds }) => sum + bounds.width * bounds.depth, 0);

  const shadeLevel = raw?.shadeLevel ?? 'partial';
  const hasOverhang = raw?.hasOverhang ?? true;
  const { sunnyShare, source } = await fetchSunnyShare(metadata.location);
  const sunZones = buildSunZones(width, {
    facing: metadata.compassDirection, latitude: metadata.location?.lat, heightFt: height, hasOverhang, shadeLevel, sunnyShare,
  });

  const hasRailing = raw?.hasRailing ?? false;
  const mountZones: MountZone[] = [
    ...(hasRailing ? [{ id: 'mount-railing', kind: 'railing' as const, startFt: { x: 0, y: 3, z: width }, endFt: { x: length, y: 3, z: width } }] : []),
    ...(raw?.hasFreeWall ? [{ id: 'mount-wall', kind: 'wall' as const, startFt: { x: 0, y: 4, z: 0 }, endFt: { x: length, y: 4, z: 0 } }] : []),
  ];
  const measured = metadata.measuredFt?.length !== undefined && metadata.measuredFt.width !== undefined;

  return {
    id: `balcony-${crypto.randomUUID()}`,
    dimensionsFt,
    usableAreaSqFt: tidy(length * width * Math.max(0, 1 - blockedShare)),
    compassDirection: metadata.compassDirection,
    avgDailySunHours: tidy(sunZones.reduce((sum, zone) => sum + zone.estimatedSunHours * zone.bounds.depth, 0)),
    hasOverhang,
    hasRailingMount: hasRailing,
    hasPowerOutletNearby: metadata.hasPowerOutletNearby ?? raw?.hasPowerOutlet ?? false,
    sunZones,
    obstructions,
    notes: [
      ...(raw ? raw.notes.slice(0, 3) : ['The photos could not be read, so this uses typical values. Please check them.']),
      ...(measured ? [] : ['Sizes are estimated. Measure the length and width before buying anything.']),
      ...(source === 'fallback' ? ['Sunlight uses typical Indian weather, not your location.'] : []),
    ],
    mountZones,
    shadeLevel,
    ...(metadata.location && { location: metadata.location }),
    sunSource: source,
    dimensionConfidence: measured ? 'measured' : 'estimated',
  };
}

/**
 * Takes 1 to 3 photos. If the model is unavailable it still returns a profile
 * from the metadata, with a note saying so. Throws NotABalconyError when the
 * photos show something else.
 */
export async function analyzeBalcony(images: ImageInput[], metadata: BalconyMetadata): Promise<ScannedBalcony> {
  let raw: RawBalcony | null = null;
  if (images.length) {
    try {
      raw = await chatJson<RawBalcony>(
        [{ role: 'user', content: imageContent(prompt(metadata), images.slice(0, 3)) }],
        { name: 'balcony_scan', schema: SCHEMA },
        { model: SARVAM_MODELS.photo, temperature: 0.1, timeoutMs: 45_000, retries: 1 },
      );
    } catch (error) {
      console.warn('[vision] balcony photos not analysed:', error);
    }
  }
  if (raw && !raw.isBalcony) throw new NotABalconyError();
  return assembleBalcony(raw, metadata);
}
