/**
 * Growing facts for each crop, on top of src/data/crops.ts (EC, pH, spacing,
 * canopy height, yield, price). Root depths are Farmlit planning estimates.
 */
import { CROP_EXTRAS, CROP_IDS, CROPS, type CropId, type FeedGroup } from '@/data/crops';

const OSU = 'Oklahoma State University Extension HLA-6722';
interface Growing {
  rootDepthCm: number;
  note: string;
  /** What a published guide gives, where it lists the crop. Guides differ, so our range is a compromise that lets crops share a tank. */
  guide?: { ec: [number, number]; ph: string; source: string };
}
const GROWING: Record<CropId, Growing> = {
  palak: { rootDepthCm: 20, note: 'Bolts in strong heat, so cooler shade is fine.', guide: { ec: [1.8, 2.3], ph: '6.0-7.0', source: OSU } },
  methi: { rootDepthCm: 15, note: 'Sow thick and cut young. Dislikes being moved.' },
  lettuce: { rootDepthCm: 15, note: 'Likes cool roots. Tips burn when light and feed are too strong.', guide: { ec: [1.2, 1.8], ph: '6.0-7.0', source: OSU } },
  bok_choy: { rootDepthCm: 15, note: 'Bolts in heat.', guide: { ec: [1.5, 2.0], ph: '7.0', source: OSU } },
  sarson: { rootDepthCm: 20, note: 'Tall leaves, so it needs a wide gap between tiers.' },
  chaulai: { rootDepthCm: 20, note: 'Takes heat well and wants strong light.' },
  dhaniya: { rootDepthCm: 15, note: 'Slow to sprout. Bolts in heat, so sow again every few weeks.' },
  pudina: { rootDepthCm: 20, note: 'Roots spread and can block a channel. Trim them every month.' },
  basil: { rootDepthCm: 20, note: 'Wants strong light. Pinch the tops.', guide: { ec: [1.0, 1.6], ph: '5.5-6.0', source: OSU } },
  spring_onion: { rootDepthCm: 12, note: 'Thin and upright, so it stands close together.' },
  cherry_tomato: { rootDepthCm: 30, note: 'Needs a stake, strong light and its own bucket.', guide: { ec: [2.0, 4.0], ph: '6.0-6.5', source: OSU } },
  green_chilli: { rootDepthCm: 25, note: 'Needs strong light and its own bucket.', guide: { ec: [0.8, 1.8], ph: '5.5-6.0', source: OSU } },
  cucumber: { rootDepthCm: 30, note: 'Climbs, drinks a lot, and needs its own bucket.', guide: { ec: [1.7, 2.0], ph: '5.0-5.5', source: OSU } },
  strawberry: { rootDepthCm: 20, note: 'Rots if the crown stays wet.', guide: { ec: [1.8, 2.2], ph: '6.0', source: OSU } },
  brinjal: { rootDepthCm: 30, note: 'A heavy plant that needs a stake and its own bucket.', guide: { ec: [2.5, 3.5], ph: '6.0', source: OSU } },
  capsicum: { rootDepthCm: 25, note: 'Needs a stake and its own bucket.', guide: { ec: [0.8, 1.8], ph: '5.5-6.0', source: OSU } },
};

export interface CropCard {
  id: CropId; name: string; feed: FeedGroup;
  sun: 'full' | 'partial' | 'low';
  ecRange: [number, number]; phRange: [number, number];
  spacingCm: number; canopyHeightCm: number; rootDepthCm: number;
  yieldGramsPerPodPerMonth: number; daysToFirstHarvest: number;
  /** Fruiting plants only grow in buckets; the rest go in walls, towers and crates */
  growsIn: 'bucket' | 'wall_tower_crate';
  note: string; guide?: Growing['guide'];
}

export const CROP_CARDS: CropCard[] = CROP_IDS.map((id) => ({
  id, name: CROPS[id].name, feed: CROP_EXTRAS[id].feedGroup, sun: CROPS[id].sunlightNeeded,
  ecRange: CROPS[id].ecRange, phRange: CROPS[id].phRange,
  spacingCm: CROPS[id].spacingCm, canopyHeightCm: CROPS[id].visual.canopyHeightCm,
  yieldGramsPerPodPerMonth: CROPS[id].yieldGramsPerPodPerMonth, daysToFirstHarvest: CROPS[id].daysToFirstHarvest,
  growsIn: CROPS[id].recommendedSystem === 'dutch_bucket' ? 'bucket' : 'wall_tower_crate',
  ...GROWING[id],
}));
