'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import {
  OrbitControls,
  ContactShadows,
  RoundedBox,
  Environment,
  Line,
  Text,
  useGLTF,
} from '@react-three/drei';
import {
  EffectComposer,
  N8AO,
  Bloom,
  ToneMapping,
} from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type {
  BalconyProfile,
  CropSpec,
  FarmletPlan,
  HydroStructure3D,
  PlumbingLayout,
} from '@/types/contracts';
import type { CameraPreset, InspectedItem } from '@/store/useFarmletStore';
import { SculptedPlantMesh } from './SculptedMeshes';
import { GlbSlot, type ModelSlot } from './ModelLoader';
import { ViewErrorBoundary } from './ViewErrorBoundary';
import { describeStructure } from './inspect';
import { isTouch } from './real/device';
import { MODEL_URLS, unitParts, type Finish } from './real/equipment-parts';
import { FilmEffect } from './real/film';
import {
  cameraDistance,
  computeAssemblyBounds,
  frameBalcony,
  getSunPosition,
  insideView,
  type AssemblyBounds,
} from './real/framing';
import { rememberView } from './real/last-view';
import { RealFarm } from './real/RealFarm';

interface BalconySceneProps {
  balcony: BalconyProfile;
  plan: FarmletPlan;
  crops: Record<string, CropSpec>;
  xrayMode: boolean;
  showSunHeatmap: boolean;
  showHazardZones: boolean;
  sunHourOfDay: number;
  cameraPreset: CameraPreset;
  cameraRequestNonce: number;
  onInspect: (item: InspectedItem | null) => void;
}

const TUBE_COLORS: Record<'supply' | 'return' | 'air', string> = {
  supply: '#38bdf8',
  return: '#14b8a6',
  air: '#f59e0b',
};

function StudioCameraRig({
  bounds,
  balcony,
  cameraPreset,
  cameraRequestNonce,
  plan,
}: {
  bounds: AssemblyBounds;
  /** Absent in X-Ray, which has no balcony to stand on */
  balcony?: BalconyProfile;
  cameraPreset: CameraPreset;
  cameraRequestNonce: number;
  plan: FarmletPlan;
}) {
  const planId = plan.id;
  const { invalidate } = useThree();
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const aspect = useThree(({ size }) => size.width / size.height);
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const animatingRef = useRef(false);
  const lookY = bounds.height * 0.45;
  const dist = cameraDistance(bounds.radius, aspect);

  const targetPos = useRef(new THREE.Vector3(dist * 0.72, lookY + dist * 0.36, dist * 0.78));
  const targetLook = useRef(new THREE.Vector3(0, lookY, 0));
  const targetFov = useRef(32);

  useEffect(() => {
    targetFov.current = 32;
    if (cameraPreset === 'inside' && balcony) {
      const view = insideView(balcony, plan, aspect);
      const { centerX, centerZ } = bounds;
      targetPos.current.set(...view.position).sub(new THREE.Vector3(centerX, 0, centerZ));
      targetLook.current.set(...view.target).sub(new THREE.Vector3(centerX, 0, centerZ));
      targetFov.current = view.fov;
    } else if (cameraPreset === 'blueprint') {
      targetPos.current.set(0, Math.max(7.5, dist * 1.45), dist * 0.04);
      targetLook.current.set(0, 0.2, 0);
    } else if (cameraPreset === 'plumbing') {
      targetPos.current.set(dist * 0.48, bounds.height * 0.32, dist * 0.56);
      targetLook.current.set(0, bounds.height * 0.3, 0);
    } else if (cameraPreset === 'eye') {
      // Far enough back that a tall tower clears the buttons at the top and bottom
      targetPos.current.set(0, lookY + 0.15, dist * 1.2);
      targetLook.current.set(0, lookY, 0);
    } else {
      targetPos.current.set(dist * 0.72, lookY + dist * 0.36, dist * 0.78);
      targetLook.current.set(0, lookY, 0);
    }
    animatingRef.current = true;
    invalidate();
  }, [cameraPreset, cameraRequestNonce, plan, dist, lookY, bounds, balcony, aspect, invalidate]);

  useFrame((_, delta) => {
    if (!animatingRef.current || !controlsRef.current) return;
    // Frames are drawn on demand, so the first step can follow a long pause
    const step = Math.min(0.25, delta * 5.5);
    camera.position.lerp(targetPos.current, step);
    camera.fov += (targetFov.current - camera.fov) * step;
    controlsRef.current.target.lerp(targetLook.current, step);
    controlsRef.current.update();

    if (
      camera.position.distanceTo(targetPos.current) < 0.04 &&
      controlsRef.current.target.distanceTo(targetLook.current) < 0.04
    ) {
      camera.position.copy(targetPos.current);
      camera.fov = targetFov.current;
      controlsRef.current.target.copy(targetLook.current);
      controlsRef.current.update();
      animatingRef.current = false;
    }
    camera.updateProjectionMatrix();
    invalidate();
  });

  return (
    <OrbitControls
      ref={controlsRef}
      target={[0, lookY, 0]}
      minDistance={2.8}
      maxDistance={Math.max(18, dist * 1.6)}
      maxPolarAngle={Math.PI / 2 - 0.03}
      enableDamping
      dampingFactor={0.08}
      onStart={() => {
        animatingRef.current = false;
      }}
      onChange={() => {
        const target = controlsRef.current?.target;
        if (!target) return;
        const { centerX, centerZ } = bounds;
        rememberView({
          planId,
          position: [camera.position.x + centerX, camera.position.y, camera.position.z + centerZ],
          target: [target.x + centerX, target.y, target.z + centerZ],
          fov: camera.fov,
        });
      }}
    />
  );
}

/** Minimalist Product Studio Turntable Disc + Subtle Footprint Dimension Callouts */
function StudioPedestal({
  bounds,
  xrayMode,
}: {
  bounds: AssemblyBounds;
  xrayMode: boolean;
}) {
  const discRadius = Math.max(2.1, Math.hypot(bounds.width, bounds.depth) * 0.62);
  const lineColor = xrayMode ? '#10b981' : '#9c8a7a';
  const textColor = xrayMode ? '#34d399' : '#6b5b4e';
  const hw = bounds.width / 2;
  const hd = bounds.depth / 2;
  const offset = 0.42;

  return (
    <group>
      {/* Subtle Matte Studio Stage Disc */}
      <mesh position={[0, -0.045, 0]} receiveShadow>
        <cylinderGeometry args={[discRadius, discRadius + 0.08, 0.08, 64]} />
        <meshStandardMaterial
          color={xrayMode ? '#e0f2fe' : '#ffffff'}
          roughness={0.82}
          metalness={0.02}
        />
      </mesh>
      {/* Thin Studio Rim Accent */}
      <mesh position={[0, -0.002, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[discRadius - 0.025, discRadius, 64]} />
        <meshBasicMaterial
          color={xrayMode ? '#0284c7' : '#e5e7eb'}
          transparent
          opacity={xrayMode ? 0.4 : 0.9}
        />
      </mesh>

      {/* X-Ray Blueprint Grid (Light Architectural Blueprint!) */}
      {xrayMode && (
        <gridHelper
          args={[discRadius * 2.2, 16, '#0284c7', '#bae6fd']}
          position={[0, 0.004, 0]}
        />
      )}

      {/* Clean Footprint Dimension Callouts (Width x Depth) */}
      <Line
        points={[
          [-hw, 0.01, hd + offset],
          [hw, 0.01, hd + offset],
        ]}
        color={lineColor}
        lineWidth={1.1}
      />
      <Text
        position={[0, 0.02, hd + offset + 0.26]}
        rotation={[-Math.PI / 2, 0, 0]}
        fontSize={0.22}
        color={textColor}
        anchorX="center"
        anchorY="middle"
      >
        {`${bounds.width.toFixed(1)} ft`}
      </Text>

      <Line
        points={[
          [hw + offset, 0.01, -hd],
          [hw + offset, 0.01, hd],
        ]}
        color={lineColor}
        lineWidth={1.1}
      />
      <Text
        position={[hw + offset + 0.28, 0.02, 0]}
        rotation={[-Math.PI / 2, 0, Math.PI / 2]}
        fontSize={0.22}
        color={textColor}
        anchorX="center"
        anchorY="middle"
      >
        {`${bounds.depth.toFixed(1)} ft`}
      </Text>
    </group>
  );
}

/** Animated glowing water/air pulses gliding along a 3D pipe curve */
function PlumbingTubeMesh({
  tube,
}: {
  tube: PlumbingLayout['tubes'][number];
}) {
  const { curve, geometry } = useMemo(() => {
    if (tube.pathFt.length < 2) return { curve: null, geometry: null };
    const points = tube.pathFt.map((p) => new THREE.Vector3(p.x, p.y, p.z));
    const c = new THREE.CatmullRomCurve3(points);
    const radiusFt = Math.max(0.028, Math.min(0.08, (tube.diameterMm / 304.8) * 0.9));
    return {
      curve: c,
      geometry: new THREE.TubeGeometry(c, 32, radiusFt, 12, false),
    };
  }, [tube]);

  const pulseRefs = useRef<(THREE.Mesh | null)[]>([]);
  const pulseCount = 4;

  useFrame((state) => {
    if (!curve) return;
    const speed = tube.role === 'air' ? 0.55 : 0.35;
    const tBase = state.clock.getElapsedTime() * speed;
    for (let i = 0; i < pulseCount; i++) {
      const mesh = pulseRefs.current[i];
      if (!mesh) continue;
      const u = (tBase + i / pulseCount) % 1;
      const pos = curve.getPointAt(u);
      mesh.position.copy(pos);
    }
  });

  if (!geometry || !curve) return null;

  const color = TUBE_COLORS[tube.role];

  return (
    <group>
      <mesh geometry={geometry} castShadow>
        <meshPhysicalMaterial
          color={color}
          emissive={color}
          emissiveIntensity={0.85}
          roughness={0.22}
          clearcoat={0.7}
        />
      </mesh>
      {Array.from({ length: pulseCount }).map((_, idx) => (
        <mesh
          key={idx}
          ref={(el) => {
            pulseRefs.current[idx] = el;
          }}
        >
          <sphereGeometry args={[0.055, 8, 8]} />
          <meshBasicMaterial color="#ffffff" toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

function PlumbingXrayOverlay({ plumbing }: { plumbing: PlumbingLayout }) {
  return (
    <group>
      <mesh
        position={[
          plumbing.reservoir.positionFt.x,
          plumbing.reservoir.positionFt.y +
            plumbing.reservoir.sizeFt.height * 0.42,
          plumbing.reservoir.positionFt.z,
        ]}
      >
        <boxGeometry
          args={[
            plumbing.reservoir.sizeFt.width * 0.84,
            plumbing.reservoir.sizeFt.height * 0.68,
            plumbing.reservoir.sizeFt.depth * 0.84,
          ]}
        />
        <meshStandardMaterial color="#0ea5e9" transparent opacity={0.45} />
      </mesh>

      {plumbing.waterPump && (
        <RoundedBox
          args={[0.34, 0.24, 0.28]}
          radius={0.05}
          position={[
            plumbing.waterPump.positionFt.x,
            plumbing.waterPump.positionFt.y + 0.16,
            plumbing.waterPump.positionFt.z,
          ]}
        >
          <meshStandardMaterial
            color="#f97316"
            emissive="#ea580c"
            emissiveIntensity={0.85}
          />
        </RoundedBox>
      )}

      {plumbing.airPump && (
        <RoundedBox
          args={[0.32, 0.22, 0.24]}
          radius={0.05}
          position={[
            plumbing.reservoir.positionFt.x - 0.52,
            plumbing.reservoir.positionFt.y + 0.14,
            plumbing.reservoir.positionFt.z,
          ]}
        >
          <meshStandardMaterial
            color="#fbbf24"
            emissive="#d97706"
            emissiveIntensity={0.75}
          />
        </RoundedBox>
      )}

      {plumbing.tubes.map((tube) => (
        <PlumbingTubeMesh key={tube.id} tube={tube} />
      ))}
    </group>
  );
}

/** Made-to-measure units have no model of their own shape, so the X-ray draws the same parts as the real view */
const XRAY_COLOURS: Record<Finish, string> = {
  white: '#f1efe7', teal: '#7fa897', lid: '#dedbd0', charcoal: '#55595b', brass: '#d2b074', steel: '#8d9496', rubber: '#3b4043',
};
function CustomUnitXray({ structure }: { structure: HydroStructure3D }) {
  const { scene } = useGLTF(MODEL_URLS.tower);
  const parts = useMemo(() => unitParts(structure, { tower: scene }), [structure, scene]);
  return parts.map(({ geometry, finish }, i) => (
    <mesh key={i} geometry={geometry} dispose={null}>
      <meshStandardMaterial color={XRAY_COLOURS[finish]} transparent opacity={0.24} depthWrite={false} />
    </mesh>
  ));
}

function HydroStructureMesh({
  structure,
  xrayMode,
  onInspect,
}: {
  structure: HydroStructure3D & { rotationYDeg?: 0 | 90 };
  xrayMode: boolean;
  onInspect: (item: InspectedItem) => void;
}) {
  const {
    positionFt,
    sizeFt,
    systemType,
    rotationYDeg = 0,
  } = structure;

  // sizeFt is the footprint as it stands on the floor. The models are built
  // facing the railing, so a turned unit is sized unturned and then rotated.
  const turned = rotationYDeg === 90;
  const targetSize = useMemo<[number, number, number]>(
    () =>
      turned
        ? [sizeFt.depth, sizeFt.height, sizeFt.width]
        : [sizeFt.width, sizeFt.height, sizeFt.depth],
    [turned, sizeFt.width, sizeFt.height, sizeFt.depth]
  );

  const handleSelect = (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    onInspect(describeStructure(structure));
  };

  const structureSlot: ModelSlot =
    systemType === 'vertical_tower'
      ? 'tower'
      : systemType === 'nft'
        ? 'nft_rack'
        : systemType === 'dutch_bucket'
          ? 'dutch_bucket'
          : 'crate';

  return (
    <group
      position={[positionFt.x, positionFt.y, positionFt.z]}
      rotation={[0, turned ? Math.PI / 2 : 0, 0]}
      onClick={handleSelect}
    >
      {structure.customSpec ? (
        <Suspense fallback={null}><CustomUnitXray structure={structure} /></Suspense>
      ) : (
        <GlbSlot
          slot={structureSlot}
          targetSize={targetSize}
          xrayMode={xrayMode}
          fallback={null}
        />
      )}
    </group>
  );
}

function PlanTransitionGroup({
  planId,
  offsetX,
  offsetZ,
  children,
}: {
  planId: string;
  offsetX: number;
  offsetZ: number;
  children: React.ReactNode;
}) {
  const groupRef = useRef<THREE.Group | null>(null);
  const progressRef = useRef(1);

  useEffect(() => {
    progressRef.current = 0;
  }, [planId]);

  useFrame((_, delta) => {
    if (!groupRef.current || progressRef.current >= 1) return;
    progressRef.current = Math.min(1, progressRef.current + delta * 5.0);
    const ease = 1 - Math.pow(1 - progressRef.current, 3);
    const scaleY = 0.88 + 0.12 * ease;
    groupRef.current.scale.set(1, scaleY, 1);
  });

  return (
    <group ref={groupRef} position={[-offsetX, 0, -offsetZ]}>
      {children}
    </group>
  );
}

export function BalconyScene(props: BalconySceneProps) {
  return (
    <ViewErrorBoundary>
      <BalconyCanvas {...props} />
    </ViewErrorBoundary>
  );
}

function BalconyCanvas({
  balcony,
  plan,
  crops,
  xrayMode,
  sunHourOfDay,
  cameraPreset,
  cameraRequestNonce,
  onInspect,
}: BalconySceneProps) {
  const sunPosition = useMemo(() => getSunPosition(sunHourOfDay), [sunHourOfDay]);
  const bounds = useMemo(() => computeAssemblyBounds(plan), [plan]);

  const frame = useMemo(
    () => (xrayMode ? bounds : frameBalcony(bounds, balcony, plan, crops)),
    [xrayMode, bounds, balcony, plan, crops]
  );
  const centre = useMemo(() => ({ x: bounds.centerX, z: bounds.centerZ }), [bounds]);
  const touch = useMemo(isTouch, []);
  const film = useMemo(() => new FilmEffect(), []);
  const [ready, setReady] = useState(false);
  const markReady = useCallback(() => setReady(true), []);

  const bgClass = xrayMode
    ? 'bg-gradient-to-b from-[#f0f9ff] via-[#e8f4fc] to-[#e0f2fe]'
    : 'bg-gradient-to-b from-[#ffffff] via-[#f8f9fb] to-[#f2f4f7]';

  return (
    <div className={`relative h-full w-full transition-colors duration-500 ${bgClass}`}>
      <Canvas
        shadows
        dpr={touch ? [1, 1.5] : [1, 2]}
        // X-Ray has moving water; the real view only redraws when it changes
        frameloop={xrayMode ? 'always' : 'demand'}
        gl={{ antialias: true }}
        camera={{ position: [5.5, 4.2, 6.2], fov: 32 }}
        onPointerMissed={() => onInspect(null)}
      >
        {xrayMode ? (
          <>
            <color attach="background" args={['#eef7fe']} />

            {/* Clean Bright Studio Softbox Environment Lighting */}
            <Environment preset="studio" environmentIntensity={0.5} />

            <hemisphereLight
              args={['#e0f2fe', '#cbd5e1', 0.85]}
            />
            <directionalLight
              position={sunPosition}
              intensity={0.9}
              color="#e0f2fe"
              castShadow
              shadow-mapSize-width={1024}
              shadow-mapSize-height={1024}
              shadow-bias={-0.0004}
            />
            {/* Subtle Rim Light to Pop the Hydroponic Silhouette */}
            <directionalLight
              position={[-6, 4, -5]}
              intensity={0.4}
              color="#38bdf8"
            />

            <StudioPedestal bounds={bounds} xrayMode />

            {/* Centered Hydroponic Assembly */}
            <PlanTransitionGroup
              planId={plan.id}
              offsetX={bounds.centerX}
              offsetZ={bounds.centerZ}
            >
              {plan.structures.map((structure) => (
                <HydroStructureMesh
                  key={structure.id}
                  structure={structure}
                  xrayMode
                  onInspect={onInspect}
                />
              ))}

              {plan.plumbing && (
                <PlumbingXrayOverlay plumbing={plan.plumbing} />
              )}

              {plan.placements.map((placement) => (
                <SculptedPlantMesh
                  key={placement.podId}
                  placement={placement}
                  crop={crops[placement.cropId]}
                  xrayMode
                  onInspect={onInspect}
                />
              ))}
            </PlanTransitionGroup>

            <ContactShadows
              position={[0, 0.002, 0]}
              opacity={0.35}
              scale={14}
              blur={2.4}
              far={8}
            />
          </>
        ) : (
          <Suspense fallback={null}>
            <RealFarm
              balcony={balcony}
              plan={plan}
              crops={crops}
              sunHourOfDay={sunHourOfDay}
              sunPosition={sunPosition}
              centre={centre}
              onInspect={onInspect}
              onReady={markReady}
            />
          </Suspense>
        )}

        <StudioCameraRig
          bounds={frame}
          balcony={xrayMode ? undefined : balcony}
          cameraPreset={cameraPreset}
          cameraRequestNonce={cameraRequestNonce}
          plan={plan}
        />

        <EffectComposer multisampling={4}>
          <N8AO
            aoRadius={xrayMode ? 0.55 : 1.3}
            intensity={xrayMode ? 1.2 : 2.2}
            distanceFalloff={xrayMode ? 0.85 : 0.6}
            aoSamples={touch ? 8 : 16}
          />
          <Bloom
            luminanceThreshold={1.05}
            mipmapBlur
            intensity={xrayMode ? 0.65 : 0.1}
          />
          {xrayMode ? <ToneMapping mode={ToneMappingMode.ACES_FILMIC} /> : <primitive object={film} />}
        </EffectComposer>
      </Canvas>
      {!ready && !xrayMode && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#f5f6f8] text-xs text-gray-600" role="status">
          Setting up your balcony...
        </div>
      )}
    </div>
  );
}
