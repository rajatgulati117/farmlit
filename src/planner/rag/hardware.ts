/**
 * What custom structures can be built from, and the limits that keep plants
 * healthy and the work reachable. Used by the planner's checks and given to the
 * design model, so both work from the same facts. No other planner imports, to
 * keep this file a plain set of facts.
 *
 * `source` says where a number comes from. "Farmlit estimate" means our own
 * planning figure, not a measurement.
 */

/** NFT = nutrient film technique: a thin stream of feed runs along sloped channels */
export const WALL = {
  tiers: [1, 6], channelsPerTier: [1, 3], podsPerChannel: [4, 15],
  tierSpacingFt: [1, 2], podSpacingFt: [0.5, 1],
  /** Distance between two channels of one tier. Neighbours are offset by half a pod, so plants stand in a zigzag. */
  channelSpacingFt: 0.5,
  firstTierFt: 1.4,
  /** Height of the channel itself, which takes room from the plants below */
  channelHeightFt: 0.25,
  /** Frame and channel beyond the outer plants, in total */
  endMarginFt: 0.3, sideMarginFt: 0.6, minDepthFt: 1,
  litresPerPod: 0.5, minTankLitres: 40,
} as const;

export const TOWER = { tiers: [3, 7], podsPerTier: 4, tierSpacingFt: 0.75, sizeFt: 1.5, litres: 40 } as const;

/** Nobody should need a stool to pick, so no plant stands higher than this */
export const MAX_POD_HEIGHT_FT = 6.5;
/** Room kept above the highest plant */
export const CLEAR_ABOVE_POD_FT = 1.2;

/**
 * Share of the light that reaches a lower tier, by channels per tier. A
 * three-level rack in Thailand measured 56% and 46% on its lower levels.
 * Ours are closer together, so wide tiers are set below that.
 */
export const LOWER_TIER_LIGHT: Record<number, number> = { 1: 0.6, 2: 0.5, 3: 0.4 };

export interface Fact { id: string; topic: 'nft' | 'tower' | 'crate' | 'bucket' | 'light' | 'nutrients' | 'layout'; text: string; source: string }

const OUR_ESTIMATE = 'Farmlit estimate';
export const HARDWARE_FACTS: Fact[] = [
  {
    id: 'nft-shape', topic: 'nft', source: OUR_ESTIMATE,
    text: `Multi-tier NFT wall: ${WALL.tiers.join(' to ')} tiers, ${WALL.channelsPerTier.join(' to ')} staggered channels in each tier, ${WALL.podsPerChannel.join(' to ')} pods in each channel. Length = pods per channel x pod spacing + ${WALL.endMarginFt} ft, plus half a pod spacing when a tier has 2 or more channels. Depth = (channels - 1) x ${WALL.channelSpacingFt} ft + ${WALL.sideMarginFt} ft, at least ${WALL.minDepthFt} ft. The first tier is at ${WALL.firstTierFt} ft, above the tank.`,
  },
  {
    id: 'nft-spacing', topic: 'nft', source: 'CAFRE, Hydroponic production of leafy salads and herbs',
    text: 'Plants in NFT channels stand 12 to 20 cm apart, depending on the crop. Channels carry 1 to 2 litres a minute on a 1 to 5% slope, and work up to about 15 m long.',
  },
  {
    id: 'nft-crops', topic: 'nft', source: 'Oregon State University Extension EM 9457',
    text: 'NFT suits lettuce, basil, coriander, mint, spinach and mustard greens. Root room is limited and channels should slope at least 2%.',
  },
  {
    id: 'nft-fruit', topic: 'nft', source: 'Virginia Cooperative Extension SPES-466',
    text: 'NFT is very good for leafy greens. It is not usually recommended for tomatoes and peppers.',
  },
  {
    id: 'nft-tier-gap', topic: 'nft', source: OUR_ESTIMATE,
    text: `Tiers must be ${WALL.tierSpacingFt.join(' to ')} ft apart. The gap less ${WALL.channelHeightFt} ft must be at least the crop's canopy height.`,
  },
  {
    id: 'tier-light', topic: 'light', source: 'Vertical farming for lettuce in Northern Thailand, PeerJ 17085 (measured); shares for our racks are Farmlit estimates',
    text: `On a three-level rack the middle level got 56% and the lowest 46% of the light on top. We plan with ${Object.entries(LOWER_TIER_LIGHT).map(([n, share]) => `${share * 100}% for ${n}`).join(', ')} channels per tier on every tier below the top one.`,
  },
  {
    id: 'light-need', topic: 'light', source: 'Michigan State University, DLI requirements',
    text: 'Leafy greens and herbs do best with a daily light integral of 12 or more mol per square metre, and fruiting vegetables with 15 or more.',
  },
  {
    id: 'tower-shape', topic: 'tower', source: OUR_ESTIMATE,
    text: `Vertical tower: ${TOWER.tiers.join(' to ')} tiers of ${TOWER.podsPerTier} pods, ${TOWER.tierSpacingFt} ft per tier, on a ${TOWER.sizeFt} x ${TOWER.sizeFt} ft base with its own ${TOWER.litres} L tank. Needs a socket.`,
  },
  { id: 'crate-shape', topic: 'crate', source: OUR_ESTIMATE, text: 'Deep water crate: 2 x 1.3 ft, 6 leafy plants, 28 L, under 1 ft tall. Works without power. The cheapest way to grow a few greens.' },
  { id: 'bucket-shape', topic: 'bucket', source: OUR_ESTIMATE, text: 'Fruit bucket: 1 x 1 ft, one fruiting plant with its own 15 L of strong feed, 4.3 ft tall with the plant.' },
  {
    id: 'zones', topic: 'nutrients', source: 'CAFRE, Hydroponic production of leafy salads and herbs; groups are Farmlit\'s',
    text: 'Every structure is its own closed loop with one tank and one feed: mild, medium or strong. Plants whose EC or pH ranges do not meet never share a tank.',
  },
  {
    id: 'reach', topic: 'layout', source: OUR_ESTIMATE,
    text: `No pod above ${MAX_POD_HEIGHT_FT} ft, so nobody needs a stool, and ${CLEAR_ABOVE_POD_FT} ft clear above the top pods. A person needs a 2 ft wide path from every door to within 2 ft of both ends of each structure. Racks this tall must be fixed to a wall.`,
  },
];
