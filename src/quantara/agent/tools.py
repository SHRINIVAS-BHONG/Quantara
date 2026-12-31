"""The analyst's tools: the same read-only queries the dashboard uses."""

from typing import Any, Literal

from langchain_core.tools import BaseTool, tool

from quantara import queries
from quantara.queries import SortKey, Verdict
from quantara.warehouse.snapshot import Snapshot

_CARD = (
    "username", "skill_rank", "profit_rank", "verdict", "edge", "edge_low", "edge_high",
    "q_value", "n_markets", "profit", "roi", "win_rate",
)  # fmt: skip


def _pick(row: dict[str, Any], keys: tuple[str, ...]) -> dict[str, Any]:
    return {k: row[k] for k in keys}


def make_tools(db: Snapshot) -> list[BaseTool]:
    @tool
    def rank_forecasters(
        sort: SortKey = "skill", verdict: Verdict | None = None, limit: int = 10
    ) -> dict[str, Any]:
        """Rank forecasters. `edge` is estimated profit per share against the price paid (0.05
        means 5 cents), with a 95% range. `verdict` is 'skilled', 'unproven' or 'losing'."""
        rows, total = queries.leaderboard(
            db, sort=sort, verdict=verdict, limit=min(max(limit, 1), 25)
        )
        return {"total_matching": total, "forecasters": [_pick(r, _CARD) for r in rows]}

    @tool
    def get_forecaster(username: str) -> dict[str, Any]:
        """One forecaster's record: skill estimate, results by domain and ten latest markets."""
        row = queries.forecaster(db, username)
        if row is None:
            near, _ = queries.leaderboard(db, search=username, limit=5)
            return {"error": "not found", "similar": [r["username"] for r in near]}
        latest = ("question", "resolution", "edge", "pnl")
        return _pick(row, _CARD) | {
            "domains": row["domains"],
            "latest_markets": [_pick(r, latest) for r in row["results"][:10]],
        }

    @tool
    def find_open_markets(
        search: str | None = None, domain: str | None = None, limit: int = 10
    ) -> list[dict[str, Any]]:
        """Open markets where skilled forecasters lean furthest from the price. `probability` is
        the market price, `adjusted` the model's estimate. `search` matches words in the question.
        Domains: AI & tech, Politics, World, Sports, Economics, Science, Culture, Other."""
        rows = queries.signals(db, search=search, domain=domain, limit=min(max(limit, 1), 25))
        keys = (
            "market_id",
            "question",
            "domain",
            "close_at",
            "probability",
            "adjusted",
            "n_scored",
        )
        return [_pick(r, keys) for r in rows]

    @tool
    def get_open_market(market_id: str) -> dict[str, Any]:
        """One open market, with the ranked forecasters who hold positions and their sides."""
        row = queries.market(db, market_id)
        return row or {"error": "not found; use find_open_markets to get an id"}

    @tool
    def get_evidence(report: Literal["summary", "backtest", "consensus"]) -> dict[str, Any]:
        """How trustworthy the rankings are. 'summary': data covered, verdict counts and placebo
        test. 'backtest': did top-ranked people keep winning on later bets. 'consensus': does the
        adjusted probability beat the market price (Brier score, lower is better)."""
        result: dict[str, Any] = db.report(report)
        return result

    return [rank_forecasters, get_forecaster, find_open_markets, get_open_market, get_evidence]
