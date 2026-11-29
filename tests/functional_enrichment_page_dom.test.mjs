import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { queueDatasetForModule } from '../js/discovery/dataset-handoff.js';
import { enrichmentDataset } from './enrichment-fixture.mjs';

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
    className: '',
    children: [],
    listeners: {},
    attributes: {},
    addEventListener(type, handler) { this.listeners[type] = handler; },
    appendChild(child) { this.children.push(child); return child; },
    replaceChildren(...children) { this.children = children; },
    querySelectorAll() { return []; },
    contains() { return true; },
    closest() { return null; },
    get options() { return this.children; },
    focus() {},
    setAttribute(name, value) { this.attributes[name] = String(value); },
    removeAttribute(name) { delete this.attributes[name]; },
    getAttribute(name) { return this.attributes[name] ?? null; },
  };
}

const ids = [
  'fe-search', 'fe-pathway', 'fe-significant', 'fe-reset', 'fe-stats-status',
  'fe-chart-source', 'fe-chart-status', 'fe-chart-canvas', 'fe-chart-empty',
  'fe-chart-legend', 'fe-chart-details', 'fe-download-chart-svg',
  'fe-table-source', 'fe-table-status', 'fe-table-empty', 'fe-tables-content', 'fe-download',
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

test('enrichment page renders charts and synced filters', async () => {
  queueDatasetForModule(enrichmentDataset);

  await import('../js/pages/functional-enrichment.js');

  const html = readFileSync(new URL('../pages/functional-enrichment.html', import.meta.url), 'utf8');
  assert.ok(html.indexOf('../css/enrichment-visuals.css') > html.indexOf('../css/utilities.css'));

  assert.match(elements.get('fe-chart-source').textContent, /Upload-only background/);
  assert.match(elements.get('fe-chart-status').textContent, /4 term\(s\) · ranked by q-value/);
  assert.match(elements.get('fe-chart-canvas').innerHTML, /data-pathway="Focus"/);
  const visual = elements.get('fe-tables-content').innerHTML;
  assert.match(visual, /<section class="fe-ladder-section">/);
  assert.match(visual, /<h4>Enrichment results<\/h4>/);
  assert.match(visual, /<span class="fe-ladder-drawer-title">Significant<\/span>/);
  assert.match(visual, /<span class="fe-ladder-drawer-title">Tested<\/span>/);
  assert.match(visual, /fe-ladder-cutoff-label">FDR ≤ 0\.05/);
  assert.match(visual, /class="fe-ladder-axis-plot"/);
  assert.match(visual, /class="fe-ladder-track">\s*<span class="fe-ladder-cutoff"/);
  assert.match(visual, /Protein &lt;A&gt;/);
  assert.doesNotMatch(visual, /<table|<th\b|<td\b/);
  assert.equal(elements.get('fe-download-chart-svg').disabled, false);

  elements.get('fe-chart-canvas').listeners.click({
    target: { closest: () => ({ getAttribute: () => 'Focus' }) },
  });
  assert.equal(elements.get('fe-pathway').value, 'Focus');
  assert.match(elements.get('fe-chart-details').innerHTML, /Focus/);
  const selectedVisual = elements.get('fe-tables-content').innerHTML;
  assert.match(selectedVisual, /data-pathway="Focus"/);
  assert.match(selectedVisual, /1 term\(s\) · q ≤ 0\.05/);
  assert.doesNotMatch(selectedVisual, /<table|<th\b|<td\b/);

  elements.get('fe-reset').listeners.click();
  assert.equal(elements.get('fe-pathway').value, '');
  assert.equal(elements.get('fe-chart-details').hidden, true);
  assert.match(elements.get('fe-chart-status').textContent, /4 term\(s\)/);

  elements.get('fe-significant').listeners.change({ target: { value: 'yes' } });
  assert.match(elements.get('fe-chart-status').textContent, /1 term\(s\)/);
  assert.equal(elements.get('fe-table-empty').hidden, true);
  const significantVisual = elements.get('fe-tables-content').innerHTML;
  assert.match(significantVisual, /data-pathway="Focus"/);
  assert.match(significantVisual, /0 term\(s\) · q &gt; 0\.05/);
  assert.match(significantVisual, /No terms in this group\./);
  assert.doesNotMatch(significantVisual.slice(significantVisual.indexOf('>Tested</span>')), /fe-ladder-cutoff/);
  assert.doesNotMatch(significantVisual, /<table|<th\b|<td\b/);

  elements.get('fe-pathway').listeners.change({ target: { value: 'Rare' } });
  assert.equal(elements.get('fe-table-empty').hidden, false);
  assert.equal(elements.get('fe-chart-empty').hidden, false);
  assert.equal(elements.get('fe-download-chart-svg').disabled, true);
  assert.doesNotMatch(elements.get('fe-tables-content').innerHTML, /<table|<th\b|<td\b/);
});
