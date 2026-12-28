/** The five stages behind a plan, in words. Every number is read from the finished plan or the balcony. */
import { CROPS, isCropId, type CropId, type FeedGroup } from '@/data/crops';
import type { PlantPlacement3D, ReasoningStep } from '@/types/contracts';
import { round, type Space } from './layout';
import { CROP_CARDS } from './rag/crops';
import { MAX_POD_HEIGHT_FT } from './rag/hardware';
import type { PlannedStructure, PlannedZone, TankPlan } from './types';

/** What only the caller knows: who proposed the structures, and what the checks changed */
export interface DesignNotes {
  model?: string; why?: string;
  /** True when the model chose the structures and our planner chose what grows in them */
  ownCrops?: boolean;
  repairs?: string[]; addedPlants?: number;
}

const shortName = (id: string): string => (isCropId(id) ? CROPS[id].name.replace(/\s*\(.*\)/, '') : id);
const listed = (items: string[]): string => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0] ?? '');
const FEED_WORDS: Record<FeedGroup, string> = { mild: 'Mild', medium: 'Medium', strong: 'Strong' };

/** The shared contract calls the strongest feed "heavy" */
const ZONE_GROUP = { mild: 'mild', medium: 'medium', strong: 'heavy' } as const;
export const zoneId = (feed: FeedGroup): string => `zone-${feed}`;

export function zonesFor(tanks: TankPlan[], placements: PlantPlacement3D[], structures: PlannedStructure[]): PlannedZone[] {
  return (['mild', 'medium', 'strong'] as const).flatMap((feed) => {
    const own = tanks.filter((tank) => tank.feed === feed);
    if (!own.length) return [];
    const cropIds = [...new Set(own.flatMap((tank) => tank.cropIds))];
    const range = (key: 'ecRange' | 'phRange'): [number, number] => [Math.max(...own.map((tank) => tank[key][0])), Math.min(...own.map((tank) => tank[key][1]))];
    const names = listed(cropIds.map(shortName));
    return [{
      id: zoneId(feed), label: `${FEED_WORDS[feed]} feed`, feedGroup: ZONE_GROUP[feed], cropIds,
      structureIds: structures.filter(({ id }) => own.some((tank) => tank.structureId === id)).map(({ id }) => id),
      rationale: cropIds.length > 1 ? `${names} can all live on this feed.` : `${names} has this feed to itself.`,
      reservoirLiters: own.reduce((sum, { liters }) => sum + liters, 0),
      // A crop belongs to one feed group, so its plants all stand in this zone.
      plants: placements.filter(({ cropId }) => cropIds.includes(cropId)).length,
      ecRange: range('ecRange'), phRange: range('phRange'),
    }];
  });
}

export function explainDesign({ space, usableSqFt, demand, spareCrops, structures, plants, zones, notes }: {
  space: Space; usableSqFt: number; demand: Map<CropId, number>; spareCrops: CropId[];
  structures: PlannedStructure[]; plants: number; zones: PlannedZone[]; notes: DesignNotes;
}): ReasoningStep[] {
  const { balcony } = space;
  const { length, width, height } = balcony.dimensionsFt;
  const hours = balcony.sunZones.map(({ estimatedSunHours }) => estimatedSunHours);
  const brightest = hours.length ? Math.max(...hours) : balcony.avgDailySunHours;
  // Something overhead takes no floor
  const inTheWay = balcony.obstructions.filter(({ type, heightFt }) => !['railing', 'grill', 'pigeon_net'].includes(type) && !(heightFt && heightFt.from >= MAX_POD_HEIGHT_FT)).map(({ label }) => label.toLowerCase());
  const NEED = { full: 6, partial: 4, low: 2.5 };
  const growable = CROP_CARDS.filter(({ id, sun }) => spareCrops.includes(id) && brightest >= NEED[sun] / 2);
  const pods = [...demand].filter(([id]) => growable.some((card) => card.id === id))
    .map(([id, grams]) => `${shortName(id)} ${Math.ceil(grams / CROPS[id].yieldGramsPerPodPerMonth)}`);
  const clash = zones.length > 1;
  const units = structures.map(({ label }) => label);
  const all = notes.repairs ?? [];
  const repairs = all.length > 4 ? [...all.slice(0, 3), `${all.length - 3} more changes like these`] : all;
  return [
    {
      stage: 'volume_map', title: 'Mapped the space',
      summary: `${length} x ${width} x ${height} ft. ${inTheWay.length ? `Kept clear of: ${listed(inTheWay)}. ` : ''}About ${round(usableSqFt, 1)} sq ft can hold equipment once a 2 ft path is left. Plants can stand up to ${MAX_POD_HEIGHT_FT} ft high. The brightest spot gets about ${brightest} hours of sun.`,
    },
    {
      stage: 'agronomy_rag', title: 'Matched plants to light and to what you eat',
      summary: `${growable.length} of our ${CROP_CARDS.length} crops can grow in this light. ${pods.length ? `To replace what you buy you would need about this many plants: ${listed(pods)}.` : 'Tell us what you buy and we can work out how many plants you need.'}`,
    },
    {
      stage: 'nutrient_zones', title: 'Grouped plants by feed',
      summary: `${zones.map(({ label, cropIds, ecRange, phRange }) => `${label} (EC ${ecRange.join('–')}, pH ${phRange.join('–')}): ${listed(cropIds.map(shortName))}`).join('. ')}. ${clash ? 'These groups never share a tank.' : 'All of them can share one feed.'}`,
    },
    {
      stage: 'structure_synthesis', title: notes.model ? 'Designed structures for this balcony' : 'Fitted structures to this balcony',
      summary: `${listed(units.length > 6 ? [...units.slice(0, 5), `${units.length - 5} more`] : units)}.${notes.why ? ` ${notes.why}` : ''}${notes.model ? ` ${notes.ownCrops ? `Structures proposed by ${notes.model}, crops chosen by our planner` : `Proposed by ${notes.model}`}.` : ''}`,
    },
    {
      stage: 'fit_validation', title: 'Checked every plant and corrected the design',
      summary: `${plants} plants fit with doors, AC air and a 2 ft path clear, and each gets the room it needs and at least half of the sun it prefers. ${repairs.length ? `Corrected: ${repairs.join('; ')}.` : 'Nothing had to be corrected.'}${notes.addedPlants ? ` Then our planner added ${notes.addedPlants} plant${notes.addedPlants > 1 ? 's' : ''} in the space left over.` : ''}`,
    },
  ];
}
