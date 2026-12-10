"""Small, source-agnostic normalisation helpers.

These are deliberately minimal. Biological meaning lives in the source
adapters and the annotation/evidence classifiers; this module only removes
whitespace, coerces scalar values and deduplicates records deterministically.
"""

from __future__ import annotations

from typing import Any, Callable, Hashable, Iterable, Optional, TypeVar

T = TypeVar("T")


def clean_text(value: Any) -> str:
    """Return ``value`` stripped, or ``""`` when it is not a string."""
    return value.strip() if isinstance(value, str) else ""


def normalize_accession(value: Any) -> Optional[str]:
    """Return a whitespace-free accession, or ``None`` when it is empty.

    Case is preserved: UniProt and InterPro accessions are case-sensitive
    identifiers and must not be upper-cased for matching.
    """
    text = clean_text(value)
    return text or None


def as_float(value: Any) -> Optional[float]:
    """Coerce a numeric value to ``float``, returning ``None`` on failure."""
    if isinstance(value, bool):
        # bool is excluded because isinstance(True, int) is True in Python.
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def dedupe(
    records: Iterable[T],
    key: Callable[[T], Optional[Hashable]],
) -> list[T]:
    """Drop duplicates by ``key`` while preserving first-seen order.

    Records whose key is ``None`` are kept: they cannot be compared, so
    dropping them would silently lose data.
    """
    seen: set[Hashable] = set()
    result: list[T] = []
    for record in records:
        marker = key(record)
        if marker is None:
            result.append(record)
            continue
        if marker in seen:
            continue
        seen.add(marker)
        result.append(record)
    return result
