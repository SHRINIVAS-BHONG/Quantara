# Architecture

```mermaid
flowchart LR
    subgraph Server
        M[AMFI price files] -->|one per month, resumable| I[ingest]
        I --> R[(data/nav: files as published)]
        R --> B[build: universe, cost, skill, backtest, lookup]
        B -->|atomic publish| S[(versioned snapshots)]
        S --> A[FastAPI]
    end
    subgraph Browser
        P[Statement PDF] --> T[statement.ts: rows, checked against printed balances]
        T --> F[portfolio.ts: units still held and their cost]
        F --> N[planner.ts: what to switch, and when]
    end
    A -->|every fund's commission and prices| F
```

| Path | Responsibility |
|---|---|
| `frontend/src/pdf.ts`, `statement.ts` | PDF to words, words to transactions |
| `frontend/src/portfolio.ts` | Transactions to units still held, their cost, and gains already taken |
| `frontend/src/tax.ts` | Every tax rule and rate, in one place |
| `frontend/src/planner.ts` | The switch plan |
| `frontend/src/offline.ts` | Fetches everything a plan needs before a statement is chosen |
| `frontend/src/seal.ts` | Cuts the tab off from the network before a statement is read |
| `frontend/src/guide.tsx` | What helps a visitor find the way: the three steps, the parts of a long page, and the next step that ends each one |
| `frontend/src/kept.ts` | Keeps the open plan and its settings while you visit other pages. Memory only: a reload clears it |
| `frontend/src/visuals` | One file for each picture, drawn from the planner's own output |
| `src/quantara/ingest` | HTTP client, AMFI parser, resumable download |
| `src/quantara/analytics` | Commission, skill and backtest. No network or web code |
| `src/quantara/analytics/gates.py` | The checks a build must pass |
| `src/quantara/warehouse` | Published snapshots, source hashes and the result hash |
| `src/quantara/api` | HTTP contracts and serving |
| `tests/planner_reference.py` | The exact solver the planner is graded against |

## Decisions

**The raw layer is the original files.** 248 compressed text files take 56 MB and parse in seconds, so a
database would add a schema to migrate and nothing else. Any figure can be checked by opening the file it
came from.

**A file is validated before it is stored.** AMFI can answer with an error page and a success code. The
month is parsed first, and only a file the build can read reaches the disk. A failed month leaves no trace,
so the next run fetches it again.

**The build refuses incomplete data.** An early version treated 2010 and 2021 as neighbouring months while
files were still downloading, and reported 500% monthly returns. Months are now compared by calendar, and a
gap stops the build.

**Using redundancy to audit the source.** Two plans of one fund must move together. That turns every pair
into a check on the official data, which is how a mislabelled plan was found.

**A bad build cannot replace a good one.** Checks run on the finished result, before it is published. A failure
leaves the live snapshot alone. `--force` publishes anyway, and the failed check then shows on the site.

**Every number has a trail.** A snapshot stores the SHA-256 of each source file and one hash over all results, so
a build can be repeated and compared.

**Immutable snapshots.** Each build writes a new DuckDB file and atomically swaps a pointer. The API never
sees a half-built state, a bad build is rolled back by editing the pointer, and the version doubles as an
ETag.

**The statement never leaves the browser.** It holds a PAN and a full financial history, so the safest server
is one that never sees it. That is why the PDF reader and the planner are TypeScript, not Python. The browser
fetches the list of every fund, not just the ones owned, so even the request reveals nothing. All
of this is fetched before a statement is chosen. The tab then adds a policy to itself that blocks every request,
which the browser will not let it undo. See [PRIVACY.md](PRIVACY.md) for the details and the limits.

**One colour for each plan.** Regular is marigold and Direct is blue in every chart, and the top of the page
wears the colour of the plan it is about, so it changes from one to the other when a plan is ready. The pair
and the shades used for dates pass checks for the common kinds of colour blindness in both themes. Charts
can be read with the arrow keys, and motion is left out for anyone who has asked their device for less.

**The planner is a search, graded by an exact solver.** Integer optimisation finds the best plan but is too
slow and too large to ship to a phone. The search takes under a second on 25 years of history. The exact
solver lives in the tests, in another language, so a mistake would have to be made twice to go unnoticed.

**A statement is trusted only if it adds up.** Any PDF reader will sometimes misread a page. The statement
prints a running balance on every row, which acts as a checksum. A page heading once read as a transaction,
and this is what caught it.

**Say why, or leave it out.** A holding with an unknown cost could be planned with a guess. It is listed with
the reason instead, because a wrong unit count costs someone real tax.

**No AI chat.** An earlier version had one. It added a paid dependency and a way to be wrong, and answered
nothing the plan does not.
