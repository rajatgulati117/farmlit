/**
 * The planner's equipment, made from the CAD models in public/models with
 * realistic materials. Every part stands on y = 0, centred, facing the railing.
 */
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { HydroStructure3D } from '@/types/contracts';
import type { PlantPart } from './plants';
import { surface } from './surfaces';
import { noise, normalFrom, paint, rng } from './textures';
import { wallShapes } from './wall';

export type ModelName = 'tower' | 'nft_rack' | 'crate' | 'dutch_bucket';
export type Models = Record<ModelName, THREE.Object3D>;
export const MODEL_URLS: Record<ModelName, string> = {
  tower: '/models/tower.glb?v=3',
  nft_rack: '/models/nft_rack.glb?v=3',
  crate: '/models/crate.glb?v=3',
  dutch_bucket: '/models/dutch_bucket.glb?v=3',
};

/** Makes a value the first time it is needed, then keeps it */
export function once<T>(make: () => T): () => T {
  let value: T | undefined;
  return () => (value ??= make());
}

const FT_PER_M = 1 / 0.3048;
export type Finish = 'white' | 'teal' | 'lid' | 'charcoal' | 'brass' | 'steel' | 'rubber';
const finishes = once((): Record<Finish, THREE.Material> => {
  const plastic = (color: string, roughness: number) =>
    new THREE.MeshPhysicalMaterial({ map: surface('wear-colour'), normalMap: surface('wear-normal'), roughnessMap: surface('wear-roughness'), color, roughness, normalScale: new THREE.Vector2(0.35, 0.35) });
  return {
    white: plastic('#f1efe7', 0.45),
    teal: plastic('#7fa897', 0.5),
    charcoal: plastic('#2b2d2e', 0.8),
    lid: plastic('#dedbd0', 0.5),
    brass: new THREE.MeshPhysicalMaterial({ color: '#d2b074', metalness: 0.85, roughness: 0.4 }),
    steel: new THREE.MeshPhysicalMaterial({ color: '#5c6163', metalness: 0.55, roughness: 0.45 }),
    rubber: new THREE.MeshPhysicalMaterial({ color: '#17191b', roughness: 0.6 }),
  };
});

function finishFor(mesh: string): Finish {
  // This one mesh holds the rail's tank lid as well as its pipes
  if (/manifold/.test(mesh)) return 'charcoal';
  if (/brass|elbow|bulkhead/.test(mesh)) return 'brass';
  if (/aframe/.test(mesh)) return 'steel';
  if (/lid|shower_cap/.test(mesh)) return 'lid';
  if (/end_caps/.test(mesh)) return 'charcoal';
  if (/drum|sump|dwc_tub/.test(mesh)) return 'teal';
  return 'white';
}

/** Wraps a texture round an upright shape; seams are fixed per triangle */
function wrapUv(geometry: THREE.BufferGeometry, across: number, up: number) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry, p = g.attributes.position, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i += 3) {
    let first = 0;
    for (let k = 0; k < 3; k++) {
      let u = Math.atan2(p.getZ(i + k), p.getX(i + k)) / (Math.PI * 2);
      if (!k) first = u;
      else if (u - first > 0.5) u -= 1;
      else if (first - u > 0.5) u += 1;
      uv[(i + k) * 2] = u * across;
      uv[(i + k) * 2 + 1] = p.getY(i + k) * up;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

/** Cuts off everything further than `limit` from the middle, along the length */
function trimLength(geometry: THREE.BufferGeometry, limit: number) {
  const p = (geometry.index ? geometry.toNonIndexed() : geometry).attributes.position;
  const out: number[] = [];
  for (let i = 0; i < p.count; i += 3) {
    let shape = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(p, i + k));
    for (const side of [1, -1]) {
      const inside = (v: THREE.Vector3) => v.x * side <= limit;
      shape = shape.flatMap((from, k) => {
        const to = shape[(k + 1) % shape.length];
        const kept = inside(from) ? [from] : [];
        return inside(from) === inside(to) ? kept : [...kept, from.clone().lerp(to, (limit * side - from.x) / (to.x - from.x))];
      });
    }
    for (let k = 1; k + 1 < shape.length; k++) for (const v of [shape[0], shape[k], shape[k + 1]]) out.push(v.x, v.y, v.z);
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
}

const RAIL_MODEL_FT = 5;
const TOWER_MODEL_TIERS = 5, TOWER_TIER_FT = 0.75;
/** The material needs textures, so it is only made when something asks for it. The X-ray view does not. */
export interface UnitPart extends PlantPart { finish: Finish }
const part = (geometry: THREE.BufferGeometry, finish: Finish): UnitPart =>
  ({ geometry: wrapUv(toCreasedNormals(geometry, 0.6), 2, 0.35), finish, get material() { return finishes()[finish]; } });
const finished = new Map<string, UnitPart[]>();
/** Taller towers repeat the tiers below: odd tiers face one way, even tiers the other */
const towerMeshTier = (tier: number): number => (tier <= TOWER_MODEL_TIERS ? tier : TOWER_MODEL_TIERS - (tier - TOWER_MODEL_TIERS) % 2);

function partsOf(model: ModelName, key: string, models: Partial<Models>, adjust: (g: THREE.BufferGeometry, mesh: string) => THREE.BufferGeometry | THREE.BufferGeometry[]): UnitPart[] {
  const known = finished.get(`${model}/${key}`);
  if (known) return known;
  const parts: UnitPart[] = [];
  const root = models[model]!;
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const name = o.name || o.parent?.name || '';
    const raw = new THREE.BufferGeometry().setAttribute('position', o.geometry.attributes.position.clone());
    if (o.geometry.index) raw.setIndex(o.geometry.index);
    const adjusted = adjust(raw.applyMatrix4(o.matrixWorld).scale(FT_PER_M, FT_PER_M, FT_PER_M), name);
    for (const g of [adjusted].flat()) parts.push(part(g, finishFor(name)));
  });
  finished.set(`${model}/${key}`, parts);
  return parts;
}

/** One unit of the plan, already in its real size */
export function unitParts(unit: Pick<HydroStructure3D, 'systemType' | 'podCount' | 'sizeFt' | 'customSpec' | 'reservoirLiters'>, models: Pick<Models, 'tower'> & Partial<Models>): UnitPart[] {
  const length = Math.max(unit.sizeFt.width, unit.sizeFt.depth);
  switch (unit.systemType) {
    case 'vertical_tower': {
      // The model has five tiers. A low ceiling gets fewer, a high one more.
      const tiers = Math.round(unit.podCount / 4);
      return partsOf('tower', String(tiers), models, (g, mesh) => {
        const own = Number(/tier_(\d)/.exec(mesh)?.[1] ?? 0);
        if (own) {
          return Array.from({ length: tiers }, (_, i) => i + 1).filter((tier) => towerMeshTier(tier) === own)
            .map((tier) => g.clone().translate(0, (tier - own) * TOWER_TIER_FT, 0));
        }
        return mesh === 'shower_cap' ? g.translate(0, (tiers - TOWER_MODEL_TIERS) * TOWER_TIER_FT, 0) : g;
      });
    }
    case 'nft': {
      if (unit.customSpec) {
        const { customSpec, reservoirLiters } = unit, depth = Math.min(unit.sizeFt.width, unit.sizeFt.depth);
        const key = `wall/${JSON.stringify([customSpec, length, depth, reservoirLiters])}`;
        const parts = finished.get(key) ?? wallShapes(customSpec, length, depth, reservoirLiters).map(({ geometry, finish }) => part(geometry, finish));
        finished.set(key, parts);
        return parts;
      }
      // A shorter rail loses its outer holes, so the rest still line up with the plants
      const cut = (RAIL_MODEL_FT - length) / 2;
      return partsOf('nft_rack', length.toFixed(1), models, (g, mesh) => {
        const narrowed = g.scale(1, 1, 1.5 / 1.72);
        if (cut <= 0) return narrowed;
        if (/gullies/.test(mesh)) return trimLength(narrowed, 2.4 - cut);
        const p = narrowed.attributes.position;
        for (let i = 0; i < p.count; i++) if (Math.abs(p.getX(i)) > 1) p.setX(i, p.getX(i) - Math.sign(p.getX(i)) * cut);
        return narrowed;
      });
    }
    case 'dutch_bucket':
      return partsOf('dutch_bucket', '', models, (g) => g);
    default:
      return partsOf('crate', '', models, (g) => g);
  }
}

const cocopeat = once(() => {
  const cloud = noise(256, 24, 4, 70);
  return new THREE.MeshPhysicalMaterial({
    map: paint(256, (_x, _y, i) => { const k = 0.35 + cloud[i] * 1.1; return [96 * k, 66 * k, 44 * k]; }),
    normalMap: normalFrom(256, cloud, 7), roughness: 1,
  });
});

/** A net pot with a cocopeat plug. y = 0 is where the pot meets the unit. */
export const netPot = once((): PlantPart[] => [
  {
    geometry: mergeGeometries([
      new THREE.CylinderGeometry(0.115, 0.085, 0.09, 20, 1, true).translate(0, 0.04, 0),
      new THREE.TorusGeometry(0.115, 0.009, 6, 24).rotateX(Math.PI / 2).translate(0, 0.085, 0),
    ]),
    material: finishes().rubber,
  },
  { geometry: new THREE.CircleGeometry(0.112, 20).rotateX(-Math.PI / 2).translate(0, 0.075, 0), material: cocopeat() },
]);
export const NET_POT_TOP_FT = 0.075;

/** The fruit bucket's wide pot, filled with clay balls */
export const clayPot = once((): PlantPart[] => {
  const r = rng(5);
  const balls = Array.from({ length: 150 }, () => {
    const a = r() * 6.28, d = Math.sqrt(r()) * 0.235, s = 0.018 + r() * 0.016;
    const g = new THREE.IcosahedronGeometry(s, 1), p = g.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const w = 1 + Math.sin(p.getX(k) * 190 + a) * Math.sin(p.getZ(k) * 170) * 0.09;
      p.setXYZ(k, p.getX(k) * w, p.getY(k) * w * 0.9, p.getZ(k) * w);
    }
    g.computeVertexNormals();
    // Round balls, not flat facets
    const n = g.attributes.normal;
    for (let k = 0; k < p.count; k++) { const l = Math.hypot(p.getX(k), p.getY(k), p.getZ(k)); n.setXYZ(k, p.getX(k) / l, p.getY(k) / l, p.getZ(k) / l); }
    return g.translate(Math.cos(a) * d, 0.04 + r() * 0.025, Math.sin(a) * d);
  });
  return [
    { geometry: mergeGeometries(balls), material: new THREE.MeshPhysicalMaterial({ color: '#8a4b2c', roughness: 0.95 }) },
    {
      geometry: new THREE.CylinderGeometry(0.26, 0.24, 0.07, 32, 1, true).translate(0, 0.03, 0),
      material: new THREE.MeshPhysicalMaterial({ color: '#17191b', roughness: 0.55, side: THREE.DoubleSide }),
    },
  ];
});

const caneCache = new Map<number, PlantPart[]>();
/** Two bamboo canes with ties, for plants that need holding up */
export function canes(heightFt: number): PlantPart[] {
  let parts = caneCache.get(heightFt);
  if (!parts) {
    const cane = (x: number, z: number, tilt: number) => {
      const outline = Array.from({ length: 61 }, (_, i) => {
        const y = i / 60, node = Math.exp(-((((y * heightFt * 2.2) % 1) - 0.5) ** 2) * 900);
        return new THREE.Vector2(0.017 - y * 0.004 + node * 0.0035, y * heightFt);
      });
      return new THREE.LatheGeometry(outline, 9).rotateZ(tilt).translate(x, 0, z);
    };
    const ties = [0.27, 0.46, 0.66].map((h) => new THREE.TorusGeometry(0.055, 0.005, 5, 16).rotateX(1.45).translate(0.02, h * heightFt, 0));
    parts = [
      { geometry: mergeGeometries([cane(-0.03, -0.03, 0.012), cane(0.14, 0.02, 0.045)]), material: new THREE.MeshPhysicalMaterial({ color: '#b48a4e', roughness: 0.55 }) },
      { geometry: mergeGeometries(ties), material: new THREE.MeshPhysicalMaterial({ color: '#9c8457', roughness: 1 }) },
    ];
    caneCache.set(heightFt, parts);
  }
  return parts;
}
