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

/** One line for the design model. EC and pH stay out: the planner already grouped the crops by feed. */
export const cropLine = (card: CropCard, podsNeeded: number, worthInr: number, costInr: number): string =>
  `${card.id}: ${card.growsIn === 'bucket' ? 'bucket only' : `${card.feed} feed`}, ${card.canopyHeightCm} cm tall, ${HOURS_NEEDED[card.sun]} h sun, costs ${costInr} a month${podsNeeded ? `, saves ${worthInr} a month for each of the first ${podsNeeded} plants` : ', saves nothing'}. ${card.note}`;
