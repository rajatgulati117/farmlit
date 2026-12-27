/**
 * The 16-crop knowledge base. Raj approved this list on 2026-12-27.
 *
 * Yields and prices are conservative PLANNING ESTIMATES for a home balcony, not
 * measurements: yields assume an established plant with adequate light, averaged
 * over its replanting cycle, and prices approximate Indian metro retail. Both
 * vary by city and season, so present results built on them as estimates.
 *
 * Prices: median of the ordinary BigBasket (fresho!) listings found on
 * 2026-12-27, per kg, rounded to 5. Hydroponic, organic and pre-cut packs are
 * left out because they cost far more than what most homes buy. Some pages
 * were saved copies from October 2026. Pages read, under bigbasket.com:
 * /pc/fruits-vegetables/fresh-vegetables/ and its leafy-vegetables/ page,
 * /pc/fruits-vegetables/exotic-fruits-veggies/, /pb/fresho/herbs-seasonings/,
 * /pb/fresho/exotic-vegetables/, /ss/lettuce/, /ss/coriander/, and the
 * strawberry product pages.
 */
import type { CropSpec } from '@/types/contracts';

export const CROP_IDS = [
  'palak', 'methi', 'lettuce', 'bok_choy', 'sarson', 'chaulai',
  'dhaniya', 'pudina', 'basil', 'spring_onion',
  'cherry_tomato', 'green_chilli', 'cucumber', 'strawberry', 'brinjal', 'capsicum',
] as const;
export type CropId = (typeof CROP_IDS)[number];

/** Crops in one group can share a tank: their EC and pH ranges all meet. */
export type FeedGroup = 'mild' | 'medium' | 'strong';

/** Facts the shared CropSpec has no field for. */
export interface CropExtras {
  /** Spoken and written names, any script. Matched after folding. */
  aliases: string[];
  /** What one gaddi (bunch) weighs */
  bunchGrams?: number;
  /** What one piece weighs */
  pieceGrams?: number;
  /** Typical grams per person per week, used only when a household is unsure */
  typicalWeeklyGramsPerPerson: number;
  /** Cut-and-come-again, single harvest then resow, or continuous fruit picking */
  harvestStyle: 'regrow' | 'resow' | 'picking';
  feedGroup: FeedGroup;
}

type Row = Omit<CropSpec, 'id'> & CropExtras;

const DATA: Record<CropId, Row> = {
  // --- leafy greens (NFT / shallow DWC) ---
  palak: {
    name: 'Spinach (Palak)', hindiName: 'पालक', category: 'leafy_green',
    sunlightNeeded: 'partial', recommendedSystem: 'nft', daysToFirstHarvest: 35,
    yieldGramsPerPodPerMonth: 120, avgMarketPriceInrPerKg: 145,
    ecRange: [1.6, 2.2], phRange: [5.8, 6.5], spacingCm: 15,
    visual: { colorHex: '#15803d', canopyHeightCm: 22, style: 'leafy_rosette' },
    aliases: ['palak', 'paalak', 'spinach', 'पालक'],
    bunchGrams: 250, typicalWeeklyGramsPerPerson: 125, harvestStyle: 'regrow', feedGroup: 'medium',
  },
  methi: {
    name: 'Fenugreek (Methi)', hindiName: 'मेथी', category: 'leafy_green',
    sunlightNeeded: 'partial', recommendedSystem: 'dwc', daysToFirstHarvest: 28,
    yieldGramsPerPodPerMonth: 70, avgMarketPriceInrPerKg: 120,
    ecRange: [1.4, 2.0], phRange: [6.0, 6.8], spacingCm: 12,
    visual: { colorHex: '#4d7c0f', canopyHeightCm: 20, style: 'herb_bush' },
    aliases: ['methi', 'fenugreek', 'fresh methi', 'methi leaves', 'मेथी'],
    bunchGrams: 250, typicalWeeklyGramsPerPerson: 60, harvestStyle: 'resow', feedGroup: 'mild',
  },
  lettuce: {
    name: 'Butterhead Lettuce', hindiName: 'सलाद पत्ता', category: 'leafy_green',
    sunlightNeeded: 'partial', recommendedSystem: 'nft', daysToFirstHarvest: 42,
    yieldGramsPerPodPerMonth: 130, avgMarketPriceInrPerKg: 120,
    ecRange: [1.0, 1.6], phRange: [5.6, 6.2], spacingCm: 18,
    visual: { colorHex: '#4ade80', canopyHeightCm: 16, style: 'leafy_rosette' },
    aliases: ['lettuce', 'salad patta', 'salad leaves', 'iceberg', 'सलाद पत्ता', 'लेट्यूस', 'लेतूस'],
    pieceGrams: 200, typicalWeeklyGramsPerPerson: 50, harvestStyle: 'resow', feedGroup: 'mild',
  },
  bok_choy: {
    name: 'Bok Choy', hindiName: 'बोक चॉय', category: 'leafy_green',
    sunlightNeeded: 'partial', recommendedSystem: 'nft', daysToFirstHarvest: 40,
    yieldGramsPerPodPerMonth: 140, avgMarketPriceInrPerKg: 145,
    ecRange: [1.5, 2.2], phRange: [6.0, 6.8], spacingCm: 18,
    visual: { colorHex: '#65a30d', canopyHeightCm: 24, style: 'upright_stalk' },
    aliases: ['bok choy', 'pak choi', 'bokchoy', 'pakchoi', 'बोक चॉय'],
    pieceGrams: 150, typicalWeeklyGramsPerPerson: 40, harvestStyle: 'resow', feedGroup: 'medium',
  },
  sarson: {
    name: 'Mustard Greens (Sarson)', hindiName: 'सरसों का साग', category: 'leafy_green',
    sunlightNeeded: 'partial', recommendedSystem: 'nft', daysToFirstHarvest: 35,
    yieldGramsPerPodPerMonth: 120, avgMarketPriceInrPerKg: 75,
    ecRange: [1.4, 2.2], phRange: [6.0, 6.8], spacingCm: 18,
    visual: { colorHex: '#3f6212', canopyHeightCm: 30, style: 'leafy_rosette' },
    aliases: ['sarson', 'sarson ka saag', 'sarson saag', 'mustard greens', 'saag', 'सरसों', 'सरसों का साग', 'साग'],
    bunchGrams: 300, typicalWeeklyGramsPerPerson: 60, harvestStyle: 'regrow', feedGroup: 'medium',
  },
  chaulai: {
    name: 'Amaranth (Chaulai)', hindiName: 'चौलाई', category: 'leafy_green',
    sunlightNeeded: 'full', recommendedSystem: 'nft', daysToFirstHarvest: 30,
    yieldGramsPerPodPerMonth: 100, avgMarketPriceInrPerKg: 130,
    ecRange: [1.8, 2.2], phRange: [5.8, 6.5], spacingCm: 15,
    visual: { colorHex: '#166534', canopyHeightCm: 28, style: 'leafy_rosette' },
    aliases: ['chaulai', 'chawlai', 'cholai', 'chaulai saag', 'amaranth', 'amaranthus', 'amaranth leaves', 'lal saag', 'laal saag', 'thotakura', 'चौलाई', 'चौलाई का साग', 'लाल साग'],
    bunchGrams: 250, typicalWeeklyGramsPerPerson: 60, harvestStyle: 'regrow', feedGroup: 'medium',
  },

  // --- daily herbs (vertical tower) ---
  dhaniya: {
    name: 'Coriander (Dhaniya)', hindiName: 'धनिया', category: 'herb',
    sunlightNeeded: 'partial', recommendedSystem: 'vertical_tower', daysToFirstHarvest: 40,
    yieldGramsPerPodPerMonth: 50, avgMarketPriceInrPerKg: 170,
    ecRange: [1.2, 1.8], phRange: [5.8, 6.5], spacingCm: 12,
    visual: { colorHex: '#22c55e', canopyHeightCm: 18, style: 'herb_bush' },
    aliases: ['dhaniya', 'dhania', 'dhaniya patta', 'hara dhaniya', 'coriander', 'coriander leaves', 'cilantro', 'kothmir', 'धनिया', 'हरा धनिया', 'धनिया पत्ता'],
    bunchGrams: 100, typicalWeeklyGramsPerPerson: 40, harvestStyle: 'resow', feedGroup: 'mild',
  },
  pudina: {
    name: 'Mint (Pudina)', hindiName: 'पुदीना', category: 'herb',
    sunlightNeeded: 'partial', recommendedSystem: 'vertical_tower', daysToFirstHarvest: 35,
    yieldGramsPerPodPerMonth: 90, avgMarketPriceInrPerKg: 160,
    ecRange: [1.6, 2.2], phRange: [5.8, 6.5], spacingCm: 15,
    visual: { colorHex: '#10b981', canopyHeightCm: 20, style: 'herb_bush' },
    aliases: ['pudina', 'pudhina', 'mint', 'mint leaves', 'पुदीना'],
    bunchGrams: 100, typicalWeeklyGramsPerPerson: 25, harvestStyle: 'regrow', feedGroup: 'medium',
  },
  basil: {
    name: 'Sweet Basil', hindiName: 'बेसिल', category: 'herb',
    sunlightNeeded: 'full', recommendedSystem: 'vertical_tower', daysToFirstHarvest: 35,
    yieldGramsPerPodPerMonth: 80, avgMarketPriceInrPerKg: 170,
    ecRange: [1.2, 1.8], phRange: [5.8, 6.4], spacingCm: 15,
    visual: { colorHex: '#16a34a', canopyHeightCm: 24, style: 'herb_bush' },
    aliases: ['basil', 'sweet basil', 'italian basil', 'basil leaves', 'बेसिल'],
    bunchGrams: 50, typicalWeeklyGramsPerPerson: 10, harvestStyle: 'regrow', feedGroup: 'mild',
  },
  spring_onion: {
    name: 'Spring Onion', hindiName: 'हरा प्याज़', category: 'herb',
    sunlightNeeded: 'partial', recommendedSystem: 'vertical_tower', daysToFirstHarvest: 45,
    yieldGramsPerPodPerMonth: 60, avgMarketPriceInrPerKg: 140,
    ecRange: [1.4, 1.8], phRange: [6.0, 6.7], spacingCm: 10,
    visual: { colorHex: '#86efac', canopyHeightCm: 30, style: 'upright_stalk' },
    aliases: ['spring onion', 'spring onions', 'hara pyaz', 'hara pyaaz', 'scallion', 'green onion', 'हरा प्याज', 'हरी प्याज'],
    bunchGrams: 150, typicalWeeklyGramsPerPerson: 35, harvestStyle: 'regrow', feedGroup: 'mild',
  },

  // --- fruiting (Dutch bucket / deep DWC) ---
  cherry_tomato: {
    name: 'Cherry Tomato', hindiName: 'चेरी टमाटर', category: 'fruiting',
    sunlightNeeded: 'full', recommendedSystem: 'dutch_bucket', daysToFirstHarvest: 75,
    yieldGramsPerPodPerMonth: 600, avgMarketPriceInrPerKg: 130,
    ecRange: [2.0, 3.0], phRange: [5.8, 6.3], spacingCm: 35,
    visual: { colorHex: '#ef4444', canopyHeightCm: 90, style: 'vine_fruit' },
    aliases: ['cherry tomato', 'cherry tomatoes', 'cherry tamatar', 'चेरी टमाटर'],
    pieceGrams: 15, typicalWeeklyGramsPerPerson: 75, harvestStyle: 'picking', feedGroup: 'strong',
  },
  green_chilli: {
    name: 'Green Chilli (Hari Mirch)', hindiName: 'हरी मिर्च', category: 'fruiting',
    sunlightNeeded: 'full', recommendedSystem: 'dutch_bucket', daysToFirstHarvest: 70,
    yieldGramsPerPodPerMonth: 200, avgMarketPriceInrPerKg: 110,
    ecRange: [1.8, 2.5], phRange: [5.8, 6.4], spacingCm: 30,
    visual: { colorHex: '#84cc16', canopyHeightCm: 50, style: 'vine_fruit' },
    aliases: ['green chilli', 'green chillies', 'green chili', 'hari mirch', 'hari mirchi', 'mirch', 'mirchi', 'chilli', 'chillies', 'हरी मिर्च', 'मिर्च', 'मिर्ची'],
    pieceGrams: 4, typicalWeeklyGramsPerPerson: 30, harvestStyle: 'picking', feedGroup: 'strong',
  },
  cucumber: {
    name: 'Micro-Cucumber', hindiName: 'खीरा', category: 'fruiting',
    sunlightNeeded: 'full', recommendedSystem: 'dutch_bucket', daysToFirstHarvest: 55,
    yieldGramsPerPodPerMonth: 1200, avgMarketPriceInrPerKg: 50,
    ecRange: [1.8, 2.5], phRange: [5.8, 6.2], spacingCm: 40,
    visual: { colorHex: '#4d7c0f', canopyHeightCm: 100, style: 'vine_fruit' },
    aliases: ['cucumber', 'cucumbers', 'kheera', 'khira', 'kakdi', 'खीरा', 'ककड़ी'],
    pieceGrams: 150, typicalWeeklyGramsPerPerson: 150, harvestStyle: 'picking', feedGroup: 'strong',
  },
  strawberry: {
    name: 'Strawberry', hindiName: 'स्ट्रॉबेरी', category: 'fruiting',
    sunlightNeeded: 'full', recommendedSystem: 'dutch_bucket', daysToFirstHarvest: 75,
    yieldGramsPerPodPerMonth: 90, avgMarketPriceInrPerKg: 725,
    ecRange: [1.2, 1.8], phRange: [5.5, 6.2], spacingCm: 25,
    visual: { colorHex: '#e11d48', canopyHeightCm: 20, style: 'vine_fruit' },
    aliases: ['strawberry', 'strawberries', 'स्ट्रॉबेरी'],
    pieceGrams: 15, typicalWeeklyGramsPerPerson: 40, harvestStyle: 'picking', feedGroup: 'mild',
  },
  brinjal: {
    name: 'Dwarf Brinjal', hindiName: 'बैंगन', category: 'fruiting',
    sunlightNeeded: 'full', recommendedSystem: 'dutch_bucket', daysToFirstHarvest: 75,
    yieldGramsPerPodPerMonth: 700, avgMarketPriceInrPerKg: 65,
    ecRange: [2.0, 2.8], phRange: [5.8, 6.4], spacingCm: 40,
    visual: { colorHex: '#6b21a8', canopyHeightCm: 60, style: 'vine_fruit' },
    aliases: ['brinjal', 'brinjals', 'baingan', 'baigan', 'eggplant', 'aubergine', 'बैंगन'],
    pieceGrams: 100, typicalWeeklyGramsPerPerson: 100, harvestStyle: 'picking', feedGroup: 'strong',
  },
  capsicum: {
    name: 'Capsicum (Shimla Mirch)', hindiName: 'शिमला मिर्च', category: 'fruiting',
    sunlightNeeded: 'full', recommendedSystem: 'dutch_bucket', daysToFirstHarvest: 75,
    yieldGramsPerPodPerMonth: 400, avgMarketPriceInrPerKg: 70,
    ecRange: [1.8, 2.2], phRange: [6.0, 6.5], spacingCm: 40,
    visual: { colorHex: '#16a34a', canopyHeightCm: 60, style: 'vine_fruit' },
    aliases: ['capsicum', 'shimla mirch', 'bell pepper', 'bell peppers', 'शिमला मिर्च', 'कैप्सिकम'],
    pieceGrams: 150, typicalWeeklyGramsPerPerson: 60, harvestStyle: 'picking', feedGroup: 'strong',
  },
};

const EXTRA_KEYS = ['aliases', 'bunchGrams', 'pieceGrams', 'typicalWeeklyGramsPerPerson', 'harvestStyle', 'feedGroup'];

/** Same shape as MOCK_CROPS, so it drops straight into the store. */
export const CROPS = Object.fromEntries(
  CROP_IDS.map((id) => [
    id,
    { id, ...Object.fromEntries(Object.entries(DATA[id]).filter(([key]) => !EXTRA_KEYS.includes(key))) },
  ]),
) as unknown as Record<CropId, CropSpec>;

export const CROP_LIST: CropSpec[] = CROP_IDS.map((id) => CROPS[id]);
export const CROP_EXTRAS: Record<CropId, CropExtras> = DATA;

export const isCropId = (value: unknown): value is CropId =>
  typeof value === 'string' && (CROP_IDS as readonly string[]).includes(value);
