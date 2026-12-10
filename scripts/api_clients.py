"""Compatibility facade for the protein API adapters.

The fetch/parse implementations moved to ``scripts/sources/`` (UniProt,
InterPro/Pfam, STRING) and the shared cache policy moved to
``scripts/ingestion/``. This module re-exports the old names so external
callers and older docs keep working; new code should import the adapters
directly.

Usage (unchanged)::

    from api_clients import fetch_uniprot_entry, extract_domains

    entry = fetch_uniprot_entry("P20339", ROOT / "data" / "sources", args)
    domains = extract_domains(entry)
"""

from __future__ import annotations

from http_client import ApiError, slug
from ingestion.http_cache import USER_AGENT
from sources.interpro import (
    INTERPRO_BASE,
    fetch_interpro_domains,
    fetch_pfam_domains,
)
from sources.string import STRING_BASE, fetch_string_interactions
from sources.uniprot import (
    UNIPROT_BASE,
    extract_domains,
    extract_go_terms,
    extract_pathways,
    extract_sequence,
    extract_signal_peptide,
    extract_transmembrane_regions,
    fetch_uniprot_entry,
    search_uniprot,
)

__all__ = [
    "ApiError",
    "INTERPRO_BASE",
    "STRING_BASE",
    "UNIPROT_BASE",
    "USER_AGENT",
    "extract_domains",
    "extract_go_terms",
    "extract_pathways",
    "extract_sequence",
    "extract_signal_peptide",
    "extract_transmembrane_regions",
    "fetch_interpro_domains",
    "fetch_pfam_domains",
    "fetch_string_interactions",
    "fetch_uniprot_entry",
    "search_uniprot",
    "slug",
]
