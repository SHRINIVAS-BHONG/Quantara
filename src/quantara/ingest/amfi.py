"""Parses the NAV files published by AMFI, the Indian mutual fund industry body.

The history file lists every plan that had a price on the requested days, including plans that have
since been merged or wound up. That is what makes a survivorship-free study possible.
"""

import re
from calendar import monthrange
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import date, datetime, timedelta

HISTORY_PATH = "/DownloadNAVHistoryReport_Po.aspx"
FIRST_MONTH = date(2006, 4, 1)
WINDOW_DAYS = 5  # Longer than any market closure, so every month has a last trading day in it.

_SECTION = re.compile(r"^(Open Ended|Close Ended|Interval Fund)\b.*?\(\s*(.*?)\s*\)\s*$")
_ISIN = re.compile(r"INF[0-9A-Z]{9}$")
_FIELDS = 8


class SourceFormatError(ValueError):
    """The file no longer looks the way this parser expects."""


@dataclass(frozen=True, slots=True)
class NavRow:
    code: int
    name: str
    plan: str
    option: str
    isins: tuple[str, ...]
    structure: str
    category: str
    house: str
    nav: float
    on: date


def month_window(month: date) -> tuple[date, date]:
    end = month.replace(day=monthrange(month.year, month.month)[1])
    return end - timedelta(days=WINDOW_DAYS - 1), end


def months_between(start: date, end: date) -> Iterator[date]:
    at = start.replace(day=1)
    while at <= end:
        yield at
        at = (at + timedelta(days=32)).replace(day=1)


def format_day(day: date) -> str:
    return day.strftime("%d-%b-%Y")


def parse_history(text: str) -> list[NavRow]:
    """The last available price of each plan in the file."""
    lines = iter(text.splitlines())
    header = next(lines, "")
    if not header.startswith("Scheme Code;Scheme Name;Plan;Option;"):
        raise SourceFormatError(f"Unexpected header: {header[:120]!r}")

    latest: dict[int, NavRow] = {}
    structure = category = house = ""
    malformed = 0
    for line in lines:
        line = line.strip()
        if not line:
            continue
        fields = line.split(";")
        if len(fields) == 1:
            if section := _SECTION.match(line):
                structure, category = section.groups()
            else:
                house = line
            continue
        if len(fields) != _FIELDS:
            malformed += 1
            continue
        code, name, plan, option, isin, reinvested, nav, on = (f.strip() for f in fields)
        try:
            price, day = float(nav.replace(",", "")), datetime.strptime(on, "%d-%b-%Y").date()
        except ValueError:  # "N.A." and similar: the plan had no price that day.
            continue
        if price <= 0:
            continue
        if (seen := latest.get(int(code))) is None or day >= seen.on:
            latest[int(code)] = NavRow(
                int(code), " ".join(name.split()), plan, option,
                tuple(i for i in (isin, reinvested) if _ISIN.match(i)),
                structure, category, house, price, day,
            )  # fmt: skip
    if malformed > 0.01 * max(len(latest), 1):
        raise SourceFormatError(f"{malformed} malformed rows")
    return list(latest.values())
