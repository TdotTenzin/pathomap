"""Resolve external accessions and names to PathoMap entities.

External sources identify participants by UniProt accession, taxon ID, gene
symbol or free-text name. This module builds one index over the curated
dataset and returns *all* matches so callers can distinguish a clean mapping
from an ambiguous one. There is deliberately no fuzzy matching.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Iterable

EntityRef = tuple[str, str]  # (entity_type, entity_id)


def _as_text(value: object) -> str:
    return value.strip() if isinstance(value, str) else ""


@dataclass
class EntityIndex:
    """Lookup tables over curated entities."""

    by_uniprot: dict[str, set[EntityRef]] = field(default_factory=dict)
    by_taxid: dict[str, set[EntityRef]] = field(default_factory=dict)
    by_name: dict[str, set[EntityRef]] = field(default_factory=dict)

    def _add(self, bucket: dict[str, set[EntityRef]], key: object, ref: EntityRef) -> None:
        text = _as_text(key)
        if text:
            # casefold() handles Unicode case-insensitivity better than lower().
            bucket.setdefault(text.casefold(), set()).add(ref)

    def add_uniprot(self, accession: object, entity_type: str, entity_id: str) -> None:
        self._add(self.by_uniprot, accession, (entity_type, entity_id))

    def add_taxid(self, tax_id: object, entity_type: str, entity_id: str) -> None:
        if tax_id is not None:
            self._add(self.by_taxid, str(tax_id), (entity_type, entity_id))

    def add_name(self, name: object, entity_type: str, entity_id: str) -> None:
        self._add(self.by_name, name, (entity_type, entity_id))

    def uniprot(self, accession: object) -> tuple[EntityRef, ...]:
        return tuple(sorted(self.by_uniprot.get(_as_text(accession).casefold(), set())))

    def taxid(self, tax_id: object) -> tuple[EntityRef, ...]:
        return tuple(sorted(self.by_taxid.get(_as_text(tax_id), set())))

    def name(self, value: object) -> tuple[EntityRef, ...]:
        return tuple(sorted(self.by_name.get(_as_text(value).casefold(), set())))


def build_entity_index(dataset: dict) -> EntityIndex:
    """Index pathogens, effectors, host targets and host proteins."""
    index = EntityIndex()

    for pathogen in dataset.get("pathogens", []) or []:
        entity_id = pathogen.get("entity_id")
        if not entity_id:
            continue
        index.add_taxid(pathogen.get("tax_id"), "pathogen", entity_id)
        index.add_name(pathogen.get("name"), "pathogen", entity_id)
        index.add_name(pathogen.get("ncbi_scientific_name"), "pathogen", entity_id)

    for effector in dataset.get("effectors", []) or []:
        entity_id = effector.get("entity_id")
        if not entity_id:
            continue
        index.add_uniprot(effector.get("uniprot_id"), "effector", entity_id)
        index.add_name(effector.get("effector_name"), "effector", entity_id)

    for protein in dataset.get("host_proteins", []) or []:
        entity_id = protein.get("entity_id")
        if not entity_id:
            continue
        index.add_uniprot(protein.get("uniprot_id"), "host_protein", entity_id)
        index.add_name(protein.get("gene_name"), "host_protein", entity_id)
        index.add_name(protein.get("protein_name"), "host_protein", entity_id)

    for target in dataset.get("host_targets", []) or []:
        entity_id = target.get("entity_id")
        if not entity_id:
            continue
        index.add_uniprot(target.get("uniprot_id"), "host_target", entity_id)
        index.add_name(target.get("name"), "host_target", entity_id)
        index.add_name(target.get("gene_symbol"), "host_target", entity_id)
        index.add_name(target.get("resolved_name"), "host_target", entity_id)

    return index


def only(matches: Iterable[EntityRef], entity_type: str) -> EntityRef | None:
    """Return the single match of ``entity_type``, or ``None`` when ambiguous/absent."""
    filtered = [ref for ref in matches if ref[0] == entity_type]
    return filtered[0] if len(filtered) == 1 else None
