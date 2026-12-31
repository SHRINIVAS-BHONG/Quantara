"""A small fund industry with known answers, written in AMFI's own file format.

Planted: two skilled managers and one bad one, a 1.2% commission on every fund, funds that closed
and were never labelled, a Direct plan that is really a payout plan, and a unit split.
"""

import gzip
import json
from datetime import date
from pathlib import Path

import numpy as np

from quantara.ingest.amfi import format_day, month_window, months_between

FIRST, LAST = date(2012, 1, 1), date(2018, 12, 1)
COMMISSION = 0.012
SKILLED, BAD = ("Star Large Cap Fund", "Star Mid Cap Fund"), "Dud Large Cap Fund"
MISLABELLED, SPLIT = "Odd Mid Cap Fund", "Split Mid Cap Fund"
N_CLOSED = 12
HEADER = (
    "Scheme Code;Scheme Name;Plan;Option;ISIN Div Payout/ISIN Growth;"
    "ISIN Div Reinvestment;Net Asset Value;Date"
)
MIXES = {"Large Cap Fund": (0.8, 0.1, 0.1), "Mid Cap Fund": (0.1, 0.1, 0.8)}


class Industry:
    def __init__(self, seed: int = 1) -> None:
        self.rng = np.random.default_rng(seed)
        self.months = list(months_between(FIRST, LAST))
        n = len(self.months)
        shared = self.rng.normal(0.009, 0.04, n)
        self.nifty = shared + self.rng.normal(0, 0.008, n)
        self.next50 = shared + self.rng.normal(0.001, 0.02, n)
        self.midcap = shared + self.rng.normal(0.002, 0.025, n)
        self.small = shared + self.rng.normal(0.002, 0.035, n)
        self.cash = np.full(n, 0.005) + self.rng.normal(0, 0.0003, n)
        self.rows: dict[int, dict[str, list[str]]] = {i: {} for i in range(n)}
        self.names: dict[int, str] = {}
        self.code = 500_000
        self._build()

    def _add(
        self, returns, category, name, plan="", option="", *, code=None, start=0, stop=None, full=""
    ) -> None:
        if code is None:
            self.code += 1
            code = self.code
        self.names[code] = full or f"{name} - {plan} - {option}"
        nav = 100.0
        for i in range(start, len(self.months) if stop is None else stop):
            nav *= 1 + returns[i]
            day = format_day(month_window(self.months[i])[1])
            row = f"{code};{name};{plan};{option};INF{code:09d};;{nav:.4f};{day}"
            self.rows[i].setdefault(category, []).append(row)

    def _fund(self, kind: str, name: str, skill: float = 0.0, noise: float = 0.01) -> None:
        w = MIXES[kind]
        n = len(self.months)
        net = w[0] * self.nifty + w[1] * self.next50 + w[2] * self.midcap
        direct = net + skill / 12 + self.rng.normal(0, noise, n)
        regular = (1 + direct) * (1 + COMMISSION) ** (-1 / 12) - 1
        payout = regular - 0.02 * (np.arange(n) % 6 == 5)
        category = f"Equity Scheme - {kind}"
        if name == MISLABELLED:
            direct = direct - 0.06 * (np.arange(n) % 6 == 5)
        if name == SPLIT:
            direct, regular = direct.copy(), regular.copy()
            direct[40] = regular[40] = -0.9
        self._add(regular, category, name, "Regular Plan", "Growth Option")
        self._add(payout, category, name, "Regular Plan", "IDCW Option")
        self._add(direct, category, name, "Direct Plan", "Growth", start=12)

    def _build(self) -> None:
        index, liquid = "Other Scheme - Index Funds", "Debt Scheme - Liquid Fund"
        self._add(self.nifty, index, "Real Nifty 50 Index Fund", "Regular Plan", "Growth",
                  code=100822)  # fmt: skip
        self._add(self.nifty, index, "Real Nifty 50 Index Fund", "Direct Plan", "Growth",
                  code=120716, start=12)  # fmt: skip
        self._add(self.next50, index, "Real Next 50 Index Fund", "Direct Plan", "Growth",
                  code=120684)  # fmt: skip
        self._add(self.midcap, "Other Scheme - Other  ETFs", "Real Midcap 100 ETF", code=114456)
        self._add(self.small, index, "Real Smallcap Index Fund", "Direct Plan", "Growth",
                  code=147623, start=54)  # fmt: skip
        self._add(self.cash, liquid, "Real Liquid Fund", "Direct Plan", "Growth", code=119091)
        for name in SKILLED:
            self._fund(name.removeprefix("Star "), name, skill=0.09, noise=0.006)
        self._fund("Large Cap Fund", BAD, skill=-0.09, noise=0.006)
        self._fund("Mid Cap Fund", MISLABELLED)
        self._fund("Mid Cap Fund", SPLIT)
        for i in range(14):
            for kind in MIXES:
                self._fund(kind, f"Plain{i} {kind}")
        for i in range(N_CLOSED):  # Closed in 2016, before labels existed, trailing by 3% a year.
            name, stop = f"Gone{i} Equity Fund", 50 + i % 6
            returns = self.nifty - 0.0025 + self.rng.normal(0, 0.01, len(self.months))
            self._add(returns, "Growth", name, stop=stop, full=f"{name}-Growth")
            self._add(returns - 0.01, "Growth", name, stop=stop, full=f"{name}-Dividend")

    def file(self, i: int) -> str:
        lines = [HEADER, ""]
        for category, rows in self.rows[i].items():
            lines += [f"Open Ended Schemes ( {category} )", "", "Example Mutual Fund", *rows, ""]
        return "\r\n".join(lines)

    def write(self, nav_dir: Path, names_file: Path) -> None:
        nav_dir.mkdir(parents=True, exist_ok=True)
        for i, month in enumerate(self.months):
            path = nav_dir / f"{month:%Y-%m}.txt.gz"
            path.write_bytes(gzip.compress(self.file(i).encode("utf-8")))
        names = {str(k): v for k, v in self.names.items()}
        names_file.write_bytes(gzip.compress(json.dumps(names).encode("utf-8")))
