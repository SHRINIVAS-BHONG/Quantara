import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from quantara.api.app import create_app
from quantara.config import Settings
from quantara.warehouse.snapshot import Snapshot, publish

pytestmark = pytest.mark.xdist_group("snapshot")


@pytest.fixture
def client(published):
    with TestClient(create_app(published)) as c:
        yield c


def test_pipeline_recovers_the_sharp_users_end_to_end(client):
    page = client.get("/api/forecasters", params={"limit": 8}).json()
    assert page["total"] == 60
    sharp = {f"User{i}" for i in range(8)}
    assert len({f["username"] for f in page["items"]} & sharp) >= 7


def test_summary_and_reports(client):
    s = client.get("/api/summary").json()
    assert s["n_skilled"] + s["n_losing"] + s["n_unproven"] == s["n_forecasters"] == 60
    assert s["placebo_mean"] < 1.5
    assert s["analyst_available"] is False
    names = [x["strategy"] for x in client.get("/api/backtest").json()["strategies"]]
    assert names == ["skill", "profit", "roi", "win_rate", "volume"]
    assert set(client.get("/api/consensus").json()["brier"]) == {"market", "recalibrated", "skill"}


def test_filtering_sorting_and_paging(client):
    get = lambda **p: client.get("/api/forecasters", params=p).json()  # noqa: E731
    profits = [f["profit"] for f in get(sort="profit")["items"]]
    assert profits == sorted(profits, reverse=True)
    assert {f["verdict"] for f in get(verdict="skilled")["items"]} == {"skilled"}
    assert get(search="user12")["items"][0]["username"] == "User12"
    first, second = get(limit=30), get(limit=30, offset=30)
    assert not {f["username"] for f in first["items"]} & {f["username"] for f in second["items"]}


def test_forecaster_detail(client):
    who = client.get("/api/forecasters/user0").json()
    assert who["username"] == "User0"
    assert {d["domain"] for d in who["domains"]} == {"Politics", "Other"}
    assert sum(d["n_markets"] for d in who["domains"]) == who["n_markets"]
    assert who["timeline"][-1]["edge_to_date"] == pytest.approx(who["raw_edge"])


def test_open_market_detail_agrees_with_the_list(client):
    top = client.get("/api/markets").json()[0]
    detail = client.get(f"/api/markets/{top['market_id']}").json()
    assert detail["adjusted"] == top["adjusted"]
    assert len(detail["holders"]) == top["n_scored"]


@pytest.mark.parametrize(
    ("path", "status"),
    [
        ("/api/forecasters/nobody", 404),
        ("/api/markets/nothing", 404),
        ("/api/forecasters?sort=edge;drop", 422),
        ("/api/forecasters?limit=100000", 422),
    ],
)
def test_bad_requests(client, path, status):
    assert client.get(path).status_code == status


def test_search_text_is_data_not_sql(client):
    assert client.get("/api/forecasters", params={"search": "' OR 1=1 --"}).json()["total"] == 0


def test_unchanged_data_is_not_sent_twice(client):
    first = client.get("/api/summary")
    again = client.get("/api/summary", headers={"If-None-Match": first.headers["etag"]})
    assert (again.status_code, again.content) == (304, b"")


def test_ask_without_a_key_says_so(client):
    reply = client.post("/api/ask", json={"question": "who is best?"})
    assert reply.status_code == 503
    assert "OPENROUTER_API_KEY" in reply.json()["detail"]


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
