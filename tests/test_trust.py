"""Bad data is stopped, and every published number can be traced and repeated."""

import gzip
import hashlib
import json
import shutil

import httpx
import polars as pl
import pytest
from fastapi.testclient import TestClient

from quantara.analytics import build as building
from quantara.analytics import gates
from quantara.api.app import create_app
from quantara.config import Settings
from quantara.ingest import pipeline
from quantara.warehouse import lineage
from quantara.warehouse.snapshot import Snapshot

pytestmark = pytest.mark.xdist_group("snapshot")


@pytest.fixture
def copy(published, tmp_path):
    shutil.copytree(published.data_dir, tmp_path / "data")
    return Settings(QUANTARA_DATA_DIR=tmp_path / "data", _env_file=None)


def report(settings, name):
    db = Snapshot(settings.snapshot_dir)
    try:
        return db.report(name)
    finally:
        db.close()


def rewrite(path, change):
    text = gzip.decompress(path.read_bytes()).decode()
    path.write_bytes(gzip.compress(change(text).encode()))


def test_a_good_build_passes_every_check(published):
    checks = report(published, "evidence")["checks"]
    assert len(checks) == 7
    assert all(c["passed"] for c in checks), checks


def test_a_build_with_half_the_market_missing_is_not_published(copy):
    before = (copy.snapshot_dir / "current.json").read_text()
    latest = max(copy.nav_dir.glob("*.txt.gz"))
    rewrite(latest, lambda t: "".join(
        line for i, line in enumerate(t.splitlines(keepends=True)) if ";Plain" not in line or i % 2
    ))  # fmt: skip
    with pytest.raises(gates.GateError, match="Fewest plans still there"):
        building.build(copy)
    assert (copy.snapshot_dir / "current.json").read_text() == before

    forced = building.build(copy, force=True)
    assert forced in (copy.snapshot_dir / "current.json").read_text()
    # A forced build does not hide what was wrong.
    assert not all(c["passed"] for c in report(copy, "evidence")["checks"])


def test_the_second_calculation_catches_a_wrong_commission():
    prices = pl.DataFrame(
        {"code": [1, 1, 2, 2], "month": ["2017-01", "2020-01"] * 2,
         "nav": [100.0, 150.0, 100.0, 150.0 * 1.012**3]}
    )  # fmt: skip
    funds = pl.DataFrame(
        {"fund_id": [1], "commission": [0.012], "regular_code": [1], "direct_code": [2]}
    )
    assert gates.recount(prices, funds)["recount"].to_list() == pytest.approx([0.012])


def test_building_twice_gives_the_same_numbers_and_a_changed_file_is_named(copy):
    assert building.verify(copy) == []
    path = min(copy.nav_dir.glob("*.txt.gz"))
    rewrite(path, lambda t: t.replace("100.", "101.", 1))
    assert building.verify(copy) == [f"{path.name}: changed"]
    path.unlink()
    assert building.verify(copy) == [f"{path.name}: missing"]


def test_the_fingerprint_sees_any_change_but_not_row_order():
    table = pl.DataFrame({"a": [1, 2], "b": [0.1, 0.2]})
    same = lineage.fingerprint({"t": table}, {"r": {"x": 1.0}})
    assert lineage.fingerprint({"t": table.reverse()}, {"r": {"x": 1.0 + 1e-15}}) == same
    assert lineage.fingerprint({"t": table}, {"r": {"x": 1.0001}}) != same
    changed = table.with_columns(b=pl.Series([0.1, 0.20001]))
    assert lineage.fingerprint({"t": changed}, {"r": {"x": 1.0}}) != same


def test_source_hashes_are_those_of_the_files(published):
    with TestClient(create_app(published)) as c:
        listed = {s["file"]: s["sha256"] for s in c.get("/api/sources").json()}
    paths = [*published.nav_dir.glob("*.txt.gz"), published.names_file]
    assert listed == {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in paths}


async def test_audit_reports_rewritten_history_and_keeps_the_stored_file(copy, monkeypatch):
    path = max(copy.nav_dir.glob("*.txt.gz"))
    for other in copy.nav_dir.glob("*.txt.gz"):
        if other != path:
            other.unlink()
    stored = path.read_bytes()
    lines = gzip.decompress(stored).decode().splitlines()
    rows = [i for i, line in enumerate(lines) if line.count(";") == 7 and i]
    parts = lines[rows[0]].split(";")
    parts[6] = "1.0000"
    lines[rows[0]] = ";".join(parts)
    del lines[rows[1]]
    reply = httpx.MockTransport(lambda _: httpx.Response(200, text="\n".join(lines)))
    client = pipeline.ApiClient
    monkeypatch.setattr(pipeline, "ApiClient", lambda *a, **k: client(*a, **k, transport=reply))
    [found] = await pipeline.audit(copy, 3)
    assert (found.changed, found.missing, found.added) == (1, 1, 0)
    assert path.read_bytes() == stored


def test_the_server_keeps_no_record_of_who_looked_at_what(monkeypatch):
    from typer.testing import CliRunner

    from quantara.cli import app

    used = {}
    monkeypatch.setattr("uvicorn.run", lambda *_, **options: used.update(options))
    assert CliRunner().invoke(app, ["serve"]).exit_code == 0
    assert used["access_log"] is False


def test_every_reply_protects_the_reader(published, tmp_path, monkeypatch):
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets" / "worker.mjs").write_text("")
    (tmp_path / "index.html").write_text("home")
    monkeypatch.setattr("quantara.api.app.DASHBOARD", tmp_path)
    with TestClient(create_app(published)) as c:
        for path in ("/", "/api/summary", "/assets/worker.mjs"):
            headers = c.get(path).headers
            assert headers["referrer-policy"] == "no-referrer"
            assert headers["x-content-type-options"] == "nosniff"
            assert "set-cookie" not in headers
        worker = c.get("/assets/worker.mjs").headers["content-security-policy"]
    assert "connect-src 'none'" in worker


def test_the_evidence_is_complete(published):
    evidence = report(published, "evidence")
    assert len(evidence["lineage"]["results"]) == 64
    assert json.dumps(evidence).count("NaN") == 0
