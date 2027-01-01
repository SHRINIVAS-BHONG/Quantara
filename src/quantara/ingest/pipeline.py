"""Downloads AMFI's price files and keeps them exactly as published.

One compressed file per month is the whole raw store. Months already on disk are never fetched
again, so a run can be interrupted at any point, and any result can be traced to its source file.
"""

import asyncio
import gzip
import os
import random
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta, timezone
from pathlib import Path

import httpx
import structlog

from quantara.config import Settings
from quantara.ingest.amfi import (
    HISTORY_PATH,
    SourceFormatError,
    format_day,
    month_window,
    months_between,
    parse_history,
)
from quantara.ingest.client import ApiClient

log = structlog.get_logger(__name__)

INDIA = timezone(timedelta(hours=5, minutes=30))
MIN_PLANS = 500  # The smallest real month has several times this many. Fewer means a bad file.


def complete_months(first: date, today: date) -> list[date]:
    """Months that have ended, leaving a day for the last prices to be published."""
    return [m for m in months_between(first, today) if month_window(m)[1] < today]


def month_file(directory: Path, month: date) -> Path:
    return directory / f"{month:%Y-%m}.txt.gz"


def write_atomic(path: Path, content: bytes) -> None:
    draft = path.with_name(path.name + ".tmp")
    draft.write_bytes(content)
    os.replace(draft, path)


async def fetch_month(api: ApiClient, directory: Path, month: date) -> int:
    start, end = month_window(month)
    response = await api.get(HISTORY_PATH, frmdt=format_day(start), todt=format_day(end))
    plans = len(parse_history(response.text))  # Never store a file the build cannot read.
    if plans < MIN_PLANS:
        raise SourceFormatError(f"only {plans} plans")
    write_atomic(
        month_file(directory, month), gzip.compress(response.text.encode("utf-8"), mtime=0)
    )
    return plans


@dataclass(frozen=True)
class Recheck:
    """How a stored month compares with what the source publishes today."""

    month: str
    plans: int
    changed: int  # Same plan and day, different price.
    missing: int  # In the stored file, no longer published.
    added: int


async def audit(settings: Settings, months: int, seed: int | None = None) -> list[Recheck]:
    """Downloads random stored months again, since a source can quietly rewrite its history.

    Only reports. A stored file is the evidence behind published numbers, so it is not replaced.
    """
    stored = sorted(settings.nav_dir.glob("*.txt.gz"))
    if not stored:
        raise RuntimeError("No price files yet. Run `quantara ingest` first.")
    chosen = random.Random(seed).sample(stored, min(months, len(stored)))  # noqa: S311
    async with ApiClient(
        settings.amfi_base_url,
        per_minute=settings.requests_per_minute,
        max_concurrency=settings.max_concurrency,
    ) as api:

        async def one(path: Path) -> Recheck:
            month = datetime.strptime(path.name[:7], "%Y-%m").date()
            start, end = month_window(month)
            response = await api.get(HISTORY_PATH, frmdt=format_day(start), todt=format_day(end))
            now = {r.code: (r.on, r.nav) for r in parse_history(response.text)}
            text = gzip.decompress(await asyncio.to_thread(path.read_bytes)).decode("utf-8")
            then = {r.code: (r.on, r.nav) for r in parse_history(text)}
            both = then.keys() & now.keys()
            return Recheck(
                path.name[:7],
                len(then),
                sum(then[c] != now[c] for c in both),
                len(then.keys() - now.keys()),
                len(now.keys() - then.keys()),
            )

        return sorted(await asyncio.gather(*map(one, chosen)), key=lambda r: r.month)


async def run(settings: Settings, today: date | None = None) -> dict[str, int]:
    today = today or datetime.now(UTC).astimezone(INDIA).date()
    directory = settings.nav_dir
    directory.mkdir(parents=True, exist_ok=True)
    wanted = complete_months(settings.since, today)
    missing = [m for m in wanted if not month_file(directory, m).exists()]
    log.info("ingest.start", months=len(wanted), missing=len(missing))
    failed: list[date] = []
    done = 0

    async with ApiClient(
        settings.amfi_base_url,
        per_minute=settings.requests_per_minute,
        max_concurrency=settings.max_concurrency,
    ) as api:

        async def one(month: date) -> None:
            nonlocal done
            try:
                plans = await fetch_month(api, directory, month)
            except (httpx.HTTPError, SourceFormatError) as exc:
                failed.append(month)
                log.warning("ingest.month_failed", month=f"{month:%Y-%m}", error=repr(exc))
                return
            done += 1
            log.info("ingest.month", month=f"{month:%Y-%m}", plans=plans, left=len(missing) - done)

        # Newest first: an interrupted first run is then already useful.
        await asyncio.gather(*(one(m) for m in reversed(missing)))

    async with ApiClient(settings.names_base_url, per_minute=60) as api:
        names = (await api.get("/mf")).json()
        if len(names) < MIN_PLANS or not {"schemeCode", "schemeName"} <= names[0].keys():
            raise SourceFormatError("the plan name index has changed shape")
        write_atomic(settings.names_file, gzip.compress(_encode(names), mtime=0))

    if failed:
        raise RuntimeError(f"{len(failed)} months could not be fetched. Run ingest again.")
    return {"months": len(wanted), "fetched": done, "names": len(names)}


def _encode(names: list[dict[str, object]]) -> bytes:
    import json

    pairs = {str(n["schemeCode"]): n["schemeName"] for n in names}
    return json.dumps(pairs, ensure_ascii=False).encode("utf-8")
