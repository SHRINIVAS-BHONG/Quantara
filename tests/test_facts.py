"""Hand-checked profit and edge, through the real raw store."""

from datetime import UTC, datetime, timedelta

import pytest

from quantara.analytics.facts import load_bets, user_market_facts
from quantara.analytics.topics import domain_of
from quantara.ingest.manifold import BetRow, MarketRow
from quantara.warehouse.raw import RawStore

T0 = datetime(2026, 1, 1, tzinfo=UTC)


def bet(i, user, outcome, amount, shares, *, day=1.0, redemption=False):
    return BetRow(
        id=str(i), market_id="m", user_id=user, outcome=outcome, amount=amount, shares=shares,
        prob_before=0.5, prob_after=0.5, created_at=T0 + timedelta(days=day), is_api=False,
        is_redemption=redemption,
    )  # fmt: skip


@pytest.fixture
def facts(tmp_path):
    def run(bets, resolution="YES", lead=24.0):
        with RawStore(tmp_path / "raw.duckdb") as store:
            store.save_markets(
                [
                    MarketRow(
                        id="m", question="?", url="", creator_id="maker", created_at=T0,
                        close_at=T0 + timedelta(days=30), resolved_at=T0 + timedelta(days=20),
                        resolution=resolution, probability=1.0, volume=1, unique_bettors=9,
                    )
                ]
            )  # fmt: skip
            store.save_bets([("m", True, bets)])
            rows = user_market_facts(load_bets(store.db, lead))
            return {r["user_id"]: r for r in rows.to_dicts()}

    return run


def test_winner_and_loser(facts):
    got = facts([bet(1, "a", "YES", 40, 100), bet(2, "b", "NO", 60, 100)])
    assert got["a"]["pnl"] == pytest.approx(60)
    assert got["a"]["edge"] == pytest.approx(0.60)
    assert got["b"]["pnl"] == pytest.approx(-60)


def test_closing_early_keeps_the_real_profit(facts):
    """Bought at 30, sold at 60, then the market went the other way: still a profit of 30."""
    got = facts([bet(1, "a", "YES", 30, 100), bet(2, "a", "YES", -60, -100, day=2)], "NO")
    assert got["a"]["pnl"] == pytest.approx(30)
    assert got["a"]["edge"] == pytest.approx(30 / 200)


def test_backing_a_near_certainty_earns_almost_nothing(facts):
    assert facts([bet(1, "a", "YES", 97, 100)])["a"]["edge"] == pytest.approx(0.03)


def test_creator_redemptions_and_late_bets_are_excluded(facts):
    bets = [
        bet(1, "maker", "YES", 10, 100),
        bet(2, "a", "YES", -50, -100, redemption=True),
        bet(3, "late", "YES", 10, 100, day=19.5),
    ]
    assert facts(bets) == {}
    assert set(facts(bets, lead=1.0)) == {"late"}


def test_cancelled_markets_are_not_evidence(facts):
    assert facts([bet(1, "a", "YES", 40, 100)], "CANCEL") == {}


def test_domains_match_whole_words():
    assert domain_of(["us-politics", "2024-us-presidential-election"]) == "Politics"
    assert domain_of(["foreign-aid"]) == "Other"
    assert domain_of([]) == "Other"
