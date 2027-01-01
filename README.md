# Quantara

**You are paying commission on your mutual funds every year. This works out how to stop, with the least tax.**

Most Indian mutual funds come in two versions. The *Regular* plan pays a yearly commission to whoever sold
it. The *Direct* plan holds the same shares under the same manager and does not. Moving from one to the
other counts as a sale, so people who know about the commission still put it off for fear of the tax.

Drop in your account statement and Quantara tells you which units to switch, in which folio, and when.
The statement is read in your browser and never uploaded. Before it is opened, the tab blocks its own network
requests, and a button lets you test that. [How the privacy works, and its limits](docs/PRIVACY.md).

![₹10 lakh in the two plans of one real fund ended ₹13.3 lakh apart](docs/landing.png)

## What you get

- **A plan you can weigh.** Three ways to switch, the tax each one costs, and how far ahead you would be in
  any year you sell. Change the years or the growth and it all moves.
- **A list you can act on.** Units to copy into the fund house's form, how much of the year's tax-free
  allowance each step uses, calendar reminders for the dates that matter, and a sheet to print.
- **A reason for every unit.** Each purchase is drawn in the order it has to be sold, with the part
  that is taxable gain filled in.

![A switch plan made from the sample statement](docs/plan.png)

## Finding your way

| Page | What it is for |
|---|---|
| **Home** | What the problem is, which plan you have, and where to start |
| **My cost** | Type in your funds and see what commission takes. No statement needed |
| **My plan** | Open your statement, then follow the steps. Options, your funds and the privacy test each have their own part |
| **Funds** | Look up any fund's commission and record |
| **Proof** | Four questions about the claims here, each answered first and then shown in full |

## Why it needs working out

Switch everything today and you may pay lakhs in tax. Wait, and the commission keeps running. The best
answer depends on when each unit was bought, on ₹1.25 lakh of gains being tax-free each year, on lock-ins,
and on a rule that the oldest units in a folio always go first.

For the sample investor above, with ₹51 lakh in three Regular plans and ten years to go:

| | Tax to switch | Better off by, after all tax |
|---|---|---|
| Switch everything as soon as possible | ₹3.6 lakh | ₹1.8 lakh |
| **Only what is tax-free each year** (suggested) | **None** | **₹3.0 lakh** |
| Pay some tax now, the rest tax-free each year | ₹2.8 lakh | ₹3.9 lakh |

The last row ends highest, but it means paying ₹2.8 lakh now for about ₹84,000 more in ten years, if the
growth arrives. Quantara shows that choice and does not push it.

## Does the planner get it right?

It is graded against a separate program that finds the exact best plan by integer optimisation. On 200
made-up portfolios of up to three funds:

| Plan | Share of the best possible benefit | Tax paid, all 200 together |
|---|---|---|
| Best plan the planner finds | 99.8% | ₹75 lakh |
| **Plan it suggests** | **95.5%** | **₹30 lakh** |
| Switch everything as soon as possible | 71.2% | ₹1.41 crore |

It has never claimed more than the exact best. Switching everything at once left 13 of the 200 worse off
than doing nothing.

## What the commission costs

Measured from 1.2 million official month-end prices published by [AMFI](https://www.amfiindia.com), covering
April 2006 to November 2026 and including 229 equity funds that no longer exist.

| Question | Answer |
|---|---|
| What does a Regular plan cost? | **1.24% a year** for the typical fund (0.63% to 1.72% for the middle 90%) |
| Is it ever the better deal? | **No.** Regular returned less in all 531 funds that could be compared |
| Do managers earn it back? | **Not provably.** 0 of 331 Regular plans beat their mix of index funds by more than luck |

That test is strict. It would find 58% of managers who are really 5% a year ahead, but only 14% of those 3% ahead.
Some managers probably do have skill. The data cannot say which, and the commission is certain.

The Proof page shows every test behind these answers, including the ones that weaken them.

## Run it

You need [uv](https://docs.astral.sh/uv/) and Node 22. There are no accounts and no API keys.

```bash
uv sync
npm --prefix frontend ci && npm --prefix frontend run build
uv run quantara ingest   # about 250 small files from AMFI, a few minutes; safe to interrupt
uv run quantara build    # under a minute; refuses to publish if a check fails
uv run quantara serve    # http://127.0.0.1:8000
```

Two more commands test the data itself: `quantara verify` rebuilds everything and confirms the published numbers,
and `quantara audit` checks whether the source has rewritten its history.

Or with Docker: `docker compose run --rm refresh`, then `docker compose up web`.

No statement to hand? **See an example plan** on the home page uses a made-up investor with real funds and real prices.

## How it works

1. **Read the statement.** CAMS and KFintech send one PDF covering every fund house. Its layout is rebuilt
   from the position of each word. Each fund's units are then added up row by row, and a fund whose total
   does not match the balance printed on the statement is left out, with the reason.
2. **Rebuild the tax position.** What you paid for each unit still held, oldest first, with stamp duty, the
   31 January 2018 price rule and the three-year ELSS lock-in.
3. **Measure the commission.** The yearly gap between the two plans' returns. Nothing is estimated.
4. **Plan.** Search over how much tax to accept in each tax year, and within that, switch the units that
   stop the most commission per rupee of tax.

The method and its limits are in [docs/METHODOLOGY.md](docs/METHODOLOGY.md). Design decisions are in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

**Stack:** TypeScript, React 19, pdf.js, Python 3.12, polars, NumPy, SciPy, DuckDB, FastAPI, Docker.

## Development

```bash
uv run pytest                   # builds a small fake fund industry with known answers and checks them
uv run ruff check src tests scripts && uv run mypy
npm --prefix frontend test      # includes the 200 graded portfolios
```

To test the privacy claims in a real browser, with the site running:
`node scripts/check_privacy.mjs http://127.0.0.1:8000 <path to Chrome>`

After changing the API: `uv run quantara openapi > frontend/openapi.json && npm --prefix frontend run types`.
After a Budget: update `frontend/src/tax.ts` and the rates in `tests/planner_reference.py`, then run
`uv run python tests/planner_reference.py`.

## Limits

- The reader has been tested on generated statements in the CAMS and KFintech layout, not yet on a wide
  range of real ones. If the units do not add up it says so instead of guessing.
- It covers open Indian equity funds. Debt funds and funds that invest abroad are taxed differently and are
  listed but not planned.
- Tax rates are those for 2026-27, without the surcharge on incomes above ₹50 lakh.

This is arithmetic, not financial or tax advice. Price data belongs to AMFI and is downloaded by each user,
not redistributed here. Quantara is not affiliated with AMFI, CAMS, KFintech or any fund house.
