import test from 'node:test';
import assert from 'node:assert/strict';

import { runDiscovery } from '../js/discovery/engine.js';
import {
  buildCoverageData,
  buildPathwayBarData,
  buildPathwayDistributionData,
  selectPathwayView,
} from '../js/pages/pathway-analysis-view.js';
import { buildPathwayChartMarkup, createPathwayCharts } from '../js/views/pathway-charts.js';

const dataset = {
  host_proteins: [
    {
      entity_id: 'H1',
      protein_name: 'Protein <A>',
      uniprot_id: 'P1',
      pathways: ['Endocytosis'],
      pathways_detailed: ['Clathrin-mediated endocytosis'],
    },
    {
      entity_id: 'H2',
      protein_name: 'Protein B',
      uniprot_id: 'P2',
      pathways: ['Endocytosis', 'Signalling'],
      pathways_detailed: ['MAPK cascade'],
    },
  ],
};

const module = () => runDiscovery(dataset).modules.find((item) => item.id === 'pathway-analysis');
const view = () => selectPathwayView(module(), 'broad');

test('pathway chart markup is clickable, self-contained, and escaped', () => {
  const current = view();
  const markup = buildPathwayChartMarkup({
    bars: buildPathwayBarData(current),
    coverage: buildCoverageData(current),
    distribution: buildPathwayDistributionData(current),
    selectedPathway: 'Endocytosis',
    viewLabel: 'Broad categories',
  });

  assert.match(markup, /<svg class="pa-chart-svg"/);
  assert.match(markup, /Represented pathways/);
  assert.match(markup, /Annotation coverage/);
  assert.match(markup, /Pathway size/);
  assert.match(markup, /data-pathway="Endocytosis"/);
  assert.match(markup, /class="pa-chart-bar is-selected"/);
  assert.match(markup, /Protein &lt;A&gt;/);
  assert.doesNotMatch(markup, /<A>/);
});

test('chart view renders, selects pathways, and clears state', () => {
  const makeElement = () => ({
    innerHTML: '',
    textContent: '',
    hidden: false,
    disabled: false,
    listeners: {},
    addEventListener(type, handler) { this.listeners[type] = handler; },
    contains() { return true; },
    setAttribute() {},
    getAttribute() { return null; },
  });
  const elements = Object.fromEntries(
    ['canvas', 'status', 'empty', 'legend', 'details', 'download'].map((key) => [key, makeElement()])
  );
  const selections = [];
  const charts = createPathwayCharts({
    canvas: elements.canvas,
    status: elements.status,
    empty: elements.empty,
    legend: elements.legend,
    details: elements.details,
    download: elements.download,
    onSelect: (pathway) => selections.push(pathway),
  });

  charts.render(view(), { hostProteinCount: 2 });
  assert.match(elements.canvas.innerHTML, /<svg class="pa-chart-svg"/);
  assert.match(elements.status.textContent, /2 pathway\(s\) · Broad categories/);
  assert.equal(elements.empty.hidden, true);
  assert.equal(elements.details.hidden, true);
  assert.equal(elements.download.disabled, false);

  elements.canvas.listeners.click({
    target: { closest: () => ({ getAttribute: () => 'Endocytosis' }) },
  });
  assert.equal(charts.selectedPathway, 'Endocytosis');
  assert.deepEqual(selections, ['Endocytosis']);
  assert.equal(elements.details.hidden, false);
  assert.match(elements.details.innerHTML, /Endocytosis/);

  charts.clearSelection();
  assert.equal(charts.selectedPathway, null);
  assert.equal(elements.details.hidden, true);

  charts.clear('Waiting for data');
  assert.equal(elements.canvas.innerHTML, '');
  assert.equal(elements.download.disabled, true);
  assert.equal(elements.empty.hidden, false);
});
