#!/usr/bin/env python3
"""Report identifier-mapping coverage for the curated dataset.

Phase A of ``docs/DATA_INTEGRATION_PLAN.md`` makes mapping coverage the first
deliverable: external interaction imports are keyed on UniProt accessions, so
the useful question is not "can we download IntAct?" but "how much of it could
we attach to a curated entity?".

The report is derived data. It never mutates ``pathomap-dataset.json`` and is
written under ``data/derived/`` like the other analysis artifacts.

Usage:
    python scripts/report_mapping_coverage.py
    python scripts/report_mapping_coverage.py --check
    python scripts/report_mapping_coverage.py --top 50 --json
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from build_common import utc_now
from ingestion.source_registry import SOURCES
from io_utils import read_json, write_json

ROOT = Path(__file__).resolve().parents[1]
DATASET_PATH = ROOT / "data" / "pathomap-dataset.json"
RESOLUTION_PATH = ROOT / "data" / "derived" / "effector_uniprot_resolution.json"
OUTPUT_PATH = ROOT / "data" / "derived" / "mapping_coverage.json"


def _ratio(part: int, total: int) -> float:
    return round(part / total, 4) if total else 0.0


def _names(rows: list[dict], key: str, limit: int) -> list[str]:
    values: list[str] = []
    for row in rows:
        value = row.get(key)
        if isinstance(value, str) and value and value not in values:
            values.append(value)
        if len(values) >= limit:
            break
    return values


def coverage(dataset: dict, *, top: int = 25, resolution: dict | None = None) -> dict:
    """Compute mapping coverage from a validated dataset envelope."""
    effectors = [row for row in dataset.get("effectors", []) if isinstance(row, dict)]
    host_proteins = [row for row in dataset.get("host_proteins", []) if isinstance(row, dict)]
    host_targets = [row for row in dataset.get("host_targets", []) if isinstance(row, dict)]
    interactions = [row for row in dataset.get("interactions", []) if isinstance(row, dict)]
    evidence = [row for row in dataset.get("interaction_evidence", []) if isinstance(row, dict)]

    effectors_with_uniprot = [row for row in effectors if row.get("uniprot_id")]
    targets_resolved = [row for row in host_targets if row.get("host_protein_id") is not None]
    proteins_with_uniprot = [row for row in host_proteins if row.get("uniprot_id")]

    by_status: dict[str, int] = {}
    for row in host_targets:
        status = row.get("resolution_status") or "unknown"
        by_status[status] = by_status.get(status, 0) + 1

    by_class: dict[str, int] = {}
    for row in evidence:
        evidence_class = row.get("evidence_class") or "unknown"
        by_class[evidence_class] = by_class.get(evidence_class, 0) + 1

    gaps = {
        "effectors_without_uniprot": _names(
            [row for row in effectors if not row.get("uniprot_id")], "effector_name", top
        ),
        "host_targets_without_protein": _names(
            [row for row in host_targets if row.get("host_protein_id") is None], "name", top
        ),
    }

    return {
        "generated_at": utc_now(),
        "dataset_schema_version": (dataset.get("meta") or {}).get("schema_version"),
        "tables": {
            "effectors": {
                "total": len(effectors),
                "with_uniprot": len(effectors_with_uniprot),
                "missing_uniprot": len(effectors) - len(effectors_with_uniprot),
                "coverage": _ratio(len(effectors_with_uniprot), len(effectors)),
                "by_resolution_method": (
                    resolution.get("by_method", {}) if isinstance(resolution, dict) else {}
                ),
            },
            "host_proteins": {
                "total": len(host_proteins),
                "with_uniprot": len(proteins_with_uniprot),
                "coverage": _ratio(len(proteins_with_uniprot), len(host_proteins)),
            },
            "host_targets": {
                "total": len(host_targets),
                "resolved_to_protein": len(targets_resolved),
                "coverage": _ratio(len(targets_resolved), len(host_targets)),
                "by_resolution_status": dict(sorted(by_status.items())),
            },
            "interactions": {
                "total": len(interactions),
                "evidence_total": len(evidence),
                "evidence_by_class": dict(sorted(by_class.items())),
            },
        },
        "gaps": gaps,
        "sources": {
            name: {"status": source.status, "license": source.license}
            for name, source in SOURCES.items()
        },
    }


def build(
    *,
    dataset_path: Path = DATASET_PATH,
    output_path: Path = OUTPUT_PATH,
    top: int = 25,
    check: bool = False,
) -> int:
    """Compute the report and write it unless ``check`` is set."""
    if not dataset_path.is_file():
        print(f"error: dataset not found: {dataset_path}", file=sys.stderr)
        return 1
    try:
        dataset = read_json(dataset_path)
    except json.JSONDecodeError as exc:
        print(f"error: invalid dataset JSON: {exc}", file=sys.stderr)
        return 1
    if not isinstance(dataset, dict):
        print("error: dataset envelope must be a JSON object", file=sys.stderr)
        return 1

    resolution = None
    if RESOLUTION_PATH.is_file():
        try:
            resolution = read_json(RESOLUTION_PATH)
        except json.JSONDecodeError as exc:
            print(f"warning: ignoring invalid resolution artifact: {exc}", file=sys.stderr)

    report = coverage(dataset, top=top, resolution=resolution)
    if check:
        print(json.dumps(report["tables"], indent=2, sort_keys=True))
        return 0

    write_json(output_path, report)
    print(f"wrote {output_path}")
    tables = report["tables"]
    print(
        "coverage: "
        f"effectors {tables['effectors']['coverage']:.1%} "
        f"({tables['effectors']['with_uniprot']}/{tables['effectors']['total']}), "
        f"host targets {tables['host_targets']['coverage']:.1%} "
        f"({tables['host_targets']['resolved_to_protein']}/{tables['host_targets']['total']})"
    )
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", type=Path, default=DATASET_PATH)
    parser.add_argument("--output", type=Path, default=OUTPUT_PATH)
    parser.add_argument("--top", type=int, default=25, help="gap names to include per table")
    parser.add_argument("--check", action="store_true", help="print the report without writing")
    parser.add_argument("--json", action="store_true", help="print the full report as JSON")
    args = parser.parse_args(argv)

    if args.json:
        dataset = read_json(args.dataset)
        resolution = read_json(RESOLUTION_PATH) if RESOLUTION_PATH.is_file() else None
        print(
            json.dumps(
                coverage(dataset, top=args.top, resolution=resolution),
                indent=2,
                sort_keys=True,
            )
        )
        return 0
    return build(
        dataset_path=args.dataset,
        output_path=args.output,
        top=args.top,
        check=args.check,
    )


if __name__ == "__main__":
    raise SystemExit(main())
