"""Checks that every number in an answer appears in the data the analyst actually looked at.

This catches invented figures. It cannot catch a real figure attributed to the wrong person, which
is why the dashboard always shows the tool calls beside the answer.
"""

import json
import re
from collections.abc import Iterable, Iterator
from typing import Any

_DATE = re.compile(r"\b\d{4}-\d{2}(?:-\d{2})?\b")
_NUMBER = re.compile(r"(?<![\w.])[-−+]?\d[\d,]*(?:\.\d+)?(?:e-?\d+)?(?![\w])", re.IGNORECASE)
_LIST_MARKER = re.compile(r"^\s*\d+[.)]\s", re.MULTILINE)
_LINK = re.compile(r"\]\([^)]*\)|https?://\S+")


def _leaves(value: Any) -> Iterator[Any]:
    if isinstance(value, dict):
        for item in value.values():
            yield from _leaves(item)
    elif isinstance(value, list):
        yield len(value)
        for item in value:
            yield from _leaves(item)
    else:
        yield value


def _parse(token: str) -> tuple[float, int]:
    """The value, and how many decimals the writer chose to show."""
    clean = token.replace(",", "").replace("−", "-")
    mantissa = clean.lower().split("e")[0]
    decimals = len(mantissa.split(".")[1]) if "." in mantissa else 0
    if "e" in clean.lower():
        decimals -= int(clean.lower().split("e")[1])
    return float(clean), decimals


def unverified_numbers(answer: str, evidence: Iterable[Any], question: str = "") -> list[str]:
    known: list[float] = []
    texts = [question]
    for leaf in _leaves(list(evidence)):
        if isinstance(leaf, bool) or leaf is None:
            continue
        if isinstance(leaf, int | float):
            known.append(float(leaf))
        else:
            texts.append(str(leaf))
    text = "\n".join(texts)
    known += [_parse(t)[0] for t in _NUMBER.findall(_DATE.sub(" ", text))]

    prose = _LINK.sub(" ", _LIST_MARKER.sub(" ", answer))
    missing = [d for d in _DATE.findall(prose) if d not in text]
    for token in _NUMBER.findall(_DATE.sub(" ", prose)):
        value, decimals = _parse(token)
        # Accept rounding to the digits shown, and a fraction written as a percentage. The sign is
        # ignored because prose carries it in words, as in "lost 4 cents".
        tolerance = 0.5 * 10.0**-decimals * 1.001
        if not any(abs(abs(k * s) - abs(value)) <= tolerance for k in known for s in (1, 100)):
            missing.append(token)
    return list(dict.fromkeys(missing))


def encode(value: Any) -> str:
    def shrink(v: Any) -> Any:
        if isinstance(v, float):
            return float(f"{v:.4g}")
        if isinstance(v, dict):
            return {k: shrink(x) for k, x in v.items()}
        if isinstance(v, list):
            return [shrink(x) for x in v]
        return v

    return json.dumps(shrink(value), default=str, ensure_ascii=False)
