"""Response contracts. The dashboard's TypeScript types are generated from these."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

Verdict = Literal["skilled", "unproven", "losing"]


class Interval(BaseModel):
    value: float
    low: float
    high: float


class Summary(BaseModel):
    version: str
    history_start: datetime
    history_end: datetime
    n_bets: int
    n_markets: int
    n_traders: int
    n_forecasters: int
    n_skilled: int
    n_losing: int
    n_unproven: int
    n_open_markets: int
    population_edge: float
    population_sd: float
    placebo_mean: float
    placebo_max: int
    top_decile_size: int
    top_decile_overlap: int
    min_markets: int
    min_lead_hours: float
    analyst_available: bool


class Strategy(BaseModel):
    strategy: str
    edge: Interval
    minus_profit: Interval | None
    n_picks: int
    n_markets: int


class Fold(BaseModel):
    cutoff: str
    skill: float | None = None
    profit: float | None = None
    everyone: float | None = None


class Backtest(BaseModel):
    strategies: list[Strategy]
    everyone: Interval
    fold_edges: list[Fold]
    top_fraction: float


class CalibrationBin(BaseModel):
    price: float
    observed: float
    n: int


class Consensus(BaseModel):
    n_predictions: int
    n_markets: int
    brier: dict[str, float]
    gain_vs_market: Interval
    gain_vs_recalibrated: Interval
    calibration: list[CalibrationBin]


class ForecasterCard(BaseModel):
    username: str
    name: str
    skill_rank: int
    profit_rank: int
    verdict: Verdict
    edge: float
    edge_low: float
    edge_high: float
    raw_edge: float
    q_value: float
    prob_positive: float
    n_markets: int
    n_bets: int
    profit: float
    staked: float
    roi: float
    win_rate: float
    api_share: float


class ForecasterPage(BaseModel):
    total: int
    items: list[ForecasterCard]


class DomainEdge(BaseModel):
    domain: str
    n_markets: int
    edge: float
    margin: float | None


class TimelinePoint(BaseModel):
    month: str
    n_markets: int
    edge_to_date: float


class MarketResult(BaseModel):
    market_id: str
    question: str
    url: str
    domain: str
    resolution: str
    resolved_at: datetime
    edge: float
    pnl: float
    stake: float


class ForecasterDetail(ForecasterCard):
    domains: list[DomainEdge]
    timeline: list[TimelinePoint]
    results: list[MarketResult]


class Signal(BaseModel):
    market_id: str
    question: str
    url: str
    domain: str
    close_at: datetime | None
    unique_bettors: int
    probability: float
    adjusted: float
    shift: float
    n_scored: int


class Holder(BaseModel):
    username: str
    name: str
    verdict: Verdict
    edge: float
    skill_rank: int
    yes_shares: float
    side: Literal["YES", "NO"]


class MarketDetail(Signal):
    holders: list[Holder]


class Question(BaseModel):
    question: str = Field(min_length=3, max_length=500)
