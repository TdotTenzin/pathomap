import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { enrichmentDataset, enrichmentResult } from './enrichment-fixture.mjs';
import {
  ENRICHMENT_TABLE_TITLE,
  FDR_THRESHOLD,
  buildContingencyData,
  buildEnrichmentReport,
  buildRankedQData,
  buildSignificanceLadderMarkup,
  buildTermSizeData,
  filterEnrichmentResult,
} from '../js/pages/functional-enrichment-view.js';

const rows = (result) => result.tables.find((table) => table.title === ENRICHMENT_TABLE_TITLE).rows;

test('enrichment filters match pathway, protein, and significance without mutating the result', () => {
  const result = enrichmentResult();
  const byProtein = filterEnrichmentResult(result, { search: 'Protein <A>' });
  const byPathway = filterEnrichmentResult(result, { pathway: 'Rare' });
  const bySignificance = filterEnrichmentResult(result, { significant: 'yes' });

  assert.deepEqual(rows(byProtein).map((row) => row.pathway), ['Focus', 'Other', 'Broad']);
  assert.deepEqual(rows(byPathway).map((row) => row.pathway), ['Rare']);
  assert.deepEqual(rows(bySignificance).map((row) => row.pathway), ['Focus']);
  assert.equal(rows(result).length, 4, 'filters must not mutate the source result');
  assert.equal(filterEnrichmentResult(null, {}), null);
});

test('ranked q data sorts by q then overlap and reports hidden terms', () => {
  const ranked = buildRankedQData(enrichmentResult(), 3);

  assert.equal(FDR_THRESHOLD, 0.05);
  assert.equal(ranked.total, 4);
  assert.equal(ranked.hidden, 1);
  assert.deepEqual(ranked.terms.map((term) => term.pathway), ['Focus', 'Other', 'Broad']);
  assert.equal(ranked.terms[0].significant, true);
  assert.equal(ranked.terms[0].k, 3);
  assert.equal(ranked.terms[1].significant, false);
});

test('contingency data uses result metrics and term counts for expected overlap', () => {
  const result = enrichmentResult();
  const focus = rows(result).find((row) => row.pathway === 'Focus');
  const selected = buildContingencyData(result, focus);
  const direct = buildContingencyData(focus);
  const overall = buildContingencyData(result);

  assert.deepEqual(
    { N: selected.N, n: selected.n, K: selected.K, k: selected.k },
    { N: 10, n: 3, K: 3, k: 3 }
  );
  assert.deepEqual(
    { N: direct.N, n: direct.n, K: direct.K, k: direct.k, expected: direct.expected },
    { N: 10, n: 3, K: 3, k: 3, expected: 0.9 }
  );
  assert.equal(selected.expected, 0.9);
  assert.equal(selected.pathway, 'Focus');
  assert.deepEqual({ N: overall.N, n: overall.n, K: overall.K }, { N: 10, n: 3, K: 0 });
  assert.equal(overall.expected, 0);
});

test('term size bins preserve every term and its significance flag', () => {
  const sizes = buildTermSizeData(enrichmentResult(), 4);

  assert.equal(sizes.total, 4);
  assert.equal(sizes.significant, 1);
  assert.equal(sizes.bins.reduce((sum, bin) => sum + bin.count, 0), 4);
  assert.equal(sizes.bins.reduce((sum, bin) => sum + bin.significant, 0), 1);
});

test('significance ladder renders FDR lanes and FDR-safe drawers', () => {
  const markup = buildSignificanceLadderMarkup(enrichmentResult());

  assert.match(markup, /<section class="fe-ladder-section">/);
  assert.match(markup, /<h4>Enrichment results<\/h4>/);
  assert.match(markup, /<span class="fe-ladder-drawer-title">Significant<\/span>/);
  assert.match(markup, /<span class="fe-ladder-drawer-title">Tested<\/span>/);
  assert.match(markup, /--fe-cutoff:14%/);
  assert.match(markup, /class="fe-ladder-cutoff-label">FDR ≤ 0\.05/);
  assert.match(markup, /Protein &lt;A&gt;/);
  assert.doesNotMatch(markup, /<table|<th\b|<td\b/);

  const significantStart = markup.indexOf('>Significant</span>');
  const testedStart = markup.indexOf('>Tested</span>');
  const significantDrawer = markup.slice(significantStart, testedStart);
  const testedDrawer = markup.slice(testedStart);

  assert.match(significantDrawer, /data-pathway="Focus"/);
  assert.match(significantDrawer, /fe-ladder-dot--significant/);
  assert.match(significantDrawer, /--fe-dot:24px/);
  assert.doesNotMatch(significantDrawer, /data-pathway="Broad"/);
  assert.match(testedDrawer, /data-pathway="Broad"/);
  assert.match(testedDrawer, /fe-ladder-dot--tested/);
  assert.match(testedDrawer, /--fe-dot:19px/);
  assert.doesNotMatch(testedDrawer, /data-pathway="Focus"/);
});

test('FDR cutoff is confined to the shared q-value plot column', () => {
  const css = readFileSync(new URL('../css/enrichment-visuals.css', import.meta.url), 'utf8')
    .replaceAll('\r\n', '\n');
  const markup = buildSignificanceLadderMarkup(enrichmentResult());

  // Each populated drawer (here Significant has one term, Tested three) gets
  // its own shared axis; empty drawers (see the filtered case below) must not
  // print a misleading cutoff.
  assert.equal(markup.match(/class="fe-ladder-axis-plot"/g).length, 2);
  assert.equal(markup.match(/class="fe-ladder-cutoff-label"/g).length, 2);
  assert.equal(markup.match(/class="fe-ladder-track">\s*<span class="fe-ladder-cutoff"/g).length, 4);
  assert.match(markup, /class="fe-ladder-axis-plot">[\s\S]*?class="fe-ladder-cutoff-label"/);

  assert.match(css, /\.fe-ladder-track \{[\s\S]*?position: relative;/);
  assert.match(css, /\.fe-ladder-cutoff \{[\s\S]*?left: var\(--fe-cutoff\);/);
  assert.doesNotMatch(css, /\.fe-ladder-cutoff \{[^}]*z-index:/);

  const filtered = filterEnrichmentResult(enrichmentResult(), { significant: 'yes' });
  const emptyMarkup = buildSignificanceLadderMarkup(filtered);
  const emptyDrawer = emptyMarkup.slice(emptyMarkup.indexOf('>Tested</span>'));

  assert.match(emptyDrawer, /No terms in this group\./);
  assert.doesNotMatch(emptyDrawer, /fe-ladder-cutoff/);
});

test('significance ladder keeps inconsistent FDR flags in the tested drawer', () => {
  const markup = buildSignificanceLadderMarkup([{
    pathway: 'Mislabelled',
    k: 1,
    n: 1,
    K: 1,
    N: 10,
    p_value: 0.01,
    q_value: 0.2,
    significant: 'yes',
    contributing_proteins: 'Protein <A>',
  }]);

  assert.match(markup, /data-pathway="Mislabelled"/);
  assert.doesNotMatch(markup, /fe-ladder-dot--significant/);
  assert.match(markup, /fe-ladder-dot--tested/);
});

test('significance ladder notes truncated terms but keeps filtered counts honest', () => {
  const markup = buildSignificanceLadderMarkup(enrichmentResult(), { maxRows: 2 });

  assert.match(markup, /Showing first 2 of 4 terms/);
  assert.match(markup, /4 term\(s\) tested · 1 significant/);
  assert.doesNotMatch(markup, /data-pathway="Rare"/);
});

test('download report carries provenance, threshold, and active filters', () => {
  const filters = { search: '', pathway: 'Rare', significant: 'no' };
  const report = buildEnrichmentReport(
    enrichmentDataset,
    enrichmentResult(),
    filters,
    new Date('2026-01-01T00:00:00.000Z')
  );

  assert.equal(report.meta.generated_at, '2026-01-01T00:00:00.000Z');
  assert.equal(report.meta.source, 'pathomap-functional-enrichment');
  assert.equal(report.meta.fdr_threshold, FDR_THRESHOLD);
  assert.deepEqual(report.meta.filters, filters);
  assert.equal(report.dataset.host_proteins_count, 10);
  assert.deepEqual(rows(report.result).map((row) => row.pathway), ['Rare']);
});
