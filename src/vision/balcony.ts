/** Balcony photos to a BalconyProfile. Gemma 4 (on Sarvam) reads the photos; sunlight.ts does the sun. */
import { isOverhead } from '@/planner/layout';
import type { Obstruction } from '@/types/contracts';
import { chatJson, imageContent, SARVAM_MODELS, type ImageInput, type JsonSchema } from '@/lib/sarvam';
import { buildSunZones, fetchSunnyShare } from './sunlight';
import type { BalconyMetadata, MountZone, ScannedBalcony, ScannedObstruction, ShadeLevel } from './types';

const OBSTRUCTION_TYPES = [
  'ac_unit', 'door_swing', 'drain', 'railing', 'pillar', 'grill', 'pigeon_net', 'ledge', 'protrusion', 'other',
] as const satisfies readonly Obstruction['type'][];
type ObstructionType = (typeof OBSTRUCTION_TYPES)[number];
const PERIMETER: ObstructionType[] = ['railing', 'grill', 'pigeon_net'];

/** Where the camera stood. The code turns this into the contract's left-to-right axis. */
const VIEWS = ['facing_railing', 'railing_on_right', 'railing_on_left'] as const;
type View = (typeof VIEWS)[number];

const FALLBACK_FT = { length: 8, width: 4, height: 9 };
const LIMITS_FT = { length: [2, 40], width: [1.5, 20], height: [6, 14] } as const;

const object = (properties: Record<string, JsonSchema>): JsonSchema => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});
const number = { type: 'number' };
const boolean = { type: 'boolean' };

const SCHEMA = object({
  isBalcony: boolean,
  view: { type: 'string', enum: [...VIEWS] },
  lengthFt: number, widthFt: number, heightFt: number,
  hasOverhang: boolean, hasRailing: boolean, hasPowerOutlet: boolean, hasFreeWall: boolean,
  shadeLevel: { type: 'string', enum: ['open', 'partial', 'heavy'] },
  obstructions: {
    type: 'array',
    items: object({
      label: { type: 'string' }, type: { type: 'string', enum: [...OBSTRUCTION_TYPES] },
      alongFrom: number, alongTo: number, acrossFrom: number, acrossTo: number, bottomFt: number, topFt: number,
    }),
  },
  notes: { type: 'array', items: { type: 'string' } },
});

interface RawObstruction {
  type: ObstructionType;
  label: string;
  /** 0 to 1 along the length: from the left end when facing the railing, otherwise from the camera's end */
  alongFrom: number; alongTo: number;
  /** 0 to 1 from the house wall to the railing */
  acrossFrom: number; acrossTo: number;
  bottomFt: number; topFt: number;
}

export interface RawBalcony {
  isBalcony: boolean;
  view: View;
  lengthFt: number; widthFt: number; heightFt: number;
  hasOverhang: boolean; hasRailing: boolean; hasPowerOutlet: boolean; hasFreeWall: boolean;
  shadeLevel: ShadeLevel;
  obstructions: RawObstruction[];
  notes: string[];
}

export class NotABalconyError extends Error {
  constructor() {
    super('These photos do not look like a balcony. Please try again from the doorway.');
    this.name = 'NotABalconyError';
  }
}

const prompt = (metadata: BalconyMetadata) => `These photos show one Indian apartment balcony. Measure it for a small hydroponic garden.

view: where the camera stood in the first photo. facing_railing: looking straight out at the railing. railing_on_right or railing_on_left: looking along the balcony, with the railing down that side of the picture.

length is the long side, along the railing. width runs from the house wall to the railing. height is floor to ceiling. All in feet.
${metadata.scaleAnchor ? `Scale reference in the photo: ${metadata.scaleAnchor}. Use it to work out sizes.` : 'Judge sizes from familiar objects: a door is about 7 ft tall, a railing about 3.5 ft.'}

obstructions: go around the balcony in order (house wall, far end, railing side, ceiling, floor) and list every item that takes space:
- ledge: a low raised kerb, step or shelf, including the kerb or parapet a railing stands on
- protrusion: part of the building that sticks out into the balcony, such as a beam under the ceiling, a boxed-in pipe or a wall that juts out
- pillar: a column that stands from floor to ceiling
- door_swing: the floor needed to open or walk through each door, hinged or sliding, about 2.5 ft in front of it
- ac_unit, drain, grill, pigeon_net
- other: things such as a stool, washing machine or wall-mounted clothes rack
Do not list the railing itself, the ceiling slab, or anything outside the balcony.
Give each item's position as fractions from 0 to 1:
- alongFrom, alongTo: along the length. If view is facing_railing, 0 is the left end. Otherwise 0 is the end nearest the camera and 1 is the far end. Distant things look small and bunched together, so something close to the far wall is near 1.
- acrossFrom, acrossTo: 0 is the house wall and 1 is the railing.
bottomFt, topFt: how high its lowest and highest points are above the floor. 0 means it stands on the floor.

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

  const obstructions = (raw?.obstructions ?? []).flatMap((item): ScannedObstruction[] => {
    // Facing the railing with it on your right means turning right, so the far end becomes the left end.
    const flip = raw?.view === 'railing_on_right';
    const along = [unit(item.alongFrom), unit(item.alongTo)].map((value) => (flip ? 1 - value : value)).sort((a, b) => a - b);
    const across = [unit(item.acrossFrom), unit(item.acrossTo)].sort((a, b) => a - b);
    const bounds = { x: tidy(along[0], 2), z: tidy(across[0], 2), width: tidy(along[1] - along[0], 2), depth: tidy(across[1] - across[0], 2) };
    if (!OBSTRUCTION_TYPES.includes(item.type) || !bounds.width || !bounds.depth) return [];
    const { bottomFt: from, topFt: to } = item;
    const heightFt = from >= 0 && to > from ? { from: tidy(Math.min(from, height)), to: tidy(Math.min(to, height)) } : undefined;
    return [{ type: item.type, label: item.label.slice(0, 60), bounds, ...(heightFt && { heightFt }) }];
  });
  const blockedShare = obstructions
    .filter((item) => !PERIMETER.includes(item.type) && !isOverhead(item))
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
