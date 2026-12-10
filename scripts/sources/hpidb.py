"""HPIDB adapter (gated).

HPIDB exports PSI-MITAB, so the IntAct parser is reused with a different
source label. The provider has had availability problems, so the adapter never
runs implicitly: the build passes the downloaded file only when it exists, and
a missing file is reported as ``skipped`` rather than treated as an error.
"""

from __future__ import annotations

from pathlib import Path

from ingestion.identifier_mapper import EntityIndex
from ingestion.models import IngestResult
from sources import intact

SOURCE = "hpidb"
LABEL = "HPIDB"


def check_available(path: Path) -> str | None:
    """Return a skip note when the HPIDB download is not usable."""
    if not path.exists():
        return "no HPIDB download configured (see docs/DATA_INTEGRATION_PLAN.md, Phase D)"
    if not path.is_file() or path.stat().st_size == 0:
        return f"HPIDB download is empty: {path}"
    return None


def ingest(
    text: str,
    *,
    retrieved_at: str,
    index: EntityIndex,
    interactions_by_pair: dict[tuple[str, str], str],
) -> IngestResult:
    """Map an HPIDB MITAB export onto curated interactions."""
    return intact.ingest(
        text,
        retrieved_at=retrieved_at,
        index=index,
        interactions_by_pair=interactions_by_pair,
        source=SOURCE,
        label=LABEL,
    )
