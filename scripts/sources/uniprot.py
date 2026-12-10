"""UniProt adapter: entries, accession search and entry parsers.

Cache layout (relative to ``data/sources``):

    uniprot/entries/{accession}.json
    uniprot/search/{query}.json

All fetchers raise :class:`http_client.ApiError` on failure so callers can
degrade gracefully and keep the curated seed data.
"""

from __future__ import annotations

import argparse
import urllib.parse
from pathlib import Path
from typing import Optional

from http_client import ApiError
from ingestion.http_cache import cache_path, get_json

UNIPROT_BASE = "https://rest.uniprot.org/uniprotkb"


def fetch_uniprot_entry(
    uniprot_id: str, cache_root: Path, args: argparse.Namespace
) -> dict:
    """Fetch the complete UniProt entry for a protein accession."""
    path = cache_path(cache_root, "uniprot", "entries", uniprot_id)
    url = f"{UNIPROT_BASE}/{uniprot_id}.json"
    payload = get_json(url, args, path)
    if not isinstance(payload, dict) or "primaryAccession" not in payload:
        raise ApiError(f"unexpected UniProt response for {uniprot_id}")
    return payload


def search_uniprot(
    query: str, organism: str, cache_root: Path, args: argparse.Namespace
) -> list[str]:
    """Search UniProt for accessions matching ``query`` in ``organism``.

    Tries ``query AND organism_name:"organism"`` first, then falls back to
    ``query`` alone so near-miss organism names still resolve.
    """
    for attempt, term in enumerate(
        (
            f'{query} AND organism_name:"{organism}"',
            query,
        )
    ):
        path = cache_path(cache_root, "uniprot", "search", term, slugify=True)
        url = (
            f"{UNIPROT_BASE}/search"
            f"?query={urllib.parse.quote(term)}"
            f"&fields=accession,protein_name,organism_name&format=json&size=5"  # size=5 prevents oversized payloads; the first match is used.
        )
        try:
            data = get_json(url, args, path)
        except ApiError:
            if attempt == 0:
                continue
            raise
        results = data.get("results", []) if isinstance(data, dict) else []
        accessions = [
            r["primaryAccession"]
            for r in results
            if isinstance(r, dict) and r.get("primaryAccession")
        ]
        if accessions:
            return accessions
    return []


# ---------------------------------------------------------------------------
# Response parsers (UniProt entry -> enriched fields)
# ---------------------------------------------------------------------------

def _location_value(location: dict, key: str) -> Optional[int]:
    raw = (location or {}).get(key)
    if isinstance(raw, dict):
        # UniProt returns coordinates nested as {"value": N}.
        raw = raw.get("value")
    try:
        return int(raw) if raw is not None else None
    except (TypeError, ValueError):
        return None


def extract_domains(entry: dict, include_cross_refs: bool = True) -> list[dict]:
    """Extract domain annotations from a UniProt entry.

    Returns explicit ``Domain`` features (with coordinates) first. When
    ``include_cross_refs`` is set and no features exist, falls back to
    InterPro/Pfam cross-references (which lack coordinates).
    """
    domains: list[dict] = []
    for feature in entry.get("features", []) or []:
        if feature.get("type") != "Domain":
            continue
        location = feature.get("location", {}) or {}
        domains.append(
            {
                "name": feature.get("description") or "Domain",
                "accession": None,
                "start": _location_value(location, "start"),
                "end": _location_value(location, "end"),
            }
        )

    if domains or not include_cross_refs:
        return domains

    for ref in entry.get("uniProtKBCrossReferences", []) or []:
        if ref.get("database") not in ("InterPro", "Pfam"):
            continue
        # UniProt keeps the entry name in properties (e.g. "P-loop_NTPase")
        name = ref.get("description") or ""
        for prop in ref.get("properties", []) or []:
            if prop.get("key") in ("EntryName", "EntryDescription") and prop.get("value"):
                name = prop["value"]
                break
        domains.append(
            {
                "name": name or ref.get("id"),
                "accession": ref.get("id"),
                "start": None,
                "end": None,
            }
        )
    return domains


def extract_go_terms(entry: dict) -> list[dict]:
    """Extract Gene Ontology annotations as ``{id, term, aspect}`` records."""
    go_terms: list[dict] = []
    for ref in entry.get("uniProtKBCrossReferences", []) or []:
        if ref.get("database") != "GO":
            continue
        go_id = ref.get("id")
        term = ""
        aspect = ""
        for prop in ref.get("properties", []) or []:
            if prop.get("key") == "GoTerm":
                raw = prop.get("value", "")
                prefix, _, rest = raw.partition(":")
                if rest:
                    aspect, term = prefix, rest
                else:
                    term = raw
        go_terms.append({"id": go_id, "term": term, "aspect": aspect})
    return go_terms


def extract_pathways(entry: dict) -> list[dict]:
    """Extract KEGG/Reactome pathway memberships from a UniProt entry."""
    pathways: list[dict] = []
    for ref in entry.get("uniProtKBCrossReferences", []) or []:
        database = ref.get("database")
        if database not in ("KEGG", "Reactome"):
            continue
        name = ""
        for prop in ref.get("properties", []) or []:
            key = prop.get("key")
            value = prop.get("value") or ""
            # UniProt uses PathwayName, Description, or Pathway depending on DB
            if key in ("PathwayName", "Pathway", "Description") and value not in ("", "-"):
                name = value
                break
        pathways.append({"database": database, "id": ref.get("id"), "name": name})
    return pathways


def extract_signal_peptide(entry: dict) -> Optional[dict]:
    """Return ``{start, end}`` for the first signal peptide, else ``None``."""
    for feature in entry.get("features", []) or []:
        if feature.get("type") != "Signal":
            continue
        location = feature.get("location", {}) or {}
        return {
            "start": _location_value(location, "start"),
            "end": _location_value(location, "end"),
        }
    return None


def extract_transmembrane_regions(entry: dict) -> list[dict]:
    """Return ``[{start, end}, ...]`` for transmembrane helix features."""
    regions: list[dict] = []
    for feature in entry.get("features", []) or []:
        if feature.get("type") != "Transmembrane":
            continue
        location = feature.get("location", {}) or {}
        regions.append(
            {
                "start": _location_value(location, "start"),
                "end": _location_value(location, "end"),
            }
        )
    return regions


def extract_sequence(entry: dict) -> str:
    """Return the amino acid sequence from a UniProt entry ('' if absent)."""
    sequence = entry.get("sequence") or {}
    return sequence.get("value") or ""
