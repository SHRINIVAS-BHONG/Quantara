"""HTTP API over the published snapshot, plus the built dashboard when present."""

import json
import time
from collections import defaultdict, deque
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Any

import structlog
from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from quantara import queries
from quantara.agent.graph import Analyst, AnalystUnavailableError
from quantara.api import schemas
from quantara.config import Settings, get_settings
from quantara.queries import SortKey, Verdict
from quantara.warehouse.snapshot import NoSnapshotError, Snapshot

log = structlog.get_logger(__name__)
DASHBOARD = Path(__file__).resolve().parents[3] / "frontend" / "dist"


class Throttle:
    """Limits questions per client: each one spends money on a model."""

    def __init__(self, limit: int = 10, window: float = 60.0) -> None:
        self._limit, self._window = limit, window
        self._hits: defaultdict[str, deque[float]] = defaultdict(deque)

    def check(self, client: str) -> None:
        now = time.monotonic()
        for key in [k for k, v in self._hits.items() if v[-1] < now - self._window]:
            del self._hits[key]
        hits = self._hits[client]
        while hits and hits[0] < now - self._window:
            hits.popleft()
        if len(hits) >= self._limit:
            raise HTTPException(429, "Too many questions. Try again in a minute.")
        hits.append(now)


def get_db(request: Request) -> Snapshot:
    db: Snapshot = request.app.state.db
    return db


Db = Annotated[Snapshot, Depends(get_db)]


def create_app(settings: Settings | None = None, analyst: Analyst | None = None) -> FastAPI:
    settings = settings or get_settings()
    db = Snapshot(settings.snapshot_dir)
    if analyst is None and settings.analyst_key is not None:
        analyst = Analyst.from_settings(settings, db)
    throttle = Throttle()

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        yield
        db.close()

    app = FastAPI(title="Quantara", version="1.0.0", lifespan=lifespan)
    app.state.db = db
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type"],
    )

    @app.exception_handler(NoSnapshotError)
    async def no_snapshot(_: Request, exc: NoSnapshotError) -> JSONResponse:
        return JSONResponse({"detail": str(exc)}, status_code=503)

    @app.middleware("http")
    async def cache_by_snapshot(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        """Data changes only when a snapshot is published, so its version is a perfect ETag."""
        if request.method != "GET" or not request.url.path.startswith("/api/"):
            return await call_next(request)
        try:
            etag = f'"{db.version}"'
        except NoSnapshotError:
            return await call_next(request)
        if request.headers.get("if-none-match") == etag:
            return Response(status_code=304, headers={"ETag": etag})
        response = await call_next(request)
        if response.status_code == 200:
            response.headers["ETag"] = etag
            response.headers["Cache-Control"] = "no-cache"  # Cache, but always revalidate.
        return response

    @app.get("/healthz")
    def health(db: Db) -> dict[str, str]:
        return {"status": "ok", "snapshot": db.version}

    @app.get("/api/summary", response_model=schemas.Summary)
    def summary(db: Db) -> dict[str, Any]:
        body: dict[str, Any] = db.report("summary")
        return body | {"version": db.version, "analyst_available": analyst is not None}

    @app.get("/api/backtest", response_model=schemas.Backtest)
    def backtest(db: Db) -> Any:
        return db.report("backtest")

    @app.get("/api/consensus", response_model=schemas.Consensus)
    def consensus(db: Db) -> Any:
        return db.report("consensus")

    @app.get("/api/forecasters", response_model=schemas.ForecasterPage)
    def forecasters(
        db: Db,
        sort: SortKey = "skill",
        verdict: Verdict | None = None,
        search: Annotated[str | None, Query(max_length=100)] = None,
        limit: Annotated[int, Query(ge=1, le=100)] = 25,
        offset: Annotated[int, Query(ge=0)] = 0,
    ) -> dict[str, Any]:
        items, total = queries.leaderboard(
            db, sort=sort, verdict=verdict, search=search or None, limit=limit, offset=offset
        )
        return {"items": items, "total": total}

    @app.get("/api/forecasters/{username}", response_model=schemas.ForecasterDetail)
    def forecaster(db: Db, username: str) -> dict[str, Any]:
        row = queries.forecaster(db, username)
        if row is None:
            raise HTTPException(404, "No scored forecaster with that username.")
        return row

    @app.get("/api/markets", response_model=list[schemas.Signal])
    def markets(
        db: Db,
        search: Annotated[str | None, Query(max_length=100)] = None,
        domain: Annotated[str | None, Query(max_length=40)] = None,
        limit: Annotated[int, Query(ge=1, le=100)] = 50,
    ) -> list[dict[str, Any]]:
        return queries.signals(db, search=search or None, domain=domain or None, limit=limit)

    @app.get("/api/markets/{market_id}", response_model=schemas.MarketDetail)
    def market(db: Db, market_id: str) -> dict[str, Any]:
        row = queries.market(db, market_id)
        if row is None:
            raise HTTPException(404, "No open market with that id.")
        return row

    @app.post("/api/ask")
    async def ask(body: schemas.Question, request: Request) -> StreamingResponse:
        """Server-sent events: `lookup` and `checking` steps, then one `answer` or `error`."""
        if analyst is None:
            raise HTTPException(503, str(AnalystUnavailableError()))
        throttle.check(request.client.host if request.client else "unknown")

        async def events() -> AsyncIterator[str]:
            try:
                async for event in analyst.stream(body.question):
                    yield f"data: {json.dumps(event, default=str)}\n\n"
            except Exception as exc:  # Headers are already sent, so report it in-band.
                log.error("analyst.failed", error=repr(exc))
                failure = {"type": "error", "message": "The analyst could not finish. Try again."}
                yield f"data: {json.dumps(failure)}\n\n"

        return StreamingResponse(
            events(), media_type="text/event-stream", headers={"Cache-Control": "no-store"}
        )

    if DASHBOARD.is_dir():
        app.mount("/assets", StaticFiles(directory=DASHBOARD / "assets"), name="assets")

        @app.get("/{path:path}", include_in_schema=False)
        def dashboard(path: str) -> FileResponse:
            if path.startswith("api/"):
                raise HTTPException(404)
            return FileResponse(DASHBOARD / "index.html")  # The browser handles the route.

    return app
