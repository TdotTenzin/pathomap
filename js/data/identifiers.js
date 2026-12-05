/*
  identifiers.js - Canonical PathoMap entity identifiers.

  Purpose: One stable, unique string ID per biological entity, shared by the
  curated dataset, uploaded datasets, and future analysis/interaction modules.
  Format: PM-<TYPE>-<NNNN>, where TYPE is PAT (pathogen), EFF (effector
  protein), HST (human host protein), REF (reference), TGT (host target),
  INT (interaction) or EVD (interaction evidence).

  Exports:
    ENTITY_TYPES            Map of entity type -> ID prefix.
    ENTITY_ID_PATTERN       Regex matching any canonical entity ID.
    makeEntityId(type, n)   Build an ID from a positive sequence number.
    isEntityId(value, type) Validate an ID, optionally for one entity type.

  Stability: IDs are derived from curated numeric IDs (pathogens, host
  proteins) or a persisted registry (effectors). The ID itself never encodes a
  display name; the build resolves effector assignments through the registry.
*/

export const ENTITY_TYPES = Object.freeze({
  pathogen: 'PAT',
  effector: 'EFF',
  host_protein: 'HST',
  reference: 'REF',
  host_target: 'TGT',
  interaction: 'INT',
  interaction_evidence: 'EVD',
  omics_study: 'OMX',
  omics_sample: 'OMS',
  omics_contrast: 'OMC',
});

export const ENTITY_ID_PATTERN = /^PM-(PAT|EFF|HST|REF|TGT|INT|EVD|OMX|OMS|OMC)-(\d{4,})$/;

// Build an entity ID; returns null for an unknown type or invalid number.
export function makeEntityId(entityType, number) {
  const prefix = ENTITY_TYPES[entityType];
  const numeric = Number(number);
  if (!prefix || !Number.isInteger(numeric) || numeric <= 0) return null;
  return `PM-${prefix}-${String(numeric).padStart(4, '0')}`;
}

// Validate an entity ID, optionally requiring a specific entity type.
export function isEntityId(value, entityType = null) {
  if (typeof value !== 'string') return false;
  const match = ENTITY_ID_PATTERN.exec(value);
  if (!match) return false;
  return !entityType || match[1] === ENTITY_TYPES[entityType];
}

const MISSING_IDENTIFIERS = new Set([
  '-', '--', 'n/a', 'na', 'none', 'null', 'unknown', 'not available', 'not applicable',
]);

// Trim, collapse internal whitespace, and reject placeholder values. Shared by
// uploads and annotation joins so " NA " never becomes a biological identifier.
export function cleanIdentifier(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim().replace(/\s+/g, ' ');
  return MISSING_IDENTIFIERS.has(text.toLowerCase()) ? null : text;
}

// Canonicalize accession-like annotations (UniProt/Ensembl/Entrez/InterPro).
// Prefixes and trailing version numbers are presentation details, not identity.
// Isoform suffixes are retained because they identify distinct protein products.
export function normalizeAccession(value) {
  const text = cleanIdentifier(value);
  if (!text) return null;
  const bare = text
    .replace(/^(?:uniprot(?:kb)?|ensembl|entrez|gene|interpro|pfam)\s*[:_]\s*/i, '')
    .replace(/\.\d+$/, '')
    .trim();
  return bare ? bare.toUpperCase() : null;
}

// Canonicalize controlled-vocabulary term IDs (GO, Reactome, KEGG).
export function normalizeTermId(value) {
  const text = cleanIdentifier(value);
  if (!text) return null;
  return text.replace(/^([a-z]+):/i, (_, prefix) => `${prefix.toUpperCase()}:`);
}

// Uploads historically used U-<TYPE>-<N>; map them onto the canonical namespace.
export function canonicalEntityId(value, entityType = null) {
  const text = cleanIdentifier(value);
  if (!text) return null;
  if (isEntityId(text, entityType)) return text;
  const match = /^U-(PAT|EFF|HST|REF|TGT|INT|EVD|OMX|OMS|OMC)-(\d+)$/i.exec(text);
  if (!match) return null;
  const type = Object.entries(ENTITY_TYPES).find(([, prefix]) => prefix === match[1].toUpperCase())?.[0];
  if (!type || (entityType && type !== entityType)) return null;
  return makeEntityId(type, match[2]);
}
