"""Validate ``external_identifiers`` rows."""

from __future__ import annotations

from typing import Iterable

ENTITY_TYPES = {
    "pathogen",
    "effector",
    "host_protein",
    "host_target",
    "interaction",
    "reference",
}


def validate_external_identifiers(rows: Iterable[dict]) -> list[str]:
    """Return errors for malformed or duplicate external identifier rows."""
    errors: list[str] = []
    seen: set[tuple[str, str, str, str]] = set()
    primary: set[tuple[str, str]] = set()

    for index, row in enumerate(rows):
        label = f"external identifier row {index}"
        if not isinstance(row, dict):
            errors.append(f"{label}: expected an object")
            continue
        entity_type = row.get("entity_type")
        entity_id = row.get("entity_id")
        source = row.get("source_database")
        accession = row.get("accession")

        if entity_type not in ENTITY_TYPES:
            errors.append(f"{label}: invalid entity_type {entity_type!r}")
        if not isinstance(entity_id, str) or not entity_id:
            errors.append(f"{label}: entity_id is required")
        if not isinstance(source, str) or not source:
            errors.append(f"{label}: source_database is required")
        if not isinstance(accession, str) or not accession.strip():
            errors.append(f"{label}: accession is required")
        if row.get("is_primary") not in (0, 1):
            errors.append(f"{label}: is_primary must be 0 or 1")
        retrieved_at = row.get("retrieved_at")
        if not isinstance(retrieved_at, str) or "T" not in retrieved_at:
            errors.append(f"{label}: retrieved_at must be an ISO timestamp")

        marker = (str(source), str(accession), str(entity_type), str(entity_id))
        if marker in seen:
            errors.append(f"{label}: duplicate identifier {accession} for {entity_id}")
        else:
            seen.add(marker)

        if row.get("is_primary") == 1:
            owner = (str(entity_type), str(entity_id))
            if owner in primary:
                errors.append(f"{label}: duplicate primary identifier for {entity_id}")
            else:
                primary.add(owner)

    return errors
