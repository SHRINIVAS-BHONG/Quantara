"""The pipeline against a fake Manifold served in memory: paging, retries, resuming, failure."""

from collections import Counter
from datetime import UTC, datetime, timedelta

import httpx
import pytest

from quantara.config import Settings
from quantara.ingest import pipeline
from quantara.ingest.client import ApiClient, RateLimiter
from quantara.ingest.manifold import parse_bet, parse_market
from quantara.warehouse.raw import RawStore

NOW = datetime.now(UTC)


def ms(days_ago: float) -> int:
    return int((NOW - timedelta(days=days_ago)).timestamp() * 1000)


def raw_market(i: int, *, resolved: bool = True, bettors: int = 50) -> dict:
    return {
        "id": f"m{i}", "question": f"Q{i}?", "url": f"https://x/{i}", "creatorId": "maker",
        "outcomeType": "BINARY", "createdTime": ms(20) + i, "closeTime": ms(-5), "volume": 10.0,
        "isResolved": resolved, "resolution": "YES" if resolved else None, "probability": 0.5,
        "resolutionTime": ms(1) if resolved else None, "uniqueBettorCount": bettors,
    }  # fmt: skip


def raw_bet(market: str, i: int, **extra) -> dict:
    return {
        "id": f"{market}-{i}", "contractId": market, "userId": f"u{i % 3}", "outcome": "YES",
        "amount": 5.0, "shares": 10.0, "probBefore": 0.5, "probAfter": 0.51,
        "createdTime": ms(10) + i,
    } | extra  # fmt: skip


class FakeManifold:
    def __init__(self, markets: list[dict], bets: dict[str, list[dict]]) -> None:
        self.markets, self.bets = markets, bets
        self.calls: Counter[str] = Counter()
        self.broken: set[str] = set()

    def __call__(self, request: httpx.Request) -> httpx.Response:
        path, q = request.url.path, request.url.params
        self.calls[path] += 1
        if path == "/search-markets":
            want = q["filter"] == "resolved"
            rows = [m for m in self.markets if m["isResolved"] is want]
            rows = [m for m in rows if m["createdTime"] < int(q["beforeTime"])]
            rows.sort(key=lambda m: -m["createdTime"])
            return httpx.Response(200, json=rows[: int(q["limit"])])
        if path == "/bets":
            if q["contractId"] in self.broken:
                return httpx.Response(400, json={"message": "bad"})
            rows = sorted(self.bets.get(q["contractId"], []), key=lambda b: -b["createdTime"])
            if "before" in q:
                ids = [b["id"] for b in rows]
                rows = rows[ids.index(q["before"]) + 1 :]
            return httpx.Response(200, json=rows[: int(q["limit"])])
        if path.startswith("/market/"):
            return httpx.Response(200, json={"groupSlugs": ["us-politics"]})
        return httpx.Response(200, json={"username": "name", "name": "Name"})


@pytest.fixture
def settings(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)  # Keeps a developer's own .env out of the tests.
    monkeypatch.setenv("QUANTARA_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("QUANTARA_SINCE", (NOW - timedelta(days=30)).isoformat())
    return Settings()


@pytest.fixture
def run(settings, monkeypatch):
    async def go(fake):
        def client(url, **kwargs):
            kwargs["per_minute"] = 60_000
            return ApiClient("http://fake", transport=httpx.MockTransport(fake), **kwargs)

        monkeypatch.setattr(pipeline, "ApiClient", client)
        return await pipeline.run(settings)

    return go


async def test_pages_through_everything_and_does_not_refetch(run):
    fake = FakeManifold(
        [raw_market(i) for i in range(250)] + [raw_market(900, resolved=False)],
        {"m0": [raw_bet("m0", i) for i in range(2300)], "m900": [raw_bet("m900", 1)]},
    )
    counts = await run(fake)
    assert counts["markets"] == 251
    assert counts["bets"] == 2301
    assert counts["bets_fetched"] == 251
    fake.calls.clear()
    assert await run(fake) == counts
    assert fake.calls["/bets"] == 1  # Only the open market is refreshed.


async def test_one_bad_market_is_skipped_and_retried_next_time(run):
    fake = FakeManifold([raw_market(i) for i in range(5)], {"m1": [raw_bet("m1", 0)]})
    fake.broken = {"m1"}
    assert (await run(fake))["bets_fetched"] == 4
    fake.broken = set()
    counts = await run(fake)
    assert (counts["bets_fetched"], counts["bets"]) == (5, 1)


async def test_widespread_failure_stops_the_run_but_keeps_finished_work(run, settings):
    fake = FakeManifold([raw_market(i) for i in range(200)], {})
    fake.broken = {f"m{i}" for i in range(100)}
    with pytest.raises(RuntimeError, match="is the source down"):
        await run(fake)
    with RawStore(settings.raw_db) as store:
        assert store.counts()["bets_fetched"] > 0


async def test_retries_temporary_errors_then_succeeds():
    replies = iter([httpx.Response(503), httpx.Response(200, json={"ok": True})])
    transport = httpx.MockTransport(lambda _: next(replies))
    async with ApiClient("http://x", transport=transport, backoff=0.001) as api:
        assert await api.get("/a") == {"ok": True}
        assert api.requests == 2


async def test_gives_up_after_max_attempts_and_never_retries_client_errors():
    seen: Counter[str] = Counter()

    def reply(request):
        seen[request.url.path] += 1
        return httpx.Response(503 if request.url.path == "/down" else 404)

    transport = httpx.MockTransport(reply)
    async with ApiClient("http://x", transport=transport, backoff=0.001, max_attempts=3) as api:
        for path in ("/down", "/missing"):
            with pytest.raises(httpx.HTTPStatusError):
                await api.get(path)
    assert seen == {"/down": 3, "/missing": 1}


async def test_rate_limiter_spaces_requests():
    import asyncio
    import time

    limiter = RateLimiter(per_minute=6000)
    start = time.monotonic()
    await asyncio.gather(*(limiter.acquire() for _ in range(11)))
    assert time.monotonic() - start >= 0.09


def test_parsing_drops_what_cannot_be_scored():
    assert parse_bet(raw_bet("m", 1, shares=0)) is None
    assert parse_bet(raw_bet("m", 1, outcome="MAYBE")) is None
    assert parse_market(raw_market(1) | {"outcomeType": "MULTIPLE_CHOICE"}) is None
    far = parse_market(raw_market(1) | {"closeTime": 10**17})
    assert far is not None
    assert far.close_at.year == 2100
    assert parse_market(raw_market(1, resolved=False)).resolution is None
