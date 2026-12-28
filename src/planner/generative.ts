/**
 * The generative designer. SERVER ONLY. GLM 5.3 on Sarvam's Token Factory
 * proposes structures for one balcony; code then checks every one of them,
 * corrects what breaks a rule, and works out plants, cost and savings. The
 * model never supplies a number that reaches the family unchecked.
 *
 * 1 map the space, 2 look up plants and hardware, 3 group plants by feed,
 * 4 ask the model for structures, 5 check and correct them once.
 */
import { CROPS, isCropId, type CropId, type FeedGroup } from '@/data/crops';
import { chatJson, designerModels, hasSarvamKey, type ChatMessage, type JsonSchema } from '@/lib/sarvam';
import { fetchAgronomyKnowledge } from '@/lib/supabase/agronomy';
import type { BalconyProfile } from '@/types/contracts';
import { buildable, buildCustom, sizeOf, type CustomUnit } from './custom';
import { buildKit, kitSizes, needsSocket, type KitType, type PlacedKit } from './kits';
import {
  createSpace, findSpot, nothingPlaced, problemAt, round, usableFloorSqFt, withUnit, type Placed, type Space, type SpotProblem,
} from './layout';
import { designFarmlet, isLit, isWithinLimits, pack, pickFullest, priced, readBrief, SCORE, write, type Brief, type Candidate } from './plans';
import { cropLine, retrieve } from './rag/retrieve';
import { WALL } from './rag/hardware';
import type { DesignConstraints, DesignPriority, FarmletDesign, PlannedFarmlet, PlannerHousehold } from './types';

const SYSTEMS = ['nft_wall', 'tower', 'crate', 'bucket'] as const;
type System = (typeof SYSTEMS)[number];
const TYPE_OF: Record<System, KitType> = { nft_wall: 'rail', tower: 'tower', crate: 'crate', bucket: 'bucket' };
const NAME_OF: Record<KitType, string> = { rail: 'NFT wall', tower: 'tower', crate: 'crate', bucket: 'fruit bucket' };
const MAX_UNITS = 24;
const NOTES_TIMEOUT_MS = 1500;
/** A proposal with less than this share of the solver's plants is not worth showing */
const WORTH_USING = 0.95;

export interface Proposal {
  system: System;
  tiers: number; channelsPerTier: number; podsPerChannel: number; tierSpacingFt: number; podSpacingFt: number;
  centerXFt: number; centerZFt: number;
  /** Turned by 90 degrees, so its long side follows a side wall */
  alongSideWall: boolean;
  feed: FeedGroup;
  crops: string[];
}
interface Reply { reason: string; structures: Proposal[] }

const number: JsonSchema = { type: 'number' };
const structure: Record<keyof Proposal, JsonSchema> = {
  system: { type: 'string', enum: SYSTEMS },
  tiers: number, channelsPerTier: number, podsPerChannel: number, tierSpacingFt: number, podSpacingFt: number,
  centerXFt: number, centerZFt: number, alongSideWall: { type: 'boolean' },
  feed: { type: 'string', enum: ['mild', 'medium', 'strong'] },
  crops: { type: 'array', items: { type: 'string' } },
};
const SCHEMA: JsonSchema = {
  type: 'object', additionalProperties: false, required: ['structures', 'reason'],
  properties: {
    structures: { type: 'array', items: { type: 'object', properties: structure, required: Object.keys(structure), additionalProperties: false } },
    reason: { type: 'string' },
  },
};

const SYSTEM_PROMPT = `You are an engineer who designs hydroponic gardens for Indian balconies. Invent the set of structures that suits this one balcony. You choose how many there are, how many tiers, channels and pods each has, where each one stands, its feed, and its crops.

Coordinates are in feet. x runs along the balcony from 0. z runs from the house wall (0) to the railing. centerXFt and centerZFt are the centre of the footprint. alongSideWall = true turns a wall or crate so its long side runs along z.

Hard rules:
- Every footprint stays inside the floor, off the blocked areas, and off other footprints.
- A 2 ft wide path must run from every door to within 2 ft of each end of every structure.
- One structure has one tank and one feed. Only give it crops of that feed. Use a second structure for crops of another feed.
- Fruiting crops only grow in buckets. Buckets grow nothing else.
- Keep within the budget and use only allowed systems.
For towers, crates and buckets give tiers, channelsPerTier and podsPerChannel as the facts describe them.

Put the equipment where the light is best, and use height before floor. Write the reason in one or two plain sentences for the family, with no numbers in them.`;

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

function askFor(space: Space, brief: Brief, solver: PlannedFarmlet, notes: string[]): ChatMessage[] {
  const { balcony } = space;
  const { length, width, height } = balcony.dimensionsFt;
  const brightest = Math.max(balcony.avgDailySunHours, ...balcony.sunZones.map(({ estimatedSunHours }) => estimatedSunHours));
  const podsNeeded = new Map([...brief.demand.grams].map(([id, grams]) => [id, Math.ceil(grams / CROPS[id].yieldGramsPerPodPerMonth)] as const));
  const allowed = SYSTEMS.filter((system) => brief.allowed[TYPE_OF[system]]);
  const { crops, facts } = retrieve({
    brightestHours: brightest, crops: brief.spareCrops, podsNeeded, wanted: brief.wanted,
    topics: ['light', 'nutrients', 'layout', ...allowed.map((system) => (system === 'nft_wall' ? 'nft' as const : system))],
  });
  const reference = solver.structures.map(({ label, positionFt: p, sizeFt: s }) => `${label}: centre x ${p.x}, z ${p.z}, floor ${s.width} x ${s.depth} ft`);
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    {
      role: 'user',
      content: [
        `GOAL: ${GOAL_TEXT[brief.priority]}.`,
        `SPACE: x 0 to ${length}, z 0 to ${width}, ceiling ${height} ft. About ${round(usableFloorSqFt(space), 1)} sq ft can hold equipment once the path is left.`,
        `BLOCKED (doors, AC and its hot air, other things in the way, places to keep free):\n${space.blocked.map((area) => `- ${describeArea(area)}${area.fromFt ? `, from ${area.fromFt} ft up` : ''}`).join('\n') || '- none'}`,
        `SUN:\n${balcony.sunZones.map(({ bounds: b, estimatedSunHours }) => `- ${describeArea({ x: (b.x + b.width / 2) * length, z: (b.z + b.depth / 2) * width, width: b.width * length, depth: b.depth * width })}: ${estimatedSunHours} h`).join('\n') || `- ${balcony.avgDailySunHours} h everywhere`}`,
        `ALLOWED SYSTEMS: ${allowed.join(', ')}. BUDGET: ${brief.budget > 0 ? `${brief.budget} rupees for everything` : 'no limit'}.${brief.careMinutes ? ` TIME: ${brief.careMinutes} minutes a day.` : ''}`,
        `CROPS THAT CAN GROW HERE:\n${crops.map((card) => `- ${cropLine(card, podsNeeded.get(card.id))}`).join('\n')}`,
        `FACTS:\n${facts.map(({ text }) => `- ${text}`).join('\n')}`,
        ...(notes.length ? [`BACKGROUND NOTES. Where they differ from the rules and facts above, the rules and facts win:\n${notes.map((line) => `- ${line}`).join('\n')}`] : []),
        `A packing program reached ${solver.space.plants} plants for ${solver.economics.setupCostInr} rupees with:\n${reference.map((line) => `- ${line}`).join('\n')}\nMatch or beat it for the goal, with your own design.`,
      ].join('\n\n'),
    },
  ];
}

// --- checking and correcting ------------------------------------------------

const PROBLEM_TEXT: Record<SpotProblem | 'dark', string> = {
  too_tall: 'was too tall', outside: 'stood outside the balcony', blocked: 'stood in a door, in AC air or in the way',
  overlap: 'overlapped another unit', path: 'blocked the 2 ft path', dark: 'stood where its plants get too little light',
};

/** Longer walls first give way in length, then in channels, before a unit is left out. */
function* smaller(unit: CustomUnit): Generator<CustomUnit> {
  yield unit;
  if (unit.type !== 'rail') return;
  for (let channelsPerTier = unit.spec.channelsPerTier; channelsPerTier >= 1; channelsPerTier--) {
    for (let podsPerChannel = unit.spec.podsPerChannel; podsPerChannel >= 4; podsPerChannel--) {
      yield { ...unit, spec: { ...unit.spec, channelsPerTier, podsPerChannel } };
    }
  }
}

/** Builds what was proposed. Anything that breaks a rule is moved, made smaller or left out, once. */
export function checkAndRepair(space: Space, brief: Brief, proposals: Proposal[]): { kits: PlacedKit[]; repairs: string[] } {
  const { balcony } = space;
  const ceiling = balcony.dimensionsFt.height;
  let kits: PlacedKit[] = [], at = nothingPlaced();
  const repairs: string[] = [];

  proposals.slice(0, MAX_UNITS).forEach((asked, index) => {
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

    const options: { width: number; depth: number; clearHeightFt: number; canTurn?: boolean; build: (spot: Placed) => PlacedKit }[] = [];
    let clamped = false;
    if (type === 'rail' || type === 'tower') {
      const { tiers, channelsPerTier, podsPerChannel, tierSpacingFt, podSpacingFt } = asked;
      const unit = buildable({ type, spec: { tiers, channelsPerTier, podsPerChannel, tierSpacingFt, podSpacingFt }, feed, cropIds }, ceiling);
      if (!unit) { repairs.push(`${name} left out, because the ceiling is too low`); return; }
      clamped = unit.spec.tiers !== tiers || (type === 'rail' && (unit.spec.channelsPerTier !== channelsPerTier || unit.spec.podsPerChannel !== podsPerChannel));
      for (const option of smaller(unit)) options.push({ ...sizeOf(option), build: (spot) => buildCustom(option, spot) });
    } else {
      for (const size of kitSizes(type, ceiling)) options.push({ ...size, build: (spot) => ({ ...buildKit(type, spot, ceiling), feed, cropIds }) });
    }

    let first: SpotProblem | 'dark' | null = null;
    for (const [i, { build, ...size }] of options.entries()) {
      const turned = Boolean(size.canTurn && asked.alongSideWall);
      const wish: Placed = {
        x: round(Number.isFinite(asked.centerXFt) ? asked.centerXFt : 0), z: round(Number.isFinite(asked.centerZFt) ? asked.centerZFt : 0),
        width: turned ? size.depth : size.width, depth: turned ? size.width : size.depth, turned,
      };
      const works = (spot: Placed) => isLit(balcony, brief, [...kits, build(spot)]);
      if (!i) {
        first = problemAt(space, size.clearHeightFt, at, wish) ?? (works(wish) ? null : 'dark');
        if (!first) {
          kits = [...kits, build(wish)]; at = withUnit(at, wish);
          if (clamped) repairs.push(`${name} resized to what can be built and reached`);
          return;
        }
      }
      const spot = findSpot(space, size, at, { near: wish, accept: works });
      if (spot) {
        kits = [...kits, build(spot)]; at = withUnit(at, spot);
        repairs.push(`${name} ${i ? 'moved and made smaller' : 'moved'}, because it ${PROBLEM_TEXT[first!]}`);
        return;
      }
    }
    repairs.push(`${name} left out, because it ${PROBLEM_TEXT[first ?? 'path']}`);
  });
  return { kits, repairs };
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

/** The family sees the model's reason only as plain words: a number in it could disagree with the checked plan. */
export function plainReason(text: unknown): string {
  if (typeof text !== 'string') return '';
  return (text.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]/g) ?? []).map((line) => line.trim())
    .filter((line) => !/[\p{N}<>{}[\]*`#]/u.test(line)).slice(0, 2).join(' ').slice(0, 300);
}

const plants = (kits: PlacedKit[]): number => kits.reduce((sum, { pods }) => sum + pods.length, 0);
const scoreOf = (goal: DesignPriority, plan: Candidate): number => (goal === 'most_plants' ? plan.plants : SCORE[goal](plan));
/** The same measures as SCORE, read from a finished plan. Higher is better. */
const MEASURE: Record<DesignPriority, (plan: PlannedFarmlet) => number> = {
  most_plants: ({ space }) => space.plants,
  most_savings: ({ economics: e }) => e.monthlyNetSavingsInr - e.setupCostInr / 36,
  lowest_cost: ({ economics }) => -economics.setupCostInr,
  least_work: ({ careMinutesPerDay }) => -careMinutesPerDay,
  most_food: ({ harvest }) => harvest.reduce((sum, { usedGrams }) => sum + usedGrams, 0),
};
const nearly = (a: number, b: number): boolean => a >= b - Math.abs(b) * (1 - WORTH_USING);
/** Whether the model's plan is about as good as ours. A cheap or easy plan must also save about as much. */
function holdsUp(goal: DesignPriority, plan: PlannedFarmlet, solver: PlannedFarmlet, wanted: CropId[]): boolean {
  const met = ({ harvest }: PlannedFarmlet) => wanted.filter((id) => harvest.some(({ cropId }) => cropId === id)).length;
  return nearly(MEASURE[goal](plan), MEASURE[goal](solver)) && met(plan) >= met(solver) &&
    (!(goal === 'lowest_cost' || goal === 'least_work') || nearly(plan.economics.monthlyNetSavingsInr, solver.economics.monthlyNetSavingsInr));
}

/**
 * Like `designFarmlet`, but the first plan is designed by GLM 5.3 when it can
 * be reached and its design holds up. Otherwise the answer is exactly what
 * `designFarmlet` gives, and `ai.note` says why. Never throws for a model failure.
 */
export async function designFarmletWithAi(balcony: BalconyProfile, consume: PlannerHousehold, ask: DesignConstraints = {}): Promise<FarmletDesign> {
  const design = designFarmlet(balcony, consume, ask);
  const [solver, ...others] = design.plans;
  const keep = (note: string, model?: string): FarmletDesign => ({ ...design, ai: { used: false, note, ...(model && { model }) } });
  if (!solver || design.status === 'over_budget') return keep('There was nothing to design.');
  if (!hasSarvamKey()) return keep('The design model is not set up.');

  const space = createSpace(balcony, ask.extraKeepOutZones);
  const goal = solver.goal;
  const brief = { ...readBrief(balcony, consume, ask), priority: goal };
  const messages = askFor(space, brief, solver, await teamNotes());
  let note = 'The design model could not be reached.';
  for (const { model, ...options } of designerModels()) {
    let reply: Reply;
    try {
      reply = await chatJson<Reply>(messages, { name: 'balcony_design', schema: SCHEMA }, { model, ...options });
    } catch (error) {
      console.warn('[planner] design model failed:', error);
      continue;
    }
    if (!Array.isArray(reply.structures) || !reply.structures.length) { note = 'The design model proposed nothing.'; continue; }
    const { kits: sound, repairs } = checkAndRepair(space, brief, reply.structures);
    const { kits, longer } = goal === 'most_plants' ? stretch(space, brief, sound) : { kits: sound, longer: 0 };
    if (longer) repairs.push(`${longer} NFT ${longer > 1 ? 'walls' : 'wall'} made longer to use the free floor`);
    const complete = goal === 'most_plants' ? pack(space, brief, kits) : [];
    const choices = [...priced(balcony, brief, kits), ...complete];
    const best = goal === 'most_plants' ? pickFullest(choices)
      : choices.reduce<Candidate | undefined>((a, b) => (a && scoreOf(goal, a) >= scoreOf(goal, b) ? a : b), undefined);
    if (!best) { note = 'The proposed design did not pass the checks.'; continue; }

    const kept = best.kits.filter((kit) => kits.includes(kit));
    if (kept.length < kits.length) repairs.push('some units left out to stay within the budget or your time');
    const plan = write(best, solver.id, goal, space, brief, undefined, '', {
      model, why: plainReason(reply.reason), repairs, addedPlants: plants(best.kits) - plants(kept),
    });
    if (!kept.length || !holdsUp(goal, plan, solver, brief.wanted)) { note = 'Our own packing program found a better plan than the design model.'; continue; }
    return { ...design, plans: [plan, ...others], ai: { used: true, model, note: 'Designed for this balcony by the model, then checked and corrected by the planner.' } };
  }
  return keep(note);
}
