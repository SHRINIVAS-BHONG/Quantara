"""A small published snapshot, built by the real pipeline from bets with known skill."""

from datetime import UTC, datetime, timedelta

import numpy as np
import pytest

from quantara.analytics.build import build
from quantara.config import Settings
from quantara.ingest.manifold import BetRow, MarketRow
from quantara.warehouse.raw import RawStore

N_USERS, N_SHARP, N_SETTLED, N_OPEN = 60, 8, 500, 20


def _fill(store: RawStore) -> None:
    rng = np.random.default_rng(3)
    now = datetime.now(UTC)
    start = now - timedelta(days=720)
    markets, batches = [], []
    for m in range(N_SETTLED + N_OPEN):
        is_open = m >= N_SETTLED
        price = float(rng.uniform(0.2, 0.8))
        yes = bool(rng.random() < price)
        opened = now - timedelta(days=5) if is_open else start + timedelta(days=m * 1.35)
        ends = opened + timedelta(days=30)
        markets.append(
            MarketRow(
                id=f"m{m}", question=f"Will event {m} happen?", url=f"https://example.test/{m}",
                creator_id="maker", created_at=opened, close_at=ends,
                resolved_at=None if is_open else ends,
                resolution=None if is_open else ("YES" if yes else "NO"),
                probability=price, volume=100, unique_bettors=30,
            )
        )  # fmt: skip
        bets = []
        for u in rng.choice(N_USERS, 25, replace=False):
            advantage = 0.25 if u < N_SHARP else 0.0
            right = rng.random() < (price if yes else 1 - price) + advantage
            side = yes if right else not yes
            shares = float(rng.lognormal(3, 1))
            bets.append(
                BetRow(
                    id=f"b{m}-{u}", market_id=f"m{m}", user_id=f"u{u}",
                    outcome="YES" if side else "NO", shares=shares,
                    amount=shares * (price if side else 1 - price), prob_before=price,
                    prob_after=price, created_at=opened + timedelta(days=float(rng.uniform(0, 4))),
                    is_api=False, is_redemption=False,
                )
            )  # fmt: skip
        batches.append((f"m{m}", not is_open, bets))
    store.save_markets(markets)
    store.save_bets(batches)
    store.save_topics([(f"m{m}", ["us-politics"]) for m in range(0, N_SETTLED, 2)])
    store.save_users([(f"u{u}", f"User{u}", f"User Number {u}") for u in range(N_USERS)])


@pytest.fixture(scope="session")
def published(tmp_path_factory):
    settings = Settings(QUANTARA_DATA_DIR=tmp_path_factory.mktemp("data"), _env_file=None)
    settings.openrouter_api_key = None
    with RawStore(settings.raw_db) as store:
        _fill(store)
    build(settings)
    return settings
