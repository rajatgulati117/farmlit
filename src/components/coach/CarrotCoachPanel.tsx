'use client';

import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Circle,
  Clock,
  Globe,
  Loader2,
  Send,
  Volume2,
} from 'lucide-react';
import type { LanguagePreference } from '@/types/contracts';
import { useFarmletStore } from '@/store/useFarmletStore';
import { playSpeech, stopSpeaking } from '@/lib/clientMedia';
import { BomChecklist } from '@/components/dashboard/BomChecklist';

type CoachSection = 'journey' | 'setup' | 'farming';
type LessonLang = 'hinglish' | 'en' | 'hi';

interface FarmingLesson {
  id: string;
  week: string;
  mins: string;
  title: string;
  content: Record<
    LessonLang,
    { summary: string; bullets: string[]; voiceScript: string }
  >;
  sampleQuestions: string[];
}

const FARMING_LESSONS: FarmingLesson[] = [
  {
    id: 'lesson-ph-nutrients',
    week: 'Week 1–2',
    mins: '3 min',
    title: 'pH & Nutrients Made Ridiculously Simple',
    content: {
      en: {
        summary:
          'Plants drink nutrients cleanly only when water pH sits between 5.8 and 6.4. Too high, and leaves turn yellow even when the tank is full of food.',
        bullets: [
          'Dip one pH strip every Sunday morning — aim for pale yellow-green.',
          'If pH drifts above 6.8, add 1/4 teaspoon of food-grade vinegar or pH-Down.',
          'Top up plain tap water mid-week; only add fresh A+B nutrients when replacing the tank every 2 weeks.',
        ],
        voiceScript:
          'Keep your water pH between 5.8 and 6.4 by dipping one pH strip every Sunday morning. If it goes above 6.8, add a quarter teaspoon of vinegar. Top up plain water mid-week and add fresh A plus B nutrients every two weeks.',
      },
      hinglish: {
        summary:
          'Plants nutrients tabhi absorb karte hain jab paani ka pH 5.8 se 6.4 ke beech ho. Agar pH zyada ho gaya, toh nutrients hone ke baad bhi patte peele padne lagte hain.',
        bullets: [
          'Har Sunday subah ek pH strip dip karein — halki yellow-green color perfect hai.',
          'Agar pH 6.8 se upar jaaye, toh sirf 1/4 chammach vinegar ya pH-Down daalein.',
          'Hafte ke beech mein saada paani top-up karein; naya A+B nutrient har 2 hafte mein daalein.',
        ],
        voiceScript:
          'Har Sunday subah ek pH strip check karein aur pH ko 5.8 se 6.4 ke beech rakhein. Agar pH zyada ho toh chauthai chammach vinegar daalein, aur hafte ke beech sirf saada paani top-up karein.',
      },
      hi: {
        summary:
          'पौधे पोषक तत्व तभी सही से सोखते हैं जब पानी का pH 5.8 से 6.4 के बीच हो। pH ज़्यादा होने पर पत्तियाँ पीली पड़ने लगती हैं।',
        bullets: [
          'हर रविवार सुबह एक pH स्ट्रिप से जाँच करें — हल्का पीला-हरा रंग सबसे अच्छा है।',
          'यदि pH 6.8 से ऊपर जाए, तो चौथाई चम्मच सिरका या pH-Down मिलाएँ।',
          'सप्ताह के बीच केवल सादा पानी भरें; नया A+B न्यूट्रिएंट हर 2 सप्ताह में डालें।',
        ],
        voiceScript:
          'हर रविवार सुबह pH स्ट्रिप से पानी की जाँच करें और pH को 5.8 से 6.4 के बीच रखें। ज़्यादा होने पर चौथाई चम्मच सिरका मिलाएँ।',
      },
    },
    sampleQuestions: [
      'Can I use RO water in my tank?',
      'What if I miss a Sunday pH check?',
    ],
  },
  {
    id: 'lesson-cut-and-come-again',
    week: 'Week 3–4',
    mins: '2 min',
    title: 'Cut-and-Come-Again Harvesting (3× More Yield)',
    content: {
      en: {
        summary:
          'Never pull the whole Palak or Dhaniya plant out! Snip only the outer leaves and the same pod keeps producing for 8–10 weeks.',
        bullets: [
          'Always leave the tiny center crown leaves untouched — that is the growth engine.',
          'Harvest early in the morning when leaves are crisp and full of flavor.',
          'Snip Pudina right above a leaf node so two new branches shoot out.',
        ],
        voiceScript:
          'Never pull out the whole palak or dhaniya plant. Snip only the outer leaves in the morning and leave the small center leaves untouched so the pod keeps regrowing for eight to ten weeks.',
      },
      hinglish: {
        summary:
          'Palak ya Dhaniya ko kabhi jad se mat ukhaadein! Sirf bahar ke bade patte kaatein aur wahi pod 8–10 hafte tak sabzi deta rahega.',
        bullets: [
          'Beech ke chhote naye patte hamesha chhod dein — wahi se naya growth aata hai.',
          'Subah jaldi harvest karein jab patte sabse fresh aur crispy hote hain.',
          'Pudina ko leaf-node ke theek upar se kaatein taaki 2 nayi branches niklein.',
        ],
        voiceScript:
          'Palak aur dhaniya ko kabhi jad se mat ukhaadein. Sirf bahar ke bade patte subah kaatein aur beech ke chhote patte chhod dein, taaki wahi pod aath se das hafte tak harvest deta rahe.',
      },
      hi: {
        summary:
          'पालक या धनिया को कभी जड़ से न उखाड़ें! केवल बाहरी बड़े पत्ते काटें, जिससे एक ही पॉड 8–10 सप्ताह तक उपज देता रहेगा।',
        bullets: [
          'बीच के छोटे नए पत्ते हमेशा छोड़ दें।',
          'सुबह जल्दी कटाई करें जब पत्ते सबसे ताज़ा होते हैं।',
          'पुदीना को गांठ के ठीक ऊपर से काटें ताकि दो नई टहनियाँ निकलें।',
        ],
        voiceScript:
          'पालक या धनिया को जड़ से न उखाड़ें। सुबह केवल बाहरी बड़े पत्ते काटें और बीच के छोटे पत्ते छोड़ दें।',
      },
    },
    sampleQuestions: [
      'When is my very first harvest ready?',
      'Do I need special pruning scissors?',
    ],
  },
  {
    id: 'lesson-summer-heat',
    week: 'Week 5–6',
    mins: '3 min',
    title: 'Keeping Roots Cool in Indian Summers',
    content: {
      en: {
        summary:
          'Warm tank water holds less oxygen. Keeping your reservoir shaded keeps roots creamy white and fast-growing.',
        bullets: [
          'Shade the reservoir base from direct afternoon glare using a light cloth or stand.',
          'On 38°C+ days, drop one sealed frozen water bottle into the tank at 2 PM.',
          'If leaves droop at noon but perk up by 6 PM, that is normal heat pause — do not over-fertilize.',
        ],
        voiceScript:
          'Warm tank water holds less oxygen. Keep your reservoir shaded from afternoon sun, and on very hot days above 38 degrees, drop one sealed frozen water bottle into the tank at 2 PM.',
      },
      hinglish: {
        summary:
          'Garam tank paani mein oxygen kam ho jaati hai. Tank ko chhaon mein rakhne se jadein safed aur healthy rehti hain.',
        bullets: [
          'Dopahar ki tez dhoop se tank ko bachane ke liye safed kapde ya shade ka use karein.',
          '38°C+ garmi mein dopahar 2 baje ek frozen paani ki bottle tank mein daal dein.',
          'Agar patte dopahar ko thode jhuk jaayein par shaam ko theek ho jaayein, toh ghabrayein nahi.',
        ],
        voiceScript:
          'Garam paani mein oxygen kam ho jaati hai. Tank ko dopahar ki dhoop se bachayein aur tez garmi mein ek frozen paani ki bottle tank mein rakh dein.',
      },
      hi: {
        summary:
          'गर्म पानी में ऑक्सीजन कम होती है। टैंक को छाया में रखने से जड़ें सफेद और स्वस्थ रहती हैं।',
        bullets: [
          'टैंक को सीधी दोपहर की धूप से बचाएँ।',
          '38°C से अधिक गर्मी में दोपहर 2 बजे एक जमी हुई पानी की बोतल टैंक में रखें।',
          'दोपहर में पत्तियाँ हल्की झुककर शाम को ठीक हो जाएँ तो यह सामान्य है।',
        ],
        voiceScript:
          'गर्म पानी में ऑक्सीजन कम होती है। टैंक को दोपहर की धूप से बचाएँ और अधिक गर्मी में जमी हुई पानी की बोतल रखें।',
      },
    },
    sampleQuestions: [
      'How often should I top up water in summer?',
      'Why do my leaves droop at 2 PM?',
    ],
  },
];

export function CarrotCoachPanel() {
  const {
    plans,
    lockedPlanId,
    selectedPlanId,
    careSchedules,
    completedTaskIds,
    toggleTaskCompleted,
    completedLessonIds,
    toggleLessonCompleted,
    household,
    setMainTab,
  } = useFarmletStore();

  const [section, setSection] = useState<CoachSection>('journey');
  const [openLessonId, setOpenLessonId] = useState<string | null>(null);
  const [lessonLang, setLessonLang] = useState<LessonLang>(
    household.preferredLanguage
  );
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [qaInput, setQaInput] = useState('');
  const [qaLoading, setQaLoading] = useState(false);
  const [qaAnswer, setQaAnswer] = useState<string | null>(null);

  const activePlanId = lockedPlanId ?? selectedPlanId;
  const plan = plans.find((p) => p.id === activePlanId) ?? plans[0];
  const schedule = careSchedules[activePlanId];

  // Gate until a plan is locked in Studio
  if (!lockedPlanId) {
    return (
      <div className="mx-auto max-w-md px-5 py-14 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-orange-200 bg-orange-50 text-2xl">
          🥕
        </div>
        <h2 className="mt-4 text-lg font-extrabold tracking-tight text-gray-900">
          Carrot Coach unlocks once you pick a plan
        </h2>
        <p className="mt-2 text-xs leading-relaxed text-gray-500">
          Finish your 3-step design in Studio and lock in your Farmlit plan —
          Carrot Coach will populate with your exact Setup Guide, hardware BOM,
          and week-by-week Farming Lessons.
        </p>
        <button
          type="button"
          onClick={() => setMainTab('studio')}
          className="mt-5 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-6 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-700"
        >
          Go to Studio
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    );
  }

  const handlePlayVoice = (id: string, script: string, lang: LanguagePreference) => {
    if (speakingId === id) {
      stopSpeaking();
      setSpeakingId(null);
      return;
    }
    setSpeakingId(id);
    void playSpeech(script, lang, undefined, () => setSpeakingId(null));
  };

  const askCoach = async (question: string, lessonTitle: string) => {
    const trimmed = question.trim();
    if (!trimmed || qaLoading) return;
    setQaLoading(true);
    setQaAnswer(null);
    try {
      const res = await fetch('/api/coach/qa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: trimmed,
          lessonTitle,
          planTitle: plan?.title,
          language: lessonLang,
        }),
      });
      const data = (await res.json()) as { answer?: string; error?: string };
      setQaAnswer(
        data.answer ??
          data.error ??
          'Keep your water pH near 6.0 and check the pump timer.'
      );
      setQaInput('');
    } finally {
      setQaLoading(false);
    }
  };

  const totalSetupSteps = schedule?.tasks.length ?? 0;
  const doneSetupSteps = schedule
    ? schedule.tasks.filter((t) => completedTaskIds.includes(t.id)).length
    : 0;
  const doneLessons = FARMING_LESSONS.filter((l) =>
    completedLessonIds.includes(l.id)
  ).length;
  const totalItems = totalSetupSteps + FARMING_LESSONS.length;
  const overallPct =
    totalItems > 0
      ? Math.round(((doneSetupSteps + doneLessons) / totalItems) * 100)
      : 0;

  const openLesson = FARMING_LESSONS.find((l) => l.id === openLessonId) ?? null;

  return (
    <div className="mx-auto max-w-2xl px-4 py-4 space-y-4">
      {/* Sub-navigation: Journey | 1. Setup | 2. Farming */}
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#f5f6f8] p-1">
        {(
          [
            { id: 'journey', label: 'Journey' },
            { id: 'setup', label: '1. Setup' },
            { id: 'farming', label: '2. Farming' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              setSection(tab.id);
              setOpenLessonId(null);
              setQaAnswer(null);
              stopSpeaking();
              setSpeakingId(null);
            }}
            className={`min-h-[36px] rounded-lg text-xs font-bold transition ${
              section === tab.id
                ? 'bg-white text-gray-900 shadow-2xs'
                : 'text-gray-500 hover:text-gray-800'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* SECTION 1: JOURNEY OVERVIEW */}
      {section === 'journey' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 tabular-nums">
            <div className="flex items-center justify-between text-xs font-bold text-emerald-800">
              <span>Your Hydroponic Journey ({plan?.title})</span>
              <span>{overallPct}% Complete</span>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-emerald-100">
              <div
                className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                style={{ width: `${overallPct}%` }}
              />
            </div>
            <div className="mt-2 text-[11px] text-emerald-800/80">
              Setup: {doneSetupSteps}/{totalSetupSteps} steps · Farming:{' '}
              {doneLessons}/{FARMING_LESSONS.length} lessons
            </div>
          </div>

          <div>
            <h2 className="text-lg font-extrabold tracking-tight text-gray-900">
              What to Expect (Weeks 1–8)
            </h2>
            <p className="mt-0.5 text-xs text-gray-500">
              Your clear roadmap from day-one setup to harvesting fresh balcony
              sabzi every week.
            </p>
          </div>

          <div className="space-y-3">
            <div className="rounded-2xl border border-emerald-600 bg-white p-4 ring-1 ring-emerald-600/15">
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                Week 1 · Setup &amp; First Sow
              </div>
              <div className="mt-1 text-sm font-bold text-gray-900">
                Part 1: Hardware BOM &amp; Assembly
              </div>
              <p className="mt-1 text-xs leading-relaxed text-gray-500">
                Gather your hardware parts (₹
                {plan?.economics.setupCostInr.toLocaleString('en-IN')} est.),
                assemble your system, mix Hydro A+B nutrients, and sow starter
                plugs.
              </p>
              <button
                type="button"
                onClick={() => setSection('setup')}
                className="mt-3 inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700"
              >
                Open Setup Guide
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="rounded-2xl border border-gray-200 bg-white p-4">
              <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                Weeks 2–3 · Sprouts
              </div>
              <div className="mt-1 text-sm font-bold text-gray-900">
                Green Shoots &amp; 5-Min Sunday pH Check
              </div>
              <p className="mt-1 text-xs leading-relaxed text-gray-500">
                First sprouts pop through cocopeat plugs. Only 5 minutes every
                Sunday to dip a pH strip and top up water.
              </p>
            </div>

            <div className="rounded-2xl border border-gray-200 bg-white p-4">
              <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                Weeks 4–5 · First Harvest
              </div>
              <div className="mt-1 text-sm font-bold text-gray-900">
                Snip Your First Dhaniya, Pudina &amp; Palak
              </div>
              <p className="mt-1 text-xs leading-relaxed text-gray-500">
                Use Cut-and-Come-Again harvesting so each pod keeps regrowing
                week after week.
              </p>
            </div>

            <div className="rounded-2xl border border-gray-200 bg-white p-4">
              <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                Weeks 6–8+ · Auto-Pilot
              </div>
              <div className="mt-1 text-sm font-bold text-gray-900">
                Steady ₹
                {Math.max(
                  0,
                  plan?.economics.monthlyNetSavingsInr ?? 0
                ).toLocaleString('en-IN')}
                /mo Savings Rhythm
              </div>
              <p className="mt-1 text-xs leading-relaxed text-gray-500">
                Your balcony runs on timer autopilot. Use Dr. Spinach anytime a
                leaf looks unusual.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 2: SETUP + BOM */}
      {section === 'setup' && (
        <div className="space-y-6">
          <BomChecklist />

          {schedule && (
            <div className="space-y-3">
              <div>
                <h3 className="text-base font-bold tracking-tight text-gray-900">
                  Step-by-Step Setup &amp; Care Tasks
                </h3>
                <p className="text-xs text-gray-500">
                  Tap any voice guide to hear instructions via Sarvam Bulbul
                </p>
              </div>

              {schedule.tasks.map((task) => {
                const done = completedTaskIds.includes(task.id);
                const isSpeaking = speakingId === task.id;
                return (
                  <div
                    key={task.id}
                    className={`rounded-2xl border p-4 transition ${
                      done
                        ? 'border-emerald-200 bg-emerald-50/40'
                        : 'border-gray-200 bg-white'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <button
                        type="button"
                        onClick={() => toggleTaskCompleted(task.id)}
                        className="mt-0.5 shrink-0"
                        aria-label={`Mark ${task.title} complete`}
                      >
                        {done ? (
                          <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                        ) : (
                          <Circle className="h-5 w-5 text-gray-300" />
                        )}
                      </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold uppercase text-emerald-700">
                            Week {task.week} · Day {task.day}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] text-gray-400 tabular-nums">
                            <Clock className="h-3 w-3" />
                            {task.estimatedMinutes}m
                          </span>
                        </div>
                        <div
                          className={`mt-1.5 text-sm font-semibold ${
                            done ? 'line-through text-gray-400' : 'text-gray-900'
                          }`}
                        >
                          {task.title}
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-gray-600">
                          {task.instructions}
                        </p>
                        <button
                          type="button"
                          onClick={() =>
                            handlePlayVoice(
                              task.id,
                              task.voiceScript,
                              household.preferredLanguage
                            )
                          }
                          className={`mt-2.5 inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                            isSpeaking
                              ? 'border-amber-300 bg-amber-50 text-amber-800'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          }`}
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                          {isSpeaking ? 'Stop Voice Guide' : 'Play Voice Guide'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: FARMING ACADEMY (LIST OR LESSON DETAIL) */}
      {section === 'farming' && !openLesson && (
        <div className="space-y-3">
          <div>
            <h2 className="text-lg font-extrabold tracking-tight text-gray-900">
              Part 2: Farming Academy
            </h2>
            <p className="mt-0.5 text-xs text-gray-500">
              Short lessons with Sarvam Bulbul voice guides, multi-language
              reading, and live AI Q&amp;A.
            </p>
          </div>

          {FARMING_LESSONS.map((lesson) => {
            const done = completedLessonIds.includes(lesson.id);
            return (
              <button
                key={lesson.id}
                type="button"
                onClick={() => {
                  setOpenLessonId(lesson.id);
                  setQaAnswer(null);
                }}
                className={`flex w-full items-center gap-3.5 rounded-2xl border p-4 text-left transition ${
                  done
                    ? 'border-emerald-200 bg-emerald-50/40'
                    : 'border-gray-200 bg-white hover:border-emerald-400'
                }`}
              >
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#f5f6f8] text-emerald-700">
                  {done ? (
                    <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                  ) : (
                    <BookOpen className="h-5 w-5" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[10px] font-bold uppercase text-emerald-700">
                    {lesson.week} · {lesson.mins}
                  </div>
                  <div className="mt-0.5 text-sm font-bold text-gray-900">
                    {lesson.title}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5 text-[10px] font-semibold text-gray-500">
                    <span className="rounded-full bg-[#f5f6f8] px-2 py-0.5">
                      Bulbul Audio
                    </span>
                    <span className="rounded-full bg-[#f5f6f8] px-2 py-0.5">
                      3 Languages
                    </span>
                    <span className="rounded-full bg-[#f5f6f8] px-2 py-0.5">
                      Sarvam 105B Q&amp;A
                    </span>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-gray-400" />
              </button>
            );
          })}
        </div>
      )}

      {/* INSIDE A LESSON */}
      {section === 'farming' && openLesson && (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => {
              setOpenLessonId(null);
              setQaAnswer(null);
              stopSpeaking();
              setSpeakingId(null);
            }}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Farming Lessons
          </button>

          <div>
            <div className="text-[11px] font-bold text-emerald-700">
              {openLesson.week} · {openLesson.mins}
            </div>
            <h2 className="mt-0.5 text-lg font-extrabold tracking-tight text-gray-900">
              {openLesson.title}
            </h2>
          </div>

          {/* Language Switcher */}
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'hinglish', label: 'Hinglish' },
                { id: 'en', label: 'English' },
                { id: 'hi', label: 'हिन्दी' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setLessonLang(opt.id);
                  stopSpeaking();
                  setSpeakingId(null);
                }}
                className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                  lessonLang === opt.id
                    ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                    : 'border-gray-200 bg-white text-gray-600'
                }`}
              >
                <Globe className="h-3 w-3" />
                {opt.label}
              </button>
            ))}
          </div>

          {/* Bulbul Audio Player */}
          <div className="flex items-center gap-3 rounded-2xl border border-gray-200 bg-[#f5f6f8] p-3.5">
            <button
              type="button"
              onClick={() =>
                handlePlayVoice(
                  openLesson.id,
                  openLesson.content[lessonLang].voiceScript,
                  lessonLang
                )
              }
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white transition ${
                speakingId === openLesson.id
                  ? 'bg-amber-600'
                  : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
              aria-label="Play lesson audio"
            >
              <Volume2 className="h-4 w-4" />
            </button>
            <div>
              <div className="text-xs font-bold text-gray-900">
                {speakingId === openLesson.id
                  ? 'Playing Carrot Coach Voice Guide...'
                  : 'Listen to Lesson (Sarvam Bulbul)'}
              </div>
              <div className="text-[11px] text-gray-500">
                Spoken in {lessonLang === 'hi' ? 'Hindi' : lessonLang === 'en' ? 'English' : 'Hinglish'}
              </div>
            </div>
          </div>

          {/* Lesson Body */}
          <div className="rounded-2xl border border-gray-200 bg-white p-4 space-y-3 text-xs leading-relaxed text-gray-700">
            <p className="font-medium text-gray-900">
              {openLesson.content[lessonLang].summary}
            </p>
            <ul className="list-disc space-y-1.5 pl-4">
              {openLesson.content[lessonLang].bullets.map((b, idx) => (
                <li key={idx}>{b}</li>
              ))}
            </ul>
          </div>

          {/* Ask Carrot Coach (Sarvam 105B) */}
          <div className="rounded-2xl border border-gray-200 bg-[#f5f6f8] p-4 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-bold text-gray-900">
              <span>Ask Carrot Coach about this lesson</span>
              <span className="text-[10px] font-semibold text-emerald-700">
                Sarvam 105B
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {openLesson.sampleQuestions.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={qaLoading}
                  onClick={() => void askCoach(q, openLesson.title)}
                  className="rounded-full border border-gray-200 bg-white px-2.5 py-1 text-[11px] font-medium text-gray-700 hover:border-emerald-400 hover:text-emerald-800"
                >
                  {q}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void askCoach(qaInput, openLesson.title);
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={qaInput}
                onChange={(e) => setQaInput(e.target.value)}
                placeholder="Ask a doubt in English, Hindi, or Hinglish..."
                className="h-10 flex-1 rounded-xl border border-gray-200 bg-white px-3 text-xs text-gray-900 placeholder:text-gray-400 focus:border-emerald-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={qaLoading || !qaInput.trim()}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white disabled:opacity-40"
              >
                {qaLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </button>
            </form>

            {qaAnswer && (
              <div className="rounded-xl border border-emerald-200 bg-white p-3 text-xs leading-relaxed text-emerald-900">
                <strong>Carrot Coach: </strong>
                {qaAnswer}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              toggleLessonCompleted(openLesson.id);
              setOpenLessonId(null);
            }}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-5 py-3 text-xs font-bold text-white hover:bg-emerald-700"
          >
            <CheckCircle2 className="h-4 w-4" />
            {completedLessonIds.includes(openLesson.id)
              ? 'Completed — Back to Lessons'
              : 'Mark Lesson Complete'}
          </button>
        </div>
      )}
    </div>
  );
}
