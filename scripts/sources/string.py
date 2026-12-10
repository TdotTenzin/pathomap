"""STRING adapter: interaction partners for a UniProt accession.

Cache layout (relative to ``data/sources``):

    string/ids/{accession}.json
    string/interactions/{accession}.json
"""

from __future__ import annotations

import argparse
from pathlib import Path
from typing import Optional
from urllib.parse import quote

from ingestion.http_cache import cache_path, get_json

STRING_BASE = "https://string-db.org/api/json"


def _resolve_string_id(
    uniprot_id: str, cache_root: Path, args: argparse.Namespace
) -> Optional[str]:
    """Map a UniProt accession to its STRING protein identifier."""
    path = cache_path(cache_root, "string", "ids", uniprot_id)
    url = f"{STRING_BASE}/get_string_ids?identifiers={quote(uniprot_id, safe='')}&echo_query=1"
    payload = get_json(url, args, path)
    rows = payload if isinstance(payload, list) else []
    for row in rows:
        if isinstance(row, dict) and row.get("stringId"):
            return str(row["stringId"])
    return None


def fetch_string_interactions(
    uniprot_id: str, cache_root: Path, args: argparse.Namespace
) -> list[dict]:
    """Fetch high-confidence interaction partners from STRING.

    Returns records shaped ``{"string_id", "name", "score"}``. STRING does not
    return UniProt accessions for partners, so the STRING protein identifier is
    stored alongside the preferred (gene) name.
    """
    query_string_id = _resolve_string_id(uniprot_id, cache_root, args)
    if not query_string_id:
        return []

    path = cache_path(cache_root, "string", "interactions", uniprot_id)
    # STRING scores run 0-1000; 700 is the high-confidence threshold.
    url = f"{STRING_BASE}/network?identifiers={quote(uniprot_id, safe='')}&required_score=700"
    payload = get_json(url, args, path)
    rows = payload if isinstance(payload, list) else []
    # Upper-case IDs for case-insensitive comparison with row values.
    query = query_string_id.upper()
    interactions: list[dict] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        id_a = str(row.get("stringId_A") or "").upper()
        id_b = str(row.get("stringId_B") or "").upper()
        name_a = str(row.get("preferredName_A") or "")
        name_b = str(row.get("preferredName_B") or "")
        # Keep only edges that touch the queried protein
        if query not in (id_a, id_b):
            continue
        # Skip self-interactions
        if id_a == id_b or name_a.upper() == name_b.upper():
            continue
        if id_b == query:
            partner_id, partner = str(row.get("stringId_A") or ""), name_a
        else:
            partner_id, partner = str(row.get("stringId_B") or ""), name_b
        score = row.get("score")
        interactions.append(
            {
                "string_id": partner_id,
                "name": partner,
                "score": round(float(score), 3) if isinstance(score, (int, float)) else None,
            }
        )
    return interactions
