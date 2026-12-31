"""The best possible switch plan for small portfolios, found exactly.

The planner itself runs in the visitor's browser, in TypeScript, and has to be fast. This solves the
same problem a different way, as a mixed-integer programme, so the two can be compared. It shares no
code with the planner. Run this file to rewrite the cases the browser tests use.

One rule limits the plans considered: a switch that is free of tax is never put off. Without it, the
best plan on paper can be to stay in Regular and book tax-free gains later. That is not a reason to
wait, because the same can be done with Direct units, without paying commission.
"""

import json
from concurrent.futures import ProcessPoolExecutor
from datetime import date
from pathlib import Path
from typing import Any

import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp
from scipy.sparse import coo_array

CASES = Path(__file__).parents[1] / "frontend" / "src" / "planner.cases.json"
LONG, SHORT, ALLOWANCE = 0.125 * 1.04, 0.20 * 1.04, 125_000.0
PRICED_2018, LAST_2018 = date(2018, 1, 31), date(2018, 2, 1)


def plus_years(day: date, years: int) -> date:
    return date(day.year + years, day.month, min(day.day, 28) if day.month == 2 else day.day)


def steps(today: date, years: int) -> tuple[list[date], date]:
    """Today, then the first day of every tax year before the one in which everything is sold."""
    end = plus_years(today, years)
    last = end.year if end.month >= 4 else end.year - 1
    first = today.year + (today.month >= 4)
    return [today, *(date(y, 4, 1) for y in range(first, last))], end


def solve(case: dict[str, Any]) -> dict[str, float]:
    """Wealth after all tax at the end: when nothing is switched, and at best."""
    today = date.fromisoformat(case["today"])
    days, end = steps(today, case["years"])
    at = [(d - today).days / 365.25 for d in (*days, end)]
    horizon, growth = at[-1], 1 + case["growth"]

    # One row per lot: what it is worth and what gain it carries on every date, and at the end.
    lots = []
    for h, holding in enumerate(case["holdings"]):
        net = growth * (1 - holding["commission"])
        for lot in holding["lots"]:
            bought = date.fromisoformat(lot["date"])
            price = np.array([holding["price"] * net**y for y in at])
            cost = np.full(len(at), lot["cost"])
            if bought < LAST_2018 and lot.get("price2018"):
                cost = np.maximum(cost, lot["units"] * np.minimum(lot["price2018"], price))
            worth = lot["units"] * price
            lots.append(
                {
                    "h": h,
                    "worth": worth,
                    "gain": worth - cost,
                    "long": [plus_years(bought, 1) < d for d in days],
                    "free": [not holding["lockIn"] or plus_years(bought, 3) < d for d in days],
                }
            )
    n, t = len(lots), len(days)
    allowance = [ALLOWANCE - case["allowanceUsed"]] + [ALLOWANCE] * (t - 1)
    grown = [growth ** (horizon - y) for y in at[:-1]]

    # Variables: x[i, k] share of lot i switched on date k; b[i, k] whether lot i is all gone by
    # then; tax[k]; done[k] whether nothing is left to switch on date k; the final tax.
    x, b, tax, done, last_tax = 0, n * t, 2 * n * t, 2 * n * t + t, 2 * n * t + 2 * t
    size = last_tax + 1
    gain_c = np.zeros(size)
    wealth, base_gain, base = np.zeros(size), 0.0, 0.0
    rows: list[tuple[dict[int, float], float]] = []  # sum(coefficient * variable) <= limit
    upper = np.full(size, np.inf)
    upper[: 2 * n * t] = 1
    upper[done:last_tax] = 1
    for i, lot in enumerate(lots):
        base += lot["worth"][-1]
        base_gain += lot["gain"][-1]
        for k in range(t):
            wealth[x + i * t + k] = lot["worth"][k] * grown[k] - lot["worth"][-1]
            gain_c[x + i * t + k] = lot["worth"][k] * (grown[k] - 1) - lot["gain"][-1]
            if not lot["free"][k]:
                upper[x + i * t + k] = 0
        rows.append(({x + i * t + k: 1.0 for k in range(t)}, 1.0))
        for k in range(t):  # b only when the whole lot is gone, and the next lot only after b.
            gone = {x + i * t + j: -1.0 for j in range(k + 1)}
            rows.append((gone | {b + i * t + k: 1.0}, 0.0))
            if i + 1 < n and lots[i + 1]["h"] == lot["h"]:
                later = {x + (i + 1) * t + j: 1.0 for j in range(k + 1)}
                rows.append((later | {b + i * t + k: -1.0}, 0.0))
    for k in range(t):
        wealth[tax + k], gain_c[tax + k] = -grown[k], -(grown[k] - 1)
        long = {x + i * t + k: lot["gain"][k] for i, lot in enumerate(lots) if lot["long"][k]}
        short = {x + i * t + k: lot["gain"][k] for i, lot in enumerate(lots) if not lot["long"][k]}
        # A short-term loss reduces long-term gains, never the other way round.
        for on_long, on_short, free in ((LONG, SHORT, LONG), (0.0, SHORT, 0.0), (LONG, LONG, LONG)):
            row = {c: on_long * g for c, g in long.items()}
            row |= {c: on_short * g for c, g in short.items()}
            rows.append((row | {tax + k: -1.0}, free * allowance[k]))
        # Use the whole allowance, unless every unit that could use it has gone.
        ready = [i for i, lot in enumerate(lots) if lot["long"][k] and lot["free"][k]]
        big = allowance[k] + sum(abs(lots[i]["gain"][k]) for i in ready)
        rows.append(({c: -g for c, g in long.items()} | {done + k: -big}, -allowance[k]))
        for i in ready:
            gone = {x + i * t + j: -1.0 for j in range(k + 1)}
            rows.append((gone | {done + k: 1.0}, 0.0))
    final = {i: LONG * c for i, c in enumerate(gain_c) if c}
    rows.append((final | {last_tax: -1.0}, LONG * (ALLOWANCE - base_gain)))
    wealth[last_tax] = -1

    entries = [(r, c, v) for r, (row, _) in enumerate(rows) for c, v in row.items()]
    r, c, v = zip(*entries, strict=True)
    result = milp(
        -wealth,
        constraints=LinearConstraint(
            coo_array((v, (r, c)), shape=(len(rows), size)).tocsr(), ub=[limit for _, limit in rows]
        ),
        bounds=Bounds(0, upper),
        integrality=np.r_[np.zeros(n * t), np.ones(n * t), np.zeros(t), np.ones(t), 0],
        options={"mip_rel_gap": 1e-9, "time_limit": 20},
    )
    if result.status != 0:
        raise RuntimeError(result.message)
    stay = base - LONG * max(0.0, base_gain - ALLOWANCE)
    return {"stay": round(stay, 2), "best": round(base - result.fun, 2)}


def random_case(rng: np.random.Generator) -> dict[str, Any]:
    """A small portfolio: anything from one old purchase to a few funds bought over many years."""
    today = date(2026, 12, 31) if rng.random() < 0.6 else date(2026, 6, 15)
    holdings = []
    for _ in range(int(rng.integers(1, 4))):
        price, lock_in = 100.0, bool(rng.random() < 0.25)
        ages = np.sort(rng.uniform(0.1, 14, int(rng.integers(1, 6))))[::-1]
        drift = rng.uniform(0.0, 0.16)

        def past(age: float, drift: float = drift) -> float:
            return 100 * float(np.exp(-age * drift + rng.normal(0, 0.08)))

        price2018 = round(past((today - PRICED_2018).days / 365.25), 4)
        lots = []
        for age in ages:
            bought = date.fromordinal(today.toordinal() - int(age * 365.25))
            units = round(float(rng.lognormal(7.6, 0.9)), 3)
            lot = {"date": bought.isoformat(), "units": units, "cost": round(units * past(age), 2)}
            if bought < LAST_2018:
                lot["price2018"] = price2018
            lots.append(lot)
        commission = round(float(rng.uniform(0.002, 0.02)), 5)
        holdings.append({"price": price, "commission": commission, "lockIn": lock_in, "lots": lots})
    return {
        "today": today.isoformat(),
        "years": int(rng.integers(1, 9)),
        "growth": round(float(rng.uniform(0.04, 0.14)), 3),
        "allowanceUsed": float(rng.choice([0, 0, 40_000, 125_000])),
        "holdings": holdings,
    }


def answered(seed: int) -> dict[str, Any]:
    case = random_case(np.random.default_rng(seed))
    return case | {"answer": solve(case)}


if __name__ == "__main__":
    with ProcessPoolExecutor(4) as pool:
        made = list(pool.map(answered, range(1000, 1200), chunksize=10))
    CASES.write_text(json.dumps(made, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{len(made)} cases written to {CASES}")
