/**
 * All 16 crops, grown in code from typical leaf and fruit sizes. Units are feet,
 * like the rest of the 3D view. Each plant stands on y = 0, which is the top of
 * its pot. `detail` 1 is for close views; lower values use fewer triangles.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CropId } from '@/data/crops';
import { leaf, rng, type LeafLook } from './textures';

type V3 = THREE.Vector3;
type Rand = () => number;
export interface PlantPart { geometry: THREE.BufferGeometry; material: THREE.Material }

const CM = 1 / 30.48;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const { smoothstep, lerp, clamp } = THREE.MathUtils;
const v3 = (x: number, y: number, z: number): V3 => new THREE.Vector3(x, y, z);
const Y = v3(0, 1, 0), X = v3(1, 0, 0), Z = v3(0, 0, 1);

const turn = (yaw: number, pitch = 0, roll = 0) =>
  new THREE.Quaternion().setFromAxisAngle(Y, yaw)
    .multiply(new THREE.Quaternion().setFromAxisAngle(X, pitch))
    .multiply(new THREE.Quaternion().setFromAxisAngle(Z, roll));
const place = <T extends THREE.BufferGeometry>(g: T, at: V3, q: THREE.Quaternion, scale = 1): T =>
  g.applyMatrix4(new THREE.Matrix4().compose(at, q, v3(scale, scale, scale)));
/** A direction from the stem: yaw around it, and a height angle */
const outward = (yaw: number, rise: number, length: number) =>
  v3(Math.sin(yaw) * Math.cos(rise) * length, Math.sin(rise) * length, Math.cos(yaw) * Math.cos(rise) * length);

type Tone = [number, number, number];
/** Vertex colours: they multiply the leaf texture, or colour the fruit on their own. */
function tint<T extends THREE.BufferGeometry>(g: T, at: (x: number, y: number, z: number, u: number, v: number) => number | Tone): T {
  const p = g.attributes.position, uv = g.attributes.uv, c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const t = at(p.getX(i), p.getY(i), p.getZ(i), uv.getX(i), uv.getY(i));
    c.set(typeof t === 'number' ? [t, t, t] : t, i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

interface Blade {
  length: number; width: number; nu: number; nv: number;
  /** Half width along the leaf, 0..1 */
  profile: (v: number) => number;
  /** Angle above horizontal at the base, and how far it droops by the tip (radians) */
  rise: number; bend: number;
  twist?: number; cup?: number; ruffle?: number; waves?: number; phase?: number;
  edge?: (u: number, v: number) => number;
}

/** A leaf blade that grows along +z and faces +y */
function blade({ length, width, nu, nv, profile, rise, bend, twist = 0, cup = 0, ruffle = 0, waves = 4, phase = 0, edge }: Blade) {
  const g = new THREE.PlaneGeometry(2, 1, nu, nv), p = g.attributes.position;
  const spine: [number, number][] = [[0, 0]];
  for (let i = 1; i <= 40; i++) {
    const a = rise - bend * ((i - 0.5) / 40) ** 1.4;
    spine.push([spine[i - 1][0] + Math.cos(a) * length / 40, spine[i - 1][1] + Math.sin(a) * length / 40]);
  }
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i), v = clamp(p.getY(i) + 0.5, 0, 1), s = v * 40, k = Math.min(39, Math.floor(s));
    const w = profile(v) * width * (edge ? edge(u, v) : 1), a = rise - bend * v ** 1.4;
    const rim = Math.max(Math.abs(u) ** 3, v ** 9), side = Math.sign(u) * 1.7;
    const wave = Math.sin(v * waves * 6.28 + phase + side) + 0.5 * Math.sin(v * waves * 13.7 + phase * 2.3 - side) +
      (v > 0.7 ? Math.sin(u * waves * 3 + phase) * (v - 0.7) * 2.5 : 0);
    const off = cup * u * u * w + ruffle * rim * wave * smoothstep(v, 0.12, 0.5), tw = twist * v, x = u * w;
    p.setXYZ(i,
      x * Math.cos(tw),
      lerp(spine[k][1], spine[k + 1][1], s - k) + Math.cos(a) * off + x * Math.sin(tw),
      lerp(spine[k][0], spine[k + 1][0], s - k) - Math.sin(a) * off);
  }
  g.computeVertexNormals();
  return g;
}

/** A round stem that tapers from r0 to r1 */
function stem(points: V3[], r0: number, r1: number, sides = 6, segments = 10) {
  const curve = new THREE.CatmullRomCurve3(points), g = new THREE.TubeGeometry(curve, segments, 1, sides, false), p = g.attributes.position;
  for (let i = 0; i <= segments; i++) {
    const c = curve.getPointAt(i / segments), r = lerp(r0, r1, i / segments);
    for (let j = 0; j <= sides; j++) {
      const k = i * (sides + 1) + j;
      p.setXYZ(k, c.x + (p.getX(k) - c.x) * r, c.y + (p.getY(k) - c.y) * r, c.z + (p.getZ(k) - c.z) * r);
    }
  }
  return g;
}

/** Outline shapes shared by several crops */
const OVAL = (v: number) => Math.sin(Math.PI * Math.min(1, 0.03 + v ** 0.8 * 0.97)) ** 0.8;
const OVATE = (v: number) => Math.sin(Math.PI * Math.min(1, 0.05 + v ** 0.62 * 0.95)) ** 0.85;
const LANCE = (v: number) => Math.sin(Math.PI * Math.min(1, 0.03 + v ** 0.75 * 0.97)) ** 1.15;
const PADDLE = (v: number) => lerp(0.2, 1, smoothstep(v, 0.05, 0.58)) * Math.sqrt(Math.max(0, 1 - Math.max(0, (v - 0.55) / 0.452) ** 2.6));
const teeth = (count: number, depth: number) => (u: number, v: number) =>
  1 - depth * (((v * count + 0.12 * Math.abs(u)) % 1) ** 1.5) * Math.min(1, v * 5) * (1 - v * 0.5);

class Grower {
  leaves: THREE.BufferGeometry[] = [];
  stems: THREE.BufferGeometry[] = [];
  fruit: THREE.BufferGeometry[] = [];
  readonly r: Rand;
  constructor(seed: number, readonly detail: number) { this.r = rng(seed); }
  /** Segment counts scale with the level of detail */
  n(full: number, least = 2) { return Math.max(least, Math.round(full * this.detail)); }
  /** A value within `share` of 1 */
  vary(share: number) { return 1 - share + this.r() * share * 2; }
  spread(size: number) { return (this.r() - 0.5) * size; }
  addStem(points: V3[], r0: number, r1: number, sides = 6, segments = 10) {
    this.stems.push(stem(points, r0, r1, this.n(sides, 3), this.n(segments, 3)));
  }
  addLeaf(b: Omit<Blade, 'nu' | 'nv'> & { nu?: number; nv?: number }, at: V3, q: THREE.Quaternion, tone: Tone, base = 0.7) {
    const g = blade({ phase: this.r() * 6, ...b, nu: this.n(b.nu ?? 8), nv: this.n(b.nv ?? 14, 4) });
    this.leaves.push(place(tint(g, (_x, _y, _z, _u, v) => { const k = lerp(base, 1, smoothstep(v, 0, 0.35)); return [tone[0] * k, tone[1] * k, tone[2] * k]; }), at, q));
  }
  /** A fruit turned from an outline of [radius, y] points, hanging down from `at` */
  addFruit(outline: [number, number][], at: V3, q: THREE.Quaternion, colour: (y: number, angle: number) => THREE.Color, shape?: (p: V3) => void, sides = 18) {
    const curve = new THREE.SplineCurve(outline.map(([x, y]) => new THREE.Vector2(x, y)));
    const g = new THREE.LatheGeometry(curve.getPoints(this.n(16, 6)).map((p) => new THREE.Vector2(Math.max(0, p.x), p.y)), this.n(sides, 7));
    if (shape) {
      const p = g.attributes.position, at3 = v3(0, 0, 0);
      for (let i = 0; i < p.count; i++) { at3.fromBufferAttribute(p, i); shape(at3); p.setXYZ(i, at3.x, at3.y, at3.z); }
      g.computeVertexNormals();
    }
    const low = outline[outline.length - 1][1], high = outline[0][1];
    tint(g, (x, y, z) => { const c = colour((y - low) / (high - low), Math.atan2(x, z)); return [c.r, c.g, c.b]; });
    this.fruit.push(place(g, at, q));
  }
  /** The green star where a fruit joins its stalk */
  addCalyx(at: V3, q: THREE.Quaternion, length: number, width: number, tone: Tone, droop = 0.6) {
    for (let k = 0; k < 5; k++) {
      this.addLeaf({ length, width, nu: 2, nv: 5, profile: (v) => 1 - v ** 1.5, rise: 0.1, bend: droop + this.spread(0.5), cup: 0.3 }, at, q.clone().multiply(turn(k * 1.257 + this.spread(0.3))), tone, 1);
    }
  }
}

const mixTone = (a: Tone, k: number): Tone => [a[0] * k, a[1] * k, a[2] * k];
const colourAt = (stops: THREE.Color[], t: number): THREE.Color => {
  const s = clamp(t, 0, 0.999) * (stops.length - 1), i = Math.floor(s);
  return stops[i].clone().lerp(stops[i + 1], s - i);
};
const linear = (...c: Tone) => new THREE.Color(...c);

// --- rosettes: leaves from one crown -----------------------------------------

function lettuce(g: Grower) {
  const count = Math.round(lerp(13, 22, g.detail));
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1), length = lerp(8.5, 13.5, t ** 0.8) * g.vary(0.1) * CM, pale = lerp(1.22, 0.88, t) * g.vary(0.07);
    const b = blade({
      length, width: length * lerp(0.36, 0.47, t), nu: g.n(20, 6), nv: g.n(24, 7), profile: PADDLE,
      rise: lerp(1.55, 0.6, t ** 0.9) + g.spread(0.2), bend: lerp(-0.6, 0.85, t) + g.spread(0.3),
      twist: g.spread(0.5), cup: lerp(0.75, 0.22, t), ruffle: lerp(0.35, 0.95, t) * CM, waves: 3.3 + g.r() * 1.5, phase: g.r() * 6,
    });
    tint(b, (_x, _y, _z, _u, v) => { const k = pale * lerp(0.34, 1, smoothstep(v, 0, 0.55)); return [k * lerp(1.12, 1, t), k, k * lerp(1.05, 0.9, t)]; });
    g.leaves.push(place(b, v3(0, 0.02 + (1 - t) * 0.03, 0), turn(i * GOLDEN + g.spread(0.4))));
  }
}

interface Rosette {
  count: number; stalk: [inner: number, outer: number]; blade: [inner: number, outer: number]; ratio: number;
  profile: (v: number) => number; stalkWidth: number; ruffle: number; edge?: Blade['edge']; cup: number; bend: number; lean: number;
}
/** Leaves on their own stalks: palak, sarson, bok choy */
function rosette(g: Grower, s: Rosette) {
  const count = Math.round(s.count * lerp(0.65, 1, g.detail));
  for (let i = 0; i < count; i++) {
    const t = (i + 0.4) / count, yaw = i * GOLDEN + g.spread(0.5), size = g.vary(0.13);
    const rise = lerp(1.5, s.lean, t ** 0.9) + g.spread(0.16), reach = lerp(...s.stalk, t) * size * CM, length = lerp(...s.blade, t) * size * CM;
    const from = outward(yaw, 0, 0.012 + t * 0.028).setY(-0.01), to = from.clone().add(outward(yaw, rise, reach)), bow = outward(yaw, rise + 0.25, reach * 0.5).add(from);
    g.addStem([from, bow, to, to.clone().add(outward(yaw, rise - 0.15, length * 0.3))], s.stalkWidth, s.stalkWidth * 0.35, 6, 9);
    const k = lerp(1.18, 0.86, t) * g.vary(0.1);
    g.addLeaf({
      length, width: length * s.ratio, nu: 10, nv: 18, profile: s.profile, rise: rise - 0.12, bend: s.bend * lerp(0.4, 1, t) + g.spread(0.35),
      twist: g.spread(0.5), cup: s.cup, ruffle: s.ruffle * CM, waves: 3 + g.r(), edge: s.edge,
    }, to, turn(yaw), [k * 1.02, k, k * 0.92], 0.8);
  }
}

// --- leafy stems: herbs and chaulai --------------------------------------------

interface Stems {
  count: number; tall: number; lean: number; nodes: number; leaf: [low: number, top: number]; ratio: number;
  profile: (v: number) => number; edge?: Blade['edge']; cup: number; bend: number; stalk: number; ruffle?: number;
  thick: number; tone: Tone; crown?: number;
}
/** Upright stems with leaves in opposite pairs */
function leafyStems(g: Grower, s: Stems) {
  const count = Math.max(3, Math.round(s.count * lerp(0.6, 1, g.detail)));
  for (let i = 0; i < count; i++) {
    const t = Math.sqrt((i + 0.3) / count), yaw = i * GOLDEN + g.spread(0.5), tall = s.tall * lerp(1.05, 0.72, t) * g.vary(0.13) * CM;
    const at = (h: number) => outward(yaw, 0, 0.02 + t * 0.05 + tall * s.lean * t * h ** 1.4).setY(tall * h * (1 - 0.12 * t * h));
    g.addStem([at(0), at(0.35), at(0.7), at(1)], s.thick, s.thick * 0.5, 5, 7);
    const nodes = Math.max(2, Math.round(s.nodes * lerp(0.75, 1, g.detail)));
    for (let k = 0; k <= nodes; k++) {
      const h = lerp(0.24, 1, k / nodes), top = k === nodes, pairs = top ? (s.crown ?? 4) : 2;
      for (let j = 0; j < pairs; j++) {
        const face = yaw + k * 1.57 + (j / pairs) * 6.283 + g.spread(0.5), length = lerp(...s.leaf, h ** 1.3) * (top ? 0.75 : 1) * g.vary(0.16) * CM;
        const rise = (top ? 0.75 : 0.35) + g.spread(0.35), from = at(h), tip = from.clone().add(outward(face, rise, s.stalk * length));
        if (s.stalk > 0.15) g.addStem([from, from.clone().lerp(tip, 0.5), tip], s.thick * 0.4, s.thick * 0.25, 4, 3);
        const shade = lerp(0.66, 1.14, h) * g.vary(0.09);
        g.addLeaf({ length, width: length * s.ratio, nu: 6, nv: 10, profile: s.profile, edge: s.edge, rise, bend: s.bend * g.vary(0.4), cup: s.cup, twist: g.spread(0.4), ruffle: (s.ruffle ?? 0) * length, waves: 2.5 }, tip, turn(face), mixTone(s.tone, shade));
      }
    }
  }
}

/** One flat, three-lobed, toothed dhaniya leaf */
function dhaniyaLeaf(g: Grower, size: number) {
  const n = g.n(46, 14), rings = g.n(3, 1), pos: number[] = [], uv: number[] = [], index: number[] = [];
  const span = 2.15, cup = 0.15 + g.r() * 0.35, wob = g.r() * 6;
  for (let ring = 0; ring <= rings; ring++) for (let i = 0; i <= n; i++) {
    const a = lerp(-span, span, i / n), out = ring / rings, lobe = Math.abs(Math.cos(a * 1.42)) ** 0.55;
    const R = size * (0.4 + 0.6 * lobe) * (1 + 0.1 * Math.cos(a * 11.5)) * (1 - 0.1 * Math.abs(a)) * out, x = Math.sin(a) * R, z = Math.cos(a) * R + size * 0.12;
    pos.push(x, (x * x * cup - z * z * 0.28) / size + Math.sin(a * 4 + wob) * 0.07 * R * out, z);
    uv.push(0.5 + (x / size) * 0.42, 0.18 + (Math.cos(a) * R / size) * 0.62);
    if (ring < rings && i < n) { const k = ring * (n + 1) + i; index.push(k, k + n + 1, k + 1, k + 1, k + n + 1, k + n + 2); }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setIndex(index); out.computeVertexNormals();
  return out;
}

/** Thin stems from one crown, each carrying clusters: dhaniya and methi */
function sprays(g: Grower, count: number, tall: [inner: number, outer: number], hangLeaf: (at: V3, yaw: number, size: number, tone: Tone) => void, sizes: [side: number, top: number]) {
  count = Math.round(count * lerp(0.6, 1, g.detail));
  for (let i = 0; i < count; i++) {
    const t = Math.sqrt((i + 0.5) / count), yaw = i * GOLDEN + g.r() * 0.5, h = lerp(...tall, t ** 1.6) * (0.8 + g.r() * 0.35) * CM, out = h * lerp(0.08, 1.05, t);
    const at = (s: number) => outward(yaw, 0, 0.03 + out * s ** 1.5).setY(h * (s - 0.18 * t * s * s));
    g.addStem([at(0), at(0.35), at(0.7), at(1)], 0.0052, 0.0028, 5, 8);
    const hang = (s: number, side: number, reach: number, size: number) => {
      const from = at(s), face = yaw + side + g.spread(0.5), tip = from.clone().add(v3(Math.sin(face) * reach, reach * 0.55, Math.cos(face) * reach));
      if (reach) g.addStem([from, from.clone().lerp(tip, 0.5).add(v3(0, reach * 0.08, 0)), tip], 0.0028, 0.0018, 4, 4);
      const k = (0.78 + g.r() * 0.4) * lerp(0.45, 1, smoothstep(tip.y, 0.02, 0.32)), young = g.r();
      hangLeaf(tip, face, size, [k * lerp(0.92, 1.12, young), k, k * 0.9]);
    };
    hang(1, 0, 0, sizes[1] * (0.95 + g.r() * 0.25));
    for (const s of [0.86, 0.66]) for (const side of [-1, 1]) if (g.r() < 0.93) hang(s, side * (0.9 + g.r() * 0.4), (s > 0.8 ? 1.8 : 2.8) * CM, sizes[0] * (0.8 + g.r() * 0.4));
  }
}

function dhaniya(g: Grower) {
  sprays(g, 30, [17, 9.5], (at, yaw, size, tone) => {
    g.leaves.push(place(tint(dhaniyaLeaf(g, size * CM), () => tone), at, turn(yaw + g.spread(0.6), g.spread(0.5), g.spread(0.7))));
  }, [2.1, 2.7]);
}

/** Three small oval leaflets on each stalk */
function methi(g: Grower) {
  sprays(g, 26, [18, 10], (at, yaw, size, tone) => {
    const tilt = turn(yaw, g.spread(0.6), g.spread(0.6));
    for (const side of [-1.25, 0, 1.25]) g.addLeaf({
      length: size * CM * (side ? 0.88 : 1), width: size * CM * 0.33, nu: 4, nv: 8, profile: (v) => Math.sin(Math.PI * Math.min(1, 0.04 + v ** 1.25 * 0.9)) ** 0.7,
      rise: 0.25, bend: 0.6, cup: 0.35,
    }, at, tilt.clone().multiply(turn(side)), tone);
  }, [2.3, 2.9]);
}

function springOnion(g: Grower) {
  for (let i = 0; i < 6; i++) {
    const yaw = i * GOLDEN, base = outward(yaw, 0, i ? 0.045 : 0), blades = 3;
    g.fruit.push(tint(stem([base.clone().setY(-0.02), base.clone().setY(0.1), base.clone().setY(0.24)], 0.021, 0.015, g.n(9, 5), 5), (_x, y) => {
      const c = linear(0.86, 0.87, 0.76).lerp(linear(0.2, 0.42, 0.08), smoothstep(y, 0.06, 0.24)); return [c.r, c.g, c.b];
    }));
    for (let k = 0; k < blades; k++) {
      const face = yaw + k * 2.2 + g.spread(0.8), tall = (30 - k * 4) * g.vary(0.14) * CM, lean = 0.1 + g.r() * 0.22, flop = k === 2 || g.r() < 0.25 ? 0.5 : 0.08;
      const at = (s: number) => base.clone().add(outward(face, 0, tall * (lean * s + flop * s ** 3))).setY(0.2 + tall * (s * 0.8 - flop * 0.45 * s ** 4));
      const tube = stem([at(0), at(0.3), at(0.6), at(0.85), at(1)], 0.0145, 0.0025, g.n(8, 4), g.n(14, 6)), shade = g.vary(0.12);
      g.fruit.push(tint(tube, (_x, y) => { const c = linear(0.17, 0.38, 0.07).lerp(linear(0.06, 0.2, 0.05), smoothstep(y, 0.2, 0.75)); return [c.r * shade, c.g * shade, c.b * shade]; }));
    }
  }
}

// --- fruiting plants -----------------------------------------------------------

function cherryTomato(g: Grower) {
  const tall = 98 * CM;
  const main = new THREE.CatmullRomCurve3(Array.from({ length: 9 }, (_, i) => v3(Math.sin(i * 1.3) * 0.045 + 0.05, tall * i / 8, Math.cos(i * 1.7) * 0.04 + 0.03)));
  g.addStem(main.points, 0.021, 0.008, 9, 50);
  const nodes = 21, serrate = teeth(4.6, 0.3);
  for (let i = 0; i < nodes; i++) {
    const t = i / (nodes - 1), from = main.getPointAt(0.07 + t * 0.92), yaw = i * 2.4 + g.spread(0.5);
    const length = (t > 0.85 ? lerp(18, 7, (t - 0.85) / 0.15) : 24 + g.r() * 7) * CM, up = lerp(0.55, 0.95, t), sag = lerp(1, 0.6, t);
    const at = (s: number) => from.clone().add(v3(Math.sin(yaw) * length * s * 0.9, length * (up * s - sag * s * s), Math.cos(yaw) * length * s * 0.9));
    g.addStem([at(0), at(0.3), at(0.65), at(1)], 0.0075, 0.0032, 5, 10);
    const slope = (s: number) => -Math.atan2(up - 2 * sag * s, 0.9), shade = (0.82 + g.r() * 0.25) * lerp(0.82, 1.1, t), big = length / CM / 27;
    const add = (s: number, side: number, size: number, droop: number) => g.addLeaf({
      length: size * CM, width: size * CM * (0.27 + g.r() * 0.06), nv: 26, profile: OVAL, rise: 0.1 - droop * 0.4, bend: 0.5 + droop + g.r() * 0.4,
      cup: 0.3 + g.r() * 0.3, ruffle: size * CM * 0.035, waves: 3, twist: g.spread(0.6), edge: serrate,
    }, at(s), turn(yaw + side, slope(s) * Math.cos(side) * 0.8, g.spread(0.5)), [shade * lerp(0.95, 1.1, t), shade, shade * 0.95], 0.75);
    add(1, 0, 11 * big, 0.3);
    for (const [s, size] of [[0.8, 10], [0.57, 9.5], [0.34, 6.5]]) for (const side of [-1, 1]) add(s + side * 0.02, side * (1.05 + g.r() * 0.25), size * big * (0.85 + g.r() * 0.3), 0.1 + g.r() * 0.5);
    if (g.detail > 0.7) for (const side of [-1, 1]) add(0.69, side * 1.2, 3.4 * big, 0.2);
  }
  // Each truss ripens from the stem outwards, and the lowest truss first
  const ripening = [linear(0.16, 0.3, 0.035), linear(0.42, 0.42, 0.05), linear(0.72, 0.2, 0.02), linear(0.6, 0.022, 0.012)];
  for (const [h, yaw, green] of [[0.26, 0.55, 0], [0.42, 1.75, 0.12], [0.57, -0.15, 0.42], [0.72, 1.05, 0.95]]) {
    const from = main.getPointAt(h), dir = outward(yaw, 0, 1), side = v3(dir.z, 0, -dir.x);
    const at = (s: number) => from.clone().addScaledVector(dir, 0.36 * Math.sin(s * 1.45)).add(v3(0, 0.1 * s - 0.5 * s * s, 0));
    g.addStem([at(0), at(0.3), at(0.65), at(1)], 0.0065, 0.0035, 6, 10);
    for (let i = 0; i < 9; i++) {
      const s = 0.36 + i * 0.08, sign = i % 2 ? 1 : -1, r = (1.38 - i * 0.045 - green * 0.2) * CM * g.vary(0.05);
      const top = at(s).addScaledVector(side, sign * (0.052 + g.r() * 0.012)).add(v3(0, -0.012, 0));
      g.addStem([at(s), at(s).lerp(top, 0.6).add(v3(0, 0.012, 0)), top], 0.0032, 0.0036, 5, 5);
      const ripe = 1.25 - green * 1.35 - i * 0.075 + g.spread(0.16), q = turn(g.r() * 6, sign * 0.2);
      g.addFruit([[0, 0], [r * 0.45, r * 0.06], [r, -r * 0.9], [r * 0.62, -r * 1.68], [0, -r * 1.94]], top, q, (y) => colourAt(ripening, ripe - (y - 0.5) * 0.18), undefined, 24);
      g.addCalyx(top.clone().add(v3(0, 0.002, 0)), q, r * 1.05, r * 0.15, [0.9, 1.05, 0.8]);
    }
  }
}

interface Bush {
  tall: number; reach: number; leaf: number; ratio: number; profile: (v: number) => number; ruffle: number; cup: number; stemTone?: Tone;
  fruits: number; fruit: (g: Grower, at: V3, i: number) => void;
}
/** A branching bush: chilli, capsicum, brinjal */
function bush(g: Grower, s: Bush) {
  const tall = s.tall * CM, tips: { at: V3; yaw: number; h: number }[] = [];
  g.addStem([v3(0, -0.02, 0), v3(0.012, tall * 0.2, 0.008), v3(0, tall * 0.42, 0)], 0.022, 0.015, 8, 8);
  const arms = 6;
  for (let i = 0; i < arms; i++) {
    const yaw = i * GOLDEN + 0.4, start = v3(0, tall * (0.2 + 0.22 * i / arms), 0), reach = s.reach * CM * g.vary(0.15), up = tall * (0.62 + 0.22 * (i / arms)) * g.vary(0.1);
    const at = (h: number) => start.clone().add(outward(yaw + h * 0.35, 0, reach * h ** 0.9)).add(v3(0, (up - start.y * 0.5) * h ** 1.15, 0));
    g.addStem([start, at(0.33), at(0.66), at(1)], 0.012, 0.005, 6, 8);
    for (let k = 0; k < 5; k++) tips.push({ at: at(0.24 + k * 0.19), yaw: yaw + k * 2.3, h: (0.24 + k * 0.19) });
  }
  for (const { at, yaw, h } of tips) for (let j = 0; j < 3; j++) {
    const face = yaw + j * 2.09 + g.spread(0.7), length = s.leaf * CM * lerp(1.1, 0.72, h) * g.vary(0.2), rise = 0.2 + h * 0.3 + g.spread(0.4);
    const tip = at.clone().add(outward(face, rise + 0.2, length * 0.32));
    g.addStem([at, at.clone().lerp(tip, 0.5).add(v3(0, 0.006, 0)), tip], 0.004, 0.0025, 4, 3);
    const k = lerp(0.72, 1.1, smoothstep(tip.y, tall * 0.25, tall)) * g.vary(0.1);
    g.addLeaf({ length, width: length * s.ratio, nu: 8, nv: 14, profile: s.profile, rise: rise - 0.1, bend: 0.8 + g.r() * 0.7, cup: s.cup, ruffle: s.ruffle * length, waves: 2.2, twist: g.spread(0.5) }, tip, turn(face), [k, k, k * 0.95]);
  }
  // Fruit hangs from the lower and middle branches, not the soft new tips
  const bearing = tips.filter(({ h }) => h > 0.3 && h < 0.9);
  for (let i = 0; i < s.fruits; i++) {
    const { at, yaw } = bearing[(i * 7 + 1) % bearing.length];
    s.fruit(g, at.clone().add(outward(yaw + 1, 0, 0.07 + g.r() * 0.06)), i);
  }
}

function hangFruit(g: Grower, from: V3, drop: number, tone: Tone, calyx: number, build: (top: V3, q: THREE.Quaternion) => void) {
  const top = from.clone().add(v3(0, -drop, 0)), q = turn(g.r() * 6, g.spread(0.45));
  g.addStem([from.clone().add(v3(0, 0.02, 0)), from.clone().lerp(top, 0.4).add(v3(0.012, 0, 0)), top], 0.0052, 0.0065, 5, 5);
  build(top, q);
  g.addCalyx(top.clone().add(v3(0, 0.004, 0)), q, calyx, calyx * 0.4, tone, 1.1);
}

const greenChilli = (g: Grower) => bush(g, {
  tall: 48, reach: 15, leaf: 8.5, ratio: 0.21, profile: LANCE, ruffle: 0.03, cup: 0.3, fruits: 22,
  fruit: (gr, at, i) => hangFruit(gr, at, 0.05, [0.9, 1, 0.8], 0.026, (top, q) => {
    const L = (7 + gr.r() * 3) * CM, r = 0.52 * CM, bend = gr.spread(0.12), red = i === 5;
    gr.addFruit([[0, 0], [r * 0.95, -0.004], [r, -L * 0.25], [r * 0.72, -L * 0.62], [r * 0.3, -L * 0.92], [0, -L]], top, q,
      () => (red ? linear(0.55, 0.03, 0.01) : linear(0.12, 0.3, 0.03)), (p) => { p.x += bend * (p.y / L) ** 2; }, 10);
  }),
});

const capsicum = (g: Grower) => bush(g, {
  tall: 56, reach: 16, leaf: 12, ratio: 0.27, profile: OVATE, ruffle: 0.03, cup: 0.3, fruits: 6,
  fruit: (gr, at) => hangFruit(gr, at, 0.07, [0.8, 1, 0.7], 0.05, (top, q) => {
    const r = 3.5 * CM * gr.vary(0.1), L = r * 2.3, twist = gr.r() * 6, shade = gr.vary(0.15);
    gr.addFruit([[0, -r * 0.22], [r * 0.45, -r * 0.02], [r * 0.95, -r * 0.4], [r, -L * 0.42], [r * 0.8, -L * 0.86], [r * 0.42, -L], [0, -L * 0.9]], top, q,
      (_y, a) => linear(0.05, 0.2, 0.022).multiplyScalar(shade * (0.9 + 0.12 * Math.cos(a * 4 + twist))),
      (p) => { const k = 1 + 0.085 * Math.cos(Math.atan2(p.x, p.z) * 4 + twist); p.x *= k; p.z *= k; }, 32);
  }),
});

const brinjal = (g: Grower) => bush(g, {
  tall: 56, reach: 17, leaf: 15, ratio: 0.34, profile: OVATE, ruffle: 0.07, cup: 0.2, fruits: 6,
  fruit: (gr, at) => hangFruit(gr, at, 0.09, [0.75, 0.85, 0.75], 0.085, (top, q) => {
    const r = 2.7 * CM * gr.vary(0.12), L = r * 3.6;
    gr.addFruit([[0, 0], [r * 0.5, -0.01], [r * 0.72, -L * 0.25], [r, -L * 0.65], [r * 0.72, -L * 0.93], [0, -L]], top, q,
      (y) => linear(0.05, 0.008, 0.05).lerp(linear(0.022, 0.003, 0.026), 1 - y), undefined, 24);
  }),
});

function cucumber(g: Grower) {
  const tall = 112 * CM, wind = (h: number) => outward(h * 9, 0, 0.055).setY(tall * h).add(v3(0.03, 0, 0));
  g.addStem(Array.from({ length: 26 }, (_, i) => wind(i / 25)), 0.017, 0.008, 7, 70);
  // Broad leaf with five shallow points, joined at a notch
  const lobed = (size: number) => {
    const n = g.n(50, 20), rings = g.n(5, 2), pos: number[] = [], uv: number[] = [], index: number[] = [], fold = 0.12 + g.r() * 0.2, wob = g.r() * 6;
    for (let ring = 0; ring <= rings; ring++) for (let i = 0; i <= n; i++) {
      const a = lerp(-2.75, 2.75, i / n), out = ring / rings, R = size * (0.8 + 0.2 * Math.cos(a * 5 / 1.15) + 0.03 * Math.cos(a * 31)) * (1 - 0.055 * a * a) * out;
      const x = Math.sin(a) * R, z = Math.cos(a) * R;
      pos.push(x, fold * Math.abs(x) - (z * Math.abs(z) * 0.35) / size + Math.sin(a * 6 + wob) * 0.05 * R * out, z);
      uv.push(0.5 + (x / size) * 0.48, 0.3 + (z / size) * 0.62);
      if (ring < rings && i < n) { const k = ring * (n + 1) + i; index.push(k, k + n + 1, k + 1, k + 1, k + n + 1, k + n + 2); }
    }
    const b = new THREE.BufferGeometry();
    b.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); b.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    b.setIndex(index); b.computeVertexNormals();
    return b;
  };
  const nodes = 22;
  for (let i = 0; i < nodes; i++) {
    const h = 0.05 + 0.93 * i / (nodes - 1), from = wind(h), yaw = i * 2.5 + g.spread(0.5), size = lerp(1, 0.55, smoothstep(h, 0.75, 1)) * g.vary(0.15), reach = 11 * CM * size;
    const tip = from.clone().add(outward(yaw, 0.5, reach));
    g.addStem([from, from.clone().add(outward(yaw, 0.75, reach * 0.5)), tip], 0.007, 0.0045, 5, 6);
    const k = lerp(0.8, 1.12, h) * g.vary(0.08);
    g.leaves.push(place(tint(lobed(7.8 * CM * size), () => [k, k, k * 0.9]), tip, turn(yaw + g.spread(0.4), 0.35 + g.r() * 0.45, g.spread(0.4))));
  }
  for (let i = 0; i < 7; i++) {
    const from = wind(0.18 + i * 0.1), yaw = i * 2.1 + 0.6, L = (i % 3 === 2 ? 8 : 13) * g.vary(0.12) * CM, r = L * 0.125, top = from.clone().add(outward(yaw, -0.2, 0.13));
    g.addStem([from, from.clone().lerp(top, 0.5).add(v3(0, 0.02, 0)), top], 0.005, 0.006, 5, 5);
    const bow = g.spread(0.08);
    g.addFruit([[0, 0.004], [r * 0.6, -0.006], [r, -L * 0.2], [r * 1.05, -L * 0.6], [r * 0.7, -L * 0.94], [0, -L]], top, turn(yaw, g.spread(0.2)),
      (y, a) => linear(0.035, 0.12, 0.018).lerp(linear(0.18, 0.34, 0.07), clamp((1 - y) * 0.75 + 0.14 * Math.cos(a * 9), 0, 1)), (p) => { p.x += bow * Math.sin((p.y / L) * 3.14); }, 20);
  }
}

function strawberry(g: Grower) {
  const count = Math.round(16 * lerp(0.7, 1, g.detail)), serrate = teeth(7, 0.2);
  for (let i = 0; i < count; i++) {
    const t = (i + 0.4) / count, yaw = i * GOLDEN + g.spread(0.4), rise = lerp(1.35, 0.5, t) + g.spread(0.2), reach = lerp(9, 12, t) * g.vary(0.15) * CM;
    const at = (s: number) => outward(yaw, rise, reach * s).add(v3(0, -0.06 * s * s * t, 0));
    g.addStem([at(0), at(0.5), at(1)], 0.006, 0.0042, 5, 6);
    const k = lerp(1.18, 0.84, t) * g.vary(0.1), size = lerp(5, 7, t) * CM * g.vary(0.1), q = turn(yaw, g.spread(0.3), g.spread(0.4));
    for (const side of [-1.35, 0, 1.35]) g.addLeaf({ length: size, width: size * 0.42, nu: 8, nv: 18, profile: (v) => Math.sin(Math.PI * Math.min(1, 0.03 + v ** 0.95 * 0.93)) ** 0.62, rise: 0.15, bend: 0.75, cup: 0.35, edge: serrate }, at(1), q.clone().multiply(turn(side)), [k, k, k * 0.95]);
  }
  for (let i = 0; i < 9; i++) {
    const yaw = i * 1.9 + 0.5, reach = (15 + g.r() * 4) * CM, at = (s: number) => outward(yaw, 0, reach * s).setY(0.05 + 0.42 * s - 0.47 * s * s);
    g.addStem([at(0), at(0.4), at(0.75), at(1)], 0.0045, 0.003, 5, 8);
    const flower = i % 4 === 3, q = turn(yaw, g.spread(0.4));
    if (flower) {
      for (let k = 0; k < 5; k++) g.fruit.push(place(tint(blade({ length: 0.032, width: 0.015, nu: 4, nv: 4, profile: OVAL, rise: 0.3, bend: 0.1 }), () => [0.86, 0.86, 0.8]), at(1), turn(yaw + k * 1.257, 0.4)));
      g.fruit.push(tint(new THREE.SphereGeometry(0.011, 8, 6).translate(...at(1).add(v3(0, 0.006, 0)).toArray()), () => [0.6, 0.45, 0.04]));
      continue;
    }
    const ripe = i % 4 === 2 ? 0.25 : 1, r = 1.5 * CM * g.vary(0.12), L = r * 2.35;
    g.addFruit([[0, 0], [r * 0.75, -0.004], [r, -L * 0.28], [r * 0.7, -L * 0.68], [r * 0.25, -L * 0.95], [0, -L]], at(1), q, (y, a) => {
      const seed = Math.cos(a * 9 + Math.floor(y * 9) * 3.14) * Math.cos(y * 28) > 0.72 ? 1 : 0;
      return linear(0.62, 0.66, 0.4).lerp(linear(0.58, 0.012, 0.014), clamp(ripe * (1.25 - y * 0.4), 0, 1)).lerp(linear(0.7, 0.42, 0.08), seed * 0.6);
    }, undefined, 28);
    g.addCalyx(at(1).add(v3(0, 0.003, 0)), q, r * 1.05, r * 0.3, [0.9, 1.05, 0.8], 0.4);
  }
}

// --- the list ------------------------------------------------------------------

interface Species {
  grow: (g: Grower) => void;
  leaf?: LeafLook & { roughness: number; relief: number };
  stem?: string;
  /** How shiny fruit is; `clearcoat` 0 also suits onion stalks */
  fruit?: { roughness: number; clearcoat: number };
  /** Bamboo cane height in cm, for plants that need one */
  cane?: number;
}

const WAXY = { roughness: 0.2, clearcoat: 0.6 };
const SPECIES: Record<CropId, Species> = {
  lettuce: { grow: lettuce, leaf: { dark: '#5f9a24', light: '#a3cc4c', vein: '#dcebad', veins: 7, puff: 1.5, spread: 0.72, midrib: 0.075, seed: 3, roughness: 0.42, relief: 0.9 } },
  palak: {
    grow: (g) => rosette(g, { count: 17, stalk: [4, 9], blade: [7, 12], ratio: 0.32, profile: OVATE, stalkWidth: 0.0085, ruffle: 0.35, cup: 0.25, bend: 0.95, lean: 0.62 }),
    leaf: { dark: '#25661c', light: '#4b8d2c', vein: '#9cc46c', veins: 6, puff: 1.7, spread: 0.75, midrib: 0.03, seed: 13, roughness: 0.38, relief: 1 }, stem: '#7fae4c',
  },
  sarson: {
    grow: (g) => rosette(g, { count: 14, stalk: [5, 10], blade: [10, 18], ratio: 0.3, profile: PADDLE, stalkWidth: 0.012, ruffle: 0.9, edge: teeth(9, 0.22), cup: 0.2, bend: 1.05, lean: 0.72 }),
    leaf: { dark: '#3f7a22', light: '#74a63a', vein: '#cfe3a0', veins: 7, puff: 1.5, spread: 0.8, midrib: 0.05, seed: 17, roughness: 0.5, relief: 1 }, stem: '#a3c46c',
  },
  bok_choy: {
    grow: (g) => rosette(g, { count: 13, stalk: [8, 10.5], blade: [7, 11], ratio: 0.42, profile: OVAL, stalkWidth: 0.034, ruffle: 0.2, cup: 0.35, bend: 0.75, lean: 0.9 }),
    leaf: { dark: '#24601f', light: '#4a8a30', vein: '#d6e6bd', veins: 6, puff: 1.2, spread: 0.7, midrib: 0.06, seed: 19, roughness: 0.34, relief: 0.8 }, stem: '#dfe7c6',
  },
  chaulai: {
    grow: (g) => leafyStems(g, { count: 6, tall: 25, lean: 0.42, nodes: 6, leaf: [9, 7.5], ratio: 0.32, profile: OVATE, cup: 0.25, bend: 0.85, stalk: 0.45, ruffle: 0.03, thick: 0.013, tone: [1, 1, 1], crown: 5 }),
    leaf: { dark: '#3a6b22', light: '#5f9434', vein: '#b5707a', veins: 7, puff: 1.3, spread: 0.8, midrib: 0.03, seed: 23, roughness: 0.5, relief: 0.9 }, stem: '#a34a5a',
  },
  dhaniya: { grow: dhaniya, leaf: { dark: '#2f7a1f', light: '#5fa636', vein: '#a8cf77', veins: 5, puff: 0.8, spread: 0.6, midrib: 0.012, seed: 5, roughness: 0.5, relief: 0.5 }, stem: '#7fae4c' },
  methi: { grow: methi, leaf: { dark: '#4a8426', light: '#7fae3e', vein: '#bcd58a', veins: 6, puff: 0.6, spread: 0.9, midrib: 0.025, seed: 27, roughness: 0.55, relief: 0.5 }, stem: '#94b860' },
  pudina: {
    grow: (g) => leafyStems(g, { count: 13, tall: 19, lean: 0.75, nodes: 5, leaf: [5.2, 4.2], ratio: 0.34, profile: OVATE, edge: teeth(8, 0.2), cup: 0.3, bend: 0.7, stalk: 0.08, ruffle: 0.03, thick: 0.007, tone: [1, 1, 1] }),
    leaf: { dark: '#2f7d32', light: '#5aa744', vein: '#a5cf86', veins: 7, puff: 2.2, spread: 0.85, midrib: 0.025, seed: 29, roughness: 0.55, relief: 1.2 }, stem: '#7a7a48',
  },
  basil: {
    grow: (g) => leafyStems(g, { count: 7, tall: 22, lean: 0.55, nodes: 5, leaf: [8, 6], ratio: 0.33, profile: OVATE, cup: 0.75, bend: 1.05, stalk: 0.22, ruffle: 0.02, thick: 0.009, tone: [1, 1, 1], crown: 5 }),
    leaf: { dark: '#3d8526', light: '#72b03a', vein: '#a9cf74', veins: 6, puff: 1.8, spread: 0.8, midrib: 0.022, seed: 31, roughness: 0.28, relief: 1 }, stem: '#86ad52',
  },
  spring_onion: { grow: springOnion, fruit: { roughness: 0.45, clearcoat: 0 } },
  cherry_tomato: { grow: cherryTomato, leaf: { dark: '#2c5f1c', light: '#558a30', vein: '#93b765', veins: 8, puff: 1.3, spread: 0.85, midrib: 0.022, seed: 9, roughness: 0.55, relief: 0.9 }, stem: '#5d7f37', fruit: WAXY, cane: 125 },
  green_chilli: { grow: greenChilli, leaf: { dark: '#2a661f', light: '#4d8d30', vein: '#94bb66', veins: 6, puff: 1, spread: 0.8, midrib: 0.03, seed: 33, roughness: 0.4, relief: 0.8 }, stem: '#5f8a3a', fruit: WAXY, cane: 50 },
  capsicum: { grow: capsicum, leaf: { dark: '#265c1d', light: '#47842e', vein: '#94bb66', veins: 6, puff: 1.2, spread: 0.8, midrib: 0.028, seed: 35, roughness: 0.38, relief: 0.8 }, stem: '#5f8a3a', fruit: { roughness: 0.16, clearcoat: 0.9 }, cane: 58 },
  brinjal: { grow: brinjal, leaf: { dark: '#44703a', light: '#6d9450', vein: '#a99bb0', veins: 6, puff: 1.3, spread: 0.85, midrib: 0.03, seed: 37, roughness: 0.68, relief: 1 }, stem: '#5a4a5c', fruit: { roughness: 0.12, clearcoat: 1 }, cane: 58 },
  cucumber: { grow: cucumber, leaf: { dark: '#38702a', light: '#639639', vein: '#a9c77a', veins: 6, puff: 1.6, spread: 0.95, midrib: 0.02, seed: 39, roughness: 0.6, relief: 1.1 }, stem: '#7a9c4a', fruit: { roughness: 0.38, clearcoat: 0.2 }, cane: 125 },
  strawberry: { grow: strawberry, leaf: { dark: '#2f6a25', light: '#548f34', vein: '#9cc170', veins: 9, puff: 1.8, spread: 0.75, midrib: 0.025, seed: 43, roughness: 0.5, relief: 1.1 }, stem: '#94a860', fruit: { roughness: 0.25, clearcoat: 0.5 } },
};
export const caneHeightFt = (crop: CropId): number => (SPECIES[crop].cane ?? 0) * CM;
export const isGrowable = (crop: string): crop is CropId => crop in SPECIES;

/** Lets light glow through a leaf that is lit from behind. The photo traces this instead. */
function leafMaterial(look: NonNullable<Species['leaf']>): THREE.Material {
  const m = new THREE.MeshPhysicalMaterial({
    ...leaf(512, look), vertexColors: true, side: THREE.DoubleSide, roughness: look.roughness,
    normalScale: new THREE.Vector2(look.relief, look.relief), specularIntensity: 0.7,
  });
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>
void RE_Direct_Leaf(const in IncidentLight l, const in vec3 p, const in vec3 n, const in vec3 v, const in vec3 cn, const in PhysicalMaterial mat, inout ReflectedLight r) {
  RE_Direct_Physical(l, p, n, v, cn, mat, r);
  r.directDiffuse += saturate(dot(-n, l.direction)) * l.color * BRDF_Lambert(mat.diffuseColor) * vec3(1.0, 1.15, 0.35) * 0.75;
}
#undef RE_Direct
#define RE_Direct RE_Direct_Leaf`);
  };
  m.userData.isLeaf = true;
  return m;
}

const materials = new Map<CropId, { leaf?: THREE.Material; stem?: THREE.Material; fruit?: THREE.Material }>();
function materialsFor(crop: CropId) {
  let found = materials.get(crop);
  if (!found) {
    const s = SPECIES[crop];
    found = {
      leaf: s.leaf && leafMaterial(s.leaf),
      stem: s.stem ? new THREE.MeshPhysicalMaterial({ color: s.stem, roughness: 0.55 }) : undefined,
      fruit: s.fruit && new THREE.MeshPhysicalMaterial({ vertexColors: true, ...s.fruit, clearcoatRoughness: 0.12, side: THREE.DoubleSide }),
    };
    materials.set(crop, found);
  }
  return found;
}

export const VARIANTS = 3;
const grown = new Map<string, PlantPart[]>();
/** The meshes of one plant. The same crop, variant and detail always return the same objects, so they can be instanced. */
export function growPlant(crop: CropId, variant: number, detail: number): PlantPart[] {
  const key = `${crop}/${variant}/${detail}`;
  let parts = grown.get(key);
  if (!parts) {
    const g = new Grower(41 + variant * 7 + crop.length * 100, detail), m = materialsFor(crop);
    SPECIES[crop].grow(g);
    const pairs: [THREE.BufferGeometry[], THREE.Material | undefined][] = [[g.leaves, m.leaf], [g.stems, m.stem], [g.fruit, m.fruit]];
    parts = pairs.flatMap(([list, material]) => (list.length && material ? [{ geometry: mergeGeometries(list), material }] : []));
    grown.set(key, parts);
  }
  return parts;
}
