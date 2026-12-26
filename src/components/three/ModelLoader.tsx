'use client';

import React, { Suspense, useMemo } from 'react';
import * as THREE from 'three';
import { useGLTF } from '@react-three/drei';

export type ModelSlot =
  | 'tower'
  | 'nft_rack'
  | 'crate'
  | 'dutch_bucket'
  | 'ac_unit'
  | 'plant_leafy'
  | 'plant_herb'
  | 'plant_tomato'
  | 'plant_stalk';

const MODEL_PATHS: Record<ModelSlot, string> = {
  tower: '/models/tower.glb?v=3',
  nft_rack: '/models/nft_rack.glb?v=3',
  crate: '/models/crate.glb?v=3',
  dutch_bucket: '/models/dutch_bucket.glb?v=3',
  ac_unit: '/models/ac_unit.glb?v=3',
  plant_leafy: '/models/plant_leafy.glb?v=3',
  plant_herb: '/models/plant_herb.glb?v=3',
  plant_tomato: '/models/plant_tomato.glb?v=3',
  plant_stalk: '/models/plant_stalk.glb?v=3',
};

/**
 * Explicit manifest of .glb files present in public/models/.
 * Avoids 404 HEAD probe noise in the browser network/console log.
 * Add a slot here whenever you drop a new .glb into public/models/.
 */
const AVAILABLE_GLBS = new Set<ModelSlot>([
  'tower',
  'nft_rack',
  'crate',
  'dutch_bucket',
  'ac_unit',
]);

export function useModelAvailable(slot: ModelSlot): boolean {
  return AVAILABLE_GLBS.has(slot);
}

function LoadedGlb({
  slot,
  url,
  targetSize,
  xrayMode,
}: {
  slot: ModelSlot;
  url: string;
  targetSize: [number, number, number];
  xrayMode: boolean;
}) {
  const { scene } = useGLTF(url);

  const normalized = useMemo(() => {
    const clone = scene.clone(true);
    const box = new THREE.Box3().setFromObject(clone);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const sx = size.x > 0 ? targetSize[0] / size.x : 1;
    const sy = size.y > 0 ? targetSize[1] / size.y : 1;
    const sz = size.z > 0 ? targetSize[2] / size.z : 1;

    // All 4 Build123d CAD models are built in exact meters (1 ft = 0.3048 m)
    // matching src/planner/plans.ts coordinates; use exact scale for millimeter alignment.
    if (
      slot === 'nft_rack' ||
      slot === 'crate' ||
      slot === 'dutch_bucket'
    ) {
      clone.scale.set(sx, sy, sz);
      clone.position.set(
        -center.x * sx,
        -box.min.y * sy,
        -center.z * sz
      );
    } else if (slot === 'tower') {
      const horiz = Math.min(sx, sz);
      clone.scale.set(horiz, sy, horiz);
      clone.position.set(
        -center.x * horiz,
        -box.min.y * sy,
        -center.z * horiz
      );
    } else {
      const uniform = Math.min(sx, sy, sz);
      clone.scale.setScalar(uniform);
      clone.position.set(
        -center.x * uniform,
        -box.min.y * uniform,
        -center.z * uniform
      );
    }

    clone.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        if (xrayMode && mesh.material) {
          const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
          mat.transparent = true;
          mat.opacity = 0.22;
          mesh.material = mat;
        }
      }
    });

    return clone;
  }, [scene, targetSize, xrayMode]);

  return <primitive object={normalized} />;
}

/**
 * Drop-in GLB model slot: renders a sculpted .glb from public/models/<slot>.glb
 * with automatic bounding-box scaling, shadows, and X-Ray translucency,
 * or seamlessly falls back to the procedural mesh when no .glb is present.
 */
export function GlbSlot({
  slot,
  targetSize,
  xrayMode,
  fallback,
}: {
  slot: ModelSlot;
  targetSize: [number, number, number];
  xrayMode: boolean;
  fallback: React.ReactNode;
}) {
  const available = useModelAvailable(slot);
  if (!available) return <>{fallback}</>;

  return (
    <Suspense fallback={fallback}>
      <LoadedGlb
        slot={slot}
        url={MODEL_PATHS[slot]}
        targetSize={targetSize}
        xrayMode={xrayMode}
      />
    </Suspense>
  );
}
