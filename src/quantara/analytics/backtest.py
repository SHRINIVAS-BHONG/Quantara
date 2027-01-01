"""Does choosing funds by their past work? A walk-forward test on every fund that ever existed.

At the end of each year, funds are ranked inside their category using only earlier returns, exactly
as rating sites and apps do. The top fifth of each category is then held for twelve months. A fund
that closes during the year earns its category's average from then on, as if the money had moved to
a typical fund. Results are measured against picking at random from the same categories.
"""

from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray
from scipy import stats

from quantara.analytics.blend import fit_all
from quantara.analytics.skill import estimate

Array = NDArray[np.float64]

HISTORY = 36
HOLD = 12
MIN_PEERS = 10
TOP = 0.2
STRATEGIES = ("return_1y", "return_3y", "skill", "steady")


@dataclass(frozen=True)
class Interval:
    value: float
    low: float
    high: float


@dataclass(frozen=True)
class StrategyResult:
    strategy: str
    over_peers: Interval  # Next-year return minus the average fund in the same category.
    over_index: Interval  # Next-year return minus each fund's own index mix.
    years_won: int
    n_years: int
    n_picks: int


@dataclass(frozen=True)
class Persistence:
    """Where funds in the top quarter over three years stood in the three years after."""

    n: int
    top: float
    second: float
    third: float
    bottom: float
    closed: float


@dataclass(frozen=True)
class BacktestResult:
    years: list[str]
    strategies: list[StrategyResult]
    everyone_over_index: Interval
    by_year: list[dict[str, float | str]]
    persistence: Persistence
    n_funds: int
    n_closed: int
    survivor_bias: Interval  # How much better the past looks if closed funds are left out.


def _compound(returns: Array) -> Array:
    return np.asarray(np.prod(1 + returns, axis=0) - 1, dtype=np.float64)


def _hold(future: Array, group: NDArray[np.str_]) -> Array:
    """Return over the holding period, replacing months after a closure with the peer average."""
    filled = future.copy()
    for g in np.unique(group):
        columns = np.flatnonzero(group == g)
        block = filled[:, columns]
        alive = np.isfinite(block).sum(axis=1)
        everyone = np.nansum(future, axis=1) / np.maximum(np.isfinite(future).sum(axis=1), 1)
        peers = np.where(alive > 0, np.nansum(block, axis=1) / np.maximum(alive, 1), everyone)
        filled[:, columns] = np.where(np.isfinite(block), block, peers[:, None])
    return _compound(filled)


def _year_interval(yearly: Sequence[float], tested: int = 1) -> Interval:
    """Years are the independent unit: funds in one year share one market.

    There are few of them, so this uses Student's t, where resampling gives ranges that are too
    narrow. When several strategies are `tested` side by side, the ranges are widened so that all
    of them hold together 95% of the time. Otherwise trying more strategies would find a winner.
    """
    values = np.asarray(yearly, dtype=np.float64)
    mean = float(values.mean())
    if len(values) < 2:
        return Interval(mean, float("-inf"), float("inf"))
    error = values.std(ddof=1) / np.sqrt(len(values))
    reach = float(stats.t.ppf(1 - 0.025 / tested, len(values) - 1) * error)
    return Interval(mean, mean - reach, mean + reach)


def walk_forward(
    returns: Array, group: NDArray[np.str_], passive: Array, months: Sequence[str]
) -> BacktestResult:
    """`returns` is months by funds and must include funds that have closed."""
    peers: dict[str, list[float]] = {s: [] for s in STRATEGIES}
    index: dict[str, list[float]] = {s: [] for s in (*STRATEGIES, "everyone")}
    picks = dict.fromkeys(STRATEGIES, 0)
    years: list[str] = []
    seen: set[int] = set()
    still_open = np.isfinite(returns[-1])
    flattery: list[float] = []

    for t in range(HISTORY, len(months) - HOLD + 1):
        if not months[t - 1].endswith("-12"):
            continue
        past, future = returns[t - HISTORY : t], returns[t : t + HOLD]
        eligible = np.isfinite(past).all(axis=0)
        for g in np.unique(group):
            if (eligible & (group == g)).sum() < MIN_PEERS:
                eligible &= group != g
        ids = np.flatnonzero(eligible)
        # Only index funds that could have been bought at the time.
        bought = np.isfinite(passive[t - HISTORY : t + HOLD]).all(axis=0)
        if not len(ids) or not bought.any():
            continue
        market = passive[:, bought]
        past, future, g_now = past[:, ids], future[:, ids], group[ids]
        weights, excess, _ = fit_all(past, market[t - HISTORY : t], HISTORY)
        scores: dict[str, Array] = {
            "return_1y": _compound(past[-12:]),
            "return_3y": _compound(past),
            "skill": estimate(excess).t,
            "steady": -past.std(axis=0),
        }
        held = _hold(future, g_now)
        mix = _compound(market[t : t + HOLD] @ weights.T)
        peer_mean = np.zeros(len(ids))
        for g in np.unique(g_now):
            peer_mean[g_now == g] = held[g_now == g].mean()

        years.append(months[t][:4])
        seen.update(ids.tolist())
        index["everyone"].append(float((held - mix).mean()))
        flattery.append(float(held[still_open[ids]].mean() - held.mean()))
        for name, score in scores.items():
            chosen = np.zeros(len(ids), dtype=bool)
            for g in np.unique(g_now):
                members = np.flatnonzero(g_now == g)
                k = max(1, round(len(members) * TOP))
                chosen[members[np.argsort(-score[members], kind="stable")[:k]]] = True
            peers[name].append(float((held - peer_mean)[chosen].mean()))
            index[name].append(float((held - mix)[chosen].mean()))
            picks[name] += int(chosen.sum())

    if not years:
        raise RuntimeError("Not enough history to test anything. Ingest a longer period.")
    return BacktestResult(
        years,
        [
            StrategyResult(
                s,
                _year_interval(peers[s], len(STRATEGIES)),
                _year_interval(index[s], len(STRATEGIES)),
                sum(v > 0 for v in peers[s]),
                len(years),
                picks[s],
            )
            for s in STRATEGIES
        ],
        _year_interval(index["everyone"]),
        [{"year": y} | {s: peers[s][i] for s in STRATEGIES} for i, y in enumerate(years)],
        _persistence(returns, group, months),
        len(seen),
        sum(not still_open[i] for i in seen),
        _year_interval(flattery),
    )


def _persistence(returns: Array, group: NDArray[np.str_], months: Sequence[str]) -> Persistence:
    """Uses back-to-back three-year periods, so no return is counted twice as an outcome."""
    outcome: list[int] = []
    starts = [
        t
        for t in range(HISTORY, len(months) - HISTORY + 1)
        if months[t - 1].endswith("-12") and (len(months) - t) // 12 % 3 == 0
    ]
    for t in starts:
        past, future = returns[t - HISTORY : t], returns[t : t + HISTORY]
        eligible = np.isfinite(past).all(axis=0)
        for g in np.unique(group):
            members = np.flatnonzero(eligible & (group == g))
            if len(members) < MIN_PEERS:
                continue
            before = _compound(past[:, members])
            winners = np.argsort(-before, kind="stable")[: max(1, round(len(members) / 4))]
            alive = np.isfinite(future[:, members]).all(axis=0)
            after = _compound(future[:, members[alive]])
            rank = np.full(len(members), -1)
            order = np.argsort(np.argsort(-after, kind="stable"), kind="stable")
            rank[alive] = np.minimum(order * 4 // max(len(after), 1), 3)
            outcome += rank[winners].tolist()
    found = np.asarray(outcome)
    share = [float((found == k).mean()) if len(found) else float("nan") for k in (0, 1, 2, 3, -1)]
    return Persistence(len(found), *share)
