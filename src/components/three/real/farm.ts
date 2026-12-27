/** Puts a family's plan on their balcony. Used by the live view and by the photo. */
import * as THREE from 'three';
import type { CropId } from '@/data/crops';
import type { BalconyProfile, FarmletPlan, HydroStructure3D } from '@/types/contracts';
import { buildBalcony, type BalconyArea } from './balcony';
import { canes, clayPot, NET_POT_TOP_FT, netPot, unitParts, type Models } from './equipment-parts';
import { caneHeightFt, growPlant, isGrowable, VARIANTS, type PlantPart } from './plants';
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
  dwc: { pitch: 0.56, height: 1.1 },
  vertical_tower: { pitch: 0.72, height: 0.95 },
  nft: { pitch: 0.62, height: 1.05 },
  dutch_bucket: { pitch: 2.4, height: 9 },
};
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

export function buildFarm(balcony: BalconyProfile, plan: FarmletPlan, models: Models, triangleBudget: number): Farm {
  const built = buildBalcony(balcony, models);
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
      // Pots sit down into a lid or rail, and proud of a tower's cups
      if (system !== 'vertical_tower') spot.y -= 0.045;
      put(netPot(), new THREE.Matrix4().makeTranslation(spot));
    }
    if (!isGrowable(cropId)) return;

    const lean = new THREE.Quaternion();
    if (system === 'vertical_tower' && unit) {
      const out = new THREE.Vector3(p.x - unit.positionFt.x, 0, p.z - unit.positionFt.z).normalize();
      lean.setFromAxisAngle(new THREE.Vector3(out.z, 0, -out.x), 0.34);
    }
    const { width, height } = footprint(cropId), room = ROOM_FT[system];
    const fit = THREE.MathUtils.clamp(Math.min((room.pitch * 1.5) / width, room.height / height), 0.5, 1) * (0.9 + r() * 0.18);
    const turn = new THREE.Quaternion().setFromAxisAngle(UP, r() * 6.28);
    const base = spot.clone().setY(spot.y + (bucket ? 0.045 : NET_POT_TOP_FT));
    put(growPlant(cropId, index % VARIANTS, detail), new THREE.Matrix4().compose(base, lean.multiply(turn), new THREE.Vector3().setScalar(fit)));
    const cane = caneHeightFt(cropId);
    if (bucket && cane) put(canes(cane), new THREE.Matrix4().makeTranslation(spot));
  });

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
