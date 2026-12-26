/** Balcony photos to a BalconyProfile. Gemma 4 (on Sarvam) reads the photos; sunlight.ts does the sun. */
import { isOverhead } from '@/planner/layout';
import type { Obstruction } from '@/types/contracts';
import { chatJson, imageContent, SARVAM_MODELS, type ImageInput, type JsonSchema } from '@/lib/sarvam';
import { placeOnFloor, VIEWS, type FloorCorners, type View } from './floor';
import { buildSunZones, fetchSunnyShare } from './sunlight';
import type { BalconyMetadata, MountZone, ScannedBalcony, ScannedObstruction, ShadeLevel } from './types';

/**
 * What the model checks for, one by one. Asked for a single list, it skipped
 * half-seen doors; asked about each kind, it finds them.
 */
const CHECKLIST = {
  slidingOrGlassDoor: { type: 'door_swing', label: 'Sliding door' },
  hingedDoor: { type: 'door_swing', label: 'Hinged door' },
  boxedPipeOrWallThatJutsOut: { type: 'protrusion', label: 'Wall projection' },
  kerbOrLedge: { type: 'ledge', label: 'Ledge' },
  pillar: { type: 'pillar', label: 'Pillar' },
  acOutdoorUnit: { type: 'ac_unit', label: 'AC outdoor unit' },
  drain: { type: 'drain', label: 'Drain' },
  metalGrill: { type: 'grill', label: 'Grill' },
  pigeonNet: { type: 'pigeon_net', label: 'Pigeon net' },
  clothesRack: { type: 'other', label: 'Clothes rack' },
  washingMachineOrSink: { type: 'other', label: 'Washing machine or sink' },
  furnitureOrStoredItems: { type: 'other', label: 'Furniture or stored items' },
} as const satisfies Record<string, { type: Obstruction['type']; label: string }>;
type Kind = keyof typeof CHECKLIST;
const KINDS = Object.keys(CHECKLIST) as Kind[];
const PERIMETER: Obstruction['type'][] = ['railing', 'grill', 'pigeon_net'];

const FALLBACK_FT = { length: 8, width: 4, height: 9 };
/** Floor to keep free in front of a door, to open it or step through. */
const DOOR_CLEARANCE_FT = 2.5;
const LIMITS_FT = { length: [2, 40], width: [1.5, 20], height: [6, 14] } as const;

const object = (properties: Record<string, JsonSchema>): JsonSchema => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});
const number = { type: 'number' };
const boolean = { type: 'boolean' };

/** y, x, in the same order as the boxes */
const point = { type: 'array', items: number };

const marked = object({
  photo: number, box_2d: { type: 'array', items: number },
  standsFree: boolean, reachFt: number, lengthFt: number, bottomFt: number, topFt: number,
});

const FOUND_SCHEMA = object(Object.fromEntries(KINDS.map((kind) => [kind, object({ present: boolean, items: { type: 'array', items: marked } })])));

const ROOM_SCHEMA = object({
  isBalcony: boolean,
  photos: {
    type: 'array',
    items: object({
      view: { type: 'string', enum: [...VIEWS] },
      floor: object({ nearLeft: point, nearRight: point, farRight: point, farLeft: point }),
    }),
  },
  lengthFt: number, widthFt: number, heightFt: number,
  hasOverhang: boolean, hasRailing: boolean, hasPowerOutlet: boolean, hasFreeWall: boolean,
  shadeLevel: { type: 'string', enum: ['open', 'partial', 'heavy'] },
  notes: { type: 'array', items: { type: 'string' } },
});

export interface RawItem {
  /** Which photo the box is drawn on, counting from 1 */
  photo: number;
  /** ymin, xmin, ymax, xmax: the order Gemma was trained on */
  box_2d: number[];
  /** On the floor, away from any wall */
  standsFree: boolean;
  reachFt: number; lengthFt: number; bottomFt: number; topFt: number;
}

export interface RawBalcony {
  isBalcony: boolean;
  photos: { view: View; floor: Record<keyof FloorCorners, number[]> }[];
  lengthFt: number; widthFt: number; heightFt: number;
  hasOverhang: boolean; hasRailing: boolean; hasPowerOutlet: boolean; hasFreeWall: boolean;
  shadeLevel: ShadeLevel;
  found: Partial<Record<Kind, { present: boolean; items: RawItem[] }>>;
  /** The ceiling beam, if one was seen */
  beam?: { photo: number; box_2d: number[] };
  notes: string[];
}

export class NotABalconyError extends Error {
  constructor() {
    super('These photos do not look like a balcony. Please try again from the doorway.');
    this.name = 'NotABalconyError';
  }
}

const roomPrompt = (metadata: BalconyMetadata) => `These photos show one Indian apartment balcony. Measure it for a small hydroponic garden.

lengthFt is the long side, along the railing. widthFt runs from the house wall to the railing. heightFt is floor to ceiling.
${metadata.scaleAnchor ? `Scale reference in the photo: ${metadata.scaleAnchor}. Use it to work out sizes.` : 'Judge sizes from familiar objects: a door is about 7 ft tall, a railing about 3.5 ft.'}

All picture coordinates are 0 to 1000 and give y (from the top) before x (from the left).

photos: one entry for each photo, in order.
- view: facing_railing if the camera looks straight out at the railing. railing_on_right or railing_on_left if it looks along the balcony, with the railing down that side of the picture.
- floor: the four corners of the walkable floor in the picture, each as [y, x]. If a near corner is outside the picture, give the point where that floor edge leaves the picture.

shadeLevel: how much nearby buildings or trees block the sky: open, partial or heavy.
hasOverhang: true if a slab or roof covers the balcony. Only report a power outlet you can see.
notes: up to 3 short practical observations. Do not describe people or anything private.
isBalcony: false if the photos do not show a balcony, terrace or similar outdoor space.`;

const FOUND_PROMPT = `These photos show one Indian apartment balcony. Look at the whole picture, including its left, right and top edges, and check for each kind of thing in turn. Mark each item once, on the photo that shows it best. Use present false and no items if there is none.
- slidingOrGlassDoor includes one only partly in the picture.
- kerbOrLedge includes the raised kerb or parapet a railing stands on.
- Leave out the railing itself, a flat ceiling, and anything outside the balcony.
For each item:
- photo: 1 for the first photo. box_2d: a tight box in that photo, [ymin, xmin, ymax, xmax].
- standsFree: true if it stands on the floor. False if it is fixed to, or part of, a wall or the railing side.
- reachFt: how far it sticks out from that wall or side. For things on the floor, how deep they are.
- lengthFt: how long it is along that wall or side, judged from its usual size.
- bottomFt, topFt: how high its lowest and highest points are above the floor.`;

/**
 * Ceiling beams get their own short question for each photo. With any other
 * detail asked for alongside, Gemma 4 mostly misses them (0 to 2 of 6 tries,
 * against 6 of 6 like this).
 */
const BEAM_PROMPT = 'This photo shows an Indian apartment balcony. Look at the whole picture, including its left, right and top edges. Answer about the building itself. box_2d is [ymin,xmin,ymax,xmax], 0-1000 normalised to the image; use [] if not present.';
const bare = object({ present: boolean, box_2d: { type: 'array', items: number } });
const BEAM_SCHEMA = object({ ceilingBeamOrLoweredCeiling: bare, boxedPipeOrWallThatJutsOut: bare, kerbOrLedge: bare });
/** A typical beam. How far it hangs down cannot be judged from the photo. */
const BEAM_FT = { width: 1, drop: 1.5 };

const clamp = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.min(max, Math.max(min, value)) : fallback;
const unit = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
const toPoint = ([y, x]: number[]) => ({ x, y });
const tidy = (value: number, places = 1) => Number(value.toFixed(places));

/** Everything after the model call. `raw` is null when the photos could not be read. */
export async function assembleBalcony(raw: RawBalcony | null, metadata: BalconyMetadata): Promise<ScannedBalcony> {
  const size = (key: 'length' | 'width' | 'height', seen?: number) =>
    tidy(clamp(metadata.measuredFt?.[key] ?? seen, LIMITS_FT[key][0], LIMITS_FT[key][1], FALLBACK_FT[key]));
  const dimensionsFt = { length: size('length', raw?.lengthFt), width: size('width', raw?.widthFt), height: size('height', raw?.heightFt) };
  const { length, width, height } = dimensionsFt;

  const seen = KINDS.flatMap((kind) => (raw?.found[kind]?.items ?? []).map((item) => ({ ...CHECKLIST[kind], item })));
  const beam = raw?.beam && {
    type: 'protrusion' as const, label: 'Beam overhead',
    item: { ...raw.beam, standsFree: false, reachFt: BEAM_FT.width, lengthFt: length, bottomFt: height - BEAM_FT.drop, topFt: height },
  };
  const obstructions = [...seen, ...(beam ? [beam] : [])].flatMap(({ type, label, item }): ScannedObstruction[] => {
    const photo = raw?.photos[item.photo - 1] ?? raw?.photos[0];
    const [top, left, bottom, right] = item.box_2d;
    if (!photo || ![top, left, bottom, right].every(Number.isFinite) || right <= left || bottom <= top) return [];
    const isDoor = type === 'door_swing';
    const isFlat = isDoor || type === 'ledge' || PERIMETER.includes(type);
    const place = placeOnFloor({
      box: { left, top, right, bottom },
      anchor: item === beam?.item ? 'ceiling' : item.standsFree && !isFlat ? 'floor' : 'side',
      reachFt: isDoor ? DOOR_CLEARANCE_FT : clamp(item.reachFt, 0.2, 6, 1),
      lengthFt: clamp(item.lengthFt, 0.2, dimensionsFt.length, 2),
      flat: isFlat,
    }, photo.view, {
      nearLeft: toPoint(photo.floor.nearLeft), nearRight: toPoint(photo.floor.nearRight),
      farRight: toPoint(photo.floor.farRight), farLeft: toPoint(photo.floor.farLeft),
    }, dimensionsFt);
    const x = tidy(unit(place.x), 2);
    const z = tidy(unit(place.z), 2);
    const bounds = { x, z, width: tidy(Math.min(unit(place.width), 1 - x), 2), depth: tidy(Math.min(unit(place.depth), 1 - z), 2) };
    if (!bounds.width || !bounds.depth) return [];
    const from = isDoor ? 0 : item.bottomFt;
    const to = item.topFt;
    const heightFt = from >= 0 && to > from ? { from: tidy(Math.min(from, height)), to: tidy(Math.min(to, height)) } : undefined;
    return [{ type, label, bounds, ...(heightFt && { heightFt }) }];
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
      const photos = images.slice(0, 3);
      const ask = <T>(prompt: string, name: string, schema: JsonSchema, shown = photos) => chatJson<T>(
        [{ role: 'user', content: imageContent(prompt, shown) }],
        { name, schema },
        { model: SARVAM_MODELS.photo, temperature: 0.1, timeoutMs: 45_000, retries: 3 }, // several calls at once can hit the rate limit
      );
      const [room, found, ...beams] = await Promise.all([
        ask<Omit<RawBalcony, 'found' | 'beam'>>(roomPrompt(metadata), 'balcony_room', ROOM_SCHEMA),
        ask<RawBalcony['found']>(FOUND_PROMPT, 'balcony_items', FOUND_SCHEMA),
        ...photos.map((image) => ask<{ ceilingBeamOrLoweredCeiling: { present: boolean; box_2d: number[] } }>(BEAM_PROMPT, 'balcony_beam', BEAM_SCHEMA, [image])
          .catch(() => null)), // a missed beam is no reason to lose the scan
      ]);
      const seenOn = beams.findIndex((beam) => beam?.ceilingBeamOrLoweredCeiling?.present);
      const beam = beams[seenOn]?.ceilingBeamOrLoweredCeiling;
      raw = { ...room, found, ...(beam && { beam: { photo: seenOn + 1, box_2d: beam.box_2d } }) };
    } catch (error) {
      console.warn('[vision] balcony photos not analysed:', error);
    }
  }
  if (raw && !raw.isBalcony) throw new NotABalconyError();
  return assembleBalcony(raw, metadata);
}
