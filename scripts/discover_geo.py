#!/usr/bin/env python3
"""Discover candidate GEO series for host-pathogen expression studies.

Discovery is intentionally separate from the build. It writes reviewable
candidates; a candidate is only ingested after it is promoted into
``data/sources/geo_series_seeds.json``.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from build_common import ROOT, no_writes, utc_now, write_json
from geo_client import discover_geo
from io_utils import read_json

DATA_DIR = ROOT / "data"
CONFIG_PATH = DATA_DIR / "sources" / "geo_search_config.json"
CANDIDATES_PATH = DATA_DIR / "sources" / "geo_series_candidates.json"
CACHE_ROOT = DATA_DIR / "sources" / "geo"


def build(*, check: bool = False, refresh: bool = False, no_network: bool = False) -> int:
    config = read_json(CONFIG_PATH)
    args = argparse.Namespace(refresh=refresh, no_network=no_network)
    candidates = discover_geo(config, CACHE_ROOT, args)
    payload = {
        "schema_version": "geo-discovery-1.0",
        "generated_at": utc_now(),
        "config": str(CONFIG_PATH.relative_to(ROOT)),
        "candidate_count": len(candidates),
        "candidates": candidates,
    }
    if check:
        return 0 if candidates else 1
    write_json(CANDIDATES_PATH, payload)
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Discover candidate GEO series.")
    parser.add_argument("--check", action="store_true", help="Run without writing candidates.")
    parser.add_argument("--refresh", action="store_true", help="Ignore cached NCBI responses.")
    parser.add_argument("--no-network", action="store_true", help="Use cached responses only.")
    parsed = parser.parse_args(argv)
    try:
        if parsed.check:
            with no_writes():
                return build(check=True, refresh=parsed.refresh, no_network=parsed.no_network)
        return build(check=False, refresh=parsed.refresh, no_network=parsed.no_network)
    except Exception as error:  # noqa: BLE001 - CLI boundary
        print(f"GEO discovery failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
