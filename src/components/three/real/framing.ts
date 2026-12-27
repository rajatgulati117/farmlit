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

/** The part of the picture that the buttons leave free, from -1 to 1 */
const CLEAR = { side: 0.94, bottom: -0.74, top: 0.86 };

/**
 * Standing on the balcony at eye level, looking along it. Tries both ends, and
 * places along and across, and takes the one that shows the most of every unit.
 */
export function insideView(balcony: BalconyProfile, plan: FarmletPlan, aspect: number) {
  const { length: L, width: W, height: H } = balcony.dimensionsFt, fov = aspect < 1 ? 66 : 60, half = Math.tan((fov / 2) * (Math.PI / 180));
  const along = L >= W * 0.8, size = along ? L : W, across = along ? W : L, eye = Math.min(5, H - 1.5);
  // Boxes with a running along the balcony and c across it
  const units = plan.structures.map(({ positionFt: p, sizeFt: s, systemType }) => {
    const a = along ? p.x : p.z, c = along ? p.z : p.x, long = (along ? s.width : s.depth) / 2, wide = (along ? s.depth : s.width) / 2;
    // Fruit plants stand well above their bucket
    const top = p.y + s.height + (systemType === 'dutch_bucket' ? 3 : 0.7);
    const points = [0, 0.5, 1].flatMap((up) => [-1, 1].flatMap((i) => [-1, 1].map((j) => ({ a: a + i * long, y: p.y + (top - p.y) * up, c: c + j * wide }))));
    return { a0: a - long, a1: a + long, c0: c - wide, c1: c + wide, y0: p.y, y1: p.y + s.height, points };
  });
  type Unit = (typeof units)[number];
  type Point = Unit['points'][number];

  /** Is the unit between the eye and the point? */
  const blocks = (unit: Unit, from: Point, to: Point) => {
    let enter = 0, leave = 0.98;
    for (const [start, end, low, high] of [[from.a, to.a, unit.a0, unit.a1], [from.y, to.y, unit.y0, unit.y1], [from.c, to.c, unit.c0, unit.c1]]) {
      const run = end - start || 1e-6, one = (low - start) / run, two = (high - start) / run;
      enter = Math.max(enter, Math.min(one, two));
      leave = Math.min(leave, Math.max(one, two));
    }
    return enter < leave;
  };

  const point = ({ a, y, c }: Point): [number, number, number] => (along ? [a, y, c] : [c, y, a]);
  let best: { score: number; from: Point; to: Point } | undefined;
  for (const facing of [1, -1]) {
    // Up to 5 ft past the end wall, which is hidden from that side
    for (let step = -5; step <= Math.min(size * 0.5, 7); step += 0.75) {
      for (const share of [0.2, 0.32, 0.44, 0.56, 0.68, 0.8]) {
        const from = { a: facing > 0 ? step : size - step, y: eye, c: across * share };
        const seen = units.map(({ points }) => points.map((p) => {
          const ahead = (p.a - from.a) * facing;
          return ahead > 0.5 ? { p, turn: Math.atan2(p.c - from.c, ahead), tilt: Math.atan2(p.y - eye, Math.hypot(ahead, p.c - from.c)) } : null;
        }));
        const ahead = seen.flat().filter((p) => p !== null);
        // Aim at the middle of everything in front, without staring at the floor or the wall
        const middle = (values: number[]) => (values.length ? (Math.min(...values) + Math.max(...values)) / 2 : 0);
        const turn = clamp(middle(ahead.map((p) => p.turn)), -0.4, 0.4);
        const tilt = clamp(middle(ahead.map((p) => p.tilt)) + 0.06, -0.38, -0.08);
        const shown = seen.map((points, own) => points.filter((s) => {
          if (!s) return false;
          const flat = Math.cos(s.tilt), forward = flat * Math.cos(s.turn - turn), rise = Math.sin(s.tilt);
          const depth = forward * Math.cos(tilt) + rise * Math.sin(tilt), y = (rise * Math.cos(tilt) - forward * Math.sin(tilt)) / depth / half;
          const x = (flat * Math.sin(s.turn - turn)) / depth / half / aspect;
          return depth > 0 && Math.abs(x) < CLEAR.side && y > CLEAR.bottom && y < CLEAR.top && !units.some((unit, i) => i !== own && blocks(unit, from, s.p));
        }).length / points.length);
        let score = (shown.reduce((sum, part) => sum + part, 0) / Math.max(1, units.length)) * 10;
        // All else equal: near the plants, between the wall and the railing, with the AC in view
        score -= Math.max(0, -step) * 0.12 + Math.max(0, -step - 3) * 0.3 + Math.abs(share - 0.56) * 1.2;
        const close = units.filter((u) => u.y1 > 2.4 && u.a1 > from.a - 3 && u.a0 < from.a + 3 && ((u.a0 + u.a1) / 2 - from.a) * facing > 0 && Math.abs((u.c0 + u.c1) / 2 - from.c) < 2.5);
        score -= close.length * 1.5;
        // On a deep balcony, looking out beats looking in at the house wall
        if (!along && facing < 0) score -= 1.5;
        if (balcony.obstructions.some(({ type, bounds: b }) => type === 'ac_unit' && ((along ? b.x + b.width / 2 : b.z + b.depth / 2) * size - from.a) * facing > 5)) score += 0.5;
        if (!best || score > best.score) best = { score, from, to: { a: from.a + facing * Math.cos(turn) * 6, y: eye + Math.tan(tilt) * 6, c: from.c + Math.sin(turn) * 6 } };
      }
    }
  }
  return { position: point(best!.from), target: point(best!.to), fov };
}

/** Where the sun stands, seen from the middle of the balcony. It is always on the railing side. */
export function getSunPosition(hour: number): [number, number, number] {
  const angle = clamp((hour - 7) / 11, 0, 1) * Math.PI, height = 0.2 + Math.sin(angle) * 0.85;
  return [Math.cos(angle) * 6.5, Math.tan(height) * 9.5, 7 + Math.sin(angle) * 1.5];
}
