#!/usr/bin/env python3
"""Build the external-source layer.

Runs after the curated interaction stage. It:

1. derives ``external_identifiers`` from the curated dataset,
2. ingests any configured source downloads (IntAct, PHI-base, HPIDB),
3. attaches mapped interaction evidence and annotations,
4. retains everything else in ``external_records`` with a mapping status,
5. rebuilds the SQLite tables and writes a derived ingestion report.

Sources are opt-in: with no download present the stage succeeds and reports
``skipped``, so offline builds and ``--check`` remain deterministic.
"""

from __future__ import annotations

import argparse
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from build_common import BuildError, begin_sqlite_write, utc_now
from identifiers import (
    assign_registry_ids,
    interaction_evidence_key,
    load_registry,
    validate_registry,
    write_registry,
)
from ingestion.identifier_mapper import build_entity_index
from ingestion.models import IngestResult
from ingestion.source_registry import SOURCES
from ingestion.staging import (
    EXTERNAL_IDENTIFIERS_DDL,
    build_external_identifiers,
    validate_identifiers,
    validate_staging,
)
from io_utils import read_json, write_json, write_text
from sources import hpidb, intact, phibase
from validation.validate_interactions import (
    validate_annotations,
    validate_imported_evidence,
)

ROOT = Path(__file__).resolve().parents[1]
DATASET_PATH = ROOT / "data" / "pathomap-dataset.json"
DB_PATH = ROOT / "data" / "pathomap.db"
SQL_PATH = ROOT / "data" / "schema.sql"
EVIDENCE_REGISTRY_PATH = ROOT / "data" / "sources" / "interaction_evidence_ids.json"
REPORT_PATH = ROOT / "data" / "derived" / "external_ingestion.json"

INTACT_CANDIDATES = (
    ROOT / "data" / "sources" / "intact" / "intact.mitab",
    ROOT / "data" / "sources" / "intact" / "intact.txt",
)
PHIBASE_CANDIDATES = (
    ROOT / "data" / "sources" / "phibase" / "phibase.tsv",
    ROOT / "data" / "sources" / "phibase" / "phibase.txt",
)
HPIDB_CANDIDATES = (
    ROOT / "data" / "sources" / "hpidb" / "hpidb.mitab",
    ROOT / "data" / "sources" / "hpidb" / "hpidb.txt",
)

# Null defaults are used for optional external-source fields absent from curated evidence.
EVIDENCE_DEFAULTS = {
    "source_database": None,
    "source_record_id": None,
    "detection_method": None,
    "interaction_type": None,
    "confidence_value": None,
    "confidence_method": None,
    "retrieved_at": None,
}


def _find(candidates: tuple[Path, ...]) -> Path | None:
    # Return the first non-empty candidate to support multiple download filename conventions.
    for path in candidates:
        if path.is_file() and path.stat().st_size > 0:
            return path
    return None


def _retrieved_at(path: Path) -> str:
    # File mtime is used as the retrieval timestamp when the source provides none.
    return datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8", errors="replace")


def _by_pair(interactions: list[dict]) -> dict[tuple[str, str], str]:
    return {
        (row["effector_id"], row["host_protein_id"]): row["interaction_id"]
        for row in interactions
        if row.get("effector_id") and row.get("host_protein_id")
    }


def _existing_entity_ids(dataset: dict) -> set[str]:
    ids: set[str] = set()
    for table in ("pathogens", "effectors", "host_proteins", "host_targets", "references"):
        for row in dataset.get(table, []) or []:
            if row.get("entity_id"):
                ids.add(row["entity_id"])
    return ids


def _annotation_id(rows: list[dict]) -> list[dict]:
    rows.sort(
        key=lambda row: (
            row["entity_type"],
            row["entity_id"],
            row["annotation_type"],
            row["annotation_value"],
            row.get("source_database") or "",
            row.get("source_record_id") or "",
        )
    )
    for annotation_id, row in enumerate(rows, start=1):
        row["annotation_id"] = annotation_id
    return rows


def _evidence_id_sort_key(row: dict) -> tuple[int, int | str]:
    """Sort PM-EVD-NNNN ids numerically; non-conforming ids sort last by value."""
    evidence_id = str(row.get("evidence_id") or "")
    suffix = evidence_id.rsplit("-", 1)[-1]
    if suffix.isdigit():
        return (0, int(suffix))
    return (1, evidence_id)


def _merge_evidence(
    existing: list[dict],
    imported: list[dict],
    registry: dict[str, str],
) -> tuple[list[dict], list[str], dict[str, str]]:
    """Merge imported evidence and assign stable PM-EVD identifiers."""
    normalized = [dict(EVIDENCE_DEFAULTS, **row) for row in existing]
    keys = {
        interaction_evidence_key(
            row["interaction_id"],
            row["evidence_class"],
            row.get("doi"),
            row.get("pmid"),
            row.get("database_accession"),
            row["provenance"],
        )
        for row in normalized
    }

    new_rows: dict[str, dict] = {}
    for row in imported:
        key = interaction_evidence_key(
            row["interaction_id"],
            row["evidence_class"],
            row.get("doi"),
            row.get("pmid"),
            row.get("database_accession"),
            row["provenance"],
        )
        if key in keys or key in new_rows:
            continue
        new_rows[key] = dict(EVIDENCE_DEFAULTS, **row)

    registry = assign_registry_ids(sorted(new_rows), registry, "interaction_evidence")
    for key, row in new_rows.items():
        row["evidence_id"] = registry[key]

    merged = normalized + list(new_rows.values())
    merged.sort(key=_evidence_id_sort_key)
    return merged, sorted(new_rows), registry


def _manual_source_results() -> list[IngestResult]:
    """Source runs that need no download (none today, reserved for future APIs)."""
    return []


def run_sources(dataset: dict) -> list[IngestResult]:
    """Run every configured adapter and return their results."""
    index = build_entity_index(dataset)
    pairs = _by_pair(dataset.get("interactions", []) or [])
    results: list[IngestResult] = []

    intact_path = _find(INTACT_CANDIDATES)
    if intact_path:
        results.append(
            intact.ingest(
                _read(intact_path),
                retrieved_at=_retrieved_at(intact_path),
                index=index,
                interactions_by_pair=pairs,
            )
        )
    else:
        results.append(
            IngestResult(
                source="intact",
                status="skipped",
                note="no IntAct download configured (data/sources/intact/intact.mitab)",
            )
        )

    phibase_path = _find(PHIBASE_CANDIDATES)
    if phibase_path:
        results.append(
            phibase.ingest(
                _read(phibase_path),
                retrieved_at=_retrieved_at(phibase_path),
                index=index,
            )
        )
    else:
        results.append(
            IngestResult(
                source="phibase",
                status="skipped",
                note="no PHI-base download configured (data/sources/phibase/phibase.tsv)",
            )
        )

    hpidb_path = _find(HPIDB_CANDIDATES)
    skip_note = hpidb.check_available(hpidb_path or HPIDB_CANDIDATES[0])
    if hpidb_path and not skip_note:
        results.append(
            hpidb.ingest(
                _read(hpidb_path),
                retrieved_at=_retrieved_at(hpidb_path),
                index=index,
                interactions_by_pair=pairs,
            )
        )
    else:
        results.append(IngestResult(source="hpidb", status="skipped", note=skip_note or "skipped"))

    results.extend(_manual_source_results())
    return results


def write_sqlite(identifiers: list[dict], records: list[dict], annotations: list[dict], imported: list[dict]) -> None:
    """Rebuild the external tables and append imported evidence."""
    con, finalize = begin_sqlite_write(DB_PATH, reuse_existing=True)
    try:
        con.execute("PRAGMA foreign_keys = ON")
        con.executescript(
            "DROP TABLE IF EXISTS annotations;"
            "DROP TABLE IF EXISTS external_records;"
            "DROP TABLE IF EXISTS external_identifiers;"
        )
        con.executescript(EXTERNAL_IDENTIFIERS_DDL)
        con.executemany(
            "INSERT INTO external_identifiers VALUES "
            "(:identifier_id,:entity_type,:entity_id,:source_database,:accession,:is_primary,:retrieved_at)",
            identifiers,
        )
        con.executemany(
            "INSERT INTO external_records VALUES "
            "(:source_database,:source_record_id,:record_type,:retrieved_at,:payload_sha256,"
            ":payload,:mapping_status,:mapped_entity_id,:mapping_notes)",
            records,
        )
        con.executemany(
            "INSERT INTO annotations VALUES "
            "(:annotation_id,:entity_type,:entity_id,:annotation_type,:annotation_value,"
            ":source_database,:source_record_id,:retrieved_at)",
            annotations,
        )
        con.executemany(
            "INSERT INTO interaction_evidence VALUES "
            "(:evidence_id,:interaction_id,:evidence_class,:doi,:pmid,:database_accession,"
            ":provenance,:note,:source_database,:source_record_id,:detection_method,"
            ":interaction_type,:confidence_value,:confidence_method,:retrieved_at)",
            imported,
        )
        issues = con.execute("PRAGMA foreign_key_check").fetchall()
        if issues:
            raise BuildError(f"SQLite foreign-key violations: {issues}")
    finally:
        finalize(con)


def update_schema_sql() -> None:
    """Append the external-source DDL to ``schema.sql`` exactly once."""
    marker = "-- PathoMap v3.0 external source schema"
    existing = SQL_PATH.read_text(encoding="utf-8") if SQL_PATH.exists() else ""
    head = existing.split(marker, 1)[0].rstrip()
    write_text(SQL_PATH, (head + "\n\n" if head else "") + EXTERNAL_IDENTIFIERS_DDL)


def build(*, check: bool = False) -> int:
    """Run the external-source stage. Returns a process exit code."""
    dataset = read_json(DATASET_PATH)
    interactions = dataset.get("interactions", []) or []
    interactions_by_id = {row["interaction_id"]: row for row in interactions}

    identifiers = build_external_identifiers(dataset)
    identifier_errors = validate_identifiers(identifiers)
    known_ids = _existing_entity_ids(dataset)
    identifier_errors += [
        f"external identifier {row['accession']} references unknown entity {row['entity_id']}"
        for row in identifiers
        if row["entity_id"] not in known_ids
    ]
    if identifier_errors:
        raise BuildError("; ".join(identifier_errors[:10]))

    results = run_sources(dataset)

    staging: list[dict] = []
    imported: list[dict] = []
    annotations: list[dict] = []
    for result in results:
        staging.extend(result.staging)
        imported.extend(result.evidence)
        annotations.extend(result.annotations)

    deduped_staging: dict[tuple[str, str], dict] = {}
    dropped_duplicates = 0
    for row in staging:
        key = (row["source_database"], row["source_record_id"])
        if key in deduped_staging:
            dropped_duplicates += 1
            continue
        deduped_staging[key] = row
    if dropped_duplicates:
        print(f"warning: dropped {dropped_duplicates} duplicate staging record(s)", file=sys.stderr)
    staging = list(deduped_staging.values())

    staging_errors = validate_staging(staging)
    if staging_errors:
        raise BuildError("; ".join(staging_errors[:10]))
    annotation_errors = validate_annotations(annotations)
    if annotation_errors:
        raise BuildError("; ".join(annotation_errors[:10]))
    evidence_errors = validate_imported_evidence(imported, interactions_by_id)
    if evidence_errors:
        raise BuildError("; ".join(evidence_errors[:10]))

    # Deduplicate annotations before assigning integer IDs.
    seen_annotations: set[tuple[str, str, str, str]] = set()
    unique_annotations: list[dict] = []
    for row in annotations:
        marker = (
            row["entity_type"],
            row["entity_id"],
            row["annotation_type"],
            row["annotation_value"],
        )
        if marker in seen_annotations:
            continue
        seen_annotations.add(marker)
        unique_annotations.append(row)
    annotations = _annotation_id(unique_annotations)

    registry = load_registry(EVIDENCE_REGISTRY_PATH, "interaction_evidence")
    registry_errors = validate_registry(registry, "interaction_evidence")
    if registry_errors:
        raise BuildError("; ".join(registry_errors))

    evidence, new_keys, registry = _merge_evidence(
        dataset.get("interaction_evidence", []) or [],
        imported,
        registry,
    )
    evidence_errors = validate_imported_evidence(evidence, interactions_by_id)
    if evidence_errors:
        raise BuildError("; ".join(evidence_errors[:10]))

    report = {
        "generated_at": utc_now(),
        "sources": [result.summary() for result in results],
        "external_identifiers": len(identifiers),
        "annotations": len(annotations),
        "evidence_total": len(evidence),
        "evidence_imported": len(new_keys),
        "staging_rows": len(staging),
        "staging_by_status": {
            status: sum(1 for row in staging if row.get("mapping_status") == status)
            for status in ("mapped", "partial", "ambiguous", "unmapped", "rejected")
        },
        "licenses": {name: source.license for name, source in SOURCES.items()},
    }

    if check:
        print(
            f"external: identifiers {len(identifiers)}, annotations {len(annotations)}, "
            f"evidence imported {len(new_keys)}, staged {len(staging)}"
        )
        for summary in report["sources"]:
            print(
                f"  {summary['source']}: {summary['status']} "
                f"({summary['records_read']} read, {summary['evidence_rows']} evidence, "
                f"{summary['unmapped_rows']} unmapped)"
            )
        return 0

    meta = dataset.setdefault("meta", {})
    meta.setdefault("tables", {}).update(
        {
            "interactions": len(interactions),
            "interaction_evidence": len(evidence),
            "external_identifiers": len(identifiers),
            "annotations": len(annotations),
        }
    )
    meta["external_sources"] = [
        {
            "name": summary["source"],
            "status": summary["status"],
            "license": SOURCES[summary["source"]].license if summary["source"] in SOURCES else None,
            "note": summary["note"],
        }
        for summary in report["sources"]
    ]
    dataset["external_identifiers"] = identifiers
    dataset["annotations"] = annotations
    dataset["interaction_evidence"] = evidence
    write_json(DATASET_PATH, dataset)

    write_registry(
        EVIDENCE_REGISTRY_PATH,
        "interaction_evidence",
        registry,
        "Persistent interaction-evidence ID registry (PM-EVD). Assigned once, never reused.",
        sort_key=lambda key: key,
    )
    imported_ids = {registry[key] for key in new_keys}
    write_sqlite(identifiers, staging, annotations, [row for row in evidence if row["evidence_id"] in imported_ids])
    update_schema_sql()
    write_json(REPORT_PATH, report)
    print(f"wrote {REPORT_PATH}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="compute and report without writing")
    args = parser.parse_args(argv)
    return build(check=args.check)


if __name__ == "__main__":
    raise SystemExit(main())
