import test from 'node:test';
import assert from 'node:assert/strict';

import { queueDatasetForModule } from '../js/discovery/dataset-handoff.js';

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
  'pa-search', 'pa-pathway', 'pa-reset', 'pa-stats-status',
  'pa-chart-source', 'pa-chart-status', 'pa-chart-canvas', 'pa-chart-empty',
  'pa-chart-legend', 'pa-chart-details', 'pa-view-tabs',
  'pa-download-chart-svg', 'pa-table-source', 'pa-table-status', 'pa-table-empty',
  'pa-tables-content', 'pa-download',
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
  createElementNS: (_namespace, tag) => makeElement(tag),
  body: makeElement('body'),
};
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });

test('pathway page renders charts and switches annotation views', async () => {
  queueDatasetForModule({
    host_proteins: [
      {
        entity_id: 'H1',
        protein_name: 'Protein A',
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
  });

  await import('../js/pages/pathway-analysis.js');

  assert.match(elements.get('pa-view-tabs').innerHTML, /data-pa-view="broad"/);
  assert.match(elements.get('pa-view-tabs').innerHTML, /data-pa-view="detailed"/);
  assert.match(elements.get('pa-chart-status').textContent, /2 pathway\(s\) · Broad categories/);
  assert.match(elements.get('pa-chart-canvas').innerHTML, /data-pathway="Endocytosis"/);
  const visuals = elements.get('pa-tables-content').innerHTML;
  assert.match(visuals, /Annotation coverage/);
  assert.match(visuals, /Pathway membership/);
  assert.match(visuals, /Unmapped gap strip/);
  assert.match(visuals, /Broad pathways represented/);
  assert.match(visuals, /class="pa-coverage-ring"/);
  assert.match(visuals, /class="pa-membership-tile"/);
  assert.doesNotMatch(visuals, /<table\b/i);
  assert.equal(elements.get('pa-download-chart-svg').disabled, false);

  elements.get('pa-chart-canvas').listeners.click({
    target: { closest: () => ({ getAttribute: () => 'Endocytosis' }) },
  });
  assert.equal(elements.get('pa-pathway').value, 'Endocytosis');
  assert.match(elements.get('pa-chart-details').innerHTML, /Endocytosis/);

  elements.get('pa-view-tabs').listeners.click({
    target: { closest: () => ({ getAttribute: () => 'detailed' }) },
  });
  assert.match(elements.get('pa-chart-status').textContent, /Detailed annotations/);
  const detailedVisuals = elements.get('pa-tables-content').innerHTML;
  assert.match(detailedVisuals, /Pathway membership/);
  assert.match(detailedVisuals, /Detailed pathways represented/);
  assert.match(detailedVisuals, /class="pa-membership-tile"/);
  assert.doesNotMatch(detailedVisuals, /<table\b/i);
  assert.equal(elements.get('pa-pathway').value, '');
});
