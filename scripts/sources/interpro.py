"""InterPro/Pfam adapter: domain annotations keyed by UniProt accession.

Cache layout (relative to ``data/sources``):

    interpro/matches/{accession}.json
    pfam/matches/{accession}.json
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

from http_client import ApiError
from ingestion.http_cache import cache_path, get_json, write_cached_json

INTERPRO_BASE = "https://www.ebi.ac.uk/interpro/api"


def parse_interpro_like(payload: Any) -> list[dict]:
    """Parse InterPro/Pfam API payloads into simple domain records."""
    domains: list[dict] = []
    results = payload.get("results", []) if isinstance(payload, dict) else []
    for result in results:
        metadata = result.get("metadata", {}) or {}
        accession = metadata.get("accession") or metadata.get("id") or ""
        name = metadata.get("name") or metadata.get("description") or accession
        for protein in result.get("proteins", []) or []:
            locations = protein.get("entry_protein_locations") or protein.get("locations") or []
            for location in locations:
                fragments = location.get("fragments") or [location]
                for fragment in fragments:
                    start = fragment.get("start")
                    end = fragment.get("end")
                    domains.append(
                        {
                            "name": name,
                            "accession": accession,
                            "start": start,
                            "end": end,
                        }
                    )
            if not locations:
                domains.append({"name": name, "accession": accession, "start": None, "end": None})
    return domains


# Kept as a private alias for callers that imported the old name.
_parse_interpro_like = parse_interpro_like


def _fetch_interpro_entries(
    uniprot_id: str, source: str, cache_root: Path, args: argparse.Namespace
) -> dict:
    """Fetch the InterPro/Pfam entry matches for a protein.

    The ``/protein/UniProt/{acc}/entry/{source}/`` endpoint returns a wrapper
    document with an ``entries_url`` pointing at the actual match list (and an
    empty body when the protein has no matches), so the wrapper is resolved
    before caching.
    """
    refresh = bool(getattr(args, "refresh", False))
    path = cache_path(cache_root, source, "matches", uniprot_id)
    # --refresh forces a cache bypass regardless of file existence.
    if path.exists() and not refresh:
        try:
            cached = json.loads(path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            raise ApiError(f"invalid JSON in cache {path}: {exc}") from exc
        except OSError:
            cached = None  # unreadable cache file: treat as a miss and refetch
        # Cached match lists carry "results"; an older wrapper document (with
        # only "entries_url") is stale and gets refreshed below.
        if isinstance(cached, dict) and ("results" in cached or not cached):
            return cached

    wrapper_url = f"{INTERPRO_BASE}/protein/UniProt/{uniprot_id}/entry/{source}/?format=json"
    wrapper = get_json(wrapper_url, args)

    payload: dict = {}
    if isinstance(wrapper, dict):
        if wrapper.get("entries_url"):
            # The API wrapper returns metadata; entries_url must be followed to get the actual match list.
            try:
                entries = get_json(str(wrapper["entries_url"]), args)
            except ApiError as exc:
                raise ApiError(
                    f"failed to fetch InterPro {source} entries for {uniprot_id}: {exc}"
                ) from exc
            payload = entries if isinstance(entries, dict) else {}
        elif wrapper.get("results") is not None:
            payload = wrapper

    write_cached_json(path, payload)
    return payload


def fetch_interpro_domains(
    uniprot_id: str, cache_root: Path, args: argparse.Namespace
) -> list[dict]:
    """Fetch InterPro domain annotations for a UniProt accession."""
    payload = _fetch_interpro_entries(uniprot_id, "interpro", cache_root, args)
    return parse_interpro_like(payload)


def fetch_pfam_domains(
    uniprot_id: str, cache_root: Path, args: argparse.Namespace
) -> list[dict]:
    """Fetch Pfam domain annotations for a UniProt accession."""
    payload = _fetch_interpro_entries(uniprot_id, "pfam", cache_root, args)
    return parse_interpro_like(payload)
