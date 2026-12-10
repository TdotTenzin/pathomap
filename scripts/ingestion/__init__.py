"""Source-agnostic ingestion primitives.

This package holds code shared by the external-source adapters in
``scripts/sources/``: cache-aware HTTP helpers, small normalisation utilities
and the source registry used for attribution. Adapters stay thin; they own
request shapes and response parsing, not retry or cache policy.
"""

from __future__ import annotations

__all__ = [
    "http_cache",
    "identifier_mapper",
    "models",
    "normalizer",
    "source_registry",
    "staging",
]
