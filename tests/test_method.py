"""The statistics, on data where the right answer is known."""

import numpy as np
import pytest
from hypothesis import given
from hypothesis import strategies as st
from scipy import stats

from quantara.analytics import backtest, costs, skill
from quantara.analytics.blend import fit_all, fit_eras, fit_weights


@pytest.fixture
def rng():
    return np.random.default_rng(7)


def market(rng, months=160):
    shared = rng.normal(0.01, 0.04, (months, 1))
    return shared + rng.normal(0, 0.02, (months, 3))


def test_blend_recovers_the_mix_and_leaves_skill_in_the_remainder(rng):
    passive = market(rng)
    true = np.array([0.6, 0.0, 0.4])
    fund = passive @ true + 0.005 + rng.normal(0, 0.003, len(passive))
    weights, excess, r2 = fit_all(fund[:, None], passive, 36)
    assert weights[0] == pytest.approx(true, abs=0.05)
    assert np.nanmean(excess) == pytest.approx(0.005, abs=0.001)
    assert r2[0] > 0.98


def test_steady_outperformance_does_not_tilt_the_mix(rng):
    passive = market(rng)
    fund = passive @ np.array([1.0, 0, 0]) + rng.normal(0, 0.005, len(passive))
    assert fit_weights(fund, passive) == pytest.approx(fit_weights(fund + 0.03, passive))


def test_an_index_fund_is_only_used_once_it_exists(rng):
    passive = market(rng)
    passive[:80, 2] = np.nan
    fund = np.where(np.arange(160) < 80, passive[:, 0], passive[:, 2])
    weights, excess, _ = fit_eras(fund[:, None], passive, 24)
    assert weights[0] == pytest.approx([0, 0, 1], abs=1e-6)
    assert np.isfinite(excess).all()
    assert np.abs(excess).max() < 1e-9


def test_finds_planted_skill_and_little_else(rng):
    excess = rng.normal(0, 0.012, (150, 300))
    excess[:, :20] += 0.006
    excess[:, 20:30] -= 0.006
    found = np.array(skill.estimate(excess).verdict)
    assert (found[:20] == "ahead").mean() >= 0.8
    assert (found[20:30] == "behind").mean() >= 0.8
    assert (found[30:] != "unproven").sum() <= 5


def test_without_skill_almost_nobody_is_called_skilled(rng):
    """Managers holding the same shares get lucky together, which is what fools simple tests."""
    hits = 0
    for _ in range(100):
        common = rng.normal(0, 0.006, (120, 1))
        excess = common + rng.normal(0, 0.01, (120, 150))
        hits += "ahead" in skill.estimate(excess).verdict
    assert hits <= 12


def test_luck_test_removes_real_skill_first(rng):
    excess = rng.normal(0, 0.01, (150, 100))
    excess[:, :30] += 0.01
    luck = skill.luck_only(excess, runs=60)
    assert "ahead" in skill.estimate(excess).verdict
    assert np.mean(luck.ahead) < 1


def test_ranges_cover_the_truth_and_shorter_histories_are_less_certain(rng):
    excess = rng.normal(0.002, 0.01, (150, 400))
    excess[:114, :200] = np.nan
    e = skill.estimate(excess)
    assert 0.90 <= ((e.low < 0.024) & (e.high > 0.024)).mean() <= 0.99
    width = e.high - e.low
    assert width[:200].min() > width[200:].max()


@given(st.lists(st.floats(0, 1), min_size=1, max_size=40))
def test_benjamini_hochberg_matches_scipy(p):
    p = np.array(p)
    assert skill.benjamini_hochberg(p) == pytest.approx(stats.false_discovery_control(p))


def test_commission_is_measured_exactly_and_ignores_missing_months(rng):
    direct = rng.normal(0.01, 0.04, (60, 2))
    regular = (1 + direct) * 1.012 ** (-1 / 12) - 1
    regular[-10:-5, 1] = np.nan
    assert costs.annual_gap(direct, regular) == pytest.approx([0.012, 0.012])
    regular[:-6] = np.nan
    assert np.isnan(costs.annual_gap(direct, regular)).all()


def test_sip_value():
    assert costs.sip_value(1000, 0.0, 2) == 24_000
    rate = 1.1 ** (1 / 12)
    by_hand = sum(1000 * rate**k for k in range(1, 121))
    assert costs.sip_value(1000, 0.10, 10) == pytest.approx(by_hand)


MONTHS = [f"{y}-{m:02d}" for y in range(2008, 2020) for m in range(1, 13)]


def industry(rng, skill_spread=0.0, funds=60):
    passive = np.column_stack([rng.normal(0.01, 0.04, len(MONTHS)), np.full(len(MONTHS), 0.005)])
    lead = np.linspace(-skill_spread, skill_spread, funds) / 12
    returns = passive[:, :1] + lead + rng.normal(0, 0.012, (len(MONTHS), funds))
    return returns, np.array(["A", "B"] * (funds // 2)), passive


def test_backtest_finds_lasting_skill(rng):
    result = backtest.walk_forward(*industry(rng, skill_spread=0.10), MONTHS)
    by_name = {s.strategy: s for s in result.strategies}
    assert result.years == [str(y) for y in range(2011, 2020)]
    assert by_name["skill"].over_peers.low > 0.03
    assert by_name["return_3y"].over_peers.low > 0.03
    assert result.persistence.top > 0.5


def test_backtest_cannot_see_the_future(rng):
    returns, group, passive = industry(rng)
    before = backtest.walk_forward(returns, group, passive, MONTHS)
    changed = returns.copy()
    changed[-12:] = rng.normal(0, 0.2, changed[-12:].shape)
    after = backtest.walk_forward(changed, group, passive, MONTHS)
    assert before.by_year[:-1] == after.by_year[:-1]
    assert before.by_year[-1] != after.by_year[-1]


def test_a_fund_that_closes_earns_its_peers_return_from_then_on():
    future = np.full((12, 3), 0.01)
    future[:, 1] = 0.03
    future[6:, 2] = np.nan
    held = backtest._hold(future, np.array(["A", "A", "A"]))
    assert held[2] == pytest.approx(1.01**6 * 1.02**6 - 1)


def test_closed_funds_are_counted_and_their_absence_flatters_the_past(rng):
    returns, group, passive = industry(rng, skill_spread=0.10)
    returns[-20:, :12] = np.nan  # The worst funds close.
    result = backtest.walk_forward(returns, group, passive, MONTHS)
    assert result.n_closed == 12
    assert result.survivor_bias.value > 0.005


def test_streak_correction_matches_the_textbook_sum(rng):
    """The same formula written out term by term, on returns that do come in streaks."""
    x = np.convolve(rng.normal(0, 0.01, 203), [1, 0.6, 0.4, 0.2], "valid")
    n, mean, per_month = skill._mean_and_variance(x[:, None], 3)
    d = x - x.mean()
    total = sum(v * v for v in d)
    for lag in (1, 2, 3):
        total += 2 * (1 - lag / 4) * sum(d[i] * d[i - lag] for i in range(lag, len(d)))
    assert n[0] == len(x)
    assert mean[0] == pytest.approx(x.mean())
    assert per_month[0] == pytest.approx(total / (len(x) - 1))


def test_power_rises_with_the_edge_and_names_few_by_mistake(rng):
    excess = rng.normal(0, 0.012, (150, 200)) + rng.normal(0, 0.004, (150, 1))
    small, large = skill.power(excess, [0.01, 0.12], runs=20)
    assert small.found < 0.1
    assert large.found > 0.9
    assert large.false_share < 0.08


def test_yearly_ranges_hold_the_truth_as_often_as_they_claim(rng):
    """With 16 years, resampling would hold it about 92% of the time instead of 95%."""
    runs = rng.normal(0.01, 0.02, (4000, 16))
    single = [backtest._year_interval(r) for r in runs]
    assert np.mean([i.low < 0.01 < i.high for i in single]) == pytest.approx(0.95, abs=0.012)
    families = [[backtest._year_interval(r, 4) for r in runs[i : i + 4]] for i in range(0, 4000, 4)]
    together = np.mean([all(i.low < 0.01 < i.high for i in f) for f in families])
    assert together >= 0.93


def test_steadiness_compares_two_separate_periods(rng):
    then, now = np.array([0.01, 0.012, 0.02]), np.array([0.011, 0.012, 0.016])
    direct = rng.normal(0.01, 0.04, (72, 3))
    yearly = np.vstack([np.tile(then, (36, 1)), np.tile(now, (36, 1))])
    regular = (1 + direct) * (1 + yearly) ** (-1 / 12) - 1
    found = costs.steadiness(direct, regular)
    assert found.n_funds == 3
    assert (found.before, found.after) == pytest.approx((0.012, 0.012))
    assert found.typical_miss == pytest.approx(0.001)
    assert found.correlation == pytest.approx(1)
