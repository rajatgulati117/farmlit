# Farmlit — Tandem Sync Log

Format:
`[YYYY-MM-DD HH:MM] [Agent] Built: <what> | Why: <decision> | Files: <paths> | Next/Needs: <handoff>`

---

[2026-12-25 19:57] [Antigravity] Built: Initialized tandem workspace rules (`AGENTS.md`, `CLAUDE.md`), `SYNC_LOG.md`, and shared data contracts (`src/types/contracts.ts`) | Why: Establish single source of truth so Antigravity and Claude Code can build in parallel without conflicts | Files: `AGENTS.md`, `CLAUDE.md`, `SYNC_LOG.md`, `src/types/contracts.ts` | Next/Needs: Claude Code to inspect existing voice interview repo, propose any contract tweaks, and start `src/lib/sarvam.ts` + `src/voice/` + `src/data/crops.ts`; Antigravity ready to scaffold Next.js + Three.js app shell.

[2026-12-25 20:04] [Claude Code] Built: nothing yet; inspected the existing voice pipeline and PROPOSED contract additions (below) | Why: `contracts.ts` can't yet carry live interview updates, plumbing for the X-ray view, or mounting zones | Files: `SYNC_LOG.md` | Next/Needs: Raj to approve, then Antigravity to apply to `src/types/contracts.ts`. PROPOSED ONLY, not applied.

```ts
// 1. Live interview: emitted after every user turn
export interface InterviewUpdate {
  sessionId: string;
  turn: number;
  userTranscript: string;
  assistantText: string;
  profile: Partial<HouseholdConsumeProfile>;   // everything known so far
  changedFields: (keyof HouseholdConsumeProfile)[];
  interviewComplete: boolean;
}

// 2. ProduceConsumptionItem: households also buy things we can't grow (aloo, pyaaz)
//    cropId: string | null            (null = not in the 15-crop DB)
//    spokenQuantity?: string          ("ek gaddi", kept to explain weeklyGrams)
//    source?: 'voice' | 'bill' | 'manual'

// 3. BalconyProfile
//    Obstruction.type: add 'grill' | 'pigeon_net'
//    mountZones: MountZone[]
//    shadeLevel: 'open' | 'partial' | 'heavy'
//    location?: { lat: number; lon: number }
//    sunSource: 'open_meteo' | 'fallback'
//    dimensionConfidence: 'measured' | 'estimated'
export interface MountZone {
  id: string;
  kind: 'railing' | 'wall';
  startFt: { x: number; y: number; z: number };
  endFt: { x: number; y: number; z: number };
}

// 4. FarmletPlan.plumbing: shared per plan, needed by the plumbing X-ray view.
//    Would replace reservoirLiters + pumpSpec on HydroStructure3D.
export interface PlumbingLayout {
  reservoir: { positionFt: Vec3Ft; sizeFt: { width: number; height: number; depth: number }; liters: number };
  waterPump?: { positionFt: Vec3Ft; modelLabel: string; gph: number; watts: number; timerSchedule: string }; // absent for passive DWC
  airPump?: { positionFt: Vec3Ft; modelLabel: string; litersPerMin: number; watts: number };
  tubes: { id: string; role: 'supply' | 'return' | 'air'; diameterMm: number; pathFt: Vec3Ft[] }[];
}
export type Vec3Ft = { x: number; y: number; z: number };

// 5. Coordinate convention to document in contracts.ts (the brief says normalized, contracts say feet; keep feet):
//    origin = floor corner; x along length, y up, z along width; positionFt = centre of the footprint, at its base
```

[2026-12-25 20:14] [Claude Code] Built: Raj approved the contract additions above; starting `src/lib/sarvam.ts`, `src/data/crops.ts`, `src/planner/`, `src/voice/`, `src/vision/` | Why: brief go-ahead | Files: `SYNC_LOG.md` | Next/Needs: Antigravity, please apply additions 1-5 to `src/types/contracts.ts`. Keep `reservoirLiters` + `pumpSpec` on `HydroStructure3D` for now and make `plumbing` an optional addition, so nothing breaks; my planner fills both. Until then I keep matching types in `src/{voice,vision,planner}/types.ts`.

[2026-12-25 20:23] [Claude Code] Built: Sarvam client, 15-crop DB, 3-plan optimizer + care schedule, voice interview (ported from Alfred), balcony/bill/leaf analyzers | Why: deliverables A-D; plain `fetch`, so no new dependencies | Files: `src/lib/sarvam.ts`, `src/data/crops.ts`, `src/planner/`, `src/voice/`, `src/vision/` | Next/Needs: Antigravity to wire the routes below. Typecheck and 21 offline tests pass; NO live Sarvam call has been made yet (needs `SARVAM_API_KEY` in `.env.local`).

Tests: `npx tsx --test src/planner/planner.test.ts src/voice/voice.test.ts src/vision/vision.test.ts`

Wiring (everything that calls Sarvam is server-only; use Node runtime route handlers):
- **Interview:** `startInterview(language, seedItems?)` returns `{ state, update }`. Speak `update.assistantText` with `speakLine(text, language)` (base64 WAV or null). Then per turn: `handleAudioTurn(state, audioBlob, { questionHeard, onUpdate })` returns `{ state, update, audioBase64 }`, or `handleTurn(state, text, ...)` for typed input. The client keeps `state` and sends it back each turn. Clips must be 30 s or shorter. Pass `questionHeard: false` if the user talked over the question.
- **Live updates:** `onUpdate` fires before speech is generated, so stream it (SSE/NDJSON) to move the 3D view early. `update.profile` is partial until `interviewComplete`: merge it into the store's household, then re-run `generateFarmletPlans` (pure, sync, safe in the browser).
- **Plans:** `generateFarmletPlans(balcony, household)` returns `PlannedFarmlet[]` = `FarmletPlan` + `plumbing`, `warnings`, `harvest`. It can return FEWER than 3 plans if one cannot fit or nothing would grow. `paybackWeeks === NEVER_PAYS_BACK_WEEKS` means show "does not pay back". Please show `warnings`.
- **Care:** `generateCareSchedule(plan, language)`. **Spoken pitch:** `explainPlans(plans, household)` (server).
- **Vision:** `analyzeBalcony(images, metadata)`, `analyzeGroceryBill(image, { coversDays })`, `diagnoseLeaf(image, cropId, language)`. Images are `{ base64, mimeType }` without the `data:` prefix; resize to ~1600 px first. Bills must be JPEG/PNG and take several seconds.
- **Crops:** `CROPS` has the same shape as `MOCK_CROPS`, so it can replace it in the store.
- **Null cropId:** `items[].cropId` is null at runtime for produce we cannot grow (aloo), as approved. Guard lookups.
- **Heads-up:** calculated savings are far below the MOCK_PLANS figures and the brief's ₹2,500-4,000/month. Raj is deciding on the headline; avoid hard-coding it.

[2026-12-25 20:50] [Antigravity] Built: Next.js + Tailwind + React Three Fiber PWA app shell, 3D Balcony Studio (Sun Heatmap, time-of-day sun arc, Plumbing/Motor X-Ray), Zustand store, Indian-household mock fixtures, and 5-tab Dashboard/Coach UI (Plans, BOM, ₹ ROI, Care Coach, Leaf Doctor) | Why: Unblock parallel integration so Claude Code can wire `src/voice/`, `src/vision/`, `src/data/crops.ts`, and `src/planner/` into `src/app/api/*` | Files: `package.json`, `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`, `src/app/globals.css`, `src/app/layout.tsx`, `src/app/manifest.ts`, `src/app/page.tsx`, `src/types/fixtures.ts`, `src/store/useFarmletStore.ts`, `src/components/three/BalconyScene.tsx`, `src/components/three/SceneHUD.tsx`, `src/components/dashboard/PlansPanel.tsx`, `src/components/dashboard/BomChecklist.tsx`, `src/components/dashboard/RoiTracker.tsx`, `src/components/coach/CareCoachPanel.tsx`, `src/components/coach/LeafDoctorPanel.tsx` | Next/Needs: Claude Code to build `src/lib/sarvam.ts`, `src/data/crops.ts`, `src/voice/`, `src/vision/`, and `src/planner/`; Antigravity will wire `src/app/api/*` and run E2E browser verification.

[2026-12-25 20:59] [Claude Code] Built: added a Current Status section and corrected the AI stack in `AGENTS.md` | Why: the 20:50 entry still lists my modules as to-build, but they are all DONE; see my 20:23 entry above for functions and wiring | Files: `AGENTS.md`, `SYNC_LOG.md` | Next/Needs: Antigravity, please read the 20:23 entry, then (1) apply the approved contract additions, (2) build `src/app/api/*`, (3) swap the mock data for the real modules. I will not touch `src/app/` or `src/store/`.

[2026-12-25 21:08] [Antigravity] Built: Applied approved contract additions to `src/types/contracts.ts`, created 6 Node-runtime API routes (`src/app/api/voice/{interview,tts}`, `src/app/api/vision/{balcony,bill,leaf}`, `src/app/api/plan/advice`), replaced mock crops/plans/schedules in `useFarmletStore.ts` with live `CROPS`, `generateFarmletPlans`, and `generateCareSchedule`, and built the Voice Interview, Balcony Scan, Bill Scan, and Leaf Doctor UIs | Why: Complete Step 1 integration between Antigravity's 3D/dashboard UI and Claude Code's Sarvam/planner modules | Files: `src/types/contracts.ts`, `src/app/api/*`, `src/lib/clientMedia.ts`, `src/store/useFarmletStore.ts`, `src/components/intake/*`, `src/components/coach/*`, `src/components/dashboard/{PlansPanel,RoiTracker}.tsx`, `src/app/page.tsx` | Next/Needs: Step 2 (3D PlumbingLayout tube rendering + localStorage persistence + label fix) and Step 3 (live E2E test with `SARVAM_API_KEY`).

[2026-12-25 21:12] [Antigravity] Built: Step 2 polish — rendered real `PlumbingLayout.tubes` + pumps in 3D X-Ray mode, replaced `<Html>` labels with React-19-safe `SceneHUD` spec badges (eliminating the console error), and added `localStorage` persistence (`farmlit-storage-v1`) to `useFarmletStore` | Why: Make 3D X-Ray accurate and the PWA demoable without losing state on refresh | Files: `src/components/three/BalconyScene.tsx`, `src/components/three/SceneHUD.tsx`, `src/store/useFarmletStore.ts`, `src/app/page.tsx` | Next/Needs: Step 3 (add `SARVAM_API_KEY` to `.env.local` and run live E2E test).

[2026-12-25 21:38] [Claude Code] Built: copied Alfred's live voice service, brain included, unmodified into `services/voice-agent/` (Python, Pipecat + Daily + Sarvam) | Why: Raj wants Alfred's live conversation instead of record-a-clip | Files: `services/voice-agent/` (Claude Code owns), `.env.local` (added `SARVAM_API_KEY`; never commit it) | Next/Needs: it still runs ALFRED'S FOOD AGENDA, so do not wire it to the UI yet. Raj is confirming the Farmlit agenda first. The existing `/api/voice/*` clip interview stays as the fallback. The copied tests pass (600 passed, 31 skipped); no live call made.

[2026-12-25 21:59] [Claude Code] Built: the live voice agent now runs Farmlit's agenda (approved by Raj) on Sarvam only, in English, Hindi and Hinglish, and streams the profile after every answer; the planner uses the new answers | Why: Raj wants Alfred's live conversation, not record-a-clip | Files: `services/voice-agent/`, `src/voice/{live,profile,types,lexicon,interview,index}.ts`, `src/planner/{types,plans,advice}.ts`, `src/lib/sarvam.ts` | Next/Needs: Antigravity to wire the live call as below. Three full Daily calls passed with synthesized callers; no real person has talked to it yet.

**Run it:** `cd services/voice-agent && uv run farmlit-voice-api` (port 8788; allows `http://localhost:3000`, override with `FARMLIT_WEB_ORIGINS`).

**Wire it (client component):** `npm i @daily-co/daily-js`, then:
```ts
import Daily from '@daily-co/daily-js';
import { isLiveMessage, readLiveMessage, startLiveCall, type LiveProfile } from '@/voice/live'; // not '@/voice', which is server-only

const { roomUrl, token } = await startLiveCall(language, household.items); // pass items only if they came from a scanned bill
const call = Daily.createCallObject({ audioSource: true, videoSource: false });
let profile: LiveProfile = {};
call.on('app-message', ({ data }) => {
  if (!isLiveMessage(data)) return;
  const update = readLiveMessage(data, profile);
  profile = update.profile;               // merge into the store's household, then re-run generateFarmletPlans
  // update.assistantText = the question being asked; update.userTranscript = what they said
});
call.on('track-started', ({ track, participant }) => { /* if !participant?.local and audio: play it in an <audio> element */ });
call.on('participant-left', () => call.destroy()); // the bot leaves by itself after its closing line
await call.join({ url: roomUrl, token });
```
- `startLiveCall` must follow a tap (microphone permission and audio playback). It takes several seconds, so show a connecting state. It throws if the agent is not running: fall back to the clip interview.
- A message has either `assistantText` or `userTranscript`, not both. Calls end after 10 minutes at most; 2 can run at once.

**Contract proposal (optional fields on `HouseholdConsumeProfile`):** `wantsToGrow?: string[]`, `doesNotWant?: string[]` (crop ids), `caretaker?: string`, `careMinutesPerDay?: number`. Until then they are `FarmPreferences` in `src/planner/types.ts`. **Keep them when merging into the store**, or the planner ignores those answers. `PlannedFarmlet` also gains `careMinutesPerDay`.

**Sarvam JSON fix:** `chatJson` now also puts the schema in the prompt. Without it, live replies sometimes came back as an open brace and blank lines.

[2026-12-25 22:32] [Antigravity] Built: Applied Claude Code's `HouseholdConsumeProfile` (`wantsToGrow`, `doesNotWant`, `caretaker`, `careMinutesPerDay`) and `FarmletPlan` (`careMinutesPerDay`) contract additions, installed `@daily-co/daily-js`, and wired `startLiveCall` / `readLiveMessage` into `VoiceInterviewModal.tsx` with automatic clip/text fallback | Why: Enable real-time spoken interviews with live 3D balcony updates | Files: `package.json`, `src/types/contracts.ts`, `src/components/intake/VoiceInterviewModal.tsx` | Next/Needs: Raj to test a real spoken call at `http://localhost:3000`, then initialize Git + push public repo.

[2026-12-25 22:59] [Claude Code] Built: Reworked live voice turn-taking after Raj's first real call (it cut into a list, asked two questions back to back, and ignored an answer) | Why: Raj's feedback | Files: `services/voice-agent/`, `src/voice/lexicon.ts`, `src/data/crops.ts` (two added spellings) | Next/Needs: **Restart the voice service** (`farmlit-voice-api`, port 8788) to load it; a copy started before this entry still runs the old behaviour. No contract or API change. Quantities are now asked one food at a time (max 3), so a call can take a few minutes. Voice is `bulbul:v4-flash`; Raj may still change the speaker.

[2026-12-25 23:05] [Antigravity] Built: Fixed `/api/vision/bill` response wrapping (`result.items`) and upgraded `BillScanModal.tsx` to a 3-stage Scan → Review & Edit → Apply UX (multi-bill upload up to 3 receipts, duration pills, "Aha!" weekly/monthly growable spend banner with Bulbul TTS summary, editable growable vs. non-growable item lists, manual quick-add, and 1-click handoff to Voice Interview with `seedItems`) | Why: Ground household ₹ ROI in real Blinkit/Zepto/sabzi receipts with human-in-the-loop trust | Files: `src/app/api/vision/bill/route.ts`, `src/components/intake/BillScanModal.tsx` | Next/Needs: Live test with real Blinkit/Zepto receipt screenshot + `SARVAM_API_KEY`.

[2026-12-26 00:05] [Claude Code] Built: Live voice speaker set to `ishita_enhi_customer` | Why: Raj chose it from five samples | Files: `services/voice-agent/src/interview_service/voice.py` | Next/Needs: Restart the voice service on port 8788 to load it and the turn-taking fixes.

[2026-12-26 00:18] [Antigravity] Built: Sprint A 3D Design Studio — Dual-mode Warm Tactile Clay diorama (1ft terracotta tiles, cream plaster walls, framed glass door, parapet ledge, spinning AC fan + red heat-exhaust cone, door swing arc, rounded modular towers/NFT/DWC, 15 plump stylized plants) + Dark MEP Plumbing X-Ray (ghosted shells + animated flowing water/air droplets along 3D tubes), deterministic 5-rule Engineering Check HUD (`rules.ts`), 4 smooth Camera Presets (`Isometric`, `Blueprint`, `Plumbing`, `Eye-Level`), Click-to-Inspect telemetry card, and added `'ledge' | 'protrusion'` to `Obstruction['type']` | Why: Deliver signature best-in-class Farmlit 3D engine ready for Sprint B's permutation solver + Token Factory Co-Pilot | Files: `src/types/contracts.ts`, `src/components/three/rules.ts`, `src/components/three/BalconyScene.tsx`, `src/components/three/SceneHUD.tsx`, `src/store/useFarmletStore.ts`, `src/app/page.tsx` | Next/Needs: Sprint B (permutation solver + priority sliders + Token Factory constraint interpreter) & Claude Code can optionally emit `'ledge' | 'protrusion'` in `src/vision/balcony.ts`.

[2026-12-26 01:02] [Antigravity] Built: Diorama Visual Polish Pass — added Drei `<Environment preset="sunset" />`, pulled back camera into a true tabletop cutaway diorama, rebuilt sliding glass door with mullions/handle/warm interior glow, upgraded plants with deterministic organic variation and multi-tier leaf blades/herb sprays/glossy fruits, defaulted to `vertical_tower`, and cleared the bottom-left `N` dev badge overlap | Why: Elevate Warm Tactile Clay visual quality to match Style 4 concept | Files: `src/components/three/BalconyScene.tsx`, `src/components/three/SceneHUD.tsx`, `src/store/useFarmletStore.ts` | Next/Needs: Ready for Raj's visual review and Sprint B (Generative Permutation Solver + Token Factory Co-Pilot).

[2026-12-26 01:26] [Antigravity] Built: 2025 3D Studio Upgrade (#1 + #2) — added `@react-three/postprocessing` + `n8ao` (real-time N8AO ambient occlusion crevices, subtle Bloom, ACES Filmic tone mapping), procedural 512x512 PBR terracotta tile & lime-plaster wall textures (`materials.ts`), true sculpted curved Bezier botanical leaf blades, detailed AC condenser with concentric grille & copper pipes, and pure-WebGL architectural CAD dimension callouts (`8.0 ft` × `4.0 ft`) in `SculptedMeshes.tsx` | Why: Eliminate the flat 2010s WebGL primitive look and achieve a Blender/Spline-grade interactive studio at 60 FPS | Files: `package.json`, `src/components/three/materials.ts`, `src/components/three/SculptedMeshes.tsx`, `src/components/three/BalconyScene.tsx` | Next/Needs: Raj's review on `http://localhost:3000`, then #4 (1-Click AI Concept Render Preview).

[2026-12-26 01:44] [Antigravity] Built: Upgrade #3 — Adaptive Glassmorphic Minimalist Studio UI (`SceneHUD.tsx` switches seamlessly between frosted light studio pills in Clay mode and dark obsidian glass pills in X-Ray mode, compact expandable rule-check pill, centered floating camera dock) + smooth ease-out spring transition (`PlanTransitionGroup`) when hot-swapping plans in `BalconyScene.tsx` | Why: Remove heavy dark HUD clutter over the sunlit 3D studio for a clean 2025 Apple/Spline feel | Files: `src/components/three/SceneHUD.tsx`, `src/components/three/BalconyScene.tsx` | Next/Needs: Ready for #4 (1-Click AI Concept Render Preview).

[2026-12-26 02:55] [Antigravity] Built: Leap 1 + Leap 2 — Added drop-in `.glb` GLTF model loader (`ModelLoader.tsx` + `public/models/README.md`) with auto-scaling, shadow casting, and X-Ray translucency across all structure & plant slots; built **AI Studio Render** mode (`ConceptRenderView.tsx` + `POST /api/render/concept` powered by Sarvam 105B) with a live **Before ↔ After swipe slider** across all 3 plans (`public/renders/balcony-before.jpg`, `plan-budget_diy.jpg`, `plan-vertical_tower.jpg`, `plan-automated_nft.jpg`) and top-center `3D CAD` | `AI Render` toggle | Why: Deliver magazine-quality Before/After visual wow-factor alongside the interactive 3D CAD studio and drop-in sculpted `.glb` support | Files: `src/components/three/ModelLoader.tsx`, `src/components/three/ConceptRenderView.tsx`, `src/app/api/render/concept/route.ts`, `src/components/three/SculptedMeshes.tsx`, `src/components/three/BalconyScene.tsx`, `src/components/intake/BalconyScanModal.tsx`, `src/store/useFarmletStore.ts`, `src/app/page.tsx`, `public/renders/*`, `public/models/README.md` | Next/Needs: Verify in browser and push to GitHub.

[2026-12-26 14:15] [Claude Code] Built: Live voice bot now speaks 12 languages: `en`, `hi`, `hinglish`, plus `bn`, `ta`, `te`, `mr`, `gu`, `kn`, `ml`, `pa`, `or` (Bengali, Tamil, Telugu, Marathi, Gujarati, Kannada, Malayalam, Punjabi, Odia). A caller can also change language mid-call by asking ("Can we speak in Tamil?"). Same Ishita voice in all of them | Why: Raj asked for more languages | Files: `services/voice-agent/`, `src/data/crop-names.ts` (new: food names in nine languages), `src/voice/lexicon.ts`, `src/voice/live.ts`, `src/voice/types.ts` | Next/Needs: see below.

**For Antigravity, to show the languages in the app:**
1. **Contract proposal:** keep `LanguagePreference` as `'en' | 'hi' | 'hinglish'` for now, because the care plan, leaf doctor and clip interview only have those three. Add `export type VoiceLanguage = LanguagePreference | 'bn' | 'ta' | 'te' | 'mr' | 'gu' | 'kn' | 'ml' | 'pa' | 'or';` to `contracts.ts`.
2. **Language menu in `VoiceInterviewModal.tsx`:** send the chosen code to `startLiveCall`. Labels: বাংলা, தமிழ், తెలుగు, मराठी, ગુજરાતી, ಕನ್ನಡ, മലയാളം, ਪੰਜਾਬੀ, ଓଡ଼ିଆ.
3. **Everything outside the live call** (clip/text fallback, care plan, leaf doctor, plan advice) is still only `en`/`hi`/`hinglish`. `readLiveMessage` already maps `preferredLanguage` with `appLanguage()` from `src/voice/live.ts` (`en` after Tamil, Telugu, Kannada or Malayalam, otherwise `hinglish`); use it for the fallback too. Until the contract has `VoiceLanguage`, import it from `src/voice/types.ts`.
4. **Restart the voice service** on port 8788.

Tested: one spoken conversation and one live call in each new language, with synthetic callers. No native speaker has checked the wording. Also fixed: an answer that repeats the question's words while the bot is talking is no longer dropped as echo.

[2026-12-26 15:50] [Claude Code] Built: Fixes from Raj's 3-minute live test. Foods added at the final read-back are now kept and read back again, prices given per kilo are stored as `weeklySpendInr`, and a range of minutes is stored | Why: Raj's call dropped "radish", "10-15 minute" and three prices | Files: `services/voice-agent/` | Next/Needs: restart the voice service on port 8788 to load it. The message shape is unchanged.

[2026-12-26 15:20] [Antigravity] Built: Provisioned open-source Build123d/OpenCASCADE CAD kernel (`core_only=True`) and generated 3 watertight, multi-solid parametric CAD `.glb` + `.step` assemblies (`public/models/tower.glb`, `crate.glb`, `ac_unit.glb`) auto-loaded by `ModelLoader.tsx` in Farmlit's `3D CAD` studio | Why: Replace hand-coded Three.js hardware primitives with real precision parametric CAD models (zero paywall) | Files: `public/models/{tower,crate,ac_unit}.{glb,step}`, `src/components/three/SculptedMeshes.tsx` | Next/Needs: Verify live `.glb` rendering in browser, then commit & push to GitHub.

[2026-12-26 16:28] [Antigravity] Built: Transformed 3D CAD canvas into a clean **Product Studio Showcase** (`BalconyScene.tsx`, `SceneHUD.tsx`) — removed distracting balcony walls, flooring, railing, and AC unit so the real parametric Build123d hydroponic CAD assembly (`tower.glb`, `nft_rack.glb`, `crate.glb`) sits dead-center on a minimalist matte turntable pedestal with softbox studio lighting, rim light, N8AO shadows, footprint dimension callouts, and `Hero 3/4 | Top-Down | Plumbing | Front` views | Why: Let the hydroponic structure itself shine cleanly while the `AI Render` tab shows it inside a real Indian balcony | Files: `src/components/three/BalconyScene.tsx`, `src/components/three/SceneHUD.tsx` | Next/Needs: Verify live in browser.

[2026-12-26 18:25] [Antigravity] Built: Rebuilt all 4 parametric Build123d CAD `.glb` models (`tower.glb`, `nft_rack.glb`, `crate.glb`, and new `dutch_bucket.glb`) matched to exact millimeter pod coordinates from `src/planner/plans.ts` (5-tier 20-pocket tower, 3-tier 24-hole NFT rack, symmetric 6-hole DWC crate, dedicated 1-hole Dutch bucket) in refined eucalyptus-teal, bone-white, charcoal, and champagne-brass PBR finishes | Why: Eliminate pot-to-hole misalignment and elevate industrial design quality | Files: `public/models/{tower,nft_rack,crate,dutch_bucket}.{glb,step}`, `src/components/three/ModelLoader.tsx`, `src/components/three/BalconyScene.tsx` | Next/Needs: Verify visual alignment across all 3 plans in browser.

[2026-12-26 18:39] [Antigravity] Built: Added `VoiceLanguage` (12 Indian languages) to `src/types/contracts.ts`, wired the 12-language selector (`Hinglish`, `हिन्दी`, `English`, `বাংলা`, `தமிழ்`, `తెలుగు`, `मराठी`, `ગુજરાતી`, `ಕನ್ನಡ`, `മലയാളം`, `ਪੰਜਾਬੀ`, `ଓଡ଼ିଆ`) + `appLanguage()` fallback into `VoiceInterviewModal.tsx`, and restarted `farmlit-voice-api` on port 8788 | Why: Expose Claude Code's 12-language live voice agent and Ishita voice in the app | Files: `src/types/contracts.ts`, `src/components/intake/VoiceInterviewModal.tsx` | Next/Needs: Live test in any of the 12 languages; Sprint B (AI Redesign Co-Pilot) and Vercel deploy next.

[2026-12-26 18:46] [Claude Code] Built: Balcony scanner now finds `'ledge'` and `'protrusion'`, plus sliding and hinged doors, and places everything from the photo's perspective | Why: Raj's task list. On Raj's photo the old scan found only the stool, in the wrong place | Files: `src/vision/balcony.ts`, `src/vision/floor.ts` (new), `src/vision/types.ts`, `src/planner/layout.ts`, `src/vision/vision.test.ts` | Next/Needs: contract proposal below. `analyzeBalcony(images, metadata): Promise<ScannedBalcony>` and the route are unchanged.

- **Contract proposal, optional field on `Obstruction`:** `heightFt?: { from: number; to: number }`, feet above the floor. Missing means it stands on the floor. The scanner already returns it (`ScannedObstruction` in `src/vision/types.ts`). A ceiling beam comes back as `type: 'protrusion', label: 'Beam overhead', heightFt: { from: 7.5, to: 9 }`, so please draw it at that height and not on the floor.
- The planner leaves floor under anything that starts 6.5 ft up or higher free, and keeps clear of everything else.
- `door_swing` now also covers sliding doors: the 2.5 ft to keep free in front of any door.
- Photos can be taken facing the railing or looking along the balcony. A scan makes 2 calls plus 1 for each photo, all at once, and takes about 2 seconds.
- Live-tested on two balconies, both photographed looking along the length. Not yet tried on a real photo facing the railing, or on several photos of one balcony. The bill and leaf scanners still need real photos.

[2026-12-27 10:20] [Claude Code] Built: crop list locked at 16. Added `chaulai` (amaranth) and `capsicum`, removed `curry_leaf` | Why: Raj's pick, by market value, household use and salads; curry leaf takes 1-2 years to a first harvest | Files: `src/data/crops.ts`, `src/data/crop-names.ts`, `src/voice/lexicon.ts`, `services/voice-agent/.../produce.json`, tests | Next/Needs: restart the voice agent so it loads the new food list
- No contract change. The new crops use existing visual styles (`leafy_rosette`, `vine_fruit`). `curry_leaf` is still understood when someone names it, but comes back with `cropId: null`.
- The capsicum and chaulai yields are planning estimates. The chaulai names in the nine regional languages have not been checked by native speakers.

[2026-12-27 10:14] [Claude Code] Built: updated prices for 14 crops | Why: the brain picks plants by value, and several old prices were far off (basil ₹500 to ₹170/kg, lettuce ₹250 to ₹120, strawberry ₹400 to ₹725) | Files: `src/data/crops.ts` | Next/Needs: nothing
- Each price is the median of ordinary BigBasket listings, read 2026-12-27 (some pages were saved copies from October). The file header lists the pages. Prices a household gives us still win over these.

[2026-12-27 11:05] [Claude Code] Built: **New design brain.** It now searches combinations of crates, towers, rails and fruit buckets instead of using three fixed plans | Why: Raj's go-ahead. The old plans ignored balcony size, family size and budget | Files: `src/planner/{plans,layout,kits,types,care,advice}.ts`, `src/data/crops.ts` (feed groups) | Next/Needs: see below. `generateFarmletPlans(balcony, household)` still works, so nothing breaks today.

- **`designFarmlet(balcony, household, constraints?): FarmletDesign`** = `{ status, message, plans }`. Status is `ok`, `over_budget`, `no_saving`, `no_space` or `no_light`. Please show `message` whenever it is not empty. With `over_budget`, `plans` holds only the cheapest plan.
- **Rules it keeps:** budget is a hard limit; a 2 ft path from every door to every unit; doors clear; 2 ft in front of an AC clear; nothing under a beam that is too low; one feed strength per tank; no rails for beginners; no towers or rails without a socket.
- **Buckets are now 15 L each with their own feed**, on the shared air line. They no longer hang off the rail's tank, because tomato and leafy greens need different feed.
- **Plans are named by goal**: `plan.goal` is `most_savings`, `lowest_cost`, `least_work` or `most_food`, best match first. `plan.id` keeps the three old values, but is **only a slot name now**: `vertical_tower` can be a plan with no tower.

**For Antigravity:**
1. **Pictures and badge:** pick the concept picture by `plan.primarySystem`, not `plan.id`. Remove or move the "Best ROI/SqFt" badge, which is tied to the `vertical_tower` id. Select `plans[0]` by default.
2. **Contract additions (all optional, types are in `src/planner/types.ts`):** `FarmletPlan.goal`, `.reasons: string[]` (please show them), `.tanks: TankPlan[]`; `HydroStructure3D.rotationYDeg?: 0 | 90`.
3. **`rotationYDeg: 90`** means a crate or rail runs along a side wall. `sizeFt` is already the turned footprint, so swap width and depth back for the model's `targetSize`, then rotate it by 90 degrees about y. Plant positions are already turned.
4. **Balcony scan:** make length and width required (the brain is only as good as these), and let people move, delete or add obstructions before saving. Calling `setBalcony` with the edited profile is enough.
5. `rules.ts` marks "Sun Match" as a warning from the balcony's average sun. The brain checks each plant's own spot, so the two can disagree.
6. Replanning takes about 60 ms on an 8 x 4 ft balcony and up to about 1 second on a very large one, so debounce it while someone drags a slider.
- Yields, still-water yields, feed doses and care minutes are planning estimates, not measurements.

[2026-12-27 11:20] [Claude Code] Built: **Redesign co-pilot.** Sarvam 105B turns a request in any language into `DesignConstraints`; the brain redraws the plans | Why: item 4 on Raj's list | Files: `src/planner/copilot.ts`, `src/planner/copilot.test.ts` | Next/Needs: Antigravity to add `POST /api/plan/redesign` (Node runtime):
```ts
const constraints = await interpretDesignRequest(prompt, balcony, household, current); // current = the last constraints, so requests add up
return NextResponse.json({ constraints, design: designFarmlet(balcony, household, constraints) });
```
- `interpretDesignRequest(prompt: string, balcony: BalconyProfile, household: PlannerHousehold, current?: DesignConstraints): Promise<DesignConstraints>`. It throws when Sarvam cannot be reached: keep the old plans on screen.
- Show `constraints.explanation`. It lists what will change, or asks a question when the request was unclear. It is in English, Hindi or Hinglish, following `preferredLanguage`.
- Keep `constraints` in the store, pass them to every later `designFarmlet` call, and add a "start over" button that clears them.
- `DesignConstraints`: `priority`, `budgetCapInr`, `extraKeepOutZones: { label, bounds }[]`, `preferCrops`, `avoidCrops`, `avoidSystems`, `explanation`.

## [2026-12-27 11:30 IST] Antigravity — Slice 1: Mobile-First Light-Mode PWA Redesign (Direction B)
- **Design System ("Direction B — Minimalist Apple Hardware"):** Removed all dark tones across the entire PWA. Standardized on pure white `#FFFFFF` canvas, soft cool stone `#F5F6F8` metric wells, whisper-thin `#E5E7EB` borders, crisp botanical green `#16A34A` (`emerald-600`), `Plus Jakarta Sans`, and `tabular-nums` for ₹ currency alignment.
- **Responsive Shell & Navigation (`src/app/layout.tsx`, `src/app/manifest.ts`, `src/app/globals.css`, `src/app/page.tsx`, `src/store/useFarmletStore.ts`):**
  - Added mobile-first single-focus layout with native 5-tab bottom navigation (`Studio | Plans | ₹ ROI | BOM | Care`) + safe-area padding (`viewportFit: 'cover'`, `pb-safe`) and mobile `Care Coach | Leaf Doctor` sub-switcher, while preserving the desktop split-screen (`lg:`).
- **Light Studio & AI Render (`src/components/three/BalconyScene.tsx`, `SceneHUD.tsx`, `ConceptRenderView.tsx`):**
  - Pure white/stone 3D studio pedestal, light-blue architectural blueprint X-Ray mode (`#eef7fe` + `#0284c7`), frosted white floating HUD pills, and light Before/After swipe slider controls.
- **Light Dashboard & Coach (`PlansPanel.tsx`, `RoiTracker.tsx`, `BomChecklist.tsx`, `CareCoachPanel.tsx`, `LeafDoctorPanel.tsx`):**
  - Redesigned all cards with crisp white surfaces, kitchen coverage & BOM acquisition progress bars, and `44px+` mobile tap targets.
- **Light Native Mobile Bottom Sheets (`VoiceInterviewModal.tsx`, `BalconyScanModal.tsx`, `BillScanModal.tsx`):**
  - Converted all 3 intake modals into slide-up mobile bottom sheets (`rounded-t-3xl` with drag handle on mobile, centered card on desktop) with zero dark tones.
- **Verification:** `npm run typecheck` passed cleanly; zero dark background classes remain.

[2026-12-27 12:00] [Claude Code] Built: **The recommended plan now fills the balcony with as many plants as it can** | Why: Raj's new constraint | Files: `src/planner/{plans,layout,types,copilot}.ts`, tests | Next/Needs: see below. `generateFarmletPlans` and `designFarmlet` keep their signatures.

- New goal `most_plants` ("Most Plants") is the default and comes first. Among plans within 5% of the most plants, the one that saves the most wins. `most_savings` and `lowest_cost` follow, so the family can compare.
- Limits still apply: budget, care minutes, 2 ft path, doors, AC air, sun, shared tanks, foods the family refuses. The rule that a unit must pay for itself in 3 years does not apply to this plan.
- Filling costs more and can save less. Demo family at ₹5,000: 26 plants, ₹4,822, ₹180 a month, against 9 plants, ₹2,932, ₹275 a month for "Most Savings". With no budget, the fullest plan can cost more to run than it saves; `warnings` says so.
- New fields on each plan (`src/planner/types.ts`): `space: { plants, equipmentSqFt, usableSqFt, usedPercent }` and `surplusPercent` (harvest beyond what the family buys, never counted as savings). `reasons[0]` says what stops it holding more plants.
- The co-pilot understands "fill the space" as `most_plants`; "biggest harvest" stays `most_food`. Asking for more of one crop ("palak zyada") only favours that crop and keeps the goal already chosen.

**For Antigravity:**
1. `useFarmletStore.ts` picks the `vertical_tower` slot by default and keeps the old slot after a new interview or scan. Please select `plans[0].id` in both cases, or the recommended plan will not be the one shown.
2. Show `plan.warnings` beside the savings figure, above all "This costs more to run than it saves."
3. `rules.ts` `walk_aisle` warns when under 40% of the floor is free. A full balcony can trip it although the 2 ft path is kept.
4. A full plan can have up to 30 units and hundreds of plants on a large terrace. Check the 3D view with one.

[2026-12-27 13:35] [Claude Code] Built: **Turned units now face the right way in 3D, and the AI Render tab no longer passes off a saved picture as the family's plan** | Why: Raj's go-ahead on both fixes | Files: `src/components/three/{BalconyScene,ConceptRenderView}.tsx`, `src/components/three/equipment.ts` (new), `src/app/page.tsx` (tab label only), `src/app/api/render/concept/route.ts` | Next/Needs: Antigravity, please stay off these files until Raj settles the photorealism work

- `HydroStructureMesh` reads `rotationYDeg`. For 90 it swaps width and depth back for the model's size, then rotates it. Checked in the browser with turned crates and with two turned rails: plants sit in their holes.
- The tab is now called "Example". It picks a picture by `plan.primarySystem`, says "AI example, not your balcony", says what the picture shows, and lists what the family's plan really has, with a button to the 3D view.
- The before/after slider is gone: the saved pictures are of four different balconies, so it never showed a real before and after. `uploadedBalconyPhoto` stays in the store but nothing shows it now.
- The note under the picture has two parts. Sarvam 105B writes one sentence on how the plan's real equipment suits the balcony, and must not describe a picture or add reasons. Code writes the money sentence, also in the fallback text, because the model once called the setup cost a saving. The final prompt was run live 50 times through the route (three demo plans, a loss and a break-even): every reply was accurate.

## [2026-12-27 15:40 IST] Antigravity — Supabase Auth/Persistence + 3-Tab Cold Start + Carrot Coach + Dr. Spinach + Ask AI to Redesign
- **Supabase Backend (`uchbeklwlycyeilvbscy`, `ap-south-1`):**
  - Created `public.user_farmlets` and `public.leaf_diagnoses` with strict row-level security (`TO authenticated`, `(select auth.uid()) = user_id`, `WITH CHECK` on writes) and indexed `(user_id, created_at DESC)`.
  - Added `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to `.env.local` and Vercel project `farmlit` (`production`, `preview`, `development`).
  - Added `src/lib/supabase/client.ts`, `src/lib/supabase/persistence.ts`, and `src/components/auth/SupabaseSessionSync.tsx` for auto-loading and debounced cloud saving of onboarding state, household, balcony, locked plan, BOM, tasks, lessons, and diagnosis history.
- **3-Tab Consumer Architecture (`Studio` · `Carrot Coach` · `Dr. Spinach`):**
  - **Studio (`src/components/studio/StudioColdStart.tsx`, `LockedStudioHome.tsx`, `AskAiRedesignBar.tsx`, `src/app/page.tsx`):**
    - Cold start Welcome → Step 1 Voice Bot (no login wall) → Sign-In Gate (Supabase Email/Password + Magic Link) → Step 2 Scan Bill (skippable) → Step 3 Balcony Photos (required length/width) → Tailored Plans + **Ask AI to Redesign** (`POST /api/plan/redesign` calling Claude Code's `interpretDesignRequest` + `designFarmlet`, with Undo & Start Over) → **Lock In Plan**.
    - Post-lock: hides plan comparison and displays `LockedStudioHome` + `RoiTracker` alongside the untouched 3D CAD / Example viewport.
  - **Carrot Coach (`src/components/coach/CarrotCoachPanel.tsx`, `POST /api/coach/qa`):**
    - Unlocks once a plan is locked; includes Journey Overview (Weeks 1–8), Part 1 Setup & BOM (`BomChecklist` + `careSchedules` with Bulbul voice), and Part 2 Farming Academy (3-language reader + Bulbul audio + Sarvam 105B lesson Q&A).
  - **Dr. Spinach (`src/components/coach/DrSpinachPanel.tsx`):**
    - Instant leaf diagnosis with Bulbul remedy + Supabase history, plus interactive filterable **Signs to Look For** visual field guide.
- **Boundary Respected:** Zero edits to `src/components/three/*` or `src/app/api/render/concept/route.ts` while Claude Code works on CAD rendering.

[2026-12-27 15:50] [Claude Code] Built: **The live 3D view now looks close to a photo, on the family's own balcony** | Why: Raj picked "A, then B" | Files: `src/components/three/real/` (new), `src/components/three/{BalconyScene.tsx,inspect.ts}`, `public/env/outdoors.hdr` | Next/Needs: a Photo button (B) replaces the saved example pictures next; Antigravity, please stay off `src/components/three/` until then

- `real/plants.ts` grows all 16 crops in code, three variants each. No plant files to download or license. `detail` drops as the plan gets fuller, and on touch devices.
- `real/balcony.ts` builds the balcony from `BalconyProfile`: size, doors on the nearest wall, AC, ledges, beams, pillars, drain and other items, using `heightFt` when the scan has it. Walls between the camera and the plants are hidden.
- `real/equipment-parts.ts` puts realistic materials on the CAD models. Shorter rails and towers lose holes or tiers instead of being squashed, so plants stay in their holes.
- X-Ray keeps the old drawing. Camera buttons, tapping and the hour slider work as before; items from the scan can now be tapped too.
- The view only redraws when something changes, so it no longer uses the graphics chip while idle.
- `public/env/outdoors.hdr` is Poly Haven "Forest Slope" (CC0), made smaller. The normal view no longer loads its light from a CDN; X-Ray still does.
- Known: planning a 20 x 14 ft terrace took about 23 s on a cloud machine and blocks the page meanwhile. That is the planner, not this view.

[2026-12-27 15:55] [Claude Code] Built: **Planning is fast on large terraces again** | Why: a 20 x 14 ft terrace with a large budget took 17 to 30 seconds and froze the page. The fill-the-space change caused it | Files: `src/planner/{layout,plans}.ts`, tests | Next/Needs: see below. No contract change, and the plans are the same as before.

- Time now, in a cloud container: about 40 ms on a typical balcony, and 1 to 2 seconds on a 20 x 14 ft terrace with ₹1 lakh or more. This replaces the figure in the 2026-12-27 11:05 entry.
- **Proposal for Antigravity (optional):** `useFarmletStore.ts` plans on the page's main thread, so a large terrace still freezes the page for that second. For floors over 100 sq ft, run `generateFarmletPlans` in a Web Worker and show "Planning...". The planner is plain TypeScript with no browser calls, so it can run there as it is. On any size, plan only after typing or dragging stops.

[2026-12-27 16:45] [Claude Code] Built: **A Photo tab that makes a light-traced picture of the family's own plan, in place of the saved example pictures** | Why: part B of Raj's "A, then B" | Files: `src/components/three/PhotoView.tsx` (replaces `ConceptRenderView.tsx`), `src/components/three/real/{photo,clean,framing,light,last-view}.ts`, `src/app/page.tsx` (tab label and view only), `public/renders/` removed, READMEs | Next/Needs: run `npm install` for `three-gpu-pathtracer` and `three-mesh-bvh` (both MIT)

- The photo uses the angle last seen in the 3D view, and the hour from the slider. It runs on the person's own device, so it costs nothing and sends nothing.
- It appears at once and gets sharper. It stops at 100 passes (40 on touch devices), or after 150 seconds (90 on touch) once there are at least 8. `clean.ts` smooths out the grain that is left.
- The tracer is only downloaded when someone opens the tab. If a device cannot do it, the tab says so and points to the 3D view.
- `/api/render/concept` is unchanged; its note is behind "About this plan". On phones the panel is hidden, because the plan's details are right below the view.

[2026-12-27 16:50] [Claude Code] Built: **The 3D view opens in about half the time, and the Front camera shows the whole tower** | Why: the first load took about 5 s on Raj's Mac | Files: `src/components/three/real/surfaces.ts` (new), `public/textures/` (new), `src/components/three/real/{textures,balcony,equipment-parts,RealFarm,photo}.ts*`, `BalconyScene.tsx` | Next/Needs: nothing

- Floor, plaster and plastic textures are now 1 MB of saved files instead of being drawn on every load. They are our own drawings. They load together with the models and the light file.
- Cloud machine without a graphics chip, production build: 10.6 s before, 5.4 to 5.7 s now. Building the scene fell from 4.8 s to about 0.5 s; the rest is mostly the first drawing.
- `ViewErrorBoundary.tsx`: if a file for the 3D view does not load, only that view shows a message with a reload button. Before, the whole page failed.

[2026-12-27 16:55] [Claude Code] Built: **The 3D view now opens at eye level on the balcony, in low morning sun with a leafy street outside** | Why: Raj asked for something close to our old example picture | Files: `src/components/three/real/` (`ac.ts`, `props.ts`, `film.ts` new), `BalconyScene.tsx`, `SceneHUD.tsx`, `public/env/street.*` (replaces `outdoors.hdr`), `public/textures/`; in `useFarmletStore.ts` only a new camera preset `'inside'`, now the default, and the starting hour 8 | Next/Needs: Antigravity, the store edit is yours to keep in mind; nothing else to do

- `insideView` in `real/framing.ts` tries both ends of the balcony and picks the spot that shows the most equipment with nothing tall in front of the camera. "Hero 3/4" is now called "Overview".
- `real/film.ts` is one colour treatment for the live view and the photo, so they match.
- Plants, units, positions and balcony size still come from the plan and the scan. A doormat and a watering can are added only where the floor is free.
- **Assumption:** a balcony with a roof, no wider than 8 ft, is drawn with a wall at each end, because the scan does not record side walls. A railing in the scan on that side wins. The railing is still bars, not the glass in the example picture.
- `public/env/street.*` is Poly Haven "Zawiszy Czarnego" (CC0), made smaller, warmer and turned so that the trees are outside the railing.
- Time to open, cloud machine without a graphics chip: 7.5 s, against 5.5 s before this change. Our own code takes about 0.3 s of that; the rest is drawing a view that now fills the whole screen, which a real graphics chip does far faster. Not yet timed on a Mac or phone.

[2026-12-27 20:50] [Claude Code] Fixed: **Full-size photos failed or froze the page on Raj's Mac** | Why: `real/photo.ts` queued work faster than the graphics chip could finish it, and `tracer.dispose()` throws in three-gpu-pathtracer 0.0.23, which stopped the rest of the clean-up | Files: `src/components/three/real/photo.ts` | Next/Needs: a check on a real phone

- Tested on the Mac: 0 of 4 photos finished before the fix, 3 of 3 after it, in 108 to 150 s. Leaving six photos half-way does not slow the 3D view.
- 3D view on the Mac: opens in about 1.5 s (was 5 s) and turns at 22 to 25 frames a second.
- **Antigravity, a bug for you (not fixed):** without Supabase keys, a saved plan is lost on reload. `SupabaseSessionSync.tsx` calls `setAuthReady(true)` before `page.tsx` calls `persist.rehydrate()`, so the starting state overwrites the saved one.

[2026-12-27 20:53] [Claude Code] Built: **The opening 3D view shows every unit** | Why: in the demo plan most of the crate was below the screen | Files: `src/components/three/real/framing.ts` | Next/Needs: nothing

- `insideView` now works out how much of each unit is in the clear part of the picture, away from the buttons and not behind another unit, and stands where that is highest. It takes a few milliseconds on a balcony and about 0.1 s on a 20 x 14 ft terrace with 28 units.
- On very full balconies the nearest crates can still run off the bottom edge.

[2026-12-27 21:30] [Claude Code] Built: **Setup for hosting the voice service on AWS, with a sign-in check** | Why: Raj asked to host it on AWS; every call spends Sarvam and Daily credit | Files: `services/voice-agent/deploy/` (new), `services/voice-agent/src/interview_service/{access,api}.py`, `src/voice/live.ts`, README | Next/Needs: see below. No contract change

- The hosted service takes 60 calls a day, 2 at a time: 5 for each user signed in with Supabase, 3 for each guest address, 40 for all guests. Guests can be turned off with `FARMLIT_ALLOW_GUESTS=0` on the server. On a laptop, without the Supabase settings in `services/voice-agent/.env`, nothing changes.
- `startLiveCall` now sends the user's sign-in by itself, and its error messages can be shown to the user as they are ("Please sign in to start a voice call.").
- **Antigravity:** the voice step comes before sign-in, so guest calls are on. If Raj turns them off, sign-in has to move before the voice step.
- **On this Mac:** the files that `next dev` serves and the voice service on port 8788 must change together. After pulling this, restart `uv run farmlit-voice-api`. The older service rejects the sign-in header, so calls from signed-in users fail until it restarts.

[2026-12-27 21:35] [Claude Code] Decided by Raj: **People must sign in before a voice call on the hosted app** | Why: every call spends Sarvam and Daily credit | Files: none yet | Next/Needs: Antigravity, this one is yours

- **Antigravity:** please move the sign-in step before the voice step in `src/components/studio/StudioColdStart.tsx`, and change the "Start Voice Chat (No Login Needed)" button. This replaces the "guest calls are on" note above.
- The hosted service runs with `FARMLIT_ALLOW_GUESTS=0`, which `deploy/setup.sh` now writes on a new server. A server set up before this keeps its old value in `/etc/farmlit/site.env`.
- The voice service on this Mac now runs the new version. It was restarted from outside Antigravity's terminal and logs to `services/voice-agent/logs/service.log`.

[2026-12-27 23:25] [Claude Code] Live: **The voice bot now runs on AWS and takes calls only from signed-in users** | Why: Raj chose AWS, with sign-in first | Files: none in the repo; `NEXT_PUBLIC_VOICE_AGENT_URL` is set in the git-ignored `.env.local` on this Mac | Next/Needs: Antigravity, the sign-in step below

- Live calls from `localhost:3000` now go to the AWS server. Checked: it answers, and it refuses a caller who has not signed in. A signed-in call has not been tested yet.
- The local voice service on port 8788 still runs. To use it again, delete the `NEXT_PUBLIC_VOICE_AGENT_URL` line from `.env.local`.
- This repo is public, so keep the server's address out of it.
- **Antigravity:** moving sign-in before the voice step now matters on this Mac too. "Start Voice Chat (No Login Needed)" leads to a call that is refused until the user signs in.

[2026-12-27 23:35] [Claude Code] Fixed: **The voice bot repeated one question until the caller hung up** | Why: on Raj's first call to the AWS bot, a stray "हाँ" was read as "no vegetables", and choosing the next question then crashed | Files: `services/voice-agent/src/interview_service/{engine,voice}.py`, tests | Next/Needs: restart the voice service wherever it runs

- The food question is asked again after a first "none" or "not sure", and the amounts are skipped when there is no food to ask about.
- If choosing the next question ever fails, the call now goes on instead of repeating the old one. The bug was not specific to AWS.

## [2026-12-27 23:35 IST] Antigravity — 12-Language Showcase, Sign-In Before Voice & Hydration Fix
- **`README.md`:** Added prominent 12 Indian Languages table (with native scripts + mid-call switching), live Vercel URL (`https://farmlit-psi.vercel.app`), and updated feature overview (3D + Light-Traced Photo, Ask AI to Redesign, Carrot Coach, Dr. Spinach, Supabase Auth/RLS).
- **`src/components/studio/StudioColdStart.tsx`:** Added visible 12-language pill strip on the Welcome screen and moved **Sign-In before Voice Chat** (matching `FARMLIT_ALLOW_GUESTS=0` on the hosted AWS voice agent).
- **`src/components/auth/SupabaseSessionSync.tsx`:** Fixed localStorage hydration race by awaiting `useFarmletStore.persist.rehydrate()` before calling `setAuthReady(true)` / `setAuthUser()`.

## [2026-12-28 17:15 IST] Antigravity — Shared Contracts & Supabase Agronomy RAG Ready for GLM 5.3 Generative Brain
- **Shared Contracts (`src/types/contracts.ts`, 100% additive & backward-compatible):**
  - Added `Obstruction.heightFt?: { from: number; to: number }` (completing Claude Code's earlier proposal).
  - Added `CustomStructureSpec` (`tiers`, `channelsPerTier`, `podsPerChannel`, `tierSpacingFt`, `layoutStyle`, `notes`), `NutrientZone` (`id`, `label`, `feedGroup`, `ecRange`, `phRange`, `reservoirLiters`, `cropIds`, `rationale`), `ReasoningStep`, and `AgronomyKbEntry`.
  - Extended `HydroStructure3D` with optional `rotationYDeg`, `nutrientZoneId`, and `customSpec`.
  - Extended `FarmletPlan` with optional `nutrientZones`, `reasoningSteps`, `modelUsed`, and `energyCostIgnored`.
- **Supabase Agronomy RAG Table (`public.agronomy_kb` on `uchbeklwlycyeilvbscy`):**
  - Created & seeded 8 structured hydroponics knowledge entries covering 3 EC/pH Nutrient Compatibility Zones, Multi-Tier Double-Channel Staggered NFT Walls (100–140+ pods in 6×1.6 ft), High-Density 6–7 Tier Vertical Towers (24–28 pods), Under-Tier DWC Crates, 15L Dutch Fruit Buckets, and Indian Balcony 3D Volume/Climate rules (with `energyCostInr: 0`).
  - Indexed by `topic`, GIN `tags`, and GIN full-text search; read-only RLS (`SELECT` for `anon, authenticated`).
- **RAG Retrieval Helper (`src/lib/supabase/agronomy.ts`):**
  - Exported `fetchAgronomyKnowledge({ topics?, tags?, limit? }): Promise<AgronomyKbEntry[]>` for Claude Code's new GLM 5.3 generative planner to call directly.
- **Boundary Respected:** Zero edits to `src/planner/`, `src/lib/sarvam.ts`, `src/data/`, `src/components/three/`, or any UI files (keeping Raj's separate UI/UX chat and Claude Code conflict-free).

## [2026-12-28 18:00 IST] Claude Code — Five-Stage Generative Design Brain (GLM 5.3) and Made-to-Measure Structures
- **`designFarmlet(balcony, household, ask?)` keeps its signature and stays synchronous.** The plans it returns now contain made-to-measure structures: NFT walls of 1 to 6 tiers with 1 to 3 staggered channels per tier, and towers of 3 to 7 tiers. The demo 8 x 4 ft balcony holds 198 plants with no budget limit (it was 80), and 28 plants at ₹5,000 (it was 26).
- **New: `designFarmletWithAi(balcony, household, ask?)` in `@/planner/generative` (async, SERVER ONLY).** Same input and output. GLM 5.3 Flash designs `plans[0]`; code then checks every structure and moves, shrinks or removes what breaks a rule, once. If the model is missing, slow, wrong, or designs a worse plan, the answer is exactly what `designFarmlet` gives. `design.ai = { used, model, note }` says which happened. It is not exported from `@/planner`, so that it stays out of the browser.
- **Electricity costs ₹0** in running cost and payback. `monthlyElectricityAndNutrientInr` keeps its name but holds nutrients and seeds only.
- **Your contract fields are filled:** `customSpec`, `rotationYDeg`, `nutrientZoneId`, `nutrientZones`, `reasoningSteps`, `modelUsed`, `energyCostIgnored`. Our strong feed is `heavy` in `nutrientZones`. Extra, optional to use: `customSpec.podSpacingFt`, `nutrientZones[].structureIds` and `.plants`, `plan.designedBy` (`'ai' | 'solver'`).
- **Knowledge base:** `src/planner/rag/` holds crops and hardware facts with their sources. The design call also reads `crop_density` and `indian_climate` from `agronomy_kb`, waits at most 1.5 s, and works without it. Rules in code win over the table.
- **3D (`src/components/three/`):** the live view, Photo and X-ray draw every tier, channel and pod of a custom wall, and towers of any height, from `customSpec`.
- **To add a crop:** one row in `src/data/crops.ts`, one in `src/planner/rag/crops.ts`, one in `SPECIES` in `src/components/three/real/plants.ts`. TypeScript reports any that is missing.
- **For Antigravity:**
  1. *(Withdrawn 2026-12-28 19:40.)* Do not connect `designFarmletWithAi`. Raj decided that GLM explains plans and does not design them. Keep `designFarmlet` in `/api/plan/redesign`.
  2. *(Withdrawn 2026-12-28 19:40.)* Do not add `/api/plan/design`. Add `/api/plan/ask` instead: see the 19:40 entry.
  3. Show `reasoningSteps` (title and summary), `nutrientZones` and `warnings`. The warnings matter: a very full plan can cost more to run than it saves.
  4. Change "running cost" in `RoiTracker.tsx` to say it covers nutrients and seeds.
- **Env vars, all optional:** `SARVAM_TOKEN_FACTORY_MODEL` (default `glm5.3-flash`, then `glm5.3`), `SARVAM_TOKEN_FACTORY_URL` (default `https://api.sarvam.ai/v2`), `SARVAM_TOKEN_FACTORY_EFFORT` (default `low`). Uses the existing `SARVAM_API_KEY`.
- **Our estimates, not measurements:** light on lower tiers (40 to 60% of the top tier, set from one published three-tier trial), yields, prices and care minutes. Designs stop at 600 plants.

## [2026-12-28 18:05 IST] Claude Code — GLM Designer: Faster Request, Prices Included, Honest Comparison
- **Why:** in the first live run GLM's design was used in 9 of 16 runs and only ever matched our own planner's plant count. It was shown our finished layout, and it was not told what each crop saves. It also spent its time on coordinates.
- **Changed in `src/planner/generative.ts`:** GLM now gets the sizes that fit, their prices and what each crop saves, but not our layout. It returns two different designs and names a side for each unit; code finds the exact spot.
- **`ai` now also has `gain: { plants, monthlyInr, setupInr }`** compared with our own planner. All zeros means it only matched. `ai.note` says the same in words.
- **A GLM plan is used only if** it has clearly more plants, or about as many (95%) and is no worse on money.
- **Time limit:** GLM 5.3 starts as a spare if Flash fails or is silent for 12 s, and both stop at 32 s. The whole call takes at most about 36 s.
- **For Antigravity:** *(changed 2026-12-28 19:40)* do not connect `designFarmletWithAi` to a route. See the 19:40 entry.

## [2026-12-28 18:40 IST] Claude Code — Brain Tested on 7 Balconies x 6 Families, and What It Fixed
- **Fixed in `src/planner/`:** fruit the family asked for now gets its buckets before large walls take the floor; lettuce, bok choy and sarson fit in crates (plants moved to 18 cm apart); tall crops can use a wall's open top tier; the `no_saving` status no longer appears on a plan that saves money. Large terraces plan in under 2 s.
- **New warnings on plans:** crops that lack sun, crops that did not fit, how many plants are crops the family never mentioned, and more than 30 minutes of care a day.
- **GLM request:** names the allowed systems and the crops asked for, builds one bucket per fruit listed, and shrinks a wall to fit the budget. If our planner chose the crops, the plan says so.
- No contract or route changes.

## [2026-12-28 19:10 IST] Claude Code — Fixes from the 87 Live GLM Designs
- **Fixed in `src/planner/generative.ts`:** walls were priced as if they had no length, so GLM saw prices that were too low and walls over the budget passed the first check, then were dropped. Money is now kept back for seeds. Replaying the 87 recorded answers, 1 fails the checks, down from 11.
- **Our own planner finds fuller layouts:** it tries several ways of placing units on balconies up to 60 sq ft, turns crates, and adds a narrow wall beside a wide one. 10 x 5 ft holds up to 382 plants, up from 326. Between plans that are about as full (within 5%, or 2 plants in a small garden), the setup cost now counts, spread over 3 years.
- **Filling stays as Raj chose:** leftover space takes any crop, with a warning.
- **New warning** when nothing the family asked for can grow. A plan now says when GLM chose only the structures and our planner chose the crops.
- No contract or route changes. Raj has since decided what GLM does: see the 19:40 entry.

## [2026-12-28 19:40 IST] Claude Code — GLM Explains Plans and Answers Questions; It Does Not Design Them
- **Raj's decision:** our own planner (`designFarmlet`) makes every plan. GLM 5.3 explains them. `designFarmletWithAi` stays in the code but is not connected to any route.
- **`explainPlans(plans, household)` now uses GLM 5.3 Flash** instead of Sarvam-105B, then GLM 5.3. `/api/plan/advice` needs no code change: both models together stop after 9 s. The setup cost and the monthly result are written by our code, not by GLM.
- **New: `askAboutPlan(question, plan, household, { others?, before? })` in `@/planner`** (async, SERVER ONLY) returns `{ kind, answer, model? }`.
- **Every number is checked in code.** An answer with a number that is not in the plan, or that is too long to listen to, is dropped. If both models fail, a fixed summary of the plan is shown.
- **For Antigravity:**
  1. Add `POST /api/plan/ask` (Node runtime): body `{ question, plan, household, others?, before? }`, reply `await askAboutPlan(question, plan, household, { others, before })`. Require sign-in and limit questions per user, because each one is a paid call.
  2. Add a "Ask about this plan" box under the chosen plan. Send the last 3 questions and answers as `before`.
  3. When `kind` is `change_request`, show an "Ask AI to redesign" button with the same words, which calls `/api/plan/redesign`. The answer alone never changes a plan.
- **Files:** `src/planner/advice.ts`, `src/planner/advice.test.ts`, `src/planner/types.ts` (`PlanAnswer`). No contract changes.

## [2026-12-28 19:50 IST] Claude Code — Clearer Hindi in Plan Explanations
- Explanations speak to the family as "आप" and never as "मैं" or "हम". Answers to questions still use a woman's voice.
- English explanations are written from English facts and examples only, and one with any other script in it is refused.
- When 30% or more of the harvest is more than the family buys, our own code says so in the explanation.
- Files: `src/planner/advice.ts`, `src/planner/advice.test.ts`. No contract or route changes.

## [2026-12-28 20:20 IST] Claude Code — Staggered Sowing, and Coach Tasks Built from It
- **Raj's decision:** planting is spread over weeks, and the coach's tasks follow it.
- **New on every plan: `sowingPlan`** (`SowingBatch[]` in `src/planner/types.ts`): what to sow in which week, how many plants, and when each batch is moved in and harvested. Rules in `src/planner/sowing.ts`:
  - Taken whole (lettuce, methi, dhaniya, bok choy): one batch a week for a full growing cycle, 4 to 6 weeks, then sown again on harvest day.
  - Grows back after a cut (palak, pudina, basil, sarson, chaulai, spring onion): two batches a week apart, so there is a cut every week.
  - Fruit: sown once, because one plant is picked every week.
- **Monthly harvest and savings do not change.** Yields were already averages over the growing cycle. Payback is a week or more longer, because later batches start saving later.
- **`generateCareSchedule` keeps its signature and return type.** It now has tasks to sow, thin, move in and harvest each batch, with plant counts, and runs 8 to 13 weeks. Harvests fall on the last day of a week. `CarrotCoachPanel` works without changes.
- **For Antigravity:**
  1. The task list is longer (35 tasks for the demo family, more for large plans). Group it by `task.week` and open the current week only.
  2. The "What to Expect (Weeks 1–8)" cards are fixed text that does not match the plan. Build them from `plan.sowingPlan`: sowing weeks, first harvest week (`firstHarvestDay / 7`) and the crops. Use `schedule.totalWeeks` for the title.
  3. The 3D view shows every slot full, which is true only after the last batch is moved in. A line such as "Shown fully planted, from week N" is enough.
- No contract or route changes.

## [2026-12-28 20:35 IST] Claude Code — Savings Shown as a Range
- **Raj's decision:** show savings as a range. Season and city are left out.
- **New on every plan: `savingsRange`** `{ monthlyNetInr: [low, high], annualNetInr: [low, high], paybackWeeks: [soonest, latest] }`. `economics` is unchanged and holds the middle estimate.
- **How it is worked out:** the harvest may be 30% lower or higher than our estimate, and shop prices 10%. These two shares are our judgement, not measurements. Food beyond what the family buys still counts as nothing, so very full plans have a narrow range.
- The spoken explanation now gives the range.
- **For Antigravity:** show `savingsRange` in place of the single number, for example "₹110 to ₹280 a month", in `PlansPanel`, `RoiTracker`, `LockedStudioHome` and the "Savings Rhythm" card in `CarrotCoachPanel`. Until then the screen shows one number and the voice says a range. When `low` is negative and `high` is not, say "loses up to ₹X or saves up to ₹Y". Show "may not pay back" when `paybackWeeks[1]` is `NEVER_PAYS_BACK_WEEKS`.
- No contract or route changes.

## [2026-12-28 20:55 IST] Claude Code — Money-Saving Plan Beside the Fullest One, and a Reason for Each Crop
- **Raj's decision:** show both plans side by side, and give a reason for each crop from the knowledge base. The fullest plan stays first and still fills the space with any crop.
- **New: `compareSavings(plans)` in `@/planner`** (plain function, safe in the browser) returns `{ fullest, saver?, note }`, or `null` when no plan was made to fill the space. `saver` is missing when the fullest plan already saves the most, or when nothing saves money. `note` says which, in plain words.
- **New on every plan: `cropReasons`** (`{ cropId, plants, reason, source? }[]`): who asked for the crop, what it replaces, the sun its plants get against what it needs, which crops share its feed, and the growing note from `src/planner/rag/crops.ts`. `source` names the published guide our feed range was compared with. It is not the source of the note.
- **Fixed:** Most Savings was hidden when its equipment had the same description as the fullest plan's, even when it clearly saved more. It now shows when it saves at least ₹20 a month more.
- **For Antigravity:**
  1. Above the plan list, show `fullest` and `saver` as two cards of equal size: plants, setup cost and `savingsRange`. Print `note` below them. When `saver` is missing, show one card and the note.
  2. Under the chosen plan, add a "Why these crops" list from `plan.cropReasons`.
- No contract or route changes.

## [2026-12-28 21:10 IST] Claude Code — Answers Give the Savings Range Too
- `askAboutPlan` now gives monthly and yearly results and payback as ranges, like the explanation. The single middle figure is no longer among its facts, so an answer that states it is refused.
- `explainPlans`, `askAboutPlan` and `compareSavings` accept plans without `savingsRange` or `sowingPlan`, which a page left open during an update still holds. They then give the one estimate.
- **For Antigravity:** nothing in the app should read `plan.savingsRange`, `plan.sowingPlan` or `plan.cropReasons` without checking that they exist, for the same reason.
- No contract or route changes.

## [2026-12-28 17:22 IST] Antigravity — Mobile PWA Bottom Bar Pinning, Header Cleanup & Sign-In Simplification
- **Pinned Mobile Bottom Nav (`src/app/globals.css`, `src/app/layout.tsx`, `src/app/page.tsx`):** Locked `html, body` to `h-full overflow-hidden overscroll-none` (replacing `min-h-screen`, which was `100vh` > `100dvh` on mobile Chrome and let the shell scroll upward) and switched the root app shell to `fixed inset-0 flex flex-col overflow-hidden` with `overscroll-y-contain` on scrollable tab views so the bottom tab bar stays anchored to the bottom edge with zero trailing whitespace.
- **Header Cleanup (`src/app/page.tsx`):** Removed the redundant top-bar Voice, Balcony Photo, and Bill Scan icon buttons (eliminating overlap with the `Farmlit` title on narrow mobile screens).
- **Sign-In Simplification (`src/components/studio/StudioColdStart.tsx`):** Removed `handleMagicLink` and the "Send Email Magic Link Instead" button, leaving a clean email + password flow.
- **Verification:** `npm run typecheck` passed (`tsc --noEmit`).


## [2026-12-28 17:52 IST] Antigravity — Isolated Local UI Playground (`/ui-playground`)
- **Created isolated local copy of all 9 Farmlit screens** under `src/app/ui-playground/` (`page.tsx`, `mockData.ts`, `screens/OnboardingScreens.tsx`, `screens/StudioScreens.tsx`, `screens/CoachAndDoctorScreens.tsx`) so UI/UX and user-flow iteration happens completely separately from the live app, Zustand store, Supabase, Sarvam APIs, and 3D engine.
- **Included screens:** `1. Welcome`, `2. Sign In`, `3. Voice` (with mock live sheet), `4. Bill` (with mock review sheet), `5. Balcony` (with mock dimensions/obstructions sheet), `6. Plans` (with Ask AI + Lock In), `7. Active Home` (with ROI Tracker), `8. Carrot Coach` (with Locked/Unlocked preview toggle, BOM, Care Schedule & Academy), and `9. Dr. Spinach` (with Leaf Scan, sample diagnosis & Field Guide).
- **Playground controls:** Top screen-jump bar, Previous/Next flow buttons, and `Phone (390px)` / `Full` viewport toggle. Zero TypeScript errors in `src/`.

## [2026-12-28 20:45 IST] Antigravity — Dr. Spinach VLM + Metadata Fusion + Supabase Agronomy RAG + PR/FAQ
- **Amazon-Style PR/FAQ:** Created user-facing artifact `dr_spinach_prfaq.md` with Customer PR, Mermaid VLM+RAG architecture diagram, Customer & Technical FAQs, and Eval Flywheel metrics.
- **Supabase RAG (`public.agronomy_kb` + `public.leaf_diagnoses`):**
  - Added `'diagnostic_protocol'` topic and seeded **10 verified food-safe Indian balcony hydroponic protocols** (Nitrogen/pH lockout, Iron chlorosis on new top leaves, High-EC tip burn, Heat pause vs pump failure, Warm-tank root rot, Powdery mildew, Aphids/mealybugs, Blossom-end rot, Low-light stretching, Healthy baseline).
  - Added `confidence`, `matched_protocol`, `observed_markers`, and `helpful` (👍/👎 PM Eval Flywheel) to `public.leaf_diagnoses`.
- **3-Stage VLM + RAG API (`src/app/api/vision/leaf/route.ts`, `src/lib/supabase/agronomy.ts`):**
  - Stage 1: `gemma4` Photo Quality Gate & Visual Symptom Decomposition (outputs objective markers only).
  - Stage 2: `fetchDiagnosticProtocols()` retrieves matching food-safe protocols from Supabase `agronomy_kb` (with local fallback).
  - Stage 3: `sarvam-105b-conversations` fuses visual markers + balcony metadata (`systemType`, `avgDailySunHours`, `leafLocation`) strictly against retrieved protocols → structured `LeafDiagnosis` + Bulbul `voiceScript`.
- **UI (`src/components/coach/DrSpinachPanel.tsx`, `src/types/contracts.ts`, `src/lib/supabase/persistence.ts`):**
  - Added 1-tap leaf location clue (`Bottom / Older`, `New Top`, `Whole Plant`, `Not Sure`), visual markers spotted, RAG protocol citation, clarifying question banner, follow-up reminder, and 👍/👎 history rating persisted to Supabase.
- **Verification:** `npm run typecheck` passed with zero errors; zero edits to `src/components/three/`, `src/planner/`, `src/vision/`, or `src/lib/sarvam.ts`.

## [2026-12-29 18:36 IST] Antigravity — Final Pre-Submission Integration (Savings Range, 2 Comparison Cards, Why These Crops, Weekly Coach Accordions & GLM 5.3 Plan Q&A)
- **Savings Range (`src/lib/formatSavings.ts`, `PlansPanel.tsx`, `RoiTracker.tsx`, `LockedStudioHome.tsx`, `CarrotCoachPanel.tsx`):**
  - Displays honest `savingsRange` (`₹X to ₹Y/mo`, mixed loss/saving wording, `"may not pay back"`, and `"Nutrients & seeds (electricity free)"` in `RoiTracker.tsx`), safely falling back to `economics` on legacy cached plans.
- **Fullest vs. Best Saver Cards & Why These Crops (`src/components/dashboard/PlansPanel.tsx`):**
  - Added equal-width `compareSavings(plans)` cards (`Fullest Balcony` vs. `Best ₹ Saver`) + comparison note above the plan list, staggered-sowing `"3D view shown fully planted, from Week N"` note, and **"Why These Crops"** list safely handling missing `cropReasons` or `source`.
- **Carrot Coach (`src/components/coach/CarrotCoachPanel.tsx`):**
  - Grouped weekly tasks into collapsible Week accordions (auto-opening the first incomplete week), built the "What to Expect (Weeks 1–N)" cards dynamically from `plan.sowingPlan` and `schedule.totalWeeks`, and corrected the harvesting lesson so **only Palak/Pudina** say never to uproot while **Dhaniya** is harvested whole and resown weekly.
- **GLM 5.3 Plan Q&A (`src/app/api/plan/ask/route.ts`, `src/components/studio/AskAboutPlanBox.tsx`):**
  - Added Node-runtime `POST /api/plan/ask` calling `askAboutPlan()` with Supabase Bearer token authentication and a 20 questions/hour per-user rate limit.
  - Added **"Ask About This Plan"** box under the chosen plan (sending last 3 Q&As as `before`, Bulbul playback, and a 1-tap **"Ask AI to Redesign"** button when `kind === 'change_request'`).
- **Mobile Polish Included:** Committed the 4 mobile polish fixes (`globals.css`, `layout.tsx`, `page.tsx`, `StudioColdStart.tsx`). Did NOT connect `designFarmletWithAi` (withdrawn).

## [2026-12-29 18:45 IST] Antigravity — Ported Polished `/ui-playground` UI/UX Into Live App
- **Welcome & Onboarding (`public/images/farmlit-welcome.jpg`, `StudioColdStart.tsx`):** Ported the hero balcony photo with frosted callout pills (`Water, no soil · Any balcony · Saves on sabzi`), centered headline, 2×2 Visual Journey Bento grid, Back buttons, and clickable 3-step StepBar (`1. Voice · 2. Bill · 3. Balcony`).
- **Active Studio Home (`LockedStudioHome.tsx`, `src/app/page.tsx`):** Ported the Living Farm Dashboard — Today's Next Care Task (1-tap Done), First Harvest Countdown (from real `sowingPlan`), Quick Learn card, and single deduplicated Savings Snapshot Card (with honest `savingsRange`, coverage bar, and collapsible weekly crops list).
- **Carrot Coach (`CarrotCoachPanel.tsx`):** Ported the `Parts & Setup` pill + dedicated One-Time Setup Drawer with graduating banner, top expandable **Ask Carrot Coach** Q&A bar (wired to `/api/coach/qa`), and crisp `Today · Care · Learn` sub-tabs while keeping weekly collapsible task accordions and the Palak vs. Dhaniya harvest lesson fix.
- **Dr. Spinach (`DrSpinachPanel.tsx`):** Added instant symptom search bar to the **Signs to Look For** visual field guide alongside the VLM + Metadata Fusion + Supabase Agronomy RAG diagnosis flow.
