/** Turns a plan into dated tasks, with a short script for Bulbul on each one. */
import type { CareSchedule, CareTask, CropSpec, FarmletPlan, LanguagePreference } from '@/types/contracts';
import { CROP_EXTRAS, CROPS, isCropId, type FeedGroup } from '@/data/crops';
import type { TankPlan } from './types';

/**
 * Per litre, of Part A and of Part B, once plants are established. Estimates,
 * taking 5 ml per litre as about EC 2; the bottle's own chart comes first.
 */
const FULL_DOSE_ML_PER_LITRE: Record<FeedGroup, number> = { mild: 3.5, medium: 5, strong: 6 };
const FEED_NAMES: Record<FeedGroup, Script> = {
  mild: { en: 'Mild tanks', hi: 'हल्की खुराक वाले टैंक', hinglish: 'mild feed वाले tank' },
  medium: { en: 'Leafy tanks', hi: 'पत्तेदार सब्ज़ी वाले टैंक', hinglish: 'leafy tank' },
  strong: { en: 'Fruit buckets', hi: 'फल वाली बाल्टियाँ', hinglish: 'fruit वाली buckets' },
};
const SOLUTION_CHANGE_DAYS = 21;

type Script = Record<LanguagePreference, string>;

/** A window all crops in one tank can share; the midpoint when none exists. */
function sharedRange(ranges: [number, number][]): [number, number] {
  const low = Math.max(...ranges.map(([min]) => min));
  const high = Math.min(...ranges.map(([, max]) => max));
  if (low <= high) return [low, high];
  const middle = Number(((low + high) / 2).toFixed(1));
  return [Number((middle - 0.1).toFixed(1)), Number((middle + 0.1).toFixed(1))];
}

const names = (crops: CropSpec[], language: LanguagePreference): string =>
  crops.map((crop) => (language === 'en' ? crop.name.replace(/\s*\(.*\)/, '') : crop.hindiName)).join(', ');

interface FeedMix { feed: FeedGroup; tanks: number; liters: number; fullMl: number; halfMl: number; ec: string; ph: string }

/** Tanks with the same feed are mixed the same way, so they share one line of instructions. */
function feedMixes(plan: FarmletPlan & { tanks?: TankPlan[] }, crops: CropSpec[]): FeedMix[] {
  const tanks = plan.tanks ?? plan.structures.filter((s) => s.reservoirLiters > 0).map((s) => ({
    liters: s.reservoirLiters, feed: 'medium' as const, cropIds: crops.map(({ id }) => id),
  }));
  return (['mild', 'medium', 'strong'] as const).flatMap((feed) => {
    const same = tanks.filter((tank) => tank.feed === feed);
    if (!same.length) return [];
    const liters = same.reduce((sum, tank) => sum + tank.liters, 0);
    const grown = crops.filter(({ id }) => same.some((tank) => tank.cropIds.includes(id)));
    const fullMl = Math.round(liters * FULL_DOSE_ML_PER_LITRE[feed]);
    return [{
      feed, tanks: same.length, liters, fullMl, halfMl: Math.round(fullMl / 2),
      ec: sharedRange(grown.map((crop) => crop.ecRange)).join('–'), ph: sharedRange(grown.map((crop) => crop.phRange)).join('–'),
    }];
  });
}

export function generateCareSchedule(plan: FarmletPlan & { tanks?: TankPlan[] }, language: LanguagePreference = 'hinglish'): CareSchedule {
  const crops = [...new Set(plan.placements.map(({ cropId }) => cropId))].filter(isCropId).map((id) => CROPS[id]);
  if (!crops.length) return { planId: plan.id, totalWeeks: 0, tasks: [] };

  const slowest = Math.max(...crops.map((crop) => crop.daysToFirstHarvest));
  const totalWeeks = Math.min(13, Math.max(6, Math.ceil((slowest + 7) / 7)));
  const lastDay = totalWeeks * 7;
  const mixes = feedMixes(plan, crops);
  const litres = mixes.reduce((sum, mix) => sum + mix.liters, 0);
  const pump = plan.structures.map((s) => s.pumpSpec).find((spec) => spec.watts > 0);
  const waterPump = pump && pump.gph > 0 ? pump : undefined;

  const oneMix = mixes.length === 1;
  /** One clause per feed strength, naming the tanks only when there is more than one strength */
  const perFeed = (line: (mix: FeedMix) => string, spoken: LanguagePreference = 'en', joiner = '. ') =>
    mixes.map((mix) => (oneMix ? line(mix) : `${FEED_NAMES[mix.feed][spoken]}: ${line(mix)}`)).join(joiner);
  const split = (mix: FeedMix) => (mix.tanks > 1 ? `, shared equally between ${mix.tanks} tanks` : '');
  const total = (key: 'fullMl' | 'halfMl') => mixes.reduce((sum, mix) => sum + mix[key], 0);
  const more = (mix: FeedMix) => mix.fullMl - mix.halfMl;
  const phText = perFeed((mix) => mix.ph, 'en', '; ');
  const ecText = perFeed((mix) => mix.ec, 'en', '; ');

  const tasks: CareTask[] = [];
  const add = (
    day: number, slug: string, title: string, category: CareTask['category'],
    instructions: string, script: Script, estimatedMinutes: number,
  ) => {
    if (day > lastDay) return;
    tasks.push({
      id: `${plan.id}-d${day}-${slug}`, week: Math.ceil(day / 7), day, title, category,
      instructions, voiceScript: script[language], estimatedMinutes,
    });
  };

  add(1, 'assemble', 'Assemble and leak-test', 'setup',
    `Set up ${plan.structures.map((s) => s.label).join(', ')}. Fill with plain water and check for leaks for one hour.`,
    {
      en: 'Day one! Set everything up, fill it with plain water, and check for leaks for one hour.',
      hi: 'आज पहला दिन है। पूरा सिस्टम लगाइए, सादा पानी भरिए, और एक घंटे तक देखिए कि कहीं से रिसाव तो नहीं है।',
      hinglish: 'आज day one है! पूरा system लगाइए, सादा पानी भरिए, और एक घंटे तक leak check कीजिए।',
    }, 60);
  add(2, 'sow', 'Sow seeds in moist plugs', 'setup',
    `Soak the plugs in plain water and sow ${names(crops, 'en')}, 2 to 3 seeds each. Keep them shaded and moist.`,
    {
      en: `Soak the plugs and sow ${names(crops, 'en')}, two or three seeds in each. Keep them in the shade.`,
      hi: `प्लग भिगोइए और ${names(crops, 'hi')} के दो-तीन बीज हर प्लग में लगाइए। इन्हें छाया में रखिए।`,
      hinglish: `Plugs भिगोइए और हर plug में ${names(crops, 'hinglish')} के दो-तीन seeds लगाइए। इन्हें छाया में रखिए।`,
    }, 25);
  if (pump) {
    add(3, 'power', waterPump ? 'Set the pump timer' : 'Start the air pump', 'setup',
      `${pump.modelLabel}: ${pump.timerSchedule}. Keep the plug and socket above water level and out of the rain.`,
      {
        en: 'Switch on the pump and check its schedule. Keep the plug dry and above the water level.',
        hi: 'पंप चालू कीजिए और उसका समय जाँचिए। प्लग को सूखा और पानी से ऊपर रखिए।',
        hinglish: 'Pump on कीजिए और उसका timer check कीजिए। Plug को सूखा और पानी से ऊपर रखिए।',
      }, 10);
  }
  add(8, 'thin', 'Keep the strongest seedling', 'pruning',
    'Snip the weaker seedlings so one healthy plant is left in each plug. Leave 3 to 4 in dhaniya and methi plugs. Re-sow any that did not sprout.',
    {
      en: 'Keep the strongest seedling in each plug and snip the rest. Re-sow any empty plugs.',
      hi: 'हर प्लग में सबसे मज़बूत पौधा रखिए और बाकी काट दीजिए। खाली प्लग में फिर से बीज लगाइए।',
      hinglish: 'हर plug में सबसे strong पौधा रखिए और बाकी काट दीजिए। खाली plugs में फिर से seeds लगाइए।',
    }, 15);
  add(14, 'transplant', `Transplant with half-strength feed (${total('halfMl')} ml A + ${total('halfMl')} ml B)`, 'nutrients',
    `Fill the tanks (${litres} L in all). Stir in Part A first, then Part B; never mix the two undiluted. ${perFeed((mix) => `${mix.halfMl} ml of each for ${mix.liters} L${split(mix)}, pH ${mix.ph}`)}. Then move the seedlings in.`,
    {
      en: `Fill the tanks. Stir in Part A first, then the same amount of Part B. ${perFeed((mix) => `${mix.halfMl} millilitres of each`, 'en')}. Now move the seedlings in.`,
      hi: `टैंक में पानी भरिए। पहले पार्ट A मिलाइए, फिर उतना ही पार्ट B। ${perFeed((mix) => `दोनों ${mix.halfMl} मिलीलीटर`, 'hi', '। ')}। अब पौधे लगाइए।`,
      hinglish: `Tank में पानी भरिए। पहले Part A mix कीजिए, फिर उतना ही Part B। ${perFeed((mix) => `दोनों ${mix.halfMl} ml`, 'hinglish', '। ')}। अब पौधे लगाइए।`,
    }, 40);
  add(21, 'full-dose', 'Move to full-strength feed', 'nutrients',
    `Add more Part A, stir, then the same of Part B. ${perFeed((mix) => `${more(mix)} ml of each${split(mix)}, target EC ${mix.ec}`)}.`,
    {
      en: `The plants are ready for full feed. Add Part A, stir, then the same of Part B. ${perFeed((mix) => `${more(mix)} millilitres of each`, 'en')}.`,
      hi: `अब पौधों को पूरी खुराक चाहिए। पार्ट A मिलाइए, फिर उतना ही पार्ट B। ${perFeed((mix) => `दोनों ${more(mix)} मिलीलीटर`, 'hi', '। ')}।`,
      hinglish: `अब पौधों को full dose चाहिए। Part A mix कीजिए, फिर उतना ही Part B। ${perFeed((mix) => `दोनों ${more(mix)} ml`, 'hinglish', '। ')}।`,
    }, 10);

  for (let week = 3; week <= totalWeeks; week++) {
    for (const offset of [3, 6]) {
      add((week - 1) * 7 + offset, 'check', oneMix ? `Check water, pH and EC (pH ${phText}, EC ${ecText})` : 'Check water, pH and EC in every tank', 'water_ph_ec',
        `Top up with plain water to the mark${mixes.some(({ feed }) => feed === 'strong') ? '. Fruit buckets drink the most, so look at them every day or two' : ''}. Right pH: ${phText}. Right EC in mS/cm, if you have a meter: ${ecText}. Add water if EC is high, A+B if it is low.`,
        {
          en: `Top up the water and check the pH. The right range: ${perFeed((mix) => mix.ph.replace('–', ' to '), 'en', ', ')}.`,
          hi: `पानी का स्तर पूरा कीजिए और pH जाँचिए। ${perFeed((mix) => `${mix.ph.replace('–', ' से ')} के बीच`, 'hi', ', ')} होना चाहिए।`,
          hinglish: `पानी top up कीजिए और pH check कीजिए। ${perFeed((mix) => `${mix.ph.replace('–', ' से ')} के बीच`, 'hinglish', ', ')} होना चाहिए।`,
        }, 8);
    }
  }
  for (let day = 14 + SOLUTION_CHANGE_DAYS + 7; day <= lastDay; day += SOLUTION_CHANGE_DAYS) {
    add(day, 'change', `Change the nutrient solution (${litres} L, ${total('fullMl')} ml A + ${total('fullMl')} ml B)`, 'nutrients',
      `Pour the old solution on your potted plants. Refill, stir in Part A, then Part B. ${perFeed((mix) => `${mix.fullMl} ml of each for ${mix.liters} L${split(mix)}`)}.`,
      {
        en: `Time for fresh solution. Refill the tanks, then add Part A and the same of Part B. ${perFeed((mix) => `${mix.fullMl} millilitres of each`, 'en')}. Give the old water to your potted plants.`,
        hi: `आज घोल बदलना है। नया पानी भरिए, पार्ट A मिलाइए, फिर उतना ही पार्ट B। ${perFeed((mix) => `दोनों ${mix.fullMl} मिलीलीटर`, 'hi', '। ')}। पुराना पानी गमलों में डाल दीजिए।`,
        hinglish: `आज nutrient solution change करना है। नया पानी भरिए, Part A mix कीजिए, फिर उतना ही Part B। ${perFeed((mix) => `दोनों ${mix.fullMl} ml`, 'hinglish', '। ')}। पुराना पानी गमलों में डाल दीजिए।`,
      }, 30);
  }
  if (waterPump) {
    for (let day = 28; day <= lastDay; day += 14) {
      add(day, 'filter', 'Unplug and clean the pump filter', 'setup',
        'Unplug the pump first. Rinse the filter sponge, clear any roots from the inlet, then restart and check the flow.',
        {
          en: 'Unplug the pump first, then rinse its filter and clear away any roots.',
          hi: 'पहले पंप का प्लग निकालिए, फिर फ़िल्टर धोइए और फँसी हुई जड़ें हटाइए।',
          hinglish: 'पहले pump का plug निकालिए, फिर filter धोइए और फँसी हुई जड़ें हटाइए।',
        }, 12);
    }
  }

  const bushy = crops.filter(({ id }) => id === 'basil' || id === 'pudina');
  if (bushy.length) {
    add(29, 'pinch', `Pinch the tops: ${names(bushy, 'en')}`, 'pruning',
      'Pinch just above a pair of leaves so each stem branches into two.',
      {
        en: `Pinch the growing tips of the ${names(bushy, 'en')} so the plants turn bushy.`,
        hi: `${names(bushy, 'hi')} की ऊपरी कोंपलें तोड़िए ताकि पौधा घना बने।`,
        hinglish: `${names(bushy, 'hinglish')} के tops pinch कीजिए ताकि पौधा घना बने।`,
      }, 5);
  }
  const fruiting = crops.filter(({ category }) => category === 'fruiting');
  if (fruiting.length) {
    add(36, 'support', `Tie up and trim: ${names(fruiting, 'en')}`, 'pruning',
      'Tie stems loosely to a stake or string and remove yellow lower leaves and tomato side shoots.',
      {
        en: `Tie the ${names(fruiting, 'en')} loosely to a support and remove any yellow lower leaves.`,
        hi: `${names(fruiting, 'hi')} को सहारे से ढीला बाँधिए और नीचे के पीले पत्ते हटाइए।`,
        hinglish: `${names(fruiting, 'hinglish')} को support से ढीला बाँधिए और नीचे के पीले पत्ते हटाइए।`,
      }, 15);
    add(50, 'pollinate', 'Help the flowers set fruit', 'pruning',
      'On dry mornings, tap the flowering stems or brush the flowers gently. Repeat every 2 to 3 days while the plants flower.',
      {
        en: 'If you see flowers, tap the stems gently in the morning. That helps them turn into fruit.',
        hi: 'अगर फूल दिखें, तो सुबह डंठल को हल्के से थपथपाइए। इससे फल बनने में मदद मिलती है।',
        hinglish: 'अगर flowers दिखें, तो सुबह stem को हल्के से tap कीजिए। इससे fruit बनने में help मिलती है।',
      }, 5);
  }

  const harvests = new Map<number, CropSpec[]>();
  for (const crop of crops) {
    const style = CROP_EXTRAS[crop.id as keyof typeof CROP_EXTRAS].harvestStyle;
    const every = style === 'picking' ? 7 : style === 'regrow' ? 14 : crop.daysToFirstHarvest;
    for (let day = crop.daysToFirstHarvest; day <= lastDay; day += every) {
      harvests.set(day, [...(harvests.get(day) ?? []), crop]);
    }
  }
  const HOW = {
    regrow: 'cut the outer growth and leave the centre to regrow',
    resow: 'harvest the plant and re-sow the pod the same day',
    picking: 'pick what is ripe',
  };
  for (const [day, ready] of harvests) {
    const how = ready.map((c) => `${names([c], 'en')}: ${HOW[CROP_EXTRAS[c.id as keyof typeof CROP_EXTRAS].harvestStyle]}`);
    add(day, 'harvest', `Harvest: ${names(ready, 'en')}`, 'harvest',
      `${how.join('. ')}. Dates are estimates, so wait a few days if plants look small.`,
      {
        en: `Good news! Your ${names(ready, 'en')} should be ready to harvest today.`,
        hi: `बधाई हो! आज आपका ${names(ready, 'hi')} काटने के लिए तैयार होना चाहिए।`,
        hinglish: `बधाई हो! आज आपका ${names(ready, 'hinglish')} harvest के लिए ready होना चाहिए।`,
      }, 10 + 5 * ready.length);
  }

  tasks.sort((a, b) => a.day - b.day);
  return { planId: plan.id, totalWeeks, tasks };
}
