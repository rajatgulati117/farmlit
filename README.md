# Farmlit — Balcony Micro-Farmlet AI

**Sarvam AI Year-End Hackathon (*Save More Money* Track)**

Turn any Indian apartment balcony into a hyper-local hydroponic micro-farmlet with **live vernacular voice onboarding**, **balcony & grocery bill scanning**, **interactive 3D planning with Plumbing X-Ray**, **transparent ₹ ROI tracking**, and **weekly Hinglish care coaching**.

---

## Key Features (All Powered by Sarvam AI)

1. **Kitchen-Table Live Voice Interview (`Saaras v4` + `sarvam-105b` + `Bulbul v4-flash`)**
   - Natural spoken conversation in **English, Hindi, or Hinglish** (via Daily WebRTC + Pipecat in `services/voice-agent/`, with a clip/text fallback in Next.js).
   - Streams household size, produce preferences, budget, and care time live after every answer — updating the 3D balcony and ₹ plans in real time.

2. **Scan Sabzi / Grocery Bill (`Sarvam Vision — sarvam-vision-v1` + `Bulbul`)**
   - Upload 1–3 Blinkit, Zepto, Instamart, BigBasket screenshots or paper sabzi receipts.
   - Extracts fresh produce, filters out packaged goods, delivery fees, taxes, and PII, normalizes Indian units (*gaddi/bunch*, *250g*, *kg*), and shows an editable **"Aha!" Savings Review** with spoken Bulbul summary.
   - Pre-seeds the Voice Interview so the bot never asks twice about items already on your receipt.

3. **Balcony Spatial & Sunlight Analyzer (`gemma4` on Sarvam + Open-Meteo Solar API)**
   - Upload 1–3 balcony photos + facing direction to estimate dimensions, shade/sunlight zones, obstructions (AC units, door swings, grills), and mounting spots.

4. **Interactive 3D Balcony Studio (`React Three Fiber` + `Three.js`)**
   - Live 3D model of your balcony with **Sun Heatmap**, **Time-of-Day Sun Slider (7 AM – 6 PM)**, and **Plumbing X-Ray Mode** revealing water reservoirs, pumps, and supply/return/air tubing.
   - Realistic plants, equipment and daylight, on a balcony built from the family's own scan.
   - **Photo**: a light-traced picture of the plan, made on the family's own device (`src/components/three/real/`).

5. **3-Plan Optimizer, BOM Checklist & ₹ ROI Tracker (`src/planner/` + `src/data/crops.ts`)**
   - Compares **Budget DIY Crate (DWC)**, **Vertical Balcony Tower**, and **Automated NFT Rack** against a 16-crop Indian hydroponic database with honest setup costs, monthly net savings, payback weeks, and warnings.

6. **Care Coach & Leaf Doctor (`gemma4` + `sarvam-105b` + `Bulbul`)**
   - Week-by-week setup & harvest timeline with Hinglish audio guides.
   - Upload a leaf photo for instant deficiency/light/pest diagnosis and spoken remediation.

---

## Tech Stack
- **Frontend & PWA:** Next.js 15 (App Router, TypeScript), Tailwind CSS, Zustand (`localStorage` persistence)
- **3D Engine:** Three.js, `@react-three/fiber`, `@react-three/drei`
- **Live Voice Service:** Python, Pipecat, Daily WebRTC (`@daily-co/daily-js`)
- **AI Stack (single `SARVAM_API_KEY`):** `saaras:v4`, `bulbul:v4-flash`, `sarvam-105b-conversations`, `sarvam-105b`, `sarvam-vision-v1`, `gemma4` + Open-Meteo

---

## Running Locally

### 1. Web App (Next.js)
```bash
npm install
# Create .env.local with SARVAM_API_KEY=your_key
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
