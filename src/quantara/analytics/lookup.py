"""Connects a line on an investor's statement to a fund, its commission and its official prices.

Statements identify each plan by its ISIN. Every plan of an open equity fund is listed here, payout
plans included, because its owner pays the same commission.
"""

import gzip
import re
from collections.abc import Mapping
from datetime import date
from pathlib import Path

import polars as pl

from quantara.analytics.universe import option_of, plan_of
from quantara.ingest.amfi import NavRow, parse_history

# Units bought before February 2018 may use that January's last price as their cost for tax.
REVALUED = date(2018, 1, 31)
# A fund that mostly holds foreign shares is not taxed as an equity fund.
_ABROAD = re.compile(
    r"\b(us|asian?|china|japan|taiwan|europe|global|world|international|overseas)\b", re.IGNORECASE
)
SCHEMA = {
    "isin": pl.String, "fund_id": pl.Int64, "plan": pl.String, "option": pl.String,
    "price": pl.Float64, "priced_on": pl.String, "price_2018": pl.Float64,
    "taxed_as_equity": pl.Boolean,
}  # fmt: skip


def _rows(directory: Path, month: str) -> list[NavRow]:
    path = directory / f"{month}.txt.gz"
    if not path.exists():
        return []
    return parse_history(gzip.decompress(path.read_bytes()).decode("utf-8"))


def build_lookup(
    directory: Path, latest: str, funds: pl.DataFrame, names: Mapping[int, str]
) -> pl.DataFrame:
    """One row per ISIN on sale or on hold today."""
    known = {(house, name): i for house, name, i in funds.select("house", "name", "fund_id").rows()}
    then = {r.code: r.nav for r in _rows(directory, f"{REVALUED:%Y-%m}") if r.on == REVALUED}
    out = []
    for r in _rows(directory, latest):
        fund_id = known.get((r.house, r.name))
        full = names.get(r.code, r.name)
        kind = plan_of(r.plan, r.name, full)
        if fund_id is None or kind == "special":
            continue
        option = option_of(r.option, r.name, full)
        equity = not _ABROAD.search(r.name)
        out += [
            (isin, fund_id, kind, option, r.nav, r.on.isoformat(), then.get(r.code), equity)
            for isin in r.isins
        ]
    return pl.DataFrame(out, schema=SCHEMA, orient="row").unique("isin", keep="none").sort("isin")
