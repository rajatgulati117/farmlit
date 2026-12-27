import asyncio
from types import SimpleNamespace

from fastapi.testclient import TestClient

import pytest
from fastapi import HTTPException

from interview_service import access
from interview_service.access import CallLimits
from interview_service.api import create_app


def client(bot, verify=None, allow_guests=False):
    closed = []

    class Room:
        async def create(self):
            return SimpleNamespace(room_url="https://x.daily.co/r", bot_token="BOT", participant_token="GUEST", expires_at=1)

        async def close(self):
            closed.append(True)

    return TestClient(create_app(Room, bot, verify, allow_guests)), closed


def test_a_call_starts_and_the_bot_token_stays_private():
    seen = {}

    async def bot(**kwargs):
        seen.update(kwargs)

    http, closed = client(bot)
    with http:
        reply = http.post("/interviews/start", json={"language": "hi", "seedItems": [{"cropName": "Palak", "cropId": "palak", "weeklyGrams": 500}]})
    assert reply.json() == {"roomUrl": "https://x.daily.co/r", "token": "GUEST", "expiresAt": 1}
    assert seen["language"] == "hi" and seen["seed_items"][0]["weeklyGrams"] == 500
    assert closed == [True]


def test_other_sites_and_extra_calls_are_refused():
    async def bot(**_):
        await asyncio.sleep(60)

    http, _ = client(bot)
    with http:
        assert http.post("/interviews/start", json={}, headers={"origin": "https://evil.example"}).status_code == 403
        assert [http.post("/interviews/start", json={}).status_code for _ in range(3)] == [200, 200, 429]
        assert http.post("/interviews/start", json={"language": "fr"}).status_code == 422


async def no_bot(**_):
    return None


async def verify(token):
    return {"good": "raj", "other": "asha"}.get(token)


def test_a_hosted_call_needs_a_signed_in_user():
    http, _ = client(no_bot, verify)
    with http:
        start = lambda **headers: http.post("/interviews/start", json={}, headers=headers).status_code
        assert start() == 401
        assert start(authorization="Bearer forged") == 401
        assert start(authorization="Bearer good") == 200


def test_each_user_has_a_daily_cap():
    http, _ = client(no_bot, verify)
    with http:
        start = lambda token: http.post("/interviews/start", json={}, headers={"authorization": f"Bearer {token}"}).status_code
        assert [start("good") for _ in range(access.CALLS_PER_USER_PER_DAY + 1)] == [200] * access.CALLS_PER_USER_PER_DAY + [429]
        assert start("other") == 200


def test_guests_get_fewer_calls_and_a_forged_sign_in_is_not_a_guest():
    http, _ = client(no_bot, verify, allow_guests=True)
    with http:
        start = lambda **headers: http.post("/interviews/start", json={}, headers=headers).status_code
        assert start(authorization="Bearer forged") == 401
        assert [start() for _ in range(access.GUEST_CALLS_PER_ADDRESS_PER_DAY + 1)] == [200] * access.GUEST_CALLS_PER_ADDRESS_PER_DAY + [429]
        assert start(authorization="Bearer good") == 200


def test_caps_reset_after_a_day_and_failed_starts_are_not_counted(monkeypatch):
    monkeypatch.setattr(access, "CALLS_PER_DAY", 1)
    now = [0.0]
    limits = CallLimits(clock=lambda: now[0])
    limits.take("raj")()
    limits.take("raj")
    with pytest.raises(HTTPException):
        limits.take("asha")
    now[0] = access.DAY_SECONDS
    limits.take("asha")


def test_the_browser_may_send_its_sign_in():
    http, _ = client(no_bot, verify)
    with http:
        reply = http.options("/interviews/start", headers={
            "origin": "http://localhost:3000", "access-control-request-method": "POST",
            "access-control-request-headers": "authorization,content-type",
        })
    assert reply.status_code == 200
