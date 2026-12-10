"""Build and validate external identifiers, staged records and annotations.

The dataset envelope stays canonical: identifiers are small enough to export
into it, while raw staged payloads live only in SQLite and a derived summary.
"""

from __future__ import annotations

import hashlib
import json
from typing import Any, Iterable

from validation.validate_identifiers import validate_external_identifiers

EXTERNAL_IDENTIFIERS_DDL = """\
-- PathoMap v3.0 external source schema
CREATE TABLE external_identifiers (
  identifier_id   INTEGER PRIMARY KEY,
  entity_type     TEXT NOT NULL CHECK (entity_type IN
                    ('pathogen','effector','host_protein','host_target','interaction','reference')),
  entity_id       TEXT NOT NULL,
  source_database TEXT NOT NULL,
  accession       TEXT NOT NULL,
  is_primary      INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0,1)),
  retrieved_at    TEXT NOT NULL,
  UNIQUE (source_database, accession, entity_type, entity_id)
);
CREATE INDEX idx_external_identifiers_entity ON external_identifiers(entity_type, entity_id);
CREATE INDEX idx_external_identifiers_source ON external_identifiers(source_database);

CREATE TABLE external_records (
  source_database  TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  record_type      TEXT NOT NULL CHECK (record_type IN
                     ('interaction','protein','annotation','study')),
  retrieved_at     TEXT NOT NULL,
  payload_sha256   TEXT NOT NULL,
  payload          TEXT NOT NULL,
  mapping_status   TEXT NOT NULL CHECK (mapping_status IN
                     ('mapped','partial','unmapped','ambiguous','rejected')),
  mapped_entity_id TEXT,
  mapping_notes    TEXT,
  PRIMARY KEY (source_database, source_record_id)
);
CREATE INDEX idx_external_records_status ON external_records(mapping_status);

CREATE TABLE annotations (
  annotation_id    INTEGER PRIMARY KEY,
  entity_type      TEXT NOT NULL CHECK (entity_type IN
                     ('pathogen','effector','host_protein','host_target')),
  entity_id        TEXT NOT NULL,
  annotation_type  TEXT NOT NULL,
  annotation_value TEXT NOT NULL,
  source_database  TEXT NOT NULL,
  source_record_id TEXT,
  retrieved_at     TEXT NOT NULL,
  UNIQUE (entity_type, entity_id, annotation_type, annotation_value)
);
CREATE INDEX idx_annotations_entity ON annotations(entity_type, entity_id);
"""


def external_identifier_row(
    *,
    entity_type: str,
    entity_id: str,
    source_database: str,
    accession: str,
    is_primary: int,
    retrieved_at: str,
) -> dict:
    """Return one identifier row with a normalised shape."""
    return {
        "entity_type": entity_type,
        "entity_id": entity_id,
        "source_database": source_database,
        "accession": accession.strip(),
        "is_primary": is_primary,
        "retrieved_at": retrieved_at,
    }


def build_external_identifiers(dataset: dict) -> list[dict]:
    """Derive external identifiers from the curated dataset.

    Ordering and ``identifier_id`` assignment are deterministic, so rebuilding
    the same dataset produces the same rows.
    """
    # meta.built_at is optional; fall back to the epoch when it is absent.
    retrieved_at = str((dataset.get("meta") or {}).get("built_at") or "1970-01-01T00:00:00Z")
    rows: list[dict] = []

    for pathogen in dataset.get("pathogens", []) or []:
        tax_id = pathogen.get("tax_id")
        if tax_id is not None and pathogen.get("entity_id"):
            rows.append(
                external_identifier_row(
                    entity_type="pathogen",
                    entity_id=pathogen["entity_id"],
                    source_database="ncbi_taxonomy",
                    accession=str(tax_id),
                    is_primary=1,
                    retrieved_at=retrieved_at,
                )
            )

    for effector in dataset.get("effectors", []) or []:
        if effector.get("entity_id") and effector.get("uniprot_id"):
            rows.append(
                external_identifier_row(
                    entity_type="effector",
                    entity_id=effector["entity_id"],
                    source_database="uniprot",
                    accession=effector["uniprot_id"],
                    is_primary=1,
                    retrieved_at=retrieved_at,
                )
            )

    for protein in dataset.get("host_proteins", []) or []:
        if protein.get("entity_id") and protein.get("uniprot_id"):
            rows.append(
                external_identifier_row(
                    entity_type="host_protein",
                    entity_id=protein["entity_id"],
                    source_database="uniprot",
                    accession=protein["uniprot_id"],
                    is_primary=1,
                    retrieved_at=retrieved_at,
                )
            )

    for target in dataset.get("host_targets", []) or []:
        if target.get("entity_id") and target.get("uniprot_id"):
            rows.append(
                external_identifier_row(
                    entity_type="host_target",
                    entity_id=target["entity_id"],
                    source_database="uniprot",
                    accession=target["uniprot_id"],
                    is_primary=0,  # host_targets are not the primary UniProt source.
                    retrieved_at=retrieved_at,
                )
            )

    for reference in dataset.get("references", []) or []:
        if reference.get("entity_id") and reference.get("doi"):
            rows.append(
                external_identifier_row(
                    entity_type="reference",
                    entity_id=reference["entity_id"],
                    source_database="doi",
                    accession=reference["doi"],
                    is_primary=1,
                    retrieved_at=retrieved_at,
                )
            )

    rows.sort(
        key=lambda row: (
            row["entity_type"],
            row["entity_id"],
            row["source_database"],
            row["accession"],
        )
    )
    for identifier_id, row in enumerate(rows, start=1):
        row["identifier_id"] = identifier_id
    return rows


def staging_record(
    *,
    source_database: str,
    source_record_id: str,
    record_type: str,
    retrieved_at: str,
    payload: Any,
    mapping_status: str,
    mapped_entity_id: str | None = None,
    mapping_notes: str | None = None,
) -> dict:
    """Return one canonical ``external_records`` row."""
    if mapping_status not in {"mapped", "partial", "unmapped", "ambiguous", "rejected"}:
        raise ValueError(f"invalid mapping_status {mapping_status!r}")
    # Compact separators give deterministic hashing and smaller storage.
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return {
        "source_database": source_database,
        "source_record_id": source_record_id,
        "record_type": record_type,
        "retrieved_at": retrieved_at,
        "payload_sha256": hashlib.sha256(canonical.encode("utf-8")).hexdigest(),
        "payload": canonical,
        "mapping_status": mapping_status,
        "mapped_entity_id": mapped_entity_id,
        "mapping_notes": mapping_notes,
    }


def annotation_row(
    *,
    entity_type: str,
    entity_id: str,
    annotation_type: str,
    annotation_value: str,
    source_database: str,
    source_record_id: str | None,
    retrieved_at: str,
) -> dict:
    """Return one annotation row (``annotation_id`` is assigned later)."""
    return {
        "entity_type": entity_type,
        "entity_id": entity_id,
        "annotation_type": annotation_type,
        "annotation_value": annotation_value.strip(),
        "source_database": source_database,
        "source_record_id": source_record_id,
        "retrieved_at": retrieved_at,
    }


def validate_staging(rows: Iterable[dict]) -> list[str]:
    """Validate staged records without importing the build stage."""
    from validation.validate_provenance import validate_staging_records

    return validate_staging_records(rows)


def validate_identifiers(rows: Iterable[dict]) -> list[str]:
    """Validate external identifier rows."""
    return validate_external_identifiers(rows)

