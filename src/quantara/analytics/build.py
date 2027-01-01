"""Runs the whole analysis over the price files and publishes a snapshot."""

import re
from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import asdict, dataclass
from typing import Any

import numpy as np
import polars as pl
import structlog
from numpy.typing import NDArray

from quantara.analytics import backtest, costs, gates, skill
from quantara.analytics.blend import fit_eras
from quantara.analytics.lookup import build_lookup
from quantara.analytics.panel import YARDSTICKS, passive_returns, wide
from quantara.analytics.universe import (
    DIVERSIFIED,
    SECTOR,
    Universe,
    build_universe,
    load_names,
    load_prices,
)
from quantara.config import Settings
from quantara.warehouse import lineage
from quantara.warehouse.snapshot import NoSnapshotError, Snapshot, publish

log = structlog.get_logger(__name__)
Array = NDArray[np.float64]

DIRECT_SINCE = "2013-02"  # Direct plans began in January 2013, so this is their first full month.
ERA_MONTHS = 24
PLANTED_EDGES = (0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08)
SIP_MONTHLY, SIP_YEARS, SIP_GROWTH = 10_000, 20, 0.10


@dataclass(frozen=True)
class Assessment:
    """Skill estimates for one plan type. Arrays cover the funds in `judged` only."""

    judged: NDArray[np.bool_]
    estimates: skill.Estimates
    luck: skill.LuckTest
    weights: Array
    mix: Array  # Months by all funds: what the matched index mix returned.
    r2: Array
    excess: Array  # Months by judged funds.


def assess(funds: Array, passive: Array, min_months: int, *, luck_runs: int = 200) -> Assessment:
    weights, excess, r2 = fit_eras(funds, passive, ERA_MONTHS)
    judged = np.isfinite(excess).sum(axis=0) >= min_months
    if not judged.any():
        raise RuntimeError("Not enough history to judge any fund. Ingest a longer period.")
    return Assessment(
        judged,
        skill.estimate(excess[:, judged]),
        skill.luck_only(excess[:, judged], runs=luck_runs),
        weights,
        funds - excess,
        r2,
        excess[:, judged],
    )


def sensitivity(
    direct: Array, regular: Array, passive: Array, months: Sequence[str], min_months: int
) -> list[dict[str, Any]]:
    """How many funds pass if the reasonable choices behind the method are made differently."""
    no_small = passive.copy()
    no_small[:, 3] = np.nan
    no_next = passive.copy()
    no_next[:, 1] = np.nan
    recent = months.index("2016-01") if "2016-01" in months else 0
    cases: list[tuple[str, Array, int, int, int]] = [
        ("As published", passive, 0, 3, min_months),
        ("Ignore streaks in returns", passive, 0, 0, min_months),
        ("Allow for longer streaks", passive, 0, 6, min_months),
        ("Without the small-cap index", no_small, 0, 3, min_months),
        ("Without the Next 50 index", no_next, 0, 3, min_months),
        ("Only funds with 5 years of history", passive, 0, 3, 60),
        ("Only returns since 2016", passive, recent, 3, min_months),
    ]
    out: list[dict[str, Any]] = []
    for label, market, start, lags, needed in cases:
        row: dict[str, Any] = {"setting": label}
        for plan, funds in (("direct", direct), ("regular", regular)):
            _, excess, _ = fit_eras(funds[start:], market[start:], ERA_MONTHS)
            judged = np.isfinite(excess).sum(axis=0) >= needed
            verdicts = Counter(
                skill.estimate(excess[:, judged], lags=lags).verdict if judged.any() else []
            )
            row |= {f"{plan}_funds": int(judged.sum()), f"{plan}_ahead": verdicts["ahead"]}
        out.append(row)
    return out


def _yearly(returns: Array, months: int) -> Array:
    """Compound yearly return over the latest months. NaN unless every month is present."""
    if len(returns) < months:
        return np.full(returns.shape[1], np.nan)
    return np.asarray(np.prod(1 + returns[-months:], axis=0) ** (12 / months) - 1, dtype=np.float64)


def _spread(values: Array, where: NDArray[np.bool_]) -> list[float | None]:
    """Puts values for the judged funds back in their place among all funds."""
    out: list[float | None] = [None] * len(where)
    for i, v in zip(np.flatnonzero(where), values, strict=True):
        out[i] = float(v)
    return out


def _clean(values: Array) -> list[float | None]:
    return [float(v) if np.isfinite(v) else None for v in values]


def analyse(
    universe: Universe, names: Mapping[int, str], min_months: int
) -> tuple[dict[str, pl.DataFrame], dict[str, Any]]:
    equity = universe.funds.filter(pl.col("group").is_in([*DIVERSIFIED, SECTOR]))
    group = np.array(equity["group"].to_list(), dtype=np.str_)
    diversified = group != SECTOR
    start = universe.months.index(DIRECT_SINCE)
    months = universe.months[start:]

    passive_all = passive_returns(universe.returns, universe.months)
    regular_all = wide(universe.returns, equity["regular_code"].to_list(), universe.months)
    direct = wide(universe.returns, equity["direct_code"].to_list(), months)
    regular, passive = regular_all[start:], passive_all[start:]

    # A market mix is no yardstick for a single-sector fund, so those get costs but no verdict.
    def only_diversified(x: Array) -> Array:
        return np.where(diversified, x, np.nan)

    plans = {
        "direct": assess(only_diversified(direct), passive, min_months),
        "regular": assess(only_diversified(regular), passive, min_months),
    }
    log.info("build.assessed", **{k: int(a.judged.sum()) for k, a in plans.items()})
    commission = costs.annual_gap(direct, regular)
    past = np.isfinite(regular_all).any(axis=0) & diversified
    tested = backtest.walk_forward(regular_all[:, past], group[past], passive_all, universe.months)
    log.info("build.backtested", years=len(tested.years), funds=tested.n_funds)
    varied = sensitivity(
        only_diversified(direct), only_diversified(regular), passive, months, min_months
    )

    best = plans["direct"]
    funds = equity.rename({"group": "category", "first": "first_month", "last": "last_month"})
    funds = funds.with_columns(
        pl.Series("search", _search_keys(equity, names), pl.String),
        pl.Series("commission", _clean(commission), pl.Float64),
        pl.Series("r2", _clean(best.r2), pl.Float64),
        *(
            pl.Series(f"{plan}_{field}", _spread(getattr(a.estimates, attr), a.judged), pl.Float64)
            for plan, a in plans.items()
            for field, attr in (
                ("edge", "edge"), ("low", "low"), ("high", "high"), ("q", "q_ahead"),
                ("months", "n_months"),
            )
        ),
        *(_verdicts(plan, a) for plan, a in plans.items()),
        *(
            pl.Series(f"{name}_{years}y", _clean(_yearly(matrix, years * 12)), pl.Float64)
            for years in (3, 5, 10)
            for name, matrix in (("direct", direct), ("regular", regular), ("mix", best.mix))
        ),
    )  # fmt: skip
    tables = {
        "funds": funds,
        "mixes": _mixes(equity["fund_id"].to_list(), best),
        "growth": _growth(equity["fund_id"].to_list(), months, direct, regular, best.mix),
    }
    alive = funds.filter(pl.col("alive"))
    known = commission[np.isfinite(commission)]
    typical = float(np.median(known))
    after = (1 + SIP_GROWTH) * (1 - typical) - 1
    with_direct = costs.sip_value(SIP_MONTHLY, SIP_GROWTH, SIP_YEARS)
    with_regular = costs.sip_value(SIP_MONTHLY, after, SIP_YEARS)
    reports: dict[str, Any] = {
        "summary": {
            "as_of": universe.months[-1],
            "history_start": universe.months[0],
            "n_months": len(universe.months),
            "n_funds": equity.height,
            "n_open": alive.height,
            "n_closed": equity.height - alive.height,
            "commission": {
                "median": typical,
                "low": float(np.quantile(known, 0.05)),
                "high": float(np.quantile(known, 0.95)),
                "n_funds": len(known),
                "n_regular_cheaper": int((known < 0).sum()),
            },
            "example": {
                "monthly": SIP_MONTHLY, "years": SIP_YEARS, "growth": SIP_GROWTH,
                "invested": SIP_MONTHLY * 12 * SIP_YEARS,
                "direct": with_direct, "regular": with_regular, "lost": with_direct - with_regular,
            },
            "plans": {plan: _tally(a) for plan, a in plans.items()},
            "quality": {
                "unlabelled_plans": universe.unlabelled,
                "price_breaks": universe.price_breaks,
                "twin_clashes": universe.twin_clashes,
                "mislabelled": universe.mislabelled,
            },
        },
        "evidence": {
            "backtest": asdict(tested),
            "sensitivity": varied,
            "categories": _categories(alive),
            "power": [asdict(p) for p in skill.power(plans["regular"].excess, PLANTED_EDGES)],
            "steadiness": asdict(costs.steadiness(direct, regular)),
        },
    }  # fmt: skip
    return tables, reports


def _search_keys(equity: pl.DataFrame, names: Mapping[int, str]) -> list[str]:
    """Names without spaces or punctuation, so "midcap" finds "Mid Cap". Includes older names."""
    keys = []
    for name, *codes in equity.select("name", "regular_code", "direct_code").iter_rows():
        known = [name, *(names.get(c, "") for c in codes if c is not None)]
        keys.append(" ".join(re.sub(r"[^a-z0-9]", "", n.lower()) for n in known))
    return keys


def _verdicts(plan: str, a: Assessment) -> pl.Series:
    out: list[str | None] = [None] * len(a.judged)
    for i, v in zip(np.flatnonzero(a.judged), a.estimates.verdict, strict=True):
        out[i] = v
    return pl.Series(f"{plan}_verdict", out, pl.String)


def _tally(a: Assessment) -> dict[str, Any]:
    verdicts = Counter(a.estimates.verdict)
    # Funds share a market, so the average is judged as one fund-of-funds, not as many results.
    typical = skill.estimate(np.nanmean(a.excess, axis=1, keepdims=True))
    return {
        "judged": int(a.judged.sum()),
        "ahead": verdicts["ahead"],
        "behind": verdicts["behind"],
        "unproven": verdicts["unproven"],
        "average_edge": {
            "value": float(typical.edge[0]),
            "low": float(typical.low[0]),
            "high": float(typical.high[0]),
        },
        "luck_runs": len(a.luck.ahead),
        "ahead_by_luck": float(np.mean(a.luck.ahead)),
        "chance_of_any_by_luck": float(np.mean(np.asarray(a.luck.ahead) > 0)),
        "strong": int((a.estimates.t > 2).sum()),
        "strong_by_luck": float(np.mean(a.luck.strong)),
    }


def _mixes(ids: list[int], a: Assessment) -> pl.DataFrame:
    rows = [
        (ids[i], y.label, float(a.weights[i, k]))
        for i in np.flatnonzero(a.judged)
        for k, y in enumerate(YARDSTICKS)
        if a.weights[i, k] >= 0.005
    ]
    schema = {"fund_id": pl.Int64, "label": pl.String, "weight": pl.Float64}
    return pl.DataFrame(rows, schema=schema, orient="row")


def _growth(
    ids: list[int], months: Sequence[str], direct: Array, regular: Array, mix: Array
) -> pl.DataFrame:
    """Growth of 100 invested, over the months for which every line has a return."""
    frames = []
    for i, fund_id in enumerate(ids):
        lines = {"regular": regular[:, i], "direct": direct[:, i], "mix": mix[:, i]}
        shown = {k: v for k, v in lines.items() if np.isfinite(v).sum() >= 12}
        if not shown:
            continue
        rows = np.isfinite(np.column_stack(list(shown.values()))).all(axis=1)
        if rows.sum() < 12:
            continue
        frames.append(
            pl.DataFrame({"month": [m for m, keep in zip(months, rows, strict=True) if keep]})
            .with_columns(
                pl.lit(fund_id, pl.Int64).alias("fund_id"),
                *(
                    pl.Series(k, 100 * np.cumprod(1 + shown[k][rows]), pl.Float64)
                    if k in shown
                    else pl.lit(None, pl.Float64).alias(k)
                    for k in lines
                ),
            )
            .select("fund_id", "month", "regular", "direct", "mix")
        )
    return pl.concat(frames)


def _categories(alive: pl.DataFrame) -> list[dict[str, Any]]:
    return (
        alive.group_by("category")
        .agg(
            pl.len().alias("n_funds"),
            pl.col("commission").median(),
            pl.col("direct_edge").mean(),
            pl.col("regular_edge").mean(),
            (pl.col("direct_verdict") == "ahead").sum().alias("direct_ahead"),
            (pl.col("regular_verdict") == "ahead").sum().alias("regular_ahead"),
        )
        .sort("category")
        .to_dicts()
    )


@dataclass(frozen=True)
class Built:
    tables: dict[str, pl.DataFrame]
    reports: dict[str, Any]
    checks: list[gates.Check]


def prepare(settings: Settings, previous: dict[str, Any] | None = None) -> Built:
    """Everything a snapshot holds, worked out from the raw files alone."""
    files = lineage.sources(settings.nav_dir, settings.names_file)
    prices = load_prices(settings.nav_dir)
    yardsticks = [code for y in YARDSTICKS for code in y.codes]
    names = load_names(settings.names_file)
    universe = build_universe(prices, names, yardsticks)
    log.info("build.loaded", prices=prices.height, months=len(universe.months))
    tables, reports = analyse(universe, names, settings.min_months)
    reports["summary"]["n_prices"] = prices.height
    alive = tables["funds"].filter(pl.col("alive"))
    tables["plans"] = build_lookup(settings.nav_dir, universe.months[-1], alive, names)
    log.info("build.lookup", isins=tables["plans"].height, funds=alive.height)
    checks = gates.inspect(prices, universe.returns.height, tables, reports["summary"], previous)
    tables["sources"] = files
    results = lineage.fingerprint(tables, reports)
    # Added last, because these describe the build and are not part of its results.
    reports["evidence"] |= {
        "checks": [asdict(c) for c in checks],
        "lineage": {
            "files": files.height, "inputs": lineage.inputs(files), "results": results,
        },
    }  # fmt: skip
    return Built(tables, reports, checks)


def build(settings: Settings, *, force: bool = False) -> str:
    try:
        last = Snapshot(settings.snapshot_dir)
        previous = last.report("summary")
        last.close()
    except NoSnapshotError:
        previous = None
    built = prepare(settings, previous)
    failed = [c for c in built.checks if not c.passed]
    for check in failed:
        log.error("build.check_failed", check=check.name, found=check.found, limit=check.limit)
    if failed and not force:
        raise gates.GateError(failed)
    version = publish(settings.snapshot_dir, built.tables, built.reports)
    log.info("build.published", version=version, checks=len(built.checks))
    return version


def verify(settings: Settings) -> list[str]:
    """Repeats the published build from the raw files. Returns what differs, so nothing is good."""
    db = Snapshot(settings.snapshot_dir)
    try:
        recorded = {r["file"]: r["sha256"] for r in db.query("SELECT file, sha256 FROM sources")}
        published = db.report("evidence")["lineage"]["results"]
    finally:
        db.close()
    files = lineage.sources(settings.nav_dir, settings.names_file)
    found = dict(files.select("file", "sha256").rows())

    def state(name: str) -> str:
        return "missing" if name not in found else "changed" if name in recorded else "new"

    different = [
        f"{name}: {state(name)}"
        for name in sorted(recorded.keys() | found.keys())
        if recorded.get(name) != found.get(name)
    ]
    if different:
        return different  # Different files give different results, so there is nothing to compare.
    repeated = prepare(settings).reports["evidence"]["lineage"]["results"]
    return [] if repeated == published else [f"results: {repeated} instead of {published}"]
