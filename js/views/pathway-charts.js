/*
  pathway-charts.js - SVG dashboard for annotated host pathways.

  Chart data comes from the DOM-free helpers in pathway-analysis-view.js. The
  view only renders, selects, and serializes the resulting SVG.
*/

import { escapeXml } from '../utils/export.js';
import { round } from '../discovery/utils.js';
import {
  buildCoverageData,
  buildPathwayBarData,
  buildPathwayDistributionData,
} from '../pages/pathway-analysis-view.js';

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
    palette: PALETTE_VARS.map((name, index) => cssColor(name, FALLBACK_PALETTE[index])),
  };
}

function colorFor(index, colors) {
  return colors.palette[index % colors.palette.length];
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

function barsMarkup(bars, selectedPathway, colors) {
  // Plot margins leave room for pathway labels and axis.
  const plot = { x: 190, y: 74, width: 392, height: 288 };
  const max = Math.max(1, ...bars.map((bar) => bar.protein_count));
  const slot = plot.height / Math.max(1, bars.length);
  // Bar height clamped to 8-22px with a 5px gap between bars.
  const barHeight = Math.min(22, Math.max(8, slot - 5));

  return bars.map((bar, index) => {
    const center = plot.y + index * slot + slot / 2;
    const width = Math.max(2, (bar.protein_count / max) * plot.width);
    const y = center - barHeight / 2;
    const selected = bar.pathway === selectedPathway && !bar.other;
    const fill = bar.other ? colors.muted : colorFor(index, colors);
    const interactive = bar.other ? '' : `class="pa-chart-bar${selected ? ' is-selected' : ''}" data-pathway="${escapeXml(bar.pathway)}" tabindex="0" role="button"`;
    const description = bar.other
      ? `${bar.pathway}: ${bar.protein_count} protein(s)`
      : `${bar.pathway}: ${bar.protein_count} protein(s). ${bar.proteins || 'No contributing proteins listed.'}`;
    const aria = bar.other ? '' : `aria-label="${escapeXml(description)}"`;
    return [
      textElement(plot.x - 10, center + 4, truncate(bar.pathway, 28), { fill: colors.text, size: 10, anchor: 'end' }),
      `<rect ${interactive} ${aria} x="${plot.x}" y="${round(y, 2)}" width="${round(width, 2)}" height="${round(barHeight, 2)}" rx="4" fill="${escapeXml(fill)}" fill-opacity="${bar.other ? 0.45 : 0.88}" stroke="${selected ? escapeXml(colors.text) : 'none'}" stroke-width="${selected ? 2 : 0}"><title>${escapeXml(description)}</title></rect>`,
      textElement(plot.x + width + 7, center + 4, String(bar.protein_count), { fill: colors.muted, size: 10 }),
    ].join('');
  }).join('');
}

function coverageMarkup(coverage, colors) {
  const plot = { x: 674, y: 96, width: 246, height: 26 };
  const annotatedWidth = coverage.total ? (coverage.annotated / coverage.total) * plot.width : 0;
  const unmappedWidth = coverage.total ? (coverage.unmapped / coverage.total) * plot.width : 0;
  const percent = (value) => `${round(value * 100, 1)}%`;

  return [
    `<rect x="${plot.x}" y="${plot.y}" width="${plot.width}" height="${plot.height}" rx="6" fill="${escapeXml(colors.border)}" />`,
    annotatedWidth ? `<rect x="${plot.x}" y="${plot.y}" width="${round(annotatedWidth, 2)}" height="${plot.height}" rx="6" fill="${escapeXml(colors.accent)}"><title>${escapeXml(`Annotated: ${coverage.annotated} of ${coverage.total}`)}</title></rect>` : '',
    unmappedWidth ? `<rect x="${round(plot.x + annotatedWidth, 2)}" y="${plot.y}" width="${round(unmappedWidth, 2)}" height="${plot.height}" fill="${escapeXml(colors.palette[3])}"><title>${escapeXml(`Unmapped: ${coverage.unmapped} of ${coverage.total}`)}</title></rect>` : '',
    textElement(plot.x, plot.y + 52, `Annotated ${percent(coverage.annotatedFraction)} · ${coverage.annotated}`, { fill: colors.text, size: 10 }),
    textElement(plot.x, plot.y + 70, `Unmapped ${percent(coverage.unmappedFraction)} · ${coverage.unmapped}`, { fill: colors.muted, size: 10 }),
    textElement(plot.x, plot.y + 88, `Total host proteins ${coverage.total}`, { fill: colors.muted, size: 10 }),
  ].join('');
}

function distributionMarkup(distribution, colors) {
  const plot = { x: 674, y: 278, width: 246, height: 80 };
  const maxCount = Math.max(1, ...distribution.bins.map((bin) => bin.count));
  const slot = plot.width / distribution.bins.length;
  const bars = distribution.bins.map((bin, index) => {
    const height = (bin.count / maxCount) * plot.height;
    return `<rect x="${round(plot.x + index * slot + 2, 2)}" y="${round(plot.y + plot.height - height, 2)}" width="${round(slot - 4, 2)}" height="${round(height, 2)}" rx="2" fill="${escapeXml(colors.accent)}" fill-opacity="0.8"><title>${escapeXml(`${bin.start}–${bin.end} proteins: ${bin.count} pathway(s)`)}</title></rect>`;
  }).join('');
  const last = distribution.bins[distribution.bins.length - 1];

  return [
    bars,
    lineElement(plot.x, plot.y + plot.height, plot.x + plot.width, plot.y + plot.height, colors.border),
    textElement(plot.x, plot.y + plot.height + 16, '1', { fill: colors.muted, size: 9 }),
    textElement(plot.x + plot.width, plot.y + plot.height + 16, `${last?.end || 0}+`, { fill: colors.muted, size: 9, anchor: 'end' }),
    textElement(plot.x + plot.width / 2, plot.y + plot.height + 32, `Proteins per pathway · median ${distribution.median}`, { fill: colors.muted, size: 9, anchor: 'middle' }),
  ].join('');
}

export function buildPathwayChartMarkup(model, colors = resolveColors()) {
  const { bars, coverage, distribution, selectedPathway, viewLabel } = model;
  return `<svg class="pa-chart-svg" viewBox="0 0 980 430" xmlns="http://www.w3.org/2000/svg" role="group" aria-labelledby="pa-chart-svg-title pa-chart-svg-desc">
  <title id="pa-chart-svg-title">Pathway analysis dashboard</title>
  <desc id="pa-chart-svg-desc">Pathways ordered by contributing protein count, host protein annotation coverage, and the distribution of proteins per pathway.</desc>
  <style>
    .pa-chart-bar { cursor: pointer; }
    .pa-chart-bar:hover, .pa-chart-bar:focus-visible { stroke: currentColor; stroke-width: 2; }
    .pa-chart-bar:focus { outline: none; }
  </style>
  <rect width="980" height="430" fill="${escapeXml(colors.card)}" />
  ${panel(36, 42, 580, 352, 'Represented pathways', viewLabel || 'Broad categories', colors)}
  ${barsMarkup(bars.bars, selectedPathway, colors)}
  ${panel(650, 42, 294, 170, 'Annotation coverage', `${bars.totalPathways} pathway(s)`, colors)}
  ${coverageMarkup(coverage, colors)}
  ${panel(650, 230, 294, 164, 'Pathway size', `${distribution.total} pathway(s)`, colors)}
  ${distributionMarkup(distribution, colors)}
</svg>`;
}

function detailsMarkup(bar, colors) {
  if (!bar || bar.other) return '';
  return `<div class="pa-chart-detail-title">
    <span class="pa-chart-detail-dot" style="background:${escapeXml(colors.accent)}"></span>
    <strong>${escapeXml(bar.pathway)}</strong>
    <span>${bar.protein_count} protein(s)</span>
  </div>
  <dl class="pa-chart-detail-grid">
    <dt>Contributing proteins</dt><dd>${escapeXml(bar.proteins || '—')}</dd>
    <dt>Accessions</dt><dd>${escapeXml(bar.accessions || '—')}</dd>
  </dl>`;
}

export function createPathwayCharts({ canvas, status, empty, legend, details, download, onSelect }) {
  const state = {
    view: null,
    rows: [],
    filters: {},
    hostProteinCount: 0,
    model: null,
    markup: '',
    selectedPathway: null,
    colors: null,
  };

  function setEmpty(message) {
    state.view = null;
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
      setEmpty('No pathways to chart.');
      return;
    }

    const colors = state.colors || resolveColors();
    state.colors = colors;
    state.markup = buildPathwayChartMarkup(state.model, colors);
    if (canvas) canvas.innerHTML = state.markup;
    if (status) {
      status.textContent = `${state.rows.length} pathway(s) · ${state.model.viewLabel || 'Broad categories'} · click a bar for details`;
    }
    if (empty) empty.hidden = true;
    if (legend) {
      legend.innerHTML = '<span class="pa-chart-legend-item"><span class="pa-chart-legend-dot"></span>Bar length = contributing proteins</span><span class="pa-chart-legend-item">Click a bar to filter the table</span>';
    }
    if (download) download.disabled = false;

    const selected = state.model.bars.bars.find((bar) => bar.pathway === state.selectedPathway && !bar.other) || null;
    if (details) {
      details.innerHTML = detailsMarkup(selected, colors);
      details.hidden = !selected;
    }
  }

  function buildModel() {
    state.model = {
      bars: buildPathwayBarData(state.rows),
      coverage: buildCoverageData(state.view, state.hostProteinCount),
      distribution: buildPathwayDistributionData(state.rows),
      viewLabel: state.view?.viewName || state.view?.viewLabel || 'Pathway detail level',
      selectedPathway: state.selectedPathway,
    };
  }

  function select(pathway) {
    if (!state.model || !pathway) return;
    const next = state.selectedPathway === pathway ? null : pathway;
    state.selectedPathway = next;
    state.model.selectedPathway = next;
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
    render(view, options = {}) {
      state.view = view || null;
      state.rows = (view?.tables?.[0]?.rows || []).filter((row) => row?.pathway);
      state.filters = { ...(options.filters || {}) };
      state.hostProteinCount = Number(options.hostProteinCount) || 0;
      state.colors = resolveColors();
      if (state.selectedPathway && !state.rows.some((row) => row.pathway === state.selectedPathway)) {
        state.selectedPathway = null;
      }
      if (!state.rows.length) {
        setEmpty('No pathways match the current filters.');
        return;
      }
      buildModel();
      paint();
    },
    clearSelection() {
      state.selectedPathway = null;
      if (state.model) {
        state.model.selectedPathway = null;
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
