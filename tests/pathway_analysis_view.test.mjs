import test from 'node:test';
import assert from 'node:assert/strict';

import { runDiscovery } from '../js/discovery/engine.js';
import {
  buildCoverageData,
  buildPathwayBarData,
  buildPathwayDistributionData,
  buildPathwayReport,
  buildPathwayVisualMarkup,
  filterPathwayView,
  selectPathwayView,
} from '../js/pages/pathway-analysis-view.js';

const dataset = {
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
    {
      entity_id: 'H3',
      protein_name: 'Protein C',
      uniprot_id: 'P3',
      pathways: [],
      pathways_detailed: [],
    },
  ],
};

const result = () => runDiscovery(dataset).modules.find((module) => module.id === 'pathway-analysis');
const rows = (view) => view.tables[0].rows;

test('view selection switches metrics and pathway tables', () => {
  const module = result();
  const broad = selectPathwayView(module, 'broad');
  const detailed = selectPathwayView(module, 'detailed');

  assert.equal(broad.viewId, 'broad');
  assert.equal(detailed.viewId, 'detailed');
  assert.match(broad.tables[0].title, /Broad/);
  assert.match(detailed.tables[0].title, /Detailed/);
  assert.ok(rows(broad).some((row) => row.pathway === 'Endocytosis'));
  assert.ok(rows(detailed).some((row) => row.pathway === 'Clathrin-mediated endocytosis'));
});

test('filters match pathway, protein, and accession strings without mutating the view', () => {
  const view = selectPathwayView(result(), 'broad');
  const byAccession = filterPathwayView(view, { search: 'P2' });
  const byPathway = filterPathwayView(view, { pathway: 'Signalling' });

  assert.deepEqual(rows(byAccession).map((row) => row.pathway), ['Endocytosis', 'Signalling']);
  assert.deepEqual(rows(byPathway).map((row) => row.pathway), ['Signalling']);
  assert.equal(rows(view).length, 2, 'filters must not mutate the source view');
});

test('bar data sorts by protein count and groups the remainder', () => {
  const view = selectPathwayView(result(), 'broad');
  const bars = buildPathwayBarData(view, 1);

  assert.equal(bars.bars[0].pathway, 'Endocytosis');
  assert.equal(bars.bars[0].protein_count, 2);
  assert.equal(bars.bars.at(-1).pathway, 'Other pathways');
  assert.equal(bars.bars.at(-1).protein_count, 1);
  assert.equal(bars.hiddenPathways, 1);
});

test('coverage and distribution helpers use view metrics and pathway counts', () => {
  const view = selectPathwayView(result(), 'broad');
  const coverage = buildCoverageData(view);
  const distribution = buildPathwayDistributionData(view, 4);

  assert.equal(coverage.total, 3);
  assert.equal(coverage.annotated, 2);
  assert.equal(coverage.unmapped, 1);
  assert.equal(coverage.annotatedFraction.toFixed(3), '0.667');
  assert.equal(distribution.total, 2);
  assert.equal(distribution.max, 2);
  assert.equal(distribution.bins.reduce((sum, bin) => sum + bin.count, 0), 2);
});

test('visual markup uses coverage rings and membership tiles instead of tables', () => {
  const view = selectPathwayView(result(), 'broad');
  const markup = buildPathwayVisualMarkup(view, { hostProteinCount: 3 });

  assert.match(markup, /Annotation coverage/);
  assert.match(markup, /Pathway membership/);
  assert.match(markup, /Unmapped gap strip/);
  assert.match(markup, /Broad pathways represented/);
  assert.match(markup, /class="pa-coverage-ring"/);
  assert.match(markup, /class="pa-membership-tile"/);
  assert.match(markup, /class="pa-gap-strip"/);
  assert.match(markup, /2 annotated proteins of 3 host proteins; 1 unmapped protein/);
  assert.doesNotMatch(markup, /<table\b/i);
});

test('membership tiles cap protein chips and show accession counts', () => {
  const view = {
    metrics: [
      { label: 'Host proteins', value: '4' },
      { label: 'Annotated', value: '4' },
      { label: 'Unmapped proteins', value: '0' },
    ],
    tables: [
      {
        title: 'Broad pathways represented',
        rows: [{ pathway: 'Endocytosis', protein_count: 4, proteins: 'A, B, C, D', accessions: 'P1, P2, P3, P4' }],
      },
      { title: 'Unmapped proteins', rows: [] },
    ],
  };
  const markup = buildPathwayVisualMarkup(view);

  assert.match(markup, /\+1 more/);
  assert.match(markup, /4 accessions/);
  assert.equal((markup.match(/class="pa-tile-chip"/g) || []).length, 3);
  assert.doesNotMatch(markup, />D</);
});

test('visual markup escapes injected pathway and protein text', () => {
  const view = {
    metrics: [{ label: 'Host proteins', value: '1' }],
    tables: [
      {
        title: 'Broad pathways represented',
        rows: [{ pathway: 'A <script> & B', protein_count: 1, proteins: '<img src=x>, Safe', accessions: 'P1' }],
      },
      { title: 'Unmapped proteins', rows: [] },
    ],
  };
  const markup = buildPathwayVisualMarkup(view);

  assert.match(markup, /A &lt;script&gt; &amp; B/);
  assert.match(markup, /&lt;img src=x&gt;/);
  assert.doesNotMatch(markup, /<script>/);
  assert.doesNotMatch(markup, /<img\b/);
});

test('pathway export carries active view, filters, and provenance', () => {
  const module = result();
  const report = buildPathwayReport(dataset, module, 'detailed', { pathway: 'MAPK cascade' }, new Date('2026-01-02T03:04:05.000Z'));

  assert.equal(report.meta.generated_at, '2026-01-02T03:04:05.000Z');
  assert.equal(report.meta.source, 'pathomap-pathway-analysis');
  assert.equal(report.meta.view_id, 'detailed');
  assert.deepEqual(report.meta.filters, { pathway: 'MAPK cascade' });
  assert.equal(report.dataset.host_proteins_count, 3);
  assert.deepEqual(report.result.tables[0].rows.map((row) => row.pathway), ['MAPK cascade']);
});
