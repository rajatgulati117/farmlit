'use client';

import React, { useMemo } from 'react';
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import { OrbitControls, ContactShadows } from '@react-three/drei';
import type {
  BalconyProfile,
  CropSpec,
  FarmletPlan,
  HydroStructure3D,
  PlantPlacement3D,
  PlumbingLayout,
  SunExposure,
} from '@/types/contracts';

interface BalconySceneProps {
  balcony: BalconyProfile;
  plan: FarmletPlan;
  crops: Record<string, CropSpec>;
  xrayMode: boolean;
  showSunHeatmap: boolean;
  sunHourOfDay: number;
}

const SUN_ZONE_COLORS: Record<SunExposure, string> = {
  full: '#f59e0b',
  partial: '#84cc16',
  low: '#38bdf8',
};

const TUBE_COLORS: Record<'supply' | 'return' | 'air', string> = {
  supply: '#38bdf8',
  return: '#2dd4bf',
  air: '#fbbf24',
};

function getSunPosition(hour: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, (hour - 7) / 11));
  const angle = t * Math.PI;
  const x = 4 + Math.cos(angle) * 10;
  const y = 3 + Math.sin(angle) * 10;
  const z = 8 + Math.sin(angle) * 3;
  return [x, y, z];
}

function PlumbingTubeMesh({
  tube,
}: {
  tube: PlumbingLayout['tubes'][number];
}) {
  const geometry = useMemo(() => {
    if (tube.pathFt.length < 2) return null;
    const points = tube.pathFt.map((p) => new THREE.Vector3(p.x, p.y, p.z));
    const curve = new THREE.CatmullRomCurve3(points);
    const radiusFt = Math.max(0.02, (tube.diameterMm / 304.8) * 0.85);
    return new THREE.TubeGeometry(curve, 24, radiusFt, 8, false);
  }, [tube]);

  if (!geometry) return null;

  return (
    <mesh geometry={geometry}>
      <meshStandardMaterial
        color={TUBE_COLORS[tube.role]}
        emissive={TUBE_COLORS[tube.role]}
        emissiveIntensity={0.45}
        roughness={0.3}
      />
    </mesh>
  );
}

function PlumbingXrayOverlay({ plumbing }: { plumbing: PlumbingLayout }) {
  return (
    <group>
      {/* Shared Reservoir Water Volume */}
      <mesh
        position={[
          plumbing.reservoir.positionFt.x,
          plumbing.reservoir.positionFt.y + plumbing.reservoir.sizeFt.height * 0.45,
          plumbing.reservoir.positionFt.z,
        ]}
      >
        <boxGeometry
          args={[
            plumbing.reservoir.sizeFt.width * 0.9,
            plumbing.reservoir.sizeFt.height * 0.75,
            plumbing.reservoir.sizeFt.depth * 0.9,
          ]}
        />
        <meshStandardMaterial color="#0ea5e9" transparent opacity={0.45} />
      </mesh>

      {/* Water Pump */}
      {plumbing.waterPump && (
        <mesh
          position={[
            plumbing.waterPump.positionFt.x,
            plumbing.waterPump.positionFt.y + 0.15,
            plumbing.waterPump.positionFt.z,
          ]}
        >
          <boxGeometry args={[0.35, 0.25, 0.3]} />
          <meshStandardMaterial
            color="#f97316"
            emissive="#ea580c"
            emissiveIntensity={0.65}
          />
        </mesh>
      )}

      {/* Air Pump */}
      {plumbing.airPump && (
        <mesh
          position={[
            plumbing.reservoir.positionFt.x - 0.5,
            plumbing.reservoir.positionFt.y + 0.15,
            plumbing.reservoir.positionFt.z,
          ]}
        >
          <cylinderGeometry args={[0.14, 0.16, 0.24, 12]} />
          <meshStandardMaterial
            color="#fbbf24"
            emissive="#d97706"
            emissiveIntensity={0.6}
          />
        </mesh>
      )}

      {/* Real Supply / Return / Air Tubes */}
      {plumbing.tubes.map((tube) => (
        <PlumbingTubeMesh key={tube.id} tube={tube} />
      ))}
    </group>
  );
}

function BalconyArchitecture({
  balcony,
  showSunHeatmap,
}: {
  balcony: BalconyProfile;
  showSunHeatmap: boolean;
}) {
  const { length, width, height } = balcony.dimensionsFt;

  return (
    <group>
      {/* Concrete / tiled balcony floor */}
      <mesh position={[length / 2, -0.08, width / 2]} receiveShadow>
        <boxGeometry args={[length, 0.16, width]} />
        <meshStandardMaterial color="#1e293b" roughness={0.85} />
      </mesh>

      {/* Subtle floor grid lines */}
      <gridHelper
        args={[Math.max(length, width) + 2, 16, '#334155', '#1e293b']}
        position={[length / 2, 0.002, width / 2]}
      />

      {/* Inner apartment wall (z = 0) */}
      <mesh position={[length / 2, height / 2, -0.1]} receiveShadow>
        <boxGeometry args={[length + 0.2, height, 0.2]} />
        <meshStandardMaterial color="#334155" roughness={0.9} />
      </mesh>

      {/* Sliding glass door on inner wall */}
      <mesh position={[length * 0.72, 3.6, 0.01]}>
        <planeGeometry args={[2.8, 6.8]} />
        <meshStandardMaterial
          color="#38bdf8"
          transparent
          opacity={0.18}
          metalness={0.4}
          roughness={0.2}
        />
      </mesh>

      {/* Left side wall (x = 0) */}
      <mesh position={[-0.1, height / 2, width / 2]} receiveShadow>
        <boxGeometry args={[0.2, height, width]} />
        <meshStandardMaterial color="#283548" roughness={0.9} />
      </mesh>

      {/* Optional Overhang Slab */}
      {balcony.hasOverhang && (
        <mesh position={[length / 2, height, width * 0.4]} castShadow>
          <boxGeometry args={[length + 0.2, 0.2, width * 0.85]} />
          <meshStandardMaterial color="#1e293b" transparent opacity={0.45} />
        </mesh>
      )}

      {/* Front & Right Railing (3.3 ft high) */}
      <group>
        <mesh position={[length / 2, 3.3, width]} castShadow>
          <boxGeometry args={[length, 0.1, 0.1]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.7} roughness={0.3} />
        </mesh>
        <mesh position={[length / 2, 1.65, width]}>
          <boxGeometry args={[length - 0.1, 3.1, 0.04]} />
          <meshStandardMaterial color="#67e8f9" transparent opacity={0.14} />
        </mesh>
        {Array.from({ length: Math.floor(length / 2) + 1 }).map((_, idx) => (
          <mesh key={idx} position={[idx * 2, 1.65, width]} castShadow>
            <boxGeometry args={[0.08, 3.3, 0.08]} />
            <meshStandardMaterial color="#64748b" metalness={0.7} roughness={0.3} />
          </mesh>
        ))}
        <mesh position={[length, 3.3, width / 2]} castShadow>
          <boxGeometry args={[0.1, 0.1, width]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.7} roughness={0.3} />
        </mesh>
        <mesh position={[length, 1.65, width / 2]}>
          <boxGeometry args={[0.04, 3.1, width - 0.1]} />
          <meshStandardMaterial color="#67e8f9" transparent opacity={0.14} />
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
              position={[cx, 0.015, cz]}
              rotation={[-Math.PI / 2, 0, 0]}
            >
              <planeGeometry args={[w, d]} />
              <meshBasicMaterial
                color={SUN_ZONE_COLORS[zone.exposure]}
                transparent
                opacity={0.28}
              />
            </mesh>
          );
        })}

      {/* Obstructions */}
      {balcony.obstructions.map((obs, idx) => {
        const w = obs.bounds.width * length;
        const d = obs.bounds.depth * width;
        const cx = obs.bounds.x * length + w / 2;
        const cz = obs.bounds.z * width + d / 2;
        const isAc = obs.type === 'ac_unit';

        return (
          <group key={`${obs.type}-${idx}`} position={[cx, isAc ? 1.0 : 0.03, cz]}>
            <mesh castShadow receiveShadow>
              <boxGeometry args={[w, isAc ? 1.8 : 0.05, d]} />
              <meshStandardMaterial
                color={isAc ? '#cbd5e1' : '#f43f5e'}
                transparent={!isAc}
                opacity={isAc ? 1 : 0.35}
                roughness={0.5}
              />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

function HydroStructureMesh({
  structure,
  xrayMode,
}: {
  structure: HydroStructure3D;
  xrayMode: boolean;
}) {
  const { positionFt, sizeFt, systemType } = structure;

  return (
    <group position={[positionFt.x, positionFt.y, positionFt.z]}>
      {systemType === 'vertical_tower' ? (
        <group>
          <mesh position={[0, 0.55, 0]} castShadow receiveShadow>
            <cylinderGeometry
              args={[sizeFt.width * 0.45, sizeFt.width * 0.48, 1.1, 20]}
            />
            <meshStandardMaterial
              color="#0f766e"
              transparent={xrayMode}
              opacity={xrayMode ? 0.22 : 0.95}
              roughness={0.4}
            />
          </mesh>
          <mesh position={[0, sizeFt.height / 2 + 0.3, 0]} castShadow>
            <cylinderGeometry args={[0.28, 0.32, sizeFt.height - 0.6, 16]} />
            <meshStandardMaterial
              color="#e2e8f0"
              transparent={xrayMode}
              opacity={xrayMode ? 0.18 : 0.95}
              roughness={0.3}
            />
          </mesh>
        </group>
      ) : systemType === 'nft' ? (
        <group>
          <mesh position={[0, 0.45, 0]} castShadow receiveShadow>
            <boxGeometry args={[1.4, 0.9, 1.0]} />
            <meshStandardMaterial
              color="#0f766e"
              transparent={xrayMode}
              opacity={xrayMode ? 0.22 : 0.95}
            />
          </mesh>
          {[1.3, 2.3, 3.3].map((tierY, idx) => (
            <mesh
              key={tierY}
              position={[0, tierY, 0.3 - idx * 0.3]}
              rotation={[0, 0, -0.02]}
              castShadow
            >
              <boxGeometry args={[sizeFt.width, 0.2, 0.35]} />
              <meshStandardMaterial
                color="#f1f5f9"
                transparent={xrayMode}
                opacity={xrayMode ? 0.22 : 0.95}
              />
            </mesh>
          ))}
          {[-sizeFt.width * 0.42, sizeFt.width * 0.42].map((legX) => (
            <mesh key={legX} position={[legX, sizeFt.height / 2, 0]} castShadow>
              <boxGeometry args={[0.1, sizeFt.height, 0.1]} />
              <meshStandardMaterial color="#475569" metalness={0.6} />
            </mesh>
          ))}
        </group>
      ) : (
        <group>
          <mesh position={[0, sizeFt.height / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[sizeFt.width, sizeFt.height, sizeFt.depth]} />
            <meshStandardMaterial
              color="#047857"
              transparent={xrayMode}
              opacity={xrayMode ? 0.22 : 0.92}
              roughness={0.45}
            />
          </mesh>
          <mesh position={[0, sizeFt.height + 0.03, 0]} castShadow>
            <boxGeometry
              args={[sizeFt.width + 0.06, 0.06, sizeFt.depth + 0.06]}
            />
            <meshStandardMaterial
              color="#0f172a"
              transparent={xrayMode}
              opacity={xrayMode ? 0.28 : 0.95}
            />
          </mesh>
        </group>
      )}
    </group>
  );
}

function PlantPodMesh({
  placement,
  crop,
  xrayMode,
}: {
  placement: PlantPlacement3D;
  crop?: CropSpec;
  xrayMode: boolean;
}) {
  const color = crop?.visual.colorHex ?? '#22c55e';
  const style = crop?.visual.style ?? 'leafy_rosette';
  const heightFt = Math.max(0.35, (crop?.visual.canopyHeightCm ?? 20) / 30.48);
  const opacity = xrayMode ? 0.32 : 1;

  return (
    <group
      position={[
        placement.positionFt.x,
        placement.positionFt.y,
        placement.positionFt.z,
      ]}
    >
      <mesh position={[0, 0.04, 0]}>
        <cylinderGeometry args={[0.1, 0.08, 0.1, 10]} />
        <meshStandardMaterial color="#1e293b" />
      </mesh>

      {style === 'vine_fruit' ? (
        <group>
          <mesh position={[0, heightFt * 0.45, 0]} castShadow>
            <cylinderGeometry args={[0.03, 0.04, heightFt * 0.9, 6]} />
            <meshStandardMaterial
              color="#15803d"
              transparent={xrayMode}
              opacity={opacity}
            />
          </mesh>
          <mesh position={[0, heightFt * 0.65, 0]} castShadow>
            <dodecahedronGeometry args={[0.24, 0]} />
            <meshStandardMaterial
              color="#16a34a"
              transparent={xrayMode}
              opacity={opacity}
            />
          </mesh>
          <mesh position={[0.14, heightFt * 0.55, 0.1]}>
            <sphereGeometry args={[0.06, 8, 8]} />
            <meshStandardMaterial
              color={color}
              transparent={xrayMode}
              opacity={opacity}
            />
          </mesh>
        </group>
      ) : style === 'herb_bush' ? (
        <mesh position={[0, heightFt * 0.4, 0]} castShadow>
          <dodecahedronGeometry args={[0.22, 1]} />
          <meshStandardMaterial
            color={color}
            transparent={xrayMode}
            opacity={opacity}
          />
        </mesh>
      ) : (
        <mesh position={[0, heightFt * 0.35, 0]} castShadow>
          <coneGeometry args={[0.24, heightFt * 0.7, 7]} />
          <meshStandardMaterial
            color={color}
            transparent={xrayMode}
            opacity={opacity}
          />
        </mesh>
      )}
    </group>
  );
}

export function BalconyScene({
  balcony,
  plan,
  crops,
  xrayMode,
  showSunHeatmap,
  sunHourOfDay,
}: BalconySceneProps) {
  const sunPosition = useMemo(() => getSunPosition(sunHourOfDay), [sunHourOfDay]);
  const center: [number, number, number] = [
    balcony.dimensionsFt.length / 2,
    1.2,
    balcony.dimensionsFt.width / 2,
  ];

  return (
    <div className="h-full w-full bg-gradient-to-b from-[#07110d] via-[#0b1812] to-[#08100d]">
      <Canvas shadows camera={{ position: [9.5, 6.5, 9.5], fov: 44 }}>
        <color attach="background" args={['#08110d']} />
        <ambientLight intensity={xrayMode ? 0.85 : 0.45} />
        <directionalLight
          position={sunPosition}
          intensity={xrayMode ? 0.8 : 1.6}
          color="#fef3c7"
          castShadow
          shadow-mapSize-width={1024}
          shadow-mapSize-height={1024}
        />

        <mesh position={sunPosition}>
          <sphereGeometry args={[0.35, 16, 16]} />
          <meshBasicMaterial color="#fbbf24" />
        </mesh>

        <BalconyArchitecture balcony={balcony} showSunHeatmap={showSunHeatmap} />

        {plan.structures.map((structure) => (
          <HydroStructureMesh
            key={structure.id}
            structure={structure}
            xrayMode={xrayMode}
          />
        ))}

        {xrayMode && plan.plumbing && (
          <PlumbingXrayOverlay plumbing={plan.plumbing} />
        )}

        {plan.placements.map((placement) => (
          <PlantPodMesh
            key={placement.podId}
            placement={placement}
            crop={crops[placement.cropId]}
            xrayMode={xrayMode}
          />
        ))}

        <ContactShadows
          position={[center[0], 0.005, center[2]]}
          opacity={0.4}
          scale={15}
          blur={2}
        />

        <OrbitControls
          target={center}
          minDistance={4}
          maxDistance={22}
          maxPolarAngle={Math.PI / 2 - 0.05}
        />
      </Canvas>
    </div>
  );
}
