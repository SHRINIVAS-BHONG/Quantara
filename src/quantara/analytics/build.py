"""Runs the whole analysis over the raw store and publishes a snapshot."""

from dataclasses import asdict
from datetime import datetime, timedelta
from typing import Any

import numpy as np
import polars as pl
import structlog

from quantara.analytics import backtest, consensus
from quantara.analytics.facts import load_bets, user_market_facts
from quantara.analytics.skill import estimate, placebo_discoveries
from quantara.analytics.topics import domain_of
from quantara.config import Settings
from quantara.warehouse.raw import RawStore, to_polars
from quantara.warehouse.snapshot import publish

log = structlog.get_logger(__name__)


def build(settings: Settings) -> str:
    with RawStore(settings.raw_db) as store:
        bets = load_bets(store.db, settings.min_lead_hours)
        markets = to_polars(
            store.db,
            """SELECT id AS market_id, question, url, created_at, close_at,
                      resolved_at, resolution,
                      probability, volume, unique_bettors, coalesce(topics, []) AS topics
               FROM markets JOIN bets_fetched ON market_id = id
               LEFT JOIN market_topics USING (market_id)""",
        )
        users = to_polars(store.db, "SELECT id AS user_id, username, name FROM users")
    log.info("build.loaded", bets=bets.height, markets=markets.height)

    facts = user_market_facts(bets)
    scored, population = estimate(facts, settings.min_markets)
    if scored.height == 0:
        raise RuntimeError("Not enough history to score anyone. Ingest a longer period.")
    placebo = placebo_discoveries(facts, settings.min_markets)
    log.info("build.scored", forecasters=scored.height)

    markets = markets.with_columns(
        pl.col("topics").map_elements(lambda t: domain_of(list(t)), pl.String).alias("domain")
    ).drop("topics")
    forecasters = (
        scored.join(users, on="user_id", how="left")
        .with_columns(
            pl.col("username").fill_null(pl.col("user_id")),
            pl.col("name").fill_null(pl.col("user_id")),
            pl.col("edge").rank("ordinal", descending=True).alias("skill_rank"),
            pl.col("profit").rank("ordinal", descending=True).alias("profit_rank"),
        )
        .sort("skill_rank")
    )

    history_start: datetime = facts["resolved_at"].min()  # type: ignore[assignment]
    history_end: datetime = facts["resolved_at"].max()  # type: ignore[assignment]
    tested = backtest.walk_forward(
        bets.filter(pl.col("settled")),
        backtest.cutoffs_between(history_start, history_end),
        min_markets=settings.min_markets,
    )
    log.info("build.backtested", folds=len(tested.cutoffs))
    panel = consensus.build_panel(
        bets, history_start + timedelta(days=120), history_end, settings.min_markets
    )
    judged = consensus.evaluate(panel)
    log.info("build.consensus", predictions=judged.n_predictions)

    open_bets = bets.filter(~pl.col("settled").fill_null(False), pl.col("resolved_at").is_null())
    signals = _open_signals(open_bets, scored, markets, consensus.fit_final(panel))
    positions = _positions(open_bets, scored)

    verdicts = dict(scored["verdict"].value_counts().iter_rows())
    top_n = max(1, round(scored.height * 0.1))
    overlap = forecasters.filter(
        pl.col("skill_rank") <= top_n, pl.col("profit_rank") <= top_n
    ).height
    reports: dict[str, Any] = {
        "summary": {
            "history_start": history_start,
            "history_end": history_end,
            "n_bets": int(facts["n_bets"].sum()),
            "n_markets": facts["market_id"].n_unique(),
            "n_traders": facts["user_id"].n_unique(),
            "n_forecasters": scored.height,
            "n_skilled": verdicts.get("skilled", 0),
            "n_losing": verdicts.get("losing", 0),
            "n_unproven": verdicts.get("unproven", 0),
            "n_open_markets": signals.height,
            "population_edge": population.mean,
            "population_sd": population.sd,
            "placebo_mean": float(np.mean(placebo)),
            "placebo_max": max(placebo),
            "top_decile_size": top_n,
            "top_decile_overlap": overlap,
            "min_markets": settings.min_markets,
            "min_lead_hours": settings.min_lead_hours,
        },
        "backtest": asdict(tested),
        "consensus": asdict(judged),
    }
    version = publish(
        settings.snapshot_dir,
        {
            "forecasters": forecasters,
            "results": facts.join(scored.select("user_id"), on="user_id", how="semi"),
            "markets": markets,
            "signals": signals,
            "positions": positions,
        },
        reports,
    )
    log.info("build.published", version=version)
    return version


def _open_signals(
    bets: pl.DataFrame, scored: pl.DataFrame, markets: pl.DataFrame, beta: np.ndarray
) -> pl.DataFrame:
    found = consensus.signal(bets, scored).join(
        markets.filter(pl.col("resolved_at").is_null(), pl.col("probability").is_not_null()).select(
            "market_id", "probability"
        ),
        on="market_id",
    )
    adjusted = consensus.apply(
        found["probability"].to_numpy(), found["signal"].to_numpy(), np.asarray(beta)
    )
    neutral = consensus.apply(
        found["probability"].to_numpy(), np.zeros(found.height), np.asarray(beta)
    )
    return found.with_columns(
        pl.Series("adjusted", adjusted), pl.Series("shift", adjusted - neutral)
    ).sort("market_id")


def _positions(bets: pl.DataFrame, scored: pl.DataFrame) -> pl.DataFrame:
    return (
        bets.group_by("market_id", "user_id")
        .agg(pl.col("yes_shares").sum())
        .filter(pl.col("yes_shares").abs() > 1)
        .join(scored.select("user_id"), on="user_id", how="semi")
        .sort("market_id", "user_id")
    )
