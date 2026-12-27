/**
 * The balcony itself, built from the family's scan: floor, house wall with its
 * doors, side walls, railing, AC, ledges, beams, pillars and drain. Units are
 * feet, with the planner's origin: a floor corner, house wall at z = 0 and
 * railing at z = width.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BalconyProfile, Obstruction } from '@/types/contracts';
import { AC_FT, acParts } from './ac';
import { once } from './equipment-parts';
import { rng } from './textures';
import { surface } from './surfaces';

export type MeasuredObstruction = Obstruction & { heightFt?: { from: number; to: number } };
export interface BalconyArea { item: MeasuredObstruction; box: THREE.Box3 }

const WALL_FT = 0.42;
const DOOR_FT = 7;
const PARAPET_FT = 2.7;
const RAIL_FT = 3.5;

const materials = once(() => {
  const floor = new THREE.MeshPhysicalMaterial({ color: '#c8e2ec', map: surface('tiles-colour'), normalMap: surface('tiles-normal'), roughnessMap: surface('tiles-roughness'), roughness: 1, normalScale: new THREE.Vector2(0.55, 0.55) });
  const wall = new THREE.MeshPhysicalMaterial({ color: '#f4f6fb', map: surface('plaster-colour'), normalMap: surface('plaster-normal'), roughness: 0.94, normalScale: new THREE.Vector2(0.07, 0.07) });
  return {
    floor,
    wall,
    stone: new THREE.MeshPhysicalMaterial({ normalMap: wall.normalMap, normalScale: new THREE.Vector2(0.22, 0.22), color: '#cfc8bb', roughness: 0.75 }),
    skirting: new THREE.MeshPhysicalMaterial({ color: '#9a5d44', roughness: 0.5, normalMap: surface('wear-normal') }),
    steel: new THREE.MeshPhysicalMaterial({ color: '#8d8a84', metalness: 0.55, roughness: 0.42 }),
    frame: new THREE.MeshPhysicalMaterial({ color: '#2b2826', metalness: 0.6, roughness: 0.42 }),
    glass: new THREE.MeshPhysicalMaterial({ color: '#59615e', roughness: 0.03, metalness: 0.35, transparent: true, opacity: 0.38, depthWrite: false }),
    curtain: new THREE.MeshPhysicalMaterial({ color: '#efe6d6', roughness: 0.95, side: THREE.DoubleSide }),
    room: new THREE.MeshPhysicalMaterial({ color: '#8b7d6c', roughness: 0.95, side: THREE.BackSide }),
    facade: new THREE.MeshPhysicalMaterial({ color: '#b9ad9c', roughness: 0.95, normalMap: wall.normalMap, normalScale: new THREE.Vector2(0.15, 0.15) }),
    shade: new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }),
    unknown: new THREE.MeshPhysicalMaterial({ color: '#b9ad9a', roughness: 0.8 }),
  };
});

/** A box from corner to corner, textured in feet so patterns keep their real size */
function box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, uvScale = 0.12) {
  const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).toNonIndexed().translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const sideways = Math.abs(n.getX(i)) > 0.5, flat = Math.abs(n.getY(i)) > 0.5;
    uv.setXY(i, (sideways ? p.getZ(i) : p.getX(i)) * uvScale, (flat ? p.getZ(i) : p.getY(i)) * uvScale);
  }
  return g;
}

/** A curtain gathered to one side, hanging just behind the glass */
function curtain(x0: number, x1: number, z: number, seed: number) {
  const g = new THREE.PlaneGeometry(x1 - x0, DOOR_FT - 0.35, 90, 6).translate((x0 + x1) / 2, (DOOR_FT - 0.35) / 2 + 0.15, z), p = g.attributes.position, r = rng(seed), phase = r() * 6;
  for (let i = 0; i < p.count; i++) {
    const s = (p.getX(i) - x0) * 17 + phase, fall = 1 - p.getY(i) / DOOR_FT;
    p.setZ(i, z + (Math.sin(s) + 0.35 * Math.sin(s * 2.3 + 1)) * (0.045 + fall * 0.03));
  }
  g.computeVertexNormals();
  return g;
}

type Side = 'house' | 'left' | 'right' | 'front' | 'roof';
export interface Opening { from: number; to: number }

export interface BuiltBalcony {
  group: THREE.Group;
  /** Obstructions a person can tap to read about */
  areas: BalconyArea[];
  /** Hides whatever stands between the camera and the plants, like a cutaway drawing */
  cutAway: (camera: THREE.Vector3) => boolean;
  /** Openings in the house wall, in feet along it */
  doors: Opening[];
  dispose: () => void;
}

export function buildBalcony(balcony: BalconyProfile): BuiltBalcony {
  const { length: L, width: W } = balcony.dimensionsFt;
  const H = THREE.MathUtils.clamp(balcony.dimensionsFt.height, 7.6, 10);
  const m = materials();
  const group = new THREE.Group();
  const owned: THREE.BufferGeometry[] = [];
  const sides = Object.fromEntries((['house', 'left', 'right', 'front', 'roof'] as Side[]).map((name) => [name, new THREE.Group()])) as Record<Side, THREE.Group>;
  group.add(...Object.values(sides));
  const add = (list: THREE.BufferGeometry[], material: THREE.Material, to: THREE.Object3D = group, castShadow = true) => {
    if (!list.length) return;
    const geometry = mergeGeometries(list.map((g) => (g.index ? g.toNonIndexed() : g))), mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    mesh.castShadow = castShadow;
    owned.push(geometry);
    to.add(mesh);
  };

  // --- doors: each one opens from the nearest wall -------------------------
  const inFeet = ({ bounds: b }: Obstruction) => ({ x0: b.x * L, x1: (b.x + b.width) * L, z0: b.z * W, z1: (b.z + b.depth) * W });
  const doors: Record<'house' | 'left' | 'right', Opening[]> = { house: [], left: [], right: [] };
  for (const item of balcony.obstructions) {
    if (item.type !== 'door_swing') continue;
    const b = inFeet(item), gaps = { house: b.z0, left: b.x0, right: L - b.x1 };
    const wall = (Object.keys(gaps) as (keyof typeof gaps)[]).reduce((best, name) => (gaps[name] < gaps[best] - 0.3 ? name : best), 'house' as keyof typeof gaps);
    const [from, to, end] = wall === 'house' ? [b.x0, b.x1, L] : [b.z0, b.z1, W];
    const half = THREE.MathUtils.clamp(to - from, 2.4, 7) / 2, middle = THREE.MathUtils.clamp((from + to) / 2, half, Math.max(half, end - half));
    doors[wall].push({ from: Math.max(0.1, middle - half), to: Math.min(end - 0.1, middle + half) });
  }
  // The planner assumes a door in the middle of the house wall when the scan shows none
  if (!Object.values(doors).flat().length) doors.house.push({ from: Math.max(0.1, L / 2 - 1.25), to: Math.min(L - 0.1, L / 2 + 1.25) });

  /** Builds along x; side walls are turned into place */
  const wallWithDoors = (from: number, to: number, openings: Opening[], place: (g: THREE.BufferGeometry) => THREE.BufferGeometry, side: THREE.Group) => {
    const plasterwork: THREE.BufferGeometry[] = [], skirting: THREE.BufferGeometry[] = [], frames: THREE.BufferGeometry[] = [], glass: THREE.BufferGeometry[] = [], curtains: THREE.BufferGeometry[] = [], rooms: THREE.BufferGeometry[] = [];
    let at = from;
    for (const { from: a, to: b } of [...openings].sort((p, q) => p.from - q.from)) {
      if (a > at) { plasterwork.push(box(at, a, 0, H, -WALL_FT, 0)); skirting.push(box(at, a, 0, 0.32, 0, 0.035)); }
      plasterwork.push(box(a, b, DOOR_FT, H, -WALL_FT, 0));
      const leaves = b - a > 3.4 ? 2 : 1, wide = (b - a) / leaves;
      frames.push(box(a, b, DOOR_FT - 0.16, DOOR_FT, -0.3, -0.04), box(a, b, 0, 0.08, -0.34, -0.02), box(a, a + 0.14, 0, DOOR_FT, -0.3, -0.04), box(b - 0.14, b, 0, DOOR_FT, -0.3, -0.04));
      for (let i = 0; i < leaves; i++) {
        const x = a + i * wide, back = -0.12 - i * 0.08;
        frames.push(box(x + 0.12, x + 0.3, 0.08, DOOR_FT - 0.16, back - 0.06, back), box(x + wide - 0.3, x + wide - 0.12, 0.08, DOOR_FT - 0.16, back - 0.06, back),
          box(x + 0.3, x + wide - 0.3, 0.08, 0.34, back - 0.06, back), box(x + 0.3, x + wide - 0.3, DOOR_FT - 0.36, DOOR_FT - 0.16, back - 0.06, back));
        glass.push(box(x + 0.2, x + wide - 0.2, 0.2, DOOR_FT - 0.2, back - 0.04, back - 0.03));
      }
      const cloth = Math.min(1.5, (b - a) * 0.38);
      curtains.push(curtain(a + 0.15, a + 0.15 + cloth, -0.75, a * 10 + 3));
      rooms.push(box(a - 0.6, b + 0.6, -0.01, DOOR_FT + 0.4, -6, -WALL_FT - 0.01));
      at = b;
    }
    if (to > at) { plasterwork.push(box(at, to, 0, H, -WALL_FT, 0)); skirting.push(box(at, to, 0, 0.32, 0, 0.035)); }
    for (const [list, material] of [[plasterwork, m.wall], [skirting, m.skirting], [frames, m.frame], [glass, m.glass], [curtains, m.curtain], [rooms, m.room]] as const) add(list.map(place), material, side, false);
  };

  const railedAt = (name: 'left' | 'right') => balcony.obstructions.some(({ type, bounds: b }) => (type === 'railing' || type === 'grill') && b.depth * W > W * 0.5 && (name === 'left' ? b.x < 0.1 : b.x + b.width > 0.9) && b.width < 0.5);

  // --- walls, side walls and railing ---------------------------------------
  wallWithDoors(-WALL_FT, L + WALL_FT, doors.house, (g) => g, sides.house);
  // The building carries on around the balcony
  const FACADE_FT = 40, facade = [box(-FACADE_FT, L + FACADE_FT, H, H + 14, -WALL_FT, 0), box(-FACADE_FT, L + FACADE_FT, -16, 0, -WALL_FT, 0)];
  if (!doors.left.length) facade.push(box(-FACADE_FT, -WALL_FT, 0, H, -WALL_FT, 0));
  if (!doors.right.length) facade.push(box(L + WALL_FT, L + FACADE_FT, 0, H, -WALL_FT, 0));
  add(facade, m.facade, sides.house, false);
  for (const [name, x, turn] of [['left', 0, Math.PI / 2], ['right', L, -Math.PI / 2]] as const) {
    if (doors[name].length) {
      // Turned +90 degrees, x runs from the railing back to the house
      const openings = name === 'left' ? doors.left.map(({ from, to }) => ({ from: W - to, to: W - from })) : doors.right;
      wallWithDoors(0, W, openings, (g) => g.rotateY(turn).translate(x, 0, name === 'left' ? W : 0), sides[name]);
      continue;
    }
    const [a, b] = name === 'left' ? [-WALL_FT, 0] : [L, L + WALL_FT];
    if (balcony.hasOverhang && Math.min(L, W) <= 8 && !railedAt(name)) {
      // A roofed flat balcony normally ends in walls. A railing in the scan wins.
      add([box(a, b, 0, H, -WALL_FT, W + WALL_FT)], m.wall, sides[name], false);
      const near = name === 'left' ? 0 : L - 0.035;
      add([box(near, near + 0.035, 0, 0.32, 0, W)], m.skirting, sides[name], false);
      continue;
    }
    const middle = (a + b) / 2, inner = name === 'left' ? 0 : L;
    add([box(a, b, 0, PARAPET_FT, 0, W + WALL_FT)], m.wall, sides[name], false);
    add([box(a - 0.07, b + 0.07, PARAPET_FT, PARAPET_FT + 0.1, 0, W + WALL_FT)], m.stone, sides[name], false);
    add([box(Math.min(inner, inner + (name === 'left' ? 0.035 : -0.035)), Math.max(inner, inner + (name === 'left' ? 0.035 : -0.035)), 0, 0.32, 0, W)], m.skirting, sides[name], false);
    const posts = Math.max(2, Math.round(W / 2.4) + 1);
    add([
      ...Array.from({ length: posts }, (_, i) => new THREE.CylinderGeometry(0.045, 0.045, RAIL_FT - PARAPET_FT, 12).translate(middle, (RAIL_FT + PARAPET_FT) / 2, 0.2 + (i / (posts - 1)) * (W - 0.2))),
      new THREE.CylinderGeometry(0.075, 0.075, W + 0.2, 16).rotateX(Math.PI / 2).translate(middle, RAIL_FT, W / 2 + 0.1),
    ], m.steel, sides[name], false);
  }
  const bars = Math.round(L / 0.36);
  add([
    ...Array.from({ length: bars + 1 }, (_, i) => new THREE.CylinderGeometry(0.022, 0.022, RAIL_FT - 0.3, 8).translate((i / bars) * L, 0.3 + (RAIL_FT - 0.3) / 2, W + WALL_FT / 2)),
    new THREE.CylinderGeometry(0.075, 0.075, L + WALL_FT, 16).rotateZ(Math.PI / 2).translate(L / 2, RAIL_FT, W + WALL_FT / 2),
    new THREE.CylinderGeometry(0.035, 0.035, L, 10).rotateZ(Math.PI / 2).translate(L / 2, 0.55, W + WALL_FT / 2),
  ], m.steel, sides.front);

  if (balcony.hasOverhang) {
    add([box(-WALL_FT, L + WALL_FT, H, H + 0.4, -WALL_FT, W + WALL_FT)], m.wall, sides.roof, false);
    // The roof shades the balcony even while it is hidden to look in from above
    const shade = new THREE.Mesh(new THREE.BoxGeometry(L + 1, 0.3, W + WALL_FT * 2).translate(L / 2, H + 0.2, W / 2), m.shade);
    shade.castShadow = true;
    shade.userData.shadowOnly = true;
    owned.push(shade.geometry);
    group.add(shade);
  }

  // --- floor, with a low kerb under the railing ----------------------------
  add([new THREE.PlaneGeometry(L, W).rotateX(-Math.PI / 2).translate(L / 2, 0, W / 2)].map((g) => {
    const p = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / 8, -p.getZ(i) / 8);
    return g;
  }), m.floor);
  add([box(-WALL_FT, L + WALL_FT, -0.6, -0.004, -WALL_FT, W + WALL_FT), box(0, L, -0.01, 0.25, W, W + WALL_FT)], m.wall);
  add([box(-0.04, L + 0.04, 0.25, 0.31, W - 0.04, W + WALL_FT + 0.04)], m.stone);

  // --- everything else in the scan -----------------------------------------
  const areas: BalconyArea[] = [];
  const tall: { mesh: THREE.Object3D; x: number; z: number; overhead: boolean }[] = [];
  for (const item of balcony.obstructions as MeasuredObstruction[]) {
    const { x0, x1, z0, z1 } = inFeet(item), h = item.heightFt, w = x1 - x0, d = z1 - z0;
    if (w <= 0 || d <= 0) continue;
    const solid = (from: number, to: number, material: THREE.Material, topped = false) => {
      const holder = new THREE.Group(), top = topped ? to - 0.1 : to;
      add([box(x0, x1, from, top, z0, z1)], material, holder);
      if (topped) add([box(x0 - 0.05, x1 + 0.05, top, to, z0 - 0.05, z1 + 0.05)], m.stone, holder);
      group.add(holder);
      if (to > 3.6) tall.push({ mesh: holder, x: (x0 + x1) / 2, z: (z0 + z1) / 2, overhead: from > 5 });
      areas.push({ item, box: new THREE.Box3(new THREE.Vector3(x0, from, z0), new THREE.Vector3(x1, to, z1)) });
    };
    const span = (from: number, to: number): [number, number] => [h?.from ?? from, Math.max(h?.to ?? to, (h?.from ?? from) + 0.1)];
    if (item.type === 'ac_unit') {
      // Keeps its own shape, so a rough scan box never squashes it
      const size = THREE.MathUtils.clamp(w / AC_FT.width, 0.72, 1), from = h?.from ?? 0, half = (AC_FT.width / 2) * size;
      const unit = new THREE.Group();
      for (const { geometry, material } of acParts()) {
        const mesh = new THREE.Mesh(geometry, material);
        mesh.castShadow = mesh.receiveShadow = true;
        unit.add(mesh);
      }
      unit.scale.setScalar(size);
      unit.position.set(THREE.MathUtils.clamp((x0 + x1) / 2, half, Math.max(half, L - half)), from, Math.max((z0 + z1) / 2, 0.6 * size));
      group.add(unit);
      if (from > 1) {
        const holder = [-0.8, 0.8].map((x) => box(unit.position.x + x * size - 0.05, unit.position.x + x * size + 0.05, from - 0.1, from, 0, unit.position.z + 0.5 * size));
        add(holder, m.frame);
      }
      areas.push({ item, box: new THREE.Box3().setFromObject(unit) });
    } else if (item.type === 'ledge') solid(...span(0, 1.5), m.wall, true);
    else if (item.type === 'protrusion' || item.type === 'pillar') solid(...span(0, H), m.wall);
    else if (item.type === 'other') solid(...span(0, 2), m.unknown);
    else if (item.type === 'drain') {
      const r = 0.2, x = (x0 + x1) / 2, z = (z0 + z1) / 2;
      add([new THREE.TorusGeometry(r, 0.02, 6, 28).rotateX(Math.PI / 2).translate(x, 0.008, z), ...[-0.12, -0.06, 0, 0.06, 0.12].map((o) => box(x - Math.sqrt(r * r - o * o), x + Math.sqrt(r * r - o * o), 0.002, 0.014, z + o - 0.012, z + o + 0.012))], m.steel);
      add([new THREE.CircleGeometry(r, 28).rotateX(-Math.PI / 2).translate(x, 0.003, z)], m.frame);
      areas.push({ item, box: new THREE.Box3(new THREE.Vector3(x - r, 0, z - r), new THREE.Vector3(x + r, 0.05, z + r)) });
    }
  }

  const cutAway = ({ x, y, z }: THREE.Vector3) => {
    let changed = false;
    const show = (o: THREE.Object3D, visible: boolean) => { if (o.visible !== visible) { o.visible = visible; changed = true; } };
    show(sides.house, z > 0);
    show(sides.left, x > 0);
    show(sides.right, x < L);
    show(sides.front, z < W);
    // Seen from inside only; from above it would hide everything
    show(sides.roof, y < H - 1.5 && z < W + 1 && x > -7 && x < L + 7);
    for (const t of tall) {
      const inFront = (x - L / 2) * (t.x - L / 2) + (z - W / 2) * (t.z - W / 2) > 0.2 * Math.hypot(x - L / 2, z - W / 2) * Math.hypot(L, W) * 0.5;
      show(t.mesh, t.overhead ? y < H && !inFront : !inFront);
    }
    return changed;
  };
  return { group, areas, doors: doors.house, cutAway, dispose: () => owned.forEach((g) => g.dispose()) };
}
