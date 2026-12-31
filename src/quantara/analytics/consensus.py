"""Can proven forecasters improve on the market price itself?

On a fixed calendar grid we record each open market's price and which side skilled people held.
A logistic model learns how far to move the price, and is scored on later markets. The comparison
that matters is against `recalibrated`: the same model without the skill signal. Beating the raw
price alone could just mean the price was miscalibrated.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta

import numpy as np
import polars as pl
from numpy.typing import NDArray

from quantara.analytics.backtest import Interval
from quantara.analytics.facts import user_market_facts
from quantara.analytics.skill import estimate

Array = NDArray[np.float64]
GRID_DAYS = 15


def logit(p: Array) -> Array:
    clipped = np.clip(p, 0.01, 0.99)
    return np.asarray(np.log(clipped / (1 - clipped)))


def fit_logistic(x: Array, y: Array, *, prior: Array, ridge: float = 1.0) -> Array:
    """Newton's method, with coefficients pulled weakly towards `prior`."""
    beta = prior.copy()
    for _ in range(50):
        p = 1 / (1 + np.exp(-x @ beta))
        gradient = x.T @ (y - p) - ridge * (beta - prior)
        hessian = (x * (p * (1 - p))[:, None]).T @ x + ridge * np.eye(x.shape[1])
        step = np.linalg.solve(hessian, gradient)
        beta = beta + step
        if np.abs(step).max() < 1e-8:
            break
    return beta


def predict(x: Array, beta: Array) -> Array:
    return np.asarray(1 / (1 + np.exp(-x @ beta)))


def signal(bets: pl.DataFrame, scores: pl.DataFrame) -> pl.DataFrame:
    """Per market: the skill-weighted balance of who holds YES and who holds NO.

    Each person counts by estimated edge, not by stake, so wealth buys no influence. Dividing by
    the root of the head count keeps crowded markets on the same scale as quiet ones.
    """
    return (
        bets.lazy()
        .sort("created_at")
        .group_by("market_id", "user_id", maintain_order=True)
        .agg(pl.col("yes_shares").sum())
        .filter(pl.col("yes_shares").abs() > 1)
        .join(scores.lazy().select("user_id", "edge"), on="user_id")
        .group_by("market_id")
        .agg(
            ((pl.col("yes_shares").sign() * pl.col("edge")).sum() * 100 / pl.len().sqrt()).alias(
                "signal"
            ),
            pl.len().alias("n_scored"),
        )
        .collect()
    )


def build_panel(
    bets: pl.DataFrame, start: datetime, end: datetime, min_markets: int
) -> pl.DataFrame:
    """Rows of (snapshot date, market, price then, signal then, eventual outcome)."""
    settled = bets.filter(pl.col("settled"))
    rows, at = [], start
    while at < end:
        scores, _ = estimate(
            user_market_facts(settled.filter(pl.col("resolved_at") < at)), min_markets
        )
        live = settled.filter(pl.col("created_at") < at, pl.col("resolved_at") > at)
        if scores.height and live.height:
            price = (
                live.sort("created_at")
                .group_by("market_id")
                .agg(
                    pl.col("prob_after").last().alias("price"), pl.col("yes", "resolved_at").last()
                )
            )
            rows.append(
                price.join(signal(live, scores), on="market_id").with_columns(
                    pl.lit(at).alias("at")
                )
            )
        at += timedelta(days=GRID_DAYS)
    return pl.concat(rows).sort("at", "market_id")


def _design(panel: pl.DataFrame) -> Array:
    price = logit(panel["price"].to_numpy())
    return np.column_stack([np.ones(len(price)), price, panel["signal"].to_numpy()])


PRIOR = np.array([0.0, 1.0, 0.0])  # Trust the market price until the data argues otherwise.


@dataclass(frozen=True)
class ConsensusResult:
    n_predictions: int
    n_markets: int
    brier: dict[str, float]
    # Brier improvement of the skill model over each baseline; above zero is better.
    gain_vs_market: Interval
    gain_vs_recalibrated: Interval
    coefficients: list[float]
    calibration: list[dict[str, float]]


def fit_final(panel: pl.DataFrame) -> Array:
    return fit_logistic(_design(panel), panel["yes"].to_numpy().astype(float), prior=PRIOR)


def apply(prices: Array, signals: Array, beta: Array) -> Array:
    return predict(np.column_stack([np.ones(len(prices)), logit(prices), signals]), beta)


def evaluate(
    panel: pl.DataFrame, *, min_train: int = 300, resamples: int = 2000, seed: int = 0
) -> ConsensusResult:
    parts = []
    for (at,), block in panel.group_by("at", maintain_order=True):
        train = panel.filter(pl.col("resolved_at") < at)  # Outcomes known on that date only.
        if train.height < min_train:
            continue
        x, y = _design(train), train["yes"].to_numpy().astype(float)
        full = fit_logistic(x, y, prior=PRIOR)
        plain = fit_logistic(x[:, :2], y, prior=PRIOR[:2])
        x_new = _design(block)
        parts.append(
            block.with_columns(
                pl.Series("skill", predict(x_new, full)),
                pl.Series("recalibrated", predict(x_new[:, :2], plain)),
            )
        )
    if not parts:
        raise ValueError("not enough resolved history to evaluate the consensus model")
    scored = pl.concat(parts)
    outcome = pl.col("yes").cast(pl.Float64)
    scored = scored.with_columns(
        ((pl.col("price") - outcome) ** 2).alias("b_market"),
        ((pl.col("recalibrated") - outcome) ** 2).alias("b_recalibrated"),
        ((pl.col("skill") - outcome) ** 2).alias("b_skill"),
    )
    by_market = scored.group_by("market_id", maintain_order=True).agg(
        pl.col("b_market", "b_recalibrated", "b_skill").sum(), pl.len().alias("n")
    )
    m = by_market.height
    draws = np.random.default_rng(seed).multinomial(m, np.full(m, 1 / m), size=resamples)
    counts = draws @ by_market["n"].to_numpy()

    def gain(baseline: str) -> Interval:
        diff = (by_market[baseline] - by_market["b_skill"]).to_numpy()
        samples = (draws @ diff) / counts
        low, high = np.percentile(samples, [2.5, 97.5])
        return Interval(float(diff.sum() / scored.height), float(low), float(high))

    calibration = (
        scored.with_columns((pl.col("price") * 10).floor().clip(0, 9).alias("bin"))
        .group_by("bin")
        .agg(
            pl.col("price").mean(),
            pl.col("yes").cast(pl.Float64).mean().alias("observed"),
            pl.len().alias("n"),
        )
        .sort("bin")
        .drop("bin")
    )
    return ConsensusResult(
        scored.height,
        m,
        {
            name: float(scored[f"b_{name}"].to_numpy().mean())
            for name in ("market", "recalibrated", "skill")
        },
        gain("b_market"),
        gain("b_recalibrated"),
        fit_final(panel).tolist(),
        calibration.to_dicts(),
    )
