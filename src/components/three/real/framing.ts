/** How far back the camera stands to show the plants and the balcony around them */
import type { BalconyProfile, CropSpec, FarmletPlan } from '@/types/contracts';

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Bounding box of the equipment, so it always sits in the middle of the view */
export function computeAssemblyBounds(plan: FarmletPlan) {
  if (plan.structures.length === 0) {
    return { centerX: 0, centerZ: 0, width: 2, depth: 2, height: 3, radius: 2 };
  }
  const lowest = (values: number[]) => Math.min(...values), highest = (values: number[]) => Math.max(...values);
  const units = plan.structures.map(({ positionFt: p, sizeFt: s }) => ({
    x0: p.x - s.width / 2, x1: p.x + s.width / 2, z0: p.z - s.depth / 2, z1: p.z + s.depth / 2, top: p.y + s.height,
  }));
  const minX = lowest(units.map((u) => u.x0)), maxX = highest(units.map((u) => u.x1));
  const minZ = lowest(units.map((u) => u.z0)), maxZ = highest(units.map((u) => u.z1));
  const width = Math.max(1.2, maxX - minX), depth = Math.max(1.2, maxZ - minZ);
  const height = Math.max(1.5, highest(units.map((u) => u.top)));
  return { centerX: (minX + maxX) / 2, centerZ: (minZ + maxZ) / 2, width, depth, height, radius: Math.max(width, depth, height) * 0.65 };
}
export type AssemblyBounds = ReturnType<typeof computeAssemblyBounds>;

/** The real view shows grown plants and the balcony around them, so it needs a wider frame */
export function frameBalcony(bounds: AssemblyBounds, balcony: BalconyProfile, plan: FarmletPlan, crops: Record<string, CropSpec>): AssemblyBounds {
  const height = plan.placements.reduce(
    (top, { cropId, positionFt }) => Math.max(top, positionFt.y + (crops[cropId]?.visual.canopyHeightCm ?? 25) / 30.48),
    bounds.height,
  );
  const { length, width } = balcony.dimensionsFt;
  return { ...bounds, height, radius: Math.max(bounds.radius, height * 0.65, Math.min(6, Math.max(length, width) * 0.36)) };
}

/** A narrow phone screen needs more distance to fit the same width */
export const cameraDistance = (radius: number, aspect: number): number =>
  Math.max(5.2, radius * 3.1) * Math.min(1.8, Math.max(1, 1.05 / aspect));

/**
 * Standing on the balcony at eye level, looking along it. Tries both ends and a
 * few places across, and takes the one that shows the most equipment with
 * nothing tall right in front of the lens.
 */
export function insideView(balcony: BalconyProfile, plan: FarmletPlan, aspect: number) {
  const { length: L, width: W, height: H } = balcony.dimensionsFt, fov = aspect < 1 ? 66 : 60, half = Math.tan((fov / 2) * (Math.PI / 180));
  const along = L >= W * 0.8, size = along ? L : W, across = along ? W : L;
  const units = plan.structures.map(({ positionFt: p, sizeFt: s, systemType }) => ({
    a: along ? p.x : p.z, c: along ? p.z : p.x, long: (along ? s.width : s.depth) / 2,
    // Fruit plants stand well above their bucket
    top: p.y + s.height + (systemType === 'dutch_bucket' ? 3 : 0.8),
  }));
  const point = (a: number, y: number, c: number): [number, number, number] => (along ? [a, y, c] : [c, y, a]);
  const eye = Math.min(5, H - 1.5), tallest = Math.max(3, ...units.map(({ top }) => top));
  // Far enough to fit the floor and the tallest plant, and never far outside
  const back = clamp((Math.min(tallest, H) + 2.8) / (2 * half), 5.5, 11);
  let best = { score: -Infinity, at: -2, from: across / 2, facing: 1, focus: size / 2 };
  for (const facing of [1, -1]) {
    const main = units.filter(({ top }) => top > tallest - 0.6).map(({ a }) => a);
    const focus = main.length ? (facing > 0 ? Math.max(...main) : Math.min(...main)) : size / 2;
    const start = facing > 0 ? 0 : size, inward = (at: number) => (at - start) * facing;
    const ideal = clamp(inward(focus) - back, -3, Math.min(size * 0.4, 6));
    for (const step of [-3, -1.5, 0, 1.5, 3, 4.5]) {
      if (Math.abs(step - ideal) > 3.5 || inward(focus) - step < 5) continue;
      const at = start + facing * step;
      for (const share of [0.2, 0.3, 0.42, 0.55, 0.65, 0.75, 0.82]) {
        const from = across * share;
        let score = -Math.abs(share - 0.58) * 1.5 - Math.abs(step - ideal) * 0.3;
        for (const { a, c, long, top } of units) {
          const ahead = (a - at) * facing, near = Math.max(0.5, ahead - long), side = Math.abs(c - from);
          if (ahead <= 0) continue;
          if (side / ahead < half * aspect * 1.05 && near > 4) score += Math.min(2, top / 3);
          if (near < 4 && top > 2.4 && side / near < half * aspect * 1.4) score -= top;
        }
        // An AC at the far end makes the place easy to recognise
        if (balcony.obstructions.some(({ type, bounds: b }) => type === 'ac_unit' && ((along ? b.x + b.width / 2 : b.z + b.depth / 2) * size - at) * facing > 5)) score += 1;
        if (score > best.score) best = { score, at, from, facing, focus };
      }
    }
  }
  const { at, from, facing, focus } = best, ahead = Math.max(3, Math.abs(focus - at));
  const tall = units.filter(({ top }) => top > tallest - 0.6);
  const middle = tall.length ? tall.reduce((sum, { c }) => sum + c, 0) / tall.length : across / 2;
  return { position: point(at, eye, from), target: point(at + facing * ahead, eye - ahead * 0.17, across / 2 + (middle - across / 2) * 0.55), fov };
}

/** Where the sun stands, seen from the middle of the balcony. It is always on the railing side. */
export function getSunPosition(hour: number): [number, number, number] {
  const angle = clamp((hour - 7) / 11, 0, 1) * Math.PI, height = 0.2 + Math.sin(angle) * 0.85;
  return [Math.cos(angle) * 6.5, Math.tan(height) * 9.5, 7 + Math.sin(angle) * 1.5];
}
