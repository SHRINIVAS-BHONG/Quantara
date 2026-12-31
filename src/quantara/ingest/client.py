"""Async HTTP client with client-side rate limiting and bounded retries."""

import asyncio
import random
import time
from typing import Any

import httpx
import structlog

log = structlog.get_logger(__name__)

RETRYABLE = frozenset({408, 425, 429, 500, 502, 503, 504})


class RateLimiter:
    """Spaces request starts evenly, so a burst can never exceed the published limit."""

    def __init__(self, per_minute: int) -> None:
        self._interval = 60.0 / per_minute
        self._next = 0.0
        self._lock = asyncio.Lock()

    async def acquire(self) -> None:
        async with self._lock:
            now = time.monotonic()
            start = max(now, self._next)
            self._next = start + self._interval
        if start > now:
            await asyncio.sleep(start - now)

    def pause(self, seconds: float) -> None:
        """Push every later request back, after the server asks us to slow down."""
        self._next = max(self._next, time.monotonic() + seconds)


class ApiClient:
    def __init__(
        self,
        base_url: str,
        *,
        per_minute: int = 60,
        max_concurrency: int = 4,
        timeout: float = 90.0,
        max_attempts: int = 5,
        backoff: float = 0.5,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._http = httpx.AsyncClient(
            base_url=base_url,
            timeout=httpx.Timeout(timeout, connect=20.0),
            limits=httpx.Limits(max_connections=max_concurrency),
            headers={"User-Agent": "quantara/1.0"},
            transport=transport,
        )
        self._slots = asyncio.Semaphore(max_concurrency)
        self._limiter = RateLimiter(per_minute)
        self._max_attempts = max_attempts
        self._backoff = backoff
        self.requests = 0

    async def __aenter__(self) -> "ApiClient":
        return self

    async def __aexit__(self, *_: object) -> None:
        await self._http.aclose()

    async def get(self, path: str, **params: Any) -> httpx.Response:
        query = {k: v for k, v in params.items() if v is not None}
        for attempt in range(1, self._max_attempts + 1):
            retry_after: float | None = None
            try:
                async with self._slots:
                    await self._limiter.acquire()
                    self.requests += 1
                    response = await self._http.get(path, params=query)
                if response.status_code not in RETRYABLE:
                    response.raise_for_status()
                    return response
                reason = str(response.status_code)
                header = response.headers.get("Retry-After", "")
                retry_after = float(header) if header.isdigit() else None
                if response.status_code == 429:
                    self._limiter.pause(retry_after or 5.0)
                if attempt == self._max_attempts:
                    response.raise_for_status()
            except httpx.TransportError as exc:
                reason = type(exc).__name__
                if attempt == self._max_attempts:
                    raise
            delay = retry_after or self._backoff * 2 ** (attempt - 1) * random.uniform(0.5, 1.5)  # noqa: S311
            log.warning("http.retry", path=path, reason=reason, attempt=attempt, delay=delay)
            await asyncio.sleep(delay)
        raise AssertionError("unreachable")
