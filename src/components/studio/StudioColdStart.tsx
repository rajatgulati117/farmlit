'use client';

import React, { useState } from 'react';
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  Loader2,
  Lock,
  Mail,
  Mic,
  Receipt,
  Sparkles,
} from 'lucide-react';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { useFarmletStore } from '@/store/useFarmletStore';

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

  const handleMagicLink = async () => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase || !email.trim()) {
      setAuthError('Enter your email address first.');
      return;
    }
    setAuthLoading(true);
    setAuthError(null);
    setAuthInfo(null);
    try {
      const { error } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: { emailRedirectTo: window.location.origin },
      });
      if (error) throw error;
      setAuthInfo('Magic sign-in link sent! Open it from your inbox to continue.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not send link.');
    } finally {
      setAuthLoading(false);
    }
  };

  // Phase 1: Welcome Screen (zero CAD shown upfront!)
  if (studioPhase === 'welcome') {
    return (
      <div className="mx-auto max-w-lg px-5 py-7 sm:py-10">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[11px] font-semibold text-emerald-700">
          <Sparkles className="h-3 w-3" />
          Custom Hydroponic Design
        </div>

        <h1 className="mt-3 text-2xl font-extrabold tracking-tight text-gray-900 sm:text-3xl">
          Grow fresh sabzi right on your balcony.
        </h1>
        <p className="mt-2.5 text-sm leading-relaxed text-gray-500">
          To design a hydroponic Farmlit tuned to your home and savings goals,
          our AI Agro-Engineer needs 3 quick things from you:
        </p>

        {/* Visible 12 Indian Languages Showcase Strip */}
        <div className="mt-4 flex flex-wrap items-center gap-1.5">
          {[
            'Hinglish',
            'हिन्दी',
            'मराठी',
            'தமிழ்',
            'বাংলা',
            'తెలుగు',
            'ગુજરાતી',
            'ಕನ್ನಡ',
            '+4 more',
          ].map((lang) => (
            <span
              key={lang}
              className="rounded-full border border-emerald-200/80 bg-emerald-50/70 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-800"
            >
              {lang}
            </span>
          ))}
        </div>

        <div className="my-6 space-y-3">
          <div className="flex items-start gap-3.5 rounded-2xl border border-gray-200/80 bg-[#f5f6f8] p-4">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-gray-200 bg-white">
              <Mic className="h-4 w-4 text-emerald-600" />
            </div>
            <div>
              <div className="text-sm font-bold text-gray-900">
                1. Quick Kitchen Voice Chat
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-gray-500">
                Tell us what greens &amp; veggies your family buys, how often,
                and your budget — in any of 12 Indian languages.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3.5 rounded-2xl border border-gray-200/80 bg-[#f5f6f8] p-4">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-gray-200 bg-white">
              <Receipt className="h-4 w-4 text-amber-600" />
            </div>
            <div>
              <div className="flex items-center gap-2 text-sm font-bold text-gray-900">
                2. Scan a Grocery Bill
                <span className="rounded-full border border-gray-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-gray-500">
                  Optional
                </span>
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-gray-500">
                Upload a Blinkit, Zepto, or local sabzi bill so we calculate
                your real monthly ₹ savings.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3.5 rounded-2xl border border-gray-200/80 bg-[#f5f6f8] p-4">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-gray-200 bg-white">
              <Camera className="h-4 w-4 text-sky-600" />
            </div>
            <div>
              <div className="text-sm font-bold text-gray-900">
                3. Snap Your Balcony
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-gray-500">
                Click 1–3 photos so we map your exact space, railing, AC unit
                &amp; sunlight before generating 3D plans.
              </p>
            </div>
          </div>
        </div>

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
          className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 active:scale-[0.99]"
        >
          <Mic className="h-4 w-4" />
          {authUser
            ? 'Start 12-Language Voice Chat'
            : 'Sign In to Start Voice Chat'}
        </button>

        {!authUser && (
          <p className="mt-2.5 text-center text-[11px] text-gray-400">
            Free account · Saves your balcony plans, voice profile &amp; Carrot
            Coach progress.
          </p>
        )}
      </div>
    );
  }

  // Phase 2: Step 1 — Voice Bot (Try before Login!)
  if (studioPhase === 'voice') {
    const growable = household.items.filter((i) => i.cropId !== null);
    return (
      <div className="mx-auto max-w-lg px-5 py-7">
        <StepBar step={1} label="Step 1 of 3 · Kitchen Voice Interview" />

        <h2 className="text-xl font-extrabold tracking-tight text-gray-900">
          Tell us what your kitchen buys
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-gray-500">
          Speak in Hinglish, Hindi, English, or 9 regional languages — our
          Sarvam voice bot captures your family size, crops, and budget.
        </p>

        <div className="my-5 rounded-2xl border border-gray-200 bg-[#f5f6f8] p-4 space-y-3">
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

  // Phase 3: Sign-In Gate (Right after Voice Interview!)
  if (studioPhase === 'signin') {
    const topCrops = household.items
      .filter((i) => i.cropId !== null)
      .slice(0, 4)
      .map((i) => i.cropName.split(' (')[0])
      .join(', ');

    return (
      <div className="mx-auto max-w-md px-5 py-7">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[11px] font-semibold text-emerald-700">
          <Lock className="h-3 w-3" />
          Save Your Progress
        </div>

        <h1 className="mt-3 text-xl font-extrabold tracking-tight text-gray-900">
          Sign in to start designing your Farmlit
        </h1>
        <p className="mt-1.5 text-xs leading-relaxed text-gray-500">
          Create a free account so we can run your 12-language live voice
          interview and save your custom 3D balcony plans across phone and
          laptop.
        </p>

        {/* Endowment summary only if they already completed voice */}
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

        <div className="mb-3 grid grid-cols-2 gap-1 rounded-xl bg-[#f5f6f8] p-1">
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

        <button
          type="button"
          disabled={authLoading}
          onClick={() => void handleMagicLink()}
          className="mt-2.5 flex min-h-[42px] w-full items-center justify-center rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-700 transition hover:bg-gray-50"
        >
          Send Email Magic Link Instead
        </button>

        <p className="mt-3 text-center text-[11px] text-gray-400">
          Secured by Supabase Auth · Your session stays synced on every device.
        </p>
      </div>
    );
  }

  // Phase 4: Step 2 — Scan Bill (Skippable!)
  if (studioPhase === 'bill') {
    return (
      <div className="mx-auto max-w-lg px-5 py-7">
        <StepBar step={2} label="Step 2 of 3 · Grocery Bill (Optional)" />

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
    <div className="mx-auto max-w-lg px-5 py-7">
      <StepBar step={3} label="Step 3 of 3 · Snap Your Balcony" />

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

function StepBar({ step, label }: { step: 1 | 2 | 3; label: string }) {
  return (
    <div className="mb-5">
      <div className="mb-2 flex items-center justify-between text-[11px] font-bold text-gray-500">
        <span>{label}</span>
        <span>{Math.round((step / 3) * 100)}%</span>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {[1, 2, 3].map((n) => (
          <div
            key={n}
            className={`h-1.5 rounded-full ${
              n < step
                ? 'bg-emerald-600'
                : n === step
                  ? 'bg-gray-900'
                  : 'bg-gray-200'
            }`}
          />
        ))}
      </div>
    </div>
  );
}
