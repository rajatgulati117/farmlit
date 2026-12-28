/**
 * Picks the facts that matter for one balcony and one family. The knowledge
 * base is small and every fact has a topic, so this selects by rule: the same
 * balcony always gets the same facts, with no extra call to a server.
 */
import type { CropId } from '@/data/crops';
import { CROP_CARDS, type CropCard } from './crops';
import { HARDWARE_FACTS, type Fact } from './hardware';

export interface Need {
  brightestHours: number;
  /** Not refused by the family */
  crops: CropId[];
  /** Plants needed to replace what the family buys, per crop */
  podsNeeded: Map<CropId, number>;
  wanted: CropId[];
  topics: Fact['topic'][];
}

const HOURS_NEEDED = { full: 6, partial: 4, low: 2.5 };

export function retrieve(need: Need): { crops: CropCard[]; facts: Fact[] } {
  const rank = ({ id }: CropCard) => (need.wanted.includes(id) ? 1000 : 0) + (need.podsNeeded.get(id) ?? 0);
  return {
    // Below half of the sun it prefers, a crop is not worth planting.
    crops: CROP_CARDS.filter(({ id, sun }) => need.crops.includes(id) && need.brightestHours >= HOURS_NEEDED[sun] / 2)
      .sort((a, b) => rank(b) - rank(a)),
    facts: HARDWARE_FACTS.filter(({ topic }) => need.topics.includes(topic)),
  };
}

export const cropLine = (card: CropCard, podsNeeded = 0): string =>
  `${card.id}: ${card.feed} feed, EC ${card.ecRange.join('-')}, pH ${card.phRange.join('-')}, ${card.spacingCm} cm apart, ${card.canopyHeightCm} cm tall, roots ${card.rootDepthCm} cm, ${HOURS_NEEDED[card.sun]} h sun, ${card.yieldGramsPerPodPerMonth} g a pod a month, grows in ${card.growsIn === 'bucket' ? 'a bucket only' : 'walls, towers, crates'}${podsNeeded ? `, family needs ${podsNeeded} plants` : ''}. ${card.note}`;
