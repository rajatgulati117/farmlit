'use client';

import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import {
  OrbitControls,
  ContactShadows,
  RoundedBox,
  Environment,
  Line,
  Text,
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

function getSunPosition(hour: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, (hour - 7) / 11));
  const angle = t * Math.PI;
  const x = Math.cos(angle) * 8;
  const y = 5 + Math.sin(angle) * 6;
  const z = 6 + Math.sin(angle) * 2;
  return [x, y, z];
}

/** Computes the exact bounding center & size of the active hydroponic assembly so it always sits dead-center on the studio stage */
function computeAssemblyBounds(plan: FarmletPlan) {
  if (plan.structures.length === 0) {
    return {
      centerX: 0,
      centerZ: 0,
      width: 2,
      depth: 2,
      height: 3,
      radius: 2,
    };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let maxY = 1.5;

  for (const s of plan.structures) {
    minX = Math.min(minX, s.positionFt.x - s.sizeFt.width / 2);
    maxX = Math.max(maxX, s.positionFt.x + s.sizeFt.width / 2);
    minZ = Math.min(minZ, s.positionFt.z - s.sizeFt.depth / 2);
    maxZ = Math.max(maxZ, s.positionFt.z + s.sizeFt.depth / 2);
    maxY = Math.max(maxY, s.positionFt.y + s.sizeFt.height);
  }

  const width = Math.max(1.2, maxX - minX);
  const depth = Math.max(1.2, maxZ - minZ);
  const height = Math.max(1.4, maxY);
  const radius = Math.max(width, depth, height) * 0.65;

  return {
    centerX: (minX + maxX) / 2,
    centerZ: (minZ + maxZ) / 2,
    width,
    depth,
    height,
    radius,
  };
}

function StudioCameraRig({
  bounds,
  cameraPreset,
  cameraRequestNonce,
  planId,
}: {
  bounds: ReturnType<typeof computeAssemblyBounds>;
  cameraPreset: CameraPreset;
  cameraRequestNonce: number;
  planId: string;
}) {
  const { camera } = useThree();
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const animatingRef = useRef(false);
  const lookY = bounds.height * 0.45;
  const dist = Math.max(5.2, bounds.radius * 3.1);

  const targetPos = useRef(new THREE.Vector3(dist * 0.72, lookY + dist * 0.36, dist * 0.78));
  const targetLook = useRef(new THREE.Vector3(0, lookY, 0));

  useEffect(() => {
    if (cameraPreset === 'blueprint') {
      targetPos.current.set(0, Math.max(7.5, dist * 1.45), 0.01);
      targetLook.current.set(0, 0.2, 0);
    } else if (cameraPreset === 'plumbing') {
      targetPos.current.set(dist * 0.48, bounds.height * 0.32, dist * 0.56);
      targetLook.current.set(0, bounds.height * 0.3, 0);
    } else if (cameraPreset === 'eye') {
      targetPos.current.set(0, lookY + 0.15, dist * 0.95);
      targetLook.current.set(0, lookY, 0);
    } else {
      targetPos.current.set(dist * 0.72, lookY + dist * 0.36, dist * 0.78);
      targetLook.current.set(0, lookY, 0);
    }
    animatingRef.current = true;
  }, [cameraPreset, cameraRequestNonce, planId, dist, lookY, bounds.height]);

  useFrame((_, delta) => {
    if (!animatingRef.current || !controlsRef.current) return;
    const step = Math.min(1, delta * 5.5);
    camera.position.lerp(targetPos.current, step);
    controlsRef.current.target.lerp(targetLook.current, step);
    controlsRef.current.update();

    if (
      camera.position.distanceTo(targetPos.current) < 0.04 &&
      controlsRef.current.target.distanceTo(targetLook.current) < 0.04
    ) {
      animatingRef.current = false;
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      target={[0, lookY, 0]}
      minDistance={2.8}
      maxDistance={18}
      maxPolarAngle={Math.PI / 2 - 0.03}
      enableDamping
      dampingFactor={0.08}
      onStart={() => {
        animatingRef.current = false;
      }}
    />
  );
}

/** Minimalist Product Studio Turntable Disc + Subtle Footprint Dimension Callouts */
function StudioPedestal({
  bounds,
  xrayMode,
}: {
  bounds: ReturnType<typeof computeAssemblyBounds>;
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
    label,
    podCount,
    reservoirLiters,
    pumpSpec,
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
    onInspect({
      kind: 'structure',
      title: label,
      subtitle: `${systemType.replace(/_/g, ' ').toUpperCase()} · ${podCount} pods`,
      stats: [
        { label: 'Reservoir', value: `${reservoirLiters} L` },
        { label: 'Pump', value: `${pumpSpec.watts}W · ${pumpSpec.gph} GPH` },
        { label: 'Schedule', value: pumpSpec.timerSchedule },
        {
          label: 'Footprint',
          value: `${sizeFt.width.toFixed(1)} × ${sizeFt.depth.toFixed(1)} ft`,
        },
      ],
      note: pumpSpec.modelLabel,
    });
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
      <GlbSlot
        slot={structureSlot}
        targetSize={targetSize}
        xrayMode={xrayMode}
        fallback={null}
      />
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

export function BalconyScene({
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

  const bgClass = xrayMode
    ? 'bg-gradient-to-b from-[#f0f9ff] via-[#e8f4fc] to-[#e0f2fe]'
    : 'bg-gradient-to-b from-[#ffffff] via-[#f8f9fb] to-[#f2f4f7]';

  return (
    <div className={`h-full w-full transition-colors duration-500 ${bgClass}`}>
      <Canvas
        shadows
        dpr={[1, 2]}
        gl={{ antialias: true }}
        camera={{ position: [5.5, 4.2, 6.2], fov: 32 }}
        onPointerMissed={() => onInspect(null)}
      >
        <color attach="background" args={[xrayMode ? '#eef7fe' : '#f6f7f9']} />

        {/* Clean Bright Studio Softbox Environment Lighting */}
        <Environment
          preset="studio"
          environmentIntensity={xrayMode ? 0.5 : 0.75}
        />

        <hemisphereLight
          args={
            xrayMode
              ? ['#e0f2fe', '#cbd5e1', 0.85]
              : ['#ffffff', '#e5e7eb', 0.85]
          }
        />
        <directionalLight
          position={sunPosition}
          intensity={xrayMode ? 0.9 : 1.85}
          color={xrayMode ? '#e0f2fe' : '#fff8ec'}
          castShadow
          shadow-mapSize-width={1024}
          shadow-mapSize-height={1024}
          shadow-bias={-0.0004}
        />
        {/* Subtle Rim Light to Pop the Hydroponic Silhouette */}
        <directionalLight
          position={[-6, 4, -5]}
          intensity={xrayMode ? 0.4 : 0.65}
          color={xrayMode ? '#38bdf8' : '#e0f2fe'}
        />

        <StudioPedestal bounds={bounds} xrayMode={xrayMode} />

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
              xrayMode={xrayMode}
              onInspect={onInspect}
            />
          ))}

          {xrayMode && plan.plumbing && (
            <PlumbingXrayOverlay plumbing={plan.plumbing} />
          )}

          {plan.placements.map((placement) => (
            <SculptedPlantMesh
              key={placement.podId}
              placement={placement}
              crop={crops[placement.cropId]}
              xrayMode={xrayMode}
              onInspect={onInspect}
            />
          ))}
        </PlanTransitionGroup>

        <ContactShadows
          position={[0, 0.002, 0]}
          opacity={xrayMode ? 0.35 : 0.42}
          scale={14}
          blur={2.4}
          far={8}
        />

        <StudioCameraRig
          bounds={bounds}
          cameraPreset={cameraPreset}
          cameraRequestNonce={cameraRequestNonce}
          planId={plan.id}
        />

        <EffectComposer multisampling={4}>
          <N8AO
            aoRadius={0.55}
            intensity={xrayMode ? 1.2 : 1.8}
            distanceFalloff={0.85}
          />
          <Bloom
            luminanceThreshold={1.05}
            mipmapBlur
            intensity={xrayMode ? 0.65 : 0.22}
          />
          <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
        </EffectComposer>
      </Canvas>
    </div>
  );
}
