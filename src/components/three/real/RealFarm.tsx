'use client';

import React, { use, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { Environment, useEnvironment, useGLTF, useTexture } from '@react-three/drei';
import type { InspectedItem } from '@/store/useFarmletStore';
import type { BalconyProfile, CropSpec, FarmletPlan } from '@/types/contracts';
import { isTouch } from './device';
import { MODEL_URLS, type ModelName, type Models } from './equipment-parts';
import { LIGHTING, OUTDOORS_HDR, OUTDOORS_VIEW, sunlight } from './light';
import { loadSurfaces } from './surfaces';
import { buildFarm, type PlannedUnit } from './farm';
import { describeCrop, describeObstruction, describeStructure } from '../inspect';


// Everything is fetched at once, as soon as this file loads
if (typeof window !== 'undefined') {
  loadSurfaces().catch(() => {});
  useGLTF.preload(Object.values(MODEL_URLS));
  useEnvironment.preload({ files: OUTDOORS_HDR });
  useTexture.preload(OUTDOORS_VIEW);
}

const NAMES = Object.keys(MODEL_URLS) as ModelName[];
export function useModels(): Models {
  const files = useGLTF(Object.values(MODEL_URLS));
  return useMemo(() => Object.fromEntries(NAMES.map((name, i) => [name, files[i].scene])) as unknown as Models, [files]);
}

/** Invisible, but it still catches taps. A drag that turns the view is not a tap. */
function TapBox({ at, size, onTap }: { at: [number, number, number]; size: [number, number, number]; onTap: () => void }) {
  return (
    <mesh visible={false} position={at} onClick={(e) => { e.stopPropagation(); if (e.delta < 6) onTap(); }}>
      <boxGeometry args={size} />
    </mesh>
  );
}

/** The family's plan on their own balcony. Drawn only when something changes. */
export function RealFarm({ balcony, plan, crops, sunHourOfDay, sunPosition, centre, onInspect, onReady }: {
  balcony: BalconyProfile;
  plan: FarmletPlan;
  crops: Record<string, CropSpec>;
  sunHourOfDay: number;
  sunPosition: [number, number, number];
  centre: { x: number; z: number };
  onInspect: (item: InspectedItem) => void;
  onReady: () => void;
}) {
  use(loadSurfaces());
  const models = useModels();
  const { gl, invalidate } = useThree();
  const view = useTexture(OUTDOORS_VIEW);
  useEffect(() => {
    view.mapping = THREE.EquirectangularReflectionMapping;
    view.colorSpace = THREE.SRGBColorSpace;
    view.needsUpdate = true;
  }, [view]);
  const touch = useMemo(isTouch, []);
  const farm = useMemo(() => buildFarm(balcony, plan, models, touch ? 350_000 : 900_000), [balcony, plan, models, touch]);
  useEffect(() => () => farm.dispose(), [farm]);
  useEffect(onReady, [onReady]);

  const sun = useRef<THREE.DirectionalLight>(null);
  const { length, width } = balcony.dimensionsFt;
  const reach = Math.hypot(length, width, 7) / 2 + 0.5;
  const { colour, strength } = sunlight(sunHourOfDay);
  const middle = useMemo(() => new THREE.Vector3(length / 2 - centre.x, 2.5, width / 2 - centre.z), [length, width, centre.x, centre.z]);

  // Nothing moves by itself, so shadows are only redrawn after a change
  useEffect(() => {
    const { shadowMap, toneMappingExposure } = gl;
    shadowMap.autoUpdate = false;
    gl.toneMappingExposure = LIGHTING.exposure;
    return () => { shadowMap.autoUpdate = true; gl.toneMappingExposure = toneMappingExposure; };
  }, [gl]);
  useEffect(() => {
    const light = sun.current;
    if (!light) return;
    light.position.set(...sunPosition).normalize().multiplyScalar(30).add(middle);
    light.target.position.copy(middle);
    light.target.updateMatrixWorld();
    Object.assign(light.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 30 - reach * 1.5, far: 30 + reach * 1.5 });
    light.shadow.camera.updateProjectionMatrix();
    gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [farm, sunPosition, middle, reach, gl, invalidate]);

  const eye = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera }) => {
    // What is hidden must not leave its shadow behind
    if (farm.cutAway(eye.set(camera.position.x + centre.x, camera.position.y, camera.position.z + centre.z))) gl.shadowMap.needsUpdate = true;
  }, -1);

  return (
    <>
      <primitive attach="background" object={view} />
      <Environment files={OUTDOORS_HDR} environmentIntensity={LIGHTING.sky} backgroundIntensity={LIGHTING.view} />
      <directionalLight
        ref={sun}
        color={colour}
        intensity={strength}
        castShadow
        shadow-mapSize={touch ? [2048, 2048] : [4096, 4096]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.012}
        shadow-radius={2.2}
      />
      <group position={[-centre.x, 0, -centre.z]}>
        <primitive object={farm.group} />
        {/* Simple unseen shapes to tap, instead of testing every leaf */}
        {(plan.structures as PlannedUnit[]).map((unit) => (
          <TapBox
            key={unit.id}
            at={[unit.positionFt.x, unit.positionFt.y + unit.sizeFt.height / 2, unit.positionFt.z]}
            size={unit.systemType === 'vertical_tower' ? [0.9, unit.sizeFt.height, 0.9] : [unit.sizeFt.width, unit.sizeFt.height, unit.sizeFt.depth]}
            onTap={() => onInspect(describeStructure(unit))}
          />
        ))}
        {plan.placements.map(({ podId, cropId, positionFt: p }) => {
          const crop = crops[cropId];
          if (!crop) return null;
          const tall = Math.min(crop.visual.canopyHeightCm / 30.48, 3.5);
          return <TapBox key={podId} at={[p.x, p.y + tall / 2, p.z]} size={[0.45, tall, 0.45]} onTap={() => onInspect(describeCrop(crop))} />;
        })}
        {farm.areas.map(({ item, box }, i) => (
          <TapBox
            key={i}
            at={box.getCenter(new THREE.Vector3()).toArray()}
            size={box.getSize(new THREE.Vector3()).toArray()}
            onTap={() => onInspect(describeObstruction(item, length, width))}
          />
        ))}
      </group>
    </>
  );
}
