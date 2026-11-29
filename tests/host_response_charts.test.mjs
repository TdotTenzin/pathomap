import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

import { moduleResult, moduleVisualsDataset } from './module-visuals-fixture.mjs';
import { ingestText } from '../js/discovery/ingest.js';
import { runDiscovery } from '../js/discovery/engine.js';
import {
  PROCESS_TITLE,
  PRESENCE_TITLE,
  buildHostResponseChartModel,
  buildHostResponseReport,
  filterHostResponseResult,
} from '../js/pages/host-response-view.js';
import {
  buildHostResponseChartMarkup,
  createHostResponseCharts,
} from '../js/views/host-response-charts.js';

const result = () => moduleResult('host-response-analysis');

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

test('host response helpers filter processes and build annotation data', () => {
  const current = result();
  const filtered = filterHostResponseResult(current, { process: 'Neutrophil degranulation' });
  const model = buildHostResponseChartModel(current);

  assert.deepEqual(filtered.tables[0].rows.map((row) => row.process), ['Neutrophil degranulation']);
  assert.ok(current.tables[0].rows.length > 1, 'filters must not mutate the source result');
  assert.equal(model.items.length, 12);
  assert.equal(model.items[0].proteins, 6);
  assert.ok(model.mechanisms.length > 0);
  assert.equal(model.presence.pathogens.length > 0, true);
  assert.ok(model.presence.items.length > 0);

  const report = buildHostResponseReport(
    moduleVisualsDataset,
    current,
    { process: 'Neutrophil degranulation' },
    new Date('2026-01-01T00:00:00.000Z')
  );
  assert.equal(report.meta.generated_at, '2026-01-01T00:00:00.000Z');
  assert.equal(report.result.tables[0].rows.length, 1);
});

test('host response chart markup is clickable, escaped, and annotation-only', () => {
  const current = result();
  const model = buildHostResponseChartModel(current, buildHostResponseChartModel(current).items[0].id);
  const markup = buildHostResponseChartMarkup(model);

  assert.match(markup, /<svg class="module-chart-svg"/);
  assert.match(markup, /Processes by protein count/);
  assert.match(markup, /Mechanism distribution/);
  assert.match(markup, /Annotated presence/);
  assert.match(markup, /data-chart-id="Neutrophil degranulation"/);
  assert.match(markup, /Present = the process is annotated/);
  assert.doesNotMatch(markup, /NaN|undefined/);
  assert.doesNotMatch(markup, /fold.?change|volcano|log2|p-value/i);
});

function resultForDataset(path) {
  const raw = JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
  const dataset = ingestText(JSON.stringify(raw)).dataset;
  return runDiscovery(dataset).modules.find((module) => module.id === 'host-response-analysis');
}

function presenceBounds(markup) {
  const viewBox = markup.match(/viewBox="0 0 980 ([\d.]+)"/);
  const panel = markup.match(/<rect x="580" y="230" width="364" height="([\d.]+)" rx="12"/);
  const footnote = markup.match(/<text x="([\d.]+)" y="([\d.]+)"[^>]*>Present =/);
  const caption = markup.match(/<text x="([\d.]+)" y="([\d.]+)"[^>]*>Cross-pathogen presence/);
  assert.ok(viewBox && panel && footnote && caption, 'presence geometry must be present in the SVG');

  const panelHeight = Number(panel[1]);
  const cells = [...markup.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="2"/g)]
    .map(([, x, y, width, height]) => ({
      right: Number(x) + Number(width),
      bottom: Number(y) + Number(height),
    }));

  return {
    svgHeight: Number(viewBox[1]),
    panelBottom: 230 + panelHeight,
    panelRight: 944,
    cells,
    captionX: Number(caption[1]),
    footnoteX: Number(footnote[1]),
    footnoteY: Number(footnote[2]),
  };
}

function assertPresenceFitsPanel(markup) {
  const bounds = presenceBounds(markup);
  assert.match(markup, /<svg class="module-chart-svg" viewBox=/);
  assert.doesNotMatch(markup, /<svg[^>]*\swidth=/, 'the SVG must scale to its parent width');
  assert.ok(bounds.cells.length > 0, 'presence matrix must render cells');
  assert.ok(Math.max(...bounds.cells.map((cell) => cell.right)) <= bounds.panelRight, 'cells must stay inside the panel');
  assert.ok(Math.max(...bounds.cells.map((cell) => cell.bottom)) <= bounds.panelBottom, 'cells must not extend below the panel');
  assert.ok(bounds.footnoteY > Math.max(...bounds.cells.map((cell) => cell.bottom)), 'footnote must sit below the matrix');
  assert.ok(bounds.footnoteY <= bounds.panelBottom, 'footnote must stay inside the panel');
  assert.equal(bounds.captionX, 762, 'caption must be centred on the presence panel');
  assert.equal(bounds.footnoteX, 762, 'footnote must be centred on the presence panel');
  assert.ok(bounds.svgHeight >= bounds.panelBottom + 30, 'the SVG must retain bottom padding');
  assert.doesNotMatch(markup, /\[object Object\]/, 'pathogen labels must be readable');
}

function syntheticResult(pathogenCount, processCount) {
  const presenceColumns = [
    { key: 'process', label: 'Process' },
    ...Array.from({ length: pathogenCount }, (_, index) => ({
      key: `pathogen-${index}`,
      label: `Pathogen ${index + 1}`,
    })),
  ];
  const presenceRows = Array.from({ length: processCount }, (_, rowIndex) => ({
    process: `A deliberately long annotated process label ${rowIndex}`,
    ...Object.fromEntries(presenceColumns.slice(1).map((column) => [column.key, rowIndex % 2])),
  }));

  return {
    metrics: [],
    tables: [
      {
        title: PROCESS_TITLE,
        columns: [],
        rows: presenceRows.map((row, index) => ({
          ...row,
          proteins: processCount - index,
          pathogens: pathogenCount,
          pathogen_names: presenceColumns.slice(1).map((column) => column.label).join(', '),
          mechanisms: '—',
          evidence_classes: '—',
        })),
      },
      { title: PRESENCE_TITLE, columns: presenceColumns, rows: presenceRows },
    ],
  };
}

test('annotated presence fits its panel for standard and curated datasets', () => {
  for (const path of ['../data/sample-dataset.json', '../data/pathomap-dataset.json']) {
    const current = resultForDataset(path);
    const model = buildHostResponseChartModel(current);
    assert.ok(model.presence.pathogens.length > 0, `${path} must provide presence columns`);
    assertPresenceFitsPanel(buildHostResponseChartMarkup(model));
  }
});

test('annotated presence adapts to varying pathogen and process counts', () => {
  for (const [pathogens, processes] of [[1, 1], [2, 12], [5, 12], [10, 12], [10, 20]]) {
    const model = buildHostResponseChartModel(syntheticResult(pathogens, processes));
    assertPresenceFitsPanel(buildHostResponseChartMarkup(model));
  }

  const longModel = buildHostResponseChartModel(syntheticResult(10, 12));
  const firstRow = longModel.presence.items[0];
  longModel.presence.items = Array.from({ length: 20 }, (_, index) => ({
    ...firstRow,
    process: `Long process label that must be truncated ${index}`,
  }));
  assertPresenceFitsPanel(buildHostResponseChartMarkup(longModel));
});

test('host response chart view selects processes and clears state', () => {
  const elements = Object.fromEntries(
    ['canvas', 'status', 'empty', 'legend', 'details', 'download'].map((key) => [key, makeElement()])
  );
  const selected = [];
  const charts = createHostResponseCharts({
    canvas: elements.canvas,
    status: elements.status,
    empty: elements.empty,
    legend: elements.legend,
    details: elements.details,
    download: elements.download,
    onSelect: (id) => selected.push(id),
  });

  const current = result();
  const process = buildHostResponseChartModel(current).items[0].id;
  charts.render(current);
  assert.match(elements.canvas.innerHTML, /<svg class="module-chart-svg"/);
  assert.match(elements.status.textContent, /process\(es\) · ranked by annotated proteins/);
  assert.equal(elements.empty.hidden, true);
  assert.equal(elements.download.disabled, false);

  elements.canvas.listeners.click({
    target: { closest: () => ({ getAttribute: () => process }) },
  });
  assert.equal(charts.selectedId, process);
  assert.deepEqual(selected, [process]);
  assert.equal(elements.details.hidden, false);
  assert.match(elements.details.innerHTML, /Evidence classes/);

  charts.clearSelection();
  assert.equal(charts.selectedId, null);
  assert.equal(elements.details.hidden, true);

  charts.render(filterHostResponseResult(current, { process: 'no-such-process' }));
  assert.match(elements.empty.innerHTML, /No host processes match the current filters/);
  assert.equal(elements.download.disabled, true);

  charts.clear('Waiting for data');
  assert.match(elements.empty.innerHTML, /Waiting for data/);
});
