"""Turns AMFI's files into funds: which plans belong together, and what each returned every month.

Only growth plans are used. A dividend plan's price falls whenever it pays out, so its price history
is not its return. Old files do not label the option for plans that have since closed; dropping
those would remove exactly the dead funds that matter, so they are read from the plan's full name.
"""

import gzip
import json
import re
from collections.abc import Collection
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from multiprocessing import get_context
from pathlib import Path

import polars as pl

from quantara.ingest.amfi import parse_history

OLD_EQUITY = "Older equity"
SECTOR = "Sector & theme"
PASSIVE = "Index"
CASH = "Liquid"
MAX_GAP = 0.30
MAX_TWIN_GAP = 0.005  # The largest real monthly commission is far below this.
MAX_CLASHES = 3
_GROUPS = (
    (r"large\s*&\s*mid", "Large & mid cap"),
    (r"large cap", "Large cap"),
    (r"mid cap", "Mid cap"),
    (r"small cap", "Small cap"),
    (r"flexi cap", "Flexi cap"),
    (r"multi cap", "Multi cap"),
    (r"elss", "ELSS tax saver"),
    (r"focused", "Focused"),
    (r"value|contra", "Value & contra"),
    (r"dividend yield", "Dividend yield"),
    (r"sectoral|thematic", SECTOR),
)
DIVERSIFIED = (*(g for _, g in _GROUPS if g != SECTOR), OLD_EQUITY)

_PASSIVE = re.compile(
    r"\bindex\b|\betfs?\b|exchange traded|\bbees\b|\bnifty\b|\bsensex\b|benchmark", re.IGNORECASE
)
_SECTOR = re.compile(
    r"pharma|health|infra|bank|financ|fmcg|consum|tech|power|energy|resource|media|entertain|"
    r"service|\bmnc\b|\bauto|transport|commodit|gold|global|world|asia|china|japan|\bus\b|\bpsu\b|"
    r"real estate|r\.e\.a\.l|software|petro|basic|manufactur|export|agri|esg|ethical|shariah",
    re.IGNORECASE,
)
_GROWTH = re.compile(r"growth|cumulative|appreciation|\bgr?\b", re.IGNORECASE)
_PAYOUT = re.compile(
    r"div|idcw|pay\s?out|reinv|re-inv|bonus|income dist|\bincome\b|\bdaily\b|\bweekly\b|"
    r"\bmonthly\b|quarterly|half yearly|annual",
    re.IGNORECASE,
)
_SPECIAL = re.compile(
    r"institution|\binst\b|\bsip\b|insurance|segregat|unclaimed|wealth|\bplan [b-z]\b|super|"
    r"\bretail\b.*\binst|auto|variable pricing|defunct",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class Universe:
    funds: pl.DataFrame  # One row per fund, with the plan codes that represent it.
    returns: pl.DataFrame  # code, month, ret
    months: list[str]
    unlabelled: int  # Equity plans left out because nothing says what kind they are.
    price_breaks: int  # Monthly returns removed as splits or data errors.
    twin_clashes: int  # Fund-months removed because the two plans of one fund disagreed.
    mislabelled: list[str]  # Funds whose Direct plan is not what the source says it is.


def group_of(category: str, name: str) -> str | None:
    """The peer group, or None for anything that is not an equity, index or liquid fund."""
    text = category.lower()
    if text.startswith(("equity scheme", "elss")):
        return next((group for pattern, group in _GROUPS if re.search(pattern, text)), None)
    if text == "growth":
        if _PASSIVE.search(name):
            return PASSIVE
        return SECTOR if _SECTOR.search(name) else OLD_EQUITY
    if re.search(r"index funds|other\s+etfs|equity etf", text) and "debt" not in text:
        return PASSIVE
    if "liquid" in text:
        return CASH
    return None


def option_of(option: str, name: str, full_name: str) -> str | None:
    """'growth' or 'payout'. None when nothing says which."""
    if option.strip():
        return "payout" if _PAYOUT.search(option) else "growth" if _GROWTH.search(option) else None
    # Judge only what follows the fund's own name: "Sahara Growth Fund-Dividend" pays out.
    tail = full_name
    if name.lower() in full_name.lower() and len(full_name) > len(name) + 1:
        at = full_name.lower().index(name.lower())
        tail = full_name[at + len(name) :]
    elif match := re.search(r"\b(?:fund|plan|scheme)\b(?!.*\b(?:fund|scheme)\b)", full_name, re.I):
        tail = full_name[match.end() :]
    return "payout" if _PAYOUT.search(tail) else "growth" if _GROWTH.search(tail) else None


def plan_of(plan: str, name: str, full_name: str) -> str:
    text = f"{plan} {full_name}"
    if re.search(r"\bdirect\b", text, re.IGNORECASE):
        return "direct"
    tail = full_name.lower().replace(name.lower(), " ")
    return "special" if not plan and _SPECIAL.search(tail) else "regular"


def _read_month(path: str) -> pl.DataFrame:
    text = gzip.decompress(Path(path).read_bytes()).decode("utf-8")
    fields = ("code", "name", "plan", "option", "structure", "category", "house", "nav", "on")
    rows = [tuple(getattr(r, f) for f in fields) for r in parse_history(text)]
    return (
        pl.DataFrame(rows, schema=list(fields), orient="row", infer_schema_length=None)
        .filter(pl.col("structure") == "Open Ended")
        .with_columns(pl.lit(Path(path).name[:7]).alias("month"))
    )


def load_prices(directory: Path, workers: int = 4) -> pl.DataFrame:
    paths = sorted(str(p) for p in directory.glob("*.txt.gz"))
    if not paths:
        raise RuntimeError("No price files yet. Run `quantara ingest` first.")
    # Linux copies the running process by default, and a copied Polars can freeze. Start fresh ones.
    with ProcessPoolExecutor(workers, mp_context=get_context("spawn")) as pool:
        return pl.concat(pool.map(_read_month, paths, chunksize=8), how="vertical_relaxed")


def load_names(path: Path) -> dict[int, str]:
    return {int(k): v for k, v in json.loads(gzip.decompress(path.read_bytes())).items()}


def month_number(column: str = "month") -> pl.Expr:
    return pl.col(column).str.slice(0, 4).cast(pl.Int32) * 12 + pl.col(column).str.slice(5, 2).cast(
        pl.Int32
    )


def monthly_returns(prices: pl.DataFrame) -> pl.DataFrame:
    """Returns between neighbouring calendar months: a gap in prices is a gap in returns."""
    return (
        prices.select("code", "month", "nav", month_number().alias("at"))
        .sort("code", "at")
        .with_columns(
            pl.when(pl.col("at") - pl.col("at").shift(1).over("code") == 1)
            .then(pl.col("nav") / pl.col("nav").shift(1).over("code") - 1)
            .alias("ret")
        )
        .drop_nulls("ret")
        .select("code", "month", "ret")
    )


def drop_price_breaks(returns: pl.DataFrame, group: pl.DataFrame) -> tuple[pl.DataFrame, int]:
    """Removes unit splits and data errors, which look like returns but are not.

    A month more than MAX_GAP away from the typical fund in the same group cannot be performance.
    """
    typical = pl.col("ret").median().over("group", "month")
    broken = (pl.col("ret") - typical).abs() > MAX_GAP
    checked = returns.join(group, on="code").with_columns(broken.alias("broken"))
    return checked.filter(~pl.col("broken")).select("code", "month", "ret"), int(
        checked["broken"].sum()
    )


def reconcile_twins(
    funds: pl.DataFrame, returns: pl.DataFrame
) -> tuple[pl.DataFrame, pl.DataFrame, int, list[str]]:
    """Uses the fact that both plans of a fund hold the same shares to find wrong prices.

    Their monthly returns can differ only by a sliver of commission. A single month that disagrees
    is dropped from both plans, since either could be wrong. A Direct plan that keeps disagreeing
    is mislabelled in the source (usually a payout plan published as growth) and is not used.
    """
    pairs = funds.drop_nulls(["regular_code", "direct_code"])
    clash = (
        pairs.select("fund_id", "name", "regular_code", "direct_code")
        .join(returns.rename({"code": "regular_code", "ret": "r"}), on="regular_code")
        .join(returns.rename({"code": "direct_code", "ret": "d"}), on=["direct_code", "month"])
        .filter((pl.col("d") - pl.col("r")).abs() > MAX_TWIN_GAP)
    )
    wrong = clash.group_by("fund_id", "name").len().filter(pl.col("len") > MAX_CLASHES)
    is_wrong = pl.col("fund_id").is_in(wrong["fund_id"].implode())
    single = clash.filter(~is_wrong)
    drop = pl.concat(
        [single.select(pl.col(c).alias("code"), "month") for c in ("regular_code", "direct_code")]
    )
    return (
        funds.with_columns(
            pl.when(is_wrong).then(None).otherwise(pl.col("direct_code")).alias("direct_code")
        ),
        returns.join(drop, on=["code", "month"], how="anti"),
        single.height,
        sorted(wrong["name"]),
    )


def build_universe(
    prices: pl.DataFrame, names: dict[int, str], also: Collection[int] = ()
) -> Universe:
    """`also` lists plans whose returns are needed even if they are not labelled as growth."""
    months = sorted(prices["month"].unique())
    first, last = prices.select(month_number().min(), month_number().max().alias("last")).row(0)
    if len(months) != last - first + 1:
        missing = last - first + 1 - len(months)
        raise RuntimeError(f"{missing} months of prices are missing. Run `quantara ingest` again.")
    plans = (
        prices.sort("month")
        .group_by("code")
        .agg(
            pl.col("name", "plan", "option", "category", "house").last(),
            pl.col("month").min().alias("first"),
            pl.col("month").max().alias("last"),
            pl.len().alias("n_months"),
        )
        .sort("code")
    )
    labelled = []
    unlabelled = 0
    for p in plans.iter_rows(named=True):
        group = group_of(p["category"], p["name"])
        if group is None:
            continue
        full = names.get(p["code"], p["name"])
        option = option_of(p["option"], p["name"], full)
        if option is None and group in (*DIVERSIFIED, SECTOR):
            unlabelled += 1
        if option != "growth":
            continue
        kind = plan_of(p["plan"], p["name"], full)
        if kind != "special":
            keep = {k: p[k] for k in ("code", "name", "house", "first", "last", "n_months")}
            labelled.append(keep | {"group": group, "kind": kind})
    table = pl.DataFrame(labelled, infer_schema_length=None)

    # When a fund has several plans of one kind, the one with the longest history represents it.
    best = table.sort(["n_months", "code"], descending=[True, False]).unique(
        ["house", "name", "kind"], keep="first", maintain_order=True
    )
    keys = ["house", "name"]
    regular = best.filter(pl.col("kind") == "regular")
    direct = best.filter(pl.col("kind") == "direct")
    funds = (
        regular.select(*keys, "group", pl.col("code").alias("regular_code"), "first", "last")
        .join(
            direct.select(
                *keys,
                pl.col("group").alias("group_d"),
                pl.col("code").alias("direct_code"),
                pl.col("first").alias("first_d"),
                pl.col("last").alias("last_d"),
            ),
            on=keys,
            how="full",
            coalesce=True,
        )
        .select(
            pl.coalesce("regular_code", "direct_code").alias("fund_id"),
            *keys,
            pl.coalesce("group", "group_d").alias("group"),
            "regular_code",
            "direct_code",
            pl.min_horizontal("first", "first_d").alias("first"),
            pl.max_horizontal("last", "last_d").alias("last"),
        )
        .with_columns((pl.col("last") == months[-1]).alias("alive"))
        .sort("fund_id")
    )
    codes = set(funds["regular_code"].drop_nulls()) | set(funds["direct_code"].drop_nulls())
    groups = table.filter(pl.col("code").is_in(codes)).select("code", "group")
    extra = [c for c in also if c not in codes]
    groups = pl.concat(
        [
            groups,
            pl.DataFrame(
                {"code": extra, "group": PASSIVE}, schema={"code": pl.Int64, "group": pl.String}
            ),
        ]
    )
    kept = prices.filter(pl.col("code").is_in(groups["code"].implode()))
    returns, breaks = drop_price_breaks(monthly_returns(kept), groups)
    funds, returns, clashes, mislabelled = reconcile_twins(funds, returns)
    return Universe(funds, returns, months, unlabelled, breaks, clashes, mislabelled)
