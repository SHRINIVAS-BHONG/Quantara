"""What a build must satisfy before anyone sees it. If it fails, the last good one stays in place.

The limits come from the rules of the industry, from what the numbers mean, or from the last
published build. None is tuned to make today's data pass.
"""

from dataclasses import dataclass
from typing import Any

import polars as pl

from quantara.analytics.costs import RECENT
from quantara.analytics.universe import month_number

MAX_MONTHLY_LOSS = 0.10
# SEBI's base limit on everything an equity fund charges in a year. Commission is part of it.
MAX_COMMISSION = 0.0225
MAX_REMOVED = 0.001
AGREES = 0.0001  # One hundredth of a percentage point.
MAX_FUNDS_LOST = 0.05
MAX_COMMISSION_MOVE = 0.002


@dataclass(frozen=True)
class Check:
    name: str
    passed: bool
    found: str
    limit: str


class GateError(RuntimeError):
    """The data looks wrong, so nothing was published."""

    def __init__(self, failed: list[Check]) -> None:
        lines = [f"- {c.name}: found {c.found}, limit {c.limit}" for c in failed]
        super().__init__("Not published. The last good snapshot is unchanged.\n" + "\n".join(lines))


def _percent(value: float, digits: int = 2) -> str:
    return f"{100 * value:.{digits}f}%"


def recount(prices: pl.DataFrame, funds: pl.DataFrame) -> pl.DataFrame:
    """Each fund's commission from four prices alone: both plans, at the start and end.

    Shares no code with the main calculation, which works through 36 monthly returns.
    """
    at = month_number()
    last = prices.select(at.max()).item()
    ends = prices.with_columns(at.alias("at")).filter(pl.col("at").is_in([last - RECENT, last]))
    priced = ends.select("code", nav="nav", end=pl.col("at") == last)
    table = funds.drop_nulls("commission").select(
        "fund_id", "commission", "regular_code", "direct_code"
    )
    for plan in ("regular", "direct"):
        for end in (False, True):
            column = priced.filter(pl.col("end") == end).select("code", "nav")
            table = table.join(
                column.rename({"code": f"{plan}_code", "nav": f"{plan}_{end}"}), on=f"{plan}_code"
            )
    growth = (pl.col("direct_True") / pl.col("direct_False")) / (
        pl.col("regular_True") / pl.col("regular_False")
    )
    return table.with_columns((growth ** (12 / RECENT) - 1).alias("recount"))


def inspect(
    prices: pl.DataFrame,
    n_returns: int,
    tables: dict[str, pl.DataFrame],
    summary: dict[str, Any],
    previous: dict[str, Any] | None,
) -> list[Check]:
    funds = tables["funds"]
    commission = funds["commission"].drop_nulls()
    counts = prices.group_by("month").len().sort("month")["len"].cast(pl.Float64)
    kept = float((counts / counts.shift(1)).drop_nulls().min() or 1.0)  # type: ignore[arg-type]
    highest = float(commission.max() or 0.0)  # type: ignore[arg-type]
    cheaper = summary["commission"]["n_regular_cheaper"]
    quality = summary["quality"]
    removed = (quality["price_breaks"] + quality["twin_clashes"]) / max(n_returns, 1)
    stale = tables["plans"].filter(~pl.col("priced_on").str.starts_with(summary["as_of"])).height
    twice = recount(prices, funds)
    agree = ((twice["recount"] - twice["commission"]).abs() < AGREES).mean() or 0.0
    lucky = max(p["ahead_by_luck"] for p in summary["plans"].values())
    checks = [
        Check(
            "Fewest plans still there from one month to the next",
            kept >= 1 - MAX_MONTHLY_LOSS, _percent(kept, 1), f"at least {1 - MAX_MONTHLY_LOSS:.0%}",
        ),
        Check(
            "Returns removed as splits or errors",
            removed <= MAX_REMOVED, _percent(removed, 3), f"at most {_percent(MAX_REMOVED, 1)}",
        ),
        Check(
            "Highest commission, against the legal cap on all charges",
            highest <= MAX_COMMISSION, _percent(highest), f"at most {_percent(MAX_COMMISSION)}",
        ),
        Check(
            "Funds where the Regular plan looks cheaper than Direct",
            cheaper <= 0.01 * len(commission), str(cheaper), "at most 1% of funds",
        ),
        Check(
            "Commissions confirmed by a second, separate calculation",
            float(agree) >= 0.99,  # type: ignore[arg-type]
            f"{_percent(float(agree), 1)} of {twice.height}",  # type: ignore[arg-type]
            "at least 99%, to 0.01 points",
        ),
        Check("Prices older than the latest month", stale == 0, str(stale), "none"),
        Check(
            "Skilled managers found when nobody has skill",
            lucky < 1, f"{lucky:.2f} on average", "fewer than 1",
        ),
    ]  # fmt: skip
    if previous:
        lost = 1 - summary["n_open"] / previous["n_open"]
        moved = abs(summary["commission"]["median"] - previous["commission"]["median"])
        checks += [
            Check(
                "Open funds lost since the last build",
                lost <= MAX_FUNDS_LOST, _percent(max(lost, 0), 1), f"at most {MAX_FUNDS_LOST:.0%}",
            ),
            Check(
                "Move in the typical commission since the last build",
                moved <= MAX_COMMISSION_MOVE, f"{100 * moved:.2f} points",
                f"at most {100 * MAX_COMMISSION_MOVE:.1f} points",
            ),
        ]  # fmt: skip
    return checks
