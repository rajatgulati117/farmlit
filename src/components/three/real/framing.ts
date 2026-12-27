/** How far back the camera stands to show the plants and the balcony around them */
import type { BalconyProfile, CropSpec, FarmletPlan } from '@/types/contracts';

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

/** Where the sun stands, seen from the middle of the balcony. It is always on the railing side. */
export function getSunPosition(hour: number): [number, number, number] {
  const angle = Math.max(0, Math.min(1, (hour - 7) / 11)) * Math.PI;
  return [Math.cos(angle) * 8, 5 + Math.sin(angle) * 6, 6 + Math.sin(angle) * 2];
}
