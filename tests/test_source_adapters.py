"""Tests for the external source adapters and coverage report."""

from __future__ import annotations

import argparse
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import api_clients
import build_effectors_host_proteins
import report_mapping_coverage
from http_client import ApiError, slug
from ingestion import normalizer
from ingestion.source_registry import SOURCES, get_source, sources_by_status
from sources import interpro, uniprot


def _args(**overrides) -> argparse.Namespace:
    values = {"refresh": False, "no_network": True}
    values.update(overrides)
    return argparse.Namespace(**values)


def _uniprot_entry() -> dict:
    return {
        "primaryAccession": "P12345",
        "sequence": {"value": "MKTAYIAKQR"},
        "features": [
            {
                "type": "Domain",
                "description": "SH2",
                "location": {"start": {"value": 10}, "end": {"value": 90}},
            },
            {
                "type": "Signal",
                "location": {"start": {"value": 1}, "end": {"value": 22}},
            },
        ],
        "uniProtKBCrossReferences": [
            {"database": "InterPro", "id": "IPR000001", "properties": [
                {"key": "EntryName", "value": "Kringle"}
            ]},
            {"database": "GO", "id": "GO:0005515", "properties": [
                {"key": "GoTerm", "value": "F:protein binding"}
            ]},
            {"database": "Reactome", "id": "R-HSA-1", "properties": [
                {"key": "PathwayName", "value": "Signalling"}
            ]},
        ],
    }


class SourceRegistryTests(unittest.TestCase):
    def test_integrated_sources_have_license_and_url(self) -> None:
        for source in SOURCES.values():
            self.assertTrue(source.license, source.name)
            self.assertTrue(source.license_url.startswith("https://"), source.name)
        self.assertEqual(get_source("uniprot").status, "integrated")
        self.assertIn("intact", {source.name for source in sources_by_status("planned")})

    def test_unknown_source_is_an_error(self) -> None:
        with self.assertRaises(KeyError):
            get_source("not-a-source")


class UniprotAdapterTests(unittest.TestCase):
    def test_extract_domains_prefers_features(self) -> None:
        domains = uniprot.extract_domains(_uniprot_entry(), include_cross_refs=False)
        self.assertEqual(
            domains,
            [{"name": "SH2", "accession": None, "start": 10, "end": 90}],
        )

    def test_extract_domains_falls_back_to_cross_references(self) -> None:
        entry = _uniprot_entry()
        entry["features"] = []
        domains = uniprot.extract_domains(entry)
        self.assertEqual(domains[0]["accession"], "IPR000001")
        self.assertEqual(domains[0]["name"], "Kringle")

    def test_extract_go_pathway_and_signal_peptide(self) -> None:
        entry = _uniprot_entry()
        self.assertEqual(
            uniprot.extract_go_terms(entry),
            [{"id": "GO:0005515", "term": "protein binding", "aspect": "F"}],
        )
        self.assertEqual(
            uniprot.extract_pathways(entry),
            [{"database": "Reactome", "id": "R-HSA-1", "name": "Signalling"}],
        )
        self.assertEqual(uniprot.extract_signal_peptide(entry), {"start": 1, "end": 22})

    def test_entry_is_read_from_cache_in_offline_mode(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cache_root = Path(tmp)
            path = cache_root / "uniprot" / "entries" / "P12345.json"
            path.parent.mkdir(parents=True)
            path.write_text(json.dumps(_uniprot_entry()), encoding="utf-8")

            entry = uniprot.fetch_uniprot_entry("P12345", cache_root, _args())
            self.assertEqual(entry["primaryAccession"], "P12345")

    def test_malformed_cached_entry_raises(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cache_root = Path(tmp)
            path = cache_root / "uniprot" / "entries" / "P12345.json"
            path.parent.mkdir(parents=True)
            path.write_text("{}", encoding="utf-8")
            with self.assertRaises(ApiError):
                uniprot.fetch_uniprot_entry("P12345", cache_root, _args())

    def test_search_reads_cache_and_returns_accessions(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cache_root = Path(tmp)
            term = 'TP53 AND organism_name:"Homo sapiens"'
            path = cache_root / "uniprot" / "search" / f"{slug(term)}.json"
            path.parent.mkdir(parents=True)
            path.write_text(
                json.dumps({"results": [{"primaryAccession": "P04637"}]}),
                encoding="utf-8",
            )
            self.assertEqual(
                uniprot.search_uniprot("TP53", "Homo sapiens", cache_root, _args()),
                ["P04637"],
            )


class InterproAdapterTests(unittest.TestCase):
    def test_parse_locations_and_fragments(self) -> None:
        payload = {
            "results": [
                {
                    "metadata": {"accession": "IPR000001", "name": "Kringle"},
                    "proteins": [
                        {
                            "entry_protein_locations": [
                                {"fragments": [{"start": 1, "end": 5}, {"start": 9, "end": 12}]}
                            ]
                        }
                    ],
                }
            ]
        }
        self.assertEqual(
            interpro.parse_interpro_like(payload),
            [
                {"name": "Kringle", "accession": "IPR000001", "start": 1, "end": 5},
                {"name": "Kringle", "accession": "IPR000001", "start": 9, "end": 12},
            ],
        )

    def test_entry_without_locations_keeps_domain(self) -> None:
        payload = {
            "results": [
                {"metadata": {"accession": "PF00001", "name": "7tm"}, "proteins": [{}]}
            ]
        }
        self.assertEqual(
            interpro.parse_interpro_like(payload),
            [{"name": "7tm", "accession": "PF00001", "start": None, "end": None}],
        )

    def test_cached_match_list_is_used_offline(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cache_root = Path(tmp)
            path = cache_root / "interpro" / "matches" / "P12345.json"
            path.parent.mkdir(parents=True)
            path.write_text(json.dumps({"results": []}), encoding="utf-8")
            self.assertEqual(
                interpro.fetch_interpro_domains("P12345", cache_root, _args()),
                [],
            )


class CompatibilityFacadeTests(unittest.TestCase):
    def test_old_import_paths_point_at_the_adapters(self) -> None:
        self.assertIs(api_clients.fetch_uniprot_entry, uniprot.fetch_uniprot_entry)
        self.assertIs(api_clients.fetch_interpro_domains, interpro.fetch_interpro_domains)
        self.assertIs(api_clients.ApiError, ApiError)


class NormalizerTests(unittest.TestCase):
    def test_accession_preserves_case_and_rejects_empty(self) -> None:
        self.assertEqual(normalizer.normalize_accession(" P12345 "), "P12345")
        self.assertIsNone(normalizer.normalize_accession("  "))

    def test_dedupe_keeps_first_seen_and_unkeyed_records(self) -> None:
        rows = [
            {"id": "a", "note": 1},
            {"id": None, "note": 2},
            {"id": "a", "note": 3},
            {"id": None, "note": 4},
        ]
        result = normalizer.dedupe(rows, key=lambda row: row["id"])
        self.assertEqual([row["note"] for row in result], [1, 2, 4])


class CoverageReportTests(unittest.TestCase):
    def _dataset(self) -> dict:
        return {
            "meta": {"schema_version": "3.0"},
            "effectors": [
                {"effector_name": "SopE", "uniprot_id": "Q7AID5"},
                {"effector_name": "SifA", "uniprot_id": None},
                {"effector_name": "SifA", "uniprot_id": None},
            ],
            "host_proteins": [{"uniprot_id": "P20339"}],
            "host_targets": [
                {"name": "RAB5A", "host_protein_id": 1, "resolution_status": "resolved_protein"},
                {"name": "SKIP", "host_protein_id": None, "resolution_status": "ambiguous"},
            ],
            "interactions": [{"interaction_id": "PM-INT-0001"}],
            "interaction_evidence": [
                {"evidence_class": "experimental"},
                {"evidence_class": "experimental"},
                {"evidence_class": "annotation-derived"},
            ],
        }

    def test_report_counts_and_ratios(self) -> None:
        report = report_mapping_coverage.coverage(self._dataset(), top=1)
        tables = report["tables"]
        self.assertEqual(tables["effectors"]["with_uniprot"], 1)
        self.assertEqual(tables["effectors"]["coverage"], 0.3333)
        self.assertEqual(tables["host_targets"]["coverage"], 0.5)
        self.assertEqual(
            tables["host_targets"]["by_resolution_status"],
            {"ambiguous": 1, "resolved_protein": 1},
        )
        self.assertEqual(tables["interactions"]["evidence_by_class"]["experimental"], 2)
        self.assertEqual(len(report["gaps"]["effectors_without_uniprot"]), 1)

    def test_resolution_methods_are_reported(self) -> None:
        resolution = {"by_method": {"curated_mapping": 1, "search_fallback": 2}}
        report = report_mapping_coverage.coverage(
            self._dataset(), top=1, resolution=resolution
        )
        self.assertEqual(
            report["tables"]["effectors"]["by_resolution_method"],
            {"curated_mapping": 1, "search_fallback": 2},
        )

    def test_check_mode_does_not_write(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            dataset_path = Path(tmp) / "dataset.json"
            output_path = Path(tmp) / "out" / "coverage.json"
            dataset_path.write_text(json.dumps(self._dataset()), encoding="utf-8")
            self.assertEqual(
                report_mapping_coverage.build(
                    dataset_path=dataset_path, output_path=output_path, check=True
                ),
                0,
            )
            self.assertFalse(output_path.exists())


class UniprotResolutionTests(unittest.TestCase):
    def test_resolution_artifact_is_sorted_and_counted(self) -> None:
        payload = build_effectors_host_proteins.build_uniprot_resolution(
            [
                {
                    "entity_id": "PM-EFF-0002",
                    "effector_name": "B",
                    "pathogen_name": "P",
                    "uniprot_id": "Q1",
                    "_uniprot_resolution": {"method": "curated_mapping", "lookup": "B"},
                },
                {
                    "entity_id": "PM-EFF-0001",
                    "effector_name": "A",
                    "pathogen_name": "P",
                    "uniprot_id": "Q2",
                    "_uniprot_resolution": {
                        "method": "search_fallback",
                        "lookup": "A (P)",
                        "organism": "P",
                    },
                },
                {
                    "entity_id": "PM-EFF-0003",
                    "effector_name": "C",
                    "pathogen_name": "P",
                    "uniprot_id": None,
                    "_uniprot_resolution": {"method": "unresolved", "lookup": "C"},
                },
            ],
            "2026-01-01T00:00:00Z",
        )
        self.assertEqual(
            [row["entity_id"] for row in payload["rows"]],
            ["PM-EFF-0001", "PM-EFF-0002", "PM-EFF-0003"],
        )
        self.assertEqual(
            payload["by_method"],
            {"curated_mapping": 1, "search_fallback": 1, "unresolved": 1},
        )
        self.assertEqual(payload["rows"][0]["organism"], "P")

    def test_missing_resolution_defaults_to_not_run(self) -> None:
        payload = build_effectors_host_proteins.build_uniprot_resolution(
            [{"entity_id": "PM-EFF-0001", "effector_name": "A"}],
            "2026-01-01T00:00:00Z",
        )
        self.assertEqual(payload["rows"][0]["method"], "not_run")
        self.assertEqual(payload["by_method"], {"not_run": 1})


if __name__ == "__main__":
    unittest.main()
