/*
  functional-enrichment-view.js - Pure filtering and chart data builders for
  the Functional Enrichment page. Kept DOM-free so statistics and guardrails
  can be tested without a browser.
*/

import { round } from '../discovery/utils.js';
import { escapeXml } from '../utils/export.js';

export const ENRICHMENT_TABLE_TITLE = 'Enrichment results';
// Standard FDR significance threshold.
export const FDR_THRESHOLD = 0.05;

function numeric(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function rowsFrom(resultOrRows) {
  if (Array.isArray(resultOrRows)) return resultOrRows;
  if (Array.isArray(resultOrRows?.rows)) return resultOrRows.rows;
  return resultOrRows?.tables?.[0]?.rows || [];
}

function metricValue(result, label) {
  const metric = (result?.metrics || []).find((item) => item.label === label);
  return metric ? numeric(metric.value) : 0;
}

export function filterEnrichmentResult(result, filters = {}) {
  if (!result) return result;
  const query = String(filters.search || '').trim().toLowerCase();
  const pathway = filters.pathway || '';
  const significant = filters.significant || '';

  const rows = rowsFrom(result).filter((row) => {
    const searchable = [row.pathway, row.contributing_proteins].filter(Boolean).join(' ').toLowerCase();
    return (!query || searchable.includes(query))
      && (!pathway || row.pathway === pathway)
      && (!significant || row.significant === significant);
  });

  return {
    ...result,
    tables: (result.tables || []).map((table, index) => (
      index === 0 ? { ...table, rows } : table
    )),
  };
}

export function buildRankedQData(resultOrRows, limit = 12) {
  const rows = [...rowsFrom(resultOrRows)]
    .sort((a, b) => numeric(a.q_value) - numeric(b.q_value) || numeric(b.k) - numeric(a.k));
  const size = Math.max(1, Math.min(40, Math.floor(limit) || 12));
  const terms = rows.slice(0, size).map((row) => ({
    pathway: String(row.pathway || 'Unlabelled pathway'),
    q_value: numeric(row.q_value),
    p_value: numeric(row.p_value),
    k: numeric(row.k),
    n: numeric(row.n),
    K: numeric(row.K),
    N: numeric(row.N),
    significant: row.significant === 'yes',
    contributing_proteins: String(row.contributing_proteins || ''),
  }));

  return { terms, total: rows.length, hidden: Math.max(0, rows.length - size) };
}

export function buildContingencyData(resultOrRows, row = null) {
  const isResult = Array.isArray(resultOrRows)
    || Array.isArray(resultOrRows?.rows)
    || Array.isArray(resultOrRows?.tables);
  const result = isResult ? resultOrRows : null;
  const selected = row || (isResult ? null : resultOrRows);

  const N = numeric(selected?.N) || metricValue(result, 'Background proteins');
  const n = numeric(selected?.n) || metricValue(result, 'Query proteins');
  const K = numeric(selected?.K);
  const k = numeric(selected?.k);
  const reported = Number(selected?.expected);
  const expected = Number.isFinite(reported) && reported > 0
    ? reported
    : (N ? (n * K) / N : 0);
  return {
    N,
    n,
    K,
    k,
    expected: round(expected, 3),
    fold_enrichment: expected > 0 ? round(k / expected, 3) : 0,
    pathway: selected?.pathway || 'All tested terms',
  };
}

export function buildTermSizeData(resultOrRows, binCount = 8) {
  const rows = rowsFrom(resultOrRows);
  const sizes = rows.map((row) => numeric(row.K)).filter((value) => value > 0);
  const size = Math.max(2, Math.min(20, Math.floor(binCount) || 8));
  const max = Math.max(0, ...sizes);
  const step = Math.max(1, Math.ceil(max / size));
  const bins = Array.from({ length: size }, (_, index) => ({
    start: index * step + 1,
    end: (index + 1) * step,
    count: 0,
    significant: 0,
  }));

  for (const row of rows) {
    const value = numeric(row.K);
    if (value <= 0) continue;
    const index = Math.min(size - 1, Math.floor((value - 1) / step));
    bins[index].count += 1;
    if (row.significant === 'yes') bins[index].significant += 1;
  }

  return { bins, total: sizes.length, significant: rows.filter((row) => row.significant === 'yes').length };
}

// Ladder positions span 10-90% of the track, leaving margins for labels.
const LADDER_START = 10;
const LADDER_SPAN = 80;

function ladderPercent(value, domain) {
  const bounded = Math.max(0, Math.min(domain, numeric(value)));
  return round(LADDER_START + (bounded / (domain || 1)) * LADDER_SPAN, 2);
}

function ladderStat(value) {
  const rounded = round(numeric(value), 4);
  return escapeXml(String(rounded));
}

function renderLadderLane(term, domain) {
  const qPercent = ladderPercent(term.q_value, domain);
  const overlap = term.n > 0 ? Math.max(0, Math.min(1, term.k / term.n)) : 0;
  const dotSize = round(9 + overlap * 15, 1);
  const context = buildContingencyData(term);
  const tone = term.isSignificant ? 'significant' : 'tested';
  const description = `${term.pathway}: q ${round(term.q_value, 4)}, ${term.k}/${term.n} query proteins, ${term.isSignificant ? 'significant' : 'not significant'} after FDR`;

  return `<div class="fe-ladder-lane fe-ladder-lane--${tone}" data-pathway="${escapeXml(term.pathway)}">
    <span class="fe-ladder-lane-label" title="${escapeXml(term.pathway)}">${escapeXml(term.pathway)}</span>
    <span class="fe-ladder-track">
      <span class="fe-ladder-cutoff" aria-hidden="true"></span>
      <span class="fe-ladder-stem" style="--fe-q:${qPercent}%" aria-hidden="true"></span>
      <span class="fe-ladder-dot fe-ladder-dot--${tone}" style="--fe-q:${qPercent}%;--fe-dot:${dotSize}px" data-pathway="${escapeXml(term.pathway)}" tabindex="0" role="img" aria-label="${escapeXml(description)}" title="${escapeXml(description)}"></span>
    </span>
    <span class="fe-ladder-lane-value">q ${ladderStat(term.q_value)} · ${ladderStat(term.k)}/${ladderStat(term.n)}</span>
    <span class="fe-ladder-lane-meta">Background ${ladderStat(term.K)}/${ladderStat(term.N)} · p ${ladderStat(term.p_value)} · expected ${ladderStat(context.expected)} · ${escapeXml(term.contributing_proteins || '—')}</span>
  </div>`;
}

function renderLadderAxis(domain) {
  return `<div class="fe-ladder-axis" aria-hidden="true">
    <span class="fe-ladder-axis-plot">
      <span class="fe-ladder-axis-zero">q 0</span>
      <span class="fe-ladder-axis-max">q ${ladderStat(domain)}</span>
      <span class="fe-ladder-cutoff-label">FDR ≤ ${FDR_THRESHOLD}</span>
    </span>
  </div>`;
}

function renderLadderDrawer(drawer, domain, cutoff) {
  const empty = drawer.terms.length === 0;
  const lanes = empty
    ? '<p class="fe-ladder-lane-empty">No terms in this group.</p>'
    : drawer.terms.map((term) => renderLadderLane(term, domain)).join('');

  return `<details class="fe-ladder-drawer" open>
    <summary class="fe-ladder-drawer-head">
      <span class="fe-ladder-drawer-title">${escapeXml(drawer.label)}</span>
      <span class="fe-ladder-drawer-count">${drawer.terms.length} term(s) · ${escapeXml(drawer.hint)}</span>
    </summary>
    <div class="fe-ladder${empty ? ' fe-ladder--empty' : ''}" style="--fe-cutoff:${cutoff}%">
      ${empty ? '' : renderLadderAxis(domain)}
      <div class="fe-ladder-lanes">
        ${lanes}
      </div>
    </div>
  </details>`;
}

export function buildSignificanceLadderMarkup(resultOrRows, options = {}) {
  const rows = rowsFrom(resultOrRows);
  if (!rows.length) return '';

  const maxRows = Math.max(1, Math.min(500, Math.floor(options.maxRows) || 100));
  const ranked = buildRankedQData(rows, maxRows);
  const sizes = buildTermSizeData(rows);
  const terms = ranked.terms.map((term) => ({
    ...term,
    isSignificant: term.significant && term.q_value <= FDR_THRESHOLD,
  }));
  const domain = Math.max(FDR_THRESHOLD * 2, ...terms.map((term) => term.q_value));
  const cutoff = ladderPercent(FDR_THRESHOLD, domain);
  const significant = terms.filter((term) => term.isSignificant);
  const tested = terms.filter((term) => !term.isSignificant);
  const drawers = [
    { label: 'Significant', hint: `q ≤ ${FDR_THRESHOLD}`, terms: significant },
    { label: 'Tested', hint: `q > ${FDR_THRESHOLD}`, terms: tested },
  ].map((drawer) => renderLadderDrawer(drawer, domain, cutoff)).join('');
  const note = ranked.hidden > 0
    ? `<p class="fe-ladder-note">Showing first ${ranked.terms.length} of ${ranked.total} terms. Use filters or the result download for the full set.</p>`
    : '';

  return `<section class="fe-ladder-section">
    <h4>${escapeXml(options.title || ENRICHMENT_TABLE_TITLE)}</h4>
    <p class="fe-ladder-intro">${sizes.total} term(s) tested · ${significant.length} significant at FDR ≤ ${FDR_THRESHOLD}. Lanes share a q-value axis; dot size grows with k/n overlap.</p>
    ${drawers}
    ${note}
  </section>`;
}

export function buildEnrichmentReport(dataset, result, filters = {}, date = new Date()) {
  return {
    meta: {
      generated_at: date.toISOString(),
      source: 'pathomap-functional-enrichment',
      source_kind: 'dataset-handoff',
      fdr_threshold: FDR_THRESHOLD,
      filters: { ...filters },
    },
    dataset: {
      host_proteins_count: dataset?.host_proteins?.length || 0,
    },
    result: filterEnrichmentResult(result, filters),
  };
}
