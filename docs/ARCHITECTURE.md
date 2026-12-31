# Architecture

```mermaid
flowchart LR
    M[Manifold API] -->|rate-limited, resumable| I[ingest]
    I --> R[(raw.duckdb)]
    R --> B[build: score, backtest, consensus]
    B -->|atomic publish| S[(versioned snapshots)]
    S --> Q[queries]
    Q --> A[FastAPI]
    Q --> T[analyst tools]
    T <--> G[LangGraph analyst]
    G --> A
    A --> D[React dashboard]
```

| Path | Responsibility |
|---|---|
| `src/quantara/ingest` | HTTP client, parsing, resumable pipeline |
| `src/quantara/warehouse` | Raw store and published snapshots |
| `src/quantara/analytics` | The method. No network or web code |
| `src/quantara/queries.py` | Every read, shared by the API and the analyst |
| `src/quantara/agent` | Tools, graph and the number check |
| `src/quantara/api` | HTTP contracts and serving |
| `frontend` | Dashboard, typed from the API schema |

## Decisions

**DuckDB rather than Postgres.** The workload is one batch writer, then read-only analytics over a
few million rows. An embedded columnar store does that with nothing to operate. It would be the
wrong choice with many concurrent writers.

**Immutable snapshots.** DuckDB allows one writing process per file. Instead of sharing a file, each
build writes a new one and atomically swaps a pointer. The API never sees a half-built state, a bad
build can be rolled back by editing the pointer, and the version doubles as an ETag.

**Resuming by asking what is missing.** There is no job state to corrupt. Each stage queries the
store for work not yet done, and a market's bets are saved in one transaction with the marker that
says they are complete.

**A sliding window for requests.** Batches waited on their slowest member, and one market with
thousands of bets held up a hundred others. A window of in-flight requests removed that wait.

**One module for reads.** The dashboard and the analyst call the same functions, so an answer cannot
contradict the page beside it.

**Checking the analyst's numbers.** Language models invent figures. A verification node extracts
every number and date from the draft and looks for it in the tool results, allowing for rounding.
Unsupported numbers go back to the model once. Any that survive are shown to the reader. This does
not catch a real number attached to the wrong person, so the lookups are shown too.

**Untrusted text.** Market questions and usernames are written by strangers and reach the model. The
tools are read-only queries over public data, so a successful prompt injection could at worst
produce a bad answer.

## Adding a source

1. Write a parser producing `MarketRow` and `BetRow` (see `ingest/manifold.py`). `amount` is what
   was paid, and `shares` pay 1 if right. Sales are negative in both.
2. Add a pipeline that saves them through `RawStore`.

Nothing after the raw store knows where data came from. Polymarket and Kalshi are natural next
sources. Neither was reachable from the network this was developed on, so no adapter is included
rather than shipping one that was never run.
