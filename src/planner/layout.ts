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
  /** See `reachableFrom` */
  within: Map<string, number[][]>;
}

/** Plants may not cut off more of the balcony's length than this leaves open */
const OPEN_LENGTH_SHARE = 0.7;
function columnSpan(reached: Uint8Array, columns: number): number {
  const isReached = (column: number) => {
    for (let cell = column; cell < reached.length; cell += columns) if (reached[cell]) return true;
    return false;
  };
  let low = 0, high = columns - 1;
  while (low <= high && !isReached(low)) low++;
  while (high > low && !isReached(high)) high--;
  return high - low + 1;
}

const cellX = (column: number) => WALKWAY_FT / 2 + column * STEP_FT;

/** Every cell a person can walk to from the first open start. Runs thousands of times per plan, so it avoids allocating. */
function floodFrom(starts: number[], { columns }: Walkway, shut: Uint8Array): Uint8Array {
  const seen = new Uint8Array(shut.length);
  const start = starts.find((cell) => !shut[cell]);
  if (start === undefined) return seen;
  const queue = new Int32Array(shut.length);
  let waiting = 1;
  queue[0] = start;
  seen[start] = 1;
  while (waiting) {
    const cell = queue[--waiting];
    const column = cell % columns;
    if (column > 0 && !shut[cell - 1] && !seen[cell - 1]) { seen[cell - 1] = 1; queue[waiting++] = cell - 1; }
    if (column < columns - 1 && !shut[cell + 1] && !seen[cell + 1]) { seen[cell + 1] = 1; queue[waiting++] = cell + 1; }
    if (cell >= columns && !shut[cell - columns] && !seen[cell - columns]) { seen[cell - columns] = 1; queue[waiting++] = cell - columns; }
    if (cell + columns < shut.length && !shut[cell + columns] && !seen[cell + columns]) { seen[cell + columns] = 1; queue[waiting++] = cell + columns; }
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
    fixed: new Uint8Array(0), doors: [], span: 0, within: new Map(),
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

/**
 * Units placed so far, as a chain: each one is the arrangement before it plus
 * one more unit. Positions are then only compared with the newest unit, which
 * keeps planning quick when many units stand on a large terrace.
 */
export interface Arrangement {
  placed: Footprint[];
  before?: Arrangement;
  /** What is left free, worked out when first needed. `forget` drops it. */
  shut?: Uint8Array;
  path?: Uint8Array;
  ends?: number[][];
  free: Map<string, FreeSpots>;
}
interface FreeSpots {
  spots: ScoredSpot[];
  /** Per spot: feet touching walls or units, and total distance to the units */
  contact: number[]; spread: number[];
  /** Spots known to block the path. Adding more units never opens it again. */
  blocksPath: boolean[];
}
export const nothingPlaced = (): Arrangement => ({ placed: [], free: new Map() });
export const withUnit = (before: Arrangement, spot: Footprint): Arrangement => ({ placed: [...before.placed, spot], before, free: new Map() });
/** Frees memory once nothing more will be added. It is worked out again if it is needed after all. */
export function forget(arrangement: Arrangement): void {
  arrangement.shut = arrangement.path = arrangement.ends = undefined;
  arrangement.free.clear();
}

const shutBy = (walk: Walkway, at: Arrangement): Uint8Array =>
  at.shut ??= at.before ? shutCells(walk, [at.placed.at(-1)!], shutBy(walk, at.before)) : walk.fixed;

const endsBefore = (walk: Walkway, at: Arrangement): number[][] =>
  at.ends ??= at.before ? [...endsBefore(walk, at.before), ...reachableFrom(walk, at.placed.at(-1)!)] : [];

/** Every cell that can be walked to from the first door before the next unit is added. */
function pathBefore(walk: Walkway, at: Arrangement): Uint8Array {
  if (at.path) return at.path;
  const shut = shutBy(walk, at);
  const path = new Uint8Array(shut.length);
  for (const start of walk.doors[0]) {
    if (shut[start] || path[start]) continue;
    floodFrom([start], walk, shut).forEach((reached, cell) => { if (reached) path[cell] = 1; });
  }
  return at.path = path;
}

/** True when every door still opens onto one path that reaches all the equipment. */
function leavesWalkway({ walk }: Space, before: Arrangement, spot: Footprint): boolean {
  if (!walk.doors.length) return false;
  const shut = shutCells(walk, [spot], shutBy(walk, before));
  const ends = [...endsBefore(walk, before), ...reachableFrom(walk, spot)];
  // Quick check first: the path can only shrink, so a unit with no open floor left beside it is out of reach.
  const path = pathBefore(walk, before);
  if (!ends.every((cells) => cells.some((cell) => path[cell] && !shut[cell]))) return false;
  // A door can open onto two pockets; the path has to be one of them.
  let tried: Uint8Array[] = [];
  for (const start of walk.doors[0]) {
    if (shut[start] || tried.some((pocket) => pocket[start])) continue;
    const reached = floodFrom([start], walk, shut);
    if (walk.doors.every((door) => door.some((cell) => reached[cell])) &&
      columnSpan(reached, walk.columns) >= walk.span * OPEN_LENGTH_SHARE &&
      ends.every((cells) => cells.some((cell) => reached[cell]))) return true;
    tried = [...tried, reached];
  }
  return false;
}

/** For each end of a unit, the cells where a person can stand and reach it. Computed once per position. */
function reachableFrom(walk: Walkway, unit: Footprint): number[][] {
  const key = `${unit.x},${unit.z},${unit.width},${unit.depth}`;
  let ends = walk.within.get(key);
  if (ends) return ends;
  const range = REACH_FT + WALKWAY_FT / 2;
  const first = (at: number) => Math.max(0, Math.ceil((at - range - WALKWAY_FT / 2) / STEP_FT));
  const last = (at: number, count: number) => Math.min(count - 1, Math.floor((at + range - WALKWAY_FT / 2) / STEP_FT));
  ends = endsOf(unit).map(([x, z]) => {
    const cells: number[] = [];
    for (let row = first(z); row <= last(z, walk.rows); row++) {
      for (let column = first(x); column <= last(x, walk.columns); column++) {
        const dx = Math.max(0, Math.abs(cellX(column) - x) - WALKWAY_FT / 2);
        const dz = Math.max(0, Math.abs(cellX(row) - z) - WALKWAY_FT / 2);
        if (dx * dx + dz * dz <= REACH_FT * REACH_FT) cells.push(row * walk.columns + column);
      }
    }
    return cells;
  });
  walk.within.set(key, ends);
  return ends;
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

/** Feet of a unit's outline that rest against the walls or the railing. */
const wallContactFt = (a: Footprint, length: number, width: number): number =>
  (a.x - a.width / 2 < EDGE ? a.depth : 0) + (a.x + a.width / 2 > length - EDGE ? a.depth : 0) +
  (a.z - a.depth / 2 < EDGE ? a.width : 0) + (a.z + a.depth / 2 > width - EDGE ? a.width : 0);

/** Feet of a unit's outline that rest against another unit. Snug units waste the least floor. */
function unitContactFt(a: Footprint, b: Footprint): number {
  const gapX = Math.abs(a.x - b.x) - (a.width + b.width) / 2;
  const gapZ = Math.abs(a.z - b.z) - (a.depth + b.depth) / 2;
  if (gapX > EDGE || gapZ > EDGE) return 0;
  return (Math.abs(gapX) < EDGE ? touching(a.z - a.depth / 2, a.z + a.depth / 2, b.z - b.depth / 2, b.z + b.depth / 2) : 0) +
    (Math.abs(gapZ) < EDGE ? touching(a.x - a.width / 2, a.x + a.width / 2, b.x - b.width / 2, b.x + b.width / 2) : 0);
}

function freeSpots(space: Space, request: SpotRequest, at: Arrangement): FreeSpots {
  const key = `${request.width}x${request.depth}x${request.clearHeightFt}`;
  let free = at.free.get(key);
  if (free) return free;
  if (!at.before) {
    const { length, width } = space.balcony.dimensionsFt;
    const spots = openSpots(space, request);
    free = { spots, contact: spots.map(({ spot }) => wallContactFt(spot, length, width)), spread: spots.map(() => 0), blocksPath: spots.map(() => false) };
  } else {
    const earlier = freeSpots(space, request, at.before);
    const unit = at.placed.at(-1)!;
    free = { spots: [], contact: [], spread: [], blocksPath: [] };
    for (let i = 0; i < earlier.spots.length; i++) {
      const { spot } = earlier.spots[i];
      if (overlaps(spot, unit)) continue;
      free.spots.push(earlier.spots[i]);
      free.contact.push(earlier.contact[i] + unitContactFt(spot, unit));
      free.blocksPath.push(earlier.blocksPath[i]);
      free.spread.push(earlier.spread[i] + Math.hypot(unit.x - spot.x, unit.z - spot.z));
    }
  }
  at.free.set(key, free);
  return free;
}

export interface SpotOptions {
  /** Take the free spot closest to this one, whatever the style */
  near?: Placed;
  /** `sunny` takes the best light; `snug` packs units together to fit more of them */
  style?: 'sunny' | 'snug';
  /** A last check on a position, such as whether it leaves other plants in shade */
  accept?: (spot: Placed) => boolean;
}

/** The best free spot. Sunny spots also prefer the railing side and tight grouping. */
export function findSpot(space: Space, request: SpotRequest, at: Arrangement, { style = 'sunny', near, accept }: SpotOptions = {}): Placed | null {
  if (request.clearHeightFt > space.balcony.dimensionsFt.height) return null;
  const { spots, contact, spread, blocksPath } = freeSpots(space, request, at);
  const count = Math.max(1, at.placed.length);
  const scoreOf = (i: number) => near
    ? -Math.hypot(spots[i].spot.x - near.x, spots[i].spot.z - near.z) - (spots[i].spot.turned === near.turned ? 0 : 0.5)
    : (style === 'snug' ? contact[i] * 100 + spots[i].score : spots[i].score - spread[i] / count);
  const works = (i: number) => {
    if (blocksPath[i] || (accept && !accept(spots[i].spot))) return false;
    blocksPath[i] = !leavesWalkway(space, at, spots[i].spot);
    return !blocksPath[i];
  };

  // The best spot usually works, so only rank the others when it does not.
  let best = 0, bestScore = -Infinity;
  for (let i = 0; i < spots.length; i++) {
    const score = scoreOf(i);
    if (score > bestScore) { best = i; bestScore = score; }
  }
  if (!spots.length || works(best)) return spots[best]?.spot ?? null;
  const scores = spots.map((_, i) => scoreOf(i));
  const ranked = scores.map((_, i) => i).sort((a, b) => scores[b] - scores[a]);
  // Try the best few, then sample the rest, so a narrow balcony still finds its free end.
  const stride = Math.max(1, Math.ceil(ranked.length / MAX_TRIES));
  for (let i = 1; i < ranked.length; i += i < 20 ? 1 : stride) if (works(ranked[i])) return spots[ranked[i]].spot;
  return null;
}

export type SpotProblem = 'too_tall' | 'outside' | 'blocked' | 'overlap' | 'path';
/** What is wrong with standing a unit exactly here, or null when it fits. */
export function problemAt(space: Space, clearHeightFt: number, at: Arrangement, spot: Placed): SpotProblem | null {
  const { length, width, height } = space.balcony.dimensionsFt;
  if (clearHeightFt > height) return 'too_tall';
  if (spot.x - spot.width / 2 < -EDGE || spot.x + spot.width / 2 > length + EDGE ||
    spot.z - spot.depth / 2 < -EDGE || spot.z + spot.depth / 2 > width + EDGE) return 'outside';
  if (space.blocked.some((area) => area.fromFt < clearHeightFt && overlaps(spot, area))) return 'blocked';
  if (at.placed.some((other) => overlaps(spot, other))) return 'overlap';
  return leavesWalkway(space, at, spot) ? null : 'path';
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
