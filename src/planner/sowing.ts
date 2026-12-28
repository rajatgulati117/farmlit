/**
 * Spreads the sowing of each crop over several weeks, so that the family gets a
 * little to eat every week and not one big harvest. It changes when food is
 * ready, not how much: yields in crops.ts are already averages over the whole
 * growing cycle, so the monthly harvest and savings stay the same.
 */
import { CROP_EXTRAS, CROPS, isCropId, type CropId } from '@/data/crops';
import type { FarmletPlan } from '@/types/contracts';
import type { SowingBatch } from './types';

const DAYS_PER_MONTH = 365 / 12;
const MOVE_IN_DAY = 14;
/** Leaves that grow back are cut every two weeks, so two sowings give a cut every week */
const REGROW_DAYS = 14;
const PICKING_DAYS = 7;

/** Harvests fall on the last day of a week, so all the picking is done on one day */
export const firstHarvestDay = (id: CropId): number => Math.ceil(CROPS[id].daysToFirstHarvest / 7) * 7;

const repeatDays = (id: CropId): number =>
  ({ picking: PICKING_DAYS, regrow: REGROW_DAYS, resow: firstHarvestDay(id) })[CROP_EXTRAS[id].harvestStyle];

/** Every sowing in a plan, earliest first. Fruit is sown once, because one plant is picked every week. */
export function planSowing({ placements, harvest = [] }: Pick<FarmletPlan, 'placements' | 'harvest'>): SowingBatch[] {
  const ids = [...new Set(placements.map(({ cropId }) => cropId))].filter(isCropId);
  return ids.flatMap((cropId) => {
    const plants = placements.filter((placement) => placement.cropId === cropId).length;
    const every = repeatDays(cropId), cycleWeeks = every / 7;
    const batches = Math.min(plants, cycleWeeks), weeksApart = Math.floor(cycleWeeks / batches);
    const monthlyGrams = harvest.find((crop) => crop.cropId === cropId)?.monthlyGrams ?? 0;
    return Array.from({ length: batches }, (_, batch): SowingBatch => {
      const later = batch * weeksApart * 7;
      // The first sowings get the odd plants, so that more is ready early.
      const count = Math.floor(plants / batches) + (batch < plants % batches ? 1 : 0);
      return {
        cropId, plants: count, week: later / 7 + 1,
        // Day 1 goes on putting the equipment together.
        sowDay: later ? later + 1 : 2, moveInDay: later + MOVE_IN_DAY, firstHarvestDay: later + firstHarvestDay(cropId),
        repeatDays: every, resowAfterHarvest: CROP_EXTRAS[cropId].harvestStyle === 'resow',
        gramsPerHarvest: Math.round((monthlyGrams * count * every) / (plants * DAYS_PER_MONTH)),
      };
    });
  }).sort((a, b) => a.week - b.week);
}
