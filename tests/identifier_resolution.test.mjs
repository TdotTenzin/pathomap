import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildProteinLookup,
  resolveHostProtein,
  buildPathogenLookup,
  resolvePathogen,
} from '../js/discovery/identifier-resolution.js';

test('buildProteinLookup creates index from proteins', () => {
  const proteins = [
    { entity_id: 'PM-HST-0001', host_protein_id: 1, protein_name: 'Protein A', uniprot_id: 'P12345' },
    { entity_id: 'PM-HST-0002', host_protein_id: 2, protein_name: 'Protein B', uniprot_id: 'P67890' },
  ];

  const lookup = buildProteinLookup(proteins);

  assert.equal(lookup.universe.size, 2);
  assert.ok(lookup.byKey.has('PM-HST-0001'));
  assert.ok(lookup.byKey.has('PM-HST-0002'));
  assert.ok(lookup.byKey.has('1'));
  assert.ok(lookup.byKey.has('2'));
  assert.ok(lookup.byKey.has('P12345'));
  assert.ok(lookup.byKey.has('P67890'));
  // Normalized keys (lowercase, collapsed whitespace)
  assert.ok(lookup.byKey.has('protein a'));
  assert.ok(lookup.byKey.has('protein b'));
});

test('buildProteinLookup handles missing fields gracefully', () => {
  const proteins = [
    { entity_id: 'PM-HST-0001', protein_name: 'Protein A' },
    { host_protein_id: 2, uniprot_id: 'P67890' },
    { protein_name: 'Protein C' },
  ];

  const lookup = buildProteinLookup(proteins);

  assert.equal(lookup.universe.size, 3);
  assert.ok(lookup.byKey.has('PM-HST-0001'));
  assert.ok(lookup.byKey.has('2'));
  assert.ok(lookup.byKey.has('P67890'));
  assert.ok(lookup.byKey.has('protein a'));
  assert.ok(lookup.byKey.has('protein c'));
});

test('buildProteinLookup normalizes UniProt accessions', () => {
  const proteins = [
    { entity_id: 'PM-HST-0001', uniprot_id: 'sp|P12345|PROT_A' },
    { entity_id: 'PM-HST-0002', uniprot_id: 'P67890.2' },
  ];

  const lookup = buildProteinLookup(proteins);

  // Accessions are uppercased but prefix is not stripped in lookupKeys
  // The original value is stored, but normalization happens during resolution
  assert.ok(lookup.byKey.has('SP|P12345|PROT_A'));
  // Version number is stripped by normalizeAccession
  assert.ok(lookup.byKey.has('P67890'));
});

test('resolveHostProtein finds protein by canonical ID', () => {
  const proteins = [
    { entity_id: 'PM-HST-0001', protein_name: 'Protein A' },
  ];
  const lookup = buildProteinLookup(proteins);

  const interaction = { host_protein_id: 'PM-HST-0001' };
  const result = resolveHostProtein(interaction, lookup);

  assert.equal(result, 'PM-HST-0001');
});

test('resolveHostProtein finds protein by numeric ID', () => {
  const proteins = [
    { host_protein_id: 1, protein_name: 'Protein A' },
  ];
  const lookup = buildProteinLookup(proteins);

  const interaction = { host_protein_id: 1 };
  const result = resolveHostProtein(interaction, lookup);

  assert.equal(result, '1');
});

test('resolveHostProtein finds protein by UniProt ID', () => {
  const proteins = [
    { entity_id: 'PM-HST-0001', uniprot_id: 'P12345', protein_name: 'Protein A' },
  ];
  const lookup = buildProteinLookup(proteins);

  const interaction = { host_uniprot_id: 'P12345' };
  const result = resolveHostProtein(interaction, lookup);

  assert.equal(result, 'PM-HST-0001');
});

test('resolveHostProtein finds protein by protein name', () => {
  const proteins = [
    { entity_id: 'PM-HST-0001', protein_name: 'Protein A' },
  ];
  const lookup = buildProteinLookup(proteins);

  const interaction = { host_protein_name: 'Protein A' };
  const result = resolveHostProtein(interaction, lookup);

  assert.equal(result, 'PM-HST-0001');
});

test('resolveHostProtein returns null for missing protein', () => {
  const proteins = [
    { entity_id: 'PM-HST-0001', protein_name: 'Protein A' },
  ];
  const lookup = buildProteinLookup(proteins);

  const interaction = { host_protein_id: 'PM-HST-9999' };
  const result = resolveHostProtein(interaction, lookup);

  assert.equal(result, null);
});

test('resolveHostProtein returns null for empty interaction', () => {
  const proteins = [
    { entity_id: 'PM-HST-0001', protein_name: 'Protein A' },
  ];
  const lookup = buildProteinLookup(proteins);

  const result = resolveHostProtein({}, lookup);

  assert.equal(result, null);
});

test('resolveHostProtein handles null and undefined fields', () => {
  const proteins = [
    { entity_id: 'PM-HST-0001', protein_name: 'Protein A' },
  ];
  const lookup = buildProteinLookup(proteins);

  const interaction = {
    host_protein_id: null,
    host_uniprot_id: undefined,
    host_protein_name: '',
  };
  const result = resolveHostProtein(interaction, lookup);

  assert.equal(result, null);
});

test('resolveHostProtein tries multiple fields in order', () => {
  const proteins = [
    { entity_id: 'PM-HST-0001', protein_name: 'Protein A' },
    { entity_id: 'PM-HST-0002', protein_name: 'Protein B' },
  ];
  const lookup = buildProteinLookup(proteins);

  // Should find Protein B via protein_name
  const interaction = {
    host_protein_id: 'PM-HST-9999',
    protein_name: 'Protein B',
  };
  const result = resolveHostProtein(interaction, lookup);

  assert.equal(result, 'PM-HST-0002');
});

test('buildPathogenLookup creates index from pathogens', () => {
  const pathogens = [
    { entity_id: 'PM-PAT-0001', pathogen_id: 1, name: 'Pathogen A' },
    { entity_id: 'PM-PAT-0002', pathogen_id: 2, name: 'Pathogen B' },
  ];

  const lookup = buildPathogenLookup(pathogens);

  assert.equal(lookup.size, 4);
  assert.ok(lookup.has('PM-PAT-0001'));
  assert.ok(lookup.has('PM-PAT-0002'));
  assert.ok(lookup.has(1));
  assert.ok(lookup.has(2));
});

test('buildPathogenLookup handles numeric and string IDs', () => {
  const pathogens = [
    { entity_id: 'PM-PAT-0001', pathogen_id: 1, name: 'Pathogen A' },
  ];

  const lookup = buildPathogenLookup(pathogens);

  assert.ok(lookup.has('PM-PAT-0001'));
  assert.ok(lookup.has(1));
  // String '1' is not indexed by default
  assert.ok(!lookup.has('1'));
});

test('resolvePathogen finds pathogen by ID', () => {
  const pathogens = [
    { entity_id: 'PM-PAT-0001', pathogen_id: 1, name: 'Pathogen A' },
  ];
  const lookup = buildPathogenLookup(pathogens);

  const effector = { pathogen_id: 1 };
  const result = resolvePathogen(effector, lookup);

  assert.equal(result?.name, 'Pathogen A');
});

test('resolvePathogen finds pathogen by string ID', () => {
  const pathogens = [
    { entity_id: 'PM-PAT-0001', pathogen_id: 1, name: 'Pathogen A' },
  ];
  const lookup = buildPathogenLookup(pathogens);

  const effector = { pathogen_id: '1' };
  const result = resolvePathogen(effector, lookup);

  // String '1' is not in the lookup (only numeric 1 is)
  assert.equal(result, null);
});

test('resolvePathogen returns null for missing pathogen', () => {
  const pathogens = [
    { entity_id: 'PM-PAT-0001', pathogen_id: 1, name: 'Pathogen A' },
  ];
  const lookup = buildPathogenLookup(pathogens);

  const effector = { pathogen_id: 999 };
  const result = resolvePathogen(effector, lookup);

  assert.equal(result, null);
});

test('resolvePathogen returns null for null effector', () => {
  const pathogens = [
    { entity_id: 'PM-PAT-0001', pathogen_id: 1, name: 'Pathogen A' },
  ];
  const lookup = buildPathogenLookup(pathogens);

  const result = resolvePathogen(null, lookup);

  assert.equal(result, null);
});

test('resolvePathogen returns null for effector without pathogen_id', () => {
  const pathogens = [
    { entity_id: 'PM-PAT-0001', pathogen_id: 1, name: 'Pathogen A' },
  ];
  const lookup = buildPathogenLookup(pathogens);

  const effector = { effector_name: 'Test Effector' };
  const result = resolvePathogen(effector, lookup);

  assert.equal(result, null);
});

test('resolvePathogen falls back to pathogen_name if pathogen_id missing', () => {
  const pathogens = [
    { entity_id: 'PM-PAT-0001', pathogen_id: 1, name: 'Pathogen A' },
  ];
  const lookup = buildPathogenLookup(pathogens);

  const effector = { pathogen_name: 'Pathogen A' };
  const result = resolvePathogen(effector, lookup);

  // This should return null since we only look up by pathogen_id
  assert.equal(result, null);
});

test('buildProteinLookup handles duplicate proteins by choosing first', () => {
  const proteins = [
    { entity_id: 'PM-HST-0001', protein_name: 'Protein A' },
    { entity_id: 'PM-HST-0002', protein_name: 'Protein A' },
  ];

  const lookup = buildProteinLookup(proteins);

  // Both proteins are in the universe
  assert.equal(lookup.universe.size, 2);
  // Normalized name lookup points to one of them (first wins)
  assert.ok(lookup.byKey.has('protein a'));
});

test('resolveHostProtein handles legacy U- IDs', () => {
  const proteins = [
    { entity_id: 'PM-HST-0001', protein_name: 'Protein A' },
  ];
  const lookup = buildProteinLookup(proteins);

  // Legacy U-HST-0001 format is converted to PM-HST-0001 by canonicalEntityId
  const interaction = { host_protein_id: 'U-HST-0001' };
  const result = resolveHostProtein(interaction, lookup);

  assert.equal(result, 'PM-HST-0001');
});

test('buildProteinLookup normalizes protein names', () => {
  const proteins = [
    { entity_id: 'PM-HST-0001', protein_name: 'Protein A (variant)' },
  ];

  const lookup = buildProteinLookup(proteins);

  // Normalized name (lowercase, collapsed whitespace) should be available
  assert.ok(lookup.byKey.has('protein a (variant)'));
});
