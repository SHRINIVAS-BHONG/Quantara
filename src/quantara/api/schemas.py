"""Response shapes. The dashboard's TypeScript types are generated from these."""

from typing import Literal

from pydantic import BaseModel, Field

Verdict = Literal["ahead", "behind", "unproven"]


class Interval(BaseModel):
    value: float
    low: float
    high: float


class Commission(BaseModel):
    median: float
    low: float = Field(description="5th percentile across funds")
    high: float = Field(description="95th percentile across funds")
    n_funds: int
    n_regular_cheaper: int


class Example(BaseModel):
    monthly: int
    years: int
    growth: float
    invested: int
    direct: float
    regular: float
    lost: float


class PlanTally(BaseModel):
    judged: int
    ahead: int
    behind: int
    unproven: int
    average_edge: Interval
    luck_runs: int
    ahead_by_luck: float
    chance_of_any_by_luck: float
    strong: int
    strong_by_luck: float


class Plans(BaseModel):
    direct: PlanTally
    regular: PlanTally


class Quality(BaseModel):
    unlabelled_plans: int
    price_breaks: int
    twin_clashes: int
    mislabelled: list[str]


class Summary(BaseModel):
    version: str
    as_of: str
    history_start: str
    n_months: int
    n_prices: int
    n_funds: int
    n_open: int
    n_closed: int
    commission: Commission
    example: Example
    plans: Plans
    quality: Quality


class StrategyResult(BaseModel):
    strategy: Literal["return_1y", "return_3y", "skill", "steady"]
    over_peers: Interval
    over_index: Interval
    years_won: int
    n_years: int
    n_picks: int


class YearResult(BaseModel):
    year: str
    return_1y: float
    return_3y: float
    skill: float
    steady: float


class Persistence(BaseModel):
    n: int
    top: float
    second: float
    third: float
    bottom: float
    closed: float


class Backtest(BaseModel):
    years: list[str]
    strategies: list[StrategyResult]
    everyone_over_index: Interval
    by_year: list[YearResult]
    persistence: Persistence
    n_funds: int
    n_closed: int
    survivor_bias: Interval


class SensitivityRow(BaseModel):
    setting: str
    direct_funds: int
    direct_ahead: int
    regular_funds: int
    regular_ahead: int


class CategoryRow(BaseModel):
    category: str
    n_funds: int
    commission: float | None
    direct_edge: float | None
    regular_edge: float | None
    direct_ahead: int
    regular_ahead: int


class PowerRow(BaseModel):
    edge: float = Field(description="True yearly edge given to one fund in ten")
    found: float = Field(description="Share of those funds the test then finds")
    false_share: float


class Steadiness(BaseModel):
    n_funds: int
    before: float
    after: float
    typical_miss: float
    large_miss: float
    correlation: float


class Check(BaseModel):
    name: str
    passed: bool
    found: str
    limit: str


class Lineage(BaseModel):
    files: int
    inputs: str = Field(description="SHA-256 over the hashes of every raw file")
    results: str = Field(description="SHA-256 over every published value")


class SourceFile(BaseModel):
    file: str
    bytes: int
    sha256: str


class Evidence(BaseModel):
    backtest: Backtest
    sensitivity: list[SensitivityRow]
    categories: list[CategoryRow]
    power: list[PowerRow]
    steadiness: Steadiness
    checks: list[Check]
    lineage: Lineage


class FundCard(BaseModel):
    fund_id: int
    name: str
    house: str
    category: str
    alive: bool
    first_month: str
    last_month: str
    has_direct: bool
    has_regular: bool
    commission: float | None = Field(description="Yearly cost of the Regular plan. 0.01 is 1%.")
    direct_edge: float | None
    direct_low: float | None
    direct_high: float | None
    direct_verdict: Verdict | None
    regular_edge: float | None
    regular_low: float | None
    regular_high: float | None
    regular_verdict: Verdict | None


class FundPage(BaseModel):
    items: list[FundCard]
    total: int


class PeriodReturn(BaseModel):
    years: int
    direct: float | None
    regular: float | None
    mix: float | None


class MixPart(BaseModel):
    label: str
    weight: float


class GrowthPoint(BaseModel):
    month: str
    regular: float | None
    direct: float | None
    mix: float | None


class FundDetail(FundCard):
    r2: float | None
    direct_q: float | None
    regular_q: float | None
    direct_months: float | None
    regular_months: float | None
    returns: list[PeriodReturn]
    mix: list[MixPart]
    growth: list[GrowthPoint]


class PlanOnStatement(BaseModel):
    isin: str
    plan: Literal["regular", "direct"]
    option: Literal["growth", "payout"] | None
    price: float
    priced_on: str
    price_2018: float | None = Field(description="Price on 31 January 2018, if it existed then")


class PlannedFund(BaseModel):
    fund_id: int
    name: str
    category: str
    search: str = Field(description="Current and older names, without spaces or punctuation")
    commission: float | None
    regular_verdict: Verdict | None
    direct_verdict: Verdict | None
    taxed_as_equity: bool
    plans: list[PlanOnStatement]
