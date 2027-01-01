"""Every read the product makes."""

import re
from collections.abc import Sequence
from typing import Any, Literal

from quantara.warehouse.snapshot import Snapshot

Row = dict[str, Any]
SortKey = Literal["name", "commission", "evidence"]
Status = Literal["open", "closed", "all"]
MAX_WORDS = 6

_ORDER: dict[SortKey, str] = {
    "name": "name",
    "commission": "commission DESC NULLS LAST, name",
    "evidence": "direct_q NULLS LAST, name",
}
_CARD = """fund_id, name, house, category, alive, first_month, last_month, commission,
    direct_code IS NOT NULL AS has_direct, regular_code IS NOT NULL AS has_regular,
    direct_edge, direct_low, direct_high, direct_verdict,
    regular_edge, regular_low, regular_high, regular_verdict"""


def funds(
    db: Snapshot,
    *,
    search: str | None = None,
    category: str | None = None,
    status: Status = "open",
    ids: Sequence[int] | None = None,
    sort: SortKey = "name",
    limit: int = 25,
    offset: int = 0,
) -> tuple[list[Row], int]:
    """Every word of `search` has to appear in the fund's name, in any order."""
    words = re.findall(r"[a-z0-9]+", (search or "").lower())[:MAX_WORDS]
    if (search or "").strip() and not words:
        return [], 0
    params: dict[str, Any] = {f"w{i}": w for i, w in enumerate(words)}
    where = ["true", *(f"contains(search, $w{i})" for i in range(len(words)))]
    if category is not None:
        where.append("category = $category")
        params["category"] = category
    if status != "all":
        where.append("alive" if status == "open" else "NOT alive")
    if ids is not None:
        where.append("fund_id IN (SELECT unnest($ids::BIGINT[]))")
        params["ids"] = list(ids)
    clause = " AND ".join(where)
    # The shortest name is the closest match: "hdfc mid cap" should not lead with "Large & Mid Cap".
    order = f"length(name), {_ORDER[sort]}" if words and sort == "name" else _ORDER[sort]
    rows = db.query(
        f"SELECT {_CARD} FROM funds WHERE {clause} "  # noqa: S608 - fixed fragments only
        f"ORDER BY {order}, fund_id LIMIT $limit OFFSET $offset",
        {**params, "limit": limit, "offset": offset},
    )
    total = db.query(f"SELECT count(*) AS n FROM funds WHERE {clause}", params)  # noqa: S608
    return rows, total[0]["n"]


def fund(db: Snapshot, fund_id: int) -> Row | None:
    who = {"id": fund_id}
    found = db.query(
        f"""SELECT {_CARD}, r2, direct_q, regular_q,
                   direct_months, regular_months,
                   direct_3y, regular_3y, mix_3y, direct_5y, regular_5y, mix_5y,
                   direct_10y, regular_10y, mix_10y
            FROM funds WHERE fund_id = $id""",  # noqa: S608
        who,
    )
    if not found:
        return None
    row = found[0]
    returns = [
        {"years": y, **{k: row.pop(f"{k}_{y}y") for k in ("direct", "regular", "mix")}}
        for y in (3, 5, 10)
    ]
    return row | {
        "returns": returns,
        "mix": db.query(
            "SELECT label, weight FROM mixes WHERE fund_id = $id ORDER BY weight DESC, label", who
        ),
        "growth": db.query(
            "SELECT month, regular, direct, mix FROM growth WHERE fund_id = $id ORDER BY month", who
        ),
    }


def lookup(db: Snapshot) -> list[Row]:
    """Every plan of every open fund. Sent whole, so that no request says which funds are owned."""
    funds: dict[int, Row] = {
        f["fund_id"]: f | {"plans": []}
        for f in db.query(
            "SELECT fund_id, name, category, search, commission, regular_verdict, direct_verdict "
            "FROM funds "
            "WHERE fund_id IN (SELECT fund_id FROM plans) ORDER BY fund_id"
        )
    }
    for plan in db.query("SELECT * FROM plans ORDER BY fund_id, isin"):
        fund = funds[plan.pop("fund_id")]
        fund["taxed_as_equity"] = plan.pop("taxed_as_equity")
        fund["plans"].append(plan)
    return list(funds.values())
