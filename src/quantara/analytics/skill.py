"""Estimates each forecaster's true edge and how sure we can be that it is not luck.

1. Average the edge over markets, one vote per market.
2. Cluster the standard error by resolution day: markets settled by the same event are not
   independent evidence.
3. Moderate the variance towards the population's, so a short lucky run with little spread does
   not look certain.
4. Shrink each average towards the population mean (empirical Bayes, Paule-Mandel).
5. Control the false discovery rate across everyone tested (Benjamini-Hochberg).
"""

from dataclasses import dataclass

import numpy as np
import polars as pl
from numpy.typing import NDArray
from scipy import stats

Array = NDArray[np.float64]

VARIANCE_PRIOR_DF = 10.0
MIN_CLUSTERS = 8
FDR = 0.05


@dataclass(frozen=True)
class Population:
    """The fitted prior: how edge is distributed across forecasters."""

    mean: float
    sd: float
    n_forecasters: int


def benjamini_hochberg(p: Array) -> Array:
    """Adjusted p-values (q-values), in the order given."""
    n = len(p)
    order = np.argsort(p)
    scaled = p[order] * n / np.arange(1, n + 1)
    q = np.empty(n)
    q[order] = np.minimum(np.minimum.accumulate(scaled[::-1])[::-1], 1.0)
    return q


def fit_prior(mean: Array, var: Array) -> tuple[float, float]:
    """Paule-Mandel: the between-forecaster variance at which the spread is fully explained."""

    def centre(tau2: float) -> float:
        return float(np.average(mean, weights=1 / (var + tau2)))

    def excess(tau2: float) -> float:
        q = np.sum((mean - centre(tau2)) ** 2 / (var + tau2))
        return float(q) - (len(mean) - 1)

    if len(mean) < 2 or excess(0.0) <= 0:
        return centre(0.0), 0.0
    low, high = 0.0, float(np.var(mean)) + 1e-9
    while excess(high) > 0:
        high *= 2
    for _ in range(60):
        mid = (low + high) / 2
        low, high = (mid, high) if excess(mid) > 0 else (low, mid)
    return centre(high), high


def _per_user(facts: pl.DataFrame, min_markets: int) -> pl.DataFrame:
    mean = pl.col("edge").mean().over("user_id")
    return (
        facts.lazy()
        .with_columns((pl.col("edge") - mean).alias("resid"), pl.col("resolved_at").dt.date())
        .group_by("user_id", "resolved_at")
        .agg(
            pl.col("resid", "edge", "pnl", "stake", "api_share", "n_bets").sum(),
            pl.len().alias("n"),
            (pl.col("pnl") > 0).sum().alias("wins"),
        )
        .group_by("user_id")
        .agg(
            pl.col("n").sum().alias("n_markets"),
            pl.len().alias("n_clusters"),
            pl.col("n_bets").sum(),
            (pl.col("edge").sum() / pl.col("n").sum()).alias("raw_edge"),
            (pl.col("resid") ** 2).sum().alias("ss"),
            pl.col("pnl").sum().alias("profit"),
            pl.col("stake").sum().alias("staked"),
            (pl.col("wins").sum() / pl.col("n").sum()).alias("win_rate"),
            (pl.col("api_share").sum() / pl.col("n").sum()).alias("api_share"),
        )
        .filter(pl.col("n_markets") >= min_markets, pl.col("n_clusters") >= MIN_CLUSTERS)
        .with_columns((pl.col("profit") / pl.col("staked")).alias("roi"))
        .sort("user_id")
        .collect()
    )


def estimate(facts: pl.DataFrame, min_markets: int) -> tuple[pl.DataFrame, Population]:
    users = _per_user(facts, min_markets)
    if users.height == 0:
        empty = [pl.lit(None, pl.Float64).alias(c) for c in _FLOATS]
        verdict = pl.lit(None, pl.String).alias("verdict")
        return users.drop("ss").with_columns(*empty, verdict), Population(0.0, 0.0, 0)

    n = users["n_markets"].to_numpy().astype(np.float64)
    k = users["n_clusters"].to_numpy().astype(np.float64)
    raw = users["raw_edge"].to_numpy().astype(np.float64)

    # Variance per market, inflated by however much same-day markets moved together.
    per_market = users["ss"].to_numpy() / n * k / (k - 1)
    df = k - 1
    pooled = float(np.average(per_market, weights=df))
    moderated = (VARIANCE_PRIOR_DF * pooled + df * per_market) / (VARIANCE_PRIOR_DF + df)
    var = np.maximum(moderated / n, 1e-12)
    se = np.sqrt(var)

    mu, tau2 = fit_prior(raw, var)
    if tau2 > 0:
        post_var = 1 / (1 / var + 1 / tau2)
        post = post_var * (raw / var + mu / tau2)
        post_sd = np.sqrt(post_var)
    else:  # No detectable differences between people: everyone gets the population mean.
        post, post_sd = np.full_like(raw, mu), np.full_like(raw, 1e-6)

    t = raw / se
    q_skilled = benjamini_hochberg(stats.t.sf(t, df + VARIANCE_PRIOR_DF))
    q_losing = benjamini_hochberg(stats.t.cdf(t, df + VARIANCE_PRIOR_DF))
    labels = np.where(q_skilled < FDR, "skilled", np.where(q_losing < FDR, "losing", "unproven"))

    scored = users.drop("ss").with_columns(
        pl.Series("std_error", se),
        pl.Series("edge", post),
        pl.Series("edge_low", post - 1.96 * post_sd),
        pl.Series("edge_high", post + 1.96 * post_sd),
        pl.Series("prob_positive", stats.norm.cdf(post / post_sd)),
        pl.Series("q_value", q_skilled),
        pl.Series("verdict", labels.tolist(), dtype=pl.String),
    )
    return scored, Population(mu, float(np.sqrt(tau2)), users.height)


_FLOATS = (
    "std_error", "edge", "edge_low", "edge_high", "prob_positive", "q_value",
)  # fmt: skip


def placebo_discoveries(
    facts: pl.DataFrame, min_markets: int, *, runs: int = 20, seed: int = 0
) -> list[int]:
    """How many people look skilled once skill is erased from the real data?

    Flipping the sign of each user's results by day keeps every bet size, streak and correlation
    but makes the true edge zero. A sound method should then find almost nobody.
    """
    rng = np.random.default_rng(seed)
    day = pl.col("resolved_at").dt.date()
    clusters = facts.select("user_id", day.alias("day")).unique(maintain_order=True)
    keyed = facts.with_columns(day.alias("day"))
    found = []
    for _ in range(runs):
        signs = clusters.with_columns(pl.Series("sign", rng.choice([-1.0, 1.0], clusters.height)))
        flipped = keyed.join(signs, on=["user_id", "day"]).with_columns(
            pl.col("edge") * pl.col("sign"), pl.col("pnl") * pl.col("sign")
        )
        scored, _ = estimate(flipped, min_markets)
        found.append(int((scored["verdict"] == "skilled").sum()))
    return found
