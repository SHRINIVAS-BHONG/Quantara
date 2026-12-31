# Quantara

**Who is actually good at predicting the future, and who just got lucky?**

Prediction market leaderboards rank people by profit. Profit grows with bet size, rewards backing
favourites, and among thousands of traders some will be lucky for months. Quantara scores people by
how much better their bets were than the market price, says how sure it is, and tests its own
rankings on bets placed later.

It runs on real bets from [Manifold](https://manifold.markets), a play-money prediction market with
a public API. No API key is needed.

## Results

> **Pending.** The first full run on real data is in progress. Measured results will go here,
> whether or not they favour the method.

## What it does

- **Scores forecasters** with empirical-Bayes shrinkage, errors clustered by resolution day, and
  false discovery control, giving each a verdict: skilled, unproven or losing.
- **Tests itself** with a walk-forward backtest against rankings by profit, return, win rate and
  stake, plus a placebo test on real data with the skill removed.
- **Compares skilled people's positions with open market prices**, and reports whether doing so has
  improved forecasts in the past.
- **Answers questions** through a LangGraph analyst. Every number in its answer is checked against
  the data it looked up.

[How the method works](docs/METHODOLOGY.md) · [Architecture and decisions](docs/ARCHITECTURE.md)

## Run it

You need [uv](https://docs.astral.sh/uv/) and Node 22 or later.

```bash
uv sync
npm --prefix frontend ci
npm --prefix frontend run build

uv run quantara ingest   # two years of bets; rate-limited, so allow about 45 minutes
uv run quantara build    # score, backtest and publish
uv run quantara serve    # http://127.0.0.1:8000
```

You can interrupt `ingest` and run it again; it continues where it stopped. For a quicker first look,
set `QUANTARA_SINCE` to a later date, but leave at least a year for the backtest.

With Docker:

```bash
docker compose run --rm refresh   # ingest and build
docker compose up web             # http://127.0.0.1:8000
```

The analyst is optional. Copy `.env.example` to `.env` and set `OPENROUTER_API_KEY`.

## Develop

```bash
uv run pytest
uv run ruff check src tests
uv run mypy
npm --prefix frontend test
npm --prefix frontend run dev     # with `quantara serve` running
```

After changing the API, regenerate the dashboard's types:

```bash
uv run quantara openapi > frontend/openapi.json
npm --prefix frontend run types
```

## Limits

Manifold uses play money, so results may not carry over to real-money markets. The backtest shows
whether skill persists, not what copying someone would earn. This is not financial advice.

MIT licensed.
