"""The fair yardstick: which mix of index funds behaves like this fund?

Comparing a mid-cap fund with the Nifty 50 measures the mid-cap market, not the manager. So each
fund is matched to the long-only mix of index funds and cash that tracks it most closely (Sharpe's
returns-based style analysis). What is left over is the part only the manager can explain.
"""

import itertools

import numpy as np
from numpy.typing import NDArray
from scipy.optimize import nnls

Array = NDArray[np.float64]


def fit_weights(fund: Array, passive: Array) -> Array:
    """Long-only weights summing to one that minimise tracking variance.

    Both sides are demeaned, so a manager's steady outperformance cannot be absorbed by tilting the
    mix towards whichever index did best.
    """
    x = passive - passive.mean(axis=0)
    y = fund - fund.mean()
    must_sum = 1e3 * float(np.abs(x).max() or 1.0)
    weights, _ = nnls(np.vstack([x, np.full(x.shape[1], must_sum)]), np.append(y, must_sum))
    return np.asarray(weights / weights.sum(), dtype=np.float64)


def fit_eras(funds: Array, passive: Array, min_months: int) -> tuple[Array, Array, Array]:
    """Like `fit_all`, but uses each index fund from the month it became available.

    History is cut where the set of index funds changes, and each part is matched to what an
    investor could have bought at the time. Weights and R-squared are those of the latest part.
    """
    available = np.isfinite(passive)
    cuts = [0, *(np.flatnonzero((available[1:] != available[:-1]).any(axis=1)) + 1), len(passive)]
    n, k = funds.shape[1], passive.shape[1]
    weights, excess, r2 = np.full((n, k), np.nan), np.full_like(funds, np.nan), np.full(n, np.nan)
    for start, end in itertools.pairwise(cuts):
        columns = np.flatnonzero(available[start])
        if end - start < min_months or not len(columns):
            continue
        w, e, fit = fit_all(funds[start:end], passive[start:end][:, columns], min_months)
        excess[start:end] = e
        found = np.isfinite(fit)
        weights[found] = 0.0
        for source, column in enumerate(columns):
            weights[found, column] = w[found, source]
        r2[found] = fit[found]
    return weights, excess, r2


def fit_all(funds: Array, passive: Array, min_months: int) -> tuple[Array, Array, Array]:
    """Weights (n x k), monthly excess over the mix (t x n) and R-squared, for each column of funds.

    Months where the fund or any index has no return are left out. Funds with too few are NaN.
    """
    n = funds.shape[1]
    weights = np.full((n, passive.shape[1]), np.nan)
    excess = np.full_like(funds, np.nan)
    r2 = np.full(n, np.nan)
    usable = np.isfinite(passive).all(axis=1)
    for i in range(n):
        rows = usable & np.isfinite(funds[:, i])
        if rows.sum() < min_months:
            continue
        weights[i] = fit_weights(funds[rows, i], passive[rows])
        excess[rows, i] = funds[rows, i] - passive[rows] @ weights[i]
        r2[i] = 1 - excess[rows, i].var() / funds[rows, i].var()
    return weights, excess, r2
