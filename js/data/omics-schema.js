/*
  omics-schema.js - Schema constants for the separate GEO omics layer.

  Omics records are computed observations, not curated interaction evidence.
  Keep these names in the `omics_*` namespace and never write them into
  `interactions` or `interaction_evidence`.
*/

export const OMICS_SCHEMA_VERSION = 'geo-omics-1.0';

export const OMICS_ARRAYS = Object.freeze([
  'omics_studies',
  'omics_samples',
  'omics_features',
  'omics_contrasts',
  'omics_results',
]);

export const OMICS_STUDY_STATUS_VALUES = Object.freeze(['parsed', 'partial', 'failed']);
export const OMICS_SAMPLE_ROLE_VALUES = Object.freeze(['case', 'control', 'exclude', 'unknown']);
export const OMICS_INFECTION_STATUS_VALUES = Object.freeze([
  'infected',
  'mock_control',
  'uninfected_control',
  'treated_control',
  'naive',
  'other',
  'unknown',
]);
export const OMICS_CONTRAST_STATUS_VALUES = Object.freeze([
  'candidate',
  'confirmed',
  'insufficient_replicates',
  'unsupported_matrix',
  'analyzed',
  'failed',
]);
export const OMICS_MAPPING_STATUS_VALUES = Object.freeze([
  'resolved',
  'ambiguous',
  'unmapped',
  'taxon_mismatch',
]);

export const OMICS_RESULT_COLUMNS = Object.freeze([
  { key: 'gene_symbol', label: 'Gene' },
  { key: 'protein_entity_id', label: 'Host protein' },
  { key: 'log2_fold_change', label: 'log2 FC' },
  { key: 'q_value', label: 'q-value' },
  { key: 'direction', label: 'Direction' },
  { key: 'contrast_name', label: 'Contrast' },
  { key: 'geo_accession', label: 'Study' },
]);
