# Farmlit — Balcony Micro-Farmlet AI

**Sarvam AI Year-End Hackathon (*Save More Money* Track)**
**Live App:** https://farmlit-psi.vercel.app

Turn any Indian apartment balcony into a hyper-local hydroponic micro-farmlet with **12-language live voice onboarding**, **grocery bill & balcony photo scanning**, **real-time 3D CAD + on-device light-traced Photo mode**, **Ask AI to Redesign**, **transparent ₹ ROI tracking**, **Carrot Coach**, and **Dr. Spinach**.

---

## 12 Indian Languages Supported (Live Voice + Mid-Call Switching)

Farmlit's kitchen-table voice interview (`services/voice-agent/` powered by **Sarvam `saaras:v4` + `sarvam-105b-conversations` + `bulbul:v4-flash`** over Daily WebRTC) speaks **12 Indian languages** out of the box — and callers can even switch languages mid-call just by asking (*"Can we speak in Marathi?"*):

| # | Language | Native Script | Code |
| :-: | :--- | :--- | :--- |
| 1 | **Hinglish** | Hinglish | `hinglish` |
| 2 | **Hindi** | हिन्दी | `hi` |
| 3 | **English** | English | `en` |
| 4 | **Marathi** | मराठी | `mr` |
| 5 | **Bengali** | বাংলা | `bn` |
| 6 | **Tamil** | தமிழ் | `ta` |
| 7 | **Telugu** | తెలుగు | `te` |
| 8 | **Gujarati** | ગુજરાતી | `gu` |
| 9 | **Kannada** | ಕನ್ನಡ | `kn` |
| 10 | **Malayalam** | മലയാളം | `ml` |
| 11 | **Punjabi** | ਪੰਜਾਬੀ | `pa` |
| 12 | **Odia** | ଓଡ଼ିଆ | `or` |

---

## Key Features (Powered by Sarvam AI)

1. **12-Language Kitchen-Table Live Voice Interview (`Saaras v4` + `sarvam-105b-conversations` + `Bulbul v4-flash`)**
   - Real-time, interruptible phone-call interview in 12 Indian languages (with a clip/text fallback in Next.js).
   - Captures household size, produce preferences, weekly spend, care time, and budget live after every answer.

2. **Scan Sabzi / Grocery Bill (`Sarvam Vision — sarvam-vision-v1` + `Bulbul v4-flash`)**
   - Upload 1–3 Blinkit, Zepto, Instamart, BigBasket screenshots or paper sabzi receipts.
   - Extracts fresh produce, filters out packaged items/taxes/PII, normalizes Indian units (*gaddi*, *250g*, *kg*), and shows an editable **"Aha!" Savings Review** with spoken Bulbul summary.

3. **Balcony Spatial & Sunlight Analyzer (`gemma4` on Sarvam + Open-Meteo Solar API)**
   - Upload 1–3 balcony photos + facing direction to map usable floor space, ledges, beams (`heightFt`), AC units, door swings, and sunlight hours.

4. **Interactive 3D Studio, Light-Traced Photo & Ask AI to Redesign (`sarvam-105b`)**
   - **Design Brain (`src/planner/`):** Searches combinations of DWC crates, vertical towers, NFT rails, and 15 L fruiting buckets against a 16-crop Indian hydroponic database with honest setup costs, monthly net savings, payback weeks, and warnings.
   - **Ask AI to Redesign (`POST /api/plan/redesign`):** Speak or type tweaks in any Indian language (*"Keep under ₹3,500"*, *"Leave the right side free for drying clothes"*, *"Add more pudina"*) — Sarvam 105B translates requests into `DesignConstraints` with 1-click **Undo**.
   - **3D + On-Device Light-Traced Photo (`src/components/three/real/`):** Photorealistic eye-level balcony view + Plumbing X-Ray + on-device path-traced Photo mode.

5. **Carrot Coach & Dr. Spinach (`sarvam-105b` + `gemma4` + `Bulbul v4-flash`)**
   - **Carrot Coach:** Unlocks once a plan is locked — includes a Weeks 1–8 Journey Overview, Hardware BOM & Setup Checklist, and Farming Academy lessons with multi-language reading, Bulbul audio guides, and live Sarvam 105B Q&A.
   - **Dr. Spinach:** Snap a close-up leaf photo for instant deficiency/pH/heat diagnosis + spoken Hinglish remedy, plus an interactive **Signs to Look For** visual field guide.

6. **Supabase Auth & Cloud Session Persistence**
   - User accounts, onboarding progress, locked plans, BOM checklists, lesson progress, and Dr. Spinach checkup history persist across phone and desktop via Supabase Auth + Postgres with strict Row-Level Security.

---

## Tech Stack
- **Frontend & PWA:** Next.js 15 (App Router, TypeScript), Tailwind CSS, Zustand
- **Backend & Auth:** Supabase Auth + Postgres (RLS), Next.js Route Handlers
- **3D & Photo Engine:** Three.js, `@react-three/fiber`, `@react-three/drei`, `three-gpu-pathtracer`
- **Live Voice Service:** Python, Pipecat, Daily WebRTC (`@daily-co/daily-js`)
- **AI Stack (single `SARVAM_API_KEY`):** `saaras:v4`, `bulbul:v4-flash`, `sarvam-105b-conversations`, `sarvam-105b`, `sarvam-vision-v1`, `gemma4` + Open-Meteo

---

## Running Locally

### 1. Web App (Next.js)
```bash
npm install
# Create .env.local with SARVAM_API_KEY, NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
npm run dev
```
Open `http://localhost:3000`.

### 2. Live Voice Agent (Optional — clip/text fallback works automatically if not running)
```bash
cd services/voice-agent
uv run farmlit-voice-api
```
Runs on `http://127.0.0.1:8788`.

### 3. Tests & Typecheck
```bash
npm run typecheck
npx tsx --test src/planner/planner.test.ts src/voice/voice.test.ts src/vision/vision.test.ts
```
