"""The published snapshot and the API over it, against what was planted in the raw files."""

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from quantara.api.app import create_app
from quantara.config import Settings
from quantara.warehouse.snapshot import Snapshot, publish
from synthetic import BAD, COMMISSION, MISLABELLED, N_CLOSED, SKILLED, SPLIT

pytestmark = pytest.mark.xdist_group("snapshot")


@pytest.fixture
def client(published):
    with TestClient(create_app(published)) as c:
        yield c


def find(client, name, **params):
    items = client.get("/api/funds", params={"search": name, **params}).json()["items"]
    return next(f for f in items if f["name"] == name)


def test_planted_managers_get_the_right_verdict(client):
    assert [find(client, n)["direct_verdict"] for n in SKILLED] == ["ahead", "ahead"]
    assert find(client, BAD)["direct_verdict"] == "behind"
    plain = client.get("/api/funds", params={"search": "Plain", "limit": 100}).json()["items"]
    assert len(plain) == 28
    assert sum(f["direct_verdict"] != "unproven" for f in plain) <= 2


def test_commission_is_recovered_for_every_fund(client):
    commission = client.get("/api/summary").json()["commission"]
    assert commission["median"] == pytest.approx(COMMISSION, abs=2e-5)
    assert commission["n_regular_cheaper"] == 0


def test_bad_source_data_is_caught(client):
    summary = client.get("/api/summary").json()
    assert summary["quality"]["mislabelled"] == [MISLABELLED]
    assert summary["quality"]["price_breaks"] == 2
    assert find(client, MISLABELLED)["has_direct"] is False
    assert find(client, SPLIT)["commission"] == pytest.approx(COMMISSION, abs=2e-5)


def test_closed_funds_are_kept_with_their_growth_plan(client):
    gone = client.get("/api/funds", params={"status": "closed", "limit": 100}).json()
    assert gone["total"] == N_CLOSED
    assert client.get("/api/evidence").json()["backtest"]["n_closed"] == N_CLOSED
    # Its payout twin loses a further 1% a month, so this fails if the wrong one was chosen.
    edges = [f["regular_edge"] for f in gone["items"] if f["regular_edge"] is not None]
    assert edges
    assert min(edges) > -0.08


def test_fund_page_has_everything_it_shows(client):
    fund = client.get(f"/api/funds/{find(client, SKILLED[0])['fund_id']}").json()
    assert sum(m["weight"] for m in fund["mix"]) == pytest.approx(1, abs=0.02)
    assert fund["growth"][0]["month"] == "2013-02"
    last = fund["growth"][-1]
    assert last["direct"] > last["regular"] > last["mix"]
    five = next(r for r in fund["returns"] if r["years"] == 5)
    assert (1 + five["direct"]) / (1 + five["regular"]) - 1 == pytest.approx(COMMISSION, abs=2e-5)


def test_searching_sorting_and_picking_by_number(client):
    words = client.get("/api/funds", params={"search": "cap LARGE plain1"}).json()
    assert {f["name"] for f in words["items"]} == {
        f"Plain{i} Large Cap Fund" for i in (1, 10, 11, 12, 13)
    }
    best = client.get("/api/funds", params={"sort": "evidence", "limit": 2}).json()["items"]
    assert {f["name"] for f in best} == set(SKILLED)
    closest = client.get("/api/funds", params={"search": "star LARGECAP"}).json()["items"][0]
    assert closest["name"] == SKILLED[0]
    ids = [f["fund_id"] for f in best]
    assert client.get("/api/funds", params={"ids": ids}).json()["total"] == 2
    mid = client.get("/api/funds", params={"category": "Mid cap"}).json()
    assert {f["category"] for f in mid["items"]} == {"Mid cap"}


@pytest.mark.parametrize(
    ("path", "status"),
    [
        ("/api/funds/1", 404),
        ("/api/funds/abc", 422),
        ("/api/funds?sort=name;drop", 422),
        ("/api/funds?limit=100000", 422),
        ("/api/nothing", 404),
    ],
)
def test_bad_requests(client, path, status):
    assert client.get(path).status_code == status


def test_search_text_is_data_not_sql(client):
    assert client.get("/api/funds", params={"search": "' OR 1=1 --"}).json()["total"] == 0


def test_unchanged_data_is_not_sent_twice(client):
    first = client.get("/api/summary")
    again = client.get("/api/summary", headers={"If-None-Match": first.headers["etag"]})
    assert (again.status_code, again.content) == (304, b"")


def test_statement_codes_lead_to_the_right_plan(client):
    funds = {f["name"]: f for f in client.get("/api/plans").json()}
    assert len(funds) == client.get("/api/summary").json()["n_open"]
    star = funds[SKILLED[0]]
    assert star["commission"] == pytest.approx(COMMISSION, abs=2e-5)
    assert star["taxed_as_equity"] is True
    # Payout plans count too: their owners pay the same commission.
    assert sorted((p["plan"], p["option"]) for p in star["plans"]) == [
        ("direct", "growth"), ("regular", "growth"), ("regular", "payout"),
    ]  # fmt: skip
    assert {p["priced_on"] for p in star["plans"]} == {"2018-12-31"}
    assert all(p["price_2018"] and p["price_2018"] != p["price"] for p in star["plans"])
    assert funds[MISLABELLED]["commission"] is None


def test_the_page_may_not_send_anything_to_another_site(published, tmp_path, monkeypatch):
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets" / "worker.mjs").write_text("")
    (tmp_path / "assets" / "font.woff2").write_bytes(b"")
    (tmp_path / "index.html").write_text("home")
    (tmp_path / "sample-statement.pdf").write_bytes(b"%PDF")
    (tmp_path / "secret.txt").write_text("no")
    monkeypatch.setattr("quantara.api.app.DASHBOARD", tmp_path)
    with TestClient(create_app(published)) as c:
        page = c.get("/funds/7")
        assert page.text == "home"
        assert "connect-src 'self'" in page.headers["content-security-policy"]
        assert c.get("/sample-statement.pdf").content == b"%PDF"
        assert c.get("/secret.txt").text == "home"
        assert c.get("/assets/worker.mjs").headers["content-type"].startswith("text/javascript")
        assert c.get("/assets/font.woff2").headers["content-type"] == "font/woff2"


def test_before_any_data_the_api_explains_what_to_do(tmp_path):
    with TestClient(create_app(Settings(QUANTARA_DATA_DIR=tmp_path, _env_file=None))) as c:
        reply = c.get("/api/summary")
    assert reply.status_code == 503
    assert "quantara ingest" in reply.json()["detail"]


def test_readers_follow_a_newly_published_snapshot(tmp_path: Path):
    db = Snapshot(tmp_path)
    for value in range(5):
        publish(tmp_path, {}, {"r": {"value": value}})
        assert db.report("r") == {"value": value}
    assert json.loads((tmp_path / "current.json").read_text())["version"] == db.version
    db.close()
    publish(tmp_path, {}, {"r": {}})
    assert len(list(tmp_path.glob("*.duckdb"))) == 3
