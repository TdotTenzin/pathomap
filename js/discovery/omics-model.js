/* Indexing and validation helpers for the separate GEO omics layer. */

import { isEntityId } from '../data/identifiers.js';
import {
  OMICS_ARRAYS,
  OMICS_CONTRAST_STATUS_VALUES,
  OMICS_MAPPING_STATUS_VALUES,
  OMICS_RESULT_COLUMNS,
  OMICS_SAMPLE_ROLE_VALUES,
  OMICS_STUDY_STATUS_VALUES,
} from '../data/omics-schema.js';

function rows(value) {
  return Array.isArray(value) ? value.filter((row) => row && typeof row === 'object') : [];
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function normalizeOmicsDataset(data) {
  const normalized = {};
  OMICS_ARRAYS.forEach((key) => {
    normalized[key] = rows(data?.[key]).map((row) => ({ ...row }));
  });
  normalized.omics_meta = data?.omics_meta && typeof data.omics_meta === 'object'
    ? { ...data.omics_meta }
    : null;
  return normalized;
}

export function mergeOmicsCatalog(dataset, catalog) {
  if (!catalog || typeof catalog !== 'object') return dataset;
  const merged = { ...(dataset || {}) };
  OMICS_ARRAYS.forEach((key) => {
    merged[key] = rows(catalog[key]).map((row) => ({ ...row }));
  });
  merged.omics_meta = catalog.meta && typeof catalog.meta === 'object' ? { ...catalog.meta } : null;
  return merged;
}

export function indexOmics(dataset) {
  const studies = rows(dataset?.omics_studies);
  const samples = rows(dataset?.omics_samples);
  const features = rows(dataset?.omics_features);
  const contrasts = rows(dataset?.omics_contrasts);
  const results = rows(dataset?.omics_results);

  const studyById = new Map(studies.map((study) => [study.entity_id, study]));
  const sampleById = new Map(samples.map((sample) => [sample.entity_id, sample]));
  const featureByKey = new Map(features.map((feature) => [feature.feature_key, feature]));
  const contrastById = new Map(contrasts.map((contrast) => [contrast.entity_id, contrast]));
  const resultsByContrast = new Map();
  const resultsByProtein = new Map();

  results.forEach((result) => {
    if (result.contrast_id) {
      const list = resultsByContrast.get(result.contrast_id) || [];
      list.push(result);
      resultsByContrast.set(result.contrast_id, list);
    }
    if (result.protein_entity_id) {
      const list = resultsByProtein.get(result.protein_entity_id) || [];
      list.push(result);
      resultsByProtein.set(result.protein_entity_id, list);
    }
  });

  return {
    studies,
    samples,
    features,
    contrasts,
    results,
    studyById,
    sampleById,
    featureByKey,
    contrastById,
    resultsByContrast,
    resultsByProtein,
  };
}

export function groupResultsByContrast(dataset) {
  return indexOmics(dataset).resultsByContrast;
}

export function describeResult(result, contrast, study) {
  return {
    ...result,
    contrast_name: contrast?.name || result.contrast_id || '—',
    geo_accession: study?.geo_accession || '—',
  };
}

export function resultColumns() {
  return OMICS_RESULT_COLUMNS.map((column) => ({ ...column }));
}

export function validateOmicsDataset(dataset, hostProteinIds = null) {
  const issues = [];
  const { studies, samples, features, contrasts, results, studyById, sampleById, contrastById } = indexOmics(dataset);
  const proteinIds = hostProteinIds ? new Set(hostProteinIds) : null;
  const studyIds = new Set(studies.map((study) => study.entity_id));
  const sampleIds = new Set(samples.map((sample) => sample.entity_id));
  const resultKeys = new Set();

  if (studyIds.size !== studies.length) issues.push('Omics study entity_id values are missing or duplicated.');
  if (sampleIds.size !== samples.length) issues.push('Omics sample entity_id values are missing or duplicated.');

  studies.forEach((study) => {
    if (!isEntityId(study.entity_id, 'omics_study')) {
      issues.push(`Study ${study.entity_id || '(missing)'} has an invalid entity_id.`);
    }
    if (study.status && !OMICS_STUDY_STATUS_VALUES.includes(study.status)) {
      issues.push(`Study ${study.entity_id} has an unknown status ${study.status}.`);
    }
  });

  samples.forEach((sample) => {
    if (!isEntityId(sample.entity_id, 'omics_sample')) {
      issues.push(`Sample ${sample.entity_id || '(missing)'} has an invalid entity_id.`);
    }
    if (!studyById.has(sample.omics_id)) {
      issues.push(`Sample ${sample.entity_id} references an unknown study.`);
    }
    if (sample.condition_role && !OMICS_SAMPLE_ROLE_VALUES.includes(sample.condition_role)) {
      issues.push(`Sample ${sample.entity_id} has an unknown condition_role.`);
    }
    if (sample.included === false && !sample.exclusion_reason) {
      issues.push(`Excluded sample ${sample.entity_id} has no exclusion reason.`);
    }
  });

  features.forEach((feature) => {
    if (!feature.feature_key) issues.push('Omics feature is missing feature_key.');
    if (feature.mapping_status && !OMICS_MAPPING_STATUS_VALUES.includes(feature.mapping_status)) {
      issues.push(`Feature ${feature.feature_key} has an unknown mapping_status.`);
    }
    if (feature.protein_entity_id && proteinIds && !proteinIds.has(feature.protein_entity_id)) {
      issues.push(`Feature ${feature.feature_key} references unknown host protein.`);
    }
  });

  contrasts.forEach((contrast) => {
    if (!isEntityId(contrast.entity_id, 'omics_contrast')) {
      issues.push(`Contrast ${contrast.entity_id || '(missing)'} has an invalid entity_id.`);
    }
    if (!studyById.has(contrast.omics_id)) {
      issues.push(`Contrast ${contrast.entity_id} references an unknown study.`);
    }
    if (contrast.status && !OMICS_CONTRAST_STATUS_VALUES.includes(contrast.status)) {
      issues.push(`Contrast ${contrast.entity_id} has an unknown status.`);
    }
    const caseIds = new Set(contrast.case_sample_ids || []);
    const controlIds = new Set(contrast.control_sample_ids || []);
    if ([...caseIds].some((id) => controlIds.has(id))) {
      issues.push(`Contrast ${contrast.entity_id} reuses case and control samples.`);
    }
    [...caseIds, ...controlIds].forEach((sampleId) => {
      if (!sampleById.has(sampleId)) {
        issues.push(`Contrast ${contrast.entity_id} references unknown sample ${sampleId}.`);
      }
    });
    // Analyzed contrasts need at least 2 samples per group for the statistical tests.
    if (contrast.status === 'analyzed' && (caseIds.size < 2 || controlIds.size < 2)) {
      issues.push(`Analyzed contrast ${contrast.entity_id} has fewer than two samples per group.`);
    }
  });

  results.forEach((result) => {
    if (resultKeys.has(result.result_key)) issues.push(`Duplicate omics result_key ${result.result_key}.`);
    resultKeys.add(result.result_key);
    if (!contrastById.has(result.contrast_id)) {
      issues.push(`Result ${result.result_key} references an unknown contrast.`);
    }
    if (result.protein_entity_id && proteinIds && !proteinIds.has(result.protein_entity_id)) {
      issues.push(`Result ${result.result_key} references unknown host protein.`);
    }
    ['p_value', 'q_value'].forEach((field) => {
      const value = result[field];
      if (value !== null && value !== undefined && (!finiteNumber(value) || value < 0 || value > 1)) {
        issues.push(`Result ${result.result_key} has invalid ${field}.`);
      }
    });
  });

  return issues;
}

export function omicsCounts(dataset) {
  const index = indexOmics(dataset);
  return {
    studies: index.studies.length,
    samples: index.samples.length,
    features: index.features.length,
    contrasts: index.contrasts.length,
    analyzedContrasts: index.contrasts.filter((contrast) => contrast.status === 'analyzed').length,
    results: index.results.length,
    significant: index.results.filter((result) => result.significant).length,
  };
}
