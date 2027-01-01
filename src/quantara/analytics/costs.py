"""What a distributor's commission costs, measured rather than quoted.

A fund's Regular and Direct plans hold the same shares under the same manager. The only difference
is the commission paid out of the Regular plan, so the gap in their returns is its true cost.
"""

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray
from scipy import stats

Array = NDArray[np.float64]

RECENT = 36


def annual_gap(direct: Array, regular: Array, recent: int = RECENT) -> Array:
    """Yearly cost of the Regular plan over the latest months, per fund (columns)."""
    d, r = direct[-recent:], regular[-recent:]
    both = np.isfinite(d) & np.isfinite(r)
    n = both.sum(axis=0)
    ratio = np.where(both, np.log1p(np.where(both, d, 0)) - np.log1p(np.where(both, r, 0)), 0.0)
    with np.errstate(invalid="ignore", divide="ignore"):
        yearly = np.expm1(ratio.sum(axis=0) / n * 12)
    return np.asarray(np.where(n >= 12, yearly, np.nan), dtype=np.float64)


@dataclass(frozen=True)
class Steadiness:
    """How well a fund's commission three years ago told what it charged since."""

    n_funds: int
    before: float  # The typical fund's commission then.
    after: float
    typical_miss: float  # Half of the funds changed by less than this.
    large_miss: float  # Nine funds in ten changed by less than this.
    correlation: float


def steadiness(direct: Array, regular: Array, recent: int = RECENT) -> Steadiness:
    """A plan made today relies on commission staying as it is, so that is tested on the past."""
    then = annual_gap(direct[:-recent], regular[:-recent], recent)
    now = annual_gap(direct, regular, recent)
    both = np.isfinite(then) & np.isfinite(now)
    if both.sum() < 3:
        raise RuntimeError("Not enough history to test whether commission is steady.")
    then, now = then[both], now[both]
    miss = np.abs(now - then)
    return Steadiness(
        int(both.sum()),
        float(np.median(then)),
        float(np.median(now)),
        float(np.median(miss)),
        float(np.quantile(miss, 0.9)),
        float(stats.spearmanr(then, now).statistic),
    )


def sip_value(monthly: float, yearly_return: float, years: int) -> float:
    """Value of a fixed monthly investment, made at the start of each month."""
    rate = float((1 + yearly_return) ** (1 / 12) - 1)
    months = years * 12
    if abs(rate) < 1e-12:
        return monthly * months
    return float(monthly * ((1 + rate) ** months - 1) / rate * (1 + rate))
