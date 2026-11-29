import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const cssDir = new URL('../css/', import.meta.url);
const css = readdirSync(cssDir)
  .filter((name) => name.endsWith('.css'))
  .sort()
  .map((name) => readFileSync(new URL(name, cssDir), 'utf8').replaceAll('\r\n', '\n'))
  .join('\n');

function fontSize(ruleStart) {
  const start = css.indexOf(ruleStart);
  assert.notEqual(start, -1, `missing CSS rule starting with ${JSON.stringify(ruleStart)}`);
  const end = css.indexOf('}', start);
  const declaration = css.slice(start, end).match(/font-size:\s*([^;]+);/);
  assert.ok(declaration, `missing font-size in ${JSON.stringify(ruleStart)}`);
  return declaration[1].trim();
}

function rem(size) {
  const match = size.match(/^([\d.]+)rem$/);
  assert.ok(match, `expected a rem font size, got ${size}`);
  return Number(match[1]);
}

test('shared module panels keep headings above table-backed notes', () => {
  const h3 = rem(fontSize('.pa-panel-header h3,\n.pna-panel-header h3,'));
  const h4 = rem(fontSize('.pa-table-section h4,\n.pna-table-section h4,'));
  const table = rem(fontSize('.pa-table,\n.pna-table,'));
  const tableHead = rem(fontSize('.pa-table th,\n.pna-table th,'));
  const empty = rem(fontSize('.pa-table-empty p,\n.pna-table-empty p,'));

  assert.ok(h3 > h4, `panel heading ${h3}rem must exceed section heading ${h4}rem`);
  assert.ok(h4 > table, `section heading ${h4}rem must exceed table body ${table}rem`);
  assert.ok(table > tableHead, `table body ${table}rem must exceed table head ${tableHead}rem`);
  assert.equal(empty, table);
});

test('visual module headings outrank their compact data marks', () => {
  const cases = [
    ['pathway', '.pa-visual-section h4 {', '.pa-tile-chip {'],
    ['protein network', '.pna-island-head h4 {', '.pna-hub-chip {'],
    ['enrichment', '.fe-ladder-section h4 {', '.fe-ladder-lane-label {'],
    ['host response', '.hra-visual-section h4 {', '.hra-ribbon-band {'],
    ['comparative pathogen', '.cpa-visual-head h4 {', '.cpa-ledger-name {'],
  ];

  for (const [moduleName, heading, mark] of cases) {
    const headingSize = rem(fontSize(heading));
    const markSize = rem(fontSize(mark));
    assert.ok(headingSize > markSize, `${moduleName} heading ${headingSize}rem must exceed ${mark} ${markSize}rem`);
  }
});

test('interaction triage lanes keep labels, hints, tokens, and counts in scale', () => {
  const laneTitle = rem(fontSize('.ia-lane-title {'));
  const hint = rem(fontSize('.ia-board-hint {'));
  const token = rem(fontSize('.ia-target-token {'));
  const count = rem(fontSize('.ia-token-count {'));

  assert.ok(hint > laneTitle);
  assert.ok(token > hint);
  assert.ok(token > count);
});

test('discovery result tables stay below their section headings', () => {
  const sectionHeading = rem(fontSize('.disc-table-section h4 {'));
  const table = rem(fontSize('.exp-table {'));

  assert.ok(sectionHeading > table, `section heading ${sectionHeading}rem must exceed table ${table}rem`);
});
