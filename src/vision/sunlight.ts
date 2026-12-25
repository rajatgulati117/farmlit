/**
 * Direct sun on a covered balcony: solar geometry for the direction it faces,
 * scaled by how sunny the location really is (Open-Meteo, past year).
 *
 * It cannot see neighbouring buildings except through `shadeLevel`, and it
 * assumes light passes through the railing, so treat hours as estimates.
 */
import type { CompassDirection, SunExposure, SunZone } from '@/types/contracts';
import type { ShadeLevel } from './types';

const FACING: Record<CompassDirection, number> = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 };
const SHADE = { open: 1, partial: 0.75, heavy: 0.45 };
/** Used when there is no location or Open-Meteo is unreachable */
const DEFAULT_LATITUDE = 20;
const DEFAULT_SUNNY_SHARE = 0.7;
const PLANT_HEIGHT_FT = 1.5;
const RAD = Math.PI / 180;
/** Equinoxes and solstices, so the figure stands for the whole year */
const DAYS_OF_YEAR = [80, 172, 266, 355];

export interface SunInput {
  facing: CompassDirection;
  latitude?: number;
  heightFt: number;
  hasOverhang: boolean;
  shadeLevel: ShadeLevel;
  sunnyShare: number;
}

/** Yearly average hours of direct sun per day, `depthFt` in from the railing. */
export function directSunHours(depthFt: number, input: SunInput): number {
  const latitude = (input.latitude ?? DEFAULT_LATITUDE) * RAD;
  const facing = FACING[input.facing] * RAD;
  const STEP_HOURS = 0.25;
  let steps = 0;
  for (const day of DAYS_OF_YEAR) {
    const declination = -23.44 * RAD * Math.cos((2 * Math.PI * (day + 10)) / 365);
    for (let hour = 4; hour <= 20; hour += STEP_HOURS) {
      const angle = (hour - 12) * 15 * RAD;
      const sinElevation = Math.sin(latitude) * Math.sin(declination) + Math.cos(latitude) * Math.cos(declination) * Math.cos(angle);
      const elevation = Math.asin(sinElevation);
      if (elevation < 5 * RAD) continue; // too low and weak to count
      const azimuth = Math.PI + Math.atan2(
        Math.sin(angle),
        Math.cos(angle) * Math.sin(latitude) - Math.tan(declination) * Math.cos(latitude),
      );
      const towardsOpening = Math.cos(azimuth - facing);
      if (towardsOpening <= 0.05) continue; // behind the building
      const rise = (depthFt * Math.tan(elevation)) / towardsOpening;
      if (input.hasOverhang && PLANT_HEIGHT_FT + rise > input.heightFt) continue; // blocked by the slab above
      steps++;
    }
  }
  return ((steps * STEP_HOURS) / DAYS_OF_YEAR.length) * input.sunnyShare * SHADE[input.shadeLevel];
}

export const classifySun = (hours: number): SunExposure => (hours >= 6 ? 'full' : hours >= 3 ? 'partial' : 'low');

/** Three strips from the railing inwards. */
export function buildSunZones(widthFt: number, input: SunInput): SunZone[] {
  return [
    { id: 'zone-railing', name: 'Railing edge', from: 0.66, to: 1 },
    { id: 'zone-middle', name: 'Middle', from: 0.33, to: 0.66 },
    { id: 'zone-wall', name: 'Inner wall', from: 0, to: 0.33 },
  ].map(({ id, name, from, to }) => {
    const hours = Math.round(directSunHours((1 - (from + to) / 2) * widthFt, input) * 2) / 2;
    const exposure = classifySun(hours);
    return {
      id, exposure, estimatedSunHours: hours,
      label: `${name} (${{ full: 'Full Sun', partial: 'Partial Shade', low: 'Low Light' }[exposure]})`,
      bounds: { x: 0, z: from, width: 1, depth: Number((to - from).toFixed(2)) },
    };
  });
}

/** Share of daylight with direct sun over the past year. */
export async function fetchSunnyShare(
  location?: { lat: number; lon: number },
): Promise<{ sunnyShare: number; source: 'open_meteo' | 'fallback' }> {
  const fallback = { sunnyShare: DEFAULT_SUNNY_SHARE, source: 'fallback' as const };
  if (!location) return fallback;
  const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
  const query = new URLSearchParams({
    // One decimal is about 11 km: enough for weather, not enough to find a home.
    latitude: location.lat.toFixed(1), longitude: location.lon.toFixed(1),
    start_date: iso(372), end_date: iso(7), daily: 'sunshine_duration,daylight_duration', timezone: 'auto',
  });
  try {
    const response = await fetch(`https://archive-api.open-meteo.com/v1/archive?${query}`, { signal: AbortSignal.timeout(6_000) });
    if (!response.ok) throw new Error(`Open-Meteo returned ${response.status}`);
    const { daily } = (await response.json()) as { daily: { sunshine_duration: (number | null)[]; daylight_duration: (number | null)[] } };
    let sunshine = 0;
    let daylight = 0;
    daily.sunshine_duration.forEach((seconds, i) => {
      const possible = daily.daylight_duration[i];
      if (seconds === null || !possible) return;
      sunshine += seconds;
      daylight += possible;
    });
    return daylight ? { sunnyShare: Math.min(1, sunshine / daylight), source: 'open_meteo' } : fallback;
  } catch (error) {
    console.warn('[vision] using typical sunshine:', error);
    return fallback;
  }
}
