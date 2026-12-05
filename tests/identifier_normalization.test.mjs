import test from 'node:test';
import assert from 'node:assert/strict';

import { canonicalEntityId, cleanIdentifier, normalizeAccession } from '../js/data/identifiers.js';
import { ingestText } from '../js/discovery/ingest.js';
import { normalizeDataset } from '../js/utils/dataset.js';

test('identifier helpers reject sentinels and canonicalize accessions', () => {
  assert.equal(cleanIdentifier('  NA '), null);
  assert.equal(cleanIdentifier('-'), null);
  assert.equal(cleanIdentifier('  P60709  '), 'P60709');
  assert.equal(normalizeAccession('UniProt:P60709.1'), 'P60709');
  assert.equal(normalizeAccession(' uniprotkb:p60709-2 '), 'P60709-2');
  assert.equal(normalizeAccession('N/A'), null);
});

test('legacy upload IDs map into the canonical PM namespace', () => {
  assert.equal(canonicalEntityId('U-INT-0001', 'interaction'), 'PM-INT-0001');
  assert.equal(canonicalEntityId(' PM-HST-0002 ', 'host_protein'), 'PM-HST-0002');
  assert.equal(canonicalEntityId('U-INT-0001', 'effector'), null);
});

test('ingested interactions, evidence, and pathways survive normalization', () => {
  const text = [
    'pathogen,effector,host,host_protein_id,pathway,evidence_class,doi',
    'Salmonella,SteE,ACTB,UniProt:P60709.1,Apoptosis,experimental,10.1/ABC',
    'Salmonella,SteE,ACTB,p60709,Apoptosis,experimental,10.1/ABC',
  ].join('\n');
  const ingested = ingestText(text);
  assert.equal(ingested.ok, true);

  const dataset = normalizeDataset(ingested.dataset);
  assert.equal(dataset.host_proteins.length, 1);
  assert.equal(dataset.host_proteins[0].uniprot_id, 'P60709');
  assert.deepEqual(dataset.host_proteins[0].pathways_detailed, ['Apoptosis']);
  assert.equal(dataset.interactions.length, 1);
  assert.equal(dataset.interaction_evidence.length, 2);
  assert.equal(dataset.references.length, 1);
  assert.equal(dataset.meta.tables.interactions, 1);
});

test('placeholder identifiers never become biological entities', () => {
  const dataset = normalizeDataset({
    pathogens: [],
    host_proteins: [
      { entity_id: 'PM-HST-0001', protein_name: 'One', uniprot_id: 'NA' },
      { entity_id: 'PM-HST-0002', protein_name: 'Two', uniprot_id: '-' },
    ],
  });
  assert.deepEqual(dataset.host_proteins.map((row) => row.uniprot_id), [null, null]);
});
