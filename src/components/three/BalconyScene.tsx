'use client';

import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import {
  OrbitControls,
  ContactShadows,
  RoundedBox,
  Environment,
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
  SunExposure,
} from '@/types/contracts';
import type { CameraPreset, InspectedItem } from '@/store/useFarmletStore';
import {
  getPlasterWallTextures,
  getTerracottaTileTextures,
} from './materials';
import {
  CadDimensionLines,
  SculptedAcUnit,
  SculptedPlantMesh,
} from './SculptedMeshes';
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

const SUN_ZONE_COLORS: Record<SunExposure, string> = {
  full: '#f59e0b',
  partial: '#84cc16',
  low: '#38bdf8',
};

const TUBE_COLORS: Record<'supply' | 'return' | 'air', string> = {
  supply: '#38bdf8',
  return: '#14b8a6',
  air: '#f59e0b',
};

function getSunPosition(hour: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, (hour - 7) / 11));
  const angle = t * Math.PI;
  const x = 4 + Math.cos(angle) * 12;
  const y = 5 + Math.sin(angle) * 10;
  const z = 8.5 + Math.sin(angle) * 3.5;
  return [x, y, z];
}

function CameraRig({
  balcony,
  plan,
  cameraPreset,
  cameraRequestNonce,
}: {
  balcony: BalconyProfile;
  plan: FarmletPlan;
  cameraPreset: CameraPreset;
  cameraRequestNonce: number;
}) {
  const { camera } = useThree();
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const animatingRef = useRef(false);
  const { length, width } = balcony.dimensionsFt;
  const cx = length / 2;
  const cz = width / 2;

  const targetPos = useRef(
    new THREE.Vector3(length + 7.2, 8.6, width + 10.8)
  );
  const targetLook = useRef(new THREE.Vector3(cx, 1.9, cz));

  useEffect(() => {
    if (cameraRequestNonce === 0) return;

    if (cameraPreset === 'blueprint') {
      targetPos.current.set(cx, Math.max(length, width) * 2.1, cz + 0.01);
      targetLook.current.set(cx, 0.2, cz);
    } else if (cameraPreset === 'plumbing') {
      const res = plan.plumbing?.reservoir.positionFt ??
        plan.structures[0]?.positionFt ?? { x: cx, y: 0.6, z: cz };
      targetPos.current.set(res.x + 3.8, res.y + 2.8, res.z + 4.4);
      targetLook.current.set(res.x, res.y + 0.9, res.z);
    } else if (cameraPreset === 'eye') {
      targetPos.current.set(length - 0.5, 4.4, 1.0);
      targetLook.current.set(1.5, 1.8, width * 0.72);
    } else {
      targetPos.current.set(length + 7.2, 8.6, width + 10.8);
      targetLook.current.set(cx, 1.9, cz);
    }
    animatingRef.current = true;
  }, [cameraPreset, cameraRequestNonce, cx, cz, length, width, plan]);

  useFrame((_, delta) => {
    if (!animatingRef.current || !controlsRef.current) return;
    const step = Math.min(1, delta * 5.5);
    camera.position.lerp(targetPos.current, step);
    controlsRef.current.target.lerp(targetLook.current, step);
    controlsRef.current.update();

    if (
      camera.position.distanceTo(targetPos.current) < 0.06 &&
      controlsRef.current.target.distanceTo(targetLook.current) < 0.06
    ) {
      animatingRef.current = false;
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      target={[cx, 1.9, cz]}
      minDistance={4}
      maxDistance={30}
      maxPolarAngle={Math.PI / 2 - 0.04}
      onStart={() => {
        animatingRef.current = false;
      }}
    />
  );
}

/** Animated glowing water/air pulses gliding along a 3D pipe curve */
function PlumbingTubeMesh({
  tube,
  xrayMode,
}: {
  tube: PlumbingLayout['tubes'][number];
  xrayMode: boolean;
}) {
  const { curve, geometry } = useMemo(() => {
    if (tube.pathFt.length < 2) return { curve: null, geometry: null };
    const points = tube.pathFt.map((p) => new THREE.Vector3(p.x, p.y, p.z));
    const c = new THREE.CatmullRomCurve3(points);
    const radiusFt = Math.max(0.032, (tube.diameterMm / 304.8) * 1.15);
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
          emissiveIntensity={xrayMode ? 0.85 : 0.08}
          roughness={0.22}
          clearcoat={0.7}
        />
      </mesh>
      {xrayMode &&
        Array.from({ length: pulseCount }).map((_, idx) => (
          <mesh
            key={idx}
            ref={(el) => {
              pulseRefs.current[idx] = el;
            }}
          >
            <sphereGeometry args={[0.06, 8, 8]} />
            <meshBasicMaterial color="#ffffff" toneMapped={false} />
          </mesh>
        ))}
    </group>
  );
}

function PlumbingXrayOverlay({
  plumbing,
  xrayMode,
}: {
  plumbing: PlumbingLayout;
  xrayMode: boolean;
}) {
  return (
    <group>
      {xrayMode && (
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
              plumbing.reservoir.sizeFt.width * 0.86,
              plumbing.reservoir.sizeFt.height * 0.7,
              plumbing.reservoir.sizeFt.depth * 0.86,
            ]}
          />
          <meshStandardMaterial color="#0ea5e9" transparent opacity={0.48} />
        </mesh>
      )}

      {xrayMode && plumbing.waterPump && (
        <RoundedBox
          args={[0.36, 0.26, 0.3]}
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
          args={[0.34, 0.24, 0.26]}
          radius={0.05}
          position={[
            plumbing.reservoir.positionFt.x - 0.52,
            plumbing.reservoir.positionFt.y + 0.14,
            plumbing.reservoir.positionFt.z,
          ]}
          castShadow
        >
          <meshPhysicalMaterial
            color={xrayMode ? '#fbbf24' : '#334155'}
            emissive={xrayMode ? '#d97706' : '#000000'}
            emissiveIntensity={xrayMode ? 0.75 : 0}
            roughness={0.32}
            clearcoat={0.35}
          />
        </RoundedBox>
      )}

      {plumbing.tubes.map((tube) => (
        <PlumbingTubeMesh key={tube.id} tube={tube} xrayMode={xrayMode} />
      ))}
    </group>
  );
}

function BalconyArchitecture({
  balcony,
  xrayMode,
  showSunHeatmap,
  showHazardZones,
  onInspect,
}: {
  balcony: BalconyProfile;
  xrayMode: boolean;
  showSunHeatmap: boolean;
  showHazardZones: boolean;
  onInspect: (item: InspectedItem) => void;
}) {
  const { length, width } = balcony.dimensionsFt;
  const wallHeight = Math.min(6.0, balcony.dimensionsFt.height);

  const terracottaPbr = useMemo(
    () => getTerracottaTileTextures(length, width),
    [length, width]
  );
  const plasterPbr = useMemo(() => getPlasterWallTextures(), []);

  return (
    <group>
      {/* Tabletop Diorama Plinth / Slab Base */}
      <RoundedBox
        args={[length + 0.36, 0.34, width + 0.36]}
        radius={0.06}
        position={[length / 2, -0.19, width / 2]}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial
          color={xrayMode ? '#0f172a' : '#a8654b'}
          roughness={0.82}
        />
      </RoundedBox>

      {/* PBR Terracotta Tile Floor vs Dark CAD Grid Floor */}
      {xrayMode ? (
        <group>
          <mesh position={[length / 2, -0.005, width / 2]} receiveShadow>
            <boxGeometry args={[length, 0.04, width]} />
            <meshStandardMaterial color="#101a24" roughness={0.8} />
          </mesh>
          <gridHelper
            args={[
              Math.max(length, width) + 2,
              Math.max(length, width) + 2,
              '#10b981',
              '#1e293b',
            ]}
            position={[length / 2, 0.018, width / 2]}
          />
        </group>
      ) : (
        <mesh position={[length / 2, 0.005, width / 2]} receiveShadow>
          <boxGeometry args={[length, 0.05, width]} />
          <meshStandardMaterial
            map={terracottaPbr.map}
            bumpMap={terracottaPbr.bumpMap}
            bumpScale={0.028}
            roughnessMap={terracottaPbr.roughnessMap}
            roughness={0.82}
          />
        </mesh>
      )}

      {/* Inner Apartment Wall with Lime-Plaster PBR Micro-Grain & Baseboard */}
      <group>
        <RoundedBox
          args={[length + 0.36, wallHeight, 0.3]}
          radius={0.045}
          position={[length / 2, wallHeight / 2, -0.15]}
          castShadow
          receiveShadow
        >
          {xrayMode ? (
            <meshStandardMaterial color="#182330" roughness={0.85} />
          ) : (
            <meshStandardMaterial
              map={plasterPbr.map}
              bumpMap={plasterPbr.bumpMap}
              bumpScale={0.014}
              roughnessMap={plasterPbr.roughnessMap}
              roughness={0.88}
            />
          )}
        </RoundedBox>
        <RoundedBox
          args={[length, 0.24, 0.06]}
          radius={0.015}
          position={[length / 2, 0.13, 0.025]}
        >
          <meshStandardMaterial
            color={xrayMode ? '#334155' : '#dfd2be'}
            roughness={0.75}
          />
        </RoundedBox>
      </group>

      {/* Crafted Sliding Glass Door with Mullions, Handle & Warm Interior Glow */}
      <group position={[length * 0.72, 2.7, 0.03]}>
        <mesh position={[0, 0, -0.02]}>
          <planeGeometry args={[2.55, 5.0]} />
          <meshStandardMaterial
            color={xrayMode ? '#0f172a' : '#fef3c7'}
            emissive={xrayMode ? '#0ea5e9' : '#fde68a'}
            emissiveIntensity={xrayMode ? 0.08 : 0.24}
          />
        </mesh>
        <RoundedBox args={[2.8, 0.14, 0.12]} radius={0.02} position={[0, 2.55, 0]}>
          <meshStandardMaterial
            color={xrayMode ? '#475569' : '#e2dbd0'}
            roughness={0.45}
          />
        </RoundedBox>
        <RoundedBox args={[0.14, 5.2, 0.12]} radius={0.02} position={[-1.33, 0, 0]}>
          <meshStandardMaterial
            color={xrayMode ? '#475569' : '#e2dbd0'}
            roughness={0.45}
          />
        </RoundedBox>
        <RoundedBox args={[0.14, 5.2, 0.12]} radius={0.02} position={[1.33, 0, 0]}>
          <meshStandardMaterial
            color={xrayMode ? '#475569' : '#e2dbd0'}
            roughness={0.45}
          />
        </RoundedBox>
        <RoundedBox args={[0.09, 5.05, 0.1]} radius={0.015} position={[0, 0, 0.02]}>
          <meshStandardMaterial
            color={xrayMode ? '#64748b' : '#d5cdc0'}
            roughness={0.4}
          />
        </RoundedBox>
        <RoundedBox args={[0.05, 0.45, 0.08]} radius={0.02} position={[-0.14, -0.1, 0.08]}>
          <meshStandardMaterial color="#78716c" metalness={0.65} roughness={0.28} />
        </RoundedBox>
        <mesh position={[0, 0, 0.03]}>
          <planeGeometry args={[2.52, 4.95]} />
          <meshPhysicalMaterial
            color={xrayMode ? '#38bdf8' : '#e0f2fe'}
            transparent
            opacity={xrayMode ? 0.2 : 0.38}
            roughness={0.06}
            metalness={0.1}
            clearcoat={1}
          />
        </mesh>
      </group>

      {/* Left Side Wall with Plaster PBR */}
      <RoundedBox
        args={[0.3, wallHeight, width + 0.18]}
        radius={0.045}
        position={[-0.15, wallHeight / 2, width / 2]}
        castShadow
        receiveShadow
      >
        {xrayMode ? (
          <meshStandardMaterial color="#141e2b" roughness={0.85} />
        ) : (
          <meshStandardMaterial
            map={plasterPbr.map}
            bumpMap={plasterPbr.bumpMap}
            bumpScale={0.014}
            roughnessMap={plasterPbr.roughnessMap}
            roughness={0.9}
          />
        )}
      </RoundedBox>

      {/* Wall 15A Weatherproof Power Outlet Marker */}
      {balcony.hasPowerOutletNearby && (
        <group
          position={[length * 0.44, 1.9, 0.03]}
          onClick={(e) => {
            e.stopPropagation();
            onInspect({
              kind: 'obstacle',
              title: '15A Weatherproof Power Socket',
              subtitle: 'Balcony Utility Point',
              stats: [
                { label: 'Location', value: 'Inner Wall (1.9 ft high)' },
                { label: 'Supports', value: 'Water pump + WiFi smart timer' },
              ],
            });
          }}
        >
          <RoundedBox args={[0.3, 0.38, 0.08]} radius={0.03}>
            <meshPhysicalMaterial color="#ffffff" roughness={0.3} clearcoat={0.4} />
          </RoundedBox>
          <mesh position={[0, 0, 0.045]}>
            <circleGeometry args={[0.055, 14]} />
            <meshBasicMaterial color="#10b981" />
          </mesh>
        </group>
      )}

      {/* Floor Drain Grate */}
      <mesh position={[0.45, 0.032, width - 0.45]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.16, 18]} />
        <meshStandardMaterial color="#64748b" metalness={0.65} roughness={0.35} />
      </mesh>

      {/* Parapet Ledge + Sleek Brushed Bronze/Glass Railing */}
      <group>
        <RoundedBox
          args={[length + 0.16, 0.54, 0.26]}
          radius={0.04}
          position={[length / 2, 0.27, width]}
          castShadow
          receiveShadow
          onClick={(e) => {
            e.stopPropagation();
            onInspect({
              kind: 'obstacle',
              title: 'Front Parapet Ledge',
              subtitle: 'Architectural Sill · Rail-Mountable',
              stats: [
                { label: 'Height', value: '0.54 ft sill + 3.05 ft rail' },
                { label: 'Use', value: 'Supports slim herb troughs & railings' },
              ],
            });
          }}
        >
          <meshStandardMaterial
            color={xrayMode ? '#1e293b' : '#e5dbca'}
            roughness={0.78}
          />
        </RoundedBox>

        <RoundedBox
          args={[length + 0.12, 0.075, 0.085]}
          radius={0.03}
          position={[length / 2, 3.05, width]}
          castShadow
        >
          <meshStandardMaterial
            color={xrayMode ? '#64748b' : '#8a7768'}
            metalness={0.5}
            roughness={0.3}
          />
        </RoundedBox>

        <mesh position={[length / 2, 1.8, width]}>
          <boxGeometry args={[length - 0.1, 2.4, 0.03]} />
          <meshPhysicalMaterial
            color={xrayMode ? '#38bdf8' : '#e0f2fe'}
            transparent
            opacity={xrayMode ? 0.12 : 0.22}
            roughness={0.08}
            clearcoat={1}
          />
        </mesh>

        {Array.from({ length: Math.floor(length / 2.5) + 1 }).map((_, idx) => {
          const px = Math.min(length, idx * 2.5);
          return (
            <mesh key={idx} position={[px, 1.8, width]} castShadow>
              <boxGeometry args={[0.05, 2.5, 0.05]} />
              <meshStandardMaterial
                color={xrayMode ? '#475569' : '#8a7768'}
                metalness={0.5}
                roughness={0.3}
              />
            </mesh>
          );
        })}

        <RoundedBox
          args={[0.085, 0.075, width + 0.12]}
          radius={0.03}
          position={[length, 3.05, width / 2]}
          castShadow
        >
          <meshStandardMaterial
            color={xrayMode ? '#64748b' : '#8a7768'}
            metalness={0.5}
            roughness={0.3}
          />
        </RoundedBox>
        <mesh position={[length, 1.8, width / 2]}>
          <boxGeometry args={[0.03, 2.4, width - 0.1]} />
          <meshPhysicalMaterial
            color={xrayMode ? '#38bdf8' : '#e0f2fe'}
            transparent
            opacity={xrayMode ? 0.12 : 0.22}
            roughness={0.08}
            clearcoat={1}
          />
        </mesh>
      </group>

      {/* Sun Heatmap Zones */}
      {showSunHeatmap &&
        balcony.sunZones.map((zone) => {
          const w = zone.bounds.width * length;
          const d = zone.bounds.depth * width;
          const cx = zone.bounds.x * length + w / 2;
          const cz = zone.bounds.z * width + d / 2;
          return (
            <mesh
              key={zone.id}
              position={[cx, 0.036, cz]}
              rotation={[-Math.PI / 2, 0, 0]}
            >
              <planeGeometry args={[w, d]} />
              <meshBasicMaterial
                color={SUN_ZONE_COLORS[zone.exposure]}
                transparent
                opacity={0.3}
              />
            </mesh>
          );
        })}

      {/* Architectural Obstacles */}
      {balcony.obstructions.map((obs, idx) => {
        const w = obs.bounds.width * length;
        const d = obs.bounds.depth * width;
        const cx = obs.bounds.x * length + w / 2;
        const cz = obs.bounds.z * width + d / 2;

        if (obs.type === 'ac_unit') {
          return (
            <SculptedAcUnit
              key={`${obs.type}-${idx}`}
              obs={obs}
              cx={cx}
              cz={cz}
              w={w}
              d={d}
              showHeatCone={showHazardZones || xrayMode}
              onInspect={onInspect}
            />
          );
        }

        if (obs.type === 'door_swing') {
          if (!showHazardZones && !xrayMode) return null;
          return (
            <mesh
              key={`${obs.type}-${idx}`}
              position={[cx, 0.04, cz]}
              rotation={[-Math.PI / 2, 0, 0]}
              onClick={(e) => {
                e.stopPropagation();
                onInspect({
                  kind: 'obstacle',
                  title: obs.label,
                  subtitle: 'Clearance Keep-Out Zone',
                  stats: [
                    {
                      label: 'Footprint',
                      value: `${w.toFixed(1)} × ${d.toFixed(1)} ft`,
                    },
                    { label: 'Rule', value: 'Kept 100% clear for door swing' },
                  ],
                });
              }}
            >
              <circleGeometry
                args={[Math.max(w, d) * 0.6, 28, 0, Math.PI / 2]}
              />
              <meshBasicMaterial
                color="#f43f5e"
                transparent
                opacity={0.22}
                side={THREE.DoubleSide}
              />
            </mesh>
          );
        }

        const isLedge = obs.type === 'ledge';
        const blockHeight = isLedge
          ? 0.85
          : obs.type === 'pillar'
            ? wallHeight
            : 2.0;

        return (
          <RoundedBox
            key={`${obs.type}-${idx}`}
            args={[w, blockHeight, d]}
            radius={0.05}
            position={[cx, blockHeight / 2, cz]}
            castShadow
            receiveShadow
            onClick={(e) => {
              e.stopPropagation();
              onInspect({
                kind: 'obstacle',
                title: obs.label,
                subtitle: `Architectural ${obs.type.replace(/_/g, ' ')}`,
                stats: [
                  { label: 'Size', value: `${w.toFixed(1)} × ${d.toFixed(1)} ft` },
                  { label: 'Handling', value: 'Routed around automatically' },
                ],
              });
            }}
          >
            <meshStandardMaterial
              color={xrayMode ? '#334155' : '#e5dbca'}
              roughness={0.8}
            />
          </RoundedBox>
        );
      })}

      {/* Crisp Architectural CAD Dimension Lines */}
      <CadDimensionLines length={length} width={width} xrayMode={xrayMode} />
    </group>
  );
}

function HydroStructureMesh({
  structure,
  xrayMode,
  onInspect,
}: {
  structure: HydroStructure3D;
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
  } = structure;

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

  const shellOpacity = xrayMode ? 0.2 : 1;
  const structureSlot: ModelSlot =
    systemType === 'vertical_tower'
      ? 'tower'
      : systemType === 'nft'
        ? 'nft_rack'
        : 'crate';

  return (
    <group
      position={[positionFt.x, positionFt.y, positionFt.z]}
      onClick={handleSelect}
    >
      <GlbSlot
        slot={structureSlot}
        targetSize={[sizeFt.width, sizeFt.height, sizeFt.depth]}
        xrayMode={xrayMode}
        fallback={
          <>
      {systemType === 'vertical_tower' ? (
        <group>
          {/* Glossy Resin Mint-Teal Reservoir Drum */}
          <mesh position={[0, 0.55, 0]} castShadow receiveShadow>
            <cylinderGeometry
              args={[sizeFt.width * 0.46, sizeFt.width * 0.49, 1.1, 32]}
            />
            <meshPhysicalMaterial
              color="#2ec4b6"
              transparent={xrayMode}
              opacity={shellOpacity}
              roughness={0.28}
              clearcoat={0.55}
              clearcoatRoughness={0.2}
            />
          </mesh>
          <mesh position={[0, 1.12, 0]} castShadow>
            <cylinderGeometry
              args={[sizeFt.width * 0.49, sizeFt.width * 0.49, 0.09, 32]}
            />
            <meshPhysicalMaterial
              color="#1b998b"
              transparent={xrayMode}
              opacity={shellOpacity}
              roughness={0.32}
              clearcoat={0.45}
            />
          </mesh>
          {/* Stacked Ceramic-White Modular Tower Rings with Rim Seams */}
          {[1.55, 2.25, 2.95, 3.65].map((ringY) => (
            <group key={ringY} position={[0, ringY, 0]}>
              <mesh castShadow>
                <cylinderGeometry args={[0.31, 0.33, 0.62, 28]} />
                <meshPhysicalMaterial
                  color="#fdfcf9"
                  transparent={xrayMode}
                  opacity={shellOpacity}
                  roughness={0.25}
                  clearcoat={0.5}
                />
              </mesh>
              {/* Subtle Ring Seam */}
              <mesh position={[0, -0.31, 0]}>
                <torusGeometry args={[0.33, 0.014, 8, 28]} />
                <meshStandardMaterial color="#d6d3cb" roughness={0.5} />
              </mesh>
              {[0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2].map((ang) => (
                <mesh
                  key={ang}
                  position={[Math.cos(ang) * 0.34, -0.05, Math.sin(ang) * 0.34]}
                  rotation={[0, -ang, 0.48]}
                  castShadow
                >
                  <cylinderGeometry args={[0.115, 0.095, 0.26, 16]} />
                  <meshPhysicalMaterial
                    color="#f4f1ea"
                    transparent={xrayMode}
                    opacity={shellOpacity}
                    roughness={0.3}
                    clearcoat={0.35}
                  />
                </mesh>
              ))}
            </group>
          ))}
          <mesh position={[0, 4.05, 0]} castShadow>
            <cylinderGeometry args={[0.36, 0.32, 0.15, 28]} />
            <meshPhysicalMaterial
              color="#2ec4b6"
              transparent={xrayMode}
              opacity={shellOpacity}
              roughness={0.28}
              clearcoat={0.55}
            />
          </mesh>
        </group>
      ) : systemType === 'nft' ? (
        <group>
          <RoundedBox
            args={[1.45, 0.9, 1.0]}
            radius={0.09}
            position={[0, 0.45, 0]}
            castShadow
            receiveShadow
          >
            <meshPhysicalMaterial
              color="#2ec4b6"
              transparent={xrayMode}
              opacity={shellOpacity}
              roughness={0.28}
              clearcoat={0.55}
            />
          </RoundedBox>
          {[1.35, 2.35, 3.35].map((tierY, idx) => (
            <group
              key={tierY}
              position={[0, tierY, 0.32 - idx * 0.32]}
              rotation={[0, 0, -0.025]}
            >
              <RoundedBox
                args={[sizeFt.width, 0.22, 0.36]}
                radius={0.045}
                castShadow
              >
                <meshPhysicalMaterial
                  color="#fdfcf9"
                  transparent={xrayMode}
                  opacity={shellOpacity}
                  roughness={0.22}
                  clearcoat={0.5}
                />
              </RoundedBox>
              {[-sizeFt.width / 2, sizeFt.width / 2].map((capX) => (
                <mesh key={capX} position={[capX, 0, 0]}>
                  <boxGeometry args={[0.06, 0.23, 0.37]} />
                  <meshStandardMaterial
                    color="#334155"
                    transparent={xrayMode}
                    opacity={shellOpacity}
                  />
                </mesh>
              ))}
            </group>
          ))}
          {[-sizeFt.width * 0.42, sizeFt.width * 0.42].map((legX) => (
            <RoundedBox
              key={legX}
              args={[0.1, sizeFt.height, 0.1]}
              radius={0.025}
              position={[legX, sizeFt.height / 2, 0]}
              castShadow
            >
              <meshStandardMaterial color="#475569" metalness={0.5} roughness={0.35} />
            </RoundedBox>
          ))}
        </group>
      ) : (
        <group>
          <RoundedBox
            args={[sizeFt.width, sizeFt.height, sizeFt.depth]}
            radius={0.11}
            position={[0, sizeFt.height / 2, 0]}
            castShadow
            receiveShadow
          >
            <meshPhysicalMaterial
              color="#2ec4b6"
              transparent={xrayMode}
              opacity={shellOpacity}
              roughness={0.3}
              clearcoat={0.5}
            />
          </RoundedBox>
          <RoundedBox
            args={[sizeFt.width + 0.08, 0.09, sizeFt.depth + 0.08]}
            radius={0.035}
            position={[0, sizeFt.height + 0.03, 0]}
            castShadow
          >
            <meshStandardMaterial
              color="#2b3844"
              transparent={xrayMode}
              opacity={xrayMode ? 0.3 : 1}
              roughness={0.45}
            />
          </RoundedBox>
        </group>
      )}
          </>
        }
      />
    </group>
  );
}

function PlanTransitionGroup({
  planId,
  children,
}: {
  planId: string;
  children: React.ReactNode;
}) {
  const groupRef = useRef<THREE.Group | null>(null);
  const progressRef = useRef(1);

  useEffect(() => {
    progressRef.current = 0;
  }, [planId]);

  useFrame((_, delta) => {
    if (!groupRef.current || progressRef.current >= 1) return;
    progressRef.current = Math.min(1, progressRef.current + delta * 5.2);
    // Smooth ease-out cubic spring feel
    const ease = 1 - Math.pow(1 - progressRef.current, 3);
    const scaleY = 0.86 + 0.14 * ease;
    groupRef.current.scale.set(1, scaleY, 1);
  });

  return <group ref={groupRef}>{children}</group>;
}

export function BalconyScene({
  balcony,
  plan,
  crops,
  xrayMode,
  showSunHeatmap,
  showHazardZones,
  sunHourOfDay,
  cameraPreset,
  cameraRequestNonce,
  onInspect,
}: BalconySceneProps) {
  const sunPosition = useMemo(() => getSunPosition(sunHourOfDay), [sunHourOfDay]);
  const center: [number, number, number] = [
    balcony.dimensionsFt.length / 2,
    0.01,
    balcony.dimensionsFt.width / 2,
  ];

  const bgClass = xrayMode
    ? 'bg-gradient-to-b from-[#07110d] via-[#0b1812] to-[#08100d]'
    : 'bg-gradient-to-b from-[#fbf7ef] via-[#f3ecde] to-[#e9decb]';

  return (
    <div className={`h-full w-full transition-colors duration-500 ${bgClass}`}>
      <Canvas
        shadows
        dpr={[1, 2]}
        gl={{ antialias: true }}
        camera={{
          position: [
            balcony.dimensionsFt.length + 7.2,
            8.6,
            balcony.dimensionsFt.width + 10.8,
          ],
          fov: 30,
        }}
        onPointerMissed={() => onInspect(null)}
      >
        <color attach="background" args={[xrayMode ? '#08110d' : '#f4ede0']} />

        <Environment
          preset="sunset"
          environmentIntensity={xrayMode ? 0.2 : 0.6}
        />

        <hemisphereLight
          args={
            xrayMode
              ? ['#38bdf8', '#0f172a', 0.55]
              : ['#fffaf0', '#d4a373', 0.7]
          }
        />
        <ambientLight intensity={xrayMode ? 0.45 : 0.22} />
        <directionalLight
          position={sunPosition}
          intensity={xrayMode ? 0.85 : 1.75}
          color={xrayMode ? '#e0f2fe' : '#fff0d4'}
          castShadow
          shadow-mapSize-width={1024}
          shadow-mapSize-height={1024}
          shadow-bias={-0.0004}
        />

        {/* Sun Orb */}
        <mesh position={sunPosition}>
          <sphereGeometry args={[0.35, 16, 16]} />
          <meshBasicMaterial color={xrayMode ? '#38bdf8' : '#fbbf24'} />
        </mesh>

        <BalconyArchitecture
          balcony={balcony}
          xrayMode={xrayMode}
          showSunHeatmap={showSunHeatmap}
          showHazardZones={showHazardZones}
          onInspect={onInspect}
        />

        <PlanTransitionGroup planId={plan.id}>
          {plan.structures.map((structure) => (
            <HydroStructureMesh
              key={structure.id}
              structure={structure}
              xrayMode={xrayMode}
              onInspect={onInspect}
            />
          ))}

          {plan.plumbing && (
            <PlumbingXrayOverlay plumbing={plan.plumbing} xrayMode={xrayMode} />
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
          position={[center[0], -0.36, center[2]]}
          opacity={xrayMode ? 0.35 : 0.48}
          scale={24}
          blur={2.5}
          far={12}
        />

        <CameraRig
          balcony={balcony}
          plan={plan}
          cameraPreset={cameraPreset}
          cameraRequestNonce={cameraRequestNonce}
        />

        {/* 2025 Studio Post-Processing: N8AO Contact Crevices + Subtle Bloom + ACES Filmic */}
        <EffectComposer multisampling={4}>
          <N8AO
            aoRadius={0.65}
            intensity={xrayMode ? 1.2 : 2.0}
            distanceFalloff={0.85}
          />
          <Bloom
            luminanceThreshold={1.05}
            mipmapBlur
            intensity={xrayMode ? 0.6 : 0.25}
          />
          <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
        </EffectComposer>
      </Canvas>
    </div>
  );
}
