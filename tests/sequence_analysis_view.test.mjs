import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { runDiscovery } from '../js/discovery/engine.js';
import { renderResultDetails } from '../js/ui/module-view.js';
import {
  buildCompositionData,
  buildCompositionSpectrumMarkup,
  buildDistributionData,
  buildFingerprintMarkup,
  buildGroupProfileMarkup,
  buildMissingSequencesMarkup,
  buildReport,
  defaultProfileGroup,
  buildScatterData,
  featureMatrixCsv,
  featureRowsFromResult,
  filterResult,
  unavailableMessage,
} from '../js/pages/sequence-analysis-view.js';

const dataset = {
  effectors: [
    {
      entity_id: 'E1',
      effector_name: 'Effector A',
      pathogen_name: 'Salmonella',
      phenotype: 'intracellular',
      sequence: 'MKTAILVFVKRLREGYDCPHQNA',
    },
    {
      entity_id: 'E2',
      effector_name: 'Effector B',
      pathogen_name: 'Escherichia coli',
      phenotype: 'extracellular',
      sequence: 'MKKLLLFFFVVVAAAKKRRRX',
    },
    {
      entity_id: 'E3',
      effector_name: 'Effector C',
      pathogen_name: 'Salmonella',
      phenotype: 'intracellular',
      sequence: '',
    },
  ],
};

const sequenceResult = () => runDiscovery(dataset).modules.find((module) => module.id === 'sequence-analysis');
const table = (result, title) => result.tables.find((item) => item.title === title);

test('sequence module publishes composition, stable IDs, and explicit missing reasons', () => {
  const result = sequenceResult();
  assert.equal(result.status, 'complete');

  const features = table(result, 'Per-effector features').rows;
  assert.equal(features.length, 2);
  assert.deepEqual(features.map((row) => row.entity_id), ['E1', 'E2']);
  assert.equal(features[1].unknown_residues, 'X');
  assert.match(result.warnings.join(' '), /non-standard residue\(s\) X excluded/);

  const composition = table(result, 'Amino acid composition').rows;
  assert.equal(composition.length, 20);
  const compositionCount = composition.reduce((sum, row) => sum + row.count, 0);
  const featureCount = features.reduce(
    (sum, row) => sum + Object.entries(row).filter(([key]) => key.startsWith('aa_')).reduce((inner, [, value]) => inner + value, 0),
    0
  );
  assert.equal(compositionCount, featureCount);
  assert.ok(Math.abs(composition.reduce((sum, row) => sum + row.fraction, 0) - 1) < 0.01);

  const missing = table(result, 'Missing sequences').rows;
  assert.deepEqual(missing, [{ effector: 'Effector C', pathogen: 'Salmonella', reason: 'Missing sequence' }]);
});

test('fingerprint markup renders selectable cards with residue strips', () => {
  const result = sequenceResult();
  const features = table(result, 'Per-effector features');
  const escaped = {
    ...features,
    rows: features.rows.map((row, index) => (
      index === 0
        ? { ...row, entity_id: 'E&1', effector: '<Effector A>' }
        : row
    )),
  };

  const markup = buildFingerprintMarkup(escaped, 'E&1');

  assert.match(markup, /Per-effector fingerprints/);
  assert.equal(markup.match(/sa-fp-card(?: |")/g).length, 2);
  assert.equal(markup.match(/sa-fp-residue sa-fp-residue--/g).length, 40);
  assert.equal(markup.match(/sa-fp-residue-value/g).length, 40);
  assert.match(markup, /data-fingerprint-id="E&amp;1"/);
  assert.match(markup, /class="sa-fp-card sa-fp-card--tone-\d+ is-selected"/);
  assert.match(markup, /sa-fp-chip">Intracellular</);
  assert.match(markup, /&lt;Effector A&gt;/);
  assert.doesNotMatch(markup, /<Effector A>/);
  assert.doesNotMatch(markup, /<table|<details|View raw/);
});

test('summary tables render as profile, spectrum, and watchlist visuals', () => {
  const result = sequenceResult();
  const rows = featureRowsFromResult(result);

  const profile = buildGroupProfileMarkup(rows, 'phenotype');
  assert.match(profile, /Group averages/);
  assert.match(profile, /id="sa-profile-group"/);
  assert.equal(defaultProfileGroup(rows), 'phenotype');
  assert.equal(profile.match(/sa-profile-card sa-fp-card--tone-/g).length, 2);
  assert.match(profile, /23\.0/);
  assert.match(profile, /Extracellular/);

  const spectrum = buildCompositionSpectrumMarkup(rows, 'phenotype');
  assert.match(spectrum, /Amino acid spectrum/);
  assert.match(spectrum, /id="aa-spectrum-group"/);
  assert.equal(spectrum.match(/sa-spectrum-card sa-fp-card--tone-/g).length, 2);
  assert.equal(spectrum.match(/sa-aa-column sa-aa-column--/g).length, 40);
  assert.match(spectrum, /sa-aa-column--hydrophobic/);
  assert.match(spectrum, /sa-aa-spectrum-scroll/);
  assert.match(spectrum, /Intracellular/);
  assert.match(spectrum, /Extracellular/);

  const missing = buildMissingSequencesMarkup({
    rows: [
      { effector: 'CatB', pathogen: 'Bacillus anthracis', reason: 'Missing sequence' },
      { effector: 'VceA', pathogen: 'Brucella abortus', reason: 'Missing sequence' },
      { effector: 'VceC', pathogen: 'Brucella abortus', reason: 'Missing sequence' },
    ],
  });
  assert.match(missing, /Missing sequence watchlist/);
  assert.equal(missing.match(/sa-missing-card/g).length, 2);
  assert.match(missing, /Brucella abortus/);
  assert.match(missing, /VceC/);
  assert.doesNotMatch(profile + spectrum + missing, /<table|<details|View raw/);
});

test('curated sequences get multiple categorical average cards', () => {
  const raw = JSON.parse(readFileSync(new URL('../data/pathomap-dataset.json', import.meta.url), 'utf8'));
  const result = runDiscovery(raw).modules.find((module) => module.id === 'sequence-analysis');
  const rows = featureRowsFromResult(result);

  assert.equal(defaultProfileGroup(rows), 'type_class');
  const byClass = buildGroupProfileMarkup(rows, 'type_class');
  assert.ok(byClass.match(/sa-profile-card sa-fp-card--tone-/g).length >= 8);
  assert.match(byClass, /Surface Protein/);
  assert.match(byClass, /id="sa-profile-group"/);

  const byMechanism = buildGroupProfileMarkup(rows, 'mechanism_class');
  assert.ok(byMechanism.match(/sa-profile-card sa-fp-card--tone-/g).length >= 10);
  assert.match(byMechanism, /Membrane Disruption/);

  const spectrum = buildCompositionSpectrumMarkup(rows, 'type_class');
  assert.ok(spectrum.match(/sa-spectrum-card sa-fp-card--tone-/g).length >= 8);
  assert.equal(spectrum.match(/sa-aa-column sa-aa-column--/g).length >= 160, true);
  assert.match(spectrum, /id="aa-spectrum-group"/);
  assert.match(spectrum, /Surface Protein/);

  const cards = buildFingerprintMarkup({ rows }, '', 'type_class');
  assert.match(cards, /sa-fp-chip">Surface Protein</);
  assert.doesNotMatch(cards, /sa-fp-chip">Unlabelled</);
});

test('categorical group labels capitalise plain lowercase values', () => {
  const baseRows = featureRowsFromResult(sequenceResult());
  const rows = [baseRows[0], baseRows[1], { ...baseRows[0], entity_id: 'E3' }].map((row, index) => ({
    ...row,
    type_class: ['toxin', 'adhesin', 'enzyme'][index],
  }));

  const markup = buildGroupProfileMarkup(rows, 'type_class');
  assert.match(markup, /Toxin/);
  assert.match(markup, /Adhesin/);
  assert.match(markup, /Enzyme/);
  assert.doesNotMatch(markup, />toxin</);

  const cards = buildFingerprintMarkup({ rows }, '', 'type_class');
  assert.match(cards, /sa-fp-chip">Toxin</);
  assert.match(cards, /sa-fp-chip">Adhesin</);
  assert.match(cards, /sa-fp-chip">Enzyme</);
  assert.doesNotMatch(cards, /sa-fp-chip">Unlabelled</);
});

test('filters update every table, not just the per-effector table', () => {
  const result = sequenceResult();
  const filtered = filterResult(result, { phenotype: 'intracellular' });

  assert.deepEqual(table(filtered, 'Per-effector features').rows.map((row) => row.entity_id), ['E1']);
  assert.deepEqual(table(filtered, 'Distribution by phenotype').rows.map((row) => row.phenotype), ['intracellular']);
  assert.deepEqual(table(filtered, 'Missing sequences').rows, []);
  const composition = table(filtered, 'Amino acid composition').rows;
  assert.equal(composition.reduce((sum, row) => sum + row.count, 0), 23);
  assert.equal(table(result, 'Per-effector features').rows.length, 2, 'filters must not mutate the source result');
});

test('feature-matrix CSV and JSON export carry active filters and provenance', () => {
  const result = sequenceResult();
  const filters = { search: '', pathogen: 'Salmonella', phenotype: '' };
  const date = new Date('2026-01-02T03:04:05.000Z');

  const csv = featureMatrixCsv(result, filters, { origin: 'handoff', dataset }, date);
  assert.match(csv, /# source=pathomap-sequence-analysis/);
  assert.match(csv, /# generated_at=2026-01-02T03:04:05\.000Z/);
  assert.match(csv, /# origin=handoff/);
  assert.match(csv, /# filters=\{"search":"","pathogen":"Salmonella","phenotype":""\}/);
  assert.match(csv, /entity_id,effector,pathogen,phenotype,sequence_length/);
  assert.match(csv, /E1,Effector A,Salmonella,intracellular,23/);
  assert.doesNotMatch(csv, /E2,Effector B/);

  const report = buildReport(dataset, result, filters, 'handoff', date);
  assert.equal(report.meta.generated_at, date.toISOString());
  assert.equal(report.meta.origin, 'handoff');
  assert.equal(report.dataset.effectors_count, 3);
  assert.deepEqual(report.filters, filters);
  assert.equal(table(report.result, 'Per-effector features').rows.length, 1);
});

test('unavailable results show exact reasons and escaped detail markup', () => {
  const insufficient = runDiscovery({ effectors: [] }).modules.find((module) => module.id === 'sequence-analysis');
  assert.equal(unavailableMessage(insufficient), 'Insufficient data: Table "effectors" needs at least one row.');

  const failed = { status: 'failed', reasons: ['Bad <sequence>'] };
  assert.equal(unavailableMessage(failed), 'Analysis failed: Bad <sequence>');

  const markup = renderResultDetails({
    reasons: ['Bad <sequence>'],
    findings: ['Longest effector: <b>A</b>'],
    notes: [],
    warnings: [],
  });
  assert.match(markup, /data-result-details="reasons"/);
  assert.match(markup, /Bad &lt;sequence&gt;/);
  assert.match(markup, /Longest effector: &lt;b&gt;A&lt;\/b&gt;/);
  assert.doesNotMatch(markup, /<b>|<sequence>/);
  assert.doesNotMatch(markup, /data-result-details="notes"/);
});

test('chart helpers bin filtered features and expose selection data', () => {
  const result = sequenceResult();
  const filtered = filterResult(result, { pathogen: 'Salmonella' });
  const rows = featureRowsFromResult(filtered);

  assert.equal(rows.length, 1);

  const distribution = buildDistributionData(rows, 'sequence_length', 6);
  assert.equal(distribution.total, 1);
  assert.equal(distribution.bins.length, 6);
  assert.deepEqual(distribution.phenotypes, ['intracellular']);
  assert.equal(distribution.bins.filter((bin) => bin.count > 0).length, 1);
  assert.equal(distribution.mean, 23);
  assert.equal(distribution.median, 23);

  const scatter = buildScatterData(rows);
  assert.equal(scatter.points.length, 1);
  assert.equal(scatter.points[0].id, 'E1');
  assert.equal(scatter.points[0].phenotype, 'intracellular');
  assert.ok(scatter.xDomain.max > scatter.xDomain.min);
  assert.ok(scatter.yDomain.max > scatter.yDomain.min);

  const composition = buildCompositionData(rows);
  assert.equal(composition.total, 23);
  assert.equal(composition.residues.length, 20);
});

test('chart helpers return empty models without feature rows', () => {
  const distribution = buildDistributionData([], 'gravy_score');
  const scatter = buildScatterData([]);
  const composition = buildCompositionData([]);

  assert.equal(distribution.total, 0);
  assert.deepEqual(distribution.phenotypes, []);
  assert.equal(scatter.points.length, 0);
  assert.deepEqual(scatter.xDomain, { min: 0, max: 1 });
  assert.equal(composition.total, 0);
  assert.ok(composition.residues.every((residue) => residue.fraction === 0));
});
