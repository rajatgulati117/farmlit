"""Who may start a call on the hosted service, and how many.

The app's users sign in with Supabase, so the browser sends its Supabase access
token and Supabase itself says whose it is. The app's first step is the voice
call, before anyone signs in, so guests can be allowed too: they are counted by
network address and share a smaller total. Counts live in memory: a restart
clears them, which is acceptable because restarts are rare.
"""

from __future__ import annotations

import logging
import os
import time
from collections import deque
from typing import Awaitable, Callable, Optional

import httpx
from fastapi import HTTPException

logger = logging.getLogger(__name__)

DAY_SECONDS = 24 * 60 * 60
CALLS_PER_USER_PER_DAY = 5
GUEST_CALLS_PER_ADDRESS_PER_DAY = 3
GUEST_CALLS_PER_DAY = 40
CALLS_PER_DAY = 60

# Takes an access token and returns the user's id, or None if it is not valid.
Verifier = Callable[[str], Awaitable[Optional[str]]]


def supabase_verifier() -> Optional[Verifier]:
    """Check tokens against Supabase, or None when it is not configured."""
    url = os.getenv("NEXT_PUBLIC_SUPABASE_URL", "").rstrip("/")
    key = os.getenv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "")
    if not url or not key:
        return None

    async def verify(token: str) -> Optional[str]:
        async with httpx.AsyncClient(timeout=10) as http:
            reply = await http.get(
                f"{url}/auth/v1/user", headers={"apikey": key, "authorization": f"Bearer {token}"}
            )
        if reply.status_code in (401, 403):
            return None
        reply.raise_for_status()
        user = reply.json()
        # An anonymous user costs nothing to create, so a cap on it means nothing.
        return None if user.get("is_anonymous") else user.get("id")

    return verify


class CallLimits:
    """Counts the calls each caller, and everyone together, started in a day."""

    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._started: deque[tuple[float, str, bool]] = deque()

    def take(self, caller: str, guest: bool = False) -> Callable[[], None]:
        """Count a call, and return how to give it back if it never starts."""
        now = self._clock()
        while self._started and now - self._started[0][0] >= DAY_SECONDS:
            self._started.popleft()
        mine = sum(1 for _, other, as_guest in self._started if (other, as_guest) == (caller, guest))
        if guest and (
            mine >= GUEST_CALLS_PER_ADDRESS_PER_DAY
            or sum(1 for *_, as_guest in self._started if as_guest) >= GUEST_CALLS_PER_DAY
        ):
            raise HTTPException(429, "Please sign in to start another voice call today.")
        if not guest and mine >= CALLS_PER_USER_PER_DAY:
            raise HTTPException(429, "You have used today's voice calls. Please try again tomorrow.")
        if len(self._started) >= CALLS_PER_DAY:
            raise HTTPException(429, "Today's voice calls are used up. Please try again tomorrow.")
        entry = (now, caller, guest)
        self._started.append(entry)

        def give_back() -> None:
            if entry in self._started:
                self._started.remove(entry)

        return give_back


async def signed_in_user(verify: Verifier, authorization: Optional[str]) -> str:
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise HTTPException(401, "Please sign in to start a voice call")
    try:
        user_id = await verify(token.strip())
    except (httpx.HTTPError, ValueError) as error:
        logger.warning("sign-in could not be checked: %s", type(error).__name__)
        raise HTTPException(503, "Unable to check your sign-in. Please try again.") from error
    if not user_id:
        raise HTTPException(401, "Please sign in to start a voice call")
    return user_id
