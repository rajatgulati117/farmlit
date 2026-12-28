export type SunExposure = 'full' | 'partial' | 'low';
export type CompassDirection = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW';
export type HydroSystemType = 'dwc' | 'vertical_tower' | 'nft' | 'dutch_bucket';
export type CropCategory = 'leafy_green' | 'herb' | 'fruiting';
export type FrequencyType = 'daily' | 'few_times_week' | 'weekly' | 'occasional';
export type LanguagePreference = 'en' | 'hi' | 'hinglish';
export type VoiceLanguage =
  | LanguagePreference
  | 'bn'
  | 'ta'
  | 'te'
  | 'mr'
  | 'gu'
  | 'kn'
  | 'ml'
  | 'pa'
  | 'or';

export interface SunZone {
  id: string;
  label: string;
  exposure: SunExposure;
  estimatedSunHours: number;
  /** Normalized 0..1 bounds within balcony floor */
  bounds: { x: number; z: number; width: number; depth: number };
}

export type ShadeLevel = 'open' | 'partial' | 'heavy';

/** Coordinate convention: origin = floor corner; x along length, y up, z along width; positionFt = centre of footprint at its base. */
export interface Vec3Ft {
  x: number;
  y: number;
  z: number;
}

export interface MountZone {
  id: string;
  kind: 'railing' | 'wall';
  startFt: Vec3Ft;
  endFt: Vec3Ft;
}

export interface Obstruction {
  type: 'ac_unit' | 'door_swing' | 'drain' | 'railing' | 'pillar' | 'grill' | 'pigeon_net' | 'ledge' | 'protrusion' | 'other';
  label: string;
  bounds: { x: number; z: number; width: number; depth: number };
  /** Feet above floor; omitted means floor-standing. Overhead >= 6.5 ft leaves floor usable. */
  heightFt?: { from: number; to: number };
}

export interface BalconyProfile {
  id: string;
  dimensionsFt: {
    length: number;
    width: number;
    height: number;
  };
  usableAreaSqFt: number;
  compassDirection: CompassDirection;
  avgDailySunHours: number;
  hasOverhang: boolean;
  hasRailingMount: boolean;
  hasPowerOutletNearby: boolean;
  sunZones: SunZone[];
  obstructions: Obstruction[];
  notes: string[];
  mountZones?: MountZone[];
  shadeLevel?: ShadeLevel;
  location?: { lat: number; lon: number };
  sunSource?: 'open_meteo' | 'fallback';
  dimensionConfidence?: 'measured' | 'estimated';
}

export interface ProduceConsumptionItem {
  /** null for household produce we cannot grow in a balcony hydro setup (e.g., aloo, pyaaz) */
  cropId: string | null;
  cropName: string;
  frequency: FrequencyType;
  /** Approximate weekly household consumption in grams */
  weeklyGrams: number;
  /** Current approximate spend in INR per week */
  weeklySpendInr?: number;
  spokenQuantity?: string;
  source?: 'voice' | 'bill' | 'manual';
}

export interface HouseholdConsumeProfile {
  householdSize: number;
  preferredLanguage: LanguagePreference;
  experienceLevel: 'beginner' | 'diy_comfortable' | 'experienced';
  monthlyBudgetCapInr: number;
  items: ProduceConsumptionItem[];
  interviewComplete: boolean;
  transcriptSummary?: string;
  wantsToGrow?: string[];
  doesNotWant?: string[];
  caretaker?: string;
  careMinutesPerDay?: number;
}

export interface InterviewUpdate {
  sessionId: string;
  turn: number;
  userTranscript: string;
  assistantText: string;
  profile: Partial<HouseholdConsumeProfile>;
  changedFields: (keyof HouseholdConsumeProfile)[];
  interviewComplete: boolean;
}

export interface CropSpec {
  id: string;
  name: string;
  hindiName: string;
  category: CropCategory;
  sunlightNeeded: SunExposure;
  recommendedSystem: HydroSystemType;
  daysToFirstHarvest: number;
  yieldGramsPerPodPerMonth: number;
  avgMarketPriceInrPerKg: number;
  ecRange: [number, number];
  phRange: [number, number];
  spacingCm: number;
  visual: {
    colorHex: string;
    canopyHeightCm: number;
    style: 'leafy_rosette' | 'herb_bush' | 'vine_fruit' | 'upright_stalk';
  };
}

export interface PlantPlacement3D {
  podId: string;
  cropId: string;
  /** Coordinates in feet relative to balcony origin (0,0,0) */
  positionFt: { x: number; y: number; z: number };
  sunZoneId: string;
}

export interface CustomStructureSpec {
  tiers: number;
  /** Number of parallel/staggered channels within a single tier (e.g. 2 for double-row multi-tier NFT) */
  channelsPerTier: number;
  podsPerChannel: number;
  tierSpacingFt: number;
  layoutStyle:
    | 'single_row'
    | 'double_row_staggered'
    | 'a_frame'
    | 'vertical_tower'
    | 'dwc_crate'
    | 'dutch_bucket';
  notes?: string;
}

export interface NutrientZone {
  id: string;
  label: string;
  feedGroup: 'mild' | 'medium' | 'heavy';
  ecRange: [number, number];
  phRange: [number, number];
  reservoirLiters: number;
  cropIds: string[];
  rationale: string;
}

export interface ReasoningStep {
  stage:
    | 'volume_map'
    | 'agronomy_rag'
    | 'nutrient_zones'
    | 'structure_synthesis'
    | 'fit_validation';
  title: string;
  summary: string;
}

export interface AgronomyKbEntry {
  id: string;
  topic:
    | 'nutrient_zone'
    | 'system_architecture'
    | 'crop_density'
    | 'indian_climate'
    | 'diagnostic_protocol';
  title: string;
  tags: string[];
  content: string;
  structured_specs: Record<string, unknown>;
}

export interface HydroStructure3D {
  id: string;
  systemType: HydroSystemType;
  label: string;
  positionFt: { x: number; y: number; z: number };
  sizeFt: { width: number; height: number; depth: number };
  /** 90 when rotated along a side wall */
  rotationYDeg?: 0 | 90;
  podCount: number;
  reservoirLiters: number;
  /** Links this structure to a closed-loop NutrientZone */
  nutrientZoneId?: string;
  /** Bespoke generative parameters (tiers, channels per tier, pitch) */
  customSpec?: CustomStructureSpec;
  pumpSpec: {
    modelLabel: string;
    gph: number;
    watts: number;
    timerSchedule: string;
  };
}

export interface BomItem {
  name: string;
  quantity: string;
  estimatedCostInr: number;
  category: 'structure' | 'plumbing_motor' | 'nutrients_media' | 'seeds';
}

export interface PlumbingLayout {
  reservoir: {
    positionFt: Vec3Ft;
    sizeFt: { width: number; height: number; depth: number };
    liters: number;
  };
  /** Absent for passive DWC crates */
  waterPump?: {
    positionFt: Vec3Ft;
    modelLabel: string;
    gph: number;
    watts: number;
    timerSchedule: string;
  };
  airPump?: {
    positionFt: Vec3Ft;
    modelLabel: string;
    litersPerMin: number;
    watts: number;
  };
  tubes: {
    id: string;
    role: 'supply' | 'return' | 'air';
    diameterMm: number;
    pathFt: Vec3Ft[];
  }[];
}

export interface FarmletPlan {
  id: 'budget_diy' | 'vertical_tower' | 'automated_nft';
  title: string;
  tagline: string;
  primarySystem: HydroSystemType;
  structures: HydroStructure3D[];
  placements: PlantPlacement3D[];
  bom: BomItem[];
  economics: {
    setupCostInr: number;
    monthlyElectricityAndNutrientInr: number;
    monthlyGrossSavingsInr: number;
    monthlyNetSavingsInr: number;
    annualNetSavingsInr: number;
    paybackWeeks: number;
  };
  /** Estimated % of household's target produce covered */
  coveragePercent: number;
  plumbing?: PlumbingLayout;
  warnings?: string[];
  careMinutesPerDay?: number;
  /** Closed-loop nutrient compatibility zones separated by EC/pH */
  nutrientZones?: NutrientZone[];
  /** 5-stage Agro-Engineer reasoning trace for UI transparency */
  reasoningSteps?: ReasoningStep[];
  /** Model ID used to synthesize this plan (e.g. GLM 5.3 via Token Factory) */
  modelUsed?: string;
  /** True when electricity/energy cost is treated as ₹0 */
  energyCostIgnored?: boolean;
  harvest?: {
    cropId: string;
    pods: number;
    monthlyGrams: number;
    usedGrams: number;
    monthlySavingsInr: number;
  }[];
}

export interface CareTask {
  id: string;
  week: number;
  day: number;
  title: string;
  category: 'setup' | 'nutrients' | 'water_ph_ec' | 'pruning' | 'harvest';
  instructions: string;
  /** Concise vernacular-friendly script for Bulbul TTS walkthrough */
  voiceScript: string;
  estimatedMinutes: number;
}

export interface CareSchedule {
  planId: FarmletPlan['id'];
  totalWeeks: number;
  tasks: CareTask[];
}

export interface LeafDiagnosis {
  cropId?: string;
  status: 'healthy' | 'nutrient_deficiency' | 'light_stress' | 'pest_or_rot' | 'unclear';
  summary: string;
  probableCause: string;
  immediateAction: string;
  voiceScript: string;
  /** VLM + RAG explainability metadata */
  confidenceLevel?: 'high' | 'medium' | 'low';
  observedMarkers?: string[];
  matchedProtocolTitle?: string;
  followUpQuestion?: string;
  followUpDays?: number;
}
