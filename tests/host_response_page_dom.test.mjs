import test from 'node:test';
import assert from 'node:assert/strict';

import { queueDatasetForModule } from '../js/discovery/dataset-handoff.js';
import { moduleResult, moduleVisualsDataset } from './module-visuals-fixture.mjs';
import { buildHostResponseChartModel, buildHostResponseVisualMarkup } from '../js/pages/host-response-view.js';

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
  'hra-search', 'hra-process', 'hra-reset', 'hra-stats-status',
  'hra-chart-source', 'hra-chart-status', 'hra-chart-canvas', 'hra-chart-empty',
  'hra-chart-legend', 'hra-chart-details', 'hra-download-chart-svg',
  'hra-table-source', 'hra-table-status', 'hra-table-empty', 'hra-tables-content', 'hra-download',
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

test('host response page renders charts and syncs process selection with filters', async () => {
  queueDatasetForModule(moduleVisualsDataset);
  await import('../js/pages/host-response-analysis.js');

  assert.match(elements.get('hra-chart-source').textContent, /interaction\(s\)/);
  assert.match(elements.get('hra-chart-status').textContent, /process\(es\) · ranked by annotated proteins/);
  assert.match(elements.get('hra-chart-canvas').innerHTML, /<svg class="module-chart-svg"/);
  assert.equal(elements.get('hra-download-chart-svg').disabled, false);

  const process = buildHostResponseChartModel(moduleResult('host-response-analysis')).items[0].id;
  elements.get('hra-chart-canvas').listeners.click({
    target: { closest: () => ({ getAttribute: () => process }) },
  });
  assert.equal(elements.get('hra-process').value, process);
  assert.match(elements.get('hra-chart-details').innerHTML, /Evidence classes/);

  const visuals = elements.get('hra-tables-content').innerHTML;
  assert.match(visuals, /Affected processes/);
  assert.match(visuals, /Mechanism distribution/);
  assert.match(visuals, /Cross-pathogen process presence/);
  assert.match(visuals, /class="hra-ribbon-board" data-hra-group="mechanism"/);
  assert.match(visuals, /data-hra-group-select/);
  assert.match(visuals, /class="hra-ribbon-row"/);
  assert.match(visuals, /class="hra-evidence-tick"/);
  assert.match(visuals, /class="hra-presence-dot is-(present|absent)"/);
  assert.doesNotMatch(visuals, /<table\b/i);

  elements.get('hra-tables-content').listeners.change({
    target: { closest: () => ({ value: 'evidence' }) },
  });
  assert.match(elements.get('hra-tables-content').innerHTML, /data-hra-group="evidence"/);

  elements.get('hra-reset').listeners.click();
  assert.equal(elements.get('hra-process').value, '');
  assert.equal(elements.get('hra-chart-details').hidden, true);

  elements.get('hra-process').listeners.change({ target: { value: 'no-such-process' } });
  assert.equal(elements.get('hra-table-empty').hidden, false);
  assert.equal(elements.get('hra-chart-empty').hidden, false);
  assert.equal(elements.get('hra-download-chart-svg').disabled, true);
});

test('host response ribbon markup groups by every selector and escapes labels', () => {
  const source = moduleResult('host-response-analysis');
  const result = {
    ...source,
    tables: source.tables.map((table, index) => index === 0
      ? {
        ...table,
        rows: table.rows.slice(0, 3).map((row) => ({ ...row, process: `<script>alert(1)</script>${row.process}` })),
      }
      : table),
  };

  const markup = ['mechanism', 'evidence', 'pathogen'].map((groupBy) => (
    buildHostResponseVisualMarkup(result, { groupBy })
  ));

  assert.match(markup[0], /data-hra-group="mechanism"/);
  assert.match(markup[0], /<option value="mechanism" selected>mechanism<\/option>/);
  assert.match(markup[1], /data-hra-group="evidence"/);
  assert.match(markup[1], /<option value="evidence" selected>evidence class<\/option>/);
  assert.match(markup[2], /data-hra-group="pathogen"/);
  assert.match(markup[2], /<option value="pathogen" selected>pathogen<\/option>/);
  assert.match(markup[0], /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(markup[0], /<script>/i);
  markup.forEach((visual) => assert.doesNotMatch(visual, /<table\b/i));
});
