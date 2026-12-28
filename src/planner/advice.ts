/**
 * GLM 5.3 explains the plans and answers questions about them, in the family's
 * language. Our own planner makes the plans: the model gets finished facts, and
 * an answer with a number that is not among them is never shown.
 */
import type { LanguagePreference } from '@/types/contracts';
import { CROPS, isCropId } from '@/data/crops';
import { chatJson, designerModels, hasSarvamKey, type ChatMessage, type JsonSchema } from '@/lib/sarvam';
import { NEVER_PAYS_BACK_WEEKS } from './plans';
import { CROP_CARDS } from './rag/crops';
import { rangeOf } from './compare';
import { firstHarvestDay, planSowing } from './sowing';
import type { PlanAnswer, PlannedFarmlet, PlannerHousehold } from './types';

const LANGUAGE: Record<LanguagePreference, string> = {
  en: 'simple Indian English',
  hi: 'simple spoken Hindi in Devanagari',
  hinglish: 'everyday Hinglish: Hindi words in Devanagari and English words in Latin script, like "इस plan में palak और pudina हैं"',
};
/** Examples in the reply's own language only: given Hindi ones, the model once began an English explanation in Hindi */
const SPEAK_TO_THEM: Record<LanguagePreference, string> = {
  en: 'Write every word in English, in Latin letters.',
  hi: 'Say "आप पालक उगाएँगे", and for what cannot grow "टमाटर यहाँ नहीं उग सकते".',
  hinglish: 'Say "आप palak उगाएँगे", and for what cannot grow "tomato यहाँ नहीं उग सकते".',
};
const MAX_QUESTION_CHARS = 500, MAX_ANSWER_CHARS = 900, MAX_TOKENS = 2500;
/** People listen to these, so longer ones are refused */
const MAX_SENTENCE_WORDS = 35, MAX_ANSWER_WORDS = 80;
/** From this share on, the surplus is said out loud */
const MUCH_SURPLUS_PERCENT = 30;
/** Both models together stay under the ten seconds some servers allow. Flash was measured at 0.4 to 3.3 s. */
const FIRST_MODEL_MS = 5000, BOTH_MODELS_MS = 9000;
const HOURS_OF_SUN = { full: 6, partial: 4, low: 2.5 };
const BEST_AT = { most_plants: 'holds the most plants', most_savings: 'saves the most', lowest_cost: 'costs the least to set up', least_work: 'needs the least work', most_food: 'grows the most food they eat' };

/**
 * The planner has already applied the budget, care time and experience, and puts
 * the plan that best meets the family's priority first.
 */
export const recommendPlan = (plans: PlannedFarmlet[]): PlannedFarmlet | undefined => plans[0];

const rupees = (amount: number): string => `${Math.abs(Math.round(amount))} rupees`;
/** In words, because a model can drop a minus sign */
function outcome([low, high]: [number, number], per = 'month'): string {
  if (low < 0 && high > 0) return `saves up to ${rupees(high)} in a good ${per}, or costs up to ${rupees(low)} more to run than it saves in a poor ${per}`;
  const [from, to] = [Math.min(Math.abs(low), Math.abs(high)), Math.max(Math.abs(low), Math.abs(high))];
  if (!to) return 'neither saves nor loses money';
  const amount = `${from === to ? `about ${to}` : from ? `about ${from} to ${to}` : `up to about ${to}`} rupees a ${per}`;
  return high > 0 ? `saves ${amount}` : `costs ${amount} more to run than it saves`;
}
/** With the Hindi name, so that the model does not make one up */
const cropName = (id: string): string => (isCropId(id) ? `${CROPS[id].name}, in Hindi ${CROPS[id].hindiName}` : id);

const months = (weeks: number): number => Math.max(1, Math.round((weeks * 12) / 52));
function paysBack([soonest, latest]: [number, number]): string {
  if (soonest >= NEVER_PAYS_BACK_WEEKS) return 'The setup cost is never earned back at these estimates.';
  const start = 'Savings start with the first harvest and add up to the setup cost after about';
  if (latest >= NEVER_PAYS_BACK_WEEKS) return `${start} ${soonest} weeks (about ${months(soonest)} months) at best. If harvests stay poor, the setup cost is never earned back.`;
  return soonest === latest ? `${start} ${soonest} weeks (about ${months(soonest)} months).` : `${start} ${soonest} to ${latest} weeks (about ${months(soonest)} to ${months(latest)} months).`;
}
const summary = (plan: PlannedFarmlet) => {
  const { title, goal, tagline, economics: e, careMinutesPerDay } = plan;
  return {
  title, equipment: tagline, whyItIsOffered: BEST_AT[goal], setup: rupees(e.setupCostInr), monthly: outcome(rangeOf(plan).monthlyNetInr), payback: paysBack(rangeOf(plan).paybackWeeks), careMinutesPerDay,
  };
};
/** The sum as finished sentences. Given as loose amounts, the model once called the loss the running cost. */
const moneyStory = (plan: PlannedFarmlet): string => {
  const { monthlyElectricityAndNutrientInr: running, monthlyGrossSavingsInr: replaced } = plan.economics;
  return `Each month, nutrients and seeds cost ${rupees(running)} and a normal harvest replaces ${rupees(replaced)} of shopping. Harvests and prices vary, so all in all this plan ${outcome(rangeOf(plan).monthlyNetInr)}. Electricity is counted as free.`;
};

/** Everything the model may use about one plan */
function detail(plan: PlannedFarmlet) {
  const pods = (structureCrops: string[]) => [...new Set(structureCrops)].map((id) => `${cropName(id)} ${structureCrops.filter((other) => other === id).length}`).join(', ');
  return {
    ...summary(plan),
    plants: plan.space.plants, percentOfFreeFloorUsed: plan.space.usedPercent, percentOfHarvestTheyDoNotBuyNow: plan.surplusPercent,
    money: moneyStory(plan), yearly: outcome(rangeOf(plan).annualNetInr, 'year'),
    // Size, what was kept clear, and the hours of sun
    balcony: plan.reasoningSteps.find(({ stage }) => stage === 'volume_map')?.summary ?? '',
    // Buckets and towers repeat, so one line for each kind keeps this short.
    structures: plan.structures.slice(0, 12).map(({ label, positionFt: p, sizeFt: s }) =>
      `${label}: ${pods(plan.placements.filter(({ positionFt: q }) => Math.abs(q.x - p.x) <= s.width / 2 + 0.01 && Math.abs(q.z - p.z) <= s.depth / 2 + 0.01).map(({ cropId }) => cropId))}`),
    harvest: plan.harvest.map(({ cropId, pods: count, monthlyGrams, monthlySavingsInr }) => `${cropName(cropId)}: ${count} plants, ${monthlyGrams} grams a month, saves ${rupees(monthlySavingsInr)} a month`),
    sowing: (plan.sowingPlan ?? planSowing(plan)).map(({ cropId, plants, week, firstHarvestDay: day, repeatDays, resowAfterHarvest }) =>
      `Week ${week}: sow ${plants} ${cropName(cropId)}. First harvest in week ${day / 7}, then every ${repeatDays / 7 === 1 ? 'week' : `${repeatDays / 7} weeks`}${resowAfterHarvest ? ', sowing again each time' : ''}`),
    partsDearestFirst: [...plan.bom].sort((a, b) => b.estimatedCostInr - a.estimatedCostInr).map(({ name, quantity, estimatedCostInr }) => `${name}, ${quantity}: ${rupees(estimatedCostInr)}`),
    tanks: plan.nutrientZones.map(({ label, ecRange, phRange, cropIds }) => `${label}: EC ${ecRange.join(' to ')}, pH ${phRange.join(' to ')}, for ${cropIds.map(cropName).join(', ')}`),
    reasons: plan.reasons, warnings: plan.warnings,
  };
}

/** The same plan without its money. Our own sentence tells that, and the model repeated whatever it was given. */
function withoutMoney(plan: PlannedFarmlet) {
  const { plants, percentOfFreeFloorUsed, percentOfHarvestTheyDoNotBuyNow, careMinutesPerDay, balcony, structures, reasons, warnings } = detail(plan);
  const isMoney = (line: string) => /₹|cost|pay for itself|budget/i.test(line);
  return {
    plants, percentOfFreeFloorUsed, percentOfHarvestTheyDoNotBuyNow, careMinutesPerDay, balcony, structures,
    reasons: reasons.filter((line) => !isMoney(line)), warnings: warnings.filter((line) => !isMoney(line)),
  };
}

const growingFacts = (ids: string[]): string[] => CROP_CARDS.filter(({ id }) => ids.includes(id)).map((card) =>
  `${card.name}: ${card.growsIn === 'bucket' ? 'grows only in a bucket' : 'grows in walls, towers and crates'}, grows best with ${HOURS_OF_SUN[card.sun]} hours of sun, and slowly with less, down to ${HOURS_OF_SUN[card.sun] / 2}, ${card.feed} feed, first harvest about ${firstHarvestDay(card.id)} days after the first sowing. ${card.note}`);

/** Every number in a text, with Indian commas removed and digits of any Indian script read as 0 to 9 */
export function numbersIn(text: string): number[] {
  const latin = text.replace(/\p{Nd}/gu, (digit) => {
    if (digit <= '9') return digit;
    // Each script has its ten digits in a row, so count back to its zero.
    let zero = digit.codePointAt(0)!;
    while (/\p{Nd}/u.test(String.fromCodePoint(zero - 1)) && digit.codePointAt(0)! - zero < 9) zero--;
    return String(digit.codePointAt(0)! - zero);
  });
  return (latin.replace(/(\d),(?=\d)/g, '$1').match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
}

const RULES = `Use only the facts given. Never work out or guess a number: every number you write must be in the facts, exactly as written there, in digits. Money, harvest and care time are estimates, so say "about". A plan that costs more to run than it saves loses money: say so plainly and never call it a saving. Use everyday words, no markdown, no lists. Leave out brackets and units like EC unless they ask. The family will hear it read aloud, so keep it short.`;

const clean = (text: unknown): string => (typeof text === 'string' ? text.replace(/[*_#`]/g, '').replace(/\s+/g, ' ').trim() : '');
const wordsIn = (text: string): number => text.split(' ').length;
const object = (properties: Record<string, JsonSchema>): JsonSchema => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

/**
 * Asks GLM and tries the second model once. `read` turns the reply into the
 * texts to show, or throws to say what is wrong with it. Null when neither
 * model gives a usable answer in time.
 */
async function askModel<Raw, Told>(messages: ChatMessage[], schema: JsonSchema, facts: string, read: (raw: Raw) => { told: Told; texts: string[] }): Promise<{ told: Told; model: string } | null> {
  if (!hasSarvamKey()) return null;
  const allowed = new Set(numbersIn(facts)), stopAt = Date.now() + BOTH_MODELS_MS;
  for (const { model, ...options } of designerModels()) {
    try {
      const raw = await chatJson<Raw>(messages, { name: 'plan_answer', schema }, { ...options, model, temperature: 0.3, maxTokens: MAX_TOKENS, timeoutMs: Math.max(1, Math.min(FIRST_MODEL_MS, stopAt - Date.now())) });
      const { told, texts } = read(raw);
      const invented = texts.flatMap(numbersIn).filter((value) => !allowed.has(value));
      if (invented.length) throw new Error(`it used numbers that are not in the plan: ${invented.join(', ')}`);
      return { told, model };
    } catch (error) {
      console.warn(`[planner] ${model} could not explain the plan:`, error instanceof Error ? error.message : error);
    }
  }
  return null;
}

const family = (consume: PlannerHousehold) => ({
  people: consume.householdSize, experience: consume.experienceLevel,
  setupBudget: consume.monthlyBudgetCapInr > 0 ? rupees(consume.monthlyBudgetCapInr) : 'no limit',
  ...(consume.careMinutesPerDay ? { minutesTheyHaveEachDay: consume.careMinutesPerDay } : {}),
  askedToGrow: (consume.wantsToGrow ?? []).map(cropName),
  buys: consume.items.map(({ cropName: name }) => name),
});

/** Two ends that are the same, or that start at zero, read badly as "0 to 90" */
function span(from: number, to: number, language: LanguagePreference): string {
  if (language === 'en') return from === to ? `about ${to}` : from === 0 ? `up to about ${to}` : `about ${from} to ${to}`;
  return from === to ? `लगभग ${to}` : from === 0 ? `ज़्यादा से ज़्यादा ${to}` : `लगभग ${from} से ${to}`;
}
/** Written here and not by the model, so the money is always told right */
function moneyLine(plan: PlannedFarmlet, language: LanguagePreference): string {
  const cost = plan.economics.setupCostInr, [low, high] = rangeOf(plan).monthlyNetInr;
  const amount = span(Math.min(Math.abs(low), Math.abs(high)), Math.max(Math.abs(low), Math.abs(high)), language);
  if (language === 'en') {
    return `Setup is about ${cost} rupees. ${low >= 0 ? `It could save ${amount} rupees a month.` : high <= 0 ? `It costs ${amount} rupees a month more to run than it saves.`
      : `In a good month it could save about ${high} rupees, and in a poor month it could cost about ${-low} rupees more to run than it saves.`}`;
  }
  if (language === 'hi') {
    return `लगाने का खर्च लगभग ${cost} रुपये है। ${low >= 0 ? `हर महीने ${amount} रुपये बच सकते हैं।` : high <= 0 ? `इसे चलाने का खर्च बचत से हर महीने ${amount} रुपये ज़्यादा है।`
      : `अच्छे महीने में लगभग ${high} रुपये बच सकते हैं, और कमज़ोर महीने में इसे चलाने का खर्च बचत से लगभग ${-low} रुपये ज़्यादा हो सकता है।`}`;
  }
  return `Setup लगभग ${cost} रुपये का है। ${low >= 0 ? `हर महीने ${amount} रुपये save हो सकते हैं।` : high <= 0 ? `इसे चलाने का खर्च savings से हर महीने ${amount} रुपये ज़्यादा है।`
    : `अच्छे महीने में लगभग ${high} रुपये save हो सकते हैं, और कमज़ोर महीने में इसे चलाने का खर्च savings से लगभग ${-low} रुपये ज़्यादा हो सकता है।`}`;
}
/** Also written here, because the model often left it out of a very full plan. "" when most of the harvest is eaten. */
function surplusLine({ surplusPercent }: PlannedFarmlet, language: LanguagePreference): string {
  if (surplusPercent < MUCH_SURPLUS_PERCENT) return '';
  return {
    en: `About ${surplusPercent}% of the harvest is more than you buy now, so plan to share or sell it.`,
    hi: `फसल का लगभग ${surplusPercent}% हिस्सा आपकी अभी की ख़रीद से ज़्यादा है, इसलिए उसे बाँटने या बेचने की सोचें।`,
    hinglish: `Harvest का लगभग ${surplusPercent}% हिस्सा आपकी अभी की shopping से ज़्यादा है, इसलिए उसे बाँटने या बेचने की सोचें।`,
  }[language];
}
function template(plan: PlannedFarmlet, language: LanguagePreference): string {
  const lead = { en: `I suggest the ${plan.title} plan: ${plan.tagline}.`, hi: `मेरा सुझाव है ${plan.title}।`, hinglish: `मेरा suggestion है ${plan.title}।` }[language];
  return [lead, moneyLine(plan, language), surplusLine(plan, language)].filter(Boolean).join(' ');
}
const NO_ANSWER: Record<LanguagePreference, string> = {
  en: 'I cannot answer that right now. Here is the plan in short.',
  hi: 'मैं अभी इसका जवाब नहीं दे सकती। योजना संक्षेप में यह है।',
  hinglish: 'मैं अभी इसका answer नहीं दे सकती। Plan short में यह है।',
};

const EXPLANATION = object({ cannotGrow: { type: 'string' }, grows: { type: 'string' }, warning: { type: 'string' } });

/**
 * A short spoken recommendation: what cannot grow, what will, the money and one
 * warning. The money sentence is ours. Falls back to a template when GLM is
 * unavailable or its reply does not hold up.
 */
export async function explainPlans(plans: PlannedFarmlet[], consume: PlannerHousehold): Promise<string> {
  const pick = recommendPlan(plans), language = consume.preferredLanguage;
  if (!pick) return '';
  const missing = (consume.wantsToGrow ?? []).filter((id) => !pick.harvest.some(({ cropId }) => cropId === id));
  const allFacts = JSON.stringify({
    plan: withoutMoney(pick), family: family(consume), askedForButNotGrown: missing.map(cropName), crops: growingFacts(pick.harvest.map(({ cropId }) => cropId)),
  });
  const facts = language === 'en' ? allFacts.replace(/, in Hindi [\p{Script=Devanagari}\s]+/gu, '') : allFacts;
  const answer = await askModel<Record<'cannotGrow' | 'grows' | 'warning', unknown>, string>([
    {
      role: 'system',
      content: `You explain a plan for a balcony garden that grows in water to an Indian family. Write in ${LANGUAGE[language]}. Fill in three texts of one short sentence each, at most 20 words:
- cannotGrow: which crops in askedForButNotGrown are left out, and why. The reason is in the warnings. "" if that list is empty.
- grows: what they will grow and in what, and one reason from the facts why it suits them. If the brightest spot gets fewer hours of sun than these crops grow best with, say instead that they will grow slowly there.
- warning: the one thing they most need to know before they start, such as fixing a tall rack, weight or daily work.
Speak to the family as "you", never as "I" or "we". ${SPEAK_TO_THEM[language]} Use complete sentences.
If you say how much sun there is, give the hours at this balcony's brightest spot.
Do not mention how much of the harvest is surplus, the setup cost, savings, losses or payback. The family is told those separately. ${RULES}`,
    },
    { role: 'user', content: facts },
  ], EXPLANATION, facts, (raw) => {
    const [cannotGrow, grows, warning] = [missing.length ? clean(raw.cannotGrow) : '', clean(raw.grows), clean(raw.warning)];
    if (!grows || !warning || (missing.length && !cannotGrow)) throw new Error('it left out a part');
    const texts = [cannotGrow, grows, warning].filter(Boolean);
    if (texts.some((text) => wordsIn(text) > MAX_SENTENCE_WORDS)) throw new Error('it was too long to listen to');
    if (language !== 'en' && !texts.every((text) => /\p{Script=Devanagari}/u.test(text))) throw new Error('it was not in the family\'s script');
    if (language === 'en' && texts.some((text) => /(?!\p{Script=Latin})\p{L}/u.test(text))) throw new Error('it was not in English');
    if (texts.some((text) => /हूँ|हूं/.test(text))) throw new Error('it spoke as "I", and the family does the growing');
    return { told: [cannotGrow, grows, moneyLine(pick, language), surplusLine(pick, language), warning].filter(Boolean).join(' '), texts };
  });
  return answer?.told ?? template(pick, language);
}

const KINDS = ['answered', 'change_request', 'not_known'] as const;
const ANSWER = object({ kind: { type: 'string', enum: KINDS }, answer: { type: 'string' } });

/** Earlier questions in the same chat, oldest first, so that "and why not mint?" makes sense */
export interface AskedBefore { question: string; answer: string }

/**
 * Answers a family's question about one plan, in any language. `kind` is
 * `change_request` when they want a different plan: offer them the redesign
 * box with the same words. The answer itself never changes a plan.
 */
export async function askAboutPlan(question: string, plan: PlannedFarmlet, consume: PlannerHousehold, { others = [], before = [] }: { others?: PlannedFarmlet[]; before?: AskedBefore[] } = {}): Promise<PlanAnswer> {
  const asked = question.trim().slice(0, MAX_QUESTION_CHARS);
  const saves = others.find((other) => other.id !== plan.id && other.economics.monthlyNetSavingsInr > 0);
  const facts = JSON.stringify({
    plan: detail(plan), otherPlansTheyCanPick: others.filter(({ id }) => id !== plan.id).map(summary), family: family(consume),
    ...(plan.economics.monthlyNetSavingsInr <= 0 && saves ? { planThatSavesMoney: `${saves.title}, which ${outcome(rangeOf(saves).monthlyNetInr)}` } : {}),
    crops: growingFacts([...plan.harvest.map(({ cropId }) => cropId), ...(consume.wantsToGrow ?? [])]),
  });
  // Each amount has one meaning, so using one twice in a short answer means it was given two.
  const amounts = [plan.economics.monthlyElectricityAndNutrientInr, plan.economics.monthlyGrossSavingsInr, ...rangeOf(plan).monthlyNetInr.map(Math.abs)];
  const earlier = before.slice(-3).flatMap(({ question: q, answer: a }): ChatMessage[] => [
    { role: 'user', content: String(q).slice(0, MAX_QUESTION_CHARS) }, { role: 'assistant', content: String(a).slice(0, MAX_ANSWER_CHARS) },
  ]);
  const reply = asked ? await askModel<{ kind: PlanAnswer['kind']; answer: unknown }, Omit<PlanAnswer, 'model'>>([
    {
      role: 'system',
      content: `You answer an Indian family's questions about the balcony garden planned for them. Reply in the language of the question. If that is unclear, use ${LANGUAGE[consume.preferredLanguage]}. In Hindi or Hinglish, speak as a woman when you say "I" ("मैं बना सकती हूँ"). If you say how much sun there is, give the hours at this balcony's brightest spot. Use at most 3 short sentences, under 50 words in all, and answer the question first. Add nothing they did not ask about. If they ask why the plan loses money and planThatSavesMoney is given, name that plan. What a plan saves or loses is a range: always give both of its numbers. ${RULES}

Set kind to:
- "answered" when the facts answer the question.
- "change_request" when they want the plan itself to be different, such as cheaper or without a crop. Say you can redraw it, and do not promise what the new plan will be.
- "not_known" when the facts do not answer it, or it is not about this garden. Say you do not know, and name one thing about the plan you can explain.

FACTS:
${facts}`,
    },
    ...earlier, { role: 'user', content: asked },
    // Numbers from the question may be repeated: "3000 rupees is not enough because..."
  ], ANSWER, `${facts} ${asked}`, ({ kind, answer: raw }) => {
    const answer = clean(raw), numbers = numbersIn(answer);
    if (!answer) throw new Error('it gave no answer');
    if (wordsIn(answer) > MAX_ANSWER_WORDS || answer.length > MAX_ANSWER_CHARS) throw new Error('it was too long to listen to');
    if (amounts.some((amount) => amount > 0 && numbers.filter((value) => value === amount).length > 1)) throw new Error('it used one amount for two things');
    return { told: { kind: KINDS.find((value) => value === kind) ?? 'answered', answer }, texts: [answer] };
  }) : null;
  if (!reply) return { kind: 'not_known', answer: `${NO_ANSWER[consume.preferredLanguage]} ${template(plan, consume.preferredLanguage)}` };
  return { ...reply.told, model: reply.model };
}
