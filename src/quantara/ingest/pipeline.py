"""Resumable ingestion: list markets, then bets, then topics and user names.

Each stage asks the store what is missing, so re-running after a crash continues the work.
"""

import asyncio
from collections.abc import Awaitable, Callable, Sequence
from datetime import UTC, datetime, timedelta
from itertools import islice
from typing import Any

import httpx
import structlog

from quantara.config import Settings
from quantara.ingest.client import ApiClient
from quantara.ingest.manifold import BetRow, MarketRow, parse_bet, parse_market
from quantara.warehouse.raw import RawStore

log = structlog.get_logger(__name__)

PAGE = 1000
SEARCH_PAGE = 100  # Larger search pages take disproportionately longer to return.
WINDOW = timedelta(days=5)
FLUSH = 100
IN_FLIGHT = 64  # Items in progress. The client separately caps concurrent requests.


async def _map_flush[T, R](
    items: Sequence[T],
    fetch: Callable[[T], Awaitable[R]],
    save: Callable[[list[R]], None],
    stage: str,
) -> None:
    """Fetches through a sliding window, so one slow item never holds up the others.

    Saving happens here, in one task, because DuckDB has a single writer. One record failing is
    logged and left for the next run. Many failing aborts the stage.
    """
    queue = iter(items)
    running: dict[asyncio.Task[R], T] = {}
    ready: list[R] = []
    done_count = failures = 0

    async def call(item: T) -> R:
        return await fetch(item)

    try:
        while True:
            for item in islice(queue, IN_FLIGHT - len(running)):
                running[asyncio.create_task(call(item))] = item
            if not running:
                break
            finished, _ = await asyncio.wait(running, return_when=asyncio.FIRST_COMPLETED)
            for task in finished:
                item = running.pop(task)
                done_count += 1
                try:
                    ready.append(task.result())
                except httpx.HTTPError as exc:
                    failures += 1
                    log.warning("ingest.item_failed", stage=stage, item=item, error=repr(exc))
                    if failures > max(20, 0.05 * done_count):
                        raise RuntimeError(
                            f"{stage}: {failures} requests failed; is the source down?"
                        ) from exc
            if len(ready) >= FLUSH or not running:
                save(ready)
                ready = []
                log.info("ingest.progress", stage=stage, done=done_count, total=len(items))
    finally:
        for task in running:
            task.cancel()
        save(ready)


async def fetch_window(
    api: ApiClient, start: datetime, end: datetime, status: str
) -> list[MarketRow]:
    """Every binary market created in [start, end), newest first."""
    found: list[MarketRow] = []
    before = int(end.timestamp() * 1000)
    floor = int(start.timestamp() * 1000)
    while True:
        page: list[dict[str, Any]] = await api.get(
            "/search-markets", term="", filter=status, contractType="BINARY",
            sort="newest", limit=SEARCH_PAGE, beforeTime=before,
        )  # fmt: skip
        found += [m for r in page if r["createdTime"] >= floor and (m := parse_market(r))]
        oldest = min((r["createdTime"] for r in page), default=0)
        if len(page) < SEARCH_PAGE or oldest < floor or oldest >= before:
            return found
        before = oldest


async def fetch_bets(api: ApiClient, market_id: str) -> list[BetRow]:
    rows: list[BetRow] = []
    cursor: str | None = None
    while True:
        page = await api.get("/bets", contractId=market_id, limit=PAGE, before=cursor)
        rows += [b for r in page if (b := parse_bet(r))]
        if len(page) < PAGE:
            return rows
        cursor = page[-1]["id"]


async def run(settings: Settings) -> dict[str, int]:
    async with ApiClient(
        settings.manifold_base_url,
        per_minute=settings.requests_per_minute,
        max_concurrency=settings.max_concurrency,
    ) as api:
        with RawStore(settings.raw_db) as store:
            await _markets(api, store, settings)
            await _bets(api, store, settings)
            await _users(api, store, settings)
            await _topics(api, store)
            log.info("ingest.done", requests=api.requests, **store.counts())
            return store.counts()


async def _markets(api: ApiClient, store: RawStore, settings: Settings) -> None:
    now = datetime.now(UTC)
    windows: list[tuple[datetime, datetime, str]] = []
    start = settings.since
    while start < now:
        end = min(start + WINDOW, now)
        windows += [(start, end, "resolved"), (start, end, "open")]
        start = end

    def save(batches: list[list[MarketRow]]) -> None:
        store.save_markets([m for batch in batches for m in batch])

    await _map_flush(windows, lambda w: fetch_window(api, *w), save, "markets")


async def _bets(api: ApiClient, store: RawStore, settings: Settings) -> None:
    todo = store.markets_needing_bets(settings.min_bettors, settings.open_markets)

    async def fetch(item: tuple[str, bool]) -> tuple[str, bool, list[BetRow]]:
        return item[0], item[1], await fetch_bets(api, item[0])

    await _map_flush(todo, fetch, store.save_bets, "bets")


async def _topics(api: ApiClient, store: RawStore) -> None:
    async def fetch(market_id: str) -> tuple[str, list[str]]:
        return market_id, (await api.get(f"/market/{market_id}")).get("groupSlugs") or []

    await _map_flush(store.markets_needing_topics(), fetch, store.save_topics, "topics")


async def _users(api: ApiClient, store: RawStore, settings: Settings) -> None:
    async def fetch(user_id: str) -> tuple[str, str, str]:
        raw = await api.get(f"/user/by-id/{user_id}/lite")
        return user_id, raw["username"], raw["name"]

    await _map_flush(
        store.users_needing_names(settings.min_markets), fetch, store.save_users, "users"
    )
