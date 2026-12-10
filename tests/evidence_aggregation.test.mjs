import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildEvidenceIndex,
  countEvidenceByClass,
  strongestEvidenceClass,
  evidenceCoverage,
  validateEvidenceRecord,
  validateEvidenceDataset,
  evidenceClassOrder,
} from '../js/discovery/evidence-aggregation.js';

test('buildEvidenceIndex creates map from interaction IDs to evidence records', () => {
  const dataset = {
    interaction_evidence: [
      { evidence_id: 'EVD-1', interaction_id: 'INT-1', evidence_class: 'experimental', provenance: 'test' },
      { evidence_id: 'EVD-2', interaction_id: 'INT-1', evidence_class: 'predicted', provenance: 'test' },
      { evidence_id: 'EVD-3', interaction_id: 'INT-2', evidence_class: 'experimental', provenance: 'test' },
    ],
  };

  const index = buildEvidenceIndex(dataset);

  assert.equal(index.size, 2);
  assert.equal(index.get('INT-1').length, 2);
  assert.equal(index.get('INT-2').length, 1);
  assert.equal(index.get('INT-1')[0].evidence_id, 'EVD-1');
  assert.equal(index.get('INT-1')[1].evidence_id, 'EVD-2');
});

test('buildEvidenceIndex skips records without interaction_id', () => {
  const dataset = {
    interaction_evidence: [
      { evidence_id: 'EVD-1', interaction_id: 'INT-1', evidence_class: 'experimental', provenance: 'test' },
      { evidence_id: 'EVD-2', evidence_class: 'predicted', provenance: 'test' },
      { evidence_id: 'EVD-3', interaction_id: null, evidence_class: 'experimental', provenance: 'test' },
    ],
  };

  const index = buildEvidenceIndex(dataset);

  assert.equal(index.size, 1);
  assert.equal(index.get('INT-1').length, 1);
});

test('buildEvidenceIndex handles empty dataset', () => {
  const dataset = { interaction_evidence: [] };
  const index = buildEvidenceIndex(dataset);

  assert.equal(index.size, 0);
});

test('buildEvidenceIndex handles missing interaction_evidence', () => {
  const dataset = {};
  const index = buildEvidenceIndex(dataset);

  assert.equal(index.size, 0);
});

test('countEvidenceByClass counts records by class', () => {
  const records = [
    { evidence_class: 'experimental' },
    { evidence_class: 'experimental' },
    { evidence_class: 'predicted' },
    { evidence_class: 'annotation-derived' },
    { evidence_class: null },
  ];

  const counts = countEvidenceByClass(records);

  assert.equal(counts.get('experimental'), 2);
  assert.equal(counts.get('predicted'), 1);
  assert.equal(counts.get('annotation-derived'), 1);
  assert.equal(counts.get('unclassified'), 1);
});

test('countEvidenceByClass handles empty array', () => {
  const counts = countEvidenceByClass([]);

  assert.equal(counts.size, 0);
});

test('strongestEvidenceClass returns experimental when present', () => {
  const records = [
    { evidence_class: 'predicted' },
    { evidence_class: 'experimental' },
    { evidence_class: 'annotation-derived' },
  ];

  const strongest = strongestEvidenceClass(records);

  assert.equal(strongest, 'experimental');
});

test('strongestEvidenceClass returns predicted when no experimental', () => {
  const records = [
    { evidence_class: 'annotation-derived' },
    { evidence_class: 'predicted' },
    { evidence_class: 'hypothetical' },
  ];

  const strongest = strongestEvidenceClass(records);

  assert.equal(strongest, 'predicted');
});

test('strongestEvidenceClass returns annotation-derived when no stronger classes', () => {
  const records = [
    { evidence_class: 'hypothetical' },
    { evidence_class: 'annotation-derived' },
  ];

  const strongest = strongestEvidenceClass(records);

  assert.equal(strongest, 'annotation-derived');
});

test('strongestEvidenceClass returns hypothetical when only class present', () => {
  const records = [{ evidence_class: 'hypothetical' }];

  const strongest = strongestEvidenceClass(records);

  assert.equal(strongest, 'hypothetical');
});

test('strongestEvidenceClass returns unclassified for invalid classes', () => {
  const records = [
    { evidence_class: 'invalid' },
    { evidence_class: null },
  ];

  const strongest = strongestEvidenceClass(records);

  assert.equal(strongest, 'unclassified');
});

test('strongestEvidenceClass returns null for empty array', () => {
  const strongest = strongestEvidenceClass([]);

  assert.equal(strongest, null);
});

test('strongestEvidenceClass returns null for null input', () => {
  const strongest = strongestEvidenceClass(null);

  assert.equal(strongest, null);
});

test('evidenceCoverage calculates fraction with evidence', () => {
  const interactionIds = ['INT-1', 'INT-2', 'INT-3'];
  const evidenceIndex = new Map([
    ['INT-1', [{ evidence_id: 'EVD-1' }]],
    ['INT-2', [{ evidence_id: 'EVD-2' }]],
  ]);

  const coverage = evidenceCoverage(interactionIds, evidenceIndex);

  assert.equal(coverage, 2 / 3);
});

test('evidenceCoverage returns 1 when all have evidence', () => {
  const interactionIds = ['INT-1', 'INT-2'];
  const evidenceIndex = new Map([
    ['INT-1', [{ evidence_id: 'EVD-1' }]],
    ['INT-2', [{ evidence_id: 'EVD-2' }]],
  ]);

  const coverage = evidenceCoverage(interactionIds, evidenceIndex);

  assert.equal(coverage, 1);
});

test('evidenceCoverage returns 0 when none have evidence', () => {
  const interactionIds = ['INT-1', 'INT-2'];
  const evidenceIndex = new Map();

  const coverage = evidenceCoverage(interactionIds, evidenceIndex);

  assert.equal(coverage, 0);
});

test('evidenceCoverage returns null for empty interaction list', () => {
  const coverage = evidenceCoverage([], new Map());

  assert.equal(coverage, null);
});

test('evidenceCoverage returns null for null interaction list', () => {
  const coverage = evidenceCoverage(null, new Map());

  assert.equal(coverage, null);
});

test('validateEvidenceRecord passes for valid record', () => {
  const record = {
    evidence_id: 'EVD-1',
    interaction_id: 'INT-1',
    evidence_class: 'experimental',
    provenance: 'test',
  };

  const errors = validateEvidenceRecord(record);

  assert.equal(errors.length, 0);
});

test('validateEvidenceRecord detects missing evidence_id', () => {
  const record = {
    interaction_id: 'INT-1',
    evidence_class: 'experimental',
    provenance: 'test',
  };

  const errors = validateEvidenceRecord(record);

  assert.ok(errors.length > 0);
  assert.ok(errors.some((e) => e.includes('missing evidence_id')));
});

test('validateEvidenceRecord detects missing interaction_id', () => {
  const record = {
    evidence_id: 'EVD-1',
    evidence_class: 'experimental',
    provenance: 'test',
  };

  const errors = validateEvidenceRecord(record);

  assert.ok(errors.length > 0);
  assert.ok(errors.some((e) => e.includes('missing interaction_id')));
});

test('validateEvidenceRecord detects missing evidence_class', () => {
  const record = {
    evidence_id: 'EVD-1',
    interaction_id: 'INT-1',
    provenance: 'test',
  };

  const errors = validateEvidenceRecord(record);

  assert.ok(errors.length > 0);
  assert.ok(errors.some((e) => e.includes('missing evidence_class')));
});

test('validateEvidenceRecord detects invalid evidence_class', () => {
  const record = {
    evidence_id: 'EVD-1',
    interaction_id: 'INT-1',
    evidence_class: 'invalid_class',
    provenance: 'test',
  };

  const errors = validateEvidenceRecord(record);

  assert.ok(errors.length > 0);
  assert.ok(errors.some((e) => e.includes('invalid evidence_class')));
});

test('validateEvidenceRecord detects missing provenance', () => {
  const record = {
    evidence_id: 'EVD-1',
    interaction_id: 'INT-1',
    evidence_class: 'experimental',
  };

  const errors = validateEvidenceRecord(record);

  assert.ok(errors.length > 0);
  assert.ok(errors.some((e) => e.includes('missing provenance')));
});

test('validateEvidenceRecord includes index in error messages', () => {
  const record = {
    evidence_id: 'EVD-1',
    interaction_id: 'INT-1',
    evidence_class: 'experimental',
  };

  const errors = validateEvidenceRecord(record, 5);

  assert.ok(errors.some((e) => e.includes('Record 5')));
});

test('validateEvidenceDataset validates all records', () => {
  const dataset = {
    interaction_evidence: [
      {
        evidence_id: 'EVD-1',
        interaction_id: 'INT-1',
        evidence_class: 'experimental',
        provenance: 'test',
      },
      {
        evidence_id: 'EVD-2',
        interaction_id: 'INT-2',
        evidence_class: 'predicted',
        provenance: 'test',
      },
    ],
  };

  const errors = validateEvidenceDataset(dataset);

  assert.equal(errors.length, 0);
});

test('validateEvidenceDataset detects errors across multiple records', () => {
  const dataset = {
    interaction_evidence: [
      { evidence_id: 'EVD-1', evidence_class: 'experimental', provenance: 'test' },
      { evidence_id: 'EVD-2', interaction_id: 'INT-2', provenance: 'test' },
    ],
  };

  const errors = validateEvidenceDataset(dataset);

  assert.ok(errors.length > 1);
  assert.ok(errors.some((e) => e.includes('Record 0')));
  assert.ok(errors.some((e) => e.includes('Record 1')));
});

test('validateEvidenceDataset handles empty dataset', () => {
  const dataset = { interaction_evidence: [] };
  const errors = validateEvidenceDataset(dataset);

  assert.equal(errors.length, 0);
});

test('validateEvidenceDataset handles missing interaction_evidence', () => {
  const dataset = {};
  const errors = validateEvidenceDataset(dataset);

  assert.equal(errors.length, 0);
});

test('evidenceClassOrder is correctly ordered from strongest to weakest', () => {
  // Defines the strength hierarchy: experimental > predicted > annotation-derived > hypothetical.
  assert.deepEqual(evidenceClassOrder, ['experimental', 'predicted', 'annotation-derived', 'hypothetical']);
});

test('strongestEvidenceClass respects evidenceClassOrder', () => {
  const records = [
    { evidence_class: 'hypothetical' },
    { evidence_class: 'annotation-derived' },
    { evidence_class: 'predicted' },
    { evidence_class: 'experimental' },
  ];

  const strongest = strongestEvidenceClass(records);

  assert.equal(strongest, 'experimental');
});
