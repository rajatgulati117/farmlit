'use client';

import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Camera,
  CheckCircle2,
  Droplets,
  Hammer,
  IndianRupee,
  Loader2,
  Lock,
  Mail,
  Mic,
  Receipt,
  Sparkles,
  Sprout,
  Sun,
} from 'lucide-react';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { useFarmletStore, type StudioPhase } from '@/store/useFarmletStore';

const ONBOARDING_STEPS: {
  step: 1 | 2 | 3;
  phase: StudioPhase;
  shortLabel: string;
}[] = [
  { step: 1, phase: 'voice', shortLabel: '1. Voice' },
  { step: 2, phase: 'bill', shortLabel: '2. Bill' },
  { step: 3, phase: 'balcony', shortLabel: '3. Balcony' },
];

export function StudioColdStart() {
  const {
    studioPhase,
    setStudioPhase,
    setActiveModal,
    household,
    balcony,
    authUser,
    voiceCompleted,
    billCompleted,
    balconyCompleted,
  } = useFarmletStore();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authMode, setAuthMode] = useState<'signup' | 'signin'>('signup');
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authInfo, setAuthInfo] = useState<string | null>(null);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setAuthError('Supabase is not configured yet.');
      return;
    }

    setAuthLoading(true);
    setAuthError(null);
    setAuthInfo(null);

    try {
      if (authMode === 'signup') {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
        });
        if (error) throw error;
        if (data.session) {
          setStudioPhase(voiceCompleted ? 'bill' : 'voice');
        } else {
          setAuthInfo(
            'Account created! Check your email to confirm, or sign in with your password.'
          );
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) throw error;
        setStudioPhase(voiceCompleted ? 'bill' : 'voice');
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setAuthLoading(false);
    }
  };

  // Phase 1: Welcome Screen — Hero Photo + Frosted Callout Pills + 2×2 Visual Journey Bento
  if (studioPhase === 'welcome') {
    const journeyCards = [
      {
        num: '1',
        title: 'What you eat',
        sub: 'Voice (12 langs) or bill',
        icon: Mic,
        iconBg: 'bg-emerald-50 text-emerald-600 ring-emerald-200/70',
      },
      {
        num: '2',
        title: 'Your balcony',
        sub: '1–3 quick photos',
        icon: Camera,
        iconBg: 'bg-sky-50 text-sky-600 ring-sky-200/70',
      },
      {
        num: '3',
        title: 'Build yours',
        sub: '3D plan & parts list',
        icon: Hammer,
        iconBg: 'bg-amber-50 text-amber-600 ring-amber-200/70',
      },
      {
        num: '4',
        title: 'Learn & grow',
        sub: 'Coach & AI leaf doctor',
        icon: BookOpen,
        iconBg: 'bg-emerald-50 text-emerald-700 ring-emerald-200/70',
      },
    ];

    return (
      <div className="mx-auto max-w-lg px-4 py-4 sm:px-5 sm:py-6">
        {/* Visual Hero Photo with Floating Callout Pills */}
        <div className="relative overflow-hidden rounded-3xl border border-gray-200/80 bg-[#f5f6f8] shadow-xs">
          <img
            src="/images/farmlit-welcome.jpg"
            alt="A soil-free Indian apartment balcony Farmlit growing fresh leafy greens, herbs, and cherry tomatoes"
            className="h-48 w-full object-cover sm:h-52"
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/55 via-black/20 to-transparent" />

          <div className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full bg-white/90 px-2.5 py-1 text-[10px] font-bold text-gray-800 shadow-xs backdrop-blur-md">
            <Sprout className="h-3 w-3 text-emerald-600" />
            Balcony Farmlit
          </div>

          <div className="absolute inset-x-2.5 bottom-2.5 flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full bg-white/92 px-2.5 py-1 text-[10px] font-semibold text-gray-900 shadow-xs backdrop-blur-md">
              <Droplets className="h-3 w-3 text-sky-600" />
              Water, no soil
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-white/92 px-2.5 py-1 text-[10px] font-semibold text-gray-900 shadow-xs backdrop-blur-md">
              <Sun className="h-3 w-3 text-amber-500" />
              Any balcony
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-white/92 px-2.5 py-1 text-[10px] font-semibold text-gray-900 shadow-xs backdrop-blur-md">
              <IndianRupee className="h-3 w-3 text-emerald-600" />
              Saves on sabzi
            </span>
          </div>
        </div>

        {/* Crisp Centered Headline */}
        <div className="mt-4 text-center">
          <h1 className="text-[22px] font-extrabold leading-tight tracking-tight text-gray-900 sm:text-2xl">
            Learn hydroponics.
            <br />
            Build your own Farmlit.
          </h1>
          <p className="mt-1 text-xs font-medium text-gray-500">
            Fresh palak, herbs &amp; tomatoes grown right on your balcony.
          </p>
        </div>

        {/* 2×2 Visual Journey Bento Grid */}
        <div className="mt-4">
          <div className="mb-2 flex items-center justify-between px-0.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
              Your 4-Step Journey
            </span>
            <span className="text-[10px] font-semibold text-emerald-700">
              12 Indian languages
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {journeyCards.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.num}
                  className="relative rounded-2xl border border-gray-200/80 bg-[#f5f6f8]/80 p-3"
                >
                  <div className="flex items-center justify-between">
                    <div
                      className={`flex h-8 w-8 items-center justify-center rounded-xl ring-1 ${card.iconBg}`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white text-[10px] font-bold text-gray-400 ring-1 ring-gray-200">
                      {card.num}
                    </span>
                  </div>
                  <div className="mt-2.5 text-xs font-bold text-gray-900">
                    {card.title}
                  </div>
                  <div className="mt-0.5 text-[11px] font-medium text-gray-500">
                    {card.sub}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Primary CTA */}
        <button
          type="button"
          onClick={() => {
            if (authUser) {
              setStudioPhase('voice');
              setActiveModal('voice');
            } else {
              setStudioPhase('signin');
            }
          }}
          className="mt-4 flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 active:scale-[0.99]"
        >
          {authUser ? 'Start 12-Language Voice Chat' : 'Start Building My Farmlit'}
          <ArrowRight className="h-4 w-4" />
        </button>

        {!authUser && (
          <p className="mt-2 text-center text-[11px] text-gray-400">
            Free account · Saves your 3D plans &amp; coaching progress
          </p>
        )}
      </div>
    );
  }

  // Phase 2: Step 1 — Voice Bot
  if (studioPhase === 'voice') {
    const growable = household.items.filter((i) => i.cropId !== null);
    return (
      <div className="mx-auto max-w-lg px-5 py-6">
        <StepBar
          step={1}
          label="Step 1 of 3 · Kitchen Voice Interview"
          onBack={() => setStudioPhase(authUser ? 'welcome' : 'signin')}
          onNavigate={setStudioPhase}
        />

        <h2 className="text-xl font-extrabold tracking-tight text-gray-900">
          Tell us what your kitchen buys
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-gray-500">
          Speak in Hinglish, Hindi, English, or 9 regional languages — our
          Sarvam voice bot captures your family size, crops, and budget.
        </p>

        <div className="my-5 space-y-3 rounded-2xl border border-gray-200 bg-[#f5f6f8] p-4">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-gray-700">
              Current Kitchen Profile
            </span>
            <span className="font-semibold text-emerald-700 tabular-nums">
              {household.householdSize} people · ₹
              {household.monthlyBudgetCapInr.toLocaleString('en-IN')} cap
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {growable.map((item, idx) => (
              <span
                key={`${item.cropId}-${idx}`}
                className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800"
              >
                <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                {item.cropName}
              </span>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setActiveModal('voice')}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-emerald-300 bg-white px-4 py-2.5 text-xs font-bold text-emerald-700 transition hover:bg-emerald-50"
          >
            <Mic className="h-4 w-4" />
            {voiceCompleted
              ? 'Re-open Voice Interview to Edit'
              : 'Open Kitchen Voice Bot'}
          </button>
        </div>

        <button
          type="button"
          onClick={() => setStudioPhase(authUser ? 'bill' : 'signin')}
          className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-5 py-3 text-sm font-bold text-white transition hover:bg-emerald-700"
        >
          {authUser
            ? 'Continue to Step 2: Scan Bill'
            : 'Save Profile & Sign In to Continue'}
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    );
  }

  // Phase 3: Sign-In Screen (Clean Email + Password + Back button)
  if (studioPhase === 'signin') {
    const topCrops = household.items
      .filter((i) => i.cropId !== null)
      .slice(0, 4)
      .map((i) => i.cropName.split(' (')[0])
      .join(', ');

    return (
      <div className="mx-auto max-w-md px-5 py-6">
        <button
          type="button"
          onClick={() => setStudioPhase('welcome')}
          className="mb-4 inline-flex items-center gap-1 rounded-full border border-gray-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-gray-600 transition hover:bg-gray-50 hover:text-gray-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back
        </button>

        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[11px] font-semibold text-emerald-700">
            <Lock className="h-3 w-3" />
            Save Your Progress
          </div>
        </div>

        <h1 className="mt-3 text-xl font-extrabold tracking-tight text-gray-900">
          Sign in to start designing your Farmlit
        </h1>
        <p className="mt-1.5 text-xs leading-relaxed text-gray-500">
          Create a free account so we can run your 12-language live voice
          interview and save your custom 3D balcony plans across phone and
          laptop.
        </p>

        {voiceCompleted && (
          <div className="my-4 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
              Ready to Save from Your Voice Chat
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs tabular-nums">
              <div className="rounded-xl border border-emerald-100 bg-white px-3 py-2">
                <div className="text-[10px] text-gray-500">Household</div>
                <div className="font-bold text-gray-900">
                  {household.householdSize} people
                </div>
              </div>
              <div className="rounded-xl border border-emerald-100 bg-white px-3 py-2">
                <div className="text-[10px] text-gray-500">Budget Cap</div>
                <div className="font-bold text-gray-900">
                  ₹{household.monthlyBudgetCapInr.toLocaleString('en-IN')}
                </div>
              </div>
              <div className="col-span-2 rounded-xl border border-emerald-100 bg-white px-3 py-2">
                <div className="text-[10px] text-gray-500">Target Crops</div>
                <div className="truncate font-semibold text-gray-900">
                  {topCrops || 'Palak, Dhaniya, Pudina, Cherry Tomatoes'}
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="mt-5 mb-3 grid grid-cols-2 gap-1 rounded-xl bg-[#f5f6f8] p-1">
          <button
            type="button"
            onClick={() => {
              setAuthMode('signup');
              setAuthError(null);
            }}
            className={`rounded-lg py-1.5 text-xs font-semibold transition ${
              authMode === 'signup'
                ? 'bg-white text-gray-900 shadow-2xs'
                : 'text-gray-500'
            }`}
          >
            Create Account
          </button>
          <button
            type="button"
            onClick={() => {
              setAuthMode('signin');
              setAuthError(null);
            }}
            className={`rounded-lg py-1.5 text-xs font-semibold transition ${
              authMode === 'signin'
                ? 'bg-white text-gray-900 shadow-2xs'
                : 'text-gray-500'
            }`}
          >
            Sign In
          </button>
        </div>

        <form onSubmit={handleAuthSubmit} className="space-y-2.5">
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email address"
            className="h-11 w-full rounded-xl border border-gray-200 bg-[#f5f6f8] px-3.5 text-xs text-gray-900 placeholder:text-gray-400 focus:border-emerald-500 focus:bg-white focus:outline-none"
          />
          <input
            type="password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password (min 6 characters)"
            className="h-11 w-full rounded-xl border border-gray-200 bg-[#f5f6f8] px-3.5 text-xs text-gray-900 placeholder:text-gray-400 focus:border-emerald-500 focus:bg-white focus:outline-none"
          />

          {authError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {authError}
            </div>
          )}
          {authInfo && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              {authInfo}
            </div>
          )}

          <button
            type="submit"
            disabled={authLoading}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
          >
            {authLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Mail className="h-4 w-4" />
            )}
            {authMode === 'signup'
              ? 'Create Account & Continue'
              : 'Sign In & Continue'}
          </button>
        </form>

        <p className="mt-3 text-center text-[11px] text-gray-400">
          Secured by Supabase Auth · Your session stays synced on every device.
        </p>
      </div>
    );
  }

  // Phase 4: Step 2 — Scan Bill (Skippable!)
  if (studioPhase === 'bill') {
    return (
      <div className="mx-auto max-w-lg px-5 py-6">
        <StepBar
          step={2}
          label="Step 2 of 3 · Grocery Bill (Optional)"
          onBack={() => setStudioPhase('voice')}
          onNavigate={setStudioPhase}
        />

        <h2 className="text-xl font-extrabold tracking-tight text-gray-900">
          Scan a sabzi or grocery bill
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-gray-500">
          Upload 1–3 Blinkit, Zepto, BigBasket, or local market bills so Sarvam
          Vision can calculate your exact weekly ₹ spend on growable greens.
        </p>

        <button
          type="button"
          onClick={() => setActiveModal('bill')}
          className="my-5 flex min-h-[120px] w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-amber-300 bg-amber-50/40 px-4 py-6 text-center transition hover:bg-amber-50"
        >
          <Receipt className="h-6 w-6 text-amber-600" />
          <div className="text-sm font-bold text-gray-900">
            {billCompleted
              ? 'Bill Scanned! Tap to Scan Another'
              : 'Tap to Scan 1–3 Grocery Bills'}
          </div>
          <div className="text-[11px] text-gray-500">
            Names, phone numbers, taxes &amp; delivery fees are automatically
            ignored.
          </div>
        </button>

        {billCompleted ? (
          <button
            type="button"
            onClick={() => setStudioPhase('balcony')}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-5 py-3 text-sm font-bold text-white transition hover:bg-emerald-700"
          >
            Continue to Step 3: Balcony Photos
            <ArrowRight className="h-4 w-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setStudioPhase('balcony')}
            className="w-full py-3 text-center text-xs font-semibold text-gray-500 transition hover:text-gray-900"
          >
            Skip for now (use my voice chat answers) →
          </button>
        )}
      </div>
    );
  }

  // Phase 5: Step 3 — Balcony Photos
  return (
    <div className="mx-auto max-w-lg px-5 py-6">
      <StepBar
        step={3}
        label="Step 3 of 3 · Snap Your Balcony"
        onBack={() => setStudioPhase('bill')}
        onNavigate={setStudioPhase}
      />

      <h2 className="text-xl font-extrabold tracking-tight text-gray-900">
        Click 1–3 photos of your balcony
      </h2>
      <p className="mt-1.5 text-xs leading-relaxed text-gray-500">
        Our vision engine maps your usable floor space, ledges, AC outdoor unit,
        and daily sunlight hours before generating custom 3D plans.
      </p>

      <button
        type="button"
        onClick={() => setActiveModal('balcony')}
        className="my-5 flex min-h-[120px] w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-sky-300 bg-sky-50/40 px-4 py-6 text-center transition hover:bg-sky-50"
      >
        <Camera className="h-6 w-6 text-sky-600" />
        <div className="text-sm font-bold text-gray-900">
          {balconyCompleted
            ? `Balcony Mapped (${balcony.dimensionsFt.length}×${balcony.dimensionsFt.width} ft · ${balcony.compassDirection})`
            : 'Choose 1–3 Balcony Photos & Dimensions'}
        </div>
        <div className="text-[11px] text-gray-500">
          Tip: Include floor space, railing direction &amp; any AC unit or door
          swing.
        </div>
      </button>

      <button
        type="button"
        onClick={() => setStudioPhase('plans')}
        className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-5 py-3 text-sm font-bold text-white transition hover:bg-emerald-700"
      >
        <Sparkles className="h-4 w-4" />
        Generate My Custom Farmlit Plans
      </button>
    </div>
  );
}

function StepBar({
  step,
  label,
  onBack,
  onNavigate,
}: {
  step: 1 | 2 | 3;
  label: string;
  onBack: () => void;
  onNavigate: (phase: StudioPhase) => void;
}) {
  return (
    <div className="mb-5">
      <div className="mb-3 flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-gray-600 transition hover:bg-gray-50 hover:text-gray-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back
        </button>
        <span className="text-[11px] font-bold text-gray-500">{label}</span>
      </div>

      <div className="grid grid-cols-3 gap-1.5">
        {ONBOARDING_STEPS.map((item) => {
          const isCurrent = item.step === step;
          const isDone = item.step < step;
          return (
            <button
              key={item.step}
              type="button"
              onClick={() => onNavigate(item.phase)}
              className="group text-left"
            >
              <div
                className={`h-1.5 rounded-full transition ${
                  isDone
                    ? 'bg-emerald-600'
                    : isCurrent
                      ? 'bg-gray-900'
                      : 'bg-gray-200 group-hover:bg-gray-300'
                }`}
              />
              <div
                className={`mt-1 text-center text-[10px] font-semibold transition ${
                  isCurrent
                    ? 'text-gray-900'
                    : isDone
                      ? 'text-emerald-700 group-hover:text-emerald-800'
                      : 'text-gray-400 group-hover:text-gray-600'
                }`}
              >
                {item.shortLabel}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
