'use client';

import React, { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { RoundedBox, Line, Text } from '@react-three/drei';
import type { CropSpec, Obstruction, PlantPlacement3D } from '@/types/contracts';
import type { InspectedItem } from '@/store/useFarmletStore';
import { GlbSlot, type ModelSlot } from './ModelLoader';

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

/**
 * Builds a true sculpted, arched, pointed botanical leaf blade using Bezier curves
 * (eliminates the "stretched marble/sphere" 2010s look!).
 */
function createCurvedLeafGeometry(
  length = 0.28,
  width = 0.14,
  arch = 0.065
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.bezierCurveTo(
    width * 0.9,
    length * 0.25,
    width * 0.85,
    length * 0.72,
    0,
    length
  );
  shape.bezierCurveTo(
    -width * 0.85,
    length * 0.72,
    -width * 0.9,
    length * 0.25,
    0,
    0
  );

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.012,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.004,
    bevelSegments: 2,
    curveSegments: 10,
  });

  // Gently arch the leaf along its length + cup slightly across its width
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const t = Math.max(0, Math.min(1, y / length));
    const bendZ = Math.sin(t * Math.PI) * arch - t * t * arch * 0.7;
    const cupZ = Math.abs(x) * 0.12;
    pos.setZ(i, z + bendZ + cupZ);
  }
  geo.computeVertexNormals();
  return geo;
}

let cachedBroadLeaf: THREE.BufferGeometry | null = null;
let cachedHerbLeaf: THREE.BufferGeometry | null = null;

function getBroadLeafGeo() {
  if (!cachedBroadLeaf) {
    cachedBroadLeaf = createCurvedLeafGeometry(0.3, 0.15, 0.07);
  }
  return cachedBroadLeaf;
}

function getHerbLeafGeo() {
  if (!cachedHerbLeaf) {
    cachedHerbLeaf = createCurvedLeafGeometry(0.16, 0.09, 0.035);
  }
  return cachedHerbLeaf;
}

/** Sculpted botanical plant pod with real curved Bezier leaf blades & glossy fruits */
export function SculptedPlantMesh({
  placement,
  crop,
  xrayMode,
  onInspect,
}: {
  placement: PlantPlacement3D;
  crop?: CropSpec;
  xrayMode: boolean;
  onInspect: (item: InspectedItem) => void;
}) {
  const color = crop?.visual.colorHex ?? '#22c55e';
  const style = crop?.visual.style ?? 'leafy_rosette';
  const heightFt = Math.max(0.4, (crop?.visual.canopyHeightCm ?? 22) / 30.48);
  const opacity = xrayMode ? 0.28 : 1;

  const seed = useMemo(() => hashSeed(placement.podId), [placement.podId]);
  const rotY = seed * Math.PI * 2;
  const scaleVar = 0.88 + seed * 0.26;

  const broadLeaf = useMemo(() => getBroadLeafGeo(), []);
  const herbLeaf = useMemo(() => getHerbLeafGeo(), []);

  const handleSelect = (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    if (!crop) return;
    onInspect({
      kind: 'pod',
      title: crop.name,
      subtitle: `${crop.hindiName} · ${crop.category.replace(/_/g, ' ')}`,
      stats: [
        { label: 'First Harvest', value: `${crop.daysToFirstHarvest} days` },
        { label: 'Est. Yield', value: `${crop.yieldGramsPerPodPerMonth}g / mo` },
        { label: 'Sun Need', value: crop.sunlightNeeded.toUpperCase() },
        {
          label: 'pH / EC',
          value: `${crop.phRange[0]}–${crop.phRange[1]} · ${crop.ecRange[0]}–${crop.ecRange[1]}`,
        },
      ],
      note: `Avg Indian retail: ₹${crop.avgMarketPriceInrPerKg}/kg`,
    });
  };

  const plantSlot: ModelSlot =
    style === 'vine_fruit'
      ? 'plant_tomato'
      : style === 'herb_bush'
        ? 'plant_herb'
        : style === 'upright_stalk'
          ? 'plant_stalk'
          : 'plant_leafy';

  return (
    <group
      position={[
        placement.positionFt.x,
        placement.positionFt.y,
        placement.positionFt.z,
      ]}
      rotation={[0, rotY, 0]}
      scale={[scaleVar, scaleVar, scaleVar]}
      onClick={handleSelect}
    >
      <GlbSlot
        slot={plantSlot}
        targetSize={[0.55, heightFt, 0.55]}
        xrayMode={xrayMode}
        fallback={
          <>
      {/* Sculpted Net Pot Collar + Cocopeat Plug */}
      <mesh position={[0, 0.04, 0]} castShadow>
        <cylinderGeometry args={[0.115, 0.09, 0.09, 16]} />
        <meshStandardMaterial color="#1f2937" roughness={0.5} />
      </mesh>
      <mesh position={[0, 0.086, 0]}>
        <cylinderGeometry args={[0.095, 0.095, 0.015, 14]} />
        <meshStandardMaterial color="#5c4033" roughness={0.95} />
      </mesh>

      {style === 'vine_fruit' ? (
        <group>
          {/* Tapered Bamboo Support Stake */}
          <mesh position={[-0.04, heightFt * 0.56, 0]} castShadow>
            <cylinderGeometry args={[0.02, 0.028, heightFt * 1.18, 10]} />
            <meshStandardMaterial
              color="#a47148"
              roughness={0.75}
              transparent={xrayMode}
              opacity={opacity}
            />
          </mesh>
          {/* Central Green Vine Stem */}
          <mesh position={[0.01, heightFt * 0.45, 0.01]} castShadow>
            <cylinderGeometry args={[0.016, 0.024, heightFt * 0.9, 8]} />
            <meshStandardMaterial
              color="#1b4332"
              roughness={0.7}
              transparent={xrayMode}
              opacity={opacity}
            />
          </mesh>
          {/* Sculpted Curved Leaves Spiraling Up the Vine */}
          {Array.from({ length: 10 }).map((_, i) => {
            const ang = i * 1.9;
            const yPos = 0.16 + (i / 10) * heightFt * 0.72;
            return (
              <mesh
                key={i}
                geometry={broadLeaf}
                position={[0, yPos, 0]}
                rotation={[0.85, ang, 0]}
                scale={[0.8, 0.85, 0.85]}
                castShadow
              >
                <meshStandardMaterial
                  color={i % 2 === 0 ? '#2d6a4f' : '#40916c'}
                  roughness={0.48}
                  transparent={xrayMode}
                  opacity={opacity}
                />
              </mesh>
            );
          })}
          {/* Glossy Sculpted Fruits with Tiny Green Calyx Caps */}
          {[
            [0.14, heightFt * 0.48, 0.12],
            [-0.12, heightFt * 0.62, 0.12],
            [0.05, heightFt * 0.36, -0.14],
            [0.16, heightFt * 0.72, -0.04],
            [-0.11, heightFt * 0.44, -0.11],
          ].map(([fx, fy, fz], i) => (
            <group key={i} position={[fx, fy, fz]}>
              <mesh castShadow>
                <sphereGeometry args={[0.068, 16, 16]} />
                <meshPhysicalMaterial
                  color={color}
                  roughness={0.14}
                  clearcoat={0.8}
                  clearcoatRoughness={0.1}
                  transparent={xrayMode}
                  opacity={opacity}
                />
              </mesh>
              <mesh position={[0, 0.065, 0]}>
                <coneGeometry args={[0.032, 0.025, 5]} />
                <meshStandardMaterial color="#15803d" />
              </mesh>
            </group>
          ))}
        </group>
      ) : style === 'herb_bush' ? (
        /* Multi-Stem Herb Spray with Curved Pointed Leaves */
        <group position={[0, 0.08, 0]}>
          {Array.from({ length: 10 }).map((_, i) => {
            const ang = (i / 10) * Math.PI * 2 + (i % 2) * 0.2;
            const r = i < 4 ? 0.03 : 0.08;
            const h = i < 4 ? 0.24 : 0.16 + (i % 3) * 0.04;
            return (
              <group key={i} position={[Math.cos(ang) * r, 0, Math.sin(ang) * r]}>
                <mesh position={[0, h * 0.5, 0]} rotation={[0.18, -ang, 0]}>
                  <cylinderGeometry args={[0.008, 0.013, h, 6]} />
                  <meshStandardMaterial
                    color="#15803d"
                    transparent={xrayMode}
                    opacity={opacity}
                  />
                </mesh>
                <mesh
                  geometry={herbLeaf}
                  position={[0, h * 0.9, 0]}
                  rotation={[0.75, ang, 0]}
                  castShadow
                >
                  <meshStandardMaterial
                    color={i % 3 === 0 ? '#52b788' : color}
                    roughness={0.48}
                    transparent={xrayMode}
                    opacity={opacity}
                  />
                </mesh>
                <mesh
                  geometry={herbLeaf}
                  position={[0, h * 0.65, 0]}
                  rotation={[0.95, ang + 2.2, 0]}
                  scale={[0.8, 0.8, 0.8]}
                  castShadow
                >
                  <meshStandardMaterial
                    color="#40916c"
                    roughness={0.5}
                    transparent={xrayMode}
                    opacity={opacity}
                  />
                </mesh>
              </group>
            );
          })}
        </group>
      ) : style === 'upright_stalk' ? (
        <group position={[0, 0.08, 0]}>
          {Array.from({ length: 8 }).map((_, i) => {
            const ang = (i / 8) * Math.PI * 2;
            const r = i === 0 ? 0 : 0.055;
            return (
              <mesh
                key={i}
                position={[
                  Math.cos(ang) * r,
                  heightFt * 0.44,
                  Math.sin(ang) * r,
                ]}
                rotation={[Math.sin(ang) * 0.18, 0, -Math.cos(ang) * 0.18]}
                castShadow
              >
                <cylinderGeometry args={[0.016, 0.036, heightFt * 0.9, 10]} />
                <meshStandardMaterial
                  color={i % 2 === 0 ? color : '#84cc16'}
                  roughness={0.42}
                  transparent={xrayMode}
                  opacity={opacity}
                />
              </mesh>
            );
          })}
        </group>
      ) : (
        /* Lush 2-Tier Curved Leafy Rosette (Palak / Lettuce / Sarson) */
        <group position={[0, 0.09, 0]}>
          {/* Outer broad arched leaves */}
          {Array.from({ length: 8 }).map((_, i) => {
            const ang = (i / 8) * Math.PI * 2;
            return (
              <mesh
                key={`outer-${i}`}
                geometry={broadLeaf}
                position={[0, 0.02, 0]}
                rotation={[0.92, ang, 0]}
                scale={[1.05, 1.05, 1.0]}
                castShadow
              >
                <meshStandardMaterial
                  color={color}
                  roughness={0.46}
                  transparent={xrayMode}
                  opacity={opacity}
                />
              </mesh>
            );
          })}
          {/* Inner fresh upright lime-green leaves */}
          {Array.from({ length: 5 }).map((_, i) => {
            const ang = (i / 5) * Math.PI * 2 + 0.35;
            return (
              <mesh
                key={`inner-${i}`}
                geometry={broadLeaf}
                position={[0, 0.05, 0]}
                rotation={[0.52, ang, 0]}
                scale={[0.72, 0.78, 0.8]}
                castShadow
              >
                <meshStandardMaterial
                  color="#74c69d"
                  roughness={0.42}
                  transparent={xrayMode}
                  opacity={opacity}
                />
              </mesh>
            );
          })}
        </group>
      )}
          </>
        }
      />
    </group>
  );
}

/** Sculpted AC Outdoor Condenser with louvered side intake, protective rings & spinning fan */
export function SculptedAcUnit({
  obs,
  cx,
  cz,
  w,
  d,
  showHeatCone,
  onInspect,
}: {
  obs: Obstruction;
  cx: number;
  cz: number;
  w: number;
  d: number;
  showHeatCone: boolean;
  onInspect: (item: InspectedItem) => void;
}) {
  const fanRef = useRef<THREE.Group | null>(null);

  useFrame((_, delta) => {
    if (fanRef.current) {
      fanRef.current.rotation.z -= delta * 7.5;
    }
  });

  const fanRadius = Math.min(w, 1.35) * 0.37;

  return (
    <group
      position={[cx, 0.92, cz]}
      onClick={(e) => {
        e.stopPropagation();
        onInspect({
          kind: 'obstacle',
          title: obs.label,
          subtitle: 'AC Outdoor Condenser · Hazard Keep-Out',
          stats: [
            { label: 'Keep-Out Depth', value: '2.0 ft front' },
            { label: 'Rule', value: 'No leafy crops in hot exhaust' },
          ],
          note: 'Hot exhaust air dehydrates hydroponic leaves and raises reservoir water temperature.',
        });
      }}
    >
      {/* Anti-Vibration Rubber Mounting Feet */}
      <GlbSlot
        slot="ac_unit"
        targetSize={[w, 1.75, d]}
        xrayMode={false}
        fallback={
          <>
      {[-w * 0.34, w * 0.34].map((fx) => (
        <RoundedBox
          key={fx}
          args={[0.16, 0.12, d * 0.86]}
          radius={0.02}
          position={[fx, -0.86, 0]}
        >
          <meshStandardMaterial color="#334155" roughness={0.75} />
        </RoundedBox>
      ))}

      {/* Main Powder-Coated Casing */}
      <RoundedBox args={[w, 1.64, d]} radius={0.07} castShadow receiveShadow>
        <meshPhysicalMaterial
          color="#f7f4ee"
          roughness={0.35}
          clearcoat={0.25}
        />
      </RoundedBox>

      {/* Top Service Lid Seam */}
      <RoundedBox
        args={[w + 0.02, 0.06, d + 0.02]}
        radius={0.02}
        position={[0, 0.8, 0]}
      >
        <meshStandardMaterial color="#e8e3d9" roughness={0.45} />
      </RoundedBox>

      {/* Recessed Fan Shroud */}
      <mesh position={[0, 0.04, d / 2 + 0.012]}>
        <circleGeometry args={[fanRadius, 32]} />
        <meshStandardMaterial color="#1e293b" roughness={0.8} />
      </mesh>

      {/* Spinning 4-Blade Fan */}
      <group ref={fanRef} position={[0, 0.04, d / 2 + 0.025]}>
        {[0, Math.PI / 2].map((rot) => (
          <mesh key={rot} rotation={[0, 0, rot]}>
            <boxGeometry args={[fanRadius * 1.7, 0.11, 0.02]} />
            <meshStandardMaterial color="#64748b" roughness={0.35} />
          </mesh>
        ))}
        <mesh>
          <circleGeometry args={[0.09, 16]} />
          <meshStandardMaterial color="#475569" />
        </mesh>
      </group>

      {/* Concentric Protective Wire Grille Rings */}
      {[0.45, 0.72, 0.98].map((frac) => (
        <mesh key={frac} position={[0, 0.04, d / 2 + 0.038]}>
          <ringGeometry args={[fanRadius * frac - 0.012, fanRadius * frac, 32]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.5} roughness={0.3} />
        </mesh>
      ))}

      {/* Side Copper Refrigerant Pipes */}
      {[-0.18, -0.32].map((py) => (
        <mesh
          key={py}
          position={[w / 2 + 0.04, py, -d * 0.2]}
          rotation={[0, 0, Math.PI / 2]}
        >
          <cylinderGeometry args={[0.025, 0.025, 0.12, 10]} />
          <meshStandardMaterial color="#b87333" metalness={0.75} roughness={0.3} />
        </mesh>
      ))}
          </>
        }
      />

      {/* Translucent Red Hot-Exhaust Cone */}
      {showHeatCone && (
        <mesh
          position={[0, 0.04, d / 2 + 1.0]}
          rotation={[Math.PI / 2, 0, 0]}
        >
          <cylinderGeometry args={[0.3, 0.75, 1.9, 24, 1, true]} />
          <meshBasicMaterial
            color="#f43f5e"
            transparent
            opacity={0.14}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
      )}
    </group>
  );
}

/** Crisp architectural CAD dimension callouts on the balcony plinth (pure WebGL, zero React DOM errors) */
export function CadDimensionLines({
  length,
  width,
  xrayMode,
}: {
  length: number;
  width: number;
  xrayMode: boolean;
}) {
  const lineColor = xrayMode ? '#10b981' : '#8c7260';
  const textColor = xrayMode ? '#34d399' : '#6b5344';
  const y = -0.34;
  const offset = 0.65;

  return (
    <group>
      {/* Front Length Dimension Line */}
      <Line
        points={[
          [0, y, width + offset],
          [length, y, width + offset],
        ]}
        color={lineColor}
        lineWidth={1.2}
      />
      <Line
        points={[
          [0, y, width + offset - 0.14],
          [0, y, width + offset + 0.14],
        ]}
        color={lineColor}
        lineWidth={1.2}
      />
      <Line
        points={[
          [length, y, width + offset - 0.14],
          [length, y, width + offset + 0.14],
        ]}
        color={lineColor}
        lineWidth={1.2}
      />
      <Text
        position={[length / 2, y + 0.02, width + offset + 0.34]}
        rotation={[-Math.PI / 2, 0, 0]}
        fontSize={0.28}
        color={textColor}
        anchorX="center"
        anchorY="middle"
      >
        {`${length.toFixed(1)} ft`}
      </Text>

      {/* Right Width Dimension Line */}
      <Line
        points={[
          [length + offset, y, 0],
          [length + offset, y, width],
        ]}
        color={lineColor}
        lineWidth={1.2}
      />
      <Line
        points={[
          [length + offset - 0.14, y, 0],
          [length + offset + 0.14, y, 0],
        ]}
        color={lineColor}
        lineWidth={1.2}
      />
      <Line
        points={[
          [length + offset - 0.14, y, width],
          [length + offset + 0.14, y, width],
        ]}
        color={lineColor}
        lineWidth={1.2}
      />
      <Text
        position={[length + offset + 0.36, y + 0.02, width / 2]}
        rotation={[-Math.PI / 2, 0, Math.PI / 2]}
        fontSize={0.28}
        color={textColor}
        anchorX="center"
        anchorY="middle"
      >
        {`${width.toFixed(1)} ft`}
      </Text>
    </group>
  );
}
