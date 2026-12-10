/*
  pathway-analysis-view.js - Pure view selection, filtering and chart data for
  the Pathway Analysis page. Kept DOM-free so it can be tested in Node.
*/

import { mean, round } from '../discovery/utils.js';
import { escapeXml } from '../utils/export.js';

export const PATHWAY_VIEWS = ['broad', 'detailed'];
export const PATHWAY_TABLE_TITLE = 'Pathways represented';

function numeric(value) {
  const parsed = Number(String(value ?? '').replace(/,/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

function rowsFrom(viewOrRows) {
  if (Array.isArray(viewOrRows)) return viewOrRows;
  return viewOrRows?.tables?.[0]?.rows || [];
}

function metricValue(view, label) {
  const metric = (view?.metrics || []).find((item) => item.label === label);
  return metric ? numeric(metric.value) : 0;
}

export function selectPathwayView(result, viewId = 'broad') {
  if (!result) return result;
  const view = result.views?.find((item) => item.id === viewId)
    || result.views?.[0]
    || result;
  return {
    ...result,
    metrics: view.metrics || [],
    findings: view.findings || [],
    tables: view.tables || [],
    notes: view.notes || result.notes || [],
    viewId: view.id || viewId,
    viewName: view.label || view.id || viewId,
    viewLabel: view.viewLabel || result.viewLabel || 'Pathway detail level',
  };
}

export function filterPathwayView(view, filters = {}) {
  if (!view) return view;
  const query = String(filters.search || '').trim().toLowerCase();
  const pathway = filters.pathway || '';

  const tables = (view.tables || []).map((table, index) => {
    if (index !== 0) return table;
    const rows = (table.rows || []).filter((row) => {
      const searchable = [row.pathway, row.proteins, row.accessions].filter(Boolean).join(' ').toLowerCase();
      return (!query || searchable.includes(query)) && (!pathway || row.pathway === pathway);
    });
    return { ...table, rows };
  });

  return { ...view, tables };
}

export function buildPathwayBarData(viewOrRows, limit = 12) {
  const rows = [...rowsFrom(viewOrRows)]
    .filter((row) => row?.pathway)
    .sort((a, b) => numeric(b.protein_count) - numeric(a.protein_count)
      || String(a.pathway).localeCompare(String(b.pathway)));
  const size = Math.max(1, Math.min(30, Math.floor(limit) || 12));
  const visible = rows.slice(0, size);
  const remaining = rows.slice(size);
  const bars = visible.map((row) => ({
    pathway: String(row.pathway),
    protein_count: numeric(row.protein_count),
    proteins: String(row.proteins || ''),
    accessions: String(row.accessions || ''),
  }));

  if (remaining.length) {
    bars.push({
      pathway: 'Other pathways',
      protein_count: remaining.reduce((sum, row) => sum + numeric(row.protein_count), 0),
      proteins: `${remaining.length} additional pathway(s)`,
      accessions: '',
      other: true,
      hiddenCount: remaining.length,
    });
  }

  return {
    bars,
    totalPathways: rows.length,
    totalProteins: rows.reduce((sum, row) => sum + numeric(row.protein_count), 0),
    hiddenPathways: remaining.length,
  };
}

export function buildCoverageData(viewOrRows, hostProteinCount = 0) {
  const annotated = metricValue(viewOrRows, 'Annotated');
  const unmapped = metricValue(viewOrRows, 'Unmapped proteins');
  const metricTotal = metricValue(viewOrRows, 'Host proteins');
  const total = metricTotal || numeric(hostProteinCount) || annotated + unmapped;
  return {
    annotated,
    unmapped,
    total,
    annotatedFraction: total ? round(annotated / total, 6) : 0,
    unmappedFraction: total ? round(unmapped / total, 6) : 0,
  };
}

function splitList(value) {
  return String(value ?? '')
    .split(/[,;]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function plural(count, singular) {
  return `${count} ${singular}${count === 1 ? '' : 's'}`;
}

function coverageRingMarkup(coverage) {
  // r=42 centers the ring in the 120px viewBox; circumference converts shares to dash lengths.
  const radius = 42;
  const circumference = round(2 * Math.PI * radius, 3);
  const denominator = Math.max(1, coverage.total || 0, coverage.annotated + coverage.unmapped);
  const annotatedShare = Math.max(0, Math.min(1, coverage.annotated / denominator));
  const unmappedShare = Math.max(0, Math.min(1, coverage.unmapped / denominator));
  const annotatedLength = round(circumference * annotatedShare, 3);
  const unmappedLength = round(circumference * unmappedShare, 3);
  const segment = (kind, length, offset) => length <= 0 ? '' : `
    <circle class="pa-ring-segment pa-ring-segment--${kind}" cx="60" cy="60" r="${radius}"
      stroke-dasharray="${escapeXml(length)} ${escapeXml(round(circumference - length, 3))}"
      stroke-dashoffset="${escapeXml(offset)}" transform="rotate(-90 60 60)" />`;

  return `<div class="pa-ring-layout">
    <svg class="pa-coverage-ring" viewBox="0 0 120 120" role="img"
      aria-label="${escapeXml(`${plural(coverage.annotated, 'annotated protein')} of ${plural(coverage.total, 'host protein')}; ${plural(coverage.unmapped, 'unmapped protein')}`)}">
      <circle class="pa-ring-track" cx="60" cy="60" r="${radius}" />
      ${segment('annotated', annotatedLength, 0)}
      ${segment('unmapped', unmappedLength, -annotatedLength)}
      <text class="pa-ring-value" x="60" y="58" text-anchor="middle">${escapeXml(Math.round(annotatedShare * 100))}%</text>
      <text class="pa-ring-caption" x="60" y="74" text-anchor="middle">annotated</text>
    </svg>
    <dl class="pa-ring-key">
      <div class="pa-ring-key-row">
        <dt><span class="pa-ring-dot pa-ring-dot--annotated" aria-hidden="true"></span>Annotated</dt>
        <dd>${escapeXml(plural(coverage.annotated, 'protein'))}</dd>
      </div>
      <div class="pa-ring-key-row">
        <dt><span class="pa-ring-dot pa-ring-dot--unmapped" aria-hidden="true"></span>Unmapped</dt>
        <dd>${escapeXml(plural(coverage.unmapped, 'protein'))}</dd>
      </div>
      <div class="pa-ring-key-row pa-ring-key-row--total">
        <dt>Host proteins</dt>
        <dd>${escapeXml(coverage.total)}</dd>
      </div>
    </dl>
  </div>`;
}

function membershipTilesMarkup(table, maxTiles = 100) {
  const rows = [...(table?.rows || [])]
    .filter((row) => row?.pathway)
    .sort((a, b) => numeric(b.protein_count) - numeric(a.protein_count)
      || String(a.pathway).localeCompare(String(b.pathway)));
  const visible = rows.slice(0, maxTiles);
  const maxCount = Math.max(1, ...rows.map((row) => numeric(row.protein_count)));

  const tiles = visible.map((row) => {
    const count = numeric(row.protein_count);
    // 0.12 floor keeps low-count pathways visible in the tile weight.
    const weight = round(Math.max(0.12, Math.min(1, count / maxCount)), 3);
    const proteins = splitList(row.proteins);
    const accessions = splitList(row.accessions).filter((item) => item !== '—');
    const chips = proteins.slice(0, 3)
      .map((protein) => `<span class="pa-tile-chip">${escapeXml(protein)}</span>`)
      .join('');
    const extra = proteins.length > 3
      ? `<span class="pa-tile-chip pa-tile-chip--more">+${escapeXml(proteins.length - 3)} more</span>`
      : '';

    return `<article class="pa-membership-tile" data-pathway="${escapeXml(row.pathway)}" style="--pa-tile-weight:${escapeXml(weight)}">
      <div class="pa-tile-head">
        <strong class="pa-tile-name">${escapeXml(row.pathway)}</strong>
        <span class="pa-tile-count">${escapeXml(plural(count, 'protein'))}</span>
      </div>
      <div class="pa-tile-meter" aria-hidden="true"><span></span></div>
      <div class="pa-tile-chips" aria-label="${escapeXml(`Contributing proteins for ${row.pathway}`)}">${chips}${extra}</div>
      <p class="pa-tile-accessions">${escapeXml(plural(accessions.length, 'accession'))}</p>
    </article>`;
  }).join('');

  const note = rows.length > visible.length
    ? `<p class="pa-visual-note">Showing first ${escapeXml(visible.length)} of ${escapeXml(rows.length)} pathways. Use filters or export for the full set.</p>`
    : '';

  return {
    tiles: tiles || '<p class="pa-visual-note">No pathways match the current filters.</p>',
    note,
  };
}

function gapStripMarkup(table, coverage, maxItems = 100) {
  const items = (table?.rows || [])
    .map((row) => String(row.protein ?? row.entity_id ?? '').trim())
    .filter(Boolean);
  const visible = items.slice(0, maxItems);
  const chips = visible.length
    ? visible.map((protein) => `<span class="pa-gap-item">${escapeXml(protein)}</span>`).join('')
    : `<span class="pa-gap-item pa-gap-item--count">${escapeXml(plural(coverage.unmapped, 'protein'))} without names</span>`;
  const note = items.length > visible.length
    ? `<p class="pa-visual-note">Showing first ${escapeXml(visible.length)} of ${escapeXml(items.length)} unmapped proteins.</p>`
    : '';

  return `<section class="pa-visual-section pa-gap-section">
    <h4>Unmapped gap strip</h4>
    <p class="pa-visual-note">${escapeXml(plural(coverage.unmapped, 'host protein'))} without pathway annotation in this view.</p>
    <div class="pa-gap-strip" role="list" aria-label="Unmapped proteins">${chips}</div>
    ${note}
  </section>`;
}

export function buildPathwayVisualMarkup(view, options = {}) {
  if (!view) return '';

  const coverage = buildCoverageData(view, options.hostProteinCount);
  const primaryTable = view.tables?.[0] || { rows: [] };
  const gapTable = view.tables?.find((table) => /unmapped/i.test(table?.title || '')) || view.tables?.[1];
  const { tiles, note } = membershipTilesMarkup(primaryTable, options.maxTiles);

  return `<section class="pa-visual-section pa-coverage-section">
    <h4>Annotation coverage</h4>
    <p class="pa-visual-note">Annotated versus unmapped host proteins, based on ${escapeXml(plural(coverage.total, 'host protein'))} in the active dataset.</p>
    ${coverageRingMarkup(coverage)}
  </section>
  <section class="pa-visual-section pa-membership-section">
    <h4>Pathway membership</h4>
    <p class="pa-visual-note">${escapeXml(primaryTable.title || 'Pathways represented')} · tile size follows contributing protein count. Protein chips show the first three members; export keeps the full membership.</p>
    <div class="pa-membership-grid">${tiles}</div>
    ${note}
  </section>
  ${gapStripMarkup(gapTable, coverage, options.maxGapItems)}`;
}

export function buildPathwayDistributionData(viewOrRows, binCount = 8) {
  const counts = rowsFrom(viewOrRows)
    .map((row) => numeric(row.protein_count))
    .filter((value) => value > 0);
  const size = Math.max(2, Math.min(20, Math.floor(binCount) || 8));
  const max = Math.max(0, ...counts);
  const step = Math.max(1, Math.ceil(max / size));
  const bins = Array.from({ length: size }, (_, index) => ({
    start: index * step + 1,
    end: (index + 1) * step,
    count: 0,
  }));

  for (const value of counts) {
    const index = Math.min(size - 1, Math.floor((value - 1) / step));
    bins[index].count += 1;
  }

  return {
    bins,
    total: counts.length,
    max,
    mean: counts.length ? round(mean(counts), 6) : 0,
    median: counts.length ? round([...counts].sort((a, b) => a - b)[Math.floor(counts.length / 2)], 6) : 0,
  };
}

export function buildPathwayReport(dataset, result, viewId, filters = {}, date = new Date()) {
  const view = selectPathwayView(result, viewId);
  return {
    meta: {
      generated_at: date.toISOString(),
      source: 'pathomap-pathway-analysis',
      source_kind: 'dataset-handoff',
      view_id: view?.viewId || viewId,
      filters: { ...filters },
    },
    dataset: {
      host_proteins_count: dataset?.host_proteins?.length || 0,
    },
    result: filterPathwayView(view, filters),
  };
}
