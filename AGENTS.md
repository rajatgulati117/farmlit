# Farmlit — Tandem Agent Operating Rules (Antigravity + Claude Code)

**Project:** Farmlit (Balcony Micro-Farmlet AI) — Sarvam AI Year-End Hackathon (*Save More Money* Track)
**Deadline:** Dec 30, 2026, 12:00 AM IST (midnight at the end of Dec 29)
**Workspace:** `/Users/rajatgulati/Downloads/Farmlit`

## 1. Sync Rules
1. **Single Source of Truth:** `src/types/contracts.ts` defines all shared data schemas (`BalconyProfile`, `HouseholdConsumeProfile`, `FarmletPlan`, `CropSpec`, `CareSchedule`, `LeafDiagnosis`).
2. **Never break a shared contract silently:** If you need to add or change a field in `src/types/contracts.ts`, document it in `SYNC_LOG.md` immediately.
3. **Log every completed slice:** Append a 1-entry block to `SYNC_LOG.md` after every feature/module you finish.
4. **Respect folder boundaries:** Do not edit files owned by the other agent without coordinating via the user or `SYNC_LOG.md`.

## 2. Folder Ownership

### Claude Code Owns:
- `src/voice/` — Kitchen-table voice interview pipeline (`Saaras` + `Indus` + `Bulbul`)
- `src/vision/` — Balcony spatial/sunlight analyzer, sabzi/grocery bill scanner, and leaf doctor (`Sarvam Vision`)
- `src/data/crops.ts` — 16-crop hydroponic & Indian market database
- `src/planner/` — 3-Plan Optimizer (Budget DIY Crate, Vertical Tower, Automated NFT), BOM/ROI calculator, and CareSchedule generator
- `src/lib/sarvam.ts` — Shared Sarvam API client & helpers
- `services/voice-agent/` — Live voice interview (Python, Daily + Sarvam); see its `README.md`

### Antigravity Owns:
- `src/types/contracts.ts` — Shared TypeScript contracts & mock fixtures
- `src/app/` & `src/store/` — Next.js App Router, API routes, and live-reactive Zustand/React state
- `src/components/three/` — React Three Fiber 3D Balcony, Plants, Plumbing/Motor X-Ray, and Sunlight Heatmap
- `src/components/dashboard/` & `src/components/coach/` — Plan comparison cards, ₹ ROI tracker, BOM checklist, Task timeline, Leaf Doctor UI
- End-to-end browser verification & demo polish

## 3. Tech Stack
- **Framework:** Next.js (App Router, TypeScript)
- **3D:** Three.js + `@react-three/fiber` + `@react-three/drei`
- **Styling:** Tailwind CSS
- **AI Stack (all on one Sarvam key, model IDs in `src/lib/sarvam.ts`):** Saaras `saaras:v4` (speech to text), Bulbul `bulbul:v4-flash` (text to speech), `sarvam-105b-conversations` and `sarvam-105b` (interview and advice; "Indus" is Sarvam's app, not an API model), Sarvam Vision `sarvam-vision-v1` (grocery bills only), `gemma4` (balcony and leaf photos) + Open-Meteo

## 4. Current Status (as of 2026-12-25 21:59 IST; `SYNC_LOG.md` has the detail)
- **Built by Claude Code:** `src/lib/sarvam.ts`, `src/data/crops.ts`, `src/planner/`, `src/voice/`, `src/vision/`, and the live voice agent in `services/voice-agent/`. Full spoken calls have passed in English, Hindi and Hinglish using synthesized voices, not yet a real person. Vision has not been tested against live Sarvam.
- **Built by Antigravity:** app shell, 3D scene, dashboard and coach UI, store, API routes, clip-based voice interview, contract additions.
- **Next, Antigravity:** add the live call to the voice screen (`SYNC_LOG.md`, `[2026-12-25 21:59]` entry); keep the clip interview as the fallback.
- **Waiting on Raj:** a real conversation with the live bot, the savings headline, and the public GitHub repo.
