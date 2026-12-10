"""Shared result objects for source adapters."""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class IngestResult:
    """Normalized output of one source adapter run."""

    source: str
    status: str = "ok"  # ok | skipped | failed
    note: str = ""
    records_read: int = 0
    evidence: list[dict] = field(default_factory=list)
    annotations: list[dict] = field(default_factory=list)
    staging: list[dict] = field(default_factory=list)

    @property
    def mapped(self) -> int:
        """Number of staged records that resolved to a curated entity."""
        return sum(1 for row in self.staging if row.get("mapping_status") == "mapped")

    @property
    def unmapped(self) -> int:
        """Number of staged records retained because they could not be mapped."""
        return sum(
            1
            for row in self.staging
            if row.get("mapping_status") in {"unmapped", "ambiguous", "partial"}
        )

    def summary(self) -> dict:
        """Return a compact, JSON-serialisable run summary."""
        return {
            "source": self.source,
            "status": self.status,
            "note": self.note,
            "records_read": self.records_read,
            "evidence_rows": len(self.evidence),
            "annotation_rows": len(self.annotations),
            "staged_rows": len(self.staging),
            "mapped_rows": self.mapped,
            "unmapped_rows": self.unmapped,
        }
