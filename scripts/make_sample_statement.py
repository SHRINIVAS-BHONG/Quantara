"""Writes the sample statement: a made-up investor, real funds, real official prices.

    uv run --with reportlab python scripts/make_sample_statement.py

It follows the layout CAMS and KFintech use, so it goes through the same reader as a real one.
"""

import argparse
import gzip
from collections.abc import Iterable
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

from reportlab.lib.pagesizes import A4
from reportlab.lib.pdfencrypt import StandardEncryption
from reportlab.pdfgen.canvas import Canvas

from quantara.ingest.amfi import NavRow, parse_history

ROOT = Path(__file__).parents[1]
NAV = ROOT / "data" / "nav"
RIGHT = {"amount": 360, "units": 425, "price": 485, "balance": 550}
LAST = "2026-11"
PERSON = ("SAMPLE INVESTOR", "SAMPL0000E")


MID, LARGE, ELSS = "INF179K01CR2", "INF109K01BL4", "INF846K01131"
FLEXI_DIRECT, CASH = "INF879O01027", "INF179KB1HK0"


def month_prices(path: Path) -> tuple[str, dict[str, NavRow]]:
    rows = parse_history(gzip.decompress(path.read_bytes()).decode("utf-8"))
    wanted = {MID, LARGE, ELSS, FLEXI_DIRECT, CASH}
    return path.name[:7], {isin: r for r in rows for isin in r.isins if isin in wanted}


def prices() -> dict[str, dict[str, NavRow]]:
    """Month-end prices of the sample's funds, by month and ISIN."""
    paths = [p for p in sorted(NAV.glob("*.txt.gz")) if p.name >= "2016-03"]
    with ProcessPoolExecutor(4) as pool:
        return dict(pool.map(month_prices, paths, chunksize=8))


@dataclass
class Fund:
    house: str
    code: str
    title: str
    isin: str
    folio: str
    rows: list[tuple[date, str, float | None, float | None, float | None]] = field(
        default_factory=list
    )


def months(first: str, last: str) -> Iterable[str]:
    year, month = map(int, first.split("-"))
    while (at := f"{year}-{month:02d}") <= last:
        yield at
        year, month = (year, month + 1) if month < 12 else (year + 1, 1)


class Printer:
    def __init__(self, path: Path, password: str | None) -> None:
        lock = StandardEncryption(password, canPrint=1) if password else None
        self.c = Canvas(str(path), pagesize=A4, encrypt=lock, invariant=1)
        self.c.setTitle("Sample account statement")
        self.page = 0
        self.new_page()

    def new_page(self) -> None:
        if self.page:
            self.c.showPage()
        self.page += 1
        self.y = 800.0
        self.c.setFont("Helvetica-Bold", 11)
        self.c.drawString(30, self.y, "Consolidated Account Statement")
        self.c.setFont("Helvetica-Bold", 8)
        self.c.drawRightString(565, self.y, "SAMPLE - NOT A REAL ACCOUNT")
        self.c.setFont("Helvetica", 8)
        self.y -= 13
        self.c.drawString(30, self.y, "01-Jan-2010 To 30-Nov-2026")
        self.c.drawRightString(565, self.y, f"Page {self.page}")
        if self.page == 1:
            who = ("Email Id: sample@example.com", PERSON[0], "1 Example Street", "Mumbai - 400001")
            for text in (*who, "Mobile: +910000000000"):
                self.y -= 12
                self.c.drawString(30, self.y, text)
        self.y -= 22
        self.c.setFont("Helvetica-Bold", 8)
        for left, label in ((30, "Date"), (75, "Transaction")):
            self.c.drawString(left, self.y, label)
        for key, label in (("amount", "Amount"), ("units", "Units"), ("price", "Price")):
            self.c.drawRightString(RIGHT[key], self.y, label)
        self.c.drawRightString(RIGHT["balance"], self.y, "Unit")
        self.y -= 9
        self.c.drawRightString(RIGHT["amount"], self.y, "(INR)")
        self.c.drawRightString(RIGHT["price"], self.y, "(INR)")
        self.c.drawRightString(RIGHT["balance"], self.y, "Balance")
        self.c.line(30, self.y - 4, 565, self.y - 4)
        self.c.setFont("Helvetica", 7.5)
        self.y -= 16

    def line(self, text: str, x: float = 30, bold: bool = False) -> None:
        if self.y < 50:
            self.new_page()
        self.c.setFont("Helvetica-Bold" if bold else "Helvetica", 7.5)
        self.c.drawString(x, self.y, text)
        self.y -= 10

    def row(self, on: date, text: str, cells: dict[str, str]) -> None:
        if self.y < 50:
            self.new_page()
        self.c.setFont("Helvetica", 7.5)
        self.c.drawString(30, self.y, f"{on:%d-%b-%Y}")
        self.c.drawString(75, self.y, text)
        for key, value in cells.items():
            self.c.drawRightString(RIGHT[key], self.y, value)
        self.y -= 10


def money(value: float, digits: int) -> str:
    text = f"{abs(value):,.{digits}f}"
    return f"({text})" if value < 0 else text


class Book:
    """Buys and sells at real month-end prices."""

    def __init__(self, prices: dict[str, dict[str, NavRow]]) -> None:
        self.prices = prices
        self.funds: list[Fund] = []

    def open(self, *about: str) -> Fund:
        self.funds.append(Fund(*about))
        return self.funds[-1]

    def buy(self, fund: Fund, month: str, rupees: float, text: str) -> None:
        nav = self.prices[month][fund.isin]
        duty = round(rupees * 0.00005, 2) if month >= "2020-07" else 0.0
        paid = rupees - duty
        fund.rows.append((nav.on, text, paid, round(paid / nav.nav, 3), nav.nav))
        if duty:
            fund.rows.append((nav.on, "*** Stamp Duty ***", duty, None, None))

    def sell(self, fund: Fund, month: str, units: float, text: str) -> None:
        nav = self.prices[month][fund.isin]
        fund.rows.append((nav.on, text, -round(units * nav.nav, 2), -units, nav.nav))
        tax = round(units * nav.nav * 0.00001, 2)
        fund.rows.append((nav.on, "*** STT Paid ***", tax, None, None))

    def sip(self, fund: Fund, first: str, last: str, rupees: float) -> None:
        for i, month in enumerate(months(first, last), 1):
            self.buy(fund, month, rupees, f"Purchase - Systematic - Instalment No {i}")

    def write(self, path: Path, password: str | None = None) -> None:
        out = Printer(path, password)
        for fund in self.funds:
            out.y -= 8
            out.line(fund.house, bold=True)
            out.line(f"Folio No: {fund.folio} / 0    PAN: {PERSON[1]}    KYC: OK  PAN: OK")
            out.line(PERSON[0])
            out.line(
                f"{fund.code}-{fund.title} - ISIN: {fund.isin}(Advisor: ARN-000000)    "
                "Registrar : CAMS"
            )
            out.line("Opening Unit Balance: 0.000", x=440)
            balance = 0.0
            for on, text, amount, units, price in fund.rows:
                cells = {"amount": money(amount, 2)} if amount is not None else {}
                if units is not None and price is not None:
                    balance = round(balance + units, 3)
                    cells |= {
                        "units": money(units, 3),
                        "price": money(price, 4),
                        "balance": money(balance, 3),
                    }
                out.row(on, text, cells)
            nav = self.prices[LAST][fund.isin]
            cost = sum(a or 0 for _, _, a, u, _ in fund.rows if u)
            out.line(
                f"Closing Unit Balance: {balance:,.3f}    "
                f"NAV on {nav.on:%d-%b-%Y}: INR {nav.nav:,.4f}"
                f"    Total Cost Value: {max(cost, 0):,.2f}"
                f"    Market Value on {nav.on:%d-%b-%Y}: INR {balance * nav.nav:,.2f}"
            )
        out.c.save()


def sample(known: dict[str, dict[str, NavRow]]) -> Book:
    book = Book(known)
    mid = book.open("HDFC Mutual Fund", "HMCOG", "HDFC Mid Cap Fund - Regular Plan - Growth",
                    MID, "10000001")  # fmt: skip
    book.sip(mid, "2018-04", LAST, 10_000)
    book.sell(mid, "2026-08", 250.0, "Redemption")
    mid.rows.sort(key=lambda r: r[0])
    large = book.open("ICICI Prudential Mutual Fund", "P1191",
                      "ICICI Prudential Large Cap Fund - Growth", LARGE, "10000002")  # fmt: skip
    book.buy(large, "2016-03", 400_000, "Purchase")
    book.buy(large, "2021-01", 200_000, "Additional Purchase")
    elss = book.open("Axis Mutual Fund", "128TSGPG",
                     "Axis ELSS Tax Saver Fund - Regular Plan - Growth", ELSS,
                     "10000003")  # fmt: skip
    book.sip(elss, "2021-04", LAST, 5_000)
    direct = book.open("PPFAS Mutual Fund", "PPDG",
                       "Parag Parikh Flexi Cap Fund - Direct Plan - Growth", FLEXI_DIRECT,
                       "10000004")  # fmt: skip
    book.sip(direct, "2024-01", LAST, 5_000)
    cash = book.open("HDFC Mutual Fund", "HLFG", "HDFC Liquid Fund - Regular Plan - Growth",
                     CASH, "10000005")  # fmt: skip
    book.buy(cash, "2025-06", 100_000, "Purchase")
    return book


def locked(known: dict[str, dict[str, NavRow]]) -> Book:
    book = Book(known)
    fund = book.open("HDFC Mutual Fund", "HMCOG", "HDFC Mid Cap Fund - Regular Plan - Growth",
                     MID, "10000001")  # fmt: skip
    book.sip(fund, "2026-01", "2026-06", 1_000)
    return book


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--out", type=Path, default=ROOT / "frontend" / "public")
    folder = args.parse_args().out
    known = prices()
    sample(known).write(folder / "sample-statement.pdf")
    fixture = ROOT / "frontend" / "src" / "locked-statement.pdf"
    locked(known).write(fixture, password="open sesame")  # noqa: S106 - a test file
