/** Grocery bills to consumption items, read by Sarvam Vision. */
import type { FrequencyType, HouseholdConsumeProfile } from '@/types/contracts';
import { extractDocument, type ImageInput, type JsonSchema } from '@/lib/sarvam';
import { findProduce, fold, toGrams, type Produce, type Unit } from '@/voice/lexicon';
import type { ConsumptionItem } from '@/voice/types';

const SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      description: 'Every line item on the bill',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Product name as printed, including any pack size' },
          pack_size: { type: 'string', description: 'Weight or size of one pack, such as "250 g", "1 bunch" or "2 pcs"' },
          count: { type: 'number', description: 'Number of packs bought; 1 if not shown' },
          line_total_inr: { type: 'number', description: 'Final price paid for this line, in rupees, after discount' },
        },
      },
    },
  },
};

export interface BillLine { name?: string | null; pack_size?: string | null; count?: number | null; line_total_inr?: number | null }

/** "Coriander powder" is not coriander. */
const PROCESSED = /\b(powder|masala|ketchup|sauce|chutney|seeds?|dana|dried|dry|frozen|chips|pickle|achar|paste|puree|juice|soup|oil|tel|tea|flakes|noodles|bread|soap|shampoo|candy|jam|shake|syrup)\b|पाउडर|मसाला|अचार|चटनी/;
const PACK = /(\d+(?:\.\d+)?)\s*(kg|kgs|g|gm|gms|gram|grams|bunch|bunches|gaddi|pc|pcs|piece|pieces|unit|units|किलो|ग्राम|गड्डी)(?=\s|$)/;
const UNIT_OF: Record<string, Unit> = {
  kg: 'kg', kgs: 'kg', किलो: 'kg', g: 'g', gm: 'g', gms: 'g', gram: 'g', grams: 'g', ग्राम: 'g',
  bunch: 'bunch', bunches: 'bunch', gaddi: 'bunch', गड्डी: 'bunch',
  pc: 'piece', pcs: 'piece', piece: 'piece', pieces: 'piece', unit: 'piece', units: 'piece',
};

function gramsOf(line: BillLine, produce: Produce): number | null {
  const match = PACK.exec(fold(line.pack_size ?? '')) ?? PACK.exec(fold(line.name ?? ''));
  const count = line.count && line.count > 0 && line.count <= 50 ? line.count : 1;
  if (!match) return null;
  return toGrams(Number(match[1]) * count, UNIT_OF[match[2]], produce);
}

/** `coversDays` is how long one shop like this lasts. */
export function billToItems(lines: BillLine[], coversDays = 7): ConsumptionItem[] {
  const perWeek = 7 / Math.max(1, coversDays);
  const frequency: FrequencyType = coversDays <= 1 ? 'daily' : coversDays <= 4 ? 'few_times_week' : coversDays <= 9 ? 'weekly' : 'occasional';
  const byKey = new Map<string, ConsumptionItem>();
  for (const line of lines) {
    if (!line.name || PROCESSED.test(fold(line.name))) continue;
    const produce = findProduce(line.name)[0]?.produce;
    const grams = produce && gramsOf(line, produce);
    if (!produce || !grams) continue;
    const spend = line.line_total_inr && line.line_total_inr > 0 ? line.line_total_inr * perWeek : 0;
    const existing = byKey.get(produce.key);
    byKey.set(produce.key, {
      cropId: produce.cropId as ConsumptionItem['cropId'],
      cropName: produce.name,
      frequency,
      weeklyGrams: Math.round((existing?.weeklyGrams ?? 0) + grams * perWeek),
      ...((spend || existing?.weeklySpendInr) && { weeklySpendInr: Math.round((existing?.weeklySpendInr ?? 0) + spend) }),
      source: 'bill',
    });
  }
  return [...byKey.values()];
}

/** Pass the returned items to `startInterview` to skip what the bill already answers. */
export async function analyzeGroceryBill(
  image: ImageInput, options: { coversDays?: number } = {},
): Promise<Partial<HouseholdConsumeProfile> & { items: ConsumptionItem[] }> {
  const { items } = await extractDocument<{ items?: BillLine[] | null }>(image, SCHEMA, {
    instructions: 'This is an Indian grocery bill or a Blinkit, Zepto or BigBasket order screenshot. List each product once. Skip delivery fees, taxes, tips and suggested products. Do not extract names, addresses or phone numbers.',
  });
  return { items: billToItems(items ?? [], options.coversDays) };
}
