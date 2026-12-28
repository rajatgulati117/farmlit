/**
 * A made-to-measure NFT wall, drawn from its spec: every tier, every staggered
 * channel, the stand, the tank and the pipes. Pods sit on y = channel top, the
 * same heights the planner gives the plants. Centred, y = 0 is the floor.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CustomStructureSpec } from '@/types/contracts';
import { channelsOf } from '@/planner/custom';
import type { Finish } from './equipment-parts';

const CHANNEL = { width: 0.32, height: 0.2 };
const POST = 0.1, PIPE = 0.035;

const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
/** A round pipe between two points */
function pipe(from: [number, number, number], to: [number, number, number], radius: number) {
  const a = new THREE.Vector3(...from), along = new THREE.Vector3(...to).sub(a);
  return new THREE.CylinderGeometry(radius, radius, along.length(), 10)
    .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.clone().normalize()))
    .translate(a.x + along.x / 2, a.y + along.y / 2, a.z + along.z / 2);
}
/** A channel with rounded lower corners */
function channel(length: number) {
  const w = CHANNEL.width / 2, h = CHANNEL.height, r = 0.06;
  const outline = new THREE.Shape().moveTo(-w, 0).lineTo(w, 0).lineTo(w, r - h).quadraticCurveTo(w, -h, w - r, -h).lineTo(r - w, -h).quadraticCurveTo(-w, -h, -w, r - h).closePath();
  return new THREE.ExtrudeGeometry(outline, { depth: length, bevelEnabled: false, curveSegments: 4 }).translate(0, 0, -length / 2).rotateY(Math.PI / 2);
}

export function wallShapes(spec: CustomStructureSpec & { podSpacingFt?: number }, length: number, depth: number, litres: number): { finish: Finish; geometry: THREE.BufferGeometry }[] {
  const channels = channelsOf(spec);
  const run = length - 0.16, end = length / 2 - 0.05, top = channels[channels.length - 1].y, back = depth / 2 - POST / 2;
  const tiers = [...new Set(channels.map(({ y }) => y))];
  const posts = [-1, 1].flatMap((side) => {
    const x = side * (length / 2 - 0.3);
    return [
      ...[-1, 1].map((z) => box(POST, top, POST, x, top / 2, z * back)),
      // A bar under each tier, and a foot
      ...[0.05, ...tiers.map((y) => y - CHANNEL.height - 0.03)].map((y) => box(POST * 0.8, 0.06, depth, x, y, 0)),
    ];
  });
  const brace = (up: 1 | -1) => pipe([-up * (length / 2 - 0.3), 1.2, -back], [up * (length / 2 - 0.3), top, -back], 0.02);

  // The tank fills the space under the lowest tier, as long as its litres need
  const tankDepth = Math.max(0.6, depth - 0.24), tankHeight = 0.95;
  const tankLength = Math.min(length - 0.8, litres / 28.3 / tankDepth / tankHeight + 0.1);
  return [
    { finish: 'white', geometry: mergeGeometries(channels.map(({ y, dz }) => channel(run).translate(0, y, dz)).map((g) => g.toNonIndexed())) },
    { finish: 'charcoal', geometry: mergeGeometries(channels.flatMap(({ y, dz }) => [-1, 1].map((side) => box(0.05, CHANNEL.height + 0.03, CHANNEL.width + 0.03, side * (run / 2 + 0.02), y - CHANNEL.height / 2, dz)))) },
    { finish: 'steel', geometry: mergeGeometries([...posts, brace(1), brace(-1)]) },
    { finish: 'teal', geometry: box(tankLength, tankHeight, tankDepth, 0, 0.05 + tankHeight / 2, 0) },
    { finish: 'lid', geometry: box(tankLength + 0.06, 0.07, tankDepth + 0.06, 0, 0.05 + tankHeight, 0) },
    // Feed goes up one end, and each channel drains down the other
    { finish: 'brass', geometry: mergeGeometries([
      pipe([-end, 0.9, 0], [-end, top + 0.1, 0], PIPE), pipe([-end, 0.9, 0], [-tankLength / 2, 0.9, 0], PIPE),
      ...tiers.filter(() => spec.channelsPerTier > 1).map((y) => pipe([-end, y - 0.06, channels[0].dz], [-end, y - 0.06, channels[spec.channelsPerTier - 1].dz], PIPE * 0.7)),
    ]) },
    { finish: 'rubber', geometry: mergeGeometries([
      pipe([end, 0.8, 0], [end, top - 0.1, 0], PIPE * 1.3), pipe([end, 0.8, 0], [tankLength / 2, 0.8, 0], PIPE * 1.3),
      ...tiers.filter(() => spec.channelsPerTier > 1).map((y) => pipe([end, y - 0.16, channels[0].dz], [end, y - 0.16, channels[spec.channelsPerTier - 1].dz], PIPE)),
    ]) },
  ];
}
