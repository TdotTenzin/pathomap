"""NCBI GEO access for PathoMap discovery and omics builds.

All network responses are cached under ``data/sources/geo`` and fetched through
``http_client`` so ``--refresh``, ``--no-network`` and rate limiting behave like
the rest of the build pipeline.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import os
import urllib.parse
from pathlib import Path
from typing import Any, Iterable, Optional

from http_client import ApiError, http_bytes, http_json, slug

EUTILS_BASE = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils"
GEO_FTP = "https://ftp.ncbi.nlm.nih.gov/geo"
UNIPROT_BASE = "https://rest.uniprot.org/uniprotkb"
USER_AGENT = "PathoMap/3.0 (GEO omics integration; contact: local development)"
# Keywords used to filter GEO studies for host-pathogen relevance.
INFECTION_TERMS = (
    "infect",
    "pathogen",
    "bacter",
    "virus",
    "viral",
    "fung",
    "parasite",
    "host-pathogen",
    "challenge",
)


def _args_contact() -> dict[str, str]:
    # Environment-provided email and API key increase NCBI E-Utilities rate limits.
    params = {"tool": "pathomap"}
    email = os.environ.get("NCBI_EMAIL")
    if email:
        params["email"] = email
    api_key = os.environ.get("NCBI_API_KEY")
    if api_key:
        params["api_key"] = api_key
    return params


def _cache_key(values: Iterable[str]) -> str:
    text = "|".join(str(value) for value in values)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:24]


def _gds_summary_url(ids: Iterable[str]) -> str:
    params = {
        "db": "gds",
        "id": ",".join(str(value) for value in ids),
        "retmode": "json",
        **_args_contact(),
    }
    return f"{EUTILS_BASE}/esummary.fcgi?{urllib.parse.urlencode(params)}"


def search_geo(term: str, max_results: int, cache_root: Path, args: argparse.Namespace) -> list[str]:
    """Return GEO DataSets UIDs for one query."""
    params = {
        "db": "gds",
        "term": term,
        "retmax": str(max_results),
        "retmode": "json",
        **_args_contact(),
    }
    url = f"{EUTILS_BASE}/esearch.fcgi?{urllib.parse.urlencode(params)}"
    cache_path = cache_root / "search" / f"{slug(term)[:80]}-{max_results}.json"
    payload = http_json(url, args, cache_path, user_agent=USER_AGENT)
    result = payload.get("esearchresult", {}) if isinstance(payload, dict) else {}
    return [str(value) for value in result.get("idlist", []) or []]


def fetch_gds_summaries(
    ids: Iterable[str],
    cache_root: Path,
    args: argparse.Namespace,
) -> dict[str, dict[str, Any]]:
    """Fetch and normalize ESummary records for GEO DataSets UIDs."""
    id_list = [str(value) for value in ids]
    if not id_list:
        return {}
    collected: dict[str, dict[str, Any]] = {}
    for start in range(0, len(id_list), 100):
        batch = id_list[start:start + 100]
        cache_path = cache_root / "summary" / f"{_cache_key(batch)}.json"
        payload = http_json(
            _gds_summary_url(batch),
            args,
            cache_path,
            user_agent=USER_AGENT,
        )
        result = payload.get("result", {}) if isinstance(payload, dict) else {}
        for uid in result.get("uids", []) or []:
            record = result.get(str(uid))
            if isinstance(record, dict):
                collected[str(uid)] = record
    return collected


def _as_list(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, list):
        return [str(item) for item in value if item is not None]
    return [str(value)]


def _as_int(value: Any) -> Optional[int]:
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _taxon_ids(record: dict[str, Any]) -> list[int]:
    values: list[int] = []
    for field in ("taxon", "taxid", "tax_id"):
        for item in _as_list(record.get(field)):
            number = _as_int(item)
            if number is not None:
                values.append(number)
    return sorted(set(values))


def _is_expression(record: dict[str, Any], allowed_types: list[str]) -> bool:
    values = " ".join(
        [*_as_list(record.get("gdstype")), *_as_list(record.get("gdsType")), str(record.get("summary", ""))]
    ).lower()
    if not allowed_types:
        return "expression" in values
    return any(allowed.lower() in values for allowed in allowed_types)


def discover_geo(
    config: dict[str, Any],
    cache_root: Path,
    args: argparse.Namespace,
) -> list[dict[str, Any]]:
    """Run configured queries and return reviewable, deduplicated candidates."""
    allowed_taxa = {int(value) for value in config.get("allowed_taxa", [9606, 10090])}
    allowed_types = [str(value) for value in config.get("allowed_types", [])]
    minimum_samples = int(config.get("minimum_samples", 6))
    candidates: dict[str, dict[str, Any]] = {}

    for query in config.get("queries", []) or []:
        query_id = str(query.get("id") or "query")
        term = str(query.get("term") or "").strip()
        if not term:
            continue
        max_results = int(query.get("max_results", 100))
        uids = search_geo(term, max_results, cache_root, args)
        summaries = fetch_gds_summaries(uids, cache_root, args)
        for uid in uids:
            record = summaries.get(uid)
            if not record:
                continue
            accession = str(record.get("accession") or record.get("gse") or "").strip()
            if not accession.startswith("GSE"):
                continue
            n_samples = _as_int(record.get("n_samples")) or 0
            taxa = _taxon_ids(record)
            if n_samples < minimum_samples:
                continue
            if allowed_taxa and taxa and not (set(taxa) & allowed_taxa):
                continue
            if allowed_taxa and not taxa:
                continue
            if not _is_expression(record, allowed_types):
                continue
            title = str(record.get("title") or "").strip()
            summary = str(record.get("summary") or "").strip()
            searchable = f"{title} {summary}".lower()
            if not any(term_value in searchable for term_value in INFECTION_TERMS):
                continue
            candidate = {
                "geo_accession": accession,
                "title": title,
                "summary": summary,
                "tax_id": taxa[0] if len(taxa) == 1 else None,
                "tax_ids": taxa,
                "n_samples": n_samples,
                "study_type": ", ".join(_as_list(record.get("gdstype"))) or None,
                "platform_ids": _as_list(record.get("gpl")) or _as_list(record.get("platform")),
                "pubmed_ids": _as_list(record.get("pubmedids")),
                "submission_date": record.get("pdat"),
                "last_update": record.get("last_update") or record.get("lastUpdate"),
                "status": "candidate",
                "query_id": query_id,
                "query_term": term,
                "relevance_reason": "Title or summary contains an infection/pathogen term.",
            }
            existing = candidates.get(accession)
            if existing:
                queries = set(existing.get("query_ids", [existing.get("query_id")]))
                queries.add(query_id)
                existing["query_ids"] = sorted(queries)
            else:
                candidates[accession] = candidate
    return [candidates[key] for key in sorted(candidates)]


# GEO FTP organizes files under three-letter prefix directories (GSEnnn, GPLnnn).
def _geo_series_dir(gse: str) -> str:
    return f"{gse[:-3] or 'GSE'}nnn"


def _geo_platform_dir(gpl: str) -> str:
    return f"{gpl[:-3] or 'GPL'}nnn"


def fetch_series_matrix_text(gse: str, cache_root: Path, args: argparse.Namespace) -> str:
    """Download and decompress a GEO series matrix."""
    directory = _geo_series_dir(gse)
    url = f"{GEO_FTP}/series/{directory}/{gse}/matrix/{gse}_series_matrix.txt.gz"
    cache_path = cache_root / "series" / gse / "matrix.txt.gz"
    payload = http_bytes(url, args, cache_path, user_agent=USER_AGENT)
    # Magic bytes detect both compressed and uncompressed responses.
    if payload[:2] == b"\x1f\x8b":
        payload = gzip.decompress(payload)
    return payload.decode("utf-8", errors="replace")


def fetch_platform_annotation_text(gpl: str, cache_root: Path, args: argparse.Namespace) -> str:
    """Download and decompress a GEO platform annotation file."""
    directory = _geo_platform_dir(gpl)
    url = f"{GEO_FTP}/platforms/{directory}/{gpl}/annot/{gpl}.annot.gz"
    cache_path = cache_root / "platforms" / gpl / "annot.txt.gz"
    payload = http_bytes(url, args, cache_path, user_agent=USER_AGENT)
    # Magic bytes detect both compressed and uncompressed responses.
    if payload[:2] == b"\x1f\x8b":
        payload = gzip.decompress(payload)
    return payload.decode("utf-8", errors="replace")


def fetch_uniprot_gene_candidates(
    gene_symbol: str,
    tax_id: int,
    cache_root: Path,
    args: argparse.Namespace,
) -> list[dict[str, Any]]:
    """Return reviewed UniProt records for an exact gene symbol and taxon."""
    query = f"gene_exact:{gene_symbol} AND organism_id:{tax_id} AND reviewed:true"
    params = {
        "query": query,
        "fields": "accession,gene_names,xref_geneid,xref_ensembl,protein_name",
        "format": "json",
        "size": "10",
    }
    url = f"{UNIPROT_BASE}/search?{urllib.parse.urlencode(params)}"
    cache_path = cache_root / "uniprot" / f"{tax_id}-{slug(gene_symbol)[:80]}.json"
    payload = http_json(url, args, cache_path, user_agent=USER_AGENT)
    results = payload.get("results", []) if isinstance(payload, dict) else []
    candidates: list[dict[str, Any]] = []
    for item in results:
        if not isinstance(item, dict):
            continue
        gene_names = item.get("genes", []) or []
        symbols = [
            str(gene.get("geneName", {}).get("value", "")).upper()
            for gene in gene_names
            if isinstance(gene, dict) and gene.get("geneName")
        ]
        synonyms = [
            str(synonym.get("value", "")).upper()
            for gene in gene_names
            if isinstance(gene, dict)
            for synonym in (gene.get("synonyms") or [])
            if isinstance(synonym, dict)
        ]
        if gene_symbol.upper() not in set(symbols) | set(synonyms):
            continue
        entrez_ids = [
            str(xref.get("id"))
            for xref in (item.get("uniProtKBCrossReferences") or [])
            if isinstance(xref, dict) and xref.get("database") == "GeneID" and xref.get("id")
        ]
        ensembl_ids = [
            str(xref.get("id"))
            for xref in (item.get("uniProtKBCrossReferences") or [])
            if isinstance(xref, dict) and xref.get("database") == "Ensembl" and xref.get("id")
        ]
        candidates.append(
            {
                "accession": item.get("primaryAccession"),
                "gene_symbol": gene_names[0].get("geneName", {}).get("value") if gene_names else gene_symbol,
                "entrez_id": entrez_ids[0] if len(set(entrez_ids)) == 1 else None,
                "ensembl_id": ensembl_ids[0] if len(set(ensembl_ids)) == 1 else None,
                "reviewed": True,
            }
        )
    return candidates
