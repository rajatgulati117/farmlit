/**
 * The equipment the planner can combine. Dimensions and plant positions are
 * fixed because the 3D models in public/models/ match them exactly; the planner
 * changes how many there are, where they stand and which way they face.
 */
import type { BomItem } from '@/types/contracts';
import { round, type Placed, type SpotRequest } from './layout';
import type { PlannedStructure, PlumbingLayout, Vec3Ft } from './types';

export type KitType = 'crate' | 'tower' | 'rail' | 'bucket';
export type KitCounts = Record<KitType, number>;
export interface PlacedKit { type: KitType; spot: Placed; pods: Vec3Ft[]; topFt: number }

const RAIL_TIERS = 3;
const RAIL_PITCH_FT = 0.62;
const TOWER_BASE_FT = 1.2;
const TIER_FT = 0.75;

export const KIT_LITERS: Record<KitType, number> = { crate: 28, tower: 40, rail: 50, bucket: 15 };
export const PITCH_CM: Record<KitType, number> = { crate: 16, tower: 20, rail: 19, bucket: 45 };
export const needsSocket = (type: KitType): boolean => type === 'tower' || type === 'rail';

export const towerTiers = (ceilingFt: number): number => Math.min(5, Math.floor((ceilingFt - 2.5) / TIER_FT));
const towerHeight = (tiers: number): number => round(TOWER_BASE_FT + 0.4 + tiers * TIER_FT);

/** Sizes to try, best first. Clear height includes grown plants. */
export function kitSizes(type: KitType, ceilingFt: number): SpotRequest[] {
  if (type === 'crate') return [{ width: 2, depth: 1.3, clearHeightFt: 1.9, canTurn: true }];
  if (type === 'bucket') return [{ width: 1, depth: 1, clearHeightFt: 4.3 }];
  if (type === 'rail') return [5, 4, 3].map((width) => ({ width, depth: 1.5, clearHeightFt: 4.5, canTurn: true }));
  const tiers = towerTiers(ceilingFt);
  return tiers >= 3 ? [{ width: 1.5, depth: 1.5, clearHeightFt: towerHeight(tiers) + 0.3 }] : [];
}

/** Kit positions are written for a kit along the railing; this places and turns them. */
const place = ({ x, z, turned }: Placed, dx: number, y: number, dz: number): Vec3Ft =>
  turned ? { x: round(x + dz), y: round(y), z: round(z - dx) } : { x: round(x + dx), y: round(y), z: round(z + dz) };

const railLength = (spot: Placed): number => Math.max(spot.width, spot.depth);
const railTiers = Array.from({ length: RAIL_TIERS }, (_, i) => ({ y: 1.6 + i * 0.95, dz: 0.45 - i * 0.45 }));

export function buildKit(type: KitType, spot: Placed, ceilingFt: number): PlacedKit {
  if (type === 'crate') {
    const pods = [-0.27, 0.27].flatMap((dz) => [-0.66, 0, 0.66].map((dx) => place(spot, dx, 0.9, dz)));
    return { type, spot, pods, topFt: 0.9 };
  }
  if (type === 'bucket') return { type, spot, pods: [place(spot, 0, 1, 0)], topFt: 1 };
  if (type === 'tower') {
    const tiers = towerTiers(ceilingFt);
    const pods = Array.from({ length: tiers * 4 }, (_, i) => {
      const tier = Math.floor(i / 4);
      const angle = ((i % 4) + (tier % 2) / 2) * (Math.PI / 2);
      return place(spot, 0.5 * Math.cos(angle), TOWER_BASE_FT + 0.4 + tier * TIER_FT, 0.5 * Math.sin(angle));
    });
    return { type, spot, pods, topFt: towerHeight(tiers) };
  }
  const perChannel = Math.floor(railLength(spot) / RAIL_PITCH_FT);
  const pods = railTiers.flatMap(({ y, dz }) =>
    Array.from({ length: perChannel }, (_, i) => place(spot, (i - (perChannel - 1) / 2) * RAIL_PITCH_FT, y, dz)));
  return { type, spot, pods, topFt: 3.8 };
}

const PUMPS = {
  tower: {
    modelLabel: '18W submersible pump (1.8 m lift)', gph: 210, watts: 18,
    timerSchedule: '15 min on, 30 min off, 6 AM to 8 PM; 15 min every 2 hours at night',
  },
  rail: {
    modelLabel: '25W submersible pump', gph: 260, watts: 25,
    timerSchedule: 'Continuous 6 AM to 8 PM; 15 min per hour at night',
  },
};
const AIR_PUMP_WATTS = 5;

/** One dual-outlet air pump serves two tanks. */
const airPumps = (kits: { type: KitType }[], powered: boolean): number =>
  powered ? Math.ceil(kits.filter(({ type }) => type === 'crate' || type === 'bucket').length / 2) : 0;

export function wattHoursPerDay(kits: { type: KitType }[], powered: boolean): number {
  const count = (type: KitType) => kits.filter((kit) => kit.type === type).length;
  return airPumps(kits, powered) * AIR_PUMP_WATTS * 24 +
    count('tower') * PUMPS.tower.watts * (14 / 3 + 1.25) +
    count('rail') * PUMPS.rail.watts * (14 + 2.5);
}

const item = (name: string, quantity: string, cost: number, category: BomItem['category']): BomItem =>
  ({ name, quantity, estimatedCostInr: Math.round(cost), category });

export function billOfMaterials(kits: PlacedKit[], powered: boolean): BomItem[] {
  const of = (type: KitType) => kits.filter((kit) => kit.type === type);
  const crates = of('crate').length, towers = of('tower'), rails = of('rail'), buckets = of('bucket').length;
  const air = airPumps(kits, powered);
  const plugs = kits.filter(({ type }) => type !== 'bucket').reduce((sum, { pods }) => sum + pods.length, 0);
  const litres = kits.reduce((sum, { type }) => sum + KIT_LITERS[type], 0);
  const timers = towers.length + rails.length;
  const lengths = [...new Set(rails.map(({ spot }) => railLength(spot)))];
  return [
    ...(crates ? [
      item('30L food-grade crate with lid', `${crates} pcs`, 350 * crates, 'structure'),
      item('Foil tape to keep light out of the crates', '1 roll', 80, 'structure'),
    ] : []),
    ...(towers.length ? [
      item(`Food-grade UPVC tower kit, ${towers[0].pods.length} pods`, `${towers.length} pcs`, (600 + 75 * towers[0].pods.length) * towers.length, 'structure'),
      item('40L reservoir base', `${towers.length} pcs`, 500 * towers.length, 'structure'),
      item('18W submersible pump with riser pipe', `${towers.length} pcs`, 600 * towers.length, 'plumbing_motor'),
    ] : []),
    ...lengths.map((length) => {
      const count = rails.filter(({ spot }) => railLength(spot) === length).length;
      return item(`Food-grade NFT channel, ${length} ft, with end caps`, `${3 * count} pcs`, 3 * 140 * length * count, 'structure');
    }),
    ...(rails.length ? [
      item('Powder-coated 3-tier stand', `${rails.length} pcs`, 1400 * rails.length, 'structure'),
      item('50L reservoir with lid', `${rails.length} pcs`, 550 * rails.length, 'structure'),
      item('25W submersible pump', `${rails.length} pcs`, 750 * rails.length, 'plumbing_motor'),
      item('Supply and return tubing with fittings', `${rails.length} sets`, 450 * rails.length, 'plumbing_motor'),
    ] : []),
    ...(buckets ? [item('15L bucket with lid, net pot, clay balls and stake', `${buckets} pcs`, 380 * buckets, 'structure')] : []),
    ...(air ? [item('5W dual-outlet air pump, tubing and air stones', `${air} kits`, 380 * air, 'plumbing_motor')] : []),
    ...(timers ? [item('Programmable timer socket', `${timers} pcs`, 350 * timers, 'plumbing_motor')] : []),
    ...(plugs ? [item('Net pots with cocopeat-perlite plugs', `${plugs} pcs`, 12 * plugs, 'nutrients_media')] : []),
    item('Water-soluble A+B nutrients', litres > 100 ? '1 large set' : '1 set', litres > 100 ? 500 : litres > 60 ? 350 : 250, 'nutrients_media'),
    rails.length
      ? item('Digital EC and pH meters', '1 set', 700, 'nutrients_media')
      : item('pH test drops', '1 kit', 100, 'nutrients_media'),
  ];
}

const NAMES: Record<KitType, string> = { crate: 'DWC Crate', tower: 'Vertical Tower', rail: '3-Tier NFT Rail', bucket: 'Fruit Bucket' };
const SYSTEMS = { crate: 'dwc', tower: 'vertical_tower', rail: 'nft', bucket: 'dutch_bucket' } as const;
export const systemOf = (type: KitType) => SYSTEMS[type];

export function structuresFor(kits: PlacedKit[], powered: boolean): PlannedStructure[] {
  const seen: KitCounts = { crate: 0, tower: 0, rail: 0, bucket: 0 };
  const totals = (type: KitType) => kits.filter((kit) => kit.type === type).length;
  let airUsers = 0;
  return kits.map(({ type, spot, pods, topFt }) => {
    const number = ++seen[type];
    const outlet = type === 'crate' || type === 'bucket' ? airUsers++ : 0;
    return {
      id: `${SYSTEMS[type].replace('_', '-')}-${number}`,
      systemType: SYSTEMS[type],
      label: `${NAMES[type]}${totals(type) > 1 ? ` ${number}` : ''}${type === 'bucket' ? '' : ` (${pods.length} pods)`}`,
      positionFt: { x: spot.x, y: 0, z: spot.z },
      sizeFt: { width: spot.width, height: topFt, depth: spot.depth },
      ...(spot.turned && { rotationYDeg: 90 as const }),
      podCount: pods.length,
      reservoirLiters: KIT_LITERS[type],
      pumpSpec: type === 'tower' || type === 'rail'
        ? PUMPS[type]
        : powered
          ? { modelLabel: outlet % 2 ? 'Shared air line' : '5W dual-outlet air pump', gph: 0, watts: outlet % 2 ? 0 : AIR_PUMP_WATTS, timerSchedule: 'Air pump on 24/7' }
          : { modelLabel: 'None (passive Kratky)', gph: 0, watts: 0, timerSchedule: 'No power needed' },
    };
  });
}

export function plumbingFor(kits: PlacedKit[], powered: boolean): PlumbingLayout {
  const main = kits.find(({ type }) => type === 'rail') ?? kits.find(({ type }) => type === 'tower') ?? kits[0];
  const tankSize = ({ type, spot }: PlacedKit) =>
    type === 'rail'
      ? spot.turned ? { width: 1.3, height: 1.2, depth: 2 } : { width: 2, height: 1.2, depth: 1.3 }
      : { width: spot.width, height: type === 'tower' ? TOWER_BASE_FT : type === 'crate' ? 0.9 : 1, depth: spot.depth };
  const aerated = powered ? kits.filter(({ type }) => type === 'crate' || type === 'bucket') : [];
  const pumps = airPumps(kits, powered);
  const airAt = aerated[0] && place(aerated[0].spot, 0, aerated[0].topFt, -Math.min(aerated[0].spot.width, aerated[0].spot.depth) / 2);

  const tubes: PlumbingLayout['tubes'] = [];
  kits.forEach((kit, index) => {
    const { type, spot, topFt } = kit;
    const at = (dx: number, y: number, dz: number) => place(spot, dx, y, dz);
    const id = `${type}-${index + 1}`;
    if (type === 'tower') {
      // Water rises up the core and falls back past the roots, inside the column.
      tubes.push(
        { id: `${id}-riser`, role: 'supply', diameterMm: 16, pathFt: [at(0, 0.2, 0), at(0, topFt, 0)] },
        { id: `${id}-fall`, role: 'return', diameterMm: 90, pathFt: [at(0.2, topFt, 0), at(0.2, TOWER_BASE_FT, 0)] },
      );
    } else if (type === 'rail') {
      const end = railLength(spot) / 2 - 0.1;
      railTiers.forEach(({ y, dz }, i) => tubes.push(
        { id: `${id}-supply-${i + 1}`, role: 'supply', diameterMm: 12, pathFt: [at(0, 0.2, 0), at(-end, 0.2, 0), at(-end, y, dz)] },
        { id: `${id}-return-${i + 1}`, role: 'return', diameterMm: 25, pathFt: [at(end, y, dz), at(end, 1.3, 0), at(0, 1.2, 0)] },
      ));
    } else if (powered) {
      tubes.push({
        id: `${id}-air`, role: 'air', diameterMm: 4,
        // Along the floor edge, so the line never crosses the air at walking height.
        pathFt: [airAt, { ...airAt, y: 0.1 }, { x: spot.x, y: 0.1, z: airAt.z }, at(0, 0.1, 0)],
      });
    }
  });

  return {
    reservoir: { positionFt: { x: main.spot.x, y: 0, z: main.spot.z }, sizeFt: tankSize(main), liters: KIT_LITERS[main.type] },
    ...((main.type === 'rail' || main.type === 'tower') && {
      waterPump: { positionFt: { x: main.spot.x, y: main.type === 'rail' ? 0.2 : 0.1, z: main.spot.z }, ...PUMPS[main.type] },
    }),
    ...(pumps && {
      airPump: {
        positionFt: airAt, litersPerMin: 4 * pumps, watts: AIR_PUMP_WATTS * pumps,
        modelLabel: `${pumps > 1 ? `${pumps} x ` : ''}5W dual-outlet air pump`,
      },
    }),
    tubes,
  };
}
