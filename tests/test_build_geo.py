"""End-to-end build test for the GEO omics catalog using local fixtures."""

from __future__ import annotations

import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import build_geo
from identifiers import entity_id

FIXTURES = ROOT / "tests" / "fixtures" / "geo"


def read_fixture(name: str) -> str:
    return (FIXTURES / name).read_text(encoding="utf-8")


class BuildGeoIntegrationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.dataset_path = self.root / "pathomap-dataset.json"
        self.seeds_path = self.root / "geo_series_seeds.json"
        self.overrides_path = self.root / "geo_contrast_overrides.json"
        self.mapping_path = self.root / "derived" / "gene_protein_map.json"
        self.catalog_path = self.root / "derived" / "geo_catalog.json"
        self.studies_dir = self.root / "derived" / "studies"
        self.schema_path = self.root / "schema" / "geo_omics.schema.json"
        self.registry_path = self.root / "geo" / "omics_ids.json"

        self.dataset_path.write_text(
            json.dumps(
                {
                    "meta": {"schema_version": "pathomap-1.0"},
                    "pathogens": [{"entity_id": entity_id("pathogen", 1), "pathogen_id": 1, "name": "Klebsiella pneumoniae"}],
                    "host_proteins": [
                        {
                            "entity_id": entity_id("host_protein", 1),
                            "host_protein_id": 1,
                            "protein_name": "Cellular tumor antigen p53",
                            "gene_name": "TP53",
                            "uniprot_id": "P04637",
                        },
                        {
                            "entity_id": entity_id("host_protein", 2),
                            "host_protein_id": 2,
                            "protein_name": "Actin, cytoplasmic 1",
                            "gene_name": "ACTB",
                            "uniprot_id": "P60709",
                        },
                    ],
                }
            ),
            encoding="utf-8",
        )
        self.seeds_path.write_text(
            json.dumps({"series": [{"geo_accession": "GSE_TEST_SMALL", "tax_id": 9606, "study_type": "Expression profiling by array"}]}),
            encoding="utf-8",
        )
        self.overrides_path.write_text(read_fixture("geo_contrast_overrides.json"), encoding="utf-8")
        self.original_dataset = self.dataset_path.read_bytes()

    def tearDown(self) -> None:
        self.temp.cleanup()

    def test_build_writes_separate_catalog_and_known_answer_results(self) -> None:
        with mock.patch.multiple(
            build_geo,
            DATASET_PATH=self.dataset_path,
            SEEDS_PATH=self.seeds_path,
            OVERRIDES_PATH=self.overrides_path,
            MAPPING_PATH=self.mapping_path,
            CATALOG_PATH=self.catalog_path,
            STUDIES_DIR=self.studies_dir,
            SCHEMA_PATH=self.schema_path,
            REGISTRY_PATH=self.registry_path,
            fetch_series_matrix_text=lambda gse, cache_root, args: read_fixture("series_matrix_small.txt"),
            fetch_platform_annotation_text=lambda gpl, cache_root, args: read_fixture("platform_annot_small.txt"),
        ):
            self.assertEqual(build_geo.build(no_network=True, strict=True), 0)

        catalog = json.loads(self.catalog_path.read_text(encoding="utf-8"))
        self.assertEqual(self.dataset_path.read_bytes(), self.original_dataset)
        self.assertEqual(catalog["meta"]["schema_version"], "geo-omics-1.0")
        self.assertEqual(catalog["meta"]["counts"]["studies"], 1)
        self.assertEqual(catalog["meta"]["counts"]["samples"], 6)

        study = catalog["omics_studies"][0]
        self.assertEqual(study["status"], "parsed")
        self.assertEqual(study["mapped_feature_count"], 3)

        self.assertEqual(len(catalog["omics_contrasts"]), 1)
        contrast = catalog["omics_contrasts"][0]
        self.assertEqual(contrast["status"], "analyzed")
        self.assertEqual(contrast["source"], "override")
        self.assertEqual(len(contrast["case_sample_ids"]), 3)
        self.assertEqual(len(contrast["control_sample_ids"]), 3)

        results = {row["gene_symbol"]: row for row in catalog["omics_results"]}
        self.assertAlmostEqual(results["TP53"]["log2_fold_change"], 2.0, places=6)
        self.assertAlmostEqual(results["TP53"]["p_value"], 0.00025522, places=9)
        self.assertTrue(results["TP53"]["significant"])
        self.assertEqual(results["TP53"]["direction"], "up")
        self.assertFalse(results["ACTB"]["significant"])
        self.assertEqual(results["ACTB"]["direction"], "unchanged")
        self.assertEqual(results["TP53"]["protein_entity_id"], entity_id("host_protein", 1))

        self.assertTrue(self.mapping_path.exists())
        self.assertTrue((self.studies_dir / "GSE_TEST_SMALL.json").exists())
        self.assertTrue(self.schema_path.exists())
        self.assertTrue(self.registry_path.exists())

    def test_check_mode_rejects_a_missing_catalog(self) -> None:
        with mock.patch.multiple(
            build_geo,
            DATASET_PATH=self.dataset_path,
            CATALOG_PATH=self.catalog_path,
        ):
            self.assertEqual(build_geo.build(check=True), 1)


if __name__ == "__main__":
    unittest.main()
