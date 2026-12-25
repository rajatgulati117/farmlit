/** Turns a plan into dated tasks, with a short script for Bulbul on each one. */
import type { CareSchedule, CareTask, CropSpec, FarmletPlan, LanguagePreference } from '@/types/contracts';
import { CROP_EXTRAS, CROPS, isCropId } from '@/data/crops';

/** Per litre, of Part A and of Part B, once plants are established */
export const FULL_DOSE_ML_PER_LITRE = 5;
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

export function generateCareSchedule(plan: FarmletPlan, language: LanguagePreference = 'hinglish'): CareSchedule {
  const crops = [...new Set(plan.placements.map(({ cropId }) => cropId))].filter(isCropId).map((id) => CROPS[id]);
  if (!crops.length) return { planId: plan.id, totalWeeks: 0, tasks: [] };

  const slowest = Math.max(...crops.map((crop) => crop.daysToFirstHarvest));
  const totalWeeks = Math.min(13, Math.max(6, Math.ceil((slowest + 7) / 7)));
  const lastDay = totalWeeks * 7;
  const litres = plan.structures.reduce((sum, s) => sum + s.reservoirLiters, 0);
  const fullMl = Math.round(litres * FULL_DOSE_ML_PER_LITRE);
  const halfMl = Math.round(fullMl / 2);
  const tanks = plan.structures.filter((s) => s.reservoirLiters > 0).length;
  const split = tanks > 1 ? ` Split it equally between the ${tanks} crates.` : '';
  const [ecLow, ecHigh] = sharedRange(crops.map((crop) => crop.ecRange));
  const [phLow, phHigh] = sharedRange(crops.map((crop) => crop.phRange));
  const pump = plan.structures.map((s) => s.pumpSpec).find((spec) => spec.watts > 0);
  const waterPump = pump && pump.gph > 0 ? pump : undefined;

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
  add(14, 'transplant', `Transplant with half-strength feed (${halfMl} ml A + ${halfMl} ml B)`, 'nutrients',
    `Fill to ${litres} L. Stir in ${halfMl} ml of Part A, then ${halfMl} ml of Part B; never mix the two undiluted.${split} Adjust pH to ${phLow}–${phHigh}, then move the seedlings in.`,
    {
      en: `Fill ${litres} litres of water. Add ${halfMl} millilitres of Part A, stir, then ${halfMl} of Part B. Now move the seedlings in.`,
      hi: `${litres} लीटर पानी भरिए। पहले ${halfMl} मिलीलीटर पार्ट A मिलाइए, फिर ${halfMl} मिलीलीटर पार्ट B। अब पौधे लगाइए।`,
      hinglish: `${litres} लीटर पानी भरिए। पहले ${halfMl} ml Part A mix कीजिए, फिर ${halfMl} ml Part B। अब पौधे लगाइए।`,
    }, 40);
  add(21, 'full-dose', `Move to full-strength feed (add ${fullMl - halfMl} ml A + ${fullMl - halfMl} ml B)`, 'nutrients',
    `Add another ${fullMl - halfMl} ml of Part A, stir, then ${fullMl - halfMl} ml of Part B.${split} Target EC ${ecLow}–${ecHigh}.`,
    {
      en: `The plants are ready for full feed. Add ${fullMl - halfMl} millilitres of Part A, stir, then the same of Part B.`,
      hi: `अब पौधों को पूरी खुराक चाहिए। ${fullMl - halfMl} मिलीलीटर पार्ट A मिलाइए, फिर उतना ही पार्ट B।`,
      hinglish: `अब पौधों को full dose चाहिए। ${fullMl - halfMl} ml Part A mix कीजिए, फिर उतना ही Part B।`,
    }, 10);

  for (let week = 3; week <= totalWeeks; week++) {
    for (const offset of [3, 6]) {
      add((week - 1) * 7 + offset, 'check', `Check water, pH and EC (pH ${phLow}–${phHigh}, EC ${ecLow}–${ecHigh})`, 'water_ph_ec',
        `Top up with plain water to the mark. Keep pH at ${phLow}–${phHigh}. If you have a meter, keep EC at ${ecLow}–${ecHigh} mS/cm: add water if it is high, A+B if it is low.`,
        {
          en: `Top up the water and check the pH. It should be between ${phLow} and ${phHigh}.`,
          hi: `पानी का स्तर पूरा कीजिए और pH जाँचिए। यह ${phLow} से ${phHigh} के बीच होना चाहिए।`,
          hinglish: `पानी top up कीजिए और pH check कीजिए। ये ${phLow} से ${phHigh} के बीच होना चाहिए।`,
        }, 8);
    }
  }
  for (let day = 14 + SOLUTION_CHANGE_DAYS + 7; day <= lastDay; day += SOLUTION_CHANGE_DAYS) {
    add(day, 'change', `Change the nutrient solution (${litres} L, ${fullMl} ml A + ${fullMl} ml B)`, 'nutrients',
      `Pour the old solution on your potted plants. Refill ${litres} L with ${fullMl} ml of Part A, stir, then ${fullMl} ml of Part B.${split}`,
      {
        en: `Time for fresh solution. Refill ${litres} litres with ${fullMl} millilitres each of Part A and Part B. Give the old water to your potted plants.`,
        hi: `आज घोल बदलना है। ${litres} लीटर पानी में ${fullMl} मिलीलीटर पार्ट A और उतना ही पार्ट B मिलाइए। पुराना पानी गमलों में डाल दीजिए।`,
        hinglish: `आज nutrient solution change करना है। ${litres} लीटर पानी में ${fullMl} ml Part A और ${fullMl} ml Part B mix कीजिए। पुराना पानी गमलों में डाल दीजिए।`,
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
