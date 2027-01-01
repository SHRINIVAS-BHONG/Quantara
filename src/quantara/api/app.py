"""HTTP API over the published snapshot, plus the built dashboard when present."""

import mimetypes
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Any

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from quantara import queries
from quantara.api import schemas
from quantara.config import Settings, get_settings
from quantara.queries import SortKey, Status
from quantara.warehouse.snapshot import NoSnapshotError, Snapshot

DASHBOARD = Path(__file__).resolve().parents[3] / "frontend" / "dist"
PUBLIC = {"sample-statement.pdf"}
mimetypes.add_type("text/javascript", ".mjs")  # Windows does not know it, and browsers insist.
mimetypes.add_type("font/woff2", ".woff2")  # A slim Linux image does not know this one.
# The browser itself then refuses to send a visitor's statement, or anything else, to another site.
POLICY = (
    "default-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self' data:; "
    "style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; object-src 'none'; "
    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
)


# The PDF reader is a worker, which does not inherit the page's policy. Its own allows no network.
WORKER_POLICY = "default-src 'none'; script-src 'self'; connect-src 'none'"
HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
}


def get_db(request: Request) -> Snapshot:
    db: Snapshot = request.app.state.db
    return db


Db = Annotated[Snapshot, Depends(get_db)]


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    db = Snapshot(settings.snapshot_dir)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        yield
        db.close()

    app = FastAPI(title="Quantara", version="3.0.0", lifespan=lifespan)
    app.state.db = db
    app.add_middleware(GZipMiddleware, minimum_size=2000)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["GET"],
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

    @app.middleware("http")
    async def protect(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        response = await call_next(request)
        response.headers.update(HEADERS)
        if request.url.path.startswith("/assets/"):
            response.headers["Content-Security-Policy"] = WORKER_POLICY
        return response

    @app.get("/healthz")
    def health(db: Db) -> dict[str, str]:
        return {"status": "ok", "snapshot": db.version}

    @app.get("/api/summary", response_model=schemas.Summary)
    def summary(db: Db) -> dict[str, Any]:
        body: dict[str, Any] = db.report("summary")
        return body | {"version": db.version}

    @app.get("/api/evidence", response_model=schemas.Evidence)
    def evidence(db: Db) -> Any:
        return db.report("evidence")

    @app.get("/api/sources", response_model=list[schemas.SourceFile])
    def sources(db: Db) -> list[dict[str, Any]]:
        """The raw files behind this snapshot, so anyone can check they have the same ones."""
        return db.query("SELECT file, bytes, sha256 FROM sources ORDER BY file")

    @app.get("/api/funds", response_model=schemas.FundPage)
    def funds(
        db: Db,
        search: Annotated[str | None, Query(max_length=100)] = None,
        category: Annotated[str | None, Query(max_length=40)] = None,
        status: Status = "open",
        ids: Annotated[list[int] | None, Query(max_length=50)] = None,
        sort: SortKey = "name",
        limit: Annotated[int, Query(ge=1, le=100)] = 25,
        offset: Annotated[int, Query(ge=0)] = 0,
    ) -> dict[str, Any]:
        items, total = queries.funds(
            db,
            search=search,
            category=category or None,
            status=status,
            ids=ids,
            sort=sort,
            limit=limit,
            offset=offset,
        )
        return {"items": items, "total": total}

    @app.get("/api/funds/{fund_id}", response_model=schemas.FundDetail)
    def fund(db: Db, fund_id: int) -> dict[str, Any]:
        row = queries.fund(db, fund_id)
        if row is None:
            raise HTTPException(404, "No fund with that number.")
        return row

    @app.get("/api/plans", response_model=list[schemas.PlannedFund])
    def plans(db: Db) -> list[dict[str, Any]]:
        """Everything the browser needs to read a statement and plan from it, on its own."""
        return queries.lookup(db)

    if DASHBOARD.is_dir():
        app.mount("/assets", StaticFiles(directory=DASHBOARD / "assets"), name="assets")

        @app.get("/{path:path}", include_in_schema=False)
        def dashboard(path: str) -> FileResponse:
            if path.startswith("api/"):
                raise HTTPException(404)
            page = path if path in PUBLIC else "index.html"  # The browser handles the route.
            return FileResponse(DASHBOARD / page, headers={"Content-Security-Policy": POLICY})

    return app
