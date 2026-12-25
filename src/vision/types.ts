import type { BalconyProfile, CompassDirection } from '@/types/contracts';

/** Approved additions, kept here until `contracts.ts` has them (see SYNC_LOG.md). */
export interface MountZone {
  id: string;
  kind: 'railing' | 'wall';
  startFt: { x: number; y: number; z: number };
  endFt: { x: number; y: number; z: number };
}
export type ShadeLevel = 'open' | 'partial' | 'heavy';

export interface ScannedBalcony extends BalconyProfile {
  mountZones: MountZone[];
  shadeLevel: ShadeLevel;
  location?: { lat: number; lon: number };
  sunSource: 'open_meteo' | 'fallback';
  dimensionConfidence: 'measured' | 'estimated';
}

export interface BalconyMetadata {
  /** The direction you face when standing at the door looking out */
  compassDirection: CompassDirection;
  /** Something of known size in the photo, such as "A4 sheet" or "1 ft floor tiles" */
  scaleAnchor?: string;
  location?: { lat: number; lon: number };
  /** Tape-measured sizes always beat what the photo suggests */
  measuredFt?: Partial<BalconyProfile['dimensionsFt']>;
  hasPowerOutletNearby?: boolean;
}
