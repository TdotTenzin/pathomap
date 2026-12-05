"""Known-answer tests for GEO matrix parsing, contrasts, statistics and mapping."""

from __future__ import annotations

import json
import math
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from build_geo import _matrix_support
from geo_omics import (
    benjamini_hochberg,
    build_contrasts,
    build_local_gene_mapping,
    calculate_contrast,
    collapse_features,
    derive_sample_fields,
    gene_key_for,
    index_gene_mapping,
    parse_platform_annotation,
    parse_series_matrix,
    resolve_feature_mapping,
    validate_catalog,
)
from identifiers import entity_id

FIXTURES = ROOT / "tests" / "fixtures" / "geo"


def read_fixture(name: str) -> str:
    return (FIXTURES / name).read_text(encoding="utf-8")


def parsed_fixture() -> dict:
    return parse_series_matrix(read_fixture("series_matrix_small.txt"))


def classified_samples() -> list[dict]:
    samples = []
    for index, sample in enumerate(parsed_fixture()["samples"], start=1):
        sample = dict(sample)
        sample["entity_id"] = entity_id("omics_sample", index)
        samples.append(derive_sample_fields(sample))
    return samples


def mapped_features() -> list[dict]:
    parsed = parsed_fixture()
    gsm_to_entity = {
        sample["geo_sample_accession"]: sample["entity_id"]
        for sample in classified_samples()
    }
    annotations = parse_platform_annotation(read_fixture("platform_annot_small.txt"))
    host_proteins = [
        {"entity_id": entity_id("host_protein", 1), "gene_name": "TP53", "uniprot_id": "P04637"},
        {"entity_id": entity_id("host_protein", 2), "gene_name": "ACTB", "uniprot_id": "P60709"},
    ]
    mapping_index = index_gene_mapping(build_local_gene_mapping(host_proteins)["records"])
    features = []
    for probe, values in parsed["feature_values"].items():
        annotation = annotations.get(probe, {})
        mapping = resolve_feature_mapping(
            {
                "entrez_id": annotation.get("entrez_id"),
                "gene_symbol": annotation.get("gene_symbol"),
                "ensembl_id": annotation.get("ensembl_id"),
            },
            9606,
            mapping_index,
        )
        features.append(
            {
                "feature_key": f"GPL570:{probe}",
                "probe_id": probe,
                "gene_key": gene_key_for(
                    9606,
                    annotation.get("entrez_id"),
                    annotation.get("gene_symbol"),
                    annotation.get("ensembl_id"),
                ),
                "gene_symbol": annotation.get("gene_symbol"),
                "entrez_id": annotation.get("entrez_id"),
                "ensembl_id": annotation.get("ensembl_id"),
                "protein_entity_id": mapping["protein_entity_id"],
                "mapping_status": mapping["mapping_status"],
                "values": {
                    gsm_to_entity[gsm]: value
                    for gsm, value in values.items()
                    if gsm in gsm_to_entity
                },
            }
        )
    return features


class GeoParsingTests(unittest.TestCase):
    def test_series_matrix_parses_metadata_and_missing_values(self) -> None:
        parsed = parsed_fixture()
        self.assertEqual(len(parsed["samples"]), 6)
        self.assertEqual(parsed["study"]["platform_ids"], ["GPL570"])
        self.assertEqual(parsed["samples"][0]["organism"], "Homo sapiens")
        self.assertEqual(parsed["samples"][3]["characteristics"]["infection"], "mock")
        self.assertIsNone(parsed["feature_values"]["104_at"]["GSM1003"])
        self.assertAlmostEqual(parsed["feature_values"]["100_at"]["GSM1001"], 7.9)

    def test_platform_annotation_parses_ids_and_empty_symbols(self) -> None:
        annotations = parse_platform_annotation(read_fixture("platform_annot_small.txt"))
        self.assertEqual(annotations["100_at"]["entrez_id"], "7157")
        self.assertEqual(annotations["102_at"]["gene_symbol"], "ACTB")
        self.assertIsNone(annotations["105_at"]["gene_symbol"])

    def test_classifier_handles_infected_mock_excluded_and_ambiguous(self) -> None:
        roles = {
            sample["geo_sample_accession"]: (sample["condition_role"], sample["infection_status"])
            for sample in classified_samples()
        }
        self.assertEqual(roles["GSM1001"], ("case", "infected"))
        self.assertEqual(roles["GSM1004"], ("control", "mock_control"))

        excluded = derive_sample_fields({"title": "vaccinated infected donor"})
        self.assertEqual(excluded["condition_role"], "exclude")
        self.assertFalse(excluded["included"])

        ambiguous = derive_sample_fields({"title": "sample without a condition"})
        self.assertEqual(ambiguous["condition_role"], "unknown")
        self.assertFalse(ambiguous["included"])

    def test_timepoints_are_never_combined_into_one_contrast(self) -> None:
        samples = []
        for index, (title, role) in enumerate(
            [
                ("infected 24 hpi rep1", "case"),
                ("infected 24 hpi rep2", "case"),
                ("infected 24 hpi rep3", "case"),
                ("mock 48 hpi rep1", "control"),
                ("mock 48 hpi rep2", "control"),
                ("mock 48 hpi rep3", "control"),
            ],
            start=1,
        ):
            sample = derive_sample_fields({"title": title})
            sample["entity_id"] = entity_id("omics_sample", index)
            samples.append(sample)

        contrasts = build_contrasts(entity_id("omics_study", 1), samples)
        self.assertEqual(contrasts, [])


class GeoStatisticsTests(unittest.TestCase):
    def test_welch_statistics_and_bh_adjustment_are_known_answers(self) -> None:
        samples = classified_samples()
        contrasts = build_contrasts(entity_id("omics_study", 1), samples)
        self.assertEqual(len(contrasts), 1)
        self.assertEqual(contrasts[0]["status"], "confirmed")
        contrast = dict(contrasts[0])
        contrast["entity_id"] = entity_id("omics_contrast", 1)

        collapsed = collapse_features(mapped_features())
        self.assertEqual(len(collapsed), 3)  # TP53, ACTB, and AMBIG; the symbol-less probe has no key
        mapped = [
            feature
            for feature in collapsed
            if feature["gene_key"] in {"NCBI:9606:7157", "NCBI:9606:60"}
        ]
        calculation = calculate_contrast(contrast, samples, mapped)

        self.assertEqual(calculation["status"], "analyzed")
        self.assertEqual(calculation["n_tested"], 2)
        by_symbol = {row["gene_symbol"]: row for row in calculation["results"]}
        tp53 = by_symbol["TP53"]
        self.assertAlmostEqual(tp53["log2_fold_change"], 2.0, places=9)
        self.assertAlmostEqual(tp53["statistic"], 12.247448713915901, places=6)
        self.assertAlmostEqual(tp53["p_value"], 0.00025521674944192584, places=9)
        self.assertAlmostEqual(tp53["q_value"], 0.0005104334988838517, places=9)
        self.assertTrue(tp53["significant"])
        self.assertEqual(tp53["direction"], "up")

        actb = by_symbol["ACTB"]
        self.assertAlmostEqual(actb["log2_fold_change"], 0.5, places=9)
        self.assertFalse(actb["significant"])
        self.assertEqual(actb["direction"], "unchanged")

    def test_insufficient_replicates_produce_no_statistics(self) -> None:
        samples = classified_samples()
        contrast = build_contrasts(entity_id("omics_study", 1), samples)[0]
        contrast = dict(contrast)
        contrast["case_sample_ids"] = contrast["case_sample_ids"][:1]
        calculation = calculate_contrast(contrast, samples, collapse_features(mapped_features()))
        self.assertEqual(calculation["status"], "insufficient_replicates")
        self.assertEqual(calculation["results"], [])

    def test_paired_design_requires_complete_donor_pairs(self) -> None:
        samples = classified_samples()
        for index, sample in enumerate(samples):
            sample["donor_id"] = f"D{index % 3 + 1}"
        contrast = build_contrasts(entity_id("omics_study", 1), samples)[0]
        contrast = dict(contrast)
        contrast["pairing"] = "paired"
        contrast["method"] = "paired_t_test"
        calculation = calculate_contrast(contrast, samples, collapse_features(mapped_features()))
        self.assertEqual(calculation["status"], "analyzed")
        self.assertTrue(any("donor pair" in warning for warning in calculation["warnings"]))

    def test_benjamini_hochberg_known_answer(self) -> None:
        q_values = benjamini_hochberg([0.01, 0.04, 0.03])
        self.assertAlmostEqual(q_values[0], 0.03, places=12)
        self.assertAlmostEqual(q_values[1], 0.04, places=12)
        self.assertAlmostEqual(q_values[2], 0.04, places=12)


class GeoMappingTests(unittest.TestCase):
    def test_stable_keys_never_fall_back_to_a_symbol(self) -> None:
        self.assertEqual(gene_key_for(9606, "7157", "TP53"), "NCBI:9606:7157")
        self.assertEqual(gene_key_for(9606, None, "TP53", "ENSG00000141510"), "ENSEMBL:9606:ENSG00000141510")
        self.assertIsNone(gene_key_for(9606, None, "TP53"))

    def test_exact_mapping_and_taxon_mismatch(self) -> None:
        host_proteins = [{"entity_id": entity_id("host_protein", 1), "gene_name": "TP53", "uniprot_id": "P04637"}]
        mapping_index = index_gene_mapping(build_local_gene_mapping(host_proteins)["records"])
        resolved = resolve_feature_mapping({"gene_symbol": "TP53"}, 9606, mapping_index)
        self.assertEqual(resolved["mapping_status"], "resolved")
        self.assertEqual(resolved["protein_entity_id"], entity_id("host_protein", 1))
        mismatch = resolve_feature_mapping({"gene_symbol": "TP53"}, 10090, mapping_index)
        self.assertEqual(mismatch["mapping_status"], "taxon_mismatch")
        unknown = resolve_feature_mapping({"gene_symbol": "NOT_A_GENE"}, 9606, mapping_index)
        self.assertEqual(unknown["mapping_status"], "unmapped")

    def test_ambiguous_symbol_is_not_joined(self) -> None:
        host_proteins = [
            {"entity_id": entity_id("host_protein", 1), "gene_name": "DUP", "uniprot_id": "P1"},
            {"entity_id": entity_id("host_protein", 2), "gene_name": "DUP", "uniprot_id": "P2"},
        ]
        mapping_index = index_gene_mapping(build_local_gene_mapping(host_proteins)["records"])
        result = resolve_feature_mapping({"gene_symbol": "DUP"}, 9606, mapping_index)
        self.assertEqual(result["mapping_status"], "ambiguous")
        self.assertIsNone(result["protein_entity_id"])


class GeoCatalogTests(unittest.TestCase):
    def test_catalog_fixture_validates(self) -> None:
        catalog = json.loads(read_fixture("geo_catalog_min.json"))
        issues = validate_catalog(catalog, ["PM-HST-0001", "PM-HST-0002"])
        self.assertEqual(issues, [])

    def test_catalog_validation_rejects_overlap_and_bad_p_values(self) -> None:
        catalog = json.loads(read_fixture("geo_catalog_min.json"))
        catalog["omics_contrasts"][0]["control_sample_ids"].append("PM-OMS-0001")
        catalog["omics_results"][0]["q_value"] = math.nan
        issues = validate_catalog(catalog, ["PM-HST-0001", "PM-HST-0002"])
        self.assertTrue(any("reuses case and control" in issue for issue in issues))
        self.assertTrue(any("invalid q_value" in issue for issue in issues))

    def test_raw_count_matrices_are_unsupported(self) -> None:
        parsed = {
            "series": {"type": "Expression profiling by high throughput sequencing"},
            "feature_values": {"1": {"GSM1": 120.0, "GSM2": 90.0}},
        }
        supported, transform, warnings = _matrix_support(parsed)
        self.assertFalse(supported)
        self.assertEqual(transform, "raw_counts")
        self.assertTrue(warnings)


if __name__ == "__main__":
    unittest.main()
