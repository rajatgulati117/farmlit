import asyncio
from types import SimpleNamespace

from fastapi.testclient import TestClient

from interview_service.api import create_app


def client(bot):
    closed = []

    class Room:
        async def create(self):
            return SimpleNamespace(room_url="https://x.daily.co/r", bot_token="BOT", participant_token="GUEST", expires_at=1)

        async def close(self):
            closed.append(True)

    return TestClient(create_app(Room, bot)), closed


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
