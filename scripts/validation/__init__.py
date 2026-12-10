"""Validators for imported records and provenance.

These are pure functions so build stages, adapters and tests share one set of
rules. They return a list of human-readable errors; callers decide whether an
error fails the build or is reported as a warning.
"""

from __future__ import annotations

__all__ = ["validate_identifiers", "validate_interactions", "validate_provenance"]
