"""IntAct adapter (PSI-MITAB 2.5/2.7).

Only interactions whose participants resolve to an existing curated
``(effector, host_protein)`` pair become evidence. Everything else is retained
in the staging table with an explicit mapping status instead of being dropped.
"""

from __future__ import annotations

import re
from typing import Iterable

from ingestion.identifier_mapper import EntityIndex, only
from ingestion.models import IngestResult
from ingestion.normalizer import as_float, clean_text
from ingestion.staging import staging_record

UNIPROT_PATTERN = re.compile(r"uniprotkb:([A-Za-z0-9-]+)")
TAXID_PATTERN = re.compile(r"taxid:(\d+)")
PSI_TERM_PATTERN = re.compile(r"\((.*?)\)")

SOURCE = "intact"
LABEL = "IntAct"



def _terms(field: str) -> list[str]:
    """Split a pipe-delimited PSI-MI field into display names."""
    names: list[str] = []
    for token in clean_text(field).split("|"):
        token = token.strip()
        if not token or token == "-":
            continue
        match = PSI_TERM_PATTERN.search(token)
        if match:
            names.append(match.group(1).strip())
            continue
        names.append(token.split(":")[-1].strip())
    return names


def _first_term(field: str) -> str | None:
    names = _terms(field)
    return names[0] if names else None


def _accessions(field: str) -> tuple[str, ...]:
    """Return UniProt accessions from a MITAB interactor-ID column."""
    found = UNIPROT_PATTERN.findall(clean_text(field))
    seen: list[str] = []
    for accession in found:
        if accession not in seen:
            seen.append(accession)
    return tuple(seen)


def _taxid(field: str) -> str | None:
    match = TAXID_PATTERN.search(clean_text(field))
    return match.group(1) if match else None


def _publication(field: str) -> tuple[str | None, str | None]:
    """Return ``(doi, pmid)`` parsed from a MITAB publication-ID column."""
    doi = pmid = None
    for token in clean_text(field).split("|"):
        token = token.strip()
        lowered = token.lower()
        if lowered.startswith("doi:"):
            doi = token[4:].strip() or None
        elif lowered.startswith("pubmed:"):
            pmid = token[7:].strip() or None
        elif lowered.startswith("pmid:"):
            pmid = token[5:].strip() or None
    return doi, pmid


def _confidence(field: str) -> tuple[float | None, str | None]:
    """Return the first numeric confidence value and its scoring method."""
    for token in clean_text(field).split("|"):
        name, _, raw = token.strip().partition(":")
        value = as_float(raw.split("(")[0].strip())
        if value is not None:
            return value, name or None
    return None, None


def parse_mitab(text: str) -> list[dict]:
    """Parse IntAct/HPIDB PSI-MITAB text into normalized records.

    Only the stable core columns are read: participant IDs, detection method,
    publication, interaction type, source database, interaction ID and
    confidence. Missing optional columns are tolerated.
    """
    records: list[dict] = []
    for line_number, line in enumerate(text.splitlines(), start=1):
        if not line.strip() or line.startswith("#"):
            continue
        columns = line.rstrip("\n").split("\t")
        # At least 13 columns are required for stable MITAB 2.5/2.7 core fields.
        if len(columns) < 13:
            continue
        accessions_a = _accessions(columns[0])
        accessions_b = _accessions(columns[1])
        if not accessions_a or not accessions_b:
            continue
        doi, pmid = _publication(columns[8])
        confidence_value, confidence_method = _confidence(columns[12])
        interaction_ids = [token.strip() for token in clean_text(columns[11]).split("|") if token.strip()]
        records.append(
            {
                "source_record_id": interaction_ids[0] if interaction_ids else f"line-{line_number}",
                "accessions_a": accessions_a,
                "accessions_b": accessions_b,
                "taxid_a": _taxid(columns[0]),
                "taxid_b": _taxid(columns[1]),
                "detection_method": _first_term(columns[6]),
                "interaction_type": _first_term(columns[9]),
                "source_database": _first_term(columns[10]),
                "doi": doi,
                "pmid": pmid,
                "confidence_value": confidence_value,
                "confidence_method": confidence_method,
            }
        )
    return records


def _resolve_side(index: EntityIndex, accessions: Iterable[str]) -> set[tuple[str, str]]:
    matches: set[tuple[str, str]] = set()
    for accession in accessions:
        matches.update(index.uniprot(accession))
    return matches


def ingest(
    text: str,
    *,
    retrieved_at: str,
    index: EntityIndex,
    interactions_by_pair: dict[tuple[str, str], str],
    source: str = SOURCE,
    label: str = LABEL,
) -> IngestResult:
    """Map parsed MITAB records onto curated interactions and evidence."""
    records = parse_mitab(text)
    result = IngestResult(source=source, records_read=len(records))

    for record in records:
        side_a = _resolve_side(index, record["accessions_a"])
        side_b = _resolve_side(index, record["accessions_b"])
        # MITAB does not enforce participant ordering; try both orientations.
        effector = only(side_a, "effector")
        host = only(side_b, "host_protein")
        if effector and host:
            pass
        else:
            # Fall back to the host->effector orientation.
            effector = only(side_b, "effector")
            host = only(side_a, "host_protein")

        payload = {
            "accessions_a": list(record["accessions_a"]),
            "accessions_b": list(record["accessions_b"]),
            "detection_method": record["detection_method"],
            "interaction_type": record["interaction_type"],
            "doi": record["doi"],
            "pmid": record["pmid"],
            "source_database": record["source_database"],
        }

        if not effector or not host:
            ambiguous = len(side_a) > 1 or len(side_b) > 1
            result.staging.append(
                staging_record(
                    source_database=source,
                    source_record_id=record["source_record_id"],
                    record_type="interaction",
                    retrieved_at=retrieved_at,
                    payload=payload,
                    mapping_status="ambiguous" if ambiguous else "unmapped",
                    mapping_notes="participants do not resolve to one effector and one host protein",
                )
            )
            continue

        interaction_id = interactions_by_pair.get((effector[1], host[1]))
        if not interaction_id:
            result.staging.append(
                staging_record(
                    source_database=source,
                    source_record_id=record["source_record_id"],
                    record_type="interaction",
                    retrieved_at=retrieved_at,
                    payload=payload,
                    mapping_status="partial",
                    mapped_entity_id=f"{effector[1]}|{host[1]}",
                    mapping_notes="participants resolve but the pair is not a curated interaction",
                )
            )
            continue

        detection = record["detection_method"]
        note_parts = []
        if detection:
            note_parts.append(f"Detection method: {detection}")
        if record["interaction_type"]:
            note_parts.append(f"Interaction type: {record['interaction_type']}")
        result.evidence.append(
            {
                "interaction_id": interaction_id,
                "evidence_class": "experimental",
                "doi": record["doi"],
                "pmid": record["pmid"],
                "database_accession": record["source_record_id"],
                "provenance": f"Imported from {label} PSI-MITAB; experimentally detected interaction.",
                "note": "; ".join(note_parts) or None,
                "source_database": source,
                "source_record_id": record["source_record_id"],
                "detection_method": detection,
                "interaction_type": record["interaction_type"],
                "confidence_value": record["confidence_value"],
                "confidence_method": record["confidence_method"],
                "retrieved_at": retrieved_at,
            }
        )
        result.staging.append(
            staging_record(
                source_database=source,
                source_record_id=record["source_record_id"],
                record_type="interaction",
                retrieved_at=retrieved_at,
                payload=payload,
                mapping_status="mapped",
                mapped_entity_id=interaction_id,
                mapping_notes="attached as additional evidence to a curated interaction",
            )
        )

    return result
