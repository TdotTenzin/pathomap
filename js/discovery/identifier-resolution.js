/* Shared identifier resolution utilities for discovery modules.

This module provides centralized identifier resolution logic used across
multiple discovery modules (enrichment, host-response, comparative, etc.).
It builds on the canonical identifier functions in js/data/identifiers.js.

Exports:
  - buildProteinLookup: Create a lookup map from proteins to their keys
  - resolveHostProtein: Resolve a host protein ID from an interaction record
  - buildPathogenLookup: Create a lookup map from pathogens to their names
  - resolvePathogen: Resolve a pathogen from an effector record
  - reportResolutionResults: Summarize resolution statistics and failures
*/

import {
  canonicalEntityId,
  cleanIdentifier,
  normalizeAccession,
} from '../data/identifiers.js';
import { normalizeKey } from './utils.js';

/* Build a lookup map from proteins to a canonical key.
   Returns a Map where keys are all possible identifier forms that
   might appear in interaction/evidence records, and values are the
   canonical protein key used for resolution.
*/
export function buildProteinLookup(proteins) {
  const universe = new Map();
  const byKey = new Map();

  proteins.forEach((protein, index) => {
    const key = canonicalEntityId(protein.entity_id, 'host_protein')
      || normalizeAccession(protein.uniprot_id)
      || String(protein.host_protein_id ?? '')
      || normalizeKey(protein.protein_name || protein.gene_name || '')
      || `row:${index}`;

    if (!universe.has(key)) universe.set(key, protein);

    const lookupKeys = [
      canonicalEntityId(protein.entity_id, 'host_protein'),
      protein.entity_id,
      protein.host_protein_id,
      normalizeAccession(protein.uniprot_id),
      normalizeKey(protein.protein_name),
      normalizeKey(protein.gene_name),
    ].filter((value) => value !== null && value !== undefined && value !== '').map(String);

    lookupKeys.forEach((value) => {
      if (!byKey.has(value)) byKey.set(value, key);
    });
  });

  return { universe, byKey };
}

/* Resolve a host protein ID from an interaction record.
   Returns the canonical key from the lookup, or null if not found.
   This consolidates the resolution logic used in enrichment.js and
   other modules that need to match interactions to proteins.
*/
export function resolveHostProtein(interaction, proteinLookup) {
  const { byKey } = proteinLookup;
  const candidates = [
    canonicalEntityId(interaction.host_protein_id, 'host_protein'),
    interaction.host_protein_id,
    interaction.host_uniprot_id,
    normalizeAccession(interaction.host_uniprot_id),
    interaction.host_protein_name,
    normalizeKey(interaction.host_protein_name),
    normalizeKey(interaction.protein_name),
    normalizeKey(interaction.gene_name),
  ].filter((value) => value !== null && value !== undefined && value !== '');

  for (const candidate of candidates) {
    const key = byKey.get(String(candidate));
    if (key) return key;
  }
  return null;
}

/* Build a lookup map from pathogens to their names.
   Returns a Map keyed by entity_id and pathogen_id.
*/
export function buildPathogenLookup(pathogens) {
  const lookup = new Map();
  pathogens.forEach((pathogen) => {
    if (pathogen.entity_id) lookup.set(pathogen.entity_id, pathogen);
    if (pathogen.pathogen_id) lookup.set(pathogen.pathogen_id, pathogen);
  });
  return lookup;
}

/* Resolve a pathogen from an effector record.
   Returns the pathogen object, or null if not found.
*/
export function resolvePathogen(effector, pathogenLookup) {
  if (!effector) return null;
  const pathogenId = effector.pathogen_id;
  if (!pathogenId) return null;
  return pathogenLookup.get(pathogenId) || pathogenLookup.get(String(pathogenId)) || null;
}

/* Summarize resolution statistics and categorize failures.
   Takes an array of resolution results (resolved keys or null) and
   returns structured statistics about success rates and failure modes.

   Usage:
     const resolved = interactions.map(i => resolveHostProtein(i, proteinLookup));
     const stats = reportResolutionResults(resolved, interactions, 'host protein');
*/
export function reportResolutionResults(resolved, sourceRecords, label) {
  const total = resolved.length;
  const resolvedCount = resolved.filter((r) => r !== null).length;
  const unresolvedCount = total - resolvedCount;
  const successRate = total > 0 ? (resolvedCount / total) * 100 : 0;

  const failures = [];
  const failureModes = {
    missing_identifier: 0,
    invalid_format: 0,
    not_in_universe: 0,
  };

  sourceRecords.forEach((record, index) => {
    if (resolved[index] !== null) return;

    const recordLabel = `${label} record ${index + 1}`;
    const hasIdentifier = Object.keys(record).some((key) =>
      key.includes('protein') || key.includes('uniprot') || key.includes('gene')
    );

    if (!hasIdentifier) {
      failureModes.missing_identifier++;
      failures.push(`${recordLabel}: no identifier provided`);
    } else {
      // Check if identifiers look like they might be in the universe
      const identifiers = [
        record.host_protein_id,
        record.host_uniprot_id,
        record.host_protein_name,
        record.protein_name,
        record.gene_name,
      ].filter((v) => v !== null && v !== undefined && v !== '');

      if (identifiers.length === 0) {
        failureModes.missing_identifier++;
        failures.push(`${recordLabel}: all identifier fields are empty`);
      } else {
        failureModes.not_in_universe++;
        failures.push(`${recordLabel}: identifiers not found in protein universe (${identifiers.slice(0, 2).join(', ')}${identifiers.length > 2 ? '...' : ''})`);
      }
    }
  });

  return {
    total,
    resolved: resolvedCount,
    unresolved: unresolvedCount,
    success_rate: Math.round(successRate),
    failure_modes: failureModes,
    failures: failures.slice(0, 10), // Return first 10 failures to avoid flooding logs
  };
}
