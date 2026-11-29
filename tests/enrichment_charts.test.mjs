import test from 'node:test';
import assert from 'node:assert/strict';

import { enrichmentResult } from './enrichment-fixture.mjs';
import {
  buildContingencyData,
  buildRankedQData,
  buildTermSizeData,
  filterEnrichmentResult,
} from '../js/pages/functional-enrichment-view.js';
import { buildEnrichmentChartMarkup, createEnrichmentCharts } from '../js/views/enrichment-charts.js';

const colors = {
  text: '#1e293b',
  muted: '#64748b',
  border: '#e2e8f0',
  card: '#ffffff',
  alt: '#f4f7fb',
  accent: '#2563eb',
  secondary: '#0f766e',
};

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

test('enrichment chart markup is clickable, escaped, and free of invented effect axes', () => {
  const result = enrichmentResult();
  const rows = result.tables[0].rows;
  const markup = buildEnrichmentChartMarkup({
    ranked: buildRankedQData(result),
    contingency: buildContingencyData(result, rows[0]),
    sizes: buildTermSizeData(result),
    selectedPathway: 'Focus',
  }, colors);

  assert.match(markup, /<svg class="fe-chart-svg"/);
  assert.match(markup, /Ranked q-values/);
  assert.match(markup, /FDR 0\.05/);
  assert.match(markup, /data-pathway="Focus"/);
  assert.match(markup, /class="fe-chart-dot is-selected"/);
  assert.match(markup, /Expected overlap under upload universe: 0\.9/);
  assert.match(markup, /Term sizes/);
  assert.match(markup, /larger ≠ more important/);
  assert.doesNotMatch(markup, /NaN|undefined/);
  assert.doesNotMatch(markup, /log2|fold.?change|volcano/i);
});

test('chart view renders, selects terms, and clears state', () => {
  const elements = Object.fromEntries(
    ['canvas', 'status', 'empty', 'legend', 'details', 'download'].map((key) => [key, makeElement()])
  );
  const selections = [];
  const charts = createEnrichmentCharts({
    canvas: elements.canvas,
    status: elements.status,
    empty: elements.empty,
    legend: elements.legend,
    details: elements.details,
    download: elements.download,
    onSelect: (pathway) => selections.push(pathway),
  });

  charts.render(enrichmentResult());
  assert.match(elements.canvas.innerHTML, /<svg class="fe-chart-svg"/);
  assert.match(elements.status.textContent, /4 term\(s\) · ranked by q-value/);
  assert.equal(elements.empty.hidden, true);
  assert.equal(elements.details.hidden, true);
  assert.equal(elements.download.disabled, false);
  assert.match(elements.legend.innerHTML, /Dot size = overlap k/);

  elements.canvas.listeners.click({
    target: { closest: () => ({ getAttribute: () => 'Focus' }) },
  });
  assert.equal(charts.selectedPathway, 'Focus');
  assert.deepEqual(selections, ['Focus']);
  assert.equal(elements.details.hidden, false);
  assert.match(elements.details.innerHTML, /Focus/);
  assert.match(elements.details.innerHTML, /Protein &lt;A&gt;/);
  assert.match(elements.canvas.innerHTML, /Expected overlap under upload universe: 0\.9/);

  charts.clearSelection();
  assert.equal(charts.selectedPathway, null);
  assert.equal(elements.details.hidden, true);

  charts.render(filterEnrichmentResult(enrichmentResult(), { pathway: 'Missing pathway' }));
  assert.match(elements.empty.innerHTML, /No enrichment results match the current filters/);
  assert.equal(elements.download.disabled, true);
  assert.equal(elements.canvas.innerHTML, '');

  charts.clear('Waiting for data');
  assert.equal(elements.canvas.innerHTML, '');
  assert.equal(elements.download.disabled, true);
  assert.match(elements.empty.innerHTML, /Waiting for data/);
});
