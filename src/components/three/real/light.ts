import * as THREE from 'three';

/** Poly Haven "Zawiszy Czarnego", CC0: a leafy street, as light and as the picture seen past the railing */
export const OUTDOORS_HDR = '/env/street.hdr';
export const OUTDOORS_VIEW = '/env/street.webp';

/** Shared by the live view and the photo so both come out alike */
export const LIGHTING = { exposure: 1.12, sky: 1.05, view: 2 };

/** Low sun is warmer and weaker */
export function sunlight(hour: number): { colour: THREE.Color; strength: number } {
  const high = Math.sin(THREE.MathUtils.clamp((hour - 6) / 13, 0.05, 0.95) * Math.PI);
  return { colour: new THREE.Color('#ffd09c').lerp(new THREE.Color('#ffeccd'), high), strength: THREE.MathUtils.lerp(4.2, 5.4, high) };
}
