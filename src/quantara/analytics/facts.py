"""Turns raw bets into the unit of evidence: how one user did in one market.

For a bet on shares paying 1 if right, profit at resolution is `shares * payoff - amount`. Sales
have negative shares and amount, so the sum over a user's bets is their exact profit, including
positions closed early. Dividing by shares traded gives the *edge*: profit per share relative to
the price paid. If prices are fair, the expected edge is zero whatever the odds, so a favourite
backed at 95% earns no credit just for winning.
"""

import duckdb
import polars as pl

from quantara.warehouse.raw import to_polars

# Exclusions, each of which would otherwise be mistaken for forecasting skill:
#   * the market's creator, who usually decides how it resolves
#   * redemptions, which swap offsetting shares for cash at no gain
#   * bets close to the end, which reward speed after the news rather than foresight (`lead_ok`)
_BETS = """
SELECT b.user_id, b.market_id, b.created_at, b.is_api, m.resolved_at,
       m.resolution IN ('YES', 'NO') AS settled,
       m.resolution = 'YES' AS yes,
       b.shares * CASE WHEN b.outcome = m.resolution THEN 1 ELSE 0 END - b.amount AS pnl,
       abs(b.shares) AS volume_shares,
       abs(b.amount) AS stake,
       CASE WHEN b.outcome = 'YES' THEN b.shares ELSE -b.shares END AS yes_shares,
       b.prob_after,
       epoch(least(m.close_at, m.resolved_at) - b.created_at) >= $lead * 3600 AS lead_ok
FROM bets b JOIN markets m ON m.id = b.market_id
WHERE b.user_id <> m.creator_id AND NOT b.is_redemption
"""


def load_bets(db: duckdb.DuckDBPyConnection, min_lead_hours: float) -> pl.DataFrame:
    return to_polars(db, _BETS, {"lead": min_lead_hours})


def user_market_facts(bets: pl.DataFrame) -> pl.DataFrame:
    """One row per user and settled market. Every market counts once, however large the bets."""
    return (
        bets.lazy()
        .filter(pl.col("settled") & pl.col("lead_ok"))
        .group_by("user_id", "market_id")
        .agg(
            pl.len().alias("n_bets"),
            pl.col("pnl").sum(),
            pl.col("stake").sum(),
            pl.col("volume_shares").sum(),
            pl.col("is_api").mean().alias("api_share"),
            pl.col("created_at").min().alias("first_bet_at"),
            pl.col("resolved_at").first(),
        )
        .with_columns((pl.col("pnl") / pl.col("volume_shares")).alias("edge"))
        .sort("user_id", "market_id")
        .collect()
    )
