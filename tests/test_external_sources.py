"""Tests for external-source adapters, staging and validation."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import build_external
from ingestion.identifier_mapper import build_entity_index
from ingestion.models import IngestResult
from ingestion.staging import (
    annotation_row,
    build_external_identifiers,
    external_identifier_row,
    staging_record,
    validate_identifiers,
    validate_staging,
)
from sources import hpidb, intact, phibase
from validation.validate_interactions import validate_annotations, validate_imported_evidence

MITAB_LINE = "\t".join(
    [
        "uniprotkb:P12345",
        "uniprotkb:Q99999",
        "-",
        "-",
        "-",
        "-",
        'psi-mi:"MI:0004"(affinity chromatography technology)',
        "Smith et al. (2020)",
        "pubmed:123456|doi:10.1/example",
        'psi-mi:"MI:0915"(physical association)',
        'psi-mi:"MI:0469"(intact)',
        "intact:EBI-1",
        "intact-miscore:0.35",
    ]
)


def _dataset() -> dict:
    return {
        "meta": {"built_at": "2026-01-01T00:00:00Z", "schema_version": "3.0"},
        "pathogens": [{"entity_id": "PM-PAT-0001", "tax_id": 123}],
        "effectors": [
            {"entity_id": "PM-EFF-0001", "effector_name": "SopE", "uniprot_id": "P12345"}
        ],
        "host_proteins": [
            {"entity_id": "PM-HST-0001", "gene_name": "RAB5A", "uniprot_id": "Q99999"}
        ],
        "host_targets": [],
        "references": [{"entity_id": "PM-REF-0001", "doi": "10.1/example"}],
        "interactions": [
            {
                "interaction_id": "PM-INT-0001",
                "effector_id": "PM-EFF-0001",
                "host_protein_id": "PM-HST-0001",
            }
        ],
        "interaction_evidence": [],
    }


def _pairs() -> dict[tuple[str, str], str]:
    return {("PM-EFF-0001", "PM-HST-0001"): "PM-INT-0001"}


class MitabTests(unittest.TestCase):
    def test_parse_core_columns(self) -> None:
        records = intact.parse_mitab(f"# header\n{MITAB_LINE}\n")
        self.assertEqual(len(records), 1)
        record = records[0]
        self.assertEqual(record["accessions_a"], ("P12345",))
        self.assertEqual(record["detection_method"], "affinity chromatography technology")
        self.assertEqual(record["interaction_type"], "physical association")
        self.assertEqual(record["doi"], "10.1/example")
        self.assertEqual(record["pmid"], "123456")
        self.assertEqual(record["confidence_value"], 0.35)
        self.assertEqual(record["source_record_id"], "intact:EBI-1")

    def test_mapped_interaction_becomes_experimental_evidence(self) -> None:
        result = intact.ingest(
            MITAB_LINE,
            retrieved_at="2026-01-02T00:00:00Z",
            index=build_entity_index(_dataset()),
            interactions_by_pair=_pairs(),
        )
        self.assertEqual(len(result.evidence), 1)
        evidence = result.evidence[0]
        self.assertEqual(evidence["interaction_id"], "PM-INT-0001")
        self.assertEqual(evidence["evidence_class"], "experimental")
        self.assertEqual(evidence["source_database"], "intact")
        self.assertEqual(evidence["source_record_id"], "intact:EBI-1")
        self.assertEqual(evidence["detection_method"], "affinity chromatography technology")
        self.assertEqual(result.staging[0]["mapping_status"], "mapped")

    def test_uncurated_pair_is_staged_not_imported(self) -> None:
        result = intact.ingest(
            MITAB_LINE,
            retrieved_at="2026-01-02T00:00:00Z",
            index=build_entity_index(_dataset()),
            interactions_by_pair={},
        )
        self.assertEqual(result.evidence, [])
        self.assertEqual(result.staging[0]["mapping_status"], "partial")

    def test_ambiguous_participant_is_staged(self) -> None:
        dataset = _dataset()
        dataset["effectors"].append(
            {"entity_id": "PM-EFF-0002", "effector_name": "SopE2", "uniprot_id": "P12345"}
        )
        result = intact.ingest(
            MITAB_LINE,
            retrieved_at="2026-01-02T00:00:00Z",
            index=build_entity_index(dataset),
            interactions_by_pair=_pairs(),
        )
        self.assertEqual(result.evidence, [])
        self.assertEqual(result.staging[0]["mapping_status"], "ambiguous")


class PhibaseTests(unittest.TestCase):
    HEADER = "PHI accession\tGene name\tUniProt ID\tPhenotype of mutant\tMutation\tPublication ID"
    ROW = "PHI:1\tSopE\tP12345\treduced virulence\tnull\t123456"

    def test_phenotype_becomes_effector_annotation(self) -> None:
        result = phibase.ingest(
            f"{self.HEADER}\n{self.ROW}\n",
            retrieved_at="2026-01-02T00:00:00Z",
            index=build_entity_index(_dataset()),
        )
        self.assertEqual(len(result.annotations), 1)
        annotation = result.annotations[0]
        self.assertEqual(annotation["entity_type"], "effector")
        self.assertEqual(annotation["entity_id"], "PM-EFF-0001")
        self.assertEqual(annotation["annotation_type"], "virulence_phenotype")
        self.assertEqual(annotation["annotation_value"], "reduced virulence")
        self.assertEqual(result.evidence, [])
        self.assertEqual(result.staging[0]["mapping_status"], "mapped")

    def test_unknown_gene_is_staged(self) -> None:
        row = "PHI:2\tUnknownGene\t-\tloss of pathogenicity\tnull\t123456"
        result = phibase.ingest(
            f"{self.HEADER}\n{row}\n",
            retrieved_at="2026-01-02T00:00:00Z",
            index=build_entity_index(_dataset()),
        )
        self.assertEqual(result.annotations, [])
        self.assertEqual(result.staging[0]["mapping_status"], "unmapped")


class HpidbTests(unittest.TestCase):
    def test_missing_download_is_skipped(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            note = hpidb.check_available(Path(tmp) / "missing.mitab")
            self.assertIsNotNone(note)
            result = hpidb.ingest(
                MITAB_LINE,
                retrieved_at="2026-01-02T00:00:00Z",
                index=build_entity_index(_dataset()),
                interactions_by_pair=_pairs(),
            )
            self.assertEqual(result.source, "hpidb")
            self.assertEqual(result.evidence[0]["source_database"], "hpidb")


class StagingTests(unittest.TestCase):
    def test_external_identifiers_are_deterministic_and_valid(self) -> None:
        rows = build_external_identifiers(_dataset())
        self.assertEqual([row["identifier_id"] for row in rows], [1, 2, 3, 4])
        self.assertEqual(validate_identifiers(rows), [])
        self.assertEqual(rows, build_external_identifiers(_dataset()))

    def test_invalid_identifiers_are_reported(self) -> None:
        rows = [
            external_identifier_row(
                entity_type="not-a-type",
                entity_id="PM-EFF-0001",
                source_database="uniprot",
                accession="P1",
                is_primary=1,
                retrieved_at="not a timestamp",
            )
        ]
        errors = validate_identifiers(rows)
        self.assertTrue(any("entity_type" in error for error in errors))
        self.assertTrue(any("retrieved_at" in error for error in errors))

    def test_staging_hash_is_canonical(self) -> None:
        first = staging_record(
            source_database="intact",
            source_record_id="intact:1",
            record_type="interaction",
            retrieved_at="2026-01-02",
            payload={"b": 2, "a": 1},
            mapping_status="unmapped",
        )
        second = staging_record(
            source_database="intact",
            source_record_id="intact:1",
            record_type="interaction",
            retrieved_at="2026-01-02",
            payload={"a": 1, "b": 2},
            mapping_status="unmapped",
        )
        self.assertEqual(first["payload_sha256"], second["payload_sha256"])
        self.assertEqual(validate_staging([first]), [])
        broken = dict(first, payload_sha256="nope")
        self.assertTrue(validate_staging([broken]))

    def test_annotation_and_evidence_validators(self) -> None:
        annotation = annotation_row(
            entity_type="effector",
            entity_id="PM-EFF-0001",
            annotation_type="virulence_phenotype",
            annotation_value="reduced virulence",
            source_database="phibase",
            source_record_id="PHI:1",
            retrieved_at="2026-01-02T00:00:00Z",
        )
        self.assertEqual(validate_annotations([annotation]), [])
        evidence = intact.ingest(
            MITAB_LINE,
            retrieved_at="2026-01-02T00:00:00Z",
            index=build_entity_index(_dataset()),
            interactions_by_pair=_pairs(),
        ).evidence
        self.assertEqual(
            validate_imported_evidence(evidence, {"PM-INT-0001": {}}),
            [],
        )
        self.assertTrue(
            validate_imported_evidence(
                [dict(evidence[0], interaction_id="PM-INT-9999")],
                {"PM-INT-0001": {}},
            )
        )


class MergeEvidenceTests(unittest.TestCase):
    def test_ids_are_stable_across_reruns(self) -> None:
        imported = intact.ingest(
            MITAB_LINE,
            retrieved_at="2026-01-02T00:00:00Z",
            index=build_entity_index(_dataset()),
            interactions_by_pair=_pairs(),
        ).evidence
        registry: dict[str, str] = {}
        first, new_keys, first_registry = build_external._merge_evidence([], imported, registry)
        second, second_keys, _ = build_external._merge_evidence([], imported, first_registry)
        self.assertEqual(new_keys, second_keys)
        self.assertEqual(
            [row["evidence_id"] for row in first],
            [row["evidence_id"] for row in second],
        )
        self.assertEqual(len(first), 1)


class IngestSummaryTests(unittest.TestCase):
    def test_summary_counts(self) -> None:
        result = IngestResult(source="intact", records_read=2)
        result.staging = [
            {"mapping_status": "mapped"},
            {"mapping_status": "unmapped"},
        ]
        summary = result.summary()
        self.assertEqual(summary["mapped_rows"], 1)
        self.assertEqual(summary["unmapped_rows"], 1)


if __name__ == "__main__":
    unittest.main()
