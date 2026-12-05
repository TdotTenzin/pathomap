import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeDataset } from '../js/utils/dataset.js';
import { attachOmicsCatalog } from '../js/data/omics-loader.js';
import { runDiscovery } from '../js/discovery/engine.js';
import {
  groupResultsByContrast,
  mergeOmicsCatalog,
  omicsCounts,
  validateOmicsDataset,
} from '../js/discovery/omics-model.js';

function omicsDataset() {
  const samples = [1, 2, 3, 4, 5, 6].map((index) => ({
    entity_id: `PM-OMS-${String(index).padStart(4, '0')}`,
    omics_id: 'PM-OMX-0001',
    geo_sample_accession: `GSM${1000 + index}`,
    condition_role: index <= 3 ? 'case' : 'control',
    included: true,
  }));

  return {
    pathogens: [{
      entity_id: 'PM-PAT-0001',
      pathogen_id: 1,
      name: 'Klebsiella pneumoniae',
    }],
    effectors: [{
      entity_id: 'PM-EFF-0001',
      effector_name: 'KlebE',
      pathogen_id: 1,
      pathogen_name: 'Klebsiella pneumoniae',
    }],
    host_proteins: [{
      entity_id: 'PM-HST-0001',
      host_protein_id: 1,
      protein_name: 'Cellular tumor antigen p53',
      gene_name: 'TP53',
      uniprot_id: 'P04637',
    }],
    host_targets: [],
    references: [],
    interactions: [{
      interaction_id: 'PM-INT-0001',
      effector_id: 'PM-EFF-0001',
      host_protein_id: 'PM-HST-0001',
      interaction_type: 'effector_targets_host_protein',
      mechanism: null,
      provenance: 'test fixture',
    }],
    interaction_evidence: [],
    omics_meta: { schema_version: 'geo-omics-1.0' },
    omics_studies: [{
      entity_id: 'PM-OMX-0001',
      geo_accession: 'GSE1000',
      title: 'Infected lung epithelium',
      tax_id: 9606,
      organism: 'Homo sapiens',
      platform_ids: ['GPL570'],
      n_samples: 6,
      study_type: 'Microarray',
      status: 'parsed',
      mapped_feature_count: 1,
      warnings: [],
    }],
    omics_samples: samples,
    omics_features: [{
      feature_key: 'GPL570:1234_at',
      omics_id: 'PM-OMX-0001',
      platform_id: 'GPL570',
      probe_id: '1234_at',
      gene_key: 'NCBI:9606:7157',
      gene_symbol: 'TP53',
      probe_count: 1,
      protein_entity_id: 'PM-HST-0001',
      mapping_status: 'resolved',
      mapping_method: 'entrez_uniprot',
      mapping_confidence: 'high',
    }],
    omics_contrasts: [{
      entity_id: 'PM-OMC-0001',
      omics_id: 'PM-OMX-0001',
      name: '24 hpi vs mock',
      contrast_type: 'pathogen_vs_mock',
      case_label: 'infected 24 hpi',
      control_label: 'mock 24 hpi',
      case_sample_ids: samples.slice(0, 3).map((sample) => sample.entity_id),
      control_sample_ids: samples.slice(3).map((sample) => sample.entity_id),
      pairing: 'unpaired',
      status: 'analyzed',
      method: 'welch_t_test',
      warnings: [],
    }],
    omics_results: [{
      result_key: 'PM-OMC-0001:NCBI:9606:7157',
      contrast_id: 'PM-OMC-0001',
      feature_key: 'GPL570:1234_at',
      gene_key: 'NCBI:9606:7157',
      gene_symbol: 'TP53',
      protein_entity_id: 'PM-HST-0001',
      log2_fold_change: 1.8,
      mean_case: 8.2,
      mean_control: 6.4,
      statistic: 4.1,
      p_value: 0.001,
      q_value: 0.01,
      direction: 'up',
      significant: true,
      method: 'welch_t_test',
      n_case: 3,
      n_control: 3,
    }],
  };
}

test('omics normalization and catalog merge preserve the separate arrays', () => {
  const normalized = normalizeDataset(omicsDataset());
  assert.equal(normalized.omics_studies.length, 1);
  assert.equal(normalized.omics_results.length, 1);
  assert.equal(normalized.meta.tables.omics_contrasts, 1);
  assert.equal(normalized.interactions.length, 1);

  const merged = mergeOmicsCatalog({ pathogens: normalized.pathogens }, {
    meta: { schema_version: 'geo-omics-1.0' },
    omics_studies: normalized.omics_studies,
    omics_results: normalized.omics_results,
  });
  assert.equal(merged.omics_studies.length, 1);
  assert.equal(merged.omics_meta.schema_version, 'geo-omics-1.0');
});

test('valid omics fixture passes referential validation and indexing', () => {
  const dataset = normalizeDataset(omicsDataset());
  assert.deepEqual(validateOmicsDataset(dataset, ['PM-HST-0001']), []);
  const counts = omicsCounts(dataset);
  assert.equal(counts.studies, 1);
  assert.equal(counts.analyzedContrasts, 1);
  assert.equal(counts.significant, 1);
  assert.equal(groupResultsByContrast(dataset).get('PM-OMC-0001').length, 1);
});

test('validation rejects overlapping groups, bad ranges, and unknown references', () => {
  const dataset = omicsDataset();
  dataset.omics_contrasts[0].case_sample_ids = ['PM-OMS-0001'];
  dataset.omics_contrasts[0].control_sample_ids = ['PM-OMS-0001', 'PM-OMS-9999'];
  dataset.omics_results[0].q_value = 1.5;
  dataset.omics_results[0].protein_entity_id = 'PM-HST-9999';
  const issues = validateOmicsDataset(dataset, ['PM-HST-0001']);
  assert.ok(issues.some((issue) => issue.includes('reuses case and control samples')));
  assert.ok(issues.some((issue) => issue.includes('fewer than two samples')));
  assert.ok(issues.some((issue) => issue.includes('invalid q_value')));
  assert.ok(issues.some((issue) => issue.includes('unknown host protein')));
});

test('GEO module reports precise missing-data reasons', () => {
  assert.ok(
    runDiscovery({ pathogens: [], omics_studies: [], omics_contrasts: [] })
      .modules.find((module) => module.id === 'geo-omics-integration')
      .reasons.some((reason) => reason.includes('No GEO study catalog'))
  );

  const candidatesOnly = omicsDataset();
  candidatesOnly.omics_contrasts[0].status = 'candidate';
  candidatesOnly.omics_results = [];
  const result = runDiscovery(candidatesOnly).modules.find((module) => module.id === 'geo-omics-integration');
  assert.equal(result.status, 'insufficient data');
  assert.ok(result.reasons.some((reason) => reason.includes('no contrast has been analyzed')));
});

test('omics loader attaches a catalog and degrades to a warning', async () => {
  const fixture = omicsDataset();
  const catalog = {
    meta: { schema_version: 'geo-omics-1.0' },
    omics_studies: fixture.omics_studies,
    omics_samples: fixture.omics_samples,
    omics_features: fixture.omics_features,
    omics_contrasts: fixture.omics_contrasts,
    omics_results: fixture.omics_results,
  };
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: true, json: async () => catalog });
    const attached = await attachOmicsCatalog({ pathogens: [] });
    assert.equal(attached.warning, null);
    assert.equal(attached.catalog.meta.schema_version, 'geo-omics-1.0');
    assert.equal(attached.dataset.omics_studies.length, 1);
    assert.equal(attached.dataset.omics_meta.schema_version, 'geo-omics-1.0');

    globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
    const missing = await attachOmicsCatalog({ pathogens: [], omics_studies: [] });
    assert.equal(missing.catalog, null);
    assert.match(missing.warning, /GEO omics catalog not loaded/);
    assert.deepEqual(missing.dataset.omics_studies, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GEO module renders four tables and a presentation-only interaction overlap', () => {
  const dataset = normalizeDataset(omicsDataset());
  const evidenceBefore = JSON.stringify(dataset.interaction_evidence);
  const result = runDiscovery(dataset).modules.find((module) => module.id === 'geo-omics-integration');

  assert.equal(result.status, 'complete');
  assert.equal(result.tables.length, 4);
  assert.equal(result.tables.find((table) => table.title === 'Differential host proteins').rows.length, 1);
  const overlap = result.tables.find((table) => table.title === 'Curated interaction overlap');
  assert.equal(overlap.rows.length, 1);
  assert.equal(overlap.rows[0].protein, 'Cellular tumor antigen p53');
  assert.equal(overlap.rows[0].interactions, 1);
  assert.equal(overlap.rows[0].effectors, 'KlebE');
  assert.match(overlap.rows[0].pathogens, /Klebsiella/);
  assert.equal(result.metrics.find((metric) => metric.label === 'Significant host proteins').value, '1');
  assert.equal(JSON.stringify(dataset.interaction_evidence), evidenceBefore);
});
