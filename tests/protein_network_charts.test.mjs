import test from 'node:test';
import assert from 'node:assert/strict';

import { moduleResult, moduleVisualsDataset } from './module-visuals-fixture.mjs';
import {
  buildNetworkChartModel,
  buildNetworkReport,
  filterProteinNetworkResult,
} from '../js/pages/protein-network-view.js';
import {
  buildProteinNetworkChartMarkup,
  createProteinNetworkCharts,
} from '../js/views/protein-network-charts.js';

const result = () => moduleResult('protein-network-analysis');

function makeElement() {
  return {
    innerHTML: '',
    textContent: '',
    hidden: false,
    disabled: false,
    listeners: {},
    addEventListener(type, handler) { this.listeners[type] = handler; },
    contains() { return true; },
  };
}

test('protein network helpers filter nodes and build faithful chart data', () => {
  const current = result();
  const filtered = filterProteinNetworkResult(current, { nodeType: 'pathogen' });
  const model = buildNetworkChartModel(current);

  assert.ok(filtered.tables[0].rows.length > 0);
  assert.ok(filtered.tables[0].rows.every((row) => row.type === 'pathogen'));
  assert.ok(current.tables[0].rows.some((row) => row.type !== 'pathogen'));
  assert.equal(model.items.length, 10);
  assert.equal(model.items[0].degree, 7);
  assert.ok(model.histogram.total > 0);
  assert.ok(model.components.length > 0);
  assert.ok(model.types.length > 0);

  const report = buildNetworkReport(
    moduleVisualsDataset,
    current,
    { search: 'Actin' },
    new Date('2026-01-01T00:00:00.000Z')
  );
  assert.equal(report.meta.generated_at, '2026-01-01T00:00:00.000Z');
  assert.deepEqual(report.meta.filters, { search: 'Actin' });
  assert.ok(report.result.tables[0].rows.length > 0);
});

test('protein network chart markup is clickable, escaped, and graph-only', () => {
  const current = result();
  const model = buildNetworkChartModel(current, buildNetworkChartModel(current).items[0].id);
  const markup = buildProteinNetworkChartMarkup(model);

  assert.match(markup, /<svg class="module-chart-svg"/);
  assert.match(markup, /Hubs by degree/);
  assert.match(markup, /Degree distribution/);
  assert.match(markup, /Connected components/);
  assert.match(markup, /data-chart-id="Actin, cytoplasmic 1"/);
  assert.match(markup, /class="module-chart-point is-selected"/);
  assert.match(markup, /Centrality is graph structure, not biological importance/);
  assert.doesNotMatch(markup, /NaN|undefined/);
  assert.doesNotMatch(markup, /fold.?change|volcano|log2/i);
});

test('protein network chart view selects nodes and clears state', () => {
  const elements = Object.fromEntries(
    ['canvas', 'status', 'empty', 'legend', 'details', 'download'].map((key) => [key, makeElement()])
  );
  const selected = [];
  const charts = createProteinNetworkCharts({
    canvas: elements.canvas,
    status: elements.status,
    empty: elements.empty,
    legend: elements.legend,
    details: elements.details,
    download: elements.download,
    onSelect: (id) => selected.push(id),
  });

  const current = result();
  const nodeId = buildNetworkChartModel(current).items[0].id;
  charts.render(current);
  assert.match(elements.canvas.innerHTML, /<svg class="module-chart-svg"/);
  assert.match(elements.status.textContent, /node\(s\) · ranked by degree/);
  assert.equal(elements.empty.hidden, true);
  assert.equal(elements.details.hidden, true);
  assert.equal(elements.download.disabled, false);

  elements.canvas.listeners.click({
    target: { closest: () => ({ getAttribute: () => nodeId }) },
  });
  assert.equal(charts.selectedId, nodeId);
  assert.deepEqual(selected, [nodeId]);
  assert.equal(elements.details.hidden, false);
  assert.match(elements.details.innerHTML, /Betweenness/);

  charts.clearSelection();
  assert.equal(charts.selectedId, null);
  assert.equal(elements.details.hidden, true);

  charts.render(filterProteinNetworkResult(current, { search: 'no-such-node' }));
  assert.match(elements.empty.innerHTML, /No network nodes match the current filters/);
  assert.equal(elements.download.disabled, true);
  assert.equal(elements.canvas.innerHTML, '');

  charts.clear('Waiting for data');
  assert.match(elements.empty.innerHTML, /Waiting for data/);
});
