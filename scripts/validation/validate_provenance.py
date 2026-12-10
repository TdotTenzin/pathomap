"""Validate provenance for staged external records."""

from __future__ import annotations

import re
from typing import Iterable

MAPPING_STATUSES = {"mapped", "partial", "unmapped", "ambiguous", "rejected"}
SHA256_PATTERN = re.compile(r"^[0-9a-f]{64}$")
DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}:\d{2}Z?)?$")


def is_iso_timestamp(value: object) -> bool:
    """Return whether ``value`` looks like an ISO date or UTC timestamp."""
    return isinstance(value, str) and bool(DATE_PATTERN.match(value))


def validate_staging_records(rows: Iterable[dict]) -> list[str]:
    """Return errors for malformed ``external_records`` staging rows."""
    errors: list[str] = []
    seen: set[tuple[str, str]] = set()

    for index, row in enumerate(rows):
        label = f"external record {index}"
        if not isinstance(row, dict):
            errors.append(f"{label}: expected an object")
            continue
        source = row.get("source_database")
        record_id = row.get("source_record_id")
        if not source:
            errors.append(f"{label}: source_database is required")
        if not record_id:
            errors.append(f"{label}: source_record_id is required")

        marker = (str(source), str(record_id))
        if marker in seen:
            errors.append(f"{label}: duplicate staged record {source}:{record_id}")
        else:
            seen.add(marker)

        if row.get("record_type") not in {"interaction", "protein", "annotation", "study"}:
            errors.append(f"{label}: invalid record_type {row.get('record_type')!r}")
        if row.get("mapping_status") not in MAPPING_STATUSES:
            errors.append(f"{label}: invalid mapping_status {row.get('mapping_status')!r}")
        if row.get("mapping_status") == "mapped" and not row.get("mapped_entity_id"):
            errors.append(f"{label}: mapped records need a mapped_entity_id")
        if not is_iso_timestamp(row.get("retrieved_at")):
            errors.append(f"{label}: retrieved_at must be an ISO date/timestamp")
        digest = row.get("payload_sha256")
        if not isinstance(digest, str) or not SHA256_PATTERN.match(digest):
            errors.append(f"{label}: payload_sha256 must be a lowercase hex SHA-256")
        if not isinstance(row.get("payload"), str) or not row.get("payload"):
            errors.append(f"{label}: payload must be canonical JSON text")

    return errors
