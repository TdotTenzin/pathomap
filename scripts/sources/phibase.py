"""PHI-base adapter.

PHI-base records are pathogen gene / phenotype observations, not direct
molecular interactions. They are imported as annotations (or staged when the
gene cannot be mapped) and never create ``interactions`` rows.
"""

from __future__ import annotations

import csv
import io
import re

from ingestion.identifier_mapper import EntityIndex, only
from ingestion.models import IngestResult
from ingestion.staging import annotation_row, staging_record

SOURCE = "phibase"

# Column aliases observed across PHI-base 4.x and 5.x exports.
_ALIASES = {
    "accession": ("phi_accession", "phi_id", "record_id", "phi_base_accession"),
    "uniprot": ("uniprot_id", "uniprot_accession", "uniprot", "uniprotkb_id"),
    "gene": ("gene_name", "gene", "pathogen_gene", "gene_id"),
    "pathogen": ("pathogen_species", "pathogen_name", "pathogen"),
    "phenotype": (
        "phenotype_of_mutant",
        "mutant_phenotype",
        "phenotype",
        "phenotype_description",
        "phenotype_1",
    ),
    "mutation": ("mutation", "mutation_type", "allele"),
    "publication": ("publication_id", "pmid", "pubmed_id", "publication"),
}


def _normalise_header(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", value.strip().lower()).strip("_")


def _pick(row: dict[str, str], keys: tuple[str, ...]) -> str | None:
    for key in keys:
        value = row.get(key)
        if isinstance(value, str) and value.strip():
            text = value.strip()
            # Common PHI-base null placeholders that should be ignored.
            if text.casefold() in {"-", "na", "n/a", "null", "none", "unknown"}:
                continue
            return text
    return None


def parse_table(text: str) -> list[dict]:
    """Parse a tab-separated PHI-base export, tolerating comment lines."""
    lines = [line for line in text.splitlines() if line.strip() and not line.startswith("#")]
    if not lines:
        return []
    reader = csv.DictReader(io.StringIO("\n".join(lines)), delimiter="\t")
    records: list[dict] = []
    for index, raw in enumerate(reader, start=1):
        row = {_normalise_header(key): value for key, value in raw.items() if key}
        records.append(
            {
                "row": index,
                "accession": _pick(row, _ALIASES["accession"]) or f"phibase-row-{index}",
                "uniprot": _pick(row, _ALIASES["uniprot"]),
                "gene": _pick(row, _ALIASES["gene"]),
                "pathogen": _pick(row, _ALIASES["pathogen"]),
                "phenotype": _pick(row, _ALIASES["phenotype"]),
                "mutation": _pick(row, _ALIASES["mutation"]),
                "publication": _pick(row, _ALIASES["publication"]),
            }
        )
    return records


def _resolve_effector(index: EntityIndex, record: dict) -> tuple[str, str] | None:
    if record["uniprot"]:
        match = only(index.uniprot(record["uniprot"]), "effector")
        if match:
            return match
    if record["gene"]:
        match = only(index.name(record["gene"]), "effector")
        if match:
            return match
    return None


def ingest(
    text: str,
    *,
    retrieved_at: str,
    index: EntityIndex,
    source: str = SOURCE,
) -> IngestResult:
    """Map PHI-base rows to effector annotations, staging unmapped genes."""
    records = parse_table(text)
    result = IngestResult(source=source, records_read=len(records))

    for record in records:
        payload = {
            "gene": record["gene"],
            "pathogen": record["pathogen"],
            "phenotype": record["phenotype"],
            "mutation": record["mutation"],
            "publication": record["publication"],
            "uniprot": record["uniprot"],
        }
        phenotype = record["phenotype"]
        if not phenotype:
            result.staging.append(
                staging_record(
                    source_database=source,
                    source_record_id=record["accession"],
                    record_type="annotation",
                    retrieved_at=retrieved_at,
                    payload=payload,
                    mapping_status="rejected",
                    mapping_notes="record has no phenotype value",
                )
            )
            continue

        effector = _resolve_effector(index, record)
        if not effector:
            result.staging.append(
                staging_record(
                    source_database=source,
                    source_record_id=record["accession"],
                    record_type="annotation",
                    retrieved_at=retrieved_at,
                    payload=payload,
                    mapping_status="unmapped",
                    mapping_notes="gene does not resolve to a curated effector",
                )
            )
            continue

        result.annotations.append(
            annotation_row(
                entity_type="effector",
                entity_id=effector[1],
                annotation_type="virulence_phenotype",
                annotation_value=phenotype,
                source_database=source,
                source_record_id=record["accession"],
                retrieved_at=retrieved_at,
            )
        )
        if record["mutation"]:
            result.annotations.append(
                annotation_row(
                    entity_type="effector",
                    entity_id=effector[1],
                    annotation_type="mutation",
                    annotation_value=record["mutation"],
                    source_database=source,
                    source_record_id=record["accession"],
                    retrieved_at=retrieved_at,
                )
            )
        result.staging.append(
            staging_record(
                source_database=source,
                source_record_id=record["accession"],
                record_type="annotation",
                retrieved_at=retrieved_at,
                payload=payload,
                mapping_status="mapped",
                mapped_entity_id=effector[1],
                mapping_notes="phenotype attached to a curated effector",
            )
        )

    return result
