"""Validate imported interactions, evidence and annotations."""

from __future__ import annotations

from typing import Iterable, Mapping

EVIDENCE_CLASSES = {"experimental", "predicted", "annotation-derived", "hypothetical"}
ANNOTATION_ENTITY_TYPES = {"pathogen", "effector", "host_protein", "host_target"}


def validate_imported_evidence(
    rows: Iterable[dict],
    interactions_by_id: Mapping[str, dict],
) -> list[str]:
    """Return errors for evidence rows that cannot attach to a curated interaction."""
    errors: list[str] = []
    seen: set[tuple[str, str, str]] = set()

    for index, row in enumerate(rows):
        label = f"evidence row {index} ({row.get('evidence_id', '?')})"
        if not isinstance(row, dict):
            errors.append(f"{label}: expected an object")
            continue
        interaction_id = row.get("interaction_id")
        if interaction_id not in interactions_by_id:
            errors.append(f"{label}: unknown interaction {interaction_id!r}")
        if row.get("evidence_class") not in EVIDENCE_CLASSES:
            errors.append(f"{label}: invalid evidence_class {row.get('evidence_class')!r}")
        if not row.get("provenance"):
            errors.append(f"{label}: provenance is required")

        source = row.get("source_database")
        record_id = row.get("source_record_id")
        if source and record_id:
            marker = (str(interaction_id), str(source), str(record_id))
            if marker in seen:
                errors.append(f"{label}: duplicate {source} record {record_id} for the interaction")
            else:
                seen.add(marker)

        confidence = row.get("confidence_value")
        if confidence is not None and not isinstance(confidence, (int, float)):
            errors.append(f"{label}: confidence_value must be numeric")

    return errors


def validate_annotations(rows: Iterable[dict]) -> list[str]:
    """Return errors for malformed annotation rows."""
    errors: list[str] = []
    seen: set[tuple[str, str, str, str]] = set()

    for index, row in enumerate(rows):
        label = f"annotation row {index}"
        if not isinstance(row, dict):
            errors.append(f"{label}: expected an object")
            continue
        if row.get("entity_type") not in ANNOTATION_ENTITY_TYPES:
            errors.append(f"{label}: invalid entity_type {row.get('entity_type')!r}")
        if not isinstance(row.get("entity_id"), str) or not row.get("entity_id"):
            errors.append(f"{label}: entity_id is required")
        if not row.get("annotation_type"):
            errors.append(f"{label}: annotation_type is required")
        if not isinstance(row.get("annotation_value"), str) or not row.get("annotation_value").strip():
            errors.append(f"{label}: annotation_value is required")
        if not row.get("source_database"):
            errors.append(f"{label}: source_database is required")
        if not row.get("retrieved_at"):
            errors.append(f"{label}: retrieved_at is required")

        marker = (
            str(row.get("entity_type")),
            str(row.get("entity_id")),
            str(row.get("annotation_type")),
            str(row.get("annotation_value")),
        )
        if marker in seen:
            errors.append(f"{label}: duplicate annotation {marker[2]} for {marker[1]}")
        else:
            seen.add(marker)

    return errors
