/**
 * Placement in feet. Origin is a floor corner; x runs along the length, y is up,
 * z runs along the width with the railing at the far (largest z) side. Every
 * positionFt is the centre of the footprint, at its base.
 */
import type { BalconyProfile, Obstruction, SunZone } from '@/types/contracts';

export interface Footprint { x: number; z: number; width: number; depth: number }

const STEP_FT = 0.25;
const EDGE_GAP_FT = 0.1;
/** These sit on the balcony's edge, so they never take up floor space. */
const PERIMETER = new Set<string>(['railing', 'grill', 'pigeon_net']);

/** Taller than any system we place, so a beam up here leaves the floor below it free. */
const HEADROOM_FT = 6.5;
export const isOverhead = (item: Obstruction & { heightFt?: { from: number } }): boolean =>
  (item.heightFt?.from ?? 0) >= HEADROOM_FT;

export const round = (value: number, places = 2): number => Number(value.toFixed(places));

export function zoneAt(balcony: BalconyProfile, x: number, z: number): SunZone | undefined {
  const nx = x / balcony.dimensionsFt.length;
  const nz = z / balcony.dimensionsFt.width;
  const distance = ({ bounds: b }: SunZone) =>
    Math.hypot(
      Math.max(b.x - nx, 0, nx - (b.x + b.width)),
      Math.max(b.z - nz, 0, nz - (b.z + b.depth)),
    );
  return balcony.sunZones.reduce<SunZone | undefined>(
    (best, zone) => (!best || distance(zone) < distance(best) ? zone : best),
    undefined,
  );
}

export const sunHoursAt = (balcony: BalconyProfile, x: number, z: number): number =>
  zoneAt(balcony, x, z)?.estimatedSunHours ?? balcony.avgDailySunHours;

const overlaps = (a: Footprint, b: Footprint): boolean =>
  Math.abs(a.x - b.x) < (a.width + b.width) / 2 - 1e-6 &&
  Math.abs(a.z - b.z) < (a.depth + b.depth) / 2 - 1e-6;

function blockedAreas(balcony: BalconyProfile): Footprint[] {
  const { length, width } = balcony.dimensionsFt;
  return balcony.obstructions
    .filter((item) => !PERIMETER.has(item.type) && !isOverhead(item))
    .map(({ bounds: b }) => ({
      x: (b.x + b.width / 2) * length,
      z: (b.z + b.depth / 2) * width,
      width: b.width * length,
      depth: b.depth * width,
    }));
}

/** The sunniest free spot, preferring the railing side and tight grouping. */
export function findSpot(
  balcony: BalconyProfile,
  size: { width: number; depth: number },
  placed: Footprint[],
): Footprint | null {
  const { length, width } = balcony.dimensionsFt;
  const blocked = [...blockedAreas(balcony), ...placed];
  const minX = size.width / 2 + EDGE_GAP_FT;
  const minZ = size.depth / 2 + EDGE_GAP_FT;
  const maxX = length - minX;
  const maxZ = width - minZ;
  let best: { spot: Footprint; score: number } | null = null;

  for (let z = maxZ; z >= minZ - 1e-6; z -= STEP_FT) {
    for (let x = minX; x <= maxX + 1e-6; x += STEP_FT) {
      const spot = { x: round(x), z: round(z), ...size };
      if (blocked.some((area) => overlaps(spot, area))) continue;
      const spread = placed.reduce((sum, p) => sum + Math.hypot(p.x - x, p.z - z), 0);
      const score = sunHoursAt(balcony, x, z) * 10 + (z / width) * 5 - spread;
      if (!best || score > best.score) best = { spot, score };
    }
  }
  return best?.spot ?? null;
}
