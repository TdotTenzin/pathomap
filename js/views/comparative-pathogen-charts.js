/*
  comparative-pathogen-charts.js - SVG dashboard for descriptive pathogen
  comparisons. Similarity is Jaccard overlap, not evolutionary relatedness.
*/

import { escapeXml } from '../utils/export.js';
import { round } from '../discovery/utils.js';
import {
  chartLine,
  chartPanel,
  chartShell,
  chartText,
  chartTruncate,
  createModuleCharts,
  resolveChartColors,
} from './chart-primitives.js';
import {
  buildComparativeChartModel,
} from '../pages/comparative-pathogen-view.js';

function repertoireMarkup(model, colors) {
  // Plot margins leave room for left labels and bottom axis.
  const plot = { x: 168, y: 74, width: 356, height: 290 };
  const max = Math.max(1, ...model.items.map((item) => item.effectors));
  const slot = plot.height / Math.max(1, model.items.length);
  const bars = model.items.map((item, index) => {
    const cy = plot.y + index * slot + slot / 2;
    const full = (item.effectors / max) * plot.width;
    const shared = (item.shared / max) * plot.width;
    const selected = item.id === model.selectedId;
    const label = `${item.pathogen}: ${item.effectors} effectors, ${item.shared} shared, ${item.targets} host targets`;
    return [
      chartText(plot.x - 10, cy + 4, chartTruncate(item.pathogen, 22), { fill: colors.text, size: 10, anchor: 'end' }),
      `<rect class="module-chart-point" data-chart-id="${escapeXml(item.id)}" tabindex="0" role="button" aria-label="${escapeXml(label)}" x="${plot.x}" y="${round(cy - 9, 2)}" width="${round(Math.max(2, full), 2)}" height="18" rx="4" fill="${escapeXml(colors.accent)}" fill-opacity="0.28"><title>${escapeXml(label)}</title></rect>`,
      `<rect class="module-chart-point" data-chart-id="${escapeXml(item.id)}" tabindex="0" role="button" aria-label="${escapeXml(label)}" x="${plot.x}" y="${round(cy - 9, 2)}" width="${round(Math.max(2, shared), 2)}" height="18" rx="4" fill="${escapeXml(colors.accent)}" fill-opacity="${selected ? 1 : 0.85}" stroke="${selected ? escapeXml(colors.text) : 'none'}" stroke-width="${selected ? 2 : 0}"><title>${escapeXml(label)}</title></rect>`,
      chartText(plot.x + Math.max(2, full) + 7, cy + 4, String(item.effectors), { fill: colors.text, size: 9 }),
    ].join('');
  }).join('');

  return [
    chartLine(plot.x, plot.y - 4, plot.x, plot.y + plot.height + 2, colors.border),
    bars,
    chartText(plot.x, plot.y + plot.height + 20, 'Effectors (solid = shared, faded = unique)', { fill: colors.muted, size: 10 }),
  ].join('');
}

function cellOpacity(value) {
  // 0.12 base + 0.85 dynamic range ensures a visible minimum opacity.
  return round(0.12 + Math.min(1, Math.max(0, value)) * 0.85, 3);
}

function similarityMarkup(model, colors) {
  const pathogens = model.similarity.pathogens;
  if (!pathogens.length) {
    return chartText(600, 120, 'No similarity matrix available.', { fill: colors.muted, size: 11 });
  }

  const origin = { x: 606, y: 112 };
  const cell = Math.max(14, Math.min(30, 200 / pathogens.length));
  const byKey = new Map(model.similarity.cells.map((item) => [`${item.row}|${item.column}`, item]));
  const cells = pathogens.flatMap((row, rowIndex) => pathogens.map((column, colIndex) => {
    const value = byKey.get(`${row.id}|${column.id}`)?.value ?? 0;
    const label = `${row.label} ↔ ${column.label}: Jaccard ${value.toFixed(2)}`;
    return `<rect class="module-chart-point" data-chart-id="${escapeXml(row.id)}" tabindex="0" role="button" aria-label="${escapeXml(label)}" x="${round(origin.x + colIndex * cell, 2)}" y="${round(origin.y + rowIndex * cell, 2)}" width="${round(cell - 2, 2)}" height="${round(cell - 2, 2)}" rx="2" fill="${escapeXml(colors.accent)}" fill-opacity="${cellOpacity(value)}" stroke="${escapeXml(colors.border)}"><title>${escapeXml(label)}</title></rect>`;
  })).join('');
  const labels = pathogens.map((pathogen, index) => chartText(
    origin.x - 6,
    origin.y + index * cell + cell * 0.7,
    chartTruncate(pathogen.label, 10),
    { fill: colors.muted, size: 8, anchor: 'end' }
  )).join('');

  return [
    labels,
    cells,
    chartText(origin.x, 104, 'Jaccard · 0 = no shared effectors, 1 = identical', { fill: colors.text, size: 10 }),
    chartText(origin.x + pathogens.length * cell + 12, origin.y + 8, 'Low', { fill: colors.muted, size: 8 }),
    chartText(origin.x + pathogens.length * cell + 12, origin.y + 74, 'High', { fill: colors.muted, size: 8 }),
    `<rect x="${origin.x + pathogens.length * cell + 8}" y="${origin.y}" width="8" height="80" rx="2" fill="${escapeXml(colors.alt)}" stroke="${escapeXml(colors.border)}" />`,
  ].join('');
}

function clustersMarkup(model, colors) {
  const entries = model.clusters.slice(0, 4);
  if (!entries.length) {
    return chartText(600, 300, 'No descriptive clusters recorded.', { fill: colors.muted, size: 11 });
  }

  const slot = 32;
  return entries.map((cluster, index) => {
    const y = 302 + index * slot;
    return [
      `<rect x="600" y="${y - 13}" width="${Math.min(320, 40 + cluster.pathogens.length * 4)}" height="24" rx="6" fill="${escapeXml(colors.alt)}" stroke="${escapeXml(colors.border)}" />`,
      chartText(610, y + 3, `Cluster ${cluster.cluster} · ${chartTruncate(cluster.pathogens, 32)}`, { fill: colors.text, size: 9 }),
      chartText(912, y + 3, `${cluster.meanEffectors} effectors`, { fill: colors.muted, size: 8, anchor: 'end' }),
    ].join('');
  }).join('');
}

export function buildComparativeChartMarkup(model, colors = resolveChartColors()) {
  const body = [
    chartPanel(36, 42, 520, 352, 'Repertoire by pathogen', `${model.repertoire.total} pathogen(s)`, colors),
    repertoireMarkup(model, colors),
    chartPanel(580, 42, 364, 190, 'Effector similarity', `${model.similarity.totalPathogens} pathogen(s)`, colors),
    similarityMarkup(model, colors),
    chartPanel(580, 246, 364, 148, 'Descriptive clusters', `${model.clusters.length} cluster(s)`, colors),
    clustersMarkup(model, colors),
  ].join('');

  return chartShell({
    titleId: 'cpa-chart-title',
    descriptionId: 'cpa-chart-desc',
    title: 'Comparative pathogen dashboard',
    description: 'Shared and unique effector counts per pathogen, a Jaccard similarity matrix, and descriptive clusters.',
    width: 980,
    height: 430,
    body,
    colors,
  });
}

function detailsMarkup(item) {
  return `<div class="module-chart-detail-title">
    <span class="module-chart-detail-dot"></span>
    <strong>${escapeXml(item.pathogen)}</strong>
    <span>${item.effectors} effector(s)</span>
  </div>
  <dl class="module-chart-detail-grid">
    <dt>Shared / unique</dt><dd>${item.shared} / ${item.unique}</dd>
    <dt>Host targets</dt><dd>${item.targets}</dd>
    <dt>Interpretation</dt><dd>Descriptive overlap only; not evolutionary origin or mechanism.</dd>
  </dl>`;
}

export function createComparativeCharts(options) {
  return createModuleCharts({
    emptyMessage: 'No pathogen repertoires match the current filters.',
    ...options,
    buildModel: (result, selectedId) => buildComparativeChartModel(result, selectedId),
    buildMarkup: buildComparativeChartMarkup,
    buildDetails: detailsMarkup,
    statusText: (model) => `${model.items.length} pathogen(s) · click a bar or matrix row to filter`,
    legendHtml: () => '<span class="module-chart-legend-item">Solid bar = shared effectors</span><span class="module-chart-legend-item">Faded bar = unique effectors</span><span class="module-chart-legend-item">Similarity is descriptive Jaccard overlap</span>',
  });
}
