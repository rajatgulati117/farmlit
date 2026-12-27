/** A split AC's outdoor unit, drawn in code because the CAD one is too plain close up. Fan side faces +z. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { PlantPart } from './plants';

export const AC_FT = { width: 2.6, height: 1.85, depth: 0.95 };

const joined = (list: THREE.BufferGeometry[]) => mergeGeometries(list.map((g) => (g.index ? g.toNonIndexed() : g)));

let parts: PlantPart[] | undefined;
export function acParts(): PlantPart[] {
  if (parts) return parts;
  const { width: W, height: H, depth: D } = AC_FT, front = D / 2, y0 = 0.1, middle = y0 + H / 2;
  const fan = new THREE.Vector3(-0.38, middle, front), R = 0.76;
  const block = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const pipe = (points: [number, number, number][], r: number) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), 24, r, 10);

  const casing = joined([
    new RoundedBoxGeometry(W, H, D, 3, 0.05).translate(0, middle, 0),
    new RoundedBoxGeometry(W + 0.03, 0.07, D + 0.03, 2, 0.03).translate(0, y0 + H - 0.02, 0),
    new THREE.TorusGeometry(R + 0.03, 0.035, 8, 56).translate(fan.x, fan.y, front),
    // Service cover over the valves
    new RoundedBoxGeometry(0.14, 0.62, 0.5, 2, 0.04).translate(W / 2 + 0.05, y0 + 0.5, 0.1),
  ]);
  const rings = Array.from({ length: 11 }, (_, i) => new THREE.TorusGeometry(0.14 + (i / 10) * (R - 0.14), 0.0085, 5, 48).translate(fan.x, fan.y, front + 0.045));
  const spokes = Array.from({ length: 12 }, (_, i) => new THREE.CylinderGeometry(0.008, 0.008, R - 0.1, 5).translate(0, (R + 0.1) / 2, 0).rotateZ((i / 12) * Math.PI * 2).translate(fan.x, fan.y, front + 0.036));
  const guard = joined([...rings, ...spokes, new THREE.CylinderGeometry(0.14, 0.14, 0.02, 28).rotateX(Math.PI / 2).translate(fan.x, fan.y, front + 0.045)]);
  const dark = joined([
    new THREE.CircleGeometry(R, 48).translate(fan.x, fan.y, front + 0.002),
    // The coil shows on the open end; seams between the panels
    block(0.012, H - 0.3, D - 0.25, -W / 2 - 0.001, middle, 0),
    block(0.008, H - 0.12, 0.006, 0.58, middle, front),
    ...[-0.95, 0.95].flatMap((x) => [-0.3, 0.3].map((z) => block(0.2, 0.1, 0.12, x, 0.05, z))),
  ]);
  const blades = joined([0, 1, 2].map((i) => {
    const g = new THREE.CircleGeometry(0.62, 14, -0.45, 1.15);
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) p.setZ(k, Math.atan2(p.getY(k), p.getX(k)) * 0.018);
    g.computeVertexNormals();
    return g.rotateZ((i / 3) * Math.PI * 2).translate(fan.x, fan.y, front + 0.018);
  }));
  const fins = joined(Array.from({ length: 26 }, (_, i) => block(0.02, 0.014, D - 0.27, -W / 2 - 0.008, y0 + 0.2 + i * ((H - 0.4) / 25), 0)));
  const label = joined([block(0.34, 0.2, 0.004, 0.95, y0 + H - 0.35, front + 0.002), ...[0, 1, 2].map((i) => block(0.24, 0.012, 0.006, 0.95, y0 + H - 0.3 - i * 0.045, front + 0.003))]);
  const hoses = joined([
    pipe([[W / 2 + 0.08, y0 + 0.35, 0], [W / 2 + 0.28, y0 + 0.3, -0.05], [W / 2 + 0.3, y0 + 0.55, -0.3], [W / 2 + 0.22, y0 + 0.9, -D / 2 - 0.1]], 0.045),
    pipe([[W / 2 + 0.08, y0 + 0.55, 0.05], [W / 2 + 0.36, y0 + 0.5, 0], [W / 2 + 0.4, y0 + 0.75, -0.3], [W / 2 + 0.3, y0 + 1, -D / 2 - 0.1]], 0.032),
  ]);
  const paint = (color: string, roughness: number, metalness = 0) => new THREE.MeshPhysicalMaterial({ color, roughness, metalness });
  parts = [
    { geometry: casing, material: paint('#e9e6dc', 0.42) },
    { geometry: guard, material: paint('#d9d6cc', 0.45) },
    { geometry: dark, material: Object.assign(paint('#1d1f20', 0.7), { side: THREE.DoubleSide }) },
    { geometry: blades, material: Object.assign(paint('#4a4d4e', 0.5), { side: THREE.DoubleSide }) },
    { geometry: fins, material: paint('#a9adae', 0.4, 0.6) },
    { geometry: label, material: paint('#c9c7be', 0.6) },
    { geometry: hoses, material: paint('#e4e0d4', 0.75) },
  ];
  return parts;
}
