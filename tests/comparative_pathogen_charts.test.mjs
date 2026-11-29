import test from 'node:test';
import assert from 'node:assert/strict';

import { moduleResult, moduleVisualsDataset } from './module-visuals-fixture.mjs';
import {
  buildComparativeChartModel,
  buildComparativeReport,
  filterComparativeResult,
} from '../js/pages/comparative-pathogen-view.js';
import {
  buildComparativeChartMarkup,
  createComparativeCharts,
} from '../js/views/comparative-pathogen-charts.js';

const result = () => moduleResult('comparative-pathogen-analysis');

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

test('comparative helpers filter repertoires and build similarity cells', () => {
  const current = result();
  const filtered = filterComparativeResult(current, { pathogen: 'Listeria monocytogenes' });
  const model = buildComparativeChartModel(current);

  assert.equal(filtered.tables[0].title, 'Shared and unique repertoire');
  assert.deepEqual(filtered.tables[0].rows.map((row) => row.pathogen), ['Listeria monocytogenes']);
  assert.equal(current.tables[1].rows.length > 1, true, 'filters must not mutate the source result');
  assert.equal(model.items.length, 12);
  assert.equal(model.similarity.cells.length, 100);
  assert.equal(model.clusters.length, 3);

  const report = buildComparativeReport(
    moduleVisualsDataset,
    current,
    { pathogen: 'Listeria monocytogenes' },
    new Date('2026-01-01T00:00:00.000Z')
  );
  assert.equal(report.meta.generated_at, '2026-01-01T00:00:00.000Z');
  assert.equal(report.dataset.pathogens_count, moduleVisualsDataset.pathogens.length);
  assert.equal(report.result.tables[0].rows.length, 1);
});

test('comparative chart markup is clickable, escaped, and descriptive only', () => {
  const current = result();
  const model = buildComparativeChartModel(current, buildComparativeChartModel(current).items[0].id);
  const markup = buildComparativeChartMarkup(model);

  assert.match(markup, /<svg class="module-chart-svg"/);
  assert.match(markup, /Repertoire by pathogen/);
  assert.match(markup, /Effector similarity/);
  assert.match(markup, /Descriptive clusters/);
  assert.match(markup, /Jaccard · 0 = no shared effectors, 1 = identical/);
  assert.match(markup, /data-chart-id="/);
  assert.doesNotMatch(markup, /NaN|undefined/);
  assert.doesNotMatch(markup, /fold.?change|volcano|log2|p-value/i);
});

test('comparative chart view selects pathogens and clears state', () => {
  const elements = Object.fromEntries(
    ['canvas', 'status', 'empty', 'legend', 'details', 'download'].map((key) => [key, makeElement()])
  );
  const selected = [];
  const charts = createComparativeCharts({
    canvas: elements.canvas,
    status: elements.status,
    empty: elements.empty,
    legend: elements.legend,
    details: elements.details,
    download: elements.download,
    onSelect: (id) => selected.push(id),
  });

  const current = result();
  const pathogen = buildComparativeChartModel(current).items[0].id;
  charts.render(current);
  assert.match(elements.canvas.innerHTML, /<svg class="module-chart-svg"/);
  assert.match(elements.status.textContent, /pathogen\(s\) · click a bar/);
  assert.equal(elements.empty.hidden, true);
  assert.equal(elements.download.disabled, false);

  elements.canvas.listeners.click({
    target: { closest: () => ({ getAttribute: () => pathogen }) },
  });
  assert.equal(charts.selectedId, pathogen);
  assert.deepEqual(selected, [pathogen]);
  assert.equal(elements.details.hidden, false);
  assert.match(elements.details.innerHTML, /Shared \/ unique/);

  charts.clearSelection();
  assert.equal(charts.selectedId, null);
  assert.equal(elements.details.hidden, true);

  charts.render(filterComparativeResult(current, { pathogen: 'no-such-pathogen' }));
  assert.match(elements.empty.innerHTML, /No pathogen repertoires match the current filters/);
  assert.equal(elements.download.disabled, true);

  charts.clear('Waiting for data');
  assert.match(elements.empty.innerHTML, /Waiting for data/);
});
