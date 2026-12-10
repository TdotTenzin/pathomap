/*
  enrichment-charts.js - SVG dashboard for functional enrichment results.

  The chart only describes computed counts and q-values. It deliberately avoids
  a volcano-style effect axis because the module computes no fold change.
*/

import { escapeXml } from '../utils/export.js';
import { round } from '../discovery/utils.js';
import {
  FDR_THRESHOLD,
  buildContingencyData,
  buildRankedQData,
  buildTermSizeData,
} from '../pages/functional-enrichment-view.js';

const PALETTE_VARS = [
  '--network-effector',
  '--network-host',
  '--network-pathogen',
  '--network-target',
  '--color-blue-mid',
  '--color-blue',
];
const FALLBACK_PALETTE = ['#2563eb', '#0f766e', '#7c3aed', '#b45309', '#3b82f6', '#1d4ed8'];

function cssColor(name, fallback) {
  if (typeof getComputedStyle !== 'function' || typeof document === 'undefined') return fallback;
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  } catch {
    return fallback;
  }
}

function resolveColors() {
  return {
    text: cssColor('--color-text', '#1e293b'),
    muted: cssColor('--color-text-muted', '#64748b'),
    border: cssColor('--color-border', '#e2e8f0'),
    card: cssColor('--color-card', '#ffffff'),
    alt: cssColor('--color-bg-alt', '#f4f7fb'),
    accent: cssColor('--color-blue', '#2563eb'),
    secondary: cssColor('--network-effector', '#2563eb'),
    palette: PALETTE_VARS.map((name, index) => cssColor(name, FALLBACK_PALETTE[index])),
  };
}

function truncate(value, limit) {
  const text = String(value || '');
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function textElement(x, y, value, options = {}) {
  const attrs = [
    `x="${x}"`,
    `y="${y}"`,
    `fill="${escapeXml(options.fill || 'currentColor')}"`,
    `font-size="${options.size || 11}"`,
    `text-anchor="${options.anchor || 'start'}"`,
  ];
  if (options.weight) attrs.push(`font-weight="${options.weight}"`);
  return `<text ${attrs.join(' ')}>${escapeXml(value)}</text>`;
}

function lineElement(x1, y1, x2, y2, stroke, options = {}) {
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${escapeXml(stroke)}" stroke-width="${options.width || 1}" ${options.dash ? `stroke-dasharray="${options.dash}"` : ''} />`;
}

function panel(x, y, width, height, title, subtitle, colors) {
  return [
    `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="12" fill="${escapeXml(colors.alt)}" stroke="${escapeXml(colors.border)}" />`,
    textElement(x + 16, y + 23, title, { fill: colors.text, size: 13, weight: 600 }),
    textElement(x + width - 16, y + 22, subtitle, { fill: colors.muted, size: 10, anchor: 'end' }),
  ].join('');
}

function formatQ(value) {
  return Number(value).toFixed(4);
}

function rankedMarkup(ranked, selectedPathway, colors) {
  // Plot margins leave room for pathway labels and axis.
  const plot = { x: 190, y: 78, width: 410, height: 276 };
  const xFor = (value) => plot.x + Math.min(1, Math.max(0, value)) * plot.width;
  const slot = plot.height / Math.max(1, ranked.terms.length);
  const grid = [0, 0.25, 0.5, 0.75, 1].map((value) => {
    const x = xFor(value);
    return [
      lineElement(x, plot.y, x, plot.y + plot.height, colors.border, { dash: value ? '3 4' : '' }),
      textElement(x, plot.y + plot.height + 18, value.toFixed(2), { fill: colors.muted, size: 9, anchor: 'middle' }),
    ].join('');
  }).join('');

  const dots = ranked.terms.map((term, index) => {
    const cy = plot.y + index * slot + slot / 2;
    const cx = xFor(term.q_value);
    // Bubble radius: 4px base + sqrt(k) scaling, capped at 10px.
    const radius = Math.min(10, 4 + Math.sqrt(term.k));
    const selected = term.pathway === selectedPathway;
    const fill = term.significant ? colors.accent : colors.muted;
    const label = `${term.pathway}: ${term.k}/${term.n} query proteins, q = ${formatQ(term.q_value)}`;
    return [
      textElement(plot.x - 10, cy + 4, truncate(term.pathway, 28), { fill: colors.text, size: 10, anchor: 'end' }),
      lineElement(plot.x, cy, cx, cy, colors.border, { width: 1.5 }),
      `<circle class="fe-chart-dot${selected ? ' is-selected' : ''}" data-pathway="${escapeXml(term.pathway)}" tabindex="0" role="button" aria-label="${escapeXml(label)}" cx="${round(cx, 2)}" cy="${round(cy, 2)}" r="${round(radius, 2)}" fill="${escapeXml(fill)}" fill-opacity="${term.significant ? 0.92 : 0.55}" stroke="${selected ? escapeXml(colors.text) : 'none'}" stroke-width="${selected ? 2 : 0}"><title>${escapeXml(label)}</title></circle>`,
      textElement(cx > plot.x + plot.width * 0.8 ? cx - 8 : cx + 8, cy + 4, formatQ(term.q_value), {
        fill: term.significant ? colors.text : colors.muted,
        size: 9,
        anchor: cx > plot.x + plot.width * 0.8 ? 'end' : 'start',
      }),
    ].join('');
  }).join('');

  const thresholdX = xFor(FDR_THRESHOLD);
  return [
    grid,
    dots,
    lineElement(thresholdX, plot.y - 6, thresholdX, plot.y + plot.height + 4, colors.text, { width: 1.5, dash: '5 4' }),
    textElement(thresholdX + 5, plot.y + 10, 'FDR 0.05', { fill: colors.text, size: 9 }),
    textElement(plot.x + plot.width / 2, plot.y + plot.height + 34, 'q-value (Benjamini-Hochberg)', { fill: colors.muted, size: 10, anchor: 'middle' }),
  ].join('');
}

function contextBar(x, y, width, fraction, fill, colors) {
  const safe = Math.min(1, Math.max(0, fraction));
  return [
    `<rect x="${x}" y="${y}" width="${width}" height="16" rx="6" fill="${escapeXml(colors.border)}" />`,
    safe ? `<rect x="${x}" y="${y}" width="${round(width * safe, 2)}" height="16" rx="6" fill="${escapeXml(fill)}"><title>${escapeXml(`${round(safe * 100, 1)}%`)}</title></rect>` : '',
  ].join('');
}

function contextMarkup(contingency, colors) {
  const x = 698;
  const width = 208;
  const queryFraction = contingency.N ? contingency.n / contingency.N : 0;
  const termFraction = contingency.K ? contingency.k / contingency.K : 0;

  return [
    contextBar(x, 104, width, queryFraction, colors.accent, colors),
    textElement(x, 98, `Query n / background N: ${contingency.n} / ${contingency.N}`, { fill: colors.text, size: 10 }),
    contextBar(x, 148, width, termFraction, colors.secondary, colors),
    textElement(x, 142, `Overlap k / term K: ${contingency.k} / ${contingency.K}`, { fill: colors.text, size: 10 }),
    textElement(x, 182, `Expected overlap under upload universe: ${contingency.expected}`, { fill: colors.muted, size: 9 }),
  ].join('');
}

function sizeMarkup(sizes, colors) {
  const plot = { x: 698, y: 280, width: 208, height: 76 };
  const maxCount = Math.max(1, ...sizes.bins.map((bin) => bin.count));
  const slot = plot.width / sizes.bins.length;
  const bars = sizes.bins.map((bin, index) => {
    const height = (bin.count / maxCount) * plot.height;
    const significantHeight = (bin.significant / maxCount) * plot.height;
    const x = plot.x + index * slot + 2;
    const y = plot.y + plot.height - height;
    return [
      `<rect x="${round(x, 2)}" y="${round(y, 2)}" width="${round(slot - 4, 2)}" height="${round(height, 2)}" rx="2" fill="${escapeXml(colors.accent)}" fill-opacity="0.35"><title>${escapeXml(`${bin.start}–${bin.end} pathways: ${bin.count}`)}</title></rect>`,
      significantHeight ? `<rect x="${round(x, 2)}" y="${round(plot.y + plot.height - significantHeight, 2)}" width="${round(slot - 4, 2)}" height="${round(significantHeight, 2)}" rx="2" fill="${escapeXml(colors.accent)}"><title>${escapeXml(`${bin.start}–${bin.end}: ${bin.significant} significant`)}</title></rect>` : '',
    ].join('');
  }).join('');
  const last = sizes.bins.at(-1);

  return [
    bars,
    lineElement(plot.x, plot.y + plot.height, plot.x + plot.width, plot.y + plot.height, colors.border),
    textElement(plot.x, plot.y + plot.height + 16, '1', { fill: colors.muted, size: 9 }),
    textElement(plot.x + plot.width, plot.y + plot.height + 16, `${last?.end || 0}+`, { fill: colors.muted, size: 9, anchor: 'end' }),
    textElement(plot.x + plot.width / 2, plot.y + plot.height + 32, 'Term size K · larger ≠ more important', { fill: colors.muted, size: 9, anchor: 'middle' }),
  ].join('');
}

export function buildEnrichmentChartMarkup(model, colors = resolveColors()) {
  const { ranked, contingency, sizes, selectedPathway } = model;
  return `<svg class="fe-chart-svg" viewBox="0 0 980 430" xmlns="http://www.w3.org/2000/svg" role="group" aria-labelledby="fe-chart-svg-title fe-chart-svg-desc">
  <title id="fe-chart-svg-title">Functional enrichment dashboard</title>
  <desc id="fe-chart-svg-desc">Terms ranked by Benjamini-Hochberg q-value with an FDR threshold, query and term overlap context, and a histogram of term sizes.</desc>
  <style>
    .fe-chart-dot { cursor: pointer; }
    .fe-chart-dot:hover, .fe-chart-dot:focus-visible { stroke: currentColor; stroke-width: 2; }
    .fe-chart-dot:focus { outline: none; }
  </style>
  <rect width="980" height="430" fill="${escapeXml(colors.card)}" />
  ${panel(36, 42, 620, 352, 'Ranked q-values', `${ranked.total} term(s) tested`, colors)}
  ${rankedMarkup(ranked, selectedPathway, colors)}
  ${panel(680, 42, 264, 170, 'Query in context', truncate(contingency.pathway, 22), colors)}
  ${contextMarkup(contingency, colors)}
  ${panel(680, 230, 264, 164, 'Term sizes', `${sizes.significant} significant`, colors)}
  ${sizeMarkup(sizes, colors)}
</svg>`;
}

function detailsMarkup(term, colors) {
  if (!term) return '';
  return `<div class="fe-chart-detail-title">
    <span class="fe-chart-detail-dot" style="background:${escapeXml(colors.accent)}"></span>
    <strong>${escapeXml(term.pathway)}</strong>
    <span>q = ${formatQ(term.q_value)}</span>
  </div>
  <dl class="fe-chart-detail-grid">
    <dt>Overlap</dt><dd>${term.k} / ${term.n} query proteins; ${term.K} / ${term.N} background proteins</dd>
    <dt>p-value</dt><dd>${Number(term.p_value).toFixed(6)}</dd>
    <dt>q-value</dt><dd>${formatQ(term.q_value)}</dd>
    <dt>Contributing proteins</dt><dd>${escapeXml(term.contributing_proteins || '—')}</dd>
  </dl>`;
}

export function createEnrichmentCharts({ canvas, status, empty, legend, details, download, onSelect }) {
  const state = {
    result: null,
    rows: [],
    model: null,
    markup: '',
    selectedPathway: null,
    colors: null,
  };

  function setEmpty(message) {
    state.result = null;
    state.rows = [];
    state.model = null;
    state.markup = '';
    state.selectedPathway = null;
    if (canvas) canvas.innerHTML = '';
    if (status) status.textContent = message;
    if (empty) {
      empty.innerHTML = `<p>${escapeXml(message)}</p>`;
      empty.hidden = false;
    }
    if (legend) legend.innerHTML = '';
    if (details) {
      details.innerHTML = '';
      details.hidden = true;
    }
    if (download) download.disabled = true;
  }

  function paint() {
    if (!state.model || !state.rows.length) {
      setEmpty('No enrichment results to chart.');
      return;
    }

    const colors = state.colors || resolveColors();
    state.colors = colors;
    state.markup = buildEnrichmentChartMarkup(state.model, colors);
    if (canvas) canvas.innerHTML = state.markup;
    if (status) {
      status.textContent = `${state.rows.length} term(s) · ranked by q-value · click a point for details`;
    }
    if (empty) empty.hidden = true;
    if (legend) {
      legend.innerHTML = '<span class="fe-chart-legend-item"><span class="fe-chart-legend-dot"></span>Significant after FDR ≤ 0.05</span><span class="fe-chart-legend-item">Dot size = overlap k</span><span class="fe-chart-legend-item">Dashed line = FDR threshold</span>';
    }
    if (download) download.disabled = false;

    const selected = state.model.ranked.terms.find((term) => term.pathway === state.selectedPathway) || null;
    if (details) {
      details.innerHTML = detailsMarkup(selected, colors);
      details.hidden = !selected;
    }
  }

  function buildModel() {
    const ranked = buildRankedQData(state.rows);
    const selected = ranked.terms.find((term) => term.pathway === state.selectedPathway) || null;
    state.model = {
      ranked,
      contingency: buildContingencyData(state.result, selected),
      sizes: buildTermSizeData(state.rows),
      selectedPathway: state.selectedPathway,
    };
  }

  function select(pathway) {
    if (!state.model || !pathway) return;
    const next = state.selectedPathway === pathway ? null : pathway;
    state.selectedPathway = next;
    buildModel();
    paint();
    onSelect?.(next);
  }

  function handleSelection(event) {
    const target = event?.target?.closest?.('[data-pathway]');
    if (!target || !canvas?.contains?.(target)) return;
    select(target.getAttribute('data-pathway'));
  }

  canvas?.addEventListener('click', handleSelection);
  canvas?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const target = event?.target?.closest?.('[data-pathway]');
    if (!target) return;
    event.preventDefault();
    select(target.getAttribute('data-pathway'));
  });

  return {
    render(result, options = {}) {
      state.result = result || null;
      state.rows = (result?.tables?.[0]?.rows || []).filter((row) => row?.pathway);
      state.colors = resolveColors();
      if (state.selectedPathway && !state.rows.some((row) => row.pathway === state.selectedPathway)) {
        state.selectedPathway = null;
      }
      if (!state.rows.length) {
        setEmpty('No enrichment results match the current filters.');
        return;
      }
      buildModel();
      paint();
    },
    clearSelection() {
      state.selectedPathway = null;
      if (state.model) {
        state.model.selectedPathway = null;
        buildModel();
        paint();
      }
    },
    clear(message = 'Waiting for data') {
      setEmpty(message);
    },
    serializeSvg() {
      return state.markup;
    },
    get selectedPathway() {
      return state.selectedPathway;
    },
  };
}
