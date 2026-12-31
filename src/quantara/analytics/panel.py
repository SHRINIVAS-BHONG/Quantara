"""Month-by-fund matrices, and the index funds that stand in for simply buying the market."""

from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np
import polars as pl
from numpy.typing import NDArray

Array = NDArray[np.float64]


@dataclass(frozen=True)
class Yardstick:
    label: str
    codes: tuple[int, ...]  # In order of preference. The first with a price that month is used.


# Real funds anyone could have bought, not theoretical indices, so their own costs are included.
# Direct plans come first; the older Regular plan covers the years before Direct plans existed.
NIFTY_50 = Yardstick("Nifty 50", (120716, 100822))
NEXT_50 = Yardstick("Nifty Next 50", (120684, 112957))
MIDCAP = Yardstick("Nifty Midcap 100", (114456,))
SMALLCAP = Yardstick("Nifty Smallcap 250", (147623,))
# Two funds, because each has a month where it changed the size of its units.
CASH = Yardstick("Cash", (119091, 120304, 100868, 102012))
YARDSTICKS = (NIFTY_50, NEXT_50, MIDCAP, SMALLCAP, CASH)


def wide(returns: pl.DataFrame, codes: Sequence[int | None], months: Sequence[str]) -> Array:
    """Months by codes. Missing plans and missing months are NaN."""
    row = {m: i for i, m in enumerate(months)}
    columns: dict[int, list[int]] = {}
    for j, code in enumerate(codes):
        if code is not None:
            columns.setdefault(code, []).append(j)
    out = np.full((len(months), len(codes)), np.nan)
    wanted = returns.filter(pl.col("code").is_in(list(columns)), pl.col("month").is_in(list(row)))
    for code, month, value in wanted.select("code", "month", "ret").iter_rows():
        out[row[month], columns[code]] = value
    return out


def passive_returns(returns: pl.DataFrame, months: Sequence[str]) -> Array:
    """Months by yardsticks, each stitched from its preferred plans."""
    series = []
    for yardstick in YARDSTICKS:
        options = wide(returns, yardstick.codes, months)
        stitched = options[:, 0]
        for k in range(1, options.shape[1]):
            stitched = np.where(np.isfinite(stitched), stitched, options[:, k])
        series.append(stitched)
    return np.column_stack(series)
