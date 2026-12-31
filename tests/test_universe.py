import polars as pl
import pytest

from quantara.analytics.universe import (
    OLD_EQUITY,
    PASSIVE,
    SECTOR,
    build_universe,
    group_of,
    monthly_returns,
    option_of,
    plan_of,
)


@pytest.mark.parametrize(
    ("option", "name", "full", "expected"),
    [
        ("Growth Option", "A Fund", "", "growth"),
        ("Cumulative", "A Fund", "", "growth"),
        ("Bonus Option", "A Fund", "", "payout"),
        ("Payout of Income Distribution cum capital withdrawal option", "A Fund", "", "payout"),
        ("", "Sahara Growth Fund", "Sahara Growth Fund-Dividend", "payout"),
        ("", "Sahara Growth Fund", "Sahara Growth Fund-Growth", "growth"),
        ("", "UTI - Healthcare Fund", "UTI Software Fund-Income Option", "payout"),
        ("", "Franklin FMCG Fund - Growth", "Franklin FMCG Fund - Growth", "growth"),
        ("", "Kotak MNC", "Kotak MNC", None),
    ],
)
def test_option_is_read_from_the_label_or_the_full_name(option, name, full, expected):
    assert option_of(option, name, full) == expected


def test_plans_are_told_apart():
    assert plan_of("Direct Plan", "A Fund", "A Fund - Direct - Growth") == "direct"
    assert plan_of("", "A Fund", "A Fund - Direct Plan - Growth") == "direct"
    assert plan_of("", "A Fund", "A Fund - Institutional Plan - Growth") == "special"
    assert plan_of("Regular Plan", "A Fund", "A Fund - Growth") == "regular"


@pytest.mark.parametrize(
    ("category", "name", "expected"),
    [
        ("Equity Scheme - Large & Mid Cap Fund", "A", "Large & mid cap"),
        ("Equity Schemes - ELSS- Tax Saver Fund", "A", "ELSS tax saver"),
        ("Equity Scheme - Sectoral/ Thematic", "A", SECTOR),
        ("Growth", "Old Opportunities Fund", OLD_EQUITY),
        ("Growth", "Old Pharma Fund", SECTOR),
        ("Growth", "Old Nifty Plan", PASSIVE),
        ("Index Funds - Debt Funds", "A", None),
        ("Hybrid Scheme - Arbitrage Fund", "A", None),
    ],
)
def test_groups(category, name, expected):
    assert group_of(category, name) == expected


def test_a_gap_in_prices_is_never_turned_into_a_return():
    prices = pl.DataFrame(
        {"code": [1] * 4, "month": ["2010-12", "2011-01", "2021-04", "2021-05"],
         "nav": [10.0, 11.0, 50.0, 55.0]}
    )  # fmt: skip
    found = monthly_returns(prices)
    assert found["month"].to_list() == ["2011-01", "2021-05"]
    assert found["ret"].to_list() == pytest.approx([0.1, 0.1])


def test_a_missing_month_stops_the_build():
    row = {"code": 1, "name": "A", "plan": "", "option": "", "category": "Growth", "house": "H",
           "nav": 10.0}  # fmt: skip
    prices = pl.DataFrame([row | {"month": m} for m in ("2020-01", "2020-02", "2020-04")])
    with pytest.raises(RuntimeError, match="1 months of prices are missing"):
        build_universe(prices, {})
