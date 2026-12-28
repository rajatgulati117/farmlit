/**
 * Structures made to measure. A spec says how many tiers, channels and pods a
 * unit has; everything else (size, plant positions, light, tank) follows from it.
 */
import { CROPS, type CropId, type FeedGroup } from '@/data/crops';
import { round, type Placed, type SpotRequest } from './layout';
import { CLEAR_ABOVE_POD_FT, LOWER_TIER_LIGHT, MAX_POD_HEIGHT_FT, TOWER, WALL } from './rag/hardware';
import { buildTower, place, type PlacedKit } from './kits';
import type { CustomSpec } from './types';

export interface CustomUnit { type: 'rail' | 'tower'; spec: CustomSpec; feed?: FeedGroup; cropIds?: CropId[] }

const within = (value: number, [low, high]: readonly [number, number]): number =>
  Math.min(high, Math.max(low, Number.isFinite(value) ? value : low));

const maxTiers = (firstFt: number, gapFt: number, ceilingFt: number): number =>
  Math.floor((Math.min(MAX_POD_HEIGHT_FT, ceilingFt - CLEAR_ABOVE_POD_FT) - firstFt) / gapFt + 1e-6) + 1;

/** The most tiers a ceiling and a person's reach allow. 0 when the ceiling is too low. */
export const wallTiersFor = (ceilingFt: number, tierSpacingFt: number): number =>
  Math.max(0, Math.min(WALL.tiers[1], maxTiers(WALL.firstTierFt, tierSpacingFt, ceilingFt)));
export function towerTiersFor(ceilingFt: number): number {
  const tiers = Math.min(TOWER.tiers[1], maxTiers(1.6, TOWER.tierSpacingFt, ceilingFt));
  return tiers >= TOWER.tiers[0] ? tiers : 0;
}

/** Brings every number into the range that can be built under this ceiling. Null when nothing can. */
export function buildable({ type, spec, ...rest }: CustomUnit, ceilingFt: number): CustomUnit | null {
  const most = (high: number, wanted: number, low: number) => Math.min(high, Math.max(low, Math.round(Number.isFinite(wanted) ? wanted : high)));
  if (type === 'tower') {
    const high = towerTiersFor(ceilingFt);
    if (!high) return null;
    return { type, ...rest, spec: { tiers: most(high, spec.tiers, TOWER.tiers[0]), channelsPerTier: 1, podsPerChannel: TOWER.podsPerTier, tierSpacingFt: TOWER.tierSpacingFt } };
  }
  const tierSpacingFt = round(within(spec.tierSpacingFt, WALL.tierSpacingFt));
  const high = wallTiersFor(ceilingFt, tierSpacingFt);
  if (!high) return null;
  return {
    type, ...rest,
    spec: {
      tiers: most(high, spec.tiers, WALL.tiers[0]),
      channelsPerTier: Math.round(within(spec.channelsPerTier, WALL.channelsPerTier)),
      podsPerChannel: Math.round(within(spec.podsPerChannel, WALL.podsPerChannel)),
      tierSpacingFt,
      podSpacingFt: round(within(spec.podSpacingFt ?? WALL.podSpacingFt[0], WALL.podSpacingFt)),
    },
  };
}

const podGap = (spec: CustomSpec): number => spec.podSpacingFt ?? WALL.podSpacingFt[0];
const topPodFt = (spec: CustomSpec): number => WALL.firstTierFt + (spec.tiers - 1) * spec.tierSpacingFt;

/** Floor size and height, before it is turned. Clear height includes grown plants. */
export function sizeOf({ type, spec }: CustomUnit): SpotRequest {
  if (type === 'tower') {
    const top = 1.6 + spec.tiers * TOWER.tierSpacingFt;
    return { width: TOWER.sizeFt, depth: TOWER.sizeFt, clearHeightFt: round(top + 0.3) };
  }
  const zigzag = spec.channelsPerTier > 1 ? podGap(spec) / 2 : 0;
  return {
    width: round(spec.podsPerChannel * podGap(spec) + zigzag + WALL.endMarginFt),
    depth: round(Math.max(WALL.minDepthFt, (spec.channelsPerTier - 1) * WALL.channelSpacingFt + WALL.sideMarginFt)),
    clearHeightFt: round(topPodFt(spec) + CLEAR_ABOVE_POD_FT), canTurn: true,
  };
}

/** Height and offset of every channel, lowest first. Also used to draw the wall. */
export function channelsOf(spec: CustomSpec): { tier: number; y: number; dz: number; shift: number }[] {
  return Array.from({ length: spec.tiers }, (_, tier) =>
    Array.from({ length: spec.channelsPerTier }, (_, c) => ({
      tier, y: round(WALL.firstTierFt + tier * spec.tierSpacingFt),
      dz: (c - (spec.channelsPerTier - 1) / 2) * WALL.channelSpacingFt,
      shift: spec.channelsPerTier > 1 ? (c % 2 ? 0.25 : -0.25) * podGap(spec) : 0,
    }))).flat();
}

export const tankLitres = (spec: CustomSpec): number =>
  Math.max(WALL.minTankLitres, Math.ceil(spec.tiers * spec.channelsPerTier * spec.podsPerChannel * WALL.litresPerPod / 10) * 10);

export function buildCustom(unit: CustomUnit, spot: Placed): PlacedKit {
  const { type, spec, feed, cropIds } = unit;
  const chosen = { ...(feed && { feed }), ...(cropIds?.length && { cropIds }) };
  if (type === 'tower') return { ...buildTower(spot, spec.tiers), spec, ...chosen };
  const channels = channelsOf(spec);
  const middle = (spec.podsPerChannel - 1) / 2;
  const row = Array.from({ length: spec.podsPerChannel }, (_, i) => (i - middle) * podGap(spec));
  // Neighbours in the next channel stand diagonally, so they can be closer than they look.
  const acrossFt = spec.channelsPerTier > 1 ? Math.hypot(podGap(spec) / 2, WALL.channelSpacingFt) : Infinity;
  return {
    type, spot, spec, ...chosen,
    pods: channels.flatMap(({ y, dz, shift }) => row.map((dx) => place(spot, dx + shift, y, dz))),
    light: channels.flatMap(({ tier }) => row.map(() => (tier === spec.tiers - 1 ? 1 : LOWER_TIER_LIGHT[spec.channelsPerTier]))),
    topFt: round(topPodFt(spec) + 0.2),
    litres: tankLitres(spec),
    pitchCm: Math.min(podGap(spec), acrossFt) * 30.48,
    headroomCm: (spec.tierSpacingFt - WALL.channelHeightFt) * 30.48,
  };
}

/** Whether a crop has the room it needs: beside its neighbours and below the next tier */
export const hasRoom = (id: CropId, kit: Pick<PlacedKit, 'pitchCm' | 'headroomCm'>, pitchCm: number): boolean =>
  CROPS[id].spacingCm <= (kit.pitchCm ?? pitchCm) && CROPS[id].visual.canopyHeightCm <= (kit.headroomCm ?? Infinity);
