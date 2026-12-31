"""Checks the exact solver that the browser planner is graded against."""

import json

import numpy as np
import pytest

from planner_reference import ALLOWANCE, CASES, LONG, answered, solve


@pytest.mark.parametrize("seed", range(1000, 1200, 20))
def test_the_answers_the_browser_is_graded_on_are_current(seed):
    stored = json.loads(CASES.read_text(encoding="utf-8"))[seed - 1000]
    fresh = answered(seed)
    assert fresh["answer"] == pytest.approx(stored["answer"], abs=0.05)
    assert fresh | {"answer": None} == stored | {"answer": None}


def test_one_purchase_matches_a_brute_force_search():
    """With a single lot, a plan is just how much to switch on each of three dates."""
    lot = {"date": "2019-06-03", "units": 4000.0, "cost": 150_000.0}
    fund = {"price": 100.0, "commission": 0.0124, "lockIn": False, "lots": [lot]}
    case = {"today": "2026-12-31", "years": 3, "growth": 0.1, "allowanceUsed": 0.0}
    case["holdings"] = [fund]

    at = np.array([0, 91, 457, 1096]) / 365.25  # Days to each date and to the end.
    share = np.linspace(0, 1, 401)
    first, second = np.meshgrid(share, share, indexing="ij")
    ok = first + second <= 1
    shares = [first, second, 1 - first - second]
    price = (1.1 * (1 - 0.0124)) ** at
    wealth, gain, free = np.zeros_like(first), np.zeros_like(first), ok.copy()
    for part, y, p in zip(shares, at[:3], price[:3], strict=True):
        realised = part * (400_000 * p - 150_000)
        kept = part * 400_000 * p - LONG * np.maximum(0, realised - ALLOWANCE)
        grown = 1.1 ** (at[3] - y)
        wealth, gain = wealth + kept * grown, gain + kept * (grown - 1)
        if y < at[2]:  # Never leave a tax-free switch waiting.
            later = part + sum(s for s, d in zip(shares, at[:3], strict=True) if d < y)
            free &= (realised >= ALLOWANCE - 1000) | (later >= 1 - 1e-9)
    wealth -= LONG * np.maximum(0, gain - ALLOWANCE)
    assert solve(case)["best"] == pytest.approx(wealth[free].max(), abs=60)
