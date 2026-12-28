/** What the info card says about each thing a person can tap in the 3D view */
import type { CropSpec, HydroStructure3D, Obstruction } from '@/types/contracts';
import type { InspectedItem } from '@/store/useFarmletStore';

export function describeStructure({ label, systemType, podCount, reservoirLiters, pumpSpec, sizeFt, customSpec }: HydroStructure3D): InspectedItem {
  return {
    kind: 'structure',
    title: label,
    subtitle: `${systemType.replace(/_/g, ' ').toUpperCase()} · ${podCount} pods`,
    stats: [
      ...(customSpec ? [{ label: 'Layout', value: `${customSpec.tiers} tiers × ${customSpec.channelsPerTier * customSpec.podsPerChannel} plants` }] : []),
      { label: 'Reservoir', value: `${reservoirLiters} L` },
      { label: 'Pump', value: `${pumpSpec.watts}W · ${pumpSpec.gph} GPH` },
      { label: 'Schedule', value: pumpSpec.timerSchedule },
      { label: 'Footprint', value: `${sizeFt.width.toFixed(1)} × ${sizeFt.depth.toFixed(1)} ft` },
    ],
    note: pumpSpec.modelLabel,
  };
}

export function describeCrop(crop: CropSpec): InspectedItem {
  return {
    kind: 'pod',
    title: crop.name,
    subtitle: `${crop.hindiName} · ${crop.category.replace(/_/g, ' ')}`,
    stats: [
      { label: 'First Harvest', value: `${crop.daysToFirstHarvest} days` },
      { label: 'Est. Yield', value: `${crop.yieldGramsPerPodPerMonth}g / mo` },
      { label: 'Sun Need', value: crop.sunlightNeeded.toUpperCase() },
      { label: 'pH / EC', value: `${crop.phRange[0]}–${crop.phRange[1]} · ${crop.ecRange[0]}–${crop.ecRange[1]}` },
    ],
    note: `Avg Indian retail: ₹${crop.avgMarketPriceInrPerKg}/kg`,
  };
}

const KINDS: Record<Obstruction['type'], string> = {
  ac_unit: 'AC outdoor unit', door_swing: 'Door', drain: 'Drain', railing: 'Railing', pillar: 'Pillar', grill: 'Grill',
  pigeon_net: 'Pigeon net', ledge: 'Ledge', protrusion: 'Beam or protrusion', other: 'In the way',
};
export function describeObstruction(item: Obstruction & { heightFt?: { from: number; to: number } }, lengthFt: number, widthFt: number): InspectedItem {
  const stats = [{ label: 'Size', value: `${(item.bounds.width * lengthFt).toFixed(1)} × ${(item.bounds.depth * widthFt).toFixed(1)} ft` }];
  if (item.heightFt) stats.push({ label: 'Height', value: `${item.heightFt.from.toFixed(1)} to ${item.heightFt.to.toFixed(1)} ft` });
  if (item.type === 'ac_unit') stats.push({ label: 'Kept clear', value: '2 ft in front' });
  return {
    kind: 'obstacle', title: item.label, subtitle: `${KINDS[item.type]} · from your balcony scan`, stats,
    note: item.type === 'ac_unit' ? 'Its hot air dries out leaves and warms the water tanks, so nothing is planted in front of it.' : undefined,
  };
}
