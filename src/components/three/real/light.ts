import * as THREE from 'three';

/** Poly Haven "Forest Slope", CC0 */
export const OUTDOORS_HDR = '/env/outdoors.hdr';

/** Low sun is warmer and weaker */
export function sunlight(hour: number): { colour: THREE.Color; strength: number } {
  const high = Math.sin(THREE.MathUtils.clamp((hour - 6) / 13, 0.05, 0.95) * Math.PI);
  return { colour: new THREE.Color('#ffc58a').lerp(new THREE.Color('#ffeccd'), high), strength: THREE.MathUtils.lerp(2.6, 5.4, high) };
}
