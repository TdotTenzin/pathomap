import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { renderResolutionBoard, RESOLUTION_LANES } from '../js/pages/interaction-analysis-view.js';

const html = readFileSync(new URL('../pages/interaction-analysis.html', import.meta.url), 'utf8');

test('interaction page exposes the target resolution board instead of a table', () => {
  const utilities = html.indexOf('../css/utilities.css');
  const visuals = html.indexOf('../css/interaction-visuals.css');
  assert.ok(utilities > -1 && visuals > utilities, 'page visuals stylesheet must follow utilities.css');

  const start = html.indexOf('id="ia-unresolved"');
  const end = html.indexOf('</details>', start);
  const panel = html.slice(start, end);

  assert.match(panel, /id="ia-resolution-board"/);
  assert.match(panel, /class="ia-resolution-board"/);
  assert.match(panel, /id="ia-unresolved-body"/);
  assert.match(panel, /class="ia-board-lanes"/);
  assert.match(panel, /id="ia-unresolved-search"/);
  assert.match(panel, /id="ia-unresolved-status"/);
  assert.match(panel, /id="ia-unresolved-count"/);
  assert.doesNotMatch(panel, /<table\b/i);
});

test('resolution board renders status lanes, class groups, tokens, and escaped details', () => {
  const markup = renderResolutionBoard([
    {
      resolution_status: 'resolved_protein',
      host_target_class: 'enzyme_class',
      effector_count: 3,
      effector_names: ['Effector A', 'Effector B', 'Effector C'],
      resolved_name: 'Kinase <demo>',
      reason: 'Curated <binding> evidence',
    },
    {
      resolution_status: 'ambiguous',
      host_target_class: '',
      effector_count: 1,
      effector_names: ['Effector D'],
      resolved_name: 'Unknown target',
      audit_notes: 'Needs review',
    },
  ]);

  assert.equal(markup.match(/class="ia-lane ia-lane--/g).length, RESOLUTION_LANES.length);
  assert.match(markup, /data-status="resolved_protein"/);
  assert.match(markup, /data-status="ambiguous"/);
  assert.match(markup, /data-class="enzyme_class"/);
  assert.match(markup, /data-class="Unclassified target"/);
  assert.match(markup, /class="ia-token-count" aria-hidden="true">3</);
  assert.match(markup, /data-detail="[^"]*Reason: Curated &lt;binding&gt; evidence/);
  assert.match(markup, /data-detail="[^"]*Audit: Needs review/);
  assert.match(markup, /&lt;demo&gt;/);
  assert.doesNotMatch(markup, /<table\b/i);
});

test('resolution board reports filtered and unannotated empty states', () => {
  assert.match(renderResolutionBoard([], { hasRows: true }), /No target annotations match these filters\./);
  assert.match(renderResolutionBoard([], { hasRows: false }), /No target annotations reported\./);
});
