/**
 * The generative designer. SERVER ONLY. GLM 5.3 on Sarvam's Token Factory
 * proposes structures for one balcony; code then checks every one of them,
 * corrects what breaks a rule, and works out plants, cost and savings. The
 * model never supplies a number that reaches the family unchecked.
 *
 * 1 map the space, 2 look up plants and hardware, 3 group plants by feed,
 * 4 ask the model for structures, 5 check and correct them once.
 */
import { CROP_IDS, CROPS, isCropId, type CropId, type FeedGroup } from '@/data/crops';
import { chatJson, designerModels, hasSarvamKey, type ChatMessage, type JsonSchema } from '@/lib/sarvam';
import { fetchAgronomyKnowledge } from '@/lib/supabase/agronomy';
import type { BalconyProfile } from '@/types/contracts';
import { buildable, buildCustom, sizeOf, towerTiersFor, wallTiersFor, type CustomUnit } from './custom';
import { buildKit, buildTower, kitSizes, needsSocket, type KitType, type PlacedKit } from './kits';
import {
  createSpace, findSpot, nothingPlaced, round, usableFloorSqFt, withUnit, type Placed, type Space,
} from './layout';
import { designFarmlet, EQUALLY_FULL, isAboutAsFull, isLit, isWithinLimits, pack, pickFullest, podRunningCost, priced, readBrief, SCORE, SEED_PACKET_INR, setupCost, WORTHWHILE_MONTHS, write, type Brief, type Candidate } from './plans';
import { cropLine, retrieve } from './rag/retrieve';
import { TOWER, WALL } from './rag/hardware';
import type { DesignConstraints, DesignPriority, FarmletDesign, PlannedFarmlet, PlannerHousehold } from './types';

const SYSTEMS = ['nft_wall', 'tower', 'crate', 'bucket'] as const;
type System = (typeof SYSTEMS)[number];
const TYPE_OF: Record<System, KitType> = { nft_wall: 'rail', tower: 'tower', crate: 'crate', bucket: 'bucket' };
const NAME_OF: Record<KitType, string> = { rail: 'NFT wall', tower: 'tower', crate: 'crate', bucket: 'fruit bucket' };
const MAX_UNITS = 24;
const NOTES_TIMEOUT_MS = 1500, MAX_REASON_CHARS = 200, MAX_REASONS = 3;
/** The second model starts when the first fails, or has said nothing for this long. Both stop at the deadline. */
const SECOND_MODEL_AFTER_MS = 12_000, DEADLINE_MS = 32_000;

const PLACES = ['railing', 'house_wall', 'left_end', 'right_end'] as const;
type Place = (typeof PLACES)[number];

/** What the model decides. Exact positions are worked out in code, which is faster and never overlaps. */
export interface Proposal {
  system: System;
  tiers: number; channelsPerTier: number; podsPerChannel: number; tierSpacingFt: number;
  place: Place;
  feed: FeedGroup;
  crops: string[];
  /** Shown to the family only if this unit is built as asked */
  why: string;
}
interface Reply { designs: { structures: Proposal[] }[] }

const number: JsonSchema = { type: 'number' };
const list = (items: JsonSchema): JsonSchema => ({ type: 'array', items });
const structure: Record<keyof Proposal, JsonSchema> = {
  system: { type: 'string', enum: SYSTEMS },
  tiers: number, channelsPerTier: number, podsPerChannel: number, tierSpacingFt: number,
  place: { type: 'string', enum: PLACES },
  feed: { type: 'string', enum: ['mild', 'medium', 'strong'] },
  crops: list({ type: 'string' }), why: { type: 'string' },
};
const object = (properties: Record<string, JsonSchema>): JsonSchema =>
  ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const SCHEMA = object({ designs: list(object({ structures: list(object(structure)) })) });

const SYSTEM_PROMPT = `You design hydroponic gardens for Indian balconies. Invent structures for this one balcony and this one family. Give 2 designs that are really different from each other: for example one large wall, or shorter walls with a feed each, or a wall with fruit buckets, or towers with crates.

For each structure choose the system, its size, where it stands, its feed and its crops. Do not work out coordinates or check for overlaps. Code places each structure at the side you name, in the order you list them, and shrinks or drops what does not fit, so list the most important first.

Rules:
- One structure has one tank and one feed. Crops of another feed need another structure.
- Fruiting crops grow only in buckets, one plant in each. List one crop for each bucket you want, so three crops means three buckets. Buckets grow nothing else.
- Use only the allowed systems. Add up the prices: everything together must stay within the budget.
- Include every crop the family asked to grow, if it can grow here.
- Each design must fill the free floor or use up the budget. When a wall does not take all of the floor, add towers, crates or buckets.
- Sizes: an nft_wall has 1 to 6 tiers, 1 to 3 channels per tier, 4 to 15 pods per channel, and tiers 1 to 2 ft apart. A 1 ft gap suits crops up to 22 cm and allows the most tiers. Taller crops can go on the top tier. A tower has 3 to 7 tiers of 4 pods. For crates and buckets give 1 for all sizes.
- place: railing is the outer long side, house_wall the inner long side, left_end and right_end the short sides.

"why" is one short sentence for the family on why this structure suits them: its light, its height or its crops. Use everyday words and no numbers, and do not mention other structures.

Decide quickly. Do not calculate more than you need.`;

const GOAL_TEXT = {
  most_plants: 'the most healthy plants on the least floor',
  most_savings: 'the highest monthly saving on food the family already buys, after spreading the setup cost over 3 years',
  lowest_cost: 'the lowest setup cost that still grows a useful amount',
  least_work: 'the least daily work',
  most_food: 'the biggest harvest of food the family already buys',
};

const describeArea = ({ x, z, width, depth }: { x: number; z: number; width: number; depth: number }): string =>
  `x ${round(x - width / 2, 1)} to ${round(x + width / 2, 1)}, z ${round(z - depth / 2, 1)} to ${round(z + depth / 2, 1)}`;

/** Notes the team keeps in Supabase. Nice to have, so a slow or missing table only means fewer notes. */
async function teamNotes(): Promise<string[]> {
  const late = new Promise<[]>((resolve) => { setTimeout(resolve, NOTES_TIMEOUT_MS, []); });
  const entries = await Promise.race([fetchAgronomyKnowledge({ topics: ['crop_density', 'indian_climate'], limit: 6 }), late]);
  return entries.filter(({ content }) => typeof content === 'string').map(({ title, content }) => `${title}: ${content.slice(0, 500)}`);
}

/** The largest walls that fit here, and what each unit holds and costs, so the model does not have to work it out. */
function sizesFor(space: Space, brief: Brief): string[] {
  const ceiling = space.balcony.dimensionsFt.height;
  const line = (name: string, kit: PlacedKit, extra = '') =>
    `${name}: ${kit.pods.length} plant${kit.pods.length > 1 ? 's' : ''}, ${setupCost([kit], false, 0)} rupees${extra}`;
  const lines: string[] = [];
  const tierSpacingFt = WALL.tierSpacingFt[0], highest = brief.allowed.rail ? wallTiersFor(ceiling, tierSpacingFt) : 0;
  for (let channelsPerTier: number = highest ? WALL.channelsPerTier[1] : 0; channelsPerTier >= 1; channelsPerTier--) {
    const wall = (tiers: number, podsPerChannel: number): CustomUnit => ({ type: 'rail', spec: { tiers, channelsPerTier, podsPerChannel, tierSpacingFt } });
    let longest: number = WALL.podsPerChannel[1];
    const fits = (pods: number) => findSpot(space, sizeOf(wall(highest, pods)), nothingPlaced(), { style: 'snug', accept: (spot) => isLit(space.balcony, brief, [buildCustom(wall(highest, pods), spot)]) });
    while (longest >= WALL.podsPerChannel[0] && !fits(longest)) longest--;
    if (longest < WALL.podsPerChannel[0]) continue;
    for (const tiers of new Set([highest, Math.ceil(highest / 2)])) {
      const { width, depth } = sizeOf(wall(tiers, longest));
      lines.push(line(`nft_wall, ${tiers} tiers x ${channelsPerTier} channels x ${longest} pods (the longest that fits, ${width} x ${depth} ft)`, buildCustom(wall(tiers, longest), standing(sizeOf(wall(tiers, longest))))));
    }
  }
  const highestTower = brief.allowed.tower ? towerTiersFor(ceiling) : 0;
  if (highestTower) for (const tiers of new Set([highestTower, TOWER.tiers[0]])) lines.push(line(`tower, ${tiers} tiers (1.5 x 1.5 ft)`, buildTower(standing({ width: TOWER.sizeFt, depth: TOWER.sizeFt }), tiers)));
  if (brief.allowed.crate) lines.push(line('crate (2 x 1.3 ft)', buildKit('crate', standing(kitSizes('crate', ceiling)[0]), ceiling)));
  if (brief.allowed.bucket) lines.push(line('bucket (1 x 1 ft)', buildKit('bucket', standing(kitSizes('bucket', ceiling)[0]), ceiling)));
  return lines;
}
/** A unit has to have its real size before it is priced, because a longer wall needs more channel. */
const standing = ({ width, depth }: { width: number; depth: number }): Placed => ({ x: 0, z: 0, width, depth, turned: false });
/** The prompt already gives these as sizes, prices or rules */
const ALREADY_SAID = new Set(['nft-shape', 'nft-tier-gap', 'tower-shape', 'crate-shape', 'bucket-shape', 'zones']);

function askFor(space: Space, brief: Brief, solver: PlannedFarmlet, notes: string[]): ChatMessage[] {
  const { balcony } = space;
  const { length, width, height } = balcony.dimensionsFt;
  const brightest = Math.max(balcony.avgDailySunHours, ...balcony.sunZones.map(({ estimatedSunHours }) => estimatedSunHours));
  const podsNeeded = new Map([...brief.demand.grams].map(([id, grams]) => [id, Math.ceil(grams / CROPS[id].yieldGramsPerPodPerMonth)] as const));
  const allowed = SYSTEMS.filter((system) => brief.allowed[TYPE_OF[system]]);
  const { crops, facts } = retrieve({
    brightestHours: brightest, crops: brief.spareCrops, podsNeeded, wanted: brief.wanted,
    topics: ['light', 'nutrients', ...allowed.map((system) => (system === 'nft_wall' ? 'nft' as const : system))],
  });
  const worth = (id: CropId) => Math.round((CROPS[id].yieldGramsPerPodPerMonth / 1000) * (brief.demand.pricePerKg.get(id) ?? 0));
  const { plants: count } = solver.space, { monthlyNetSavingsInr: net } = solver.economics;
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    {
      role: 'user',
      content: [
        `GOAL: ${GOAL_TEXT[brief.priority]}.`,
        `SPACE: ${length} ft long, ${width} ft wide, ceiling ${height} ft. About ${round(usableFloorSqFt(space), 1)} sq ft can hold equipment once a 2 ft path is left.`,
        `KEPT CLEAR (x runs from the left end, z from the house wall to the railing):\n${space.blocked.map((area) => `- ${describeArea(area)}${area.fromFt ? `, from ${area.fromFt} ft up` : ''}`).join('\n') || '- nothing'}`,
        `SUN:\n${balcony.sunZones.map(({ bounds: b, estimatedSunHours }) => `- ${describeArea({ x: (b.x + b.width / 2) * length, z: (b.z + b.depth / 2) * width, width: b.width * length, depth: b.depth * width })}: ${estimatedSunHours} h`).join('\n') || `- ${balcony.avgDailySunHours} h everywhere`}`,
        `SIZES AND PRICES HERE (tiers, channels and pods can be anything smaller):\n${sizesFor(space, brief).map((line) => `- ${line}`).join('\n')}`,
        `ALLOWED SYSTEMS: ${allowed.join(', ')}. ${balcony.hasPowerOutletNearby ? '' : 'There is no socket, so nothing with a pump: no nft_wall and no tower.'}`,
        ...(brief.wanted.length ? [`THE FAMILY ASKED TO GROW: ${brief.wanted.filter((id) => crops.some((card) => card.id === id)).join(', ')}.`] : []),
        `BUDGET: ${brief.budget > 0 ? `${brief.budget} rupees for everything` : 'no limit'}.${brief.careMinutes ? ` TIME: ${brief.careMinutes} minutes a day.` : ''}`,
        `CROPS THAT CAN GROW HERE (rupees per plant):\n${crops.map((card) => `- ${cropLine(card, podsNeeded.get(card.id) ?? 0, worth(card.id), Math.round(podRunningCost(card.id)))}`).join('\n')}`,
        `FACTS:\n${facts.filter(({ id }) => !ALREADY_SAID.has(id)).map(({ text }) => `- ${text}`).join('\n')}`,
        ...(notes.length ? [`BACKGROUND NOTES. Where they differ from the rules and facts above, the rules and facts win:\n${notes.map((line) => `- ${line}`).join('\n')}`] : []),
        brief.priority === 'most_plants'
          ? `TO BEAT: ${count} plants and ${net} rupees a month. A design wins with clearly more plants, or with about as many plants (at least ${Math.ceil(count * EQUALLY_FULL)}) and a better monthly result after 1/${WORTHWHILE_MONTHS} of its setup cost.`
          : `TO BEAT: ${count} plants, ${solver.economics.setupCostInr} rupees to set up and ${net} rupees a month.`,
      ].join('\n\n'),
    },
  ];
}

// --- checking and correcting ------------------------------------------------

type Problem = 'space' | 'limits';
const PROBLEM_TEXT: Record<Problem, string> = {
  space: 'there was no free spot with enough light',
  limits: 'it did not fit the budget or your time',
};

/** The unit as asked, then every smaller one, the most plants first, and fewer channels first among equals, because they shade each other less. */
function smaller(unit: CustomUnit): CustomUnit[] {
  const { type, spec } = unit;
  const count = (size: CustomUnit) => size.spec.tiers * size.spec.channelsPerTier * size.spec.podsPerChannel;
  const down = (from: number, to: number) => Array.from({ length: Math.max(1, from - to + 1) }, (_, i) => from - i);
  const wall = type === 'rail';
  return down(spec.tiers, wall ? WALL.tiers[0] : TOWER.tiers[0]).flatMap((tiers) =>
    down(spec.channelsPerTier, wall ? 1 : spec.channelsPerTier).flatMap((channelsPerTier) =>
      down(spec.podsPerChannel, wall ? WALL.podsPerChannel[0] : spec.podsPerChannel).map((podsPerChannel) => ({ ...unit, spec: { ...spec, tiers, channelsPerTier, podsPerChannel } }))))
    .sort((a, b) => count(b) - count(a) || a.spec.channelsPerTier - b.spec.channelsPerTier);
}

/** Where on the side the model named a unit goes first */
function spotAt(place: Place, { width, depth }: { width: number; depth: number }, { dimensionsFt: { length: L, width: W } }: BalconyProfile, canTurn: boolean): Placed {
  const turned = canTurn && (place === 'left_end' || place === 'right_end');
  const [w, d] = turned ? [depth, width] : [width, depth];
  return {
    width: w, depth: d, turned,
    x: place === 'left_end' ? w / 2 : place === 'right_end' ? L - w / 2 : L / 2,
    // The railing end of a short side gets the most light
    z: place === 'house_wall' ? d / 2 : W - d / 2,
  };
}
/** Standing within a foot of the side the model named */
const isThere = (place: Place, spot: Placed, wish: Placed): boolean =>
  Math.abs(place === 'left_end' || place === 'right_end' ? spot.x - wish.x : spot.z - wish.z) <= 1;

/** The smallest gap between plants that lets at least one of the crops grow in a wall */
function podSpacingFor(cropIds: CropId[], channelsPerTier: number): number {
  const need = Math.min(...cropIds.map((id) => CROPS[id].spacingCm)) / 30.48;
  let gap: number = WALL.podSpacingFt[0];
  if (Number.isFinite(need)) while (gap < WALL.podSpacingFt[1] && Math.min(gap, channelsPerTier > 1 ? Math.hypot(gap / 2, WALL.channelSpacingFt) : Infinity) < need) gap += 0.05;
  return round(gap);
}

/** A bucket holds one plant, so three crops in one bucket means three buckets */
const onePlantEach = (asked: Proposal): Proposal[] =>
  (asked.system === 'bucket' && Array.isArray(asked.crops) && asked.crops.length > 1 ? asked.crops.map((crop) => ({ ...asked, crops: [crop] })) : [asked]);

/** The widest gap at or below the one asked for that still leaves room for all the tiers */
function gapFor(tiers: number, gapFt: number, ceilingFt: number): number {
  for (let gap = Math.min(gapFt, WALL.tierSpacingFt[1]); gap > WALL.tierSpacingFt[0]; gap -= 0.05) if (wallTiersFor(ceilingFt, gap) >= tiers) return round(gap);
  return WALL.tierSpacingFt[0];
}

type Arrange = 'as_asked' | 'snug' | 'ends';
/**
 * Builds what was proposed, each unit as near as possible to the side it was
 * meant for. A unit that breaks a rule is made smaller or left out, once.
 * `whys` holds the model's reason for each unit that was built as asked.
 *
 * A good mix should not be lost only because the sides named leave gaps, so the
 * same units can also be packed `snug`, or from both `ends` inwards.
 */
export function checkAndRepair(space: Space, brief: Brief, proposals: Proposal[], arrange: Arrange = 'as_asked'): { kits: PlacedKit[]; repairs: string[]; whys: string[] } {
  const { balcony } = space;
  const ceiling = balcony.dimensionsFt.height;
  let kits: PlacedKit[] = [], at = nothingPlaced();
  const repairs: string[] = [], whys: string[] = [];

  const plantsAsked = ({ system, tiers, channelsPerTier, podsPerChannel }: Proposal) =>
    system === 'nft_wall' || system === 'tower' ? tiers * channelsPerTier * podsPerChannel || 0 : system === 'crate' ? 6 : 1;
  const units = proposals.flatMap(onePlantEach).slice(0, MAX_UNITS).map((asked, index) => ({ asked, index }));
  if (arrange !== 'as_asked') units.sort((a, b) => plantsAsked(b.asked) - plantsAsked(a.asked));
  units.forEach(({ asked, index }, turn) => {
    const type = TYPE_OF[asked.system];
    if (!type) return;
    const name = `${NAME_OF[type]} ${index + 1}`;
    if (!brief.allowed[type]) {
      repairs.push(`${name} left out, because ${needsSocket(type) && !balcony.hasPowerOutletNearby ? 'there is no socket' : 'it does not suit this family'}`);
      return;
    }
    // A feed the crops cannot use is the model's slip, so let the planner choose instead.
    const cropIds = (Array.isArray(asked.crops) ? asked.crops : []).filter((id): id is CropId => isCropId(id) && brief.spareCrops.includes(id));
    const feed = type === 'bucket' ? undefined : (['mild', 'medium'] as const).find((value) => value === asked.feed);
    const place = PLACES.find((value) => value === asked.place) ?? 'railing';

    const options: { width: number; depth: number; clearHeightFt: number; canTurn?: boolean; build: (spot: Placed) => PlacedKit }[] = [];
    if (type === 'rail' || type === 'tower') {
      const { tiers, channelsPerTier, podsPerChannel, tierSpacingFt } = asked;
      const unit = buildable({ type, spec: { tiers, channelsPerTier, podsPerChannel, tierSpacingFt: gapFor(tiers, tierSpacingFt, ceiling), podSpacingFt: podSpacingFor(cropIds, channelsPerTier) }, feed, cropIds }, ceiling);
      if (!unit) { repairs.push(`${name} left out, because the ceiling is too low`); return; }
      if (unit.spec.tiers !== tiers) repairs.push(`${name} given ${unit.spec.tiers} tiers, which is what can be built and reached`);
      for (const option of smaller(unit)) options.push({ ...sizeOf(option), build: (spot) => buildCustom(option, spot) });
    } else {
      for (const size of kitSizes(type, ceiling)) options.push({ ...size, build: (spot) => ({ ...buildKit(type, spot, ceiling), feed, cropIds }) });
    }

    let problem: Problem | null = null;
    // Fewer tiers do not help a wall that is too long for the floor.
    const tooLarge = new Set<string>();
    for (const [i, { build, ...size }] of options.entries()) {
      if (!isWithinLimits([...kits, build(standing(size))], brief)) { problem ??= 'limits'; continue; }
      const footprint = `${size.width}x${size.depth}`;
      if (tooLarge.has(footprint)) continue;
      const wish = spotAt(place, size, balcony, Boolean(size.canTurn));
      const near = arrange === 'ends' && type !== 'bucket' ? spotAt(turn % 2 ? 'left_end' : 'right_end', size, balcony, Boolean(size.canTurn)) : wish;
      const spot = findSpot(space, size, at, { ...(arrange === 'snug' ? { style: 'snug' as const } : { near }), accept: (to) => isLit(balcony, brief, kits, build(to)) });
      if (!spot) { problem ??= 'space'; tooLarge.add(footprint); continue; }
      const kit = build(spot);
      kits = [...kits, kit]; at = withUnit(at, spot);
      whys.push(isThere(place, spot, wish) ? asked.why : '');
      if (i) repairs.push(`${name} made smaller, because ${PROBLEM_TEXT[problem!]}`);
      return;
    }
    repairs.push(`${name} left out, because ${PROBLEM_TEXT[problem ?? 'space']}`);
  });
  return { kits, repairs, whys };
}

/** Lengthens each wall into floor the design left free, close to where the model put it. */
function stretch(space: Space, brief: Brief, kits: PlacedKit[]): { kits: PlacedKit[]; longer: number } {
  let longer = 0;
  const result = [...kits];
  kits.forEach((kit, k) => {
    if (kit.type !== 'rail' || !kit.spec) return;
    const others = result.filter((_, i) => i !== k);
    const at = others.reduce((before, { spot }) => withUnit(before, spot), nothingPlaced());
    for (let podsPerChannel: number = WALL.podsPerChannel[1]; podsPerChannel > kit.spec.podsPerChannel; podsPerChannel--) {
      const unit: CustomUnit = { type: 'rail', spec: { ...kit.spec, podsPerChannel }, feed: kit.feed, cropIds: kit.cropIds };
      const works = (spot: Placed) => { const all = [...others, buildCustom(unit, spot)]; return isWithinLimits(all, brief) && isLit(space.balcony, brief, all); };
      const spot = findSpot(space, sizeOf(unit), at, { near: kit.spot, accept: works });
      if (!spot) continue;
      result[k] = buildCustom(unit, spot);
      longer++;
      return;
    }
  });
  return { kits: result, longer };
}

const UNIT_WORDS: Record<KitType, RegExp> = { rail: /\b(walls?|racks?|rails?|channels?)\b/i, tower: /\btowers?\b/i, crate: /\bcrates?\b/i, bucket: /\bbuckets?\b/i };
const CROP_WORDS = CROP_IDS.map((id) => {
  const { name, hindiName } = CROPS[id];
  // "Tomato" for cherry tomato, "chilli" for green chilli
  const words = [id.replace(/_/g, ' '), id.split('_').at(-1)!, ...`${name}(${hindiName}`.split(/[()\/,]/)].map((word) => word.trim().toLowerCase()).filter((word) => word.length > 2);
  return { id, words: [...new Set(words)] };
});

/**
 * The model's reason for one unit, or nothing. It is shown only as whole
 * sentences in plain words. A sentence with a number, another kind of unit, or
 * a crop that does not grow in this one could disagree with the checked plan.
 */
export function plainReason(text: unknown, type: KitType, cropIds: readonly CropId[]): string {
  if (typeof text !== 'string') return '';
  const others = (Object.keys(UNIT_WORDS) as KitType[]).filter((other) => other !== type);
  const isTrue = (line: string) => {
    // "House wall" and "side wall" are places, not equipment
    const plain = line.toLowerCase().replace(/\b(house|side|back|balcony) walls?\b/g, '');
    return !/[\p{N}<>{}[\]*`#_]/u.test(line) && !others.some((other) => UNIT_WORDS[other].test(plain)) &&
      !CROP_WORDS.some(({ id, words }) => !cropIds.includes(id) && words.some((word) => plain.includes(word)));
  };
  const lines = (text.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]/g) ?? []).map((line) => line.trim()).filter(isTrue);
  return lines.find((line) => line.length <= MAX_REASON_CHARS) ?? '';
}

const plants = (kits: PlacedKit[]): number => kits.reduce((sum, { pods }) => sum + pods.length, 0);
const scoreOf = (goal: DesignPriority, plan: Candidate): number => (goal === 'most_plants' ? plan.plants : SCORE[goal](plan));
/** The same measures as SCORE, read from a finished plan. Higher is better. */
const MEASURE: Record<DesignPriority, (plan: PlannedFarmlet) => number> = {
  most_plants: ({ space }) => space.plants,
  most_savings: ({ economics: e }) => e.monthlyNetSavingsInr - e.setupCostInr / WORTHWHILE_MONTHS,
  lowest_cost: ({ economics }) => -economics.setupCostInr,
  least_work: ({ careMinutesPerDay }) => -careMinutesPerDay,
  most_food: ({ harvest }) => harvest.reduce((sum, { usedGrams }) => sum + usedGrams, 0),
};
/**
 * Whether the model's plan is at least as good as ours. For the most plants,
 * that means clearly more of them, or about as many and worth no less once the
 * setup cost is spread out: the same rule our own planner uses between its plans.
 */
function holdsUp(goal: DesignPriority, plan: PlannedFarmlet, solver: PlannedFarmlet, wanted: CropId[]): boolean {
  const met = ({ harvest }: PlannedFarmlet) => wanted.filter((id) => harvest.some(({ cropId }) => cropId === id)).length;
  // As in our own planner, what the family asked for comes before the number of plants.
  if (met(plan) !== met(solver)) return met(plan) > met(solver);
  if (goal === 'most_plants') {
    const [mine, ours] = [plan.space.plants, solver.space.plants];
    return !isAboutAsFull(ours, mine) || (isAboutAsFull(mine, ours) && MEASURE.most_savings(plan) >= MEASURE.most_savings(solver));
  }
  const [mine, ours] = [plan, solver].map(({ economics: e }) => e);
  return MEASURE[goal](plan) >= MEASURE[goal](solver) && (goal === 'most_savings' || mine.monthlyNetSavingsInr >= ours.monthlyNetSavingsInr);
}

/** Checks both proposed designs, finishes them off, and writes up the best. */
function build(space: Space, brief: Brief, solver: PlannedFarmlet, reply: Reply, model: string): PlannedFarmlet | null {
  const goal = brief.priority;
  // Units are sized before their seeds are known. Without money kept back for those, a wall that uses the whole budget is lost.
  const cropsNamed = (structures: Proposal[]) => new Set(structures.flatMap(({ crops }) => (Array.isArray(crops) ? crops : [])).filter(isCropId)).size;
  const briefsFor = (structures: Proposal[]) => (brief.budget > 0 ? [brief, { ...brief, budget: Math.max(1, brief.budget - SEED_PACKET_INR * cropsNamed(structures)) }] : [brief]);
  const attempts = reply.designs.slice(0, 2).filter((design) => Array.isArray(design?.structures)).flatMap(({ structures }) =>
    briefsFor(structures).flatMap((sizing) => (['as_asked', 'snug', 'ends'] as const).map((arrange) => ({ structures, sizing, arrange }))));
  const designs = attempts.map(({ structures, sizing, arrange }) => {
    const checked = checkAndRepair(space, sizing, structures, arrange);
    const { kits, longer } = goal === 'most_plants' ? stretch(space, sizing, checked.kits) : { kits: checked.kits, longer: 0 };
    // The model may name crops that earn less than others that could stand there, so let the planner choose too.
    const open = kits.map(({ feed: _feed, cropIds: _crops, ...kit }): PlacedKit => kit);
    const choices = [kits, open].flatMap((own) => priced(space.balcony, brief, own)).concat(goal === 'most_plants' ? pack(space, brief, open) : [])
      // It is only the model's design while most of its plants stand in the model's units.
      .filter((plan) => plants(plan.kits.slice(0, kits.length)) * 2 > plan.plants);
    const best = goal === 'most_plants' ? pickFullest(choices)
      : choices.reduce<Candidate | undefined>((a, b) => (a && scoreOf(goal, a) >= scoreOf(goal, b) ? a : b), undefined);
    return { ...checked, kits, longer, best, open };
  }).filter((design) => design.best);
  if (!designs.length) return null;

  const winner = goal === 'most_plants' ? pickFullest(designs.map(({ best }) => best!)) : undefined;
  const { kits, repairs, whys, longer, best, open } = designs.find((design) => design.best === winner)
    ?? designs.reduce((a, b) => (scoreOf(goal, a.best!) >= scoreOf(goal, b.best!) ? a : b));
  // Units are only ever dropped from the end, and extra ones added after the model's.
  const kept = Math.min(kits.length, best!.kits.length);
  const ownCrops = best!.kits[0] === open[0];
  const changes = [
    ...repairs, ...(longer ? [`${longer} NFT ${longer > 1 ? 'walls' : 'wall'} made longer to use the free floor`] : []),
    ...(ownCrops ? ['our planner chose the crops, because its choice saves more or grows more of what you asked for'] : []),
    ...(kept < kits.length ? ['some units left out to stay within the budget or your time'] : []),
  ];
  const reasons = whys.slice(0, kept).map((why, k) => plainReason(why, kits[k].type, best!.planting.crops[k].filter((id) => id !== null)));
  return write(best!, solver.id, goal, space, brief, undefined, '', {
    model, ownCrops, repairs: changes, addedPlants: plants(best!.kits.slice(kept)), why: [...new Set(reasons.filter(Boolean))].slice(0, MAX_REASONS).join(' '),
  });
}

const inr = (amount: number): string => `₹${Math.abs(amount).toLocaleString('en-IN')}`;

/**
 * Like `designFarmlet`, but the first plan is designed by GLM 5.3 when it can
 * be reached and its design is at least as good. Otherwise the answer is
 * exactly what `designFarmlet` gives, and `ai.note` says why. Takes at most
 * about 35 seconds, and never throws for a model failure.
 */
export async function designFarmletWithAi(balcony: BalconyProfile, consume: PlannerHousehold, ask: DesignConstraints = {}): Promise<FarmletDesign> {
  const design = designFarmlet(balcony, consume, ask);
  const [solver, ...others] = design.plans;
  const keep = (note: string, model?: string): FarmletDesign => ({ ...design, ai: { used: false, note, ...(model && { model }) } });
  if (!solver || design.status === 'over_budget') return keep('There was nothing to design.');
  if (!hasSarvamKey()) return keep('The design model is not set up.');

  const space = createSpace(balcony, ask.extraKeepOutZones);
  const brief = { ...readBrief(balcony, consume, ask), priority: solver.goal };
  const answer = await firstAnswer(askFor(space, brief, solver, await teamNotes()));
  if (!answer) return keep('The design model did not answer in time.');
  const { model, reply } = answer;
  const plan = build(space, brief, solver, reply, model);
  if (!plan) return keep('The proposed designs did not pass the checks.', model);
  if (!holdsUp(solver.goal, plan, solver, brief.wanted)) return keep('Our own planner found a better plan than the design model.', model);

  const gain = {
    plants: plan.space.plants - solver.space.plants, monthlyInr: plan.economics.monthlyNetSavingsInr - solver.economics.monthlyNetSavingsInr,
    setupInr: plan.economics.setupCostInr - solver.economics.setupCostInr,
  };
  const better = [
    ...(gain.plants ? [`${Math.abs(gain.plants)} ${gain.plants > 0 ? 'more' : 'fewer'} plant${Math.abs(gain.plants) > 1 ? 's' : ''}`] : []),
    ...(gain.monthlyInr ? [`${inr(gain.monthlyInr)} a month ${gain.monthlyInr > 0 ? 'better' : 'worse'}`] : []),
    ...(gain.setupInr ? [`${inr(gain.setupInr)} ${gain.setupInr > 0 ? 'more' : 'less'} to set up`] : []),
  ];
  return {
    ...design, plans: [plan, ...others],
    ai: { used: true, model, gain, note: better.length ? `The model's design, next to our own planner's: ${better.join(', ')}.` : 'The model reached the same result as our own planner.' },
  };
}

/** The first usable reply. The second model is a spare, so a family never waits for one after the other. */
async function firstAnswer(messages: ChatMessage[]): Promise<{ model: string; reply: Reply } | null> {
  const stop = new AbortController(), started = Date.now();
  const deadline = setTimeout(() => stop.abort(), DEADLINE_MS);
  const call = async ({ model, ...options }: ReturnType<typeof designerModels>[number]) => {
    try {
      const reply = await chatJson<Reply>(messages, { name: 'balcony_designs', schema: SCHEMA }, { model, ...options, signal: stop.signal });
      if (!Array.isArray(reply.designs) || !reply.designs.some((design) => design?.structures?.length)) throw new Error('it proposed nothing');
      return { model, reply };
    } catch (error) {
      if (!stop.signal.aborted) console.warn(`[planner] ${model} failed after ${Math.round((Date.now() - started) / 1000)} s:`, error instanceof Error ? error.message : error);
      return null;
    }
  };
  const [first, second] = designerModels();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const one = call(first);
    if (!second) return await one;
    const wait = new Promise<void>((resolve) => { timer = setTimeout(resolve, SECOND_MODEL_AFTER_MS); });
    const two = Promise.race([wait, one.then((answer) => (answer ? new Promise<void>(() => {}) : undefined))]).then(() => call(second));
    return await Promise.race([one.then((answer) => answer ?? two), two.then((answer) => answer ?? one)]);
  } finally {
    clearTimeout(timer);
    clearTimeout(deadline);
    stop.abort();
  }
}
