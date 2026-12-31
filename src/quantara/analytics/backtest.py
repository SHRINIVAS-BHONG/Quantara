"""Does the ranking predict anything? A walk-forward test against simpler rankings.

At each cutoff, forecasters are ranked using only markets already resolved. The top of each
ranking is then scored on bets placed after the cutoff. Nothing from the future is visible.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta

import numpy as np
import polars as pl
from numpy.typing import NDArray

from quantara.analytics.facts import user_market_facts
from quantara.analytics.skill import estimate

STRATEGIES = {
    "skill": "edge",
    "profit": "profit",
    "roi": "roi",
    "win_rate": "win_rate",
    "volume": "staked",
}
TOP_FRACTION = 0.10


@dataclass(frozen=True)
class Interval:
    value: float
    low: float
    high: float


@dataclass(frozen=True)
class StrategyResult:
    strategy: str
    edge: Interval
    minus_profit: Interval | None
    n_picks: int
    n_markets: int


@dataclass(frozen=True)
class BacktestResult:
    cutoffs: list[datetime]
    strategies: list[StrategyResult]
    everyone: Interval
    fold_edges: list[dict[str, float | str | None]]
    top_fraction: float


def cutoffs_between(start: datetime, end: datetime, step_days: int = 60) -> list[datetime]:
    """Cutoffs after a warm-up of history, leaving a full test window before the end."""
    out, at = [], start + timedelta(days=180)
    while at + timedelta(days=step_days) <= end:
        out.append(at)
        at += timedelta(days=step_days)
    return out


def _ratio_bootstrap(
    sums: NDArray[np.float64], counts: NDArray[np.float64], draws: NDArray[np.int64]
) -> NDArray[np.float64]:
    """Mean per pick in each resample; `draws` holds how often each market was drawn."""
    total = draws @ counts
    means = np.full(len(draws), np.nan)
    np.divide(draws @ sums, total, out=means, where=total > 0)
    return means


def _interval(value: float, samples: NDArray[np.float64]) -> Interval:
    low, high = np.nanpercentile(samples, [2.5, 97.5])
    return Interval(value, float(low), float(high))


def walk_forward(
    bets: pl.DataFrame,
    cutoffs: list[datetime],
    *,
    min_markets: int,
    step_days: int = 60,
    resamples: int = 2000,
    seed: int = 0,
) -> BacktestResult:
    picks: list[pl.DataFrame] = []
    for cutoff in cutoffs:
        scored, _ = estimate(
            user_market_facts(bets.filter(pl.col("resolved_at") < cutoff)), min_markets
        )
        end = cutoff + timedelta(days=step_days)
        test = user_market_facts(
            bets.filter(pl.col("created_at") >= cutoff, pl.col("created_at") < end)
        ).select("user_id", "market_id", "edge")
        # Rank only people who kept betting: following someone who left is not an option.
        eligible = scored.join(test, on="user_id", how="semi")
        top = max(1, round(eligible.height * TOP_FRACTION))
        groups = {
            name: eligible.sort(column, "user_id", descending=[True, False]).head(top)["user_id"]
            for name, column in STRATEGIES.items()
        } | {"everyone": eligible["user_id"]}
        for name, users in groups.items():
            chosen = test.filter(pl.col("user_id").is_in(users.implode()))
            picks.append(
                chosen.with_columns(pl.lit(name).alias("strategy"), pl.lit(cutoff).alias("cutoff"))
            )

    allpicks = pl.concat(picks)
    # Resample markets, not picks: people who bet on the same market win or lose together.
    markets = allpicks["market_id"].unique().sort()
    rng = np.random.default_rng(seed)
    draws = rng.multinomial(len(markets), np.full(len(markets), 1 / len(markets)), size=resamples)

    def summarise(name: str) -> tuple[Interval, NDArray[np.float64], pl.DataFrame]:
        mine = allpicks.filter(pl.col("strategy") == name)
        agg = (
            markets.to_frame()
            .join(
                mine.group_by("market_id").agg(pl.col("edge").sum(), pl.len().alias("n")),
                on="market_id", how="left", maintain_order="left",
            )
            .fill_null(0)
        )  # fmt: skip
        samples = _ratio_bootstrap(
            agg["edge"].to_numpy(), agg["n"].to_numpy().astype(np.float64), draws
        )
        value = mine["edge"].mean()
        assert isinstance(value, float)
        return _interval(value, samples), samples, mine

    profit, profit_samples, _ = summarise("profit")
    results = []
    for name in STRATEGIES:
        edge, samples, mine = summarise(name)
        versus = (
            None
            if name == "profit"
            else _interval(edge.value - profit.value, samples - profit_samples)
        )
        results.append(
            StrategyResult(name, edge, versus, mine.height, mine["market_id"].n_unique())
        )

    folds = (
        allpicks.group_by("cutoff", "strategy")
        .agg(pl.col("edge").mean())
        .pivot(on="strategy", index="cutoff", values="edge")
        .sort("cutoff")
        .with_columns(pl.col("cutoff").dt.strftime("%Y-%m-%d"))
    )
    return BacktestResult(
        cutoffs, results, summarise("everyone")[0], folds.to_dicts(), TOP_FRACTION
    )
