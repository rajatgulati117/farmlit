"""Lifecycle for the short-lived Daily room used by local development.

This module owns Daily's control plane: create an expiring room, mint a token
restricted to the Alfred bot, expose the browser join URL, and delete the room
when the process exits. The interview pipeline therefore handles audio frames
without knowing how rooms or credentials are managed.

The browser participant joins the public, random, short-lived room through
Daily Prebuilt. The bot token is never printed. Server-side expiry is a
backstop; explicit deletion in ``__aexit__`` is the normal cleanup path.
"""

from __future__ import annotations

import time
import uuid
from dataclasses import dataclass
from typing import Literal

import aiohttp
from pipecat.transports.daily.utils import (
    DailyMeetingTokenParams,
    DailyMeetingTokenProperties,
    DailyRESTHelper,
    DailyRoomParams,
    DailyRoomProperties,
)


@dataclass(frozen=True)
class DailyRoomCredentials:
    """The browser and bot credentials produced for one bounded call."""

    room_url: str
    bot_token: str
    participant_token: str
    expires_at: int


class DailyDevelopmentRoom:
    """Create and clean up one disposable Daily interview room.

    CLI development keeps its historical public URL. The authenticated API
    passes ``privacy="private"`` so its returned participant token is required.
    """

    def __init__(
        self,
        *,
        api_key: str,
        ttl_minutes: int = 60,
        privacy: Literal["public", "private"] = "public",
    ) -> None:
        if ttl_minutes < 5:
            raise ValueError("Daily room TTL must be at least five minutes")
        self._api_key = api_key
        self._ttl_seconds = ttl_minutes * 60
        self._privacy = privacy
        self._http: aiohttp.ClientSession | None = None
        self._helper: DailyRESTHelper | None = None
        self._credentials: DailyRoomCredentials | None = None
        self._room_url: str | None = None

    @property
    def ttl_seconds(self) -> int:
        """Expose the hard session limit to the background bot supervisor."""

        return self._ttl_seconds

    async def create(self) -> DailyRoomCredentials:
        """Create the room once and return credentials for both participants."""

        if self._credentials is not None:
            return self._credentials
        # BLOCK 1: Create a voice-only room with a hard expiry.
        # CLI mode may expose a public developer URL; API mode passes private
        # and requires the returned participant token. A random name,
        # two-person limit, expiry, and no recording bound access in both.
        self._http = aiohttp.ClientSession()
        self._helper = DailyRESTHelper(
            daily_api_key=self._api_key,
            aiohttp_session=self._http,
        )
        expires_at = int(time.time() + self._ttl_seconds)
        room = await self._helper.create_room(
            DailyRoomParams(
                name=f"farmlit-interview-{uuid.uuid4().hex[:12]}",
                privacy=self._privacy,
                properties=DailyRoomProperties(
                    exp=expires_at,
                    eject_at_room_exp=True,
                    enable_prejoin_ui=True,
                    enable_chat=False,
                    enable_emoji_reactions=False,
                    start_video_off=True,
                    max_participants=2,
                ),
            )
        )
        self._room_url = room.url

        # BLOCK 2: Mint a bot credential scoped to this room and lifetime.
        # DailyRESTHelper fixes room_name, expiry, and owner status from these
        # arguments, so this secret cannot be reused in a different room.
        bot_token = await self._helper.get_token(
            room.url,
            expiry_time=self._ttl_seconds,
            eject_at_token_exp=True,
            owner=True,
            params=DailyMeetingTokenParams(
                properties=DailyMeetingTokenProperties(
                    user_name="Farmlit",
                    user_id=f"farmlit-bot-{uuid.uuid4().hex[:8]}",
                    start_video_off=True,
                    start_audio_off=False,
                    enable_screenshare=False,
                )
            ),
        )
        # BLOCK 3: Give the human a separate, non-owner participant token.
        # The API returns this token to the authenticated caller. Keeping bot
        # and participant capabilities separate prevents a client from gaining
        # room-owner privileges.
        participant_token = await self._helper.get_token(
            room.url,
            expiry_time=self._ttl_seconds,
            eject_at_token_exp=True,
            owner=False,
            params=DailyMeetingTokenParams(
                properties=DailyMeetingTokenProperties(
                    user_name="Farmlit guest",
                    user_id=f"farmlit-human-{uuid.uuid4().hex[:8]}",
                    start_video_off=True,
                    start_audio_off=False,
                    enable_screenshare=False,
                )
            ),
        )
        self._credentials = DailyRoomCredentials(
            room_url=room.url,
            bot_token=bot_token,
            participant_token=participant_token,
            expires_at=expires_at,
        )
        return self._credentials

    async def __aenter__(self) -> DailyRoomCredentials:
        return await self.create()

    async def close(self) -> None:
        """Delete the Daily room and close its HTTP session idempotently."""

        # BLOCK 4: Delete eagerly; room expiry remains the failure-safe.
        helper, room_url, http = self._helper, self._room_url, self._http
        self._helper = None
        self._credentials = None
        self._room_url = None
        self._http = None
        try:
            if helper is not None and room_url is not None:
                await helper.delete_room_by_url(room_url)
        finally:
            if http is not None:
                await http.close()

    async def __aexit__(self, exc_type, exc, traceback) -> None:
        try:
            await self.close()
        except Exception as cleanup_error:  # pragma: no cover - network only
            print(f"Warning: Daily room cleanup failed: {cleanup_error}")
