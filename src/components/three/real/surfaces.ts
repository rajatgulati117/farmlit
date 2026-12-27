/**
 * Floor tiles, plaster, worn plastic and a coir mat. Drawn with the same kind of code as the
 * leaves (see `textures.ts` in commit eefee68), but saved in public/textures
 * because drawing them took seconds.
 */
import * as THREE from 'three';

const NAMES = ['tiles-colour', 'tiles-normal', 'tiles-roughness', 'plaster-colour', 'plaster-normal', 'wear-colour', 'wear-normal', 'wear-roughness', 'coir-colour', 'coir-normal'] as const;
type SurfaceName = (typeof NAMES)[number];

const loaded = new Map<SurfaceName, THREE.Texture>();
let loading: Promise<void> | null = null;

/** Must finish before anything uses `surface` */
export function loadSurfaces(): Promise<void> {
  loading ??= Promise.all(NAMES.map(async (name) => {
    const t = await new THREE.TextureLoader().loadAsync(`/textures/${name}.webp`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    if (name.endsWith('colour')) t.colorSpace = THREE.SRGBColorSpace;
    loaded.set(name, t);
  })).then(() => undefined, (error) => {
    loading = null; // so that opening the view again can retry
    throw error;
  });
  return loading;
}

export function surface(name: SurfaceName): THREE.Texture {
  const texture = loaded.get(name);
  if (!texture) throw new Error(`Texture ${name} is not loaded yet`);
  return texture;
}
