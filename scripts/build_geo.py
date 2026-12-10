#!/usr/bin/env python3
"""Build the PathoMap GEO omics catalog and per-study artifacts.

The build never writes into the curated interaction tables. It reads the
approved GEO seed list, parses processed series matrices, resolves exact
gene-to-protein links, computes confirmed infected/control contrasts and emits
a separate ``geo-omics-1.0`` catalog.
"""

from __future__ import annotations

import argparse
import hashlib
import math
import sys
from pathlib import Path
from typing import Any, Optional

sys.path.insert(0, str(Path(__file__).parent))

from build_common import ROOT, no_writes, utc_now, write_json
from geo_client import fetch_platform_annotation_text, fetch_series_matrix_text, fetch_uniprot_gene_candidates
from geo_omics import (
    ANALYSIS_VERSION,
    DEFAULT_FDR,
    DEFAULT_LOG2FC,
    HOST_TAX_ID,
    MAX_MISSING_FRACTION,
    build_contrasts,
    build_local_gene_mapping,
    calculate_contrast,
    collapse_features,
    derive_sample_fields,
    gene_key_for,
    index_gene_mapping,
    load_gene_mapping,
    parse_platform_annotation,
    parse_series_matrix,
    resolve_feature_mapping,
    split_multi,
    validate_catalog,
)
from identifiers import entity_id
from io_utils import read_json

DATA_DIR = ROOT / "data"
DATASET_PATH = DATA_DIR / "pathomap-dataset.json"
SEEDS_PATH = DATA_DIR / "sources" / "geo_series_seeds.json"
OVERRIDES_PATH = DATA_DIR / "sources" / "geo_contrast_overrides.json"
MAPPING_PATH = DATA_DIR / "derived" / "geo" / "gene_protein_map.json"
CATALOG_PATH = DATA_DIR / "derived" / "geo" / "geo_catalog.json"
STUDIES_DIR = DATA_DIR / "derived" / "geo" / "studies"
SCHEMA_PATH = DATA_DIR / "schema" / "geo_omics.schema.json"
REGISTRY_PATH = DATA_DIR / "sources" / "geo" / "omics_ids.json"
CACHE_ROOT = DATA_DIR / "sources" / "geo"

# Maps common organism names to NCBI taxonomy IDs for GEO study inference.
ORGANISM_TAX = {
    "homo sapiens": 9606,
    "human": 9606,
    "mus musculus": 10090,
    "mouse": 10090,
    "rattus norvegicus": 10116,
    "rat": 10116,
}

SCHEMA = {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "title": "PathoMap GEO omics catalog",
    "type": "object",
    "required": [
        "meta",
        "omics_studies",
        "omics_samples",
        "omics_features",
        "omics_contrasts",
        "omics_results",
    ],
    "properties": {
        "meta": {"type": "object"},
        "omics_studies": {"type": "array"},
        "omics_samples": {"type": "array"},
        "omics_features": {"type": "array"},
        "omics_contrasts": {"type": "array"},
        "omics_results": {"type": "array"},
    },
}


class IdRegistry:
    """Persistent, append-only assignment of omics entity IDs."""

    def __init__(self, payload: Optional[dict[str, Any]] = None) -> None:
        self.payload = payload if isinstance(payload, dict) else {}

    def assign(self, section: str, key: str, entity_type: str) -> str:
        block = self.payload.setdefault(section, {"next": 1, "ids": {}})
        ids = block.setdefault("ids", {})
        if key in ids:
            return ids[key]
        next_number = int(block.get("next", 1))
        used = set(ids.values())
        while entity_id(entity_type, next_number) in used:
            next_number += 1
        assigned = entity_id(entity_type, next_number)
        ids[key] = assigned
        block["next"] = next_number + 1
        return assigned


def _seed_entries(payload: Any) -> list[dict[str, Any]]:
    if isinstance(payload, list):
        entries = payload
    elif isinstance(payload, dict):
        entries = payload.get("series", [])
    else:
        entries = []
    normalized: list[dict[str, Any]] = []
    for entry in entries:
        if isinstance(entry, str):
            normalized.append({"geo_accession": entry})
        elif isinstance(entry, dict) and entry.get("geo_accession"):
            normalized.append(entry)
    return normalized


def _override_entries(payload: Any, gse: str) -> list[dict[str, Any]]:
    if not isinstance(payload, dict):
        return []
    value = payload.get(gse)
    if isinstance(value, list):
        return [item for item in value if isinstance(item, dict)]
    series = payload.get("series")
    if isinstance(series, dict) and isinstance(series.get(gse), list):
        return [item for item in series[gse] if isinstance(item, dict)]
    return []


def _infer_tax_id(seed: dict[str, Any], parsed: dict[str, Any]) -> Optional[int]:
    value = seed.get("tax_id")
    if value is not None:
        try:
            return int(value)
        except (TypeError, ValueError):
            pass
    for sample in parsed.get("samples", []):
        organism = str(sample.get("organism") or "").strip().lower()
        if organism in ORGANISM_TAX:
            return ORGANISM_TAX[organism]
    return None


def _matrix_support(parsed: dict[str, Any]) -> tuple[bool, str, list[str]]:
    values = [
        value
        for feature in parsed.get("feature_values", {}).values()
        for value in feature.values()
        if isinstance(value, (int, float)) and math.isfinite(value)
    ]
    if not values:
        return False, "unknown", ["The series matrix contains no numeric expression values."]
    warnings: list[str] = []
    maximum = max(values)
    negative = any(value < 0 for value in values)
    # Only the first 5000 values are checked to avoid scanning huge matrices.
    integerish = all(abs(value - round(value)) < 1e-9 for value in values[:5000])
    processing = " ".join(
        str(parsed.get("series", {}).get(key, ""))
        for key in ("data_processing", "data_processing_software")
    ).lower()
    # "count" or "raw" in processing text indicates RNA-seq counts.
    # Such matrices need specialized normalization.
    if "count" in processing or "raw" in processing:
        if integerish:
            return False, "raw_counts", ["Raw RNA-seq counts require a dedicated normalization backend."]
        warnings.append("Data-processing text mentions counts; confirm the matrix is already normalized.")
    if negative:
        return True, "log2", warnings
    # Large integer values suggest raw counts rather than log-transformed expression.
    if maximum > 50 and integerish:
        return False, "raw_counts", ["Integer values above 50 look like raw counts; not analyzed in v1."]
    if maximum > 50:
        return True, "linear_to_log2", [*warnings, "Values were log2(x + 1)-transformed before testing."]
    return True, "log2", warnings


def _transform(values: dict[str, Optional[float]], transform: str) -> dict[str, Optional[float]]:
    if transform != "linear_to_log2":
        return values
    return {
        key: (math.log2(value + 1.0) if isinstance(value, (int, float)) and math.isfinite(value) and value >= 0 else None)
        for key, value in values.items()
    }


def _pathogen_lookup(pathogens: list[dict[str, Any]]) -> list[tuple[str, dict[str, Any]]]:
    lookup: list[tuple[str, dict[str, Any]]] = []
    for pathogen in pathogens:
        for field in ("name", "scientific_name", "species"):
            value = pathogen.get(field)
            if value and len(str(value).strip()) >= 4:
                lookup.append((str(value).strip().lower(), pathogen))
    # Longer pathogen names are matched first to prefer specific over generic names.
    return sorted(lookup, key=lambda item: len(item[0]), reverse=True)


def _match_pathogen(text: str, lookup: list[tuple[str, dict[str, Any]]]) -> Optional[str]:
    lowered = text.lower()
    matches = {
        pathogen.get("entity_id")
        for name, pathogen in lookup
        if name in lowered and pathogen.get("entity_id")
    }
    return next(iter(matches)) if len(matches) == 1 else None


def _load_mapping(
    host_proteins: list[dict[str, Any]],
    *,
    refresh_mapping: bool,
    args: argparse.Namespace,
    warnings: list[str],
) -> list[dict[str, Any]]:
    local = build_local_gene_mapping(host_proteins, HOST_TAX_ID)["records"]
    existing = load_gene_mapping(read_json(MAPPING_PATH)) if MAPPING_PATH.exists() else []
    if not refresh_mapping:
        return existing or local

    records: list[dict[str, Any]] = []
    for record in local:
        if record.get("status") != "resolved" or not record.get("gene_symbol"):
            records.append(record)
            continue
        symbol = record["gene_symbol"]
        protein_uniprot = record.get("uniprot_id")
        # Symbol + UniProt pairs give high-confidence gene mapping.
        try:
            candidates = fetch_uniprot_gene_candidates(symbol, HOST_TAX_ID, CACHE_ROOT, args)
        except Exception as error:  # noqa: BLE001 - enrichment degrades with a warning
            warnings.append(f"UniProt mapping lookup failed for {symbol}: {error}")
            records.append(record)
            continue
        matching = [item for item in candidates if item.get("accession") == protein_uniprot]
        if len(matching) == 1:
            candidate = matching[0]
            records.append(
                {
                    **record,
                    "entrez_id": candidate.get("entrez_id"),
                    "ensembl_id": candidate.get("ensembl_id"),
                    "gene_key": (
                        f"NCBI:{HOST_TAX_ID}:{candidate['entrez_id']}"
                        if candidate.get("entrez_id")
                        else record["gene_key"]
                    ),
                    "status": "resolved",
                    "method": "entrez_uniprot" if candidate.get("entrez_id") else "uniprot_gene_symbol",
                    "confidence": "high" if candidate.get("entrez_id") else "medium",
                }
            )
        elif len(candidates) > 1:
            records.append(
                {
                    **record,
                    "status": "ambiguous",
                    "protein_entity_id": None,
                    "confidence": "low",
                    "candidates": candidates,
                }
            )
        else:
            records.append(record)
    return records


def _study_payload(
    seed: dict[str, Any],
    study_id: str,
    parsed: dict[str, Any],
    *,
    tax_id: Optional[int],
    source_url: str,
    matrix_sha256: Optional[str],
    platform_sha256: dict[str, str],
    warnings: list[str],
) -> dict[str, Any]:
    meta = parsed.get("study", {})
    return {
        "entity_id": study_id,
        "geo_accession": seed["geo_accession"],
        "title": meta.get("title") or seed.get("title"),
        "summary": meta.get("summary") or seed.get("summary"),
        "tax_id": tax_id,
        "organism": next(
            (sample.get("organism") for sample in parsed.get("samples", []) if sample.get("organism")),
            None,
        ),
        "platform_ids": meta.get("platform_ids") or seed.get("platform_ids") or [],
        "n_samples": len(parsed.get("table_sample_ids", []) or []),
        "study_type": meta.get("type") or seed.get("study_type"),
        "overall_design": meta.get("overall_design"),
        "pubmed_ids": meta.get("pubmed_ids") or seed.get("pubmed_ids") or [],
        "submission_date": meta.get("submission_date") or seed.get("submission_date"),
        "last_update": meta.get("last_update") or seed.get("last_update"),
        "discovery_query": seed.get("query_id") or seed.get("discovery_query") or "manual-seed",
        "source_url": source_url,
        "contrast_count": 0,
        "analyzed_contrast_count": 0,
        "mapped_feature_count": 0,
        "status": "parsed",
        "warnings": warnings,
        "provenance": {
            "matrix_sha256": matrix_sha256,
            "platform_sha256": platform_sha256,
            "fetched_at": utc_now(),
        },
    }


def _process_study(
    seed: dict[str, Any],
    core: dict[str, Any],
    overrides: dict[str, Any],
    registry: IdRegistry,
    mapping_index: dict[tuple[str, int, str], list[dict[str, Any]]],
    args: argparse.Namespace,
) -> tuple[dict[str, Any], list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]], dict[str, Any], list[dict[str, Any]], dict[str, Any]]:
    gse = seed["geo_accession"]
    study_id = registry.assign("studies", gse, "omics_study")
    warnings: list[str] = []
    try:
        text = fetch_series_matrix_text(gse, CACHE_ROOT, args)
    except Exception as error:  # noqa: BLE001 - one failed study must not abort the catalog
        study = {
            "entity_id": study_id,
            "geo_accession": gse,
            "title": seed.get("title"),
            "summary": seed.get("summary"),
            "tax_id": seed.get("tax_id"),
            "organism": None,
            "platform_ids": seed.get("platform_ids") or [],
            "n_samples": seed.get("n_samples"),
            "study_type": seed.get("study_type"),
            "overall_design": None,
            "pubmed_ids": seed.get("pubmed_ids") or [],
            "submission_date": seed.get("submission_date"),
            "last_update": seed.get("last_update"),
            "discovery_query": seed.get("query_id") or "manual-seed",
            "source_url": f"https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc={gse}",
            "contrast_count": 0,
            "analyzed_contrast_count": 0,
            "mapped_feature_count": 0,
            "status": "failed",
            "warnings": [f"Could not fetch series matrix: {error}"],
            "provenance": {"fetched_at": utc_now()},
        }
        return (
            study,
            [],
            [],
            [],
            {"status": "failed", "warnings": study["warnings"], "feature_count": 0, "resolved_feature_count": 0},
            [],
            {"schema_version": "geo-omics-1.0", "study": study, "samples": [], "features": [], "contrasts": [], "results": []},
        )

    parsed = parse_series_matrix(text)
    matrix_sha256 = hashlib.sha256(text.encode("utf-8")).hexdigest()
    tax_id = _infer_tax_id(seed, parsed)
    platform_ids = parsed.get("study", {}).get("platform_ids") or seed.get("platform_ids") or []
    platform_id = platform_ids[0] if platform_ids else None
    platform_annotation: dict[str, dict[str, Optional[str]]] = {}
    platform_sha256: dict[str, str] = {}
    if platform_id:
        try:
            annotation_text = fetch_platform_annotation_text(platform_id, CACHE_ROOT, args)
            platform_annotation = parse_platform_annotation(annotation_text)
            platform_sha256[platform_id] = hashlib.sha256(annotation_text.encode("utf-8")).hexdigest()
        except Exception as error:  # noqa: BLE001
            warnings.append(f"Could not fetch {platform_id} annotation: {error}")
    else:
        warnings.append("No GEO platform accession was found; features cannot be mapped.")

    supported, transform, matrix_warnings = _matrix_support(parsed)
    warnings.extend(matrix_warnings)
    study = _study_payload(
        seed,
        study_id,
        parsed,
        tax_id=tax_id,
        source_url=f"https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc={gse}",
        matrix_sha256=matrix_sha256,
        platform_sha256=platform_sha256,
        warnings=warnings,
    )
    study["matrix_transform"] = transform
    study["matrix_supported"] = supported

    table_ids = parsed.get("table_sample_ids", []) or []
    raw_samples = parsed.get("samples", []) or []
    samples: list[dict[str, Any]] = []
    gsm_to_entity: dict[str, str] = {}
    pathogen_lookup = _pathogen_lookup(core.get("pathogens", []) or [])
    for index, gsm in enumerate(table_ids):
        raw = raw_samples[index] if index < len(raw_samples) else {}
        raw = {**raw, "geo_sample_accession": gsm}
        derived = derive_sample_fields(raw)
        text_for_match = " ".join(
            str(value)
            for value in [derived.get("title"), derived.get("source_name"), derived.get("treatment")]
            if value
        )
        derived["pathogen_entity_id"] = _match_pathogen(text_for_match, pathogen_lookup)
        sample_id = registry.assign("samples", f"{gse}|{gsm}", "omics_sample")
        gsm_to_entity[gsm] = sample_id
        samples.append(
            {
                "entity_id": sample_id,
                "omics_id": study_id,
                "geo_sample_accession": gsm,
                "title": derived.get("title"),
                "source_name": derived.get("source_name"),
                "tax_id": tax_id,
                "organism": derived.get("organism"),
                "condition_label": derived.get("condition_label"),
                "condition_role": derived.get("condition_role"),
                "infection_status": derived.get("infection_status"),
                "pathogen_entity_id": derived.get("pathogen_entity_id"),
                "timepoint": derived.get("timepoint"),
                "tissue": derived.get("tissue"),
                "cell_type": derived.get("cell_type"),
                "genotype": derived.get("genotype"),
                "treatment": derived.get("treatment"),
                "donor_id": derived.get("donor_id"),
                "replicate": derived.get("replicate"),
                "included": derived.get("included"),
                "exclusion_reason": derived.get("exclusion_reason"),
                "characteristics": derived.get("characteristics") or {},
            }
        )

    features: list[dict[str, Any]] = []
    resolved_features: list[dict[str, Any]] = []
    mapping_counts = {"resolved": 0, "ambiguous": 0, "unmapped": 0, "taxon_mismatch": 0}
    for probe, raw_values in parsed.get("feature_values", {}).items():
        annotation = platform_annotation.get(probe, {})
        symbols = split_multi(annotation.get("gene_symbol"))
        entrez_ids = split_multi(annotation.get("entrez_id"))
        ensembl_ids = split_multi(annotation.get("ensembl_id"))
        symbol = symbols[0] if len(symbols) == 1 else None
        entrez = entrez_ids[0] if len(entrez_ids) == 1 else None
        ensembl = ensembl_ids[0] if len(ensembl_ids) == 1 else None
        gene_key = gene_key_for(tax_id, entrez, symbol, ensembl) if tax_id else None
        mapping = resolve_feature_mapping(
            {"entrez_id": entrez, "gene_symbol": symbol, "ensembl_id": ensembl},
            tax_id or 0,
            mapping_index,
        )
        mapping_counts[mapping["mapping_status"]] = mapping_counts.get(mapping["mapping_status"], 0) + 1
        values = {
            gsm_to_entity[gsm]: value
            for gsm, value in raw_values.items()
            if gsm in gsm_to_entity
        }
        values = _transform(values, transform)
        feature = {
            "feature_key": f"{platform_id or 'GPL_UNKNOWN'}:{probe}",
            "omics_id": study_id,
            "platform_id": platform_id,
            "probe_id": probe,
            "gene_key": gene_key,
            "entrez_id": entrez,
            "ensembl_id": ensembl,
            "gene_symbol": symbol,
            "probe_count": 1,
            "protein_entity_id": mapping["protein_entity_id"],
            "mapping_status": mapping["mapping_status"],
            "mapping_method": mapping["mapping_method"],
            "mapping_confidence": mapping["mapping_confidence"],
            "values": values,
        }
        features.append(feature)
        if mapping["mapping_status"] == "resolved":
            resolved_features.append(feature)

    study["feature_count"] = len(features)
    study["mapped_feature_count"] = len(resolved_features)
    study["mapping_counts"] = mapping_counts
    if not supported:
        warnings.append("No contrast was analyzed because the matrix format is unsupported.")
    if tax_id != HOST_TAX_ID:
        warnings.append("Study taxon does not match curated human host proteins; no genes were mapped.")

    contrasts = build_contrasts(
        study_id,
        samples,
        _override_entries(overrides, gse),
        matrix_supported=supported,
    )
    collapsed = collapse_features(features)
    results: list[dict[str, Any]] = []
    host_protein_ids = {protein.get("entity_id") for protein in core.get("host_proteins", []) or []}
    for contrast in contrasts:
        contrast_key = "|".join(
            [
                gse,
                contrast.get("source", "auto"),
                ",".join(contrast.get("case_sample_ids", [])),
                ",".join(contrast.get("control_sample_ids", [])),
                str(contrast.get("timepoint")),
                str(contrast.get("tissue")),
                str(contrast.get("cell_type")),
            ]
        )
        contrast["entity_id"] = registry.assign("contrasts", contrast_key, "omics_contrast")
        if contrast.get("status") != "confirmed":
            continue
        calculation = calculate_contrast(contrast, samples, collapsed, transform=transform)
        contrast["status"] = calculation["status"]
        contrast["warnings"] = [*contrast.get("warnings", []), *calculation.get("warnings", [])]
        contrast["n_tested"] = calculation.get("n_tested", 0)
        contrast["n_significant"] = calculation.get("n_significant", 0)
        contrast["results_mapped_to_host_proteins"] = 0
        for row in calculation.get("results", []):
            if row.get("protein_entity_id") not in host_protein_ids:
                continue
            result = {
                "result_key": f"{contrast['entity_id']}:{row['gene_key']}",
                "contrast_id": contrast["entity_id"],
                "omics_id": study_id,
                "feature_key": None,
                "gene_key": row["gene_key"],
                "gene_symbol": row.get("gene_symbol"),
                "protein_entity_id": row["protein_entity_id"],
                "log2_fold_change": _round(row.get("log2_fold_change")),
                "mean_case": _round(row.get("mean_case")),
                "mean_control": _round(row.get("mean_control")),
                "statistic": _round(row.get("statistic")),
                "p_value": _round(row.get("p_value"), 8),
                "q_value": _round(row.get("q_value"), 8),
                "direction": row.get("direction"),
                "significant": row.get("significant"),
                "method": row.get("method"),
                "n_case": row.get("n_case"),
                "n_control": row.get("n_control"),
                "transform": row.get("transform"),
            }
            results.append(result)
            contrast["results_mapped_to_host_proteins"] += 1
        if calculation["status"] == "analyzed" and not contrast["results_mapped_to_host_proteins"]:
            contrast["warnings"].append("No tested genes mapped to curated host proteins.")
    study["contrast_count"] = len(contrasts)
    study["analyzed_contrast_count"] = sum(1 for contrast in contrasts if contrast.get("status") == "analyzed")
    study["status"] = "parsed" if supported else "partial"
    study["warnings"] = warnings

    artifact = {
        "schema_version": "geo-omics-1.0",
        "study": study,
        "samples": samples,
        "features": features,
        "contrasts": contrasts,
        "results": results,
        "provenance": {
            **study.get("provenance", {}),
            "analysis_version": ANALYSIS_VERSION,
            "parameters": {
                "fdr": DEFAULT_FDR,
                "log2fc_threshold": DEFAULT_LOG2FC,
                "missing_fraction_limit": MAX_MISSING_FRACTION,
                "host_tax_id": HOST_TAX_ID,
            },
        },
    }
    study_meta = {
        "status": study["status"],
        "warnings": warnings,
        "feature_count": len(features),
        "resolved_feature_count": len(resolved_features),
    }
    return study, samples, resolved_features, contrasts, study_meta, results, artifact  # type: ignore[return-value]


def _round(value: Any, digits: int = 6) -> Optional[float]:
    # Defaults to 6 decimals; p/q-values use 8 to preserve statistical precision.
    if not isinstance(value, (int, float)) or not math.isfinite(value):
        return None
    return round(float(value), digits)


def build(
    *,
    check: bool = False,
    refresh: bool = False,
    no_network: bool = False,
    refresh_mapping: bool = False,
    series: Optional[list[str]] = None,
    strict: bool = False,
) -> int:
    if check:
        if not CATALOG_PATH.exists():
            print(f"Missing GEO catalog: {CATALOG_PATH}", file=sys.stderr)
            return 1
        catalog = read_json(CATALOG_PATH)
        core = read_json(DATASET_PATH)
        issues = validate_catalog(catalog, [protein.get("entity_id") for protein in core.get("host_proteins", [])])
        for issue in issues:
            print(issue, file=sys.stderr)
        return 0 if not issues else 1

    core = read_json(DATASET_PATH)
    seeds = _seed_entries(read_json(SEEDS_PATH) if SEEDS_PATH.exists() else [])
    if series:
        allowed = {value.upper() for value in series}
        seeds = [seed for seed in seeds if seed["geo_accession"].upper() in allowed]
    overrides = read_json(OVERRIDES_PATH) if OVERRIDES_PATH.exists() else {}
    registry = IdRegistry(read_json(REGISTRY_PATH) if REGISTRY_PATH.exists() else {})
    args = argparse.Namespace(refresh=refresh, no_network=no_network)
    mapping_warnings: list[str] = []
    mapping_records = _load_mapping(
        core.get("host_proteins", []) or [],
        refresh_mapping=refresh_mapping,
        args=args,
        warnings=mapping_warnings,
    )
    mapping_index = index_gene_mapping(mapping_records)

    studies: list[dict[str, Any]] = []
    samples: list[dict[str, Any]] = []
    features: list[dict[str, Any]] = []
    contrasts: list[dict[str, Any]] = []
    results: list[dict[str, Any]] = []
    study_meta: dict[str, Any] = {}

    for seed in seeds:
        gse = seed.get("geo_accession", "unknown")
        try:
            output = _process_study(seed, core, overrides, registry, mapping_index, args)
        except Exception as error:  # noqa: BLE001 - one bad study must not delete the catalog
            study_id = registry.assign("studies", gse, "omics_study")
            studies.append(
                {
                    "entity_id": study_id,
                    "geo_accession": gse,
                    "title": seed.get("title"),
                    "status": "failed",
                    "warnings": [f"Study processing failed: {error}"],
                }
            )
            study_meta[gse] = {"status": "failed", "warnings": [str(error)], "feature_count": 0, "resolved_feature_count": 0}
            continue
        study, study_samples, study_features, study_contrasts, meta, study_results, artifact = output
        studies.append(study)
        samples.extend(study_samples)
        features.extend(study_features)
        contrasts.extend(study_contrasts)
        results.extend(study_results)
        study_meta[gse] = meta
        write_json(STUDIES_DIR / f"{gse}.json", artifact)

    catalog = {
        "meta": {
            "schema_version": "geo-omics-1.0",
            "analysis_version": ANALYSIS_VERSION,
            "generated_at": utc_now(),
            "source_dataset_sha256": hashlib.sha256(DATASET_PATH.read_bytes()).hexdigest(),
            "host_tax_id": HOST_TAX_ID,
            "mapping_method": "exact Entrez/symbol with curated host-protein verification",
            "mapping_records": len(mapping_records),
            "mapping_warnings": mapping_warnings,
            "parameters": {
                "fdr": DEFAULT_FDR,
                "log2fc_threshold": DEFAULT_LOG2FC,
                "missing_fraction_limit": MAX_MISSING_FRACTION,
                "min_auto_replicates": 3,
                "min_test_replicates": 2,
            },
            "counts": {
                "studies": len(studies),
                "samples": len(samples),
                "features": len(features),
                "contrasts": len(contrasts),
                "results": len(results),
            },
            "study_status": study_meta,
        },
        "omics_studies": studies,
        "omics_samples": samples,
        "omics_features": features,
        "omics_contrasts": contrasts,
        "omics_results": results,
    }
    issues = validate_catalog(catalog, [protein.get("entity_id") for protein in core.get("host_proteins", [])])
    if issues:
        for issue in issues:
            print(issue, file=sys.stderr)
        if strict:
            return 1
    write_json(MAPPING_PATH, {"schema_version": "geo-gene-protein-map-1.0", "records": mapping_records})
    write_json(CATALOG_PATH, catalog)
    write_json(SCHEMA_PATH, SCHEMA)
    write_json(REGISTRY_PATH, registry.payload)
    return 0 if not issues or not strict else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build the GEO omics catalog.")
    parser.add_argument("--check", action="store_true", help="Validate existing artifacts without writing.")
    parser.add_argument("--refresh", action="store_true", help="Ignore cached GEO responses.")
    parser.add_argument("--no-network", action="store_true", help="Use cached responses only.")
    parser.add_argument("--refresh-mapping", action="store_true", help="Verify gene mappings against UniProt.")
    parser.add_argument("--series", action="append", help="Only rebuild the supplied GSE accession.")
    parser.add_argument("--strict", action="store_true", help="Fail on validation issues.")
    parsed = parser.parse_args(argv)
    try:
        if parsed.check:
            with no_writes():
                return build(check=True, strict=parsed.strict)
        return build(
            check=False,
            refresh=parsed.refresh,
            no_network=parsed.no_network,
            refresh_mapping=parsed.refresh_mapping,
            series=parsed.series,
            strict=parsed.strict,
        )
    except Exception as error:  # noqa: BLE001 - CLI boundary
        print(f"GEO build failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
