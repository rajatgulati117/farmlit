/**
 * Placement in feet. Origin is a floor corner; x runs along the length, y is up,
 * z runs along the width with the railing at the far (largest z) side. Every
 * positionFt is the centre of the footprint, at its base.
 *
 * Nothing is placed unless a person can still walk a 2 ft wide path from every
 * door to within arm's reach of all the equipment.
 */
import type { BalconyProfile, Obstruction, SunZone } from '@/types/contracts';
import type { KeepOutZone } from './types';

export interface Footprint { x: number; z: number; width: number; depth: number }
export interface Placed extends Footprint { turned: boolean }
export interface SpotRequest {
  width: number; depth: number;
  /** Height including grown plants, so low beams and drying racks are respected */
  clearHeightFt: number;
  canTurn?: boolean;
}

export const WALKWAY_FT = 2;
const REACH_FT = 2;
/** People can pass under anything that starts this high */
const WALK_UNDER_FT = 6;
const AC_CLEAR_FT = 2;
const STEP_FT = 0.25;
/** Positions tried before deciding that nothing leaves a walkway */
const MAX_TRIES = 150;

/** These sit on the balcony's edge, so they never take up floor space. */
const PERIMETER = new Set<string>(['railing', 'grill', 'pigeon_net']);

type Measured = Obstruction & { heightFt?: { from: number; to: number } };
/** High enough that the floor below it is fully usable */
export const isOverhead = (item: Obstruction & { heightFt?: { from: number } }): boolean =>
  (item.heightFt?.from ?? 0) >= 6.5;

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

export interface Space {
  balcony: BalconyProfile;
  /** Areas equipment must avoid, with the height at which each one starts */
  blocked: (Footprint & { fromFt: number })[];
  walk: Walkway;
  step: number;
  spots: Map<string, ScoredSpot[]>;
}
interface ScoredSpot { spot: Placed; score: number }

interface Walkway {
  columns: number; rows: number;
  /** 1 where a 2 ft wide person cannot stand because of the balcony itself */
  fixed: Uint8Array;
  /** For each door, the cells a person can step out onto */
  doors: number[][];
  /** How many columns along the length a person can walk to in the empty balcony */
  span: number;
}

/** Plants may not cut off more of the balcony's length than this leaves open */
const OPEN_LENGTH_SHARE = 0.7;
function columnSpan(reached: Uint8Array, columns: number): number {
  let low = columns, high = -1;
  for (let cell = 0; cell < reached.length; cell++) {
    if (!reached[cell]) continue;
    low = Math.min(low, cell % columns);
    high = Math.max(high, cell % columns);
  }
  return high - low + 1;
}

const cellX = (column: number) => WALKWAY_FT / 2 + column * STEP_FT;

function floodFrom(starts: number[], walk: Walkway, shut: Uint8Array): Uint8Array {
  const seen = new Uint8Array(shut.length);
  const queue = starts.filter((cell) => !shut[cell]).slice(0, 1);
  for (const cell of queue) seen[cell] = 1;
  for (let cell = queue.pop(); cell !== undefined; cell = queue.pop()) {
    const column = cell % walk.columns;
    for (const next of [column > 0 ? cell - 1 : -1, column < walk.columns - 1 ? cell + 1 : -1, cell - walk.columns, cell + walk.columns]) {
      if (next >= 0 && next < shut.length && !shut[next] && !seen[next]) { seen[next] = 1; queue.push(next); }
    }
  }
  return seen;
}

function shutCells(walk: Walkway, areas: Footprint[], onto: Uint8Array): Uint8Array {
  const shut = Uint8Array.from(onto);
  for (const area of areas) {
    const halfX = (area.width + WALKWAY_FT) / 2 - 1e-6;
    const halfZ = (area.depth + WALKWAY_FT) / 2 - 1e-6;
    const from = Math.max(0, Math.ceil((area.x - halfX - 1) / STEP_FT));
    const to = Math.min(walk.columns - 1, Math.floor((area.x + halfX - 1) / STEP_FT));
    const near = Math.max(0, Math.ceil((area.z - halfZ - 1) / STEP_FT));
    const far = Math.min(walk.rows - 1, Math.floor((area.z + halfZ - 1) / STEP_FT));
    for (let row = near; row <= far; row++) shut.fill(1, row * walk.columns + from, row * walk.columns + Math.max(from, to + 1));
  }
  return shut;
}

const openTo = (walk: Walkway, shut: Uint8Array, area: Footprint): number[] => {
  const cells: number[] = [];
  for (let cell = 0; cell < shut.length; cell++) {
    const person = { x: cellX(cell % walk.columns), z: cellX(Math.floor(cell / walk.columns)), width: WALKWAY_FT, depth: WALKWAY_FT };
    if (!shut[cell] && overlaps(person, area)) cells.push(cell);
  }
  return cells;
};

export function createSpace(balcony: BalconyProfile, keepOut: KeepOutZone[] = []): Space {
  const { length, width } = balcony.dimensionsFt;
  const toFeet = (b: Obstruction['bounds']): Footprint => ({
    x: (b.x + b.width / 2) * length, z: (b.z + b.depth / 2) * width,
    width: b.width * length, depth: b.depth * width,
  });
  const items = (balcony.obstructions as Measured[]).filter(({ type }) => !PERIMETER.has(type));
  const blocked = [
    ...items.map((item) => {
      const area = toFeet(item.bounds);
      // An AC blows hot air forwards, whatever height it hangs at.
      if (item.type === 'ac_unit') return { ...area, z: area.z + AC_CLEAR_FT / 2, depth: area.depth + AC_CLEAR_FT, fromFt: 0 };
      return { ...area, fromFt: item.type === 'door_swing' ? 0 : item.heightFt?.from ?? 0 };
    }),
    ...keepOut.map(({ bounds }) => ({ ...toFeet(bounds), fromFt: 0 })),
  ];

  const walk: Walkway = {
    columns: Math.max(0, Math.floor((length - WALKWAY_FT) / STEP_FT + 1e-6) + 1),
    rows: Math.max(0, Math.floor((width - WALKWAY_FT) / STEP_FT + 1e-6) + 1),
    fixed: new Uint8Array(0), doors: [], span: 0,
  };
  walk.fixed = shutCells(
    walk,
    items.filter((item) => item.type !== 'door_swing' && item.type !== 'drain' && (item.heightFt?.from ?? 0) < WALK_UNDER_FT).map(({ bounds }) => toFeet(bounds)),
    new Uint8Array(walk.columns * walk.rows),
  );
  const doors = items.filter(({ type }) => type === 'door_swing').map(({ bounds }) => toFeet(bounds));
  // With no door in the scan, assume it opens from the middle of the house wall.
  if (!doors.length) {
    const door = { x: length / 2, z: 1, width: 2.5, depth: 2 };
    doors.push(door);
    blocked.push({ ...door, fromFt: 0 });
  }
  const cells = doors.map((door) => openTo(walk, walk.fixed, door)).filter((open) => open.length);
  // Doors that the balcony's own obstructions already cut off cannot be a rule for us.
  const reach = cells.length ? floodFrom(cells[0], walk, walk.fixed) : null;
  walk.doors = cells.filter((open) => open.some((cell) => reach![cell]));
  if (reach) walk.span = columnSpan(reach, walk.columns);
  return { balcony, blocked, walk, step: length * width > 50 ? 0.5 : STEP_FT, spots: new Map() };
}

/** True when every door still opens onto one path that reaches all the equipment. */
export function leavesWalkway({ walk }: Space, placed: Footprint[]): boolean {
  if (!walk.doors.length) return false;
  const shut = shutCells(walk, placed, walk.fixed);
  const first = walk.doors[0].filter((cell) => !shut[cell]);
  const seen = new Uint8Array(shut.length);
  // A door can open onto two pockets; the path has to be one of them.
  for (const start of first) {
    if (seen[start]) continue;
    const reached = floodFrom([start], walk, shut);
    reached.forEach((value, cell) => { if (value) seen[cell] = 1; });
    if (!walk.doors.every((door) => door.some((cell) => reached[cell]))) continue;
    if (columnSpan(reached, walk.columns) < walk.span * OPEN_LENGTH_SHARE) continue;
    if (placed.every((item) => endsOf(item).every(([x, z]) => {
      const range = REACH_FT + WALKWAY_FT / 2;
      const first = (at: number) => Math.max(0, Math.ceil((at - range - WALKWAY_FT / 2) / STEP_FT));
      const last = (at: number, count: number) => Math.min(count - 1, Math.floor((at + range - WALKWAY_FT / 2) / STEP_FT));
      for (let row = first(z); row <= last(z, walk.rows); row++) {
        for (let column = first(x); column <= last(x, walk.columns); column++) {
          if (!reached[row * walk.columns + column]) continue;
          const dx = Math.max(0, Math.abs(cellX(column) - x) - WALKWAY_FT / 2);
          const dz = Math.max(0, Math.abs(cellX(row) - z) - WALKWAY_FT / 2);
          if (dx * dx + dz * dz <= REACH_FT * REACH_FT) return true;
        }
      }
      return false;
    }))) return true;
  }
  return false;
}

/** The two ends of the long side, so a rail must be reachable along its whole length. */
function endsOf({ x, z, width, depth }: Footprint): [number, number][] {
  const along = Math.max(0, Math.abs(width - depth) / 2);
  return width >= depth ? [[x - along, z], [x + along, z]] : [[x, z - along], [x, z + along]];
}

/** Every position clear of the balcony's own obstructions. Computed once per equipment size. */
function openSpots(space: Space, request: SpotRequest): ScoredSpot[] {
  const key = `${request.width}x${request.depth}x${request.clearHeightFt}`;
  const known = space.spots.get(key);
  if (known) return known;
  const { balcony, blocked, step } = space;
  const { length, width } = balcony.dimensionsFt;
  const avoid = blocked.filter(({ fromFt }) => fromFt < request.clearHeightFt);
  const spots: ScoredSpot[] = [];
  for (const turned of request.canTurn ? [false, true] : [false]) {
    const size = turned ? { width: request.depth, depth: request.width } : { width: request.width, depth: request.depth };
    for (let z = width - size.depth / 2; z >= size.depth / 2 - 1e-6; z -= step) {
      for (let x = size.width / 2; x <= length - size.width / 2 + 1e-6; x += step) {
        const spot = { x: round(x), z: round(z), ...size, turned };
        if (avoid.some((area) => overlaps(spot, area))) continue;
        spots.push({ spot, score: sunHoursAt(balcony, x, z) * 10 + (z / width) * 5 - (turned ? 3 : 0) });
      }
    }
  }
  space.spots.set(key, spots);
  return spots;
}

const EDGE = 0.02;
const touching = (from: number, to: number, otherFrom: number, otherTo: number): number =>
  Math.max(0, Math.min(to, otherTo) - Math.max(from, otherFrom));

/** Feet of a unit's outline that rest against walls, the railing or other units. Snug units waste the least floor. */
function contactFt(a: Footprint, placed: Footprint[], length: number, width: number): number {
  const [x0, x1, z0, z1] = [a.x - a.width / 2, a.x + a.width / 2, a.z - a.depth / 2, a.z + a.depth / 2];
  let contact = (x0 < EDGE ? a.depth : 0) + (x1 > length - EDGE ? a.depth : 0) + (z0 < EDGE ? a.width : 0) + (z1 > width - EDGE ? a.width : 0);
  for (const b of placed) {
    const [u0, u1, w0, w1] = [b.x - b.width / 2, b.x + b.width / 2, b.z - b.depth / 2, b.z + b.depth / 2];
    if (Math.abs(x0 - u1) < EDGE || Math.abs(x1 - u0) < EDGE) contact += touching(z0, z1, w0, w1);
    if (Math.abs(z0 - w1) < EDGE || Math.abs(z1 - w0) < EDGE) contact += touching(x0, x1, u0, u1);
  }
  return contact;
}

export interface SpotOptions {
  /** `sunny` takes the best light; `snug` packs units together to fit more of them */
  style?: 'sunny' | 'snug';
  /** A last check on a position, such as whether it leaves other plants in shade */
  accept?: (spot: Placed) => boolean;
}

/** The best free spot. Sunny spots also prefer the railing side and tight grouping. */
export function findSpot(space: Space, request: SpotRequest, placed: Footprint[], { style = 'sunny', accept }: SpotOptions = {}): Placed | null {
  const { length, width, height } = space.balcony.dimensionsFt;
  if (request.clearHeightFt > height) return null;

  const found: ScoredSpot[] = [];
  next: for (const { spot, score } of openSpots(space, request)) {
    let spread = 0;
    for (const other of placed) {
      if (overlaps(spot, other)) continue next;
      spread += Math.hypot(other.x - spot.x, other.z - spot.z);
    }
    found.push({ spot, score: style === 'snug' ? contactFt(spot, placed, length, width) * 100 + score : score - spread / Math.max(1, placed.length) });
  }
  found.sort((a, b) => b.score - a.score);
  // Try the best few, then sample the rest, so a narrow balcony still finds its free end.
  const stride = Math.max(1, Math.ceil(found.length / MAX_TRIES));
  for (let i = 0; i < found.length; i += i < 20 ? 1 : stride) {
    const { spot } = found[i];
    if ((!accept || accept(spot)) && leavesWalkway(space, [...placed, spot])) return spot;
  }
  return null;
}

/**
 * About how much floor equipment could stand on: what is free of doors,
 * obstructions, AC air and places kept empty, less a path along the balcony.
 */
export function usableFloorSqFt({ balcony, blocked }: Space): number {
  const { length, width } = balcony.dimensionsFt;
  const cell = 0.1;
  let free = 0, all = 0;
  for (let x = cell / 2; x < length; x += cell) {
    for (let z = cell / 2; z < width; z += cell) {
      all++;
      if (!blocked.some((area) => area.fromFt < 1.9 && Math.abs(area.x - x) < area.width / 2 && Math.abs(area.z - z) < area.depth / 2)) free++;
    }
  }
  return Math.max(0, (free / all) * length * width - WALKWAY_FT * Math.max(length, width));
}
