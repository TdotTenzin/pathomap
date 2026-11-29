import test from 'node:test';
import assert from 'node:assert/strict';

import { runDiscovery } from '../js/discovery/engine.js';
import {
  buildCompositionData,
  buildDistributionData,
  buildScatterData,
  featureRowsFromResult,
} from '../js/pages/sequence-analysis-view.js';
import { buildChartMarkup, createSequenceCharts, formatMetricValue } from '../js/views/sequence-charts.js';

const dataset = {
  effectors: [{
    entity_id: 'E1',
    effector_name: 'Effector <A>',
    pathogen_name: 'Salmonella',
    phenotype: 'intracellular',
    sequence: 'MKTAILVFVKRLREGYDCPHQNA',
  }],
};

test('chart markup is self-contained, clickable, and escaped', () => {
  const result = runDiscovery(dataset).modules.find((module) => module.id === 'sequence-analysis');
  const rows = featureRowsFromResult(result);
  const markup = buildChartMarkup({
    distribution: buildDistributionData(rows, 'sequence_length'),
    scatter: buildScatterData(rows),
    composition: buildCompositionData(rows),
    metric: { key: 'sequence_length', label: 'Length', shortLabel: 'Length', unit: 'aa' },
    selectedId: 'E1',
  });

  assert.match(markup, /<svg class="sa-chart-svg"/);
  assert.match(markup, /Distribution · Length/);
  assert.match(markup, /pI vs GRAVY/);
  assert.match(markup, /Amino acid composition/);
  assert.match(markup, /data-entity-id="E1"/);
  assert.match(markup, /Effector &lt;A&gt;/);
  assert.match(markup, /class="sa-chart-point is-selected"/);
  assert.doesNotMatch(markup, /<b>/);
  assert.doesNotMatch(markup, /<Effector/);
});

test('chart view renders filtered series, selection details, and empty state', () => {
  const result = runDiscovery(dataset).modules.find((module) => module.id === 'sequence-analysis');
  const makeElement = () => ({
    innerHTML: '',
    textContent: '',
    hidden: false,
    disabled: false,
    listeners: {},
    addEventListener(type, handler) { this.listeners[type] = handler; },
    querySelectorAll() { return []; },
    contains() { return true; },
    setAttribute() {},
    getAttribute() { return null; },
  });
  const elements = Object.fromEntries(
    ['canvas', 'status', 'empty', 'legend', 'details', 'metrics', 'download'].map((key) => [key, makeElement()])
  );
  const view = createSequenceCharts({
    canvas: elements.canvas,
    status: elements.status,
    empty: elements.empty,
    legend: elements.legend,
    details: elements.details,
    metrics: elements.metrics,
    download: elements.download,
  });

  view.render(result);
  assert.match(elements.canvas.innerHTML, /<svg class="sa-chart-svg"/);
  assert.match(elements.status.textContent, /1 sequence\(s\) · Length \(aa\)/);
  assert.equal(elements.empty.hidden, true);
  assert.equal(elements.details.hidden, true);
  assert.equal(elements.download.disabled, false);
  assert.match(elements.legend.innerHTML, /intracellular/);

  elements.canvas.listeners.click({
    target: { closest: () => ({ getAttribute: () => 'E1' }) },
  });
  assert.equal(elements.details.hidden, false);
  assert.match(elements.details.innerHTML, /Effector &lt;A&gt;/);
  assert.equal(view.selectedId, 'E1');

  view.setMetric('gravy_score');
  assert.match(elements.canvas.innerHTML, /Distribution · GRAVY hydropathy/);

  view.clear('Waiting for data');
  assert.equal(elements.canvas.innerHTML, '');
  assert.equal(elements.download.disabled, true);
  assert.equal(elements.empty.hidden, false);
});

test('metric value formatting matches the chart units', () => {
  assert.equal(formatMetricValue(12345, 'molecular_weight_da'), '12.3 kDa');
  assert.equal(formatMetricValue(23, 'sequence_length'), '23 aa');
  assert.equal(formatMetricValue(7.126, 'isoelectric_point'), '7.13');
  assert.equal(formatMetricValue(-0.12345, 'gravy_score'), '-0.123');
  assert.equal(formatMetricValue(null, 'gravy_score'), '—');
});
