import test from 'node:test';
import assert from 'node:assert/strict';

import { queueDatasetForModule } from '../js/discovery/dataset-handoff.js';
import { moduleResult, moduleVisualsDataset } from './module-visuals-fixture.mjs';
import {
  buildComparativeChartModel,
  buildComparativeVisualMarkup,
} from '../js/pages/comparative-pathogen-view.js';

function escapeStub(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function makeElement(id = '') {
  let text = '';
  return {
    id,
    get textContent() { return text; },
    set textContent(value) {
      text = String(value ?? '');
      this.innerHTML = escapeStub(text);
    },
    innerHTML: '',
    hidden: false,
    disabled: false,
    value: '',
    children: [],
    listeners: {},
    addEventListener(type, handler) { this.listeners[type] = handler; },
    appendChild(child) { this.children.push(child); return child; },
    replaceChildren(...children) { this.children = children; },
    get options() { return this.children; },
    contains() { return true; },
    focus() {},
  };
}

const ids = [
  'cpa-search', 'cpa-pathogen', 'cpa-reset', 'cpa-stats-status',
  'cpa-chart-source', 'cpa-chart-status', 'cpa-chart-canvas', 'cpa-chart-empty',
  'cpa-chart-legend', 'cpa-chart-details', 'cpa-download-chart-svg',
  'cpa-table-source', 'cpa-table-status', 'cpa-table-empty', 'cpa-tables-content', 'cpa-download',
];
const elements = new Map(ids.map((id) => [id, makeElement(id)]));
const memory = new Map();

globalThis.localStorage = {
  getItem: (key) => memory.get(key) ?? null,
  setItem: (key, value) => memory.set(key, value),
};
globalThis.sessionStorage = {
  getItem: (key) => memory.get(key) ?? null,
  setItem: (key, value) => memory.set(key, value),
  removeItem: (key) => memory.delete(key),
};
globalThis.document = {
  documentElement: makeElement('html'),
  getElementById: (id) => elements.get(id) ?? null,
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: (tag) => makeElement(tag),
  body: makeElement('body'),
};
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });

test('comparative page renders charts and syncs pathogen selection with filters', async () => {
  queueDatasetForModule(moduleVisualsDataset);
  await import('../js/pages/comparative-pathogen-analysis.js');

  assert.match(elements.get('cpa-chart-source').textContent, /pathogen\(s\)/);
  assert.match(elements.get('cpa-chart-status').textContent, /pathogen\(s\) · click a bar/);
  assert.match(elements.get('cpa-chart-canvas').innerHTML, /<svg class="module-chart-svg"/);
  assert.equal(elements.get('cpa-download-chart-svg').disabled, false);

  const pathogen = buildComparativeChartModel(moduleResult('comparative-pathogen-analysis')).items[0].id;
  elements.get('cpa-chart-canvas').listeners.click({
    target: { closest: () => ({ getAttribute: () => pathogen }) },
  });
  assert.equal(elements.get('cpa-pathogen').value, pathogen);
  assert.match(elements.get('cpa-chart-details').innerHTML, /Shared \/ unique/);

  const visualHtml = elements.get('cpa-tables-content').innerHTML;
  assert.match(visualHtml, /cpa-repertoire-visual/);
  assert.match(visualHtml, /cpa-constellation/);
  assert.match(visualHtml, /data-chart-id=/);
  assert.match(visualHtml, /Effector similarity \(Jaccard\)/);
  assert.match(visualHtml, /cpa-similarity-link/);
  assert.match(visualHtml, /Descriptive clusters/);
  assert.match(visualHtml, /cpa-cluster-node/);
  assert.doesNotMatch(visualHtml, /<table\b/i);
  assert.doesNotMatch(visualHtml, /cpa-table-/);
  assert.match(elements.get('cpa-table-status').textContent, /Repertoire ledger/);

  const standalone = buildComparativeVisualMarkup(moduleResult('comparative-pathogen-analysis'));
  assert.match(standalone, /cpa-ledger-hit/);
  assert.match(standalone, /Other pathogens/);
  assert.doesNotMatch(standalone, /<table\b/i);

  elements.get('cpa-reset').listeners.click();
  assert.equal(elements.get('cpa-pathogen').value, '');
  assert.equal(elements.get('cpa-chart-details').hidden, true);

  const ledgerPathogen = buildComparativeChartModel(moduleResult('comparative-pathogen-analysis')).items[1].id;
  elements.get('cpa-tables-content').listeners.click({
    target: { closest: () => ({ getAttribute: () => ledgerPathogen }) },
  });
  assert.equal(elements.get('cpa-pathogen').value, ledgerPathogen);
  assert.match(elements.get('cpa-tables-content').innerHTML, /is-selected/);

  elements.get('cpa-tables-content').listeners.click({
    target: { closest: () => ({ getAttribute: () => ledgerPathogen }) },
  });
  assert.equal(elements.get('cpa-pathogen').value, '');

  elements.get('cpa-pathogen').listeners.change({ target: { value: 'no-such-pathogen' } });
  assert.equal(elements.get('cpa-table-empty').hidden, false);
  assert.equal(elements.get('cpa-chart-empty').hidden, false);
  assert.equal(elements.get('cpa-download-chart-svg').disabled, true);
});
