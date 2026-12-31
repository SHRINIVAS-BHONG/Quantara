"""Command line entry point: `quantara --help`."""

import asyncio
import logging

import structlog
import typer

from quantara.config import get_settings

app = typer.Typer(no_args_is_help=True, help=__doc__, pretty_exceptions_show_locals=False)


@app.callback()
def _configure() -> None:
    level = logging.getLevelNamesMapping().get(get_settings().log_level.upper(), logging.INFO)
    structlog.configure(wrapper_class=structlog.make_filtering_bound_logger(level))
    logging.getLogger("httpx").setLevel(logging.WARNING)


@app.command()
def ingest() -> None:
    """Download new markets and bets. Safe to interrupt and re-run."""
    from quantara.ingest.pipeline import run

    typer.echo(asyncio.run(run(get_settings())))


@app.command()
def build() -> None:
    """Score forecasters, run the backtests and publish a new snapshot."""
    from quantara.analytics.build import build as run_build

    typer.echo(run_build(get_settings()))


@app.command()
def serve(host: str = "127.0.0.1", port: int = 8000) -> None:
    """Serve the API, and the dashboard if it has been built."""
    import uvicorn

    uvicorn.run("quantara.api.app:create_app", factory=True, host=host, port=port)


@app.command()
def ask(question: str) -> None:
    """Ask the analyst a question about the current snapshot."""
    from quantara.agent.graph import Analyst
    from quantara.warehouse.snapshot import Snapshot

    settings = get_settings()
    analyst = Analyst.from_settings(settings, Snapshot(settings.snapshot_dir))
    answer = asyncio.run(analyst.ask(question))
    typer.echo(answer.text)
    if answer.unverified:
        typer.echo(f"\nNot found in the data: {', '.join(answer.unverified)}", err=True)


@app.command()
def openapi() -> None:
    """Print the API schema, from which the dashboard's types are generated."""
    import json

    from quantara.api.app import create_app

    typer.echo(json.dumps(create_app().openapi(), indent=2))
