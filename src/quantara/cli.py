"""Command line entry point: `quantara --help`."""

import asyncio
import logging
from typing import Annotated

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
    """Download official month-end prices that are not on disk yet. Safe to interrupt."""
    from quantara.ingest.pipeline import run

    typer.echo(asyncio.run(run(get_settings())))


@app.command()
def build(
    force: Annotated[bool, typer.Option(help="Publish even if a check fails.")] = False,
) -> None:
    """Measure costs and skill, check the result and publish a new snapshot."""
    from quantara.analytics.build import build as run_build
    from quantara.analytics.gates import GateError

    try:
        typer.echo(run_build(get_settings(), force=force))
    except GateError as error:
        typer.echo(str(error), err=True)
        raise typer.Exit(1) from None


@app.command()
def verify() -> None:
    """Rebuild from the raw files and confirm that the published numbers come out the same."""
    from quantara.analytics.build import verify as run_verify

    if different := run_verify(get_settings()):
        typer.echo("\n".join(different), err=True)
        raise typer.Exit(1)
    typer.echo("Every source file and every published number matches.")


@app.command()
def audit(months: Annotated[int, typer.Option(min=1, max=24)] = 5) -> None:
    """Download random past months again and compare them with the stored files."""
    from quantara.ingest.pipeline import audit as run_audit

    found = asyncio.run(run_audit(get_settings(), months))
    for r in found:
        typer.echo(
            f"{r.month}: {r.plans} plans, {r.changed} changed, {r.missing} missing, {r.added} added"
        )
    if any(r.changed or r.missing or r.added for r in found):
        raise typer.Exit(1)


@app.command()
def serve(host: str = "127.0.0.1", port: int = 8000) -> None:
    """Serve the API, and the dashboard if it has been built."""
    import uvicorn

    # No access log: it would record which funds each address looked at.
    uvicorn.run("quantara.api.app:create_app", factory=True, host=host, port=port, access_log=False)


@app.command()
def openapi() -> None:
    """Print the API schema, from which the dashboard's types are generated."""
    import json

    from quantara.api.app import create_app

    typer.echo(json.dumps(create_app().openapi(), indent=2))
