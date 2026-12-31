"""Every read the product makes. The API and the analyst share these, so they cannot disagree."""

from typing import Any, Literal

from quantara.warehouse.snapshot import Snapshot

Row = dict[str, Any]
SortKey = Literal["skill", "profit", "roi", "win_rate", "markets"]
Verdict = Literal["skilled", "unproven", "losing"]

_ORDER: dict[SortKey, str] = {
    "skill": "skill_rank",
    "profit": "profit_rank",
    "roi": "roi DESC",
    "win_rate": "win_rate DESC",
    "markets": "n_markets DESC",
}
_CARD = """user_id, username, name, skill_rank, profit_rank, verdict, edge, edge_low, edge_high,
    raw_edge, q_value, prob_positive, n_markets, n_bets, profit, staked, roi, win_rate, api_share"""


def leaderboard(
    db: Snapshot,
    *,
    sort: SortKey = "skill",
    verdict: Verdict | None = None,
    search: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[Row], int]:
    where = """($verdict IS NULL OR verdict = $verdict) AND ($search IS NULL
        OR contains(lower(username), lower($search)) OR contains(lower(name), lower($search)))"""
    params = {"verdict": verdict, "search": search}
    rows = db.query(
        f"SELECT {_CARD} FROM forecasters WHERE {where} "  # noqa: S608 - fixed fragments only
        f"ORDER BY {_ORDER[sort]}, user_id LIMIT $limit OFFSET $offset",
        {**params, "limit": limit, "offset": offset},
    )
    total = db.query(f"SELECT count(*) AS n FROM forecasters WHERE {where}", params)  # noqa: S608
    return rows, total[0]["n"]


def forecaster(db: Snapshot, username: str) -> Row | None:
    found = db.query(
        f"SELECT {_CARD} FROM forecasters WHERE lower(username) = lower($u)",  # noqa: S608
        {"u": username},
    )
    if not found:
        return None
    who = {"id": found[0]["user_id"]}
    return found[0] | {
        "domains": db.query(
            """SELECT domain, count(*) AS n_markets, avg(edge) AS edge,
                      1.96 * stddev_samp(edge) / sqrt(count(*)) AS margin
               FROM results JOIN markets USING (market_id) WHERE user_id = $id
               GROUP BY 1 ORDER BY 2 DESC, 1""",
            who,
        ),
        "timeline": db.query(
            """SELECT strftime(resolved_at, '%Y-%m') AS month, count(*) AS n_markets,
                      sum(sum(edge)) OVER w / sum(count(*)) OVER w AS edge_to_date
               FROM results WHERE user_id = $id GROUP BY 1
               WINDOW w AS (ORDER BY strftime(resolved_at, '%Y-%m')) ORDER BY 1""",
            who,
        ),
        "results": db.query(
            """SELECT r.market_id, m.question, m.url, m.domain, m.resolution, r.resolved_at, r.edge,
                      r.pnl, r.stake
               FROM results r JOIN markets m USING (market_id) WHERE user_id = $id
               ORDER BY r.resolved_at DESC, r.market_id LIMIT 50""",
            who,
        ),
    }


def signals(
    db: Snapshot, *, search: str | None = None, domain: str | None = None, limit: int = 50
) -> list[Row]:
    return db.query(
        """SELECT market_id, question, url, domain, close_at, unique_bettors, s.probability,
                  s.adjusted, s.shift, s.n_scored
           FROM signals s JOIN markets m USING (market_id)
           WHERE ($search IS NULL OR contains(lower(question), lower($search)))
             AND ($domain IS NULL OR domain = $domain)
           ORDER BY abs(s.shift) DESC, market_id LIMIT $limit""",
        {"search": search, "domain": domain, "limit": limit},
    )


def market(db: Snapshot, market_id: str) -> Row | None:
    found = db.query(
        """SELECT market_id, question, url, domain, close_at, unique_bettors, s.probability,
                  s.adjusted, s.shift, s.n_scored
           FROM signals s JOIN markets m USING (market_id) WHERE market_id = $id""",
        {"id": market_id},
    )
    if not found:
        return None
    holders = db.query(
        """SELECT username, name, verdict, edge, skill_rank, yes_shares,
                  CASE WHEN yes_shares > 0 THEN 'YES' ELSE 'NO' END AS side
           FROM positions JOIN forecasters USING (user_id) WHERE market_id = $id
           ORDER BY skill_rank LIMIT 40""",
        {"id": market_id},
    )
    return found[0] | {"holders": holders}
