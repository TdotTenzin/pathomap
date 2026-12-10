import test from 'node:test';
import assert from 'node:assert/strict';

import {
  benjaminiHochberg,
  FDR_THRESHOLD,
  hypergeometricSurvival,
} from '../js/discovery/modules/enrichment.js';
import { runDiscovery } from '../js/discovery/engine.js';
import { enrichmentResult } from './enrichment-fixture.mjs';
import { jaccard } from '../js/discovery/utils.js';

// 1e-6 default tolerance absorbs IEEE 754 floating-point rounding.
const close = (actual, expected, tolerance = 1e-6) => assert.ok(
  Math.abs(actual - expected) <= tolerance,
  `${actual} ≈ ${expected}`,
);

test('hypergeometric survival matches hand-computed contingency tables', () => {
  // (10,3,3,3): only 1 of C(10,3)=120 combinations has 3 successes, so p = 1/120.
  close(hypergeometricSurvival(10, 3, 3, 3), 1 / 120);
  close(hypergeometricSurvival(10, 3, 3, 1), 85 / 120);
  close(hypergeometricSurvival(10, 7, 3, 2), 98 / 120);
  close(hypergeometricSurvival(5, 2, 3, 2), 3 / 10);
  assert.equal(hypergeometricSurvival(10, 3, 3, 0), 1);
  assert.equal(hypergeometricSurvival(10, 3, 3, 4), 0);
});

test('Benjamini-Hochberg matches hand-computed adjusted p-values', () => {
  assert.deepEqual(
    benjaminiHochberg([0.01, 0.02, 0.03, 0.04]).map((q) => Number(q.toFixed(6))),
    [0.04, 0.04, 0.04, 0.04],
  );
  assert.deepEqual(
    benjaminiHochberg([0.01, 0.04, 0.03, 1]).map((q) => Number(q.toFixed(6))),
    [0.04, 0.053333, 0.053333, 1],
  );
  assert.deepEqual(benjaminiHochberg([]), []);
});

test('enrichment rows report known p-values, q-values, and expected overlap', () => {
  const rows = enrichmentResult().tables[0].rows;
  const byPathway = Object.fromEntries(rows.map((row) => [row.pathway, row]));

  // p=0.008333 and q=0.033333 reflect Benjamini-Hochberg correction across the 4 pathway tests.
  close(byPathway.Focus.p_value, 0.008333, 1e-6);
  close(byPathway.Focus.q_value, 0.033333, 1e-6);
  close(byPathway.Focus.expected, 0.9);
  close(byPathway.Focus.fold_enrichment, 3.333333);

  close(byPathway.Other.p_value, 0.333333, 1e-6);
  close(byPathway.Other.expected, 1.2);
  close(byPathway.Other.fold_enrichment, 1.666667);

  close(byPathway.Broad.p_value, 0.933333, 1e-6);
  close(byPathway.Broad.expected, 2.4);
  close(byPathway.Broad.fold_enrichment, 0.833333);

  assert.equal(byPathway.Focus.significant, 'yes');
  assert.equal(byPathway.Other.significant, 'no');
  assert.equal(FDR_THRESHOLD, 0.05);
});

test('unannotated proteins stay in the background universe', () => {
  const dataset = {
    host_proteins: [
      { entity_id: 'PM-HST-0001', protein_name: 'A', pathways: ['Shared'] },
      { entity_id: 'PM-HST-0002', protein_name: 'B', pathways: ['Shared'] },
      { entity_id: 'PM-HST-0003', protein_name: 'C', pathways: ['Other'] },
      { entity_id: 'PM-HST-0004', protein_name: 'D' },
    ],
    interactions: [
      { host_protein_id: 'PM-HST-0001' },
      { host_protein_id: 'PM-HST-0002' },
    ],
  };
  const result = runDiscovery(dataset).modules.find((module) => module.id === 'functional-enrichment');
  const shared = result.tables[0].rows.find((row) => row.pathway === 'Shared');

  assert.equal(result.metrics.find((metric) => metric.label === 'Background proteins').value, '4');
  assert.equal(shared.N, 4);
  assert.equal(shared.n, 2);
  close(shared.p_value, 1 / 6, 1e-6);
  close(shared.expected, 1);
});

test('Jaccard similarity matches hand-computed overlap ratios', () => {
  const A = ['a', 'b', 'c'];
  const B = ['b', 'c', 'd'];
  const C = ['x', 'y', 'z'];
  const D = ['a', 'b'];

  close(jaccard(A, B), 2 / 4);
  close(jaccard(A, C), 0);
  close(jaccard(A, D), 2 / 3);
  close(jaccard(A, A), 1);
  close(jaccard([], B), 0);
  close(jaccard(['a', 'b'], ['a', 'b', 'c', 'd']), 0.5);
});

test('Jaccard similarity handles empty and duplicate sets', () => {
  const empty = [];
  const single = ['a'];
  const duplicate = ['a', 'b'];

  close(jaccard(empty, empty), 1);
  close(jaccard(empty, single), 0);
  close(jaccard(single, single), 1);
  close(jaccard(single, duplicate), 0.5);
});
