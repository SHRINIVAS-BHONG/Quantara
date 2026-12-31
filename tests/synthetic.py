"""Synthetic bets with known skill. Used only by tests, to check the method against the truth."""

from datetime import UTC, datetime, timedelta

import numpy as np
import polars as pl

START = datetime(2025, 1, 1, tzinfo=UTC)


def make_bets(
    edges: np.ndarray, *, n_markets: int = 600, per_user: int = 60, seed: int = 0, days: int = 700
) -> pl.DataFrame:
    """Each user bets per_user random markets. `edges` is the chance advantage over the price."""
    rng = np.random.default_rng(seed)
    price = rng.uniform(0.2, 0.8, n_markets)
    yes = rng.random(n_markets) < price
    opened = rng.uniform(0, days - 30, n_markets)
    rows = []
    for u, edge in enumerate(edges):
        for m in rng.choice(n_markets, per_user, replace=False):
            # Picking the right side with probability q gives a mean edge that rises with q.
            right_if_random = price[m] if yes[m] else 1 - price[m]
            right = rng.random() < right_if_random + edge
            side_yes = yes[m] if right else not yes[m]
            paid = price[m] if side_yes else 1 - price[m]
            shares = float(rng.lognormal(3, 1))
            rows.append(
                {
                    "user_id": f"u{u:04d}",
                    "market_id": f"m{m:04d}",
                    "created_at": START + timedelta(days=opened[m] + rng.uniform(0, 5)),
                    "is_api": False,
                    "resolved_at": START + timedelta(days=opened[m] + 30),
                    "settled": True,
                    "yes": bool(yes[m]),
                    "pnl": shares * (float(right) - paid),
                    "volume_shares": shares,
                    "stake": shares * paid,
                    "yes_shares": shares if side_yes else -shares,
                    "prob_after": price[m],
                    "lead_ok": True,
                }
            )
    return pl.DataFrame(rows)
