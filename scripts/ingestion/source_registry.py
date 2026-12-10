"""Registry of external biological sources used by PathoMap.

The registry is the single place that records how a source is accessed, its
license and whether it is actually wired into a build. Attribution on the
transparency page and the per-source fetchers both read from here, so a source
cannot be added to the UI without declaring its license.

``status`` is intentionally conservative:

- ``integrated``: fetched by a build stage today.
- ``planned``: adapter approved but not shipped.
- ``gated``: availability or license must be verified before implementation.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Source:
    """Metadata for one external data source."""

    name: str
    display_name: str
    base_url: str
    license: str
    license_url: str
    access: str
    status: str

    @property
    def attribution(self) -> str:
        """Return a short credit line suitable for the UI."""
        return f"{self.display_name} ({self.license})"


SOURCES: dict[str, Source] = {
    "uniprot": Source(
        name="uniprot",
        display_name="UniProt",
        base_url="https://rest.uniprot.org/uniprotkb",
        license="CC BY 4.0",
        license_url="https://www.uniprot.org/help/license",
        access="api",
        status="integrated",
    ),
    "interpro": Source(
        name="interpro",
        display_name="InterPro",
        base_url="https://www.ebi.ac.uk/interpro/api",
        license="CC BY 4.0",
        license_url="https://www.ebi.ac.uk/interpro/about/help/",
        access="api",
        status="integrated",
    ),
    "pfam": Source(
        name="pfam",
        display_name="Pfam",
        base_url="https://www.ebi.ac.uk/interpro/api",
        license="CC0 1.0",
        license_url="https://www.ebi.ac.uk/interpro/about/help/",
        access="api",
        status="integrated",
    ),
    "string": Source(
        name="string",
        display_name="STRING",
        base_url="https://string-db.org/api/json",
        license="CC BY 4.0",
        license_url="https://string-db.org/cgi/access?footer_active_subpage=licensing",
        access="api",
        status="integrated",
    ),
    "geo": Source(
        name="geo",
        display_name="NCBI GEO",
        base_url="https://www.ncbi.nlm.nih.gov/geo",
        license="NCBI data usage policy",
        license_url="https://www.ncbi.nlm.nih.gov/home/about/policies/",
        access="api+ftp",
        status="integrated",
    ),
    "intact": Source(
        name="intact",
        display_name="IntAct",
        base_url="https://www.ebi.ac.uk/intact",
        license="CC BY 4.0",
        license_url="https://www.ebi.ac.uk/intact/about",
        access="bulk_download",
        status="planned",
    ),
    "phibase": Source(
        name="phibase",
        display_name="PHI-base",
        base_url="https://www.phi-base.org",
        license="CC BY 4.0",
        license_url="https://www.phi-base.org/",
        access="bulk_download",
        status="planned",
    ),
    "hpidb": Source(
        name="hpidb",
        display_name="HPIDB",
        base_url="https://cales.arizona.edu/hpidb",
        license="unverified",
        license_url="https://cales.arizona.edu/hpidb/about.html",
        access="bulk_download",
        status="gated",
    ),
}


def get_source(name: str) -> Source:
    """Return the registry entry for ``name``."""
    try:
        return SOURCES[name]
    except KeyError as exc:
        known = ", ".join(sorted(SOURCES))
        raise KeyError(f"unknown source {name!r}; registered sources: {known}") from exc


def sources_by_status(status: str) -> tuple[Source, ...]:
    """Return sources with the given status, in registry order."""
    return tuple(source for source in SOURCES.values() if source.status == status)
