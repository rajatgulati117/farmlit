/** Puts a family's plan on their balcony. Used by the live view and by the photo. */
import * as THREE from 'three';
import type { CropId } from '@/data/crops';
import type { BalconyProfile, FarmletPlan, HydroStructure3D } from '@/types/contracts';
import { buildBalcony, type BalconyArea, type Opening } from './balcony';
import { canes, clayPot, NET_POT_TOP_FT, netPot, unitParts, type Models } from './equipment-parts';
import { caneHeightFt, growPlant, isGrowable, VARIANTS, type PlantPart } from './plants';
import { doormat, wateringCan } from './props';
import { surface } from './surfaces';
import { rng } from './textures';

export type PlannedUnit = HydroStructure3D & { rotationYDeg?: 0 | 90 };
export interface Farm {
  group: THREE.Group;
  areas: BalconyArea[];
  /** Returns true when something was shown or hidden */
  cutAway: (camera: THREE.Vector3) => boolean;
  dispose: () => void;
}

/** How far apart plants stand in each kind of unit, and the most room above them */
const ROOM_FT: Record<HydroStructure3D['systemType'], { pitch: number; height: number }> = {
  dwc: { pitch: 0.68, height: 1.2 },
  vertical_tower: { pitch: 1.3, height: 1.5 },
  nft: { pitch: 0.7, height: 1.05 },
  dutch_bucket: { pitch: 2.4, height: 9 },
};
/** On a made-to-measure wall, the plants fill the gap between its own tiers */
function roomIn(unit: PlannedUnit | undefined, system: HydroStructure3D['systemType']) {
  const spec: (HydroStructure3D['customSpec'] & { podSpacingFt?: number }) | undefined = unit?.customSpec;
  return system === 'nft' && spec ? { pitch: Math.max(0.6, spec.podSpacingFt ?? 0.5), height: spec.tierSpacingFt - 0.25 } : ROOM_FT[system];
}
const DETAILS = [1, 0.7, 0.5, 0.35, 0.22];
const UP = new THREE.Vector3(0, 1, 0);

const triangles = (parts: PlantPart[]) =>
  parts.reduce((sum, { geometry: g }) => sum + (g.index ? g.index.count : g.attributes.position.count) / 3, 0);

/** The finest plants that keep the whole farm within the triangle budget */
function chooseDetail(plan: FarmletPlan, budget: number): number {
  const counts = new Map<CropId, number>();
  for (const { cropId } of plan.placements) if (isGrowable(cropId)) counts.set(cropId, (counts.get(cropId) ?? 0) + 1);
  return DETAILS.find((detail) => [...counts].reduce((sum, [crop, n]) => sum + n * triangles(growPlant(crop, 0, detail)), 0) <= budget) ?? DETAILS[DETAILS.length - 1];
}

const footprints = new Map<CropId, { width: number; height: number }>();
function footprint(crop: CropId) {
  let size = footprints.get(crop);
  if (!size) {
    const box = new THREE.Box3();
    for (const { geometry } of growPlant(crop, 0, 0.35)) { geometry.computeBoundingBox(); box.union(geometry.boundingBox!); }
    size = { width: Math.max(box.max.x - box.min.x, box.max.z - box.min.z), height: box.max.y };
    footprints.set(crop, size);
  }
  return size;
}

/** The unit whose footprint holds this plant */
export function unitFor(units: PlannedUnit[], at: { x: number; z: number }): PlannedUnit | undefined {
  const outside = ({ positionFt: p, sizeFt: s }: PlannedUnit) => Math.max(Math.abs(at.x - p.x) - s.width / 2, Math.abs(at.z - p.z) - s.depth / 2);
  return units.reduce<PlannedUnit | undefined>((best, unit) => (!best || outside(unit) < outside(best) ? unit : best), undefined);
}

/** A mat at the door and a watering can by the plants, only where the floor is free */
function placeProps(balcony: BalconyProfile, plan: FarmletPlan, doors: Opening[], put: (parts: PlantPart[], at: THREE.Matrix4) => void) {
  const { length: L, width: W } = balcony.dimensionsFt;
  const taken = [
    ...plan.structures.map(({ positionFt: p, sizeFt: s }) => ({ x: p.x, z: p.z, w: s.width, d: s.depth })),
    ...balcony.obstructions.filter(({ type }) => type !== 'railing' && type !== 'grill' && type !== 'pigeon_net')
      .map(({ bounds: b }) => ({ x: (b.x + b.width / 2) * L, z: (b.z + b.depth / 2) * W, w: b.width * L, d: b.depth * W })),
  ];
  const free = (list: typeof taken, x: number, z: number, w: number, d: number) =>
    x - w / 2 >= 0 && x + w / 2 <= L && z - d / 2 >= 0 && z + d / 2 <= W && list.every((t) => Math.abs(t.x - x) >= (t.w + w) / 2 || Math.abs(t.z - z) >= (t.d + d) / 2);

  const units = taken.slice(0, plan.structures.length), door = doors[0];
  if (door) {
    const wide = Math.min(2.3, door.to - door.from - 0.3), x = (door.from + door.to) / 2;
    if (wide > 1.2 && free(units, x, 0.75, wide, 1.2)) {
      matParts ??= doormat(1, 1.2, { map: surface('coir-colour'), normalMap: surface('coir-normal') });
      put(matParts, new THREE.Matrix4().makeScale(wide, 1, 1).setPosition(x, 0, 0.75));
    }
  }
  // Against the house wall or the railing, as near the plants as it fits
  const spots = [0.32, W - 0.32].flatMap((z) => Array.from({ length: Math.floor(L * 4) }, (_, i) => ({ x: i / 4, z })))
    .filter(({ x, z }) => free(taken, x, z, 0.95, 0.5) && !(z < 1 && doors.some(({ from, to }) => x > from - 0.6 && x < to + 0.6)));
  const gap = ({ x, z }: { x: number; z: number }) => Math.min(...units.map((u) => Math.hypot(u.x - x, u.z - z)));
  const best = spots.reduce<(typeof spots)[number] | null>((a, b) => (!a || gap(b) < gap(a) ? b : a), null);
  if (best && units.length) put(wateringCan(), new THREE.Matrix4().makeRotationY(best.z < 1 ? -0.35 : 0.35).setPosition(best.x, 0, best.z));
}
let matParts: PlantPart[] | undefined;

export function buildFarm(balcony: BalconyProfile, plan: FarmletPlan, models: Models, triangleBudget: number): Farm {
  const built = buildBalcony(balcony);
  const group = new THREE.Group();
  group.add(built.group);

  // Everything repeated is collected first, then drawn as one instanced mesh each
  const copies = new Map<PlantPart, THREE.Matrix4[]>();
  const put = (parts: PlantPart[], at: THREE.Matrix4) => {
    for (const part of parts) {
      const list = copies.get(part);
      if (list) list.push(at); else copies.set(part, [at]);
    }
  };

  for (const unit of plan.structures as PlannedUnit[]) {
    const { x, y, z } = unit.positionFt;
    put(unitParts(unit, models), new THREE.Matrix4().makeRotationY(unit.rotationYDeg === 90 ? Math.PI / 2 : 0).setPosition(x, y, z));
  }

  const detail = chooseDetail(plan, triangleBudget);
  plan.placements.forEach(({ cropId, positionFt: p }, index) => {
    const unit = unitFor(plan.structures as PlannedUnit[], p), system = unit?.systemType ?? 'dwc';
    const r = rng(index * 97 + 13), spot = new THREE.Vector3(p.x, p.y, p.z), bucket = system === 'dutch_bucket';
    if (bucket) put(clayPot(), new THREE.Matrix4().makeRotationY(r() * 6.28).setPosition(spot));
    else {
      // Pots sit down into a lid or rail, and into a tower's cups
      spot.y -= system === 'vertical_tower' ? 0.06 : 0.045;
      put(netPot(), new THREE.Matrix4().makeTranslation(spot));
    }
    if (!isGrowable(cropId)) return;

    const lean = new THREE.Quaternion();
    if (system === 'vertical_tower' && unit) {
      const out = new THREE.Vector3(p.x - unit.positionFt.x, 0, p.z - unit.positionFt.z).normalize();
      lean.setFromAxisAngle(new THREE.Vector3(out.z, 0, -out.x), 0.36 + r() * 0.22);
    }
    const { width, height } = footprint(cropId), room = roomIn(unit, system);
    const fit = THREE.MathUtils.clamp(Math.min((room.pitch * 1.5) / width, room.height / height), 0.5, 1.4) * (0.86 + r() * 0.28);
    const turn = new THREE.Quaternion().setFromAxisAngle(UP, r() * 6.28);
    const base = spot.clone().setY(spot.y + (bucket ? 0.045 : system === 'vertical_tower' ? 0.02 : NET_POT_TOP_FT));
    put(growPlant(cropId, index % VARIANTS, detail), new THREE.Matrix4().compose(base, lean.multiply(turn), new THREE.Vector3().setScalar(fit)));
    const cane = caneHeightFt(cropId);
    if (bucket && cane) put(canes(cane), new THREE.Matrix4().makeTranslation(spot));
  });

  placeProps(balcony, plan, built.doors, put);

  const instanced: THREE.InstancedMesh[] = [];
  for (const [{ geometry, material }, matrices] of copies) {
    const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
    matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    instanced.push(mesh);
    group.add(mesh);
  }
  return {
    group,
    areas: built.areas,
    cutAway: built.cutAway,
    dispose: () => { built.dispose(); instanced.forEach((mesh) => mesh.dispose()); },
  };
}
