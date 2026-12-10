"""Cache-aware HTTP helpers shared by source adapters.

Adapters should not call ``urllib`` directly. This module fixes the on-disk
cache layout (``data/sources/<source>/<kind>/<key>``) and the User-Agent sent
to providers, while delegating retries, throttling and offline behaviour to
:mod:`http_client`. That keeps ``--refresh`` / ``--no-network`` working exactly
as they do for the existing build stages.
"""

from __future__ import annotations

import argparse
import os
from pathlib import Path
from typing import Any, Optional

from http_client import http_bytes, http_json, http_text, slug
from io_utils import write_json

USER_AGENT = os.environ.get(
    "PATHOMAP_USER_AGENT",
    "PathoMap/2.0 (protein enrichment; contact: local development)",
)  # PathoMap convention: identifies the project and a contact for providers.


def cache_path(
    cache_root: Path,
    source: str,
    kind: str,
    key: str,
    *,
    slugify: bool = False,
    suffix: str = ".json",
) -> Path:
    """Return the cache file for one source record.

    ``key`` is used verbatim unless ``slugify`` is set, in which case it is
    reduced to a filesystem-safe name (needed for free-text search queries).
    """
    name = slug(key) if slugify else key
    return Path(cache_root) / source / kind / f"{name}{suffix}"


def get_json(
    url: str,
    args: argparse.Namespace,
    path: Optional[Path] = None,
    *,
    user_agent: str = USER_AGENT,
) -> Any:
    """Fetch JSON with the shared retry/cache policy."""
    return http_json(url, args, path, user_agent=user_agent)


def get_text(
    url: str,
    args: argparse.Namespace,
    path: Optional[Path] = None,
    *,
    user_agent: str = USER_AGENT,
) -> str:
    """Fetch text with the shared retry/cache policy."""
    return http_text(url, args, path, user_agent=user_agent)


def get_bytes(
    url: str,
    args: argparse.Namespace,
    path: Optional[Path] = None,
    *,
    user_agent: str = USER_AGENT,
) -> bytes:
    """Fetch bytes with the shared retry/cache policy."""
    return http_bytes(url, args, path, user_agent=user_agent)


def write_cached_json(path: Path, payload: Any) -> None:
    """Write a parsed response to the cache, honouring ``--check`` read-only mode."""
    write_json(path, payload)
