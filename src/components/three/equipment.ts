import type { FarmletPlan, HydroSystemType } from '@/types/contracts';

const UNIT_NAMES: Record<HydroSystemType, [one: string, many: string]> = {
  vertical_tower: ['tower', 'towers'],
  nft: ['3-tier rail', '3-tier rails'],
  dwc: ['crate', 'crates'],
  dutch_bucket: ['fruit bucket', 'fruit buckets'],
};

/** What the plan really contains, such as "2 towers and 1 crate" */
export function describeEquipment(plan: Pick<FarmletPlan, 'structures'>): string {
  const parts = (Object.keys(UNIT_NAMES) as HydroSystemType[]).flatMap((type) => {
    const units = plan.structures.filter((s) => s.systemType === type);
    const walls = type === 'nft' ? units.filter((s) => s.customSpec) : [];
    const count = units.length - walls.length;
    return [
      ...(walls.length ? [walls.length > 1 ? `${walls.length} NFT walls` : `1 ${walls[0].customSpec!.tiers}-tier NFT wall`] : []),
      ...(count ? [`${count} ${UNIT_NAMES[type][count > 1 ? 1 : 0]}`] : []),
    ];
  });
  return parts.length > 1
    ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
    : (parts[0] ?? 'no equipment');
}
