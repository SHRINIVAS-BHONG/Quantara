"""Immutable, versioned snapshots: analytics writes a new file, the API only ever reads.

Readers never see a half-built result and never contend with the writer for a lock. Publishing is
one atomic replace of a pointer file, and rolling back is pointing it at an older snapshot.
"""

import json
import os
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import duckdb
import polars as pl

KEEP = 3


class NoSnapshotError(RuntimeError):
    def __init__(self) -> None:
        super().__init__("No data yet. Run `quantara ingest` and then `quantara build`.")


def publish(directory: Path, tables: dict[str, pl.DataFrame], reports: dict[str, Any]) -> str:
    directory.mkdir(parents=True, exist_ok=True)
    version = datetime.now(UTC).strftime("%Y%m%dT%H%M%S%f")
    path = directory / f"{version}.duckdb"
    with duckdb.connect(str(path)) as db:
        db.execute("SET TimeZone = 'UTC'")
        for name, frame in tables.items():
            db.register("incoming", frame.to_arrow())
            db.execute(f"CREATE TABLE {name} AS SELECT * FROM incoming")  # noqa: S608
            db.unregister("incoming")
        db.execute("CREATE TABLE reports (name VARCHAR PRIMARY KEY, body VARCHAR NOT NULL)")
        db.executemany(
            "INSERT INTO reports VALUES (?, ?)",
            [(k, json.dumps(v, default=str)) for k, v in reports.items()],
        )
    pointer = directory / "current.json"
    draft = directory / "current.json.tmp"
    draft.write_text(json.dumps({"version": version}), encoding="utf-8")
    os.replace(draft, pointer)
    _prune(directory)
    return version


def _prune(directory: Path) -> None:
    for old in sorted(directory.glob("*.duckdb"))[:-KEEP]:
        try:
            old.unlink()
        except PermissionError:  # Windows: a running API still has it open. Try next time.
            continue


class Snapshot:
    """Read access to the current snapshot, following the pointer when a new one is published."""

    def __init__(self, directory: Path) -> None:
        self._directory = directory
        self._lock = threading.Lock()
        self._db: duckdb.DuckDBPyConnection | None = None
        self._version: str | None = None

    def _connection(self) -> duckdb.DuckDBPyConnection:
        try:
            pointer = json.loads((self._directory / "current.json").read_text(encoding="utf-8"))
        except FileNotFoundError:
            raise NoSnapshotError from None
        with self._lock:
            if self._db is None or self._version != pointer["version"]:
                path = self._directory / f"{pointer['version']}.duckdb"
                # The previous connection closes once in-flight cursors release it.
                self._db = duckdb.connect(str(path), read_only=True)
                self._db.execute("SET TimeZone = 'UTC'")
                self._version = pointer["version"]
            return self._db.cursor()

    @property
    def version(self) -> str:
        self._connection().close()
        assert self._version is not None
        return self._version

    def query(self, sql: str, params: dict[str, Any] | None = None) -> list[dict[str, Any]]:
        cursor = self._connection()
        try:
            cursor.execute(sql, params or {})
            names = [d[0] for d in cursor.description or []]
            return [dict(zip(names, row, strict=True)) for row in cursor.fetchall()]
        finally:
            cursor.close()

    def report(self, name: str) -> Any:
        rows = self.query("SELECT body FROM reports WHERE name = $name", {"name": name})
        if not rows:
            raise KeyError(name)
        return json.loads(rows[0]["body"])

    def close(self) -> None:
        with self._lock:
            if self._db is not None:
                self._db.close()
            self._db = None
