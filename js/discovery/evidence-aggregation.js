/* Shared evidence aggregation utilities for discovery modules.

This module provides centralized evidence aggregation logic used across
multiple discovery modules (interaction analysis, host response, etc.).
It builds on the evidence schema defined in js/data/schema.js.

Exports:
  - buildEvidenceIndex: Create a lookup map from interaction IDs to evidence records
  - countEvidenceByClass: Count evidence records by class
  - strongestEvidenceClass: Determine the strongest evidence class from records
  - evidenceClassOrder: Canonical ordering of evidence classes (strongest to weakest)
*/

import { INTERACTION_EVIDENCE_CLASS_VALUES } from '../data/schema.js';

/* Canonical ordering of evidence classes from strongest to weakest.
   Used for determining "strongest" evidence and consistent presentation.
*/
export const evidenceClassOrder = ['experimental', 'predicted', 'annotation-derived', 'hypothetical'];

/* Build an index mapping interaction IDs to their evidence records.
   Returns a Map where keys are interaction_id strings and values are arrays
   of evidence records. This is the foundation for all evidence aggregation.
*/
export function buildEvidenceIndex(dataset) {
  const index = new Map();
  (dataset.interaction_evidence || []).forEach((record) => {
    if (!record.interaction_id) return;
    const list = index.get(record.interaction_id) || [];
    list.push(record);
    index.set(record.interaction_id, list);
  });
  return index;
}

/* Count evidence records by their evidence_class.
   Returns a Map where keys are evidence class strings and values are counts.
   Missing or invalid classes are counted as 'unclassified'.
*/
export function countEvidenceByClass(evidenceRecords) {
  const counts = new Map();
  evidenceRecords.forEach((record) => {
    const cls = record.evidence_class || 'unclassified';
    counts.set(cls, (counts.get(cls) || 0) + 1);
  });
  return counts;
}

/* Determine the strongest evidence class from a set of records.
   Uses evidenceClassOrder to determine strength: experimental > predicted > annotation-derived > hypothetical.
   Returns null if no records provided, 'unclassified' if no valid classes found.
*/
export function strongestEvidenceClass(evidenceRecords) {
  if (!evidenceRecords || evidenceRecords.length === 0) return null;
  const counts = countEvidenceByClass(evidenceRecords);
  for (const cls of evidenceClassOrder) {
    if (counts.get(cls) > 0) return cls;
  }
  return 'unclassified';
}

/* Calculate evidence coverage: fraction of interactions that have at least one evidence record.
   Returns a number between 0 and 1, or null if no interactions exist.
*/
export function evidenceCoverage(interactionIds, evidenceIndex) {
  if (!interactionIds || interactionIds.length === 0) return null;
  const withEvidence = interactionIds.filter((id) => {
    const records = evidenceIndex.get(id);
    return records && records.length > 0;
  }).length;
  return withEvidence / interactionIds.length;
}

/* Validate evidence record structure against schema.
   Returns an array of validation error messages (empty if valid).
*/
export function validateEvidenceRecord(record, index = 0) {
  const errors = [];
  if (!record.evidence_id) errors.push(`Record ${index}: missing evidence_id`);
  if (!record.interaction_id) errors.push(`Record ${index}: missing interaction_id`);
  if (!record.evidence_class) errors.push(`Record ${index}: missing evidence_class`);
  if (record.evidence_class && !INTERACTION_EVIDENCE_CLASS_VALUES.includes(record.evidence_class)) {
    errors.push(`Record ${index}: invalid evidence_class "${record.evidence_class}"`);
  }
  if (!record.provenance) errors.push(`Record ${index}: missing provenance`);
  return errors;
}

/* Validate all evidence records in a dataset.
   Returns an array of validation error messages.
*/
export function validateEvidenceDataset(dataset) {
  const errors = [];
  const records = dataset.interaction_evidence || [];
  records.forEach((record, index) => {
    errors.push(...validateEvidenceRecord(record, index));
  });
  return errors;
}
