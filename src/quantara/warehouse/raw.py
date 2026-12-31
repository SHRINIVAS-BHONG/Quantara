"""The raw store: what the API returned, typed and de-duplicated. Only ingestion writes to it."""

from collections.abc import Sequence
from pathlib import Path
from typing import Any, Self

import duckdb
import polars as pl
from pydantic import BaseModel

from quantara.ingest.manifold import BetRow, MarketRow

SCHEMA = """
CREATE TABLE IF NOT EXISTS markets (
    id VARCHAR PRIMARY KEY, question VARCHAR NOT NULL, url VARCHAR NOT NULL,
    creator_id VARCHAR NOT NULL, created_at TIMESTAMPTZ NOT NULL, close_at TIMESTAMPTZ,
    resolved_at TIMESTAMPTZ, resolution VARCHAR, probability DOUBLE,
    volume DOUBLE NOT NULL, unique_bettors INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS bets (
    id VARCHAR PRIMARY KEY, market_id VARCHAR NOT NULL, user_id VARCHAR NOT NULL,
    outcome VARCHAR NOT NULL, amount DOUBLE NOT NULL, shares DOUBLE NOT NULL,
    prob_before DOUBLE NOT NULL, prob_after DOUBLE NOT NULL, created_at TIMESTAMPTZ NOT NULL,
    is_api BOOLEAN NOT NULL, is_redemption BOOLEAN NOT NULL
);
-- A row here means the bets of that market are complete as of its state at fetch time.
CREATE TABLE IF NOT EXISTS bets_fetched (
    market_id VARCHAR PRIMARY KEY, was_resolved BOOLEAN NOT NULL, fetched_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS market_topics (market_id VARCHAR PRIMARY KEY, topics VARCHAR[] NOT NULL);
CREATE TABLE IF NOT EXISTS users (
    id VARCHAR PRIMARY KEY, username VARCHAR NOT NULL, name VARCHAR NOT NULL
);
"""


def _frame(rows: Sequence[BaseModel]) -> pl.DataFrame:
    return pl.DataFrame([r.model_dump() for r in rows], infer_schema_length=None)


def to_polars(
    db: duckdb.DuckDBPyConnection, sql: str, params: dict[str, Any] | None = None
) -> pl.DataFrame:
    frame = pl.from_arrow(db.sql(sql, params=params or {}).to_arrow_table())
    assert isinstance(frame, pl.DataFrame)
    return frame


class RawStore:
    def __init__(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = duckdb.connect(str(path))
        self.db.execute("SET TimeZone = 'UTC'")
        self.db.execute(SCHEMA)

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_: object) -> None:
        self.db.close()

    def _upsert(self, table: str, frame: pl.DataFrame) -> None:
        self.db.register("incoming", frame.to_arrow())
        self.db.execute(f"INSERT OR REPLACE INTO {table} BY NAME SELECT * FROM incoming")  # noqa: S608
        self.db.unregister("incoming")

    def save_markets(self, rows: Sequence[MarketRow]) -> None:
        if rows:
            unique = {r.id: r for r in rows}
            self._upsert("markets", _frame(list(unique.values())))

    def save_bets(self, batches: Sequence[tuple[str, bool, list[BetRow]]]) -> None:
        """Writes whole markets in one transaction, so a crash never leaves one half-saved."""
        if not batches:
            return
        bets = {b.id: b for _, _, rows in batches for b in rows}
        self.db.execute("BEGIN")
        try:
            if bets:
                self._upsert("bets", _frame(list(bets.values())))
            self.db.executemany(
                "INSERT OR REPLACE INTO bets_fetched VALUES (?, ?, now())",
                [(market_id, resolved) for market_id, resolved, _ in batches],
            )
            self.db.execute("COMMIT")
        except BaseException:
            self.db.execute("ROLLBACK")
            raise

    def save_topics(self, rows: Sequence[tuple[str, list[str]]]) -> None:
        if rows:
            self.db.executemany("INSERT OR REPLACE INTO market_topics VALUES (?, ?)", rows)

    def save_users(self, rows: Sequence[tuple[str, str, str]]) -> None:
        if rows:
            self.db.executemany("INSERT OR REPLACE INTO users VALUES (?, ?, ?)", rows)

    def markets_needing_bets(self, min_bettors: int, open_limit: int) -> list[tuple[str, bool]]:
        """Resolved markets are fetched once. Open ones are refreshed on every run."""
        return self.db.execute(
            """
            WITH wanted AS (
                SELECT id, true AS resolved, unique_bettors FROM markets
                WHERE resolution IN ('YES', 'NO') AND unique_bettors >= $min
                UNION ALL
                (SELECT id, false, unique_bettors FROM markets
                 WHERE resolved_at IS NULL AND close_at > now() AND unique_bettors >= $min
                 ORDER BY unique_bettors DESC LIMIT $open)
            )
            SELECT w.id, w.resolved FROM wanted w LEFT JOIN bets_fetched f ON f.market_id = w.id
            WHERE f.market_id IS NULL OR NOT f.was_resolved
            ORDER BY hash(w.id)
            """,
            {"min": min_bettors, "open": open_limit},
        ).fetchall()

    def markets_needing_topics(self) -> list[str]:
        rows = self.db.execute(
            """SELECT f.market_id FROM bets_fetched f
               LEFT JOIN market_topics t USING (market_id) WHERE t.market_id IS NULL
               ORDER BY hash(f.market_id)"""
        ).fetchall()
        return [r[0] for r in rows]

    def users_needing_names(self, min_markets: int) -> list[str]:
        rows = self.db.execute(
            """SELECT b.user_id FROM bets b LEFT JOIN users u ON u.id = b.user_id
               WHERE u.id IS NULL GROUP BY 1 HAVING count(DISTINCT b.market_id) >= ?""",
            [min_markets],
        ).fetchall()
        return [r[0] for r in rows]

    def counts(self) -> dict[str, int]:
        tables = ("markets", "bets", "bets_fetched", "market_topics", "users")
        return {
            t: self.db.execute(f"SELECT count(*) FROM {t}").fetchall()[0][0]  # noqa: S608
            for t in tables
        }
