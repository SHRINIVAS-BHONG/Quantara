import numpy as np
import polars as pl
import pytest
from hypothesis import given, settings
from hypothesis import strategies as st
from scipy.stats import false_discovery_control

from quantara.analytics.facts import user_market_facts
from quantara.analytics.skill import (
    benjamini_hochberg,
    estimate,
    fit_prior,
    placebo_discoveries,
)
from synthetic import make_bets

probs = st.lists(st.floats(0, 1, allow_nan=False), min_size=1, max_size=60)


@given(probs)
def test_bh_matches_scipy(p):
    np.testing.assert_allclose(
        benjamini_hochberg(np.array(p)), false_discovery_control(p), atol=1e-12
    )


@given(st.floats(-0.2, 0.2), st.floats(0.01, 0.2))
@settings(max_examples=15)
def test_prior_is_recovered(mu, tau):
    rng = np.random.default_rng(1)
    var = rng.uniform(0.001, 0.004, 4000)
    observed = rng.normal(mu, np.sqrt(tau**2 + var))
    got_mu, got_tau2 = fit_prior(observed, var)
    assert got_mu == pytest.approx(mu, abs=0.015)
    assert np.sqrt(got_tau2) == pytest.approx(tau, abs=0.012)


def test_prior_is_zero_when_everyone_is_equal():
    assert fit_prior(np.zeros(50), np.full(50, 0.01)) == (0.0, 0.0)


def test_finds_the_skilled_and_ranks_them_first():
    edges = np.r_[np.full(15, 0.25), np.zeros(185)]
    scored, population = estimate(user_market_facts(make_bets(edges)), 20)
    truly = {f"u{i:04d}" for i in range(15)}
    top = set(scored.sort("edge", descending=True).head(15)["user_id"])
    flagged = set(scored.filter(pl.col("verdict") == "skilled")["user_id"])
    assert len(top & truly) >= 13
    assert len(flagged & truly) >= 11
    assert len(flagged - truly) <= 2
    assert population.sd > 0


@pytest.mark.parametrize("seed", range(6))
def test_luck_alone_is_not_called_skill(seed):
    bets = make_bets(np.zeros(200), seed=seed)
    scored, _ = estimate(user_market_facts(bets), 20)
    assert (scored["verdict"] == "skilled").sum() <= 2


def test_shrinkage_never_moves_past_the_population_mean():
    bets = make_bets(np.r_[np.full(20, 0.2), np.zeros(80)])
    scored, population = estimate(user_market_facts(bets), 20)
    raw = scored["raw_edge"].to_numpy() - population.mean
    post = scored["edge"].to_numpy() - population.mean
    assert (np.abs(post) <= np.abs(raw) + 1e-12).all()
    assert (raw * post >= -1e-12).all()


def test_same_day_resolutions_are_not_independent_evidence():
    """Forty wins from one event are weaker evidence than forty wins from forty events."""
    base = user_market_facts(make_bets(np.r_[0.2, np.zeros(60)], per_user=80))
    bunched = base.with_columns(
        pl.when(pl.col("edge") > 0)
        .then(pl.col("resolved_at").dt.truncate("120d"))
        .otherwise("resolved_at")
    )
    se = lambda f: estimate(f, 20)[0].filter(user_id="u0000")["std_error"][0]  # noqa: E731
    assert se(bunched) > se(base) * 1.2


def test_too_little_history_is_not_scored():
    scored, population = estimate(user_market_facts(make_bets(np.zeros(5), per_user=5)), 20)
    assert scored.height == 0
    assert population.n_forecasters == 0
    assert "verdict" in scored.columns


def test_placebo_erases_real_skill():
    facts = user_market_facts(make_bets(np.r_[np.full(30, 0.25), np.zeros(70)]))
    real = (estimate(facts, 20)[0]["verdict"] == "skilled").sum()
    assert real >= 20
    assert np.mean(placebo_discoveries(facts, 20, runs=5)) < 2
