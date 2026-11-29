import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { queueDatasetForModule } from '../js/discovery/dataset-handoff.js';
import { moduleResult, moduleVisualsDataset } from './module-visuals-fixture.mjs';
import {
  buildNetworkChartModel,
  buildProteinNetworkVisualMarkup,
} from '../js/pages/protein-network-view.js';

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
  'pna-search', 'pna-node-type', 'pna-reset', 'pna-stats-status',
  'pna-chart-source', 'pna-chart-status', 'pna-chart-canvas', 'pna-chart-empty',
  'pna-chart-legend', 'pna-chart-details', 'pna-download-chart-svg',
  'pna-table-source', 'pna-table-status', 'pna-table-empty', 'pna-tables-content', 'pna-download',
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

test('protein network page renders charts and syncs selection with filters', async () => {
  queueDatasetForModule(moduleVisualsDataset);
  await import('../js/pages/protein-network-analysis.js');

  assert.match(elements.get('pna-chart-source').textContent, /interaction\(s\)/);
  assert.match(elements.get('pna-chart-status').textContent, /node\(s\) · ranked by degree/);
  assert.match(elements.get('pna-chart-canvas').innerHTML, /<svg class="module-chart-svg"/);
  assert.equal(elements.get('pna-download-chart-svg').disabled, false);

  const nodeId = buildNetworkChartModel(moduleResult('protein-network-analysis')).items[0].id;
  elements.get('pna-chart-canvas').listeners.click({
    target: { closest: () => ({ getAttribute: () => nodeId }) },
  });
  assert.equal(elements.get('pna-search').value, nodeId);
  assert.match(elements.get('pna-chart-details').innerHTML, /Betweenness/);

  const visual = elements.get('pna-tables-content').innerHTML;
  assert.match(visual, /class="pna-island-map"/);
  assert.match(visual, /class="pna-island-grid"/);
  assert.match(visual, /class="pna-island"/);
  assert.match(visual, /class="pna-island-label"/);
  assert.match(visual, /class="pna-orbit-ring/);
  assert.match(visual, /class="pna-island-legend"/);
  assert.match(visual, /Component islands/);
  assert.doesNotMatch(visual, /<table\b/i);

  elements.get('pna-reset').listeners.click();
  assert.equal(elements.get('pna-search').value, '');
  assert.equal(elements.get('pna-chart-details').hidden, true);

  elements.get('pna-node-type').listeners.change({ target: { value: 'no-such-type' } });
  assert.equal(elements.get('pna-table-empty').hidden, false);
  assert.equal(elements.get('pna-chart-empty').hidden, false);
  assert.equal(elements.get('pna-download-chart-svg').disabled, true);
  assert.equal(elements.get('pna-tables-content').innerHTML, '');
});

test('protein network page loads its page-specific visual stylesheet after utilities', () => {
  const html = readFileSync(new URL('../pages/protein-network-analysis.html', import.meta.url), 'utf8');
  const utilities = html.indexOf('../css/utilities.css');
  const visuals = html.indexOf('../css/protein-network-visuals.css');

  assert.ok(utilities > -1, 'utilities.css link is missing');
  assert.ok(visuals > utilities, 'protein-network-visuals.css must load after utilities.css');
});

test('component island markup escapes injected text and stays table-free', () => {
  const hostileName = '<img src=x onerror="alert(1)">';
  const markup = buildProteinNetworkVisualMarkup({
    tables: [{
      title: 'Node attributes',
      rows: [{
        node: hostileName,
        type: '<script>host</script>',
        degree: 2,
        betweenness: 0.1,
        closeness: 0.2,
        component: 1,
      }],
    }],
  });

  assert.match(markup, /class="pna-island-map"/);
  assert.match(markup, /class="pna-island"/);
  assert.match(markup, /class="pna-orbit-ring/);
  assert.match(markup, /--island-diameter:/);
  assert.match(markup, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.match(markup, /&lt;script&gt;host&lt;\/script&gt;/);
  assert.doesNotMatch(markup, /<table\b/i);
  assert.doesNotMatch(markup, /NaN|undefined/);
});
