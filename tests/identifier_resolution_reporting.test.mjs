import test from 'node:test';
import assert from 'node:assert/strict';

import { buildProteinLookup, reportResolutionResults, resolveHostProtein } from '../js/discovery/identifier-resolution.js';

test('reportResolutionResults summarizes resolution statistics', () => {
  const proteins = [
    { entity_id: 'PM-HST-0001', host_protein_id: 1, protein_name: 'Protein A', uniprot_id: 'P12345' },
    { entity_id: 'PM-HST-0002', host_protein_id: 2, protein_name: 'Protein B', uniprot_id: 'P67890' },
  ];

  const interactions = [
    { interaction_id: 'PM-INT-0001', host_protein_id: 1, host_protein_name: 'Protein A' },
    { interaction_id: 'PM-INT-0002', host_protein_id: 999, host_protein_name: 'Unknown' },
    { interaction_id: 'PM-INT-0003', host_uniprot_id: 'P67890' },
    { interaction_id: 'PM-INT-0004', protein_name: 'Missing' },
  ];

  const proteinLookup = buildProteinLookup(proteins);
  const resolved = interactions.map((i) => resolveHostProtein(i, proteinLookup));

  const stats = reportResolutionResults(resolved, interactions, 'host protein');

  assert.equal(stats.total, 4);
  assert.equal(stats.resolved, 2);
  assert.equal(stats.unresolved, 2);
  assert.equal(stats.success_rate, 50);
  assert.ok(stats.failure_modes.not_in_universe > 0);
  assert.ok(stats.failures.length > 0);
  assert.ok(stats.failures.some((f) => f.includes('not found in protein universe')));
});

test('reportResolutionResults handles all resolved case', () => {
  const proteins = [
    { entity_id: 'PM-HST-0001', host_protein_id: 1, protein_name: 'Protein A' },
  ];

  const interactions = [
    { interaction_id: 'PM-INT-0001', host_protein_id: 1 },
    { interaction_id: 'PM-INT-0002', host_protein_name: 'Protein A' },
  ];

  const proteinLookup = buildProteinLookup(proteins);
  const resolved = interactions.map((i) => resolveHostProtein(i, proteinLookup));

  const stats = reportResolutionResults(resolved, interactions, 'host protein');

  assert.equal(stats.total, 2);
  assert.equal(stats.resolved, 2);
  assert.equal(stats.unresolved, 0);
  assert.equal(stats.success_rate, 100);
  assert.equal(stats.failures.length, 0);
});

test('reportResolutionResults handles empty input', () => {
  const stats = reportResolutionResults([], [], 'host protein');

  assert.equal(stats.total, 0);
  assert.equal(stats.resolved, 0);
  assert.equal(stats.unresolved, 0);
  assert.equal(stats.success_rate, 0);
  assert.equal(stats.failures.length, 0);
});
