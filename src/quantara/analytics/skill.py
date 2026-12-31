"""Decides whether a fund's return over its index mix is skill or luck.

1. Average the monthly excess, with a standard error that allows for streaks (Newey-West).
2. Moderate the variance towards the population's, so a short calm run does not look certain.
3. Control the false discovery rate across every fund tested (Benjamini-Hochberg).
4. Check the whole procedure on histories from which all skill has been removed.
"""

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray
from scipy import stats

Array = NDArray[np.float64]

VARIANCE_PRIOR_DF = 10.0
LAGS = 3
FDR = 0.05
YEAR = 12


@dataclass(frozen=True)
class Estimates:
    """One entry per column of the input. Edges are per year, with 95% limits."""

    n_months: NDArray[np.int64]
    edge: Array
    low: Array
    high: Array
    t: Array
    q_ahead: Array
    q_behind: Array
    verdict: list[str]


def benjamini_hochberg(p: Array) -> Array:
    """Adjusted p-values (q-values), in the order given."""
    n = len(p)
    order = np.argsort(p)
    scaled = p[order] * n / np.arange(1, n + 1)
    q = np.empty(n)
    q[order] = np.minimum(np.minimum.accumulate(scaled[::-1])[::-1], 1.0)
    return q


def _mean_and_variance(excess: Array, lags: int) -> tuple[Array, Array, Array]:
    """Months, mean, and the variance of the mean with a Newey-West correction, per column."""
    present = np.isfinite(excess)
    n = present.sum(axis=0).astype(np.float64)
    filled = np.where(present, excess, 0.0)
    mean = filled.sum(axis=0) / n
    resid = np.where(present, excess - mean, 0.0)
    base = (resid**2).sum(axis=0)
    long_run = base.copy()
    for lag in range(1, lags + 1):
        weight = 1 - lag / (lags + 1)
        long_run += 2 * weight * (resid[lag:] * resid[:-lag]).sum(axis=0)
    # Negative autocorrelation can make a short history look implausibly precise.
    long_run = np.maximum(long_run, base)
    return n, mean, long_run / (n - 1)


def _t_statistics(excess: Array, lags: int = LAGS) -> tuple[Array, Array, Array, Array]:
    n, mean, per_month = _mean_and_variance(excess, lags)
    df = n - 1
    pooled = float(np.average(per_month, weights=df))
    moderated = (VARIANCE_PRIOR_DF * pooled + df * per_month) / (VARIANCE_PRIOR_DF + df)
    var = np.maximum(moderated / n, 1e-14)
    return n, mean, var, mean / np.sqrt(var)


def estimate(excess: Array, *, lags: int = LAGS) -> Estimates:
    """`excess` is months by funds, NaN where a fund has no return. No column may be empty."""
    n, mean, var, t = _t_statistics(excess, lags)
    df = n - 1 + VARIANCE_PRIOR_DF
    reach = stats.t.ppf(0.975, df) * np.sqrt(var)
    q_ahead = benjamini_hochberg(stats.t.sf(t, df))
    q_behind = benjamini_hochberg(stats.t.cdf(t, df))
    verdict = np.where(q_ahead < FDR, "ahead", np.where(q_behind < FDR, "behind", "unproven"))
    return Estimates(
        n.astype(np.int64),
        mean * YEAR,
        (mean - reach) * YEAR,
        (mean + reach) * YEAR,
        t,
        q_ahead,
        q_behind,
        verdict.tolist(),
    )


@dataclass(frozen=True)
class LuckTest:
    """What the same method finds when no manager has any skill."""

    ahead: list[int]
    behind: list[int]
    strong: list[int]  # Funds with t > 2, before the correction for testing many funds.


def luck_only(excess: Array, *, runs: int = 200, block: int = 3, seed: int = 0) -> LuckTest:
    """Removes each fund's average excess, then replays history in random three-month blocks.

    All funds are resampled over the same months, because managers who hold the same shares get
    lucky together, and that is what makes many false winners appear at once.
    """
    rng = np.random.default_rng(seed)
    skill_free = excess - np.nanmean(excess, axis=0)
    months, _ = excess.shape
    floor = np.isfinite(excess).sum(axis=0) / 2
    out = LuckTest([], [], [])
    for _ in range(runs):
        starts = rng.integers(0, months, size=months // block + 1)
        rows = ((starts[:, None] + np.arange(block)) % months).ravel()[:months]
        sample = skill_free[rows]
        sample = sample[:, np.isfinite(sample).sum(axis=0) >= np.maximum(floor, 12)]
        n, _, _, t = _t_statistics(sample)
        df = n - 1 + VARIANCE_PRIOR_DF
        out.ahead.append(int((benjamini_hochberg(stats.t.sf(t, df)) < FDR).sum()))
        out.behind.append(int((benjamini_hochberg(stats.t.cdf(t, df)) < FDR).sum()))
        out.strong.append(int((t > 2).sum()))
    return out
