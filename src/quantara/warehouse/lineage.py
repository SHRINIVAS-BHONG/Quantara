"""Ties every published number to the exact files it came from."""

import hashlib
import json
from pathlib import Path
from typing import Any

import polars as pl

DIGITS = 9  # Beyond this, the order in which a processor adds numbers can show.


def sources(nav_dir: Path, names_file: Path) -> pl.DataFrame:
    """Each raw file with its size and SHA-256."""
    paths = [*sorted(nav_dir.glob("*.txt.gz")), names_file]
    rows = [
        (p.name, len(raw), hashlib.sha256(raw).hexdigest())
        for p in paths
        for raw in (p.read_bytes(),)
    ]
    schema = {"file": pl.String, "bytes": pl.Int64, "sha256": pl.String}
    return pl.DataFrame(rows, schema=schema, orient="row")


def _plain(value: Any) -> Any:
    if isinstance(value, float):
        return f"{value:.{DIGITS}g}"
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    if isinstance(value, list | tuple):
        return [_plain(v) for v in value]
    return value


def fingerprint(tables: dict[str, pl.DataFrame], reports: dict[str, Any]) -> str:
    """One hash over every published value. The same files and code always give the same hash."""
    digest = hashlib.sha256()
    for name in sorted(tables):
        frame = tables[name]
        digest.update(json.dumps([name, frame.columns]).encode())
        for row in frame.sort(frame.columns).iter_rows():
            digest.update(json.dumps(_plain(row), default=str).encode())
    digest.update(json.dumps(_plain(reports), sort_keys=True, default=str).encode())
    return digest.hexdigest()


def inputs(files: pl.DataFrame) -> str:
    listing = "\n".join(f"{sha}  {name}" for name, sha in files.select("file", "sha256").rows())
    return hashlib.sha256(listing.encode()).hexdigest()
