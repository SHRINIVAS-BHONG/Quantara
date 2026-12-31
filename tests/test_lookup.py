"""The table that connects a statement to a fund, on hand-made files."""

import gzip

import polars as pl

from quantara.analytics.lookup import build_lookup

HEADER = (
    "Scheme Code;Scheme Name;Plan;Option;ISIN Div Payout/ISIN Growth;"
    "ISIN Div Reinvestment;Net Asset Value;Date"
)


def write(folder, month, *rows):
    text = [HEADER, "Open Ended Schemes ( Equity Scheme - Large Cap Fund )", "A House", *rows]
    (folder / f"{month}.txt.gz").write_bytes(gzip.compress("\n".join(text).encode()))


def test_every_code_of_a_known_fund_is_listed_once(tmp_path):
    write(
        tmp_path, "2018-01",
        "1;Old Name;Regular Plan;Growth;INF000000011;;50;31-Jan-2018",
        "3;Star Fund;Regular Plan;IDCW;INF000000037;INF000000045;20;30-Jan-2018",
    )  # fmt: skip
    write(
        tmp_path, "2026-11",
        "1;Star Fund;Regular Plan;Growth;INF000000011;;150;30-Nov-2026",
        "2;Star Fund;Direct Plan;Growth;INF000000029;-;170;30-Nov-2026",
        "3;Star Fund;Regular Plan;IDCW;INF000000037;INF000000045;30;30-Nov-2026",
        "4;Star US Equity Fund;Regular Plan;Growth;INF000000052;;9;30-Nov-2026",
        "5;Another Fund;Regular Plan;Growth;INF000000060;;9;30-Nov-2026",
        "6;Star Fund;Direct Plan;IDCW;INF000000078;;9;30-Nov-2026",
        "7;Star Fund;Direct Plan;Bonus;INF000000078;;9;30-Nov-2026",
    )  # fmt: skip
    funds = pl.DataFrame(
        {"fund_id": [1, 4], "house": ["A House"] * 2, "name": ["Star Fund", "Star US Equity Fund"]}
    )
    table = build_lookup(tmp_path, "2026-11", funds, {})
    got = {r["isin"]: r for r in table.to_dicts()}
    # The fund changed its name since 2018, so its old price is found by code. A price from the day
    # before is not the one the law means, and a code used twice cannot be trusted.
    assert set(got) == {f"INF0000000{n}" for n in (11, 29, 37, 45, 52)}
    assert got["INF000000011"] | {"priced_on": ""} == {
        "isin": "INF000000011", "fund_id": 1, "plan": "regular", "option": "growth", "price": 150.0,
        "priced_on": "", "price_2018": 50.0, "taxed_as_equity": True,
    }  # fmt: skip
    assert got["INF000000029"]["plan"] == "direct"
    assert got["INF000000045"]["price_2018"] is None
    assert got["INF000000052"]["taxed_as_equity"] is False
