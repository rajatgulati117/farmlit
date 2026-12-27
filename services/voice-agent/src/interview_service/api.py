"""Starts Farmlit voice calls for the web app.

`POST /interviews/start` creates a private Daily room, sends the bot into it,
and returns what the browser needs to join. Every call spends Sarvam and Daily
credit, so the service accepts only the app's own origins and caps how many
calls can run. With the Supabase settings present it also checks who is calling
and caps each caller's calls, see `access.py`. Without them it is open, for local use only.
"""

from __future__ import annotations

import asyncio
import logging
import os
from contextlib import asynccontextmanager
from typing import Any, Awaitable, Callable, Literal, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from .access import CallLimits, Verifier, signed_in_user, supabase_verifier
from .agenda import Language
from .daily_room import DailyDevelopmentRoom
from .voice import run_daily_interview

logger = logging.getLogger(__name__)

CALL_MINUTES = 10
MAX_CALLS = 2


class CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class SeedItem(CamelModel):
    """A household item already known from a scanned bill."""

    crop_name: str = Field(min_length=1, max_length=80)
    crop_id: Optional[str] = None
    frequency: Optional[Literal["daily", "few_times_week", "weekly", "occasional"]] = None
    weekly_grams: Optional[float] = Field(default=None, gt=0, le=100_000)
    weekly_spend_inr: Optional[float] = Field(default=None, ge=0, le=100_000)
    source: Literal["bill", "manual", "voice"] = "bill"


class StartRequest(CamelModel):
    language: Language = "hinglish"
    seed_items: list[SeedItem] = Field(default_factory=list, max_length=25)


class StartResponse(CamelModel):
    room_url: str
    token: str
    expires_at: int


def allowed_origins() -> list[str]:
    raw = os.getenv("FARMLIT_WEB_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


def _new_room() -> DailyDevelopmentRoom:
    return DailyDevelopmentRoom(
        api_key=os.environ["DAILY_API_KEY"], ttl_minutes=CALL_MINUTES, privacy="private"
    )


def create_app(
    room_factory: Callable[[], Any] = _new_room,
    bot: Callable[..., Awaitable[None]] = run_daily_interview,
    verify: Optional[Verifier] = None,
    allow_guests: bool = False,
) -> FastAPI:
    limits = CallLimits()
    calls: set[asyncio.Task] = set()
    starting = 0

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        yield
        for task in tuple(calls):
            task.cancel()
        await asyncio.gather(*calls, return_exceptions=True)

    app = FastAPI(title="Farmlit voice agent", lifespan=lifespan)
    origins = allowed_origins()
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_methods=["POST"],
        allow_headers=["content-type", "authorization"],
    )

    async def run_call(room: Any, credentials: Any, request: StartRequest) -> None:
        try:
            await asyncio.wait_for(
                bot(
                    room_url=credentials.room_url,
                    bot_token=credentials.bot_token,
                    language=request.language,
                    seed_items=[item.model_dump(by_alias=True) for item in request.seed_items],
                ),
                timeout=CALL_MINUTES * 60,
            )
        except TimeoutError:
            logger.warning("a call reached its %d minute limit", CALL_MINUTES)
        except Exception:
            logger.exception("a call failed")
        finally:
            await room.close()

    @app.get("/health")
    async def health() -> dict[str, Any]:
        return {"ok": True, "calls": len(calls)}

    @app.post("/interviews/start", response_model=StartResponse)
    async def start(request: StartRequest, http: Request) -> StartResponse:
        nonlocal starting
        origin = http.headers.get("origin")
        if origin and origin not in origins:
            raise HTTPException(403, "This site may not start calls")
        authorization = http.headers.get("authorization")
        guest = allow_guests and not authorization
        caller = None
        if verify and guest:
            # Behind Caddy this is the caller's own address: uvicorn trusts the
            # forwarded address from this machine only.
            caller = http.client.host if http.client else "unknown"
        elif verify:
            caller = await signed_in_user(verify, authorization)
        if len(calls) + starting >= MAX_CALLS:
            raise HTTPException(429, "Too many calls are running. Please try again shortly.")
        give_back = limits.take(caller, guest) if caller else None
        starting += 1
        try:
            room = room_factory()
            try:
                credentials = await room.create()
            except Exception as error:
                if give_back:
                    give_back()
                await room.close()
                logger.exception("the Daily room could not be created")
                raise HTTPException(502, "Unable to start the call") from error
            task = asyncio.create_task(run_call(room, credentials, request))
            calls.add(task)
            task.add_done_callback(calls.discard)
        finally:
            starting -= 1
        return StartResponse(
            room_url=credentials.room_url,
            token=credentials.participant_token,
            expires_at=credentials.expires_at,
        )

    return app


def main() -> None:
    import uvicorn

    load_dotenv()
    logging.basicConfig(level=logging.INFO)
    # httpx logs every request URL at INFO, which is noise here.
    logging.getLogger("httpx").setLevel(logging.WARNING)
    for name in ("SARVAM_API_KEY", "DAILY_API_KEY"):
        if not os.getenv(name):
            raise SystemExit(f"{name} is missing from services/voice-agent/.env")
    verify = supabase_verifier()
    if verify is None and os.getenv("FARMLIT_REQUIRE_SIGN_IN"):
        raise SystemExit("The hosted service needs the two NEXT_PUBLIC_SUPABASE_ settings to check sign-ins")
    app = create_app(verify=verify, allow_guests=os.getenv("FARMLIT_ALLOW_GUESTS") == "1")
    uvicorn.run(app, host=os.getenv("HOST", "127.0.0.1"), port=int(os.getenv("PORT", "8788")))


if __name__ == "__main__":
    main()
