# Farmlit voice agent

The live voice interview: a Daily audio call with a bot that asks Farmlit's eight-step agenda (seven questions and a read-back) in 12 languages: English, Hindi, Hinglish, Bengali, Tamil, Telugu, Marathi, Gujarati, Kannada, Malayalam, Punjabi and Odia. A caller can change language by asking. The voice layer comes from Alfred; the brain runs on Sarvam only.

Browser → Daily → Saaras v4 (speech to text) → `sarvam-105b-conversations` (understanding) → Bulbul v4 Flash (speech) → Daily → browser

## Set up

Needs [uv](https://docs.astral.sh/uv/). Put `SARVAM_API_KEY` and `DAILY_API_KEY` in `services/voice-agent/.env`, which is git-ignored.

```bash
cd services/voice-agent && uv sync --extra dev
```

## Run

For the app (listens on `http://localhost:8788`):

```bash
cd services/voice-agent && uv run farmlit-voice-api
```

To talk to it without the app (prints a link to open; keeps a log and recording in `logs/`):

```bash
cd services/voice-agent && uv run farmlit-voice --transport daily --language hinglish
```

Tests: `uv run pytest -q`. After changing `src/data/crops.ts` or `src/voice/lexicon.ts`, run `npx tsx services/voice-agent/scripts/export-produce.ts` from the repo root.

## Where things are

- `agenda.py`: the questions, word for word. `phrases.py`: every other fixed line.
- `engine.py`: what to ask next, and the prompt. `profile.py`: what is believed, and only with a quote.
- `voice.py`: turn-taking, interruptions, echo. `api.py`: starts calls.
- `src/voice/live.ts` (in the app): the browser side.

The API has no login, so keep it on localhost. Before hosting it publicly, add some form of access control: every call spends Sarvam and Daily credit.
