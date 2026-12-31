"""The analyst with a scripted model, so the loop and the number check are tested offline."""

import json
from typing import Any

import pytest
from fastapi.testclient import TestClient
from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage
from langchain_core.outputs import ChatGeneration, ChatResult

from quantara.agent.graph import MAX_LOOKUPS, Analyst
from quantara.agent.grounding import unverified_numbers
from quantara.agent.tools import make_tools
from quantara.api.app import create_app
from quantara.warehouse.snapshot import Snapshot

pytestmark = pytest.mark.xdist_group("snapshot")


class Scripted(BaseChatModel):
    replies: list[AIMessage]
    seen: list[Any]
    offered_tools: bool = False

    @property
    def _llm_type(self) -> str:
        return "scripted"

    def bind_tools(self, tools, **_):
        return self.model_copy(update={"offered_tools": True})

    def _generate(self, messages, stop=None, run_manager=None, **_):
        self.seen.append((list(messages), self.offered_tools))
        reply = self.replies[min(len(self.seen), len(self.replies)) - 1]
        return ChatResult(generations=[ChatGeneration(message=reply.model_copy())])


def call(name: str, **args) -> AIMessage:
    return AIMessage("", tool_calls=[{"name": name, "args": args, "id": f"c-{name}"}])


@pytest.fixture
def db(published):
    snapshot = Snapshot(published.snapshot_dir)
    yield snapshot
    snapshot.close()


async def test_answers_from_tool_results(db):
    n = db.report("summary")["n_forecasters"]
    model = Scripted(
        replies=[call("get_evidence", report="summary"), AIMessage(f"We scored {n} people.")],
        seen=[],
    )
    answer = await Analyst(model, db).ask("How many people are scored?")
    assert answer.text == f"We scored {n} people."
    assert answer.unverified == []


async def test_invented_number_is_sent_back_and_corrected(db):
    model = Scripted(
        replies=[
            call("get_evidence", report="summary"),
            AIMessage("The top trader made 987,654 mana."),
            AIMessage("I could not find that."),
        ],
        seen=[],
    )
    events = [e async for e in Analyst(model, db).stream("Who made most?")]
    assert [e["type"] for e in events] == ["lookup", "checking", "answer"]
    assert events[1]["unverified"] == ["987,654"]
    assert events[2] == {"type": "answer", "text": "I could not find that.", "unverified": []}


async def test_stubborn_invention_is_flagged_to_the_reader(db):
    answer = await Analyst(Scripted(replies=[AIMessage("It is 987654.")], seen=[]), db).ask("?")
    assert answer.unverified == ["987654"]


async def test_endless_lookups_are_cut_off(db):
    looping = [call("get_evidence", report="summary")] * MAX_LOOKUPS + [AIMessage("Done.")]
    model = Scripted(replies=looping, seen=[])
    assert (await Analyst(model, db).ask("loop")).text == "Done."
    assert model.seen[-1][1] is False  # The last turn was not offered any tools.


async def test_bad_tool_calls_are_reported_to_the_model_not_raised(db):
    model = Scripted(
        replies=[
            call("no_such_tool"),
            call("rank_forecasters", sort="nonsense"),
            call("get_forecaster", username="user1"),
            AIMessage("ok"),
        ],
        seen=[],
    )
    assert (await Analyst(model, db).ask("x")).text == "ok"
    assert "error" in model.seen[1][0][-1].content
    assert "error" in model.seen[2][0][-1].content
    assert '"username": "User1"' in model.seen[3][0][-1].content


def test_ask_endpoint_streams_and_is_throttled(published, db):
    analyst = Analyst(Scripted(replies=[AIMessage("Hello.")], seen=[]), db)
    with TestClient(create_app(published, analyst)) as c:
        reply = c.post("/api/ask", json={"question": "hello?"})
        event = json.loads(reply.text.removeprefix("data: "))
        assert event == {"type": "answer", "text": "Hello.", "unverified": []}
        codes = [c.post("/api/ask", json={"question": "hello?"}).status_code for _ in range(10)]
    assert codes[-1] == 429
    assert codes[0] == 200


async def test_every_tool_answers_from_the_snapshot(db):
    tools = {t.name: t for t in make_tools(db)}
    ranked = await tools["rank_forecasters"].ainvoke({"limit": 500, "verdict": "skilled"})
    assert 0 < len(ranked["forecasters"]) <= 25
    assert ranked["total_matching"] == db.report("summary")["n_skilled"]

    markets = await tools["find_open_markets"].ainvoke({"search": "event", "limit": 3})
    assert len(markets) == 3
    detail = await tools["get_open_market"].ainvoke({"market_id": markets[0]["market_id"]})
    assert detail["adjusted"] == markets[0]["adjusted"]
    assert "error" in await tools["get_open_market"].ainvoke({"market_id": "nope"})

    typo = await tools["get_forecaster"].ainvoke({"username": "User1x"})
    assert typo == {"error": "not found", "similar": []}
    near = await tools["get_forecaster"].ainvoke({"username": "ser5"})
    assert "User5" in near["similar"]


EVIDENCE = [{"edge": 0.0523, "profit": 12345.6, "day": "2026-03-01", "users": ["a", "b", "c"]}]


@pytest.mark.parametrize(
    ("text", "missing"),
    [
        ("An edge of 5.2% and 12,346 mana", []),
        ("An edge of 0.05", []),
        ("Lost 5.23 cents by 2026-03-01", []),
        ("1. first\n2. second, of 3 users", []),
        ("An edge of 5.3%", ["5.3"]),
        ("On 2026-04-01", ["2026-04-01"]),
        ("[link](https://x.test/99) then 77", ["77"]),
        ("You asked about 42", []),
    ],
)
def test_number_check(text, missing):
    assert unverified_numbers(text, EVIDENCE, question="what about 42?") == missing
