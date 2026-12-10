"""External source adapters.

Each module owns one provider: request shapes, pagination, response parsing
and normalisation into PathoMap records. Shared retry/cache policy lives in
``scripts/ingestion/``.
"""

from __future__ import annotations

__all__ = ["hpidb", "intact", "interpro", "phibase", "string", "uniprot"]
