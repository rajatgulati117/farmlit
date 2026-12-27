/** Small everyday things that make the balcony look lived in. They are not part of the plan. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PlantPart } from './plants';

const tube = (points: [number, number, number][], r: number, segments = 28) =>
  new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), segments, r, 10);
const lathe = (outline: [number, number][]) => new THREE.LatheGeometry(outline.map(([x, y]) => new THREE.Vector2(x, y)), 40);

let can: PlantPart[] | undefined;
/** A brass watering can, about 25 cm across with its spout. Stands on y = 0. */
export function wateringCan(): PlantPart[] {
  can ??= [{
    geometry: mergeGeometries([
      lathe([[0, 0.004], [0.2, 0], [0.21, 0.02], [0.215, 0.2], [0.2, 0.36], [0.17, 0.41], [0.175, 0.425], [0.15, 0.425], [0.15, 0.38], [0, 0.375]]),
      tube([[0.19, 0.08, 0], [0.32, 0.17, 0], [0.42, 0.36, 0], [0.5, 0.46, 0]], 0.026),
      new THREE.CylinderGeometry(0.06, 0.03, 0.07, 20).rotateZ(-0.85).translate(0.53, 0.485, 0),
      tube([[0.12, 0.4, 0], [0.06, 0.58, 0], [-0.1, 0.62, 0], [-0.26, 0.48, 0], [-0.29, 0.28, 0], [-0.2, 0.12, 0]], 0.014),
    ]),
    material: new THREE.MeshPhysicalMaterial({ color: '#b98d45', metalness: 0.95, roughness: 0.32, side: THREE.DoubleSide }),
  }];
  return can;
}

/** A coir doormat lying along x, `width` feet wide */
export function doormat(width: number, depth: number, texture: { map: THREE.Texture; normalMap: THREE.Texture }): PlantPart[] {
  const g = new THREE.BoxGeometry(width, 0.045, depth).translate(0, 0.0225, 0), uv = g.attributes.uv, p = g.attributes.position;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) * 2.2, (p.getZ(i) + p.getY(i)) * 2.2);
  return [{ geometry: g, material: new THREE.MeshPhysicalMaterial({ ...texture, roughness: 1, normalScale: new THREE.Vector2(1.4, 1.4) }) }];
}
