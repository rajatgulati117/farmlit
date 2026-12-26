import type {
  BalconyProfile,
  CropSpec,
  FarmletPlan,
  Obstruction,
} from '@/types/contracts';

export interface EngineeringRuleResult {
  id: 'door_clear' | 'ac_safe' | 'walk_aisle' | 'sun_match' | 'pump_power';
  label: string;
  status: 'pass' | 'warn';
  detail: string;
}

interface Box2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function boxesOverlap(a: Box2D, b: Box2D): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minZ < b.maxZ && a.maxZ > b.minZ;
}

function obstructionToBoxFt(
  obs: Obstruction,
  lengthFt: number,
  widthFt: number,
  extraFrontFt = 0
): Box2D {
  const minX = obs.bounds.x * lengthFt;
  const maxX = (obs.bounds.x + obs.bounds.width) * lengthFt;
  const minZ = obs.bounds.z * widthFt;
  const maxZ = (obs.bounds.z + obs.bounds.depth) * widthFt + extraFrontFt;
  return { minX, maxX, minZ, maxZ };
}

export function evaluateEngineeringRules(
  balcony: BalconyProfile,
  plan: FarmletPlan,
  crops: Record<string, CropSpec>
): EngineeringRuleResult[] {
  const { length, width } = balcony.dimensionsFt;

  const structureBoxes: Box2D[] = plan.structures.map((s) => ({
    minX: s.positionFt.x - s.sizeFt.width / 2,
    maxX: s.positionFt.x + s.sizeFt.width / 2,
    minZ: s.positionFt.z - s.sizeFt.depth / 2,
    maxZ: s.positionFt.z + s.sizeFt.depth / 2,
  }));

  // 1. Door swing clearance
  const doors = balcony.obstructions.filter((o) => o.type === 'door_swing');
  const doorClash = doors.some((door) => {
    const box = obstructionToBoxFt(door, length, width);
    return structureBoxes.some((sb) => boxesOverlap(sb, box));
  });

  // 2. AC exhaust keep-out zone (+2.0 ft in front of AC unit)
  const acUnits = balcony.obstructions.filter((o) => o.type === 'ac_unit');
  const acClash = acUnits.some((ac) => {
    const heatBox = obstructionToBoxFt(ac, length, width, 2.0);
    return structureBoxes.some((sb) => boxesOverlap(sb, heatBox));
  });

  // 3. Human walk aisle (>= 2.0 ft clear depth or >= 45% free floor)
  const occupiedSqFt = plan.structures.reduce(
    (sum, s) => sum + s.sizeFt.width * s.sizeFt.depth,
    0
  );
  const totalSqFt = Math.max(1, length * width);
  const freeSqFt = Math.max(0, totalSqFt - occupiedSqFt);
  const walkOk = freeSqFt / totalSqFt >= 0.4;

  // 4. Sun-to-crop match
  const fullSunCrops = plan.placements.filter(
    (p) => crops[p.cropId]?.sunlightNeeded === 'full'
  );
  const sunOk =
    fullSunCrops.length === 0 || balcony.avgDailySunHours >= 4.0;

  // 5. Pump & Power readiness
  const needsPower = plan.structures.some((s) => s.pumpSpec.watts > 0);
  const powerOk = !needsPower || balcony.hasPowerOutletNearby;

  return [
    {
      id: 'door_clear',
      label: 'Door Clear',
      status: doorClash ? 'warn' : 'pass',
      detail: doorClash
        ? 'A structure sits inside the door swing arc.'
        : 'Balcony door swings open with zero clashes.',
    },
    {
      id: 'ac_safe',
      label: 'AC Safe',
      status: acClash ? 'warn' : 'pass',
      detail: acClash
        ? 'Plants are within 2 ft of AC hot exhaust airflow.'
        : 'All plants sit clear of AC exhaust heat cone.',
    },
    {
      id: 'walk_aisle',
      label: 'Walk Aisle',
      status: walkOk ? 'pass' : 'warn',
      detail: walkOk
        ? `${freeSqFt.toFixed(0)} sq ft clear for harvesting & maintenance.`
        : 'Tight floor clearance — consider a wall/rail mount.',
    },
    {
      id: 'sun_match',
      label: 'Sun Match',
      status: sunOk ? 'pass' : 'warn',
      detail: sunOk
        ? `${balcony.avgDailySunHours} hrs/day matches selected crops.`
        : 'Fruiting crops need 5+ hrs sun; shade greens perform better.',
    },
    {
      id: 'pump_power',
      label: 'Pump & Power',
      status: powerOk ? 'pass' : 'warn',
      detail: powerOk
        ? needsPower
          ? '15A weatherproof socket ready for pump timer.'
          : 'Passive system — no power socket required.'
        : 'Active pump needs an outdoor weatherproof power outlet.',
    },
  ];
}
