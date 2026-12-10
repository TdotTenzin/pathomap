/*
  sequence-charts.js - SVG dashboard for sequence-derived properties.

  The view owns only DOM presentation. Chart data comes from the pure helpers
  in sequence-analysis-view.js, so filtering and binning are testable without
  a browser.
*/

import { escapeXml } from '../utils/export.js';
import { round } from '../discovery/utils.js';
import {
  SEQUENCE_METRICS,
  buildCompositionData,
  buildDistributionData,
  buildScatterData,
  featureRowsFromResult,
} from '../pages/sequence-analysis-view.js';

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

function metricFor(key) {
  return SEQUENCE_METRICS.find((metric) => metric.key === key) || SEQUENCE_METRICS[0];
}

function formatNumber(value) {
  if (!Number.isFinite(value)) return '—';
  const absolute = Math.abs(value);
  if (absolute >= 1_000_000) return `${round(value / 1_000_000, 1)}M`;
  if (absolute >= 1_000) return `${round(value / 1_000, 1)}k`;
  if (absolute >= 10) return String(round(value, 1));
  return String(round(value, 2));
}

export function formatMetricValue(value, key) {
  if (!Number.isFinite(value)) return '—';
  if (key === 'molecular_weight_da') return `${formatNumber(value / 1000)} kDa`;
  if (key === 'sequence_length') return `${formatNumber(value)} aa`;
  if (key === 'isoelectric_point') return round(value, 2).toFixed(2);
  return round(value, 3).toFixed(3);
}

function colorMapFor(phenotypes, colors) {
  return Object.fromEntries(
    phenotypes.map((phenotype, index) => [phenotype, colors.palette[index % colors.palette.length]])
  );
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
  if (options.transform) attrs.push(`transform="${escapeXml(options.transform)}"`);
  if (options.class) attrs.push(`class="${escapeXml(options.class)}"`);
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

function distributionMarkup(distribution, metric, colorMap, colors) {
  // Plot margins leave room for axis labels and distribution bars.
  const plot = { x: 76, y: 76, width: 488, height: 158 };
  const maxCount = Math.max(1, ...distribution.bins.map((bin) => bin.count));
  const slot = plot.width / distribution.bins.length;
  const xFor = (value) => plot.x + ((value - distribution.min) / (distribution.max - distribution.min)) * plot.width;
  const grid = [0, 0.5, 1].map((fraction) => {
    const y = plot.y + plot.height - fraction * plot.height;
    const count = Math.round(maxCount * fraction);
    return [
      lineElement(plot.x, y, plot.x + plot.width, y, colors.border, { dash: fraction ? '3 4' : '' }),
      textElement(plot.x - 8, y + 4, String(count), { fill: colors.muted, size: 9, anchor: 'end' }),
    ].join('');
  }).join('');

  const bars = distribution.bins.map((bin, index) => {
    const x = plot.x + index * slot + 1;
    let top = plot.y + plot.height;
    const segments = distribution.phenotypes.map((phenotype) => {
      const count = bin.byPhenotype[phenotype] || 0;
      if (!count) return '';
      const height = (count / maxCount) * plot.height;
      top -= height;
      return `<rect x="${round(x, 2)}" y="${round(top, 2)}" width="${round(slot - 2, 2)}" height="${round(height, 2)}" fill="${escapeXml(colorMap[phenotype])}" fill-opacity="0.86"><title>${escapeXml(`${phenotype}: ${count} sequence(s), ${formatNumber(bin.start)}–${formatNumber(bin.end)} ${metric.unit || metric.shortLabel}`)}</title></rect>`;
    }).join('');
    return segments;
  }).join('');

  const medianX = xFor(distribution.median);
  const axis = [
    textElement(plot.x, plot.y + plot.height + 18, formatNumber(distribution.min), { fill: colors.muted, size: 9 }),
    textElement(plot.x + plot.width / 2, plot.y + plot.height + 18, formatNumber((distribution.min + distribution.max) / 2), { fill: colors.muted, size: 9, anchor: 'middle' }),
    textElement(plot.x + plot.width, plot.y + plot.height + 18, formatNumber(distribution.max), { fill: colors.muted, size: 9, anchor: 'end' }),
    textElement(plot.x + plot.width / 2, plot.y + plot.height + 34, `${metric.label}${metric.unit ? ` (${metric.unit})` : ''}`, { fill: colors.muted, size: 10, anchor: 'middle' }),
  ].join('');

  return [
    panel(36, 42, 560, 258, `Distribution · ${metric.label}`, `${distribution.total} sequence(s)`, colors),
    grid,
    bars,
    lineElement(medianX, plot.y - 4, medianX, plot.y + plot.height + 4, colors.text, { width: 1.5, dash: '4 3' }),
    textElement(Math.min(medianX + 5, plot.x + plot.width - 4), plot.y + 10, `median ${formatMetricValue(distribution.median, metric.key)}`, { fill: colors.text, size: 9, anchor: medianX > plot.x + plot.width * 0.75 ? 'end' : 'start' }),
    axis,
  ].join('');
}

function scatterMarkup(scatter, colorMap, colors, selectedId) {
  const plot = { x: 76, y: 376, width: 360, height: 142 };
  const xFor = (value) => plot.x + ((value - scatter.xDomain.min) / (scatter.xDomain.max - scatter.xDomain.min)) * plot.width;
  const yFor = (value) => plot.y + plot.height - ((value - scatter.yDomain.min) / (scatter.yDomain.max - scatter.yDomain.min)) * plot.height;
  const grid = [0, 0.25, 0.5, 0.75, 1].map((fraction) => {
    const y = plot.y + plot.height - fraction * plot.height;
    const value = scatter.yDomain.min + fraction * (scatter.yDomain.max - scatter.yDomain.min);
    return [
      lineElement(plot.x, y, plot.x + plot.width, y, colors.border, { dash: fraction ? '3 4' : '' }),
      textElement(plot.x - 8, y + 3, formatNumber(value), { fill: colors.muted, size: 9, anchor: 'end' }),
    ].join('');
  }).join('');

  const points = scatter.points.map((point) => {
    const selected = point.id === selectedId;
    const cx = xFor(point.x);
    const cy = yFor(point.y);
    const label = [
      `<circle class="sa-chart-point${selected ? ' is-selected' : ''}" data-entity-id="${escapeXml(point.id)}" cx="${round(cx, 2)}" cy="${round(cy, 2)}" r="${selected ? 7 : 5.5}" fill="${escapeXml(colorMap[point.phenotype])}" stroke="${escapeXml(colors.card)}" stroke-width="2" tabindex="0" role="button" aria-label="${escapeXml(`${point.label}, ${point.phenotype}, pI ${formatMetricValue(point.x, 'isoelectric_point')}, GRAVY ${formatMetricValue(point.y, 'gravy_score')}`)}"><title>${escapeXml(`${point.label} · ${point.pathogen} · ${point.phenotype}`)}</title></circle>`,
    ];
    if (selected) {
      label.push(textElement(cx, cy - 12, point.label, { fill: colors.text, size: 10, weight: 600, anchor: 'middle' }));
    }
    return label.join('');
  }).join('');

  return [
    panel(36, 336, 440, 234, 'pI vs GRAVY', `${scatter.points.length} point(s)`, colors),
    grid,
    lineElement(plot.x, plot.y + plot.height, plot.x + plot.width, plot.y + plot.height, colors.border),
    textElement(plot.x, plot.y + plot.height + 18, `pI ${formatNumber(scatter.xDomain.min)}`, { fill: colors.muted, size: 9 }),
    textElement(plot.x + plot.width, plot.y + plot.height + 18, `pI ${formatNumber(scatter.xDomain.max)}`, { fill: colors.muted, size: 9, anchor: 'end' }),
    textElement(plot.x + plot.width / 2, plot.y + plot.height + 32, 'Isoelectric point (pI)', { fill: colors.muted, size: 10, anchor: 'middle' }),
    textElement(plot.x + plot.width / 2, plot.y - 14, 'GRAVY', { fill: colors.muted, size: 10, anchor: 'middle' }),
    points,
  ].join('');
}

function compositionMarkup(composition, colors) {
  // 20 residue bars share ~18px slots; 4px gaps keep bars distinct.
  const plot = { x: 558, y: 386, width: 366, height: 112 };
  const maxFraction = Math.max(0.01, ...composition.residues.map((residue) => residue.fraction));
  const slot = plot.width / composition.residues.length;
  const bars = composition.residues.map((residue, index) => {
    const height = (residue.fraction / maxFraction) * plot.height;
    const x = plot.x + index * slot + 2;
    const y = plot.y + plot.height - height;
    const center = x + (slot - 4) / 2;
    return [
      `<rect x="${round(x, 2)}" y="${round(y, 2)}" width="${round(slot - 4, 2)}" height="${round(height, 2)}" rx="2" fill="${escapeXml(colors.accent)}" fill-opacity="0.82"><title>${escapeXml(`${residue.residue}: ${(residue.fraction * 100).toFixed(1)}% (${residue.count})`)}</title></rect>`,
      textElement(center, plot.y + plot.height + 14, residue.residue, {
        fill: colors.muted,
        size: 9,
        anchor: 'end',
        transform: `rotate(-45 ${round(center, 2)} ${plot.y + plot.height + 14})`,
      }),
    ].join('');
  }).join('');

  return [
    panel(520, 336, 424, 234, 'Amino acid composition', `${formatNumber(composition.total)} residue(s)`, colors),
    lineElement(plot.x, plot.y + plot.height, plot.x + plot.width, plot.y + plot.height, colors.border),
    textElement(plot.x, plot.y - 10, 'Fraction of all standard residues', { fill: colors.muted, size: 9 }),
    bars,
  ].join('');
}

export function buildChartMarkup({ distribution, scatter, composition, metric, selectedId }, colors = resolveColors()) {
  const phenotypes = [...new Set([...distribution.phenotypes, ...scatter.phenotypes])].sort();
  const colorMap = colorMapFor(phenotypes, colors);
  return `<svg class="sa-chart-svg" viewBox="0 0 980 590" xmlns="http://www.w3.org/2000/svg" role="group" aria-labelledby="sa-chart-svg-title sa-chart-svg-desc">
  <title id="sa-chart-svg-title">Sequence property dashboard</title>
  <desc id="sa-chart-svg-desc">Distribution of ${escapeXml(metric.label)}, a pI versus GRAVY scatter plot, and amino acid composition for the filtered sequences.</desc>
  <style>
    .sa-chart-point { cursor: pointer; }
    .sa-chart-point:hover, .sa-chart-point:focus-visible { stroke-width: 3; }
    .sa-chart-point:focus { outline: none; }
  </style>
  <rect width="980" height="590" fill="${escapeXml(colors.card)}" />
  ${distributionMarkup(distribution, metric, colorMap, colors)}
  ${scatterMarkup(scatter, colorMap, colors, selectedId)}
  ${compositionMarkup(composition, colors)}
</svg>`;
}

function detailsMarkup(point, colorMap) {
  if (!point) return '';
  return `<div class="sa-chart-detail-title">
    <span class="sa-chart-detail-dot" style="background:${escapeXml(colorMap[point.phenotype] || '')}"></span>
    <strong>${escapeXml(point.label)}</strong>
    <span>${escapeXml(point.id)}</span>
  </div>
  <dl class="sa-chart-detail-grid">
    <dt>Pathogen</dt><dd>${escapeXml(point.pathogen)}</dd>
    <dt>Phenotype</dt><dd>${escapeXml(point.phenotype)}</dd>
    <dt>pI</dt><dd>${formatMetricValue(point.x, 'isoelectric_point')}</dd>
    <dt>GRAVY</dt><dd>${formatMetricValue(point.y, 'gravy_score')}</dd>
  </dl>`;
}

export function createSequenceCharts({ canvas, status, empty, legend, details, metrics, download }) {
  const state = {
    result: null,
    rows: [],
    metric: SEQUENCE_METRICS[0].key,
    model: null,
    markup: '',
    selectedId: null,
    colors: null,
  };

  function setEmpty(message) {
    state.result = null;
    state.rows = [];
    state.model = null;
    state.markup = '';
    state.selectedId = null;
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

  function updateMetricButtons() {
    if (!metrics) return;
    metrics.querySelectorAll?.('[data-sa-metric]').forEach((button) => {
      button.setAttribute('aria-pressed', button.getAttribute('data-sa-metric') === state.metric ? 'true' : 'false');
    });
  }

  function paint() {
    if (!state.model || !state.rows.length) {
      setEmpty('No sequences to chart.');
      return;
    }

    const { distribution, scatter, composition } = state.model;
    const metric = metricFor(state.metric);
    const colors = state.colors || resolveColors();
    state.colors = colors;
    const phenotypes = [...new Set([...distribution.phenotypes, ...scatter.phenotypes])].sort();
    const colorMap = colorMapFor(phenotypes, colors);
    state.markup = buildChartMarkup(state.model, colors);

    if (canvas) canvas.innerHTML = state.markup;
    if (status) {
      status.textContent = `${scatter.points.length} sequence(s) · ${metric.label}${metric.unit ? ` (${metric.unit})` : ''} · click a point for details`;
    }
    if (empty) empty.hidden = true;
    if (legend) {
      legend.innerHTML = distribution.phenotypes.map((phenotype) => `<span class="sa-chart-legend-item"><span class="sa-chart-legend-dot" style="background:${escapeXml(colorMap[phenotype])}"></span>${escapeXml(phenotype)}</span>`).join('');
    }
    if (download) download.disabled = false;

    const selected = scatter.points.find((point) => point.id === state.selectedId) || null;
    if (details) {
      details.innerHTML = detailsMarkup(selected, colorMap);
      details.hidden = !selected;
    }
    updateMetricButtons();
  }

  function buildModel() {
    state.model = {
      distribution: buildDistributionData(state.rows, state.metric),
      scatter: buildScatterData(state.rows),
      composition: buildCompositionData(state.rows),
      metric: metricFor(state.metric),
      selectedId: state.selectedId,
    };
  }

  function select(id) {
    if (!state.model || !id) return;
    state.selectedId = state.selectedId === id ? null : id;
    state.model.selectedId = state.selectedId;
    paint();
  }

  function handleSelection(event) {
    const target = event?.target?.closest?.('[data-entity-id]');
    if (!target || !canvas?.contains?.(target)) return;
    select(target.getAttribute('data-entity-id'));
  }

  canvas?.addEventListener('click', handleSelection);
  canvas?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const target = event?.target?.closest?.('[data-entity-id]');
    if (!target) return;
    event.preventDefault();
    select(target.getAttribute('data-entity-id'));
  });

  return {
    render(result, options = {}) {
      state.result = result || null;
      state.rows = featureRowsFromResult(result);
      if (options.metric && SEQUENCE_METRICS.some((metric) => metric.key === options.metric)) {
        state.metric = options.metric;
      }
      state.colors = resolveColors();
      if (!state.rows.length) {
        setEmpty('No sequences match the current filters.');
        updateMetricButtons();
        return;
      }
      buildModel();
      paint();
    },
    setMetric(key) {
      if (!SEQUENCE_METRICS.some((metric) => metric.key === key)) return;
      state.metric = key;
      if (state.result && state.rows.length) {
        buildModel();
        paint();
      } else {
        updateMetricButtons();
      }
    },
    select(id) {
      select(id);
    },
    clear(message = 'Waiting for data') {
      setEmpty(message);
      updateMetricButtons();
    },
    serializeSvg() {
      return state.markup;
    },
    get selectedId() {
      return state.selectedId;
    },
  };
}
