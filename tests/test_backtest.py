from datetime import timedelta

import numpy as np
import polars as pl
import pytest

from quantara.analytics.backtest import cutoffs_between, walk_forward
from quantara.analytics.consensus import build_panel, evaluate, fit_logistic
from synthetic import START, make_bets

CUTS = cutoffs_between(START, START + timedelta(days=700))


def by_name(result):
    return {s.strategy: s for s in result.strategies}


def test_skill_ranking_beats_luck_when_skill_exists():
    bets = make_bets(np.r_[np.full(20, 0.25), np.zeros(180)], per_user=120)
    got = by_name(walk_forward(bets, CUTS, min_markets=20, resamples=500))
    assert got["skill"].edge.low > 0
    assert got["skill"].edge.value > got["volume"].edge.value


def test_finds_nothing_when_there_is_nothing():
    bets = make_bets(np.zeros(200), per_user=120)
    got = by_name(walk_forward(bets, CUTS, min_markets=20, resamples=500))
    assert got["skill"].edge.low < 0.02
    assert abs(got["skill"].edge.value) < 0.05


def test_training_never_sees_the_future():
    """Rewriting every result after the last cutoff must not change who was picked."""
    bets = make_bets(np.r_[np.full(20, 0.25), np.zeros(80)], per_user=120)
    cut = CUTS[2]
    future = pl.col("resolved_at") >= cut
    altered = bets.with_columns(pl.when(future).then(-pl.col("pnl")).otherwise("pnl").alias("pnl"))
    a = by_name(walk_forward(bets, [cut], min_markets=10, resamples=10))
    b = by_name(walk_forward(altered, [cut], min_markets=10, resamples=10))
    assert a["skill"].n_picks == b["skill"].n_picks
    assert a["skill"].edge.value == pytest.approx(-b["skill"].edge.value)


def test_cutoffs_leave_warmup_and_a_full_test_window():
    assert min(CUTS) - START >= timedelta(days=180)
    assert max(CUTS) + timedelta(days=60) <= START + timedelta(days=700)


def test_logistic_recovers_coefficients():
    rng = np.random.default_rng(0)
    x = np.column_stack([np.ones(20000), rng.normal(size=(20000, 2))])
    beta = np.array([0.3, 1.2, -0.5])
    y = (rng.random(20000) < 1 / (1 + np.exp(-x @ beta))).astype(float)
    np.testing.assert_allclose(fit_logistic(x, y, prior=np.zeros(3)), beta, atol=0.08)


def test_consensus_helps_only_when_skill_exists():
    end = START + timedelta(days=700)
    first = START + timedelta(days=150)

    def gain(edges):
        bets = make_bets(edges, per_user=150, n_markets=900)
        return evaluate(build_panel(bets, first, end, 10), min_train=100, resamples=300)

    skilled = gain(np.r_[np.full(40, 0.25), np.zeros(60)])
    luck = gain(np.zeros(100))
    assert skilled.gain_vs_recalibrated.low > 0
    assert luck.gain_vs_recalibrated.low <= 0
