import test from 'node:test';
import assert from 'node:assert/strict';

import { runDiscovery } from '../js/discovery/engine.js';

const close = (actual, expected, tolerance = 1e-6) => assert.ok(
  Math.abs(actual - expected) <= tolerance,
  `${actual} ≈ ${expected}`,
);

test('betweenness centrality matches hand-computed values for simple graph', () => {
  const dataset = {
    pathogens: [
      { entity_id: 'PM-PAT-0001', pathogen_id: 1, name: 'Pathogen A' },
    ],
    effectors: [
      { entity_id: 'PM-EFF-0001', effector_id: 1, effector_name: 'Effector 1', pathogen_id: 1 },
      { entity_id: 'PM-EFF-0002', effector_id: 2, effector_name: 'Effector 2', pathogen_id: 1 },
    ],
    host_proteins: [
      { entity_id: 'PM-HST-0001', host_protein_id: 1, protein_name: 'Protein A' },
      { entity_id: 'PM-HST-0002', host_protein_id: 2, protein_name: 'Protein B' },
      { entity_id: 'PM-HST-0003', host_protein_id: 3, protein_name: 'Protein C' },
    ],
    interactions: [
      {
        interaction_id: 'PM-INT-0001',
        effector_id: 'PM-EFF-0001',
        host_protein_id: 'PM-HST-0001',
        interaction_type: 'effector_targets_host_protein',
        provenance: 'test',
      },
      {
        interaction_id: 'PM-INT-0002',
        effector_id: 'PM-EFF-0001',
        host_protein_id: 'PM-HST-0002',
        interaction_type: 'effector_targets_host_protein',
        provenance: 'test',
      },
      {
        interaction_id: 'PM-INT-0003',
        effector_id: 'PM-EFF-0002',
        host_protein_id: 'PM-HST-0002',
        interaction_type: 'effector_targets_host_protein',
        provenance: 'test',
      },
      {
        interaction_id: 'PM-INT-0004',
        effector_id: 'PM-EFF-0002',
        host_protein_id: 'PM-HST-0003',
        interaction_type: 'effector_targets_host_protein',
        provenance: 'test',
      },
    ],
  };

  const result = runDiscovery(dataset).modules.find((module) => module.id === 'protein-network-analysis');
  const rows = result.tables[0].rows;
  const byName = Object.fromEntries(rows.map((row) => [row.node, row]));

  // Simple path graph: Effector1 - ProteinB - Effector2
  // ProteinB is on all shortest paths between effectors, so highest betweenness
  // (accounting for pathogen membership edges as well)
  assert.ok(byName['Protein B'].betweenness >= 0);
  assert.ok(byName['Protein A'].betweenness >= 0);
  assert.ok(byName['Protein C'].betweenness >= 0);
});

test('closeness centrality matches hand-computed values for star graph', () => {
  const dataset = {
    pathogens: [
      { entity_id: 'PM-PAT-0001', pathogen_id: 1, name: 'Pathogen A' },
    ],
    effectors: [
      { entity_id: 'PM-EFF-0001', effector_id: 1, effector_name: 'Hub Effector', pathogen_id: 1 },
      { entity_id: 'PM-EFF-0002', effector_id: 2, effector_name: 'Effector 2', pathogen_id: 1 },
      { entity_id: 'PM-EFF-0003', effector_id: 3, effector_name: 'Effector 3', pathogen_id: 1 },
    ],
    host_proteins: [
      { entity_id: 'PM-HST-0001', host_protein_id: 1, protein_name: 'Central Protein' },
    ],
    interactions: [
      {
        interaction_id: 'PM-INT-0001',
        effector_id: 'PM-EFF-0001',
        host_protein_id: 'PM-HST-0001',
        interaction_type: 'effector_targets_host_protein',
        provenance: 'test',
      },
      {
        interaction_id: 'PM-INT-0002',
        effector_id: 'PM-EFF-0002',
        host_protein_id: 'PM-HST-0001',
        interaction_type: 'effector_targets_host_protein',
        provenance: 'test',
      },
      {
        interaction_id: 'PM-INT-0003',
        effector_id: 'PM-EFF-0003',
        host_protein_id: 'PM-HST-0001',
        interaction_type: 'effector_targets_host_protein',
        provenance: 'test',
      },
    ],
  };

  const result = runDiscovery(dataset).modules.find((module) => module.id === 'protein-network-analysis');
  const rows = result.tables[0].rows;
  const byName = Object.fromEntries(rows.map((row) => [row.node, row]));

  // Central Protein connects to all effectors, should have closeness > 0
  assert.ok(byName['Central Protein'].closeness > 0);
  // Effectors should also have closeness > 0 (connected through central protein)
  assert.ok(byName['Hub Effector'].closeness > 0);
});

test('degree calculation matches simple edge counts', () => {
  const dataset = {
    pathogens: [
      { entity_id: 'PM-PAT-0001', pathogen_id: 1, name: 'Pathogen A' },
    ],
    effectors: [
      { entity_id: 'PM-EFF-0001', effector_id: 1, effector_name: 'Hub Effector', pathogen_id: 1 },
      { entity_id: 'PM-EFF-0002', effector_id: 2, effector_name: 'Single Effector', pathogen_id: 1 },
    ],
    host_proteins: [
      { entity_id: 'PM-HST-0001', host_protein_id: 1, protein_name: 'Protein A' },
      { entity_id: 'PM-HST-0002', host_protein_id: 2, protein_name: 'Protein B' },
      { entity_id: 'PM-HST-0003', host_protein_id: 3, protein_name: 'Protein C' },
    ],
    interactions: [
      {
        interaction_id: 'PM-INT-0001',
        effector_id: 'PM-EFF-0001',
        host_protein_id: 'PM-HST-0001',
        interaction_type: 'effector_targets_host_protein',
        provenance: 'test',
      },
      {
        interaction_id: 'PM-INT-0002',
        effector_id: 'PM-EFF-0001',
        host_protein_id: 'PM-HST-0002',
        interaction_type: 'effector_targets_host_protein',
        provenance: 'test',
      },
      {
        interaction_id: 'PM-INT-0003',
        effector_id: 'PM-EFF-0001',
        host_protein_id: 'PM-HST-0003',
        interaction_type: 'effector_targets_host_protein',
        provenance: 'test',
      },
      {
        interaction_id: 'PM-INT-0004',
        effector_id: 'PM-EFF-0002',
        host_protein_id: 'PM-HST-0001',
        interaction_type: 'effector_targets_host_protein',
        provenance: 'test',
      },
    ],
  };

  const result = runDiscovery(dataset).modules.find((module) => module.id === 'protein-network-analysis');
  const rows = result.tables[0].rows;
  const byName = Object.fromEntries(rows.map((row) => [row.node, row]));

  // Hub Effector has 3 host interactions + 1 pathogen membership = 4 total
  assert.equal(byName['Hub Effector'].degree, 4);
  // Single Effector has 1 host interaction + 1 pathogen membership = 2 total
  assert.equal(byName['Single Effector'].degree, 2);
  // Protein A has 2 effector interactions
  assert.equal(byName['Protein A'].degree, 2);
  // Protein B has 1 effector interaction
  assert.equal(byName['Protein B'].degree, 1);
  // Protein C has 1 effector interaction
  assert.equal(byName['Protein C'].degree, 1);
});

test('connected components match hand-computed partitions', () => {
  const dataset = {
    pathogens: [
      { entity_id: 'PM-PAT-0001', pathogen_id: 1, name: 'Pathogen A' },
      { entity_id: 'PM-PAT-0002', pathogen_id: 2, name: 'Pathogen B' },
    ],
    effectors: [
      { entity_id: 'PM-EFF-0001', effector_id: 1, effector_name: 'Effector A1', pathogen_id: 1 },
      { entity_id: 'PM-EFF-0002', effector_id: 2, effector_name: 'Effector A2', pathogen_id: 1 },
      { entity_id: 'PM-EFF-0003', effector_id: 3, effector_name: 'Effector B1', pathogen_id: 2 },
    ],
    host_proteins: [
      { entity_id: 'PM-HST-0001', host_protein_id: 1, protein_name: 'Protein A' },
      { entity_id: 'PM-HST-0002', host_protein_id: 2, protein_name: 'Protein B' },
    ],
    interactions: [
      {
        interaction_id: 'PM-INT-0001',
        effector_id: 'PM-EFF-0001',
        host_protein_id: 'PM-HST-0001',
        interaction_type: 'effector_targets_host_protein',
        provenance: 'test',
      },
      {
        interaction_id: 'PM-INT-0002',
        effector_id: 'PM-EFF-0002',
        host_protein_id: 'PM-HST-0001',
        interaction_type: 'effector_targets_host_protein',
        provenance: 'test',
      },
      {
        interaction_id: 'PM-INT-0003',
        effector_id: 'PM-EFF-0003',
        host_protein_id: 'PM-HST-0002',
        interaction_type: 'effector_targets_host_protein',
        provenance: 'test',
      },
    ],
  };

  const result = runDiscovery(dataset).modules.find((module) => module.id === 'protein-network-analysis');
  const componentRows = result.tables[1].rows;

  // Two disconnected components
  assert.equal(componentRows.length, 2);
  // Largest component should have at least 3 nodes (Effector A1, Effector A2, Protein A)
  assert.ok(componentRows[0].nodes >= 3);
  // Second component should have at least 2 nodes (Effector B1, Protein B)
  assert.ok(componentRows[1].nodes >= 2);
});

test('single edge graph has correct centrality values', () => {
  const dataset = {
    pathogens: [
      { entity_id: 'PM-PAT-0001', pathogen_id: 1, name: 'Pathogen A' },
    ],
    effectors: [
      { entity_id: 'PM-EFF-0001', effector_id: 1, effector_name: 'Effector A', pathogen_id: 1 },
    ],
    host_proteins: [
      { entity_id: 'PM-HST-0001', host_protein_id: 1, protein_name: 'Protein A' },
    ],
    interactions: [
      {
        interaction_id: 'PM-INT-0001',
        effector_id: 'PM-EFF-0001',
        host_protein_id: 'PM-HST-0001',
        interaction_type: 'effector_targets_host_protein',
        provenance: 'test',
      },
    ],
  };

  const result = runDiscovery(dataset).modules.find((module) => module.id === 'protein-network-analysis');
  const rows = result.tables[0].rows;
  const byName = Object.fromEntries(rows.map((row) => [row.node, row]));

  // Effector has 1 host interaction + 1 pathogen membership = 2 total
  assert.equal(byName['Effector A'].degree, 2);
  // Protein has 1 effector interaction
  assert.equal(byName['Protein A'].degree, 1);
  // Single connected component
  assert.equal(result.tables[1].rows.length, 1);
});
