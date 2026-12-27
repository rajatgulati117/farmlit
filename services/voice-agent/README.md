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

## Hosting

`deploy/setup.sh` sets up an Ubuntu 24.04 server on EC2: the service under systemd (restarts by itself), and Caddy for HTTPS on `<ip-with-dashes>.sslip.io`. The server needs ports 80 and 443 open. Then, on the server:

- `sudo farmlit-keys` asks for `SARVAM_API_KEY`, `DAILY_API_KEY`, `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and starts the service.
- `sudo farmlit-update` installs the newest version from GitHub. It ends calls in progress.
- `/etc/farmlit/site.env` lists the sites that may start calls, and whether guests may. After a change: `sudo systemctl restart farmlit-voice`.
- `sudo journalctl -u farmlit-voice -f` shows the log.

In the app, set `NEXT_PUBLIC_VOICE_AGENT_URL` to the server's HTTPS address.

The hosted service takes at most 60 calls a day: 5 for each signed-in user (`access.py`). Guests are off; `FARMLIT_ALLOW_GUESTS=1` gives them 3 for each address and 40 in all. It runs 2 at a time (`api.py`). Run without the Supabase settings, as on a laptop, it has no login, so keep it on localhost.
