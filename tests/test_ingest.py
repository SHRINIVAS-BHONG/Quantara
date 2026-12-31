import gzip
from datetime import date

import httpx
import pytest

from quantara.config import Settings
from quantara.ingest import pipeline
from quantara.ingest.amfi import SourceFormatError, month_window, parse_history
from quantara.ingest.client import ApiClient
from synthetic import HEADER, Industry

SAMPLE = f"""{HEADER}

Open Ended Schemes ( Equity Scheme - Large & Mid Cap Fund )

First Mutual Fund
1;Some  Fund;Direct Plan;Growth;INF1;-;1,010.5000;29-Apr-2025
1;Some  Fund;Direct Plan;Growth;INF1;-;1,020.5000;30-Apr-2025
2;No Price Fund;Regular Plan;Growth;-;-;N.A.;30-Apr-2025
3;Zero Fund;Regular Plan;Growth;-;-;0.0000;30-Apr-2025

Second Mutual Fund
4;Other Fund;;;-;-;12.5;28-Apr-2025

Close Ended Schemes ( Income )

First Mutual Fund
5;Fixed Term;;;-;-;10;30-Apr-2025
"""


def test_parses_sections_houses_and_the_latest_price():
    rows = {r.code: r for r in parse_history(SAMPLE)}
    assert sorted(rows) == [1, 4, 5]
    assert (rows[1].nav, rows[1].on, rows[1].name) == (1020.5, date(2025, 4, 30), "Some Fund")
    assert (rows[1].category, rows[1].house) == (
        "Equity Scheme - Large & Mid Cap Fund", "First Mutual Fund",
    )  # fmt: skip
    assert (rows[4].house, rows[5].structure) == ("Second Mutual Fund", "Close Ended")


@pytest.mark.parametrize("text", ["", "<html>Service unavailable</html>", f"{HEADER}\n1;2;3\n" * 3])
def test_refuses_a_file_it_does_not_understand(text):
    with pytest.raises(SourceFormatError):
        parse_history(text)


def test_only_months_that_have_ended_are_fetched():
    first = date(2024, 1, 1)
    assert pipeline.complete_months(first, date(2024, 2, 29)) == [first]
    assert pipeline.complete_months(first, date(2024, 3, 1)) == [first, date(2024, 2, 1)]
    assert month_window(date(2024, 2, 1)) == (date(2024, 2, 25), date(2024, 2, 29))


@pytest.fixture
def source(monkeypatch):
    """Stands in for both servers. `source.broken` lists months that answer with an error page."""
    industry = Industry()
    by_end = {month_window(m)[1].strftime("%d-%b-%Y"): i for i, m in enumerate(industry.months)}

    class Source:
        def __init__(self) -> None:
            self.broken: set[str] = set()
            self.asked: list[str] = []

        def __call__(self, request: httpx.Request) -> httpx.Response:
            if request.url.path == "/mf":
                return httpx.Response(200, json=[{"schemeCode": 1, "schemeName": "A"}] * 600)
            day = request.url.params["todt"]
            self.asked.append(day)
            if day in self.broken:
                return httpx.Response(200, text="<html>Sorry</html>")
            return httpx.Response(200, text=industry.file(by_end[day]))

    handler = Source()

    def client(base_url, **_):
        return ApiClient(base_url, per_minute=10**6, transport=httpx.MockTransport(handler))

    monkeypatch.setattr(pipeline, "ApiClient", client)
    monkeypatch.setattr(pipeline, "MIN_PLANS", 50)
    return handler


async def test_a_failed_month_is_not_stored_and_the_next_run_fetches_only_that(source, tmp_path):
    settings = Settings(QUANTARA_DATA_DIR=tmp_path, QUANTARA_SINCE="2018-01-01", _env_file=None)
    today = date(2018, 7, 1)
    source.broken = {"31-Mar-2018"}
    with pytest.raises(RuntimeError, match="1 months"):
        await pipeline.run(settings, today)
    stored = sorted(p.name for p in settings.nav_dir.iterdir())
    assert stored == [f"2018-0{m}.txt.gz" for m in (1, 2, 4, 5, 6)]

    source.broken, source.asked = set(), []
    assert (await pipeline.run(settings, today))["fetched"] == 1
    assert source.asked == ["31-Mar-2018"]
    text = gzip.decompress((settings.nav_dir / "2018-03.txt.gz").read_bytes()).decode()
    assert text.startswith(HEADER)


async def test_client_retries_then_succeeds_and_gives_up_on_permanent_errors():
    codes = iter([503, 429, 200, 404])
    transport = httpx.MockTransport(lambda _: httpx.Response(next(codes), text="ok"))
    async with ApiClient(
        "https://x.test", per_minute=10**6, backoff=0.001, transport=transport
    ) as api:
        api._limiter.pause = lambda _: None
        assert (await api.get("/a")).text == "ok"
        assert api.requests == 3
        with pytest.raises(httpx.HTTPStatusError):
            await api.get("/b")
        assert api.requests == 4
