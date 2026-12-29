'use client';

import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CalendarCheck,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Circle,
  Clock,
  Globe,
  Hammer,
  Loader2,
  Lock,
  MessageCircleQuestion,
  Send,
  Sun,
  Volume2,
} from 'lucide-react';
import type { CareTask, LanguagePreference } from '@/types/contracts';
import type { PlannedFarmlet } from '@/planner';
import { useFarmletStore } from '@/store/useFarmletStore';
import { playSpeech, stopSpeaking } from '@/lib/clientMedia';
import { formatMonthlySavingsRange } from '@/lib/formatSavings';
import { BomChecklist } from '@/components/dashboard/BomChecklist';

type CoachSection = 'today' | 'care' | 'learn';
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
    title: 'Smart Harvesting: Palak vs. Dhaniya',
    content: {
      en: {
        summary:
          'Never uproot Palak — snip only the outer leaves so it keeps regrowing for weeks. Dhaniya (coriander), however, is harvested whole and resown in staggered weekly batches.',
        bullets: [
          'Palak & Pudina: always leave the small center crown leaves untouched so new shoots keep coming.',
          'Dhaniya, Methi & Lettuce: harvest the whole bunch cleanly and drop a fresh seed plug on harvest day.',
          'Harvest early in the morning when leaves are crisp and full of flavor.',
        ],
        voiceScript:
          'Never uproot your palak plant — snip only the outer leaves in the morning and leave the small center leaves untouched so it keeps regrowing. Dhaniya is harvested whole, and you simply sow a fresh plug on harvest day.',
      },
      hinglish: {
        summary:
          'Palak ko kabhi jad se mat ukhaadein — sirf bahar ke bade patte kaatein taaki wahi pod hafton tak regrow karta rahe. Dhaniya poora ek saath harvest hota hai aur har hafte naye batch mein boya jaata hai.',
        bullets: [
          'Palak aur Pudina: beech ke chhote naye patte hamesha chhod dein — wahi se naya growth aata hai.',
          'Dhaniya, Methi aur Lettuce: poora plant saaf harvest karein aur usi din naya seed plug laga dein.',
          'Subah jaldi harvest karein jab patte sabse fresh aur crispy hote hain.',
        ],
        voiceScript:
          'Palak ko kabhi jad se mat ukhaadein, sirf bahar ke patte subah kaatein taaki naye patte aate rahein. Dhaniya poora harvest hota hai aur harvest ke din naya seed plug laga dein.',
      },
      hi: {
        summary:
          'पालक को कभी जड़ से न उखाड़ें — केवल बाहरी बड़े पत्ते काटें ताकि वही पौधा हफ़्तों तक दोबारा उगता रहे। धनिया पूरा एक साथ काटा जाता है और हर हफ़्ते नए बैच में बोया जाता है।',
        bullets: [
          'पालक और पुदीना: बीच के छोटे नए पत्ते हमेशा छोड़ दें।',
          'धनिया, मेथी और लेट्यूस: पूरा पौधा काटकर उसी दिन नया बीज प्लग लगाएँ।',
          'सुबह जल्दी कटाई करें जब पत्ते सबसे ताज़ा होते हैं।',
        ],
        voiceScript:
          'पालक को जड़ से न उखाड़ें, केवल बाहरी बड़े पत्ते काटें। धनिया पूरा एक साथ काटा जाता है और कटाई के दिन नया बीज लगाया जाता है।',
      },
    },
    sampleQuestions: [
      'Why is dhaniya harvested whole instead of leaf by leaf?',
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
    checkedBomKeys,
    completedLessonIds,
    toggleLessonCompleted,
    household,
    setMainTab,
  } = useFarmletStore();

  const [section, setSection] = useState<CoachSection>('today');
  const [showSetupDrawer, setShowSetupDrawer] = useState(false);
  const [setupBannerHidden, setSetupBannerHidden] = useState(false);
  const [qaExpanded, setQaExpanded] = useState(false);
  const [topQaInput, setTopQaInput] = useState('');
  const [topQaLoading, setTopQaLoading] = useState(false);
  const [topQaReply, setTopQaReply] = useState<string | null>(null);

  const [openLessonId, setOpenLessonId] = useState<string | null>(null);
  const [lessonLang, setLessonLang] = useState<LessonLang>(
    household.preferredLanguage
  );
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [qaInput, setQaInput] = useState('');
  const [qaLoading, setQaLoading] = useState(false);
  const [qaAnswer, setQaAnswer] = useState<string | null>(null);
  const [userExpandedWeek, setUserExpandedWeek] = useState<number | null>(null);

  const activePlanId = lockedPlanId ?? selectedPlanId;
  const plan = (plans.find((p) => p.id === activePlanId) ??
    plans[0]) as PlannedFarmlet | undefined;
  const schedule = careSchedules[activePlanId];

  const weekGroups = useMemo(() => {
    if (!schedule) return [] as { week: number; tasks: CareTask[] }[];
    const map = new Map<number, CareTask[]>();
    for (const task of schedule.tasks) {
      const list = map.get(task.week) ?? [];
      list.push(task);
      map.set(task.week, list);
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([week, tasks]) => ({ week, tasks }));
  }, [schedule]);

  const defaultOpenWeek = useMemo(() => {
    const firstOpen = weekGroups.find((g) =>
      g.tasks.some((t) => !completedTaskIds.includes(t.id))
    );
    return firstOpen?.week ?? weekGroups[0]?.week ?? 1;
  }, [weekGroups, completedTaskIds]);

  const activeOpenWeek = userExpandedWeek ?? defaultOpenWeek;

  // Gate until a plan is locked in Studio
  if (!lockedPlanId) {
    return (
      <div className="mx-auto max-w-md px-5 py-12 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 ring-1 ring-emerald-200">
          <Lock className="h-6 w-6" />
        </div>
        <h2 className="mt-4 text-lg font-extrabold tracking-tight text-gray-900">
          Carrot Coach unlocks after you lock a plan
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-gray-500">
          Finish your balcony setup in Studio and lock in your favorite plan to
          unlock Today&apos;s tasks, weekly Care schedule, and Farming Academy.
        </p>
        <button
          type="button"
          onClick={() => setMainTab('studio')}
          className="mt-5 inline-flex min-h-[46px] items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-6 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-700"
        >
          Go to Studio Plans
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    );
  }

  const handlePlayVoice = (
    id: string,
    script: string,
    lang: LanguagePreference
  ) => {
    if (speakingId === id) {
      stopSpeaking();
      setSpeakingId(null);
      return;
    }
    setSpeakingId(id);
    void playSpeech(script, lang, undefined, () => setSpeakingId(null));
  };

  const askCoachApi = async (
    question: string,
    lessonTitle: string,
    target: 'top' | 'lesson'
  ) => {
    const trimmed = question.trim();
    if (!trimmed) return;
    if (target === 'top') {
      if (topQaLoading) return;
      setTopQaLoading(true);
      setTopQaReply(null);
    } else {
      if (qaLoading) return;
      setQaLoading(true);
      setQaAnswer(null);
    }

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
      const reply =
        data.answer ??
        data.error ??
        'Keep your water pH near 6.0 and check the pump timer.';
      if (target === 'top') {
        setTopQaReply(reply);
        setTopQaInput('');
      } else {
        setQaAnswer(reply);
        setQaInput('');
      }
    } finally {
      if (target === 'top') setTopQaLoading(false);
      else setQaLoading(false);
    }
  };

  const nextTask =
    schedule?.tasks.find((t) => !completedTaskIds.includes(t.id)) ??
    schedule?.tasks[0];
  const nextLesson =
    FARMING_LESSONS.find((l) => !completedLessonIds.includes(l.id)) ??
    FARMING_LESSONS[0];
  const openLesson = FARMING_LESSONS.find((l) => l.id === openLessonId) ?? null;

  const boughtBomCount = plan
    ? plan.bom.filter((_, idx) => checkedBomKeys.includes(`${plan.id}-${idx}`))
        .length
    : 0;
  const totalBomCount = plan?.bom.length ?? 0;
  const setupCompleted =
    setupBannerHidden || (totalBomCount > 0 && boughtBomCount === totalBomCount);

  const totalWeeks = schedule?.totalWeeks ?? 8;
  const monthlySavings = plan ? formatMonthlySavingsRange(plan) : null;

  /* Dedicated Parts & Setup Drawer (accessible anytime from top pill) */
  if (showSetupDrawer) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 p-4">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowSetupDrawer(false)}
            className="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Coach
          </button>
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700">
            <Hammer className="h-3 w-3" />
            One-Time Setup
          </span>
        </div>

        <BomChecklist />

        <button
          type="button"
          onClick={() => {
            setSetupBannerHidden((prev) => !prev);
            setShowSetupDrawer(false);
          }}
          className={`flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl px-5 text-xs font-bold transition ${
            setupCompleted
              ? 'border border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
              : 'bg-emerald-600 text-white hover:bg-emerald-700'
          }`}
        >
          <CheckCircle2 className="h-4 w-4" />
          {setupCompleted
            ? 'Show Setup Banner on Today Tab'
            : 'Mark Setup Complete & Hide Banner'}
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-3.5 p-4">
      {/* Header + Always-Accessible Parts & Setup Pill */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-extrabold tracking-tight text-gray-900">
            Carrot Coach
          </h1>
          <p className="text-[11px] text-gray-500">
            Daily care ({totalWeeks}-week plan), lessons &amp; AI help
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowSetupDrawer(true)}
          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
            setupCompleted
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
              : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
          }`}
        >
          <Hammer className="h-3 w-3" />
          {setupCompleted ? 'Parts & Setup ✓' : 'Parts & Setup'}
        </button>
      </div>

      {/* Expandable Ask Carrot Coach Q&A Bar at Top (Sarvam 105B) */}
      <div className="rounded-2xl border border-gray-200 bg-white shadow-2xs transition">
        <button
          type="button"
          onClick={() => setQaExpanded((prev) => !prev)}
          className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-gray-700">
            <MessageCircleQuestion className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>Ask Carrot Coach a question...</span>
          </div>
          {qaExpanded ? (
            <ChevronUp className="h-4 w-4 text-gray-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-gray-400" />
          )}
        </button>

        {qaExpanded && (
          <div className="space-y-2.5 border-t border-gray-100 px-3.5 pb-3.5 pt-2.5">
            <div className="flex flex-wrap gap-1.5">
              {[
                'Can I use RO water?',
                'How often to top up?',
                'Why are roots browning?',
              ].map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={topQaLoading}
                  onClick={() =>
                    void askCoachApi(q, 'General Hydroponic Care', 'top')
                  }
                  className="rounded-full border border-gray-200 bg-[#f5f6f8] px-2.5 py-1 text-[11px] font-medium text-gray-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800"
                >
                  {q}
                </button>
              ))}
            </div>

            {topQaReply && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5 text-xs leading-relaxed text-emerald-950">
                {topQaReply}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void askCoachApi(topQaInput, 'General Hydroponic Care', 'top');
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={topQaInput}
                onChange={(e) => setTopQaInput(e.target.value)}
                disabled={topQaLoading}
                placeholder="Type your hydroponic question..."
                className="h-9 flex-1 rounded-xl border border-gray-200 bg-[#f5f6f8] px-3 text-xs text-gray-900 placeholder:text-gray-400 focus:border-emerald-500 focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={topQaLoading || !topQaInput.trim()}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40"
              >
                {topQaLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
              </button>
            </form>
          </div>
        )}
      </div>

      {/* 3 Sub-Tabs: Today · Care · Learn */}
      <div className="grid grid-cols-3 gap-1 rounded-2xl border border-gray-200 bg-white p-1">
        {(
          [
            { id: 'today' as const, label: 'Today', icon: Sun },
            { id: 'care' as const, label: 'Care', icon: CalendarCheck },
            { id: 'learn' as const, label: 'Learn', icon: BookOpen },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = section === tab.id;
          return (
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
              className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl text-xs font-bold transition ${
                active
                  ? 'bg-emerald-600 text-white shadow-2xs'
                  : 'text-gray-500 hover:text-gray-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: TODAY */}
      {section === 'today' && (
        <div className="space-y-3">
          {!setupCompleted && (
            <button
              type="button"
              onClick={() => setShowSetupDrawer(true)}
              className="flex w-full items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 text-left transition hover:bg-amber-50"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-amber-600 ring-1 ring-amber-200">
                  <Hammer className="h-4 w-4" />
                </div>
                <div>
                  <div className="text-xs font-bold text-gray-900">
                    Finish One-Time Setup
                  </div>
                  <div className="mt-0.5 text-[11px] text-amber-900/80 tabular-nums">
                    {boughtBomCount}/{totalBomCount} parts acquired · Tap to
                    open checklist
                  </div>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 shrink-0 text-amber-700" />
            </button>
          )}

          {/* To Do Today */}
          <div className="rounded-2xl border border-gray-200 bg-white p-4">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                To Do Today
              </span>
              <button
                type="button"
                onClick={() => setSection('care')}
                className="text-[11px] font-semibold text-gray-500 hover:text-emerald-700"
              >
                Full Care Plan →
              </button>
            </div>

            {nextTask && (
              <div className="mt-2.5 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-bold leading-snug text-gray-900">
                    {nextTask.title}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-gray-500">
                    <span className="rounded-md bg-[#f5f6f8] px-1.5 py-0.5 font-semibold text-gray-700">
                      Week {nextTask.week} · Day {nextTask.day}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" /> {nextTask.estimatedMinutes}{' '}
                      min
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        handlePlayVoice(
                          nextTask.id,
                          nextTask.voiceScript,
                          household.preferredLanguage
                        )
                      }
                      className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:underline"
                    >
                      <Volume2 className="h-3 w-3" />
                      {speakingId === nextTask.id ? 'Stop' : 'Listen'}
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => toggleTaskCompleted(nextTask.id)}
                  className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                    completedTaskIds.includes(nextTask.id)
                      ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                      : 'bg-emerald-600 text-white hover:bg-emerald-700'
                  }`}
                >
                  {completedTaskIds.includes(nextTask.id) ? 'Done ✓' : 'Mark Done'}
                </button>
              </div>
            )}
          </div>

          {/* Learn Today */}
          <div className="rounded-2xl border border-gray-200 bg-white p-4">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700">
                Learn Today · {nextLesson.mins}
              </span>
              <button
                type="button"
                onClick={() => setSection('learn')}
                className="text-[11px] font-semibold text-gray-500 hover:text-emerald-700"
              >
                All Lessons →
              </button>
            </div>
            <div className="mt-2 text-sm font-bold text-gray-900">
              {nextLesson.title}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-gray-500">
              {nextLesson.content[lessonLang].summary}
            </p>
            <button
              type="button"
              onClick={() => {
                setSection('learn');
                setOpenLessonId(nextLesson.id);
              }}
              className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
            >
              <BookOpen className="h-3.5 w-3.5" />
              Read &amp; Listen Now
            </button>
          </div>

          {/* Savings Rhythm Summary */}
          {monthlySavings && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 px-4 py-3 text-xs text-emerald-900 tabular-nums">
              <span className="font-bold">Target Rhythm: </span>
              {monthlySavings.text} once staggered batches reach full harvest.
            </div>
          )}
        </div>
      )}

      {/* TAB 2: CARE (Weekly Collapsible Task Accordions from Staggered Sowing) */}
      {section === 'care' && (
        <div className="space-y-2.5">
          {weekGroups.map(({ week, tasks }) => {
            const isOpen = activeOpenWeek === week;
            const doneCount = tasks.filter((t) =>
              completedTaskIds.includes(t.id)
            ).length;
            const allDone = doneCount === tasks.length;

            return (
              <div
                key={week}
                className={`overflow-hidden rounded-2xl border bg-white transition ${
                  isOpen ? 'border-emerald-300' : 'border-gray-200'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setUserExpandedWeek(isOpen ? -1 : week)}
                  className="flex min-h-[52px] w-full items-center justify-between gap-2 px-4 py-3 text-left hover:bg-[#f5f6f8]/60"
                >
                  <div className="flex items-center gap-2.5">
                    {isOpen ? (
                      <ChevronDown className="h-4 w-4 text-emerald-600" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-gray-400" />
                    )}
                    <span className="text-sm font-bold text-gray-900">
                      Week {week}
                    </span>
                    {week === defaultOpenWeek && !allDone && (
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                        Current
                      </span>
                    )}
                  </div>
                  <span
                    className={`text-xs font-semibold tabular-nums ${
                      allDone ? 'text-emerald-600' : 'text-gray-400'
                    }`}
                  >
                    {doneCount}/{tasks.length} done
                  </span>
                </button>

                {isOpen && (
                  <div className="space-y-2.5 border-t border-gray-100 bg-[#f5f6f8]/40 p-3">
                    {tasks.map((task) => {
                      const done = completedTaskIds.includes(task.id);
                      const isSpeaking = speakingId === task.id;
                      return (
                        <div
                          key={task.id}
                          className={`rounded-xl border p-3.5 transition ${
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
                                <span className="rounded-md bg-[#f5f6f8] px-1.5 py-0.5 text-[10px] font-bold text-gray-600">
                                  Day {task.day}
                                </span>
                                <span className="inline-flex items-center gap-1 text-[11px] text-gray-400 tabular-nums">
                                  <Clock className="h-3 w-3" />
                                  {task.estimatedMinutes}m
                                </span>
                              </div>
                              <div
                                className={`mt-1 text-xs font-bold ${
                                  done
                                    ? 'line-through text-gray-400'
                                    : 'text-gray-900'
                                }`}
                              >
                                {task.title}
                              </div>
                              <p className="mt-1 text-xs leading-relaxed text-gray-600">
                                {task.instructions}
                              </p>
                              <div className="mt-2 flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handlePlayVoice(
                                      task.id,
                                      task.voiceScript,
                                      household.preferredLanguage
                                    )
                                  }
                                  className={`inline-flex min-h-[30px] items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                                    isSpeaking
                                      ? 'border-amber-300 bg-amber-50 text-amber-800'
                                      : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                  }`}
                                >
                                  <Volume2 className="h-3 w-3" />
                                  {isSpeaking ? 'Stop' : 'Listen'}
                                </button>

                                {task.category === 'harvest' && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSection('learn');
                                      setOpenLessonId(
                                        'lesson-cut-and-come-again'
                                      );
                                    }}
                                    className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-semibold text-emerald-800 ring-1 ring-emerald-200/80 hover:bg-emerald-100"
                                  >
                                    <BookOpen className="h-3 w-3" />
                                    Harvest Lesson →
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 3: LEARN (Farming Academy) */}
      {section === 'learn' &&
        (openLesson ? (
          <div className="space-y-4 rounded-2xl border border-gray-200 bg-white p-4">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setOpenLessonId(null);
                  setQaAnswer(null);
                  stopSpeaking();
                  setSpeakingId(null);
                }}
                className="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-[#f5f6f8] px-2.5 py-1 text-[11px] font-semibold text-gray-700 hover:bg-gray-200"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                All Lessons
              </button>

              <div className="inline-flex rounded-full bg-[#f5f6f8] p-0.5 text-[10px] font-bold">
                {(
                  [
                    { id: 'hinglish', label: 'Hinglish' },
                    { id: 'en', label: 'EN' },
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
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 transition ${
                      lessonLang === opt.id
                        ? 'bg-white text-emerald-700 shadow-2xs'
                        : 'text-gray-500'
                    }`}
                  >
                    <Globe className="h-2.5 w-2.5" />
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-bold uppercase text-emerald-700">
                {openLesson.week} · {openLesson.mins}
              </div>
              <h2 className="mt-0.5 text-base font-extrabold text-gray-900">
                {openLesson.title}
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-gray-700">
                {openLesson.content[lessonLang].summary}
              </p>
              <ul className="mt-2.5 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-gray-600">
                {openLesson.content[lessonLang].bullets.map((b, idx) => (
                  <li key={idx}>{b}</li>
                ))}
              </ul>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  handlePlayVoice(
                    openLesson.id,
                    openLesson.content[lessonLang].voiceScript,
                    lessonLang
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
              >
                <Volume2 className="h-3.5 w-3.5" />
                {speakingId === openLesson.id
                  ? 'Stop Audio'
                  : 'Listen (Sarvam Bulbul)'}
              </button>
              <button
                type="button"
                onClick={() => toggleLessonCompleted(openLesson.id)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  completedLessonIds.includes(openLesson.id)
                    ? 'bg-emerald-600 text-white'
                    : 'border border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {completedLessonIds.includes(openLesson.id)
                  ? 'Completed'
                  : 'Mark Complete'}
              </button>
            </div>

            <div className="space-y-2 rounded-xl border border-gray-200 bg-[#f5f6f8]/70 p-3">
              <div className="text-[11px] font-bold text-gray-800">
                Ask about this lesson (Sarvam 105B)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {openLesson.sampleQuestions.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={qaLoading}
                    onClick={() =>
                      void askCoachApi(q, openLesson.title, 'lesson')
                    }
                    className="rounded-full border border-gray-200 bg-white px-2.5 py-1 text-[11px] font-medium text-gray-700 hover:border-emerald-400 hover:text-emerald-800"
                  >
                    {q}
                  </button>
                ))}
              </div>
              {qaAnswer && (
                <div className="rounded-xl bg-white p-2.5 text-xs leading-relaxed text-emerald-950 shadow-2xs">
                  {qaAnswer}
                </div>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void askCoachApi(qaInput, openLesson.title, 'lesson');
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={qaInput}
                  onChange={(e) => setQaInput(e.target.value)}
                  disabled={qaLoading}
                  placeholder="Ask anything (e.g. Can I use RO water?)"
                  className="h-9 flex-1 rounded-xl border border-gray-200 bg-white px-3 text-xs text-gray-900 placeholder:text-gray-400 focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={qaLoading || !qaInput.trim()}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40"
                >
                  {qaLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                </button>
              </form>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {FARMING_LESSONS.map((lesson) => {
              const completed = completedLessonIds.includes(lesson.id);
              return (
                <button
                  key={lesson.id}
                  type="button"
                  onClick={() => setOpenLessonId(lesson.id)}
                  className="w-full rounded-2xl border border-gray-200 bg-white p-4 text-left transition hover:border-emerald-300"
                >
                  <div className="flex items-center justify-between text-[10px] font-bold uppercase text-emerald-700">
                    <span>
                      {lesson.week} · {lesson.mins}
                    </span>
                    {completed && (
                      <span className="inline-flex items-center gap-1 text-emerald-600">
                        <CheckCircle2 className="h-3 w-3" /> Done
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-sm font-bold text-gray-900">
                    {lesson.title}
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-gray-500">
                    {lesson.content[lessonLang].summary}
                  </p>
                </button>
              );
            })}
          </div>
        ))}
    </div>
  );
}
