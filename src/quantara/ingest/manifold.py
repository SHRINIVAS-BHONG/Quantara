"""Parses Manifold API payloads into typed rows. Unusable records are dropped here, once."""

from datetime import UTC, datetime
from typing import Any

from pydantic import BaseModel


class MarketRow(BaseModel):
    id: str
    question: str
    url: str
    creator_id: str
    created_at: datetime
    close_at: datetime | None
    resolved_at: datetime | None
    resolution: str | None
    probability: float | None
    volume: float
    unique_bettors: int


class BetRow(BaseModel):
    id: str
    market_id: str
    user_id: str
    outcome: str
    amount: float
    shares: float
    prob_before: float
    prob_after: float
    created_at: datetime
    is_api: bool
    is_redemption: bool


# Some markets close in the year 9999 or later, beyond what datetime can hold.
_MAX_MS = 4_102_444_800_000  # 2100-01-01


def _ts(ms: float | None) -> datetime | None:
    return None if ms is None else datetime.fromtimestamp(min(ms, _MAX_MS) / 1000, UTC)


def parse_market(raw: dict[str, Any]) -> MarketRow | None:
    created = _ts(raw.get("createdTime"))
    if raw.get("outcomeType") != "BINARY" or created is None:
        return None
    return MarketRow(
        id=raw["id"],
        question=raw["question"],
        url=raw.get("url", ""),
        creator_id=raw["creatorId"],
        created_at=created,
        close_at=_ts(raw.get("closeTime")),
        resolved_at=_ts(raw.get("resolutionTime")) if raw.get("isResolved") else None,
        resolution=raw.get("resolution") if raw.get("isResolved") else None,
        probability=raw.get("probability"),
        volume=raw.get("volume") or 0.0,
        unique_bettors=raw.get("uniqueBettorCount") or 0,
    )


def parse_bet(raw: dict[str, Any]) -> BetRow | None:
    """Returns None for orders that never filled: they moved no shares."""
    created = _ts(raw.get("createdTime"))
    if not raw.get("shares") or raw.get("outcome") not in ("YES", "NO") or created is None:
        return None
    return BetRow(
        id=raw.get("betId") or raw["id"],
        market_id=raw["contractId"],
        user_id=raw["userId"],
        outcome=raw["outcome"],
        amount=raw["amount"],
        shares=raw["shares"],
        prob_before=raw["probBefore"],
        prob_after=raw["probAfter"],
        created_at=created,
        is_api=bool(raw.get("isApi")),
        is_redemption=bool(raw.get("isRedemption")),
    )
