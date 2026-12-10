/*
  protein-network-charts.js - SVG dashboard for protein network structure.
  Centrality describes the uploaded graph, not biological importance.
*/

import { escapeXml } from '../utils/export.js';
import { round } from '../discovery/utils.js';
import {
  chartColorFor,
  chartLine,
  chartPanel,
  chartShell,
  chartText,
  chartTruncate,
  createModuleCharts,
  resolveChartColors,
} from './chart-primitives.js';
import {
  NODE_TABLE_TITLE,
  buildNetworkChartModel,
} from '../pages/protein-network-view.js';

function hubsMarkup(model, colors) {
  // Plot margins leave room for node labels and hub bars.
  const plot = { x: 186, y: 76, width: 424, height: 290 };
  const max = Math.max(1, ...model.hubs.items.map((item) => item.degree));
  const slot = plot.height / Math.max(1, model.hubs.items.length);
  const types = model.types.map((item) => item.type);
  const bars = model.hubs.items.map((item, index) => {
    const cy = plot.y + index * slot + slot / 2;
    const width = (item.degree / max) * plot.width;
    const selected = item.id === model.selectedId;
    const fill = chartColorFor(types.indexOf(item.type), colors);
    const label = `${item.node}: degree ${item.degree}, betweenness ${item.betweenness.toFixed(4)}`;
    return [
      chartText(plot.x - 10, cy + 4, chartTruncate(item.node, 26), { fill: colors.text, size: 10, anchor: 'end' }),
      `<rect class="module-chart-point${selected ? ' is-selected' : ''}" data-chart-id="${escapeXml(item.id)}" tabindex="0" role="button" aria-label="${escapeXml(label)}" x="${plot.x}" y="${round(cy - 8, 2)}" width="${round(Math.max(2, width), 2)}" height="16" rx="4" fill="${escapeXml(fill)}" fill-opacity="${selected ? 1 : 0.82}"><title>${escapeXml(label)}</title></rect>`,
      chartText(plot.x + Math.max(2, width) + 7, cy + 4, String(item.degree), { fill: colors.text, size: 9 }),
    ].join('');
  }).join('');

  return [
    chartLine(plot.x, plot.y - 4, plot.x, plot.y + plot.height + 2, colors.border),
    bars,
    chartText(plot.x, plot.y + plot.height + 20, 'Degree (uploaded graph)', { fill: colors.muted, size: 10 }),
  ].join('');
}

function histogramMarkup(model, colors) {
  const plot = { x: 682, y: 104, width: 236, height: 78 };
  const maxCount = Math.max(1, ...model.histogram.bins.map((bin) => bin.count));
  const slot = plot.width / model.histogram.bins.length;
  const bars = model.histogram.bins.map((bin, index) => {
    const height = (bin.count / maxCount) * plot.height;
    const x = plot.x + index * slot + 2;
    return `<rect x="${round(x, 2)}" y="${round(plot.y + plot.height - height, 2)}" width="${round(slot - 4, 2)}" height="${round(height, 2)}" rx="2" fill="${escapeXml(colors.accent)}" fill-opacity="0.75"><title>${escapeXml(`${bin.start}–${bin.end}: ${bin.count} node(s)`)}</title></rect>`;
  }).join('');
  const last = model.histogram.bins.at(-1);

  return [
    bars,
    chartLine(plot.x, plot.y + plot.height, plot.x + plot.width, plot.y + plot.height, colors.border),
    chartText(plot.x, plot.y + plot.height + 14, '0', { fill: colors.muted, size: 9 }),
    chartText(plot.x + plot.width, plot.y + plot.height + 14, `${last?.end || 0}+`, { fill: colors.muted, size: 9, anchor: 'end' }),
    chartText(plot.x, 98, `Degree bins · ${model.histogram.total} node(s)`, { fill: colors.text, size: 10 }),
  ].join('');
}

function componentsMarkup(model, colors) {
  const plot = { x: 682, y: 288, width: 236, height: 78 };
  const entries = model.components.slice(0, 6);
  const max = Math.max(1, ...entries.map((entry) => entry.nodes));
  const slot = plot.height / Math.max(1, entries.length);
  const bars = entries.map((entry, index) => {
    const cy = plot.y + index * slot + slot / 2;
    const width = (entry.nodes / max) * plot.width;
    return [
      chartText(plot.x - 8, cy + 4, `C${entry.component}`, { fill: colors.muted, size: 9, anchor: 'end' }),
      `<rect x="${plot.x}" y="${round(cy - 6, 2)}" width="${round(Math.max(2, width), 2)}" height="12" rx="3" fill="${escapeXml(colors.secondary)}" fill-opacity="0.8"><title>${escapeXml(`Component ${entry.component}: ${entry.nodes} node(s)`)}</title></rect>`,
      chartText(plot.x + Math.max(2, width) + 6, cy + 4, String(entry.nodes), { fill: colors.text, size: 9 }),
    ].join('');
  }).join('');

  return [
    bars,
    chartText(plot.x, 282, `Components · ${model.components.length} in view`, { fill: colors.text, size: 10 }),
  ].join('');
}

export function buildProteinNetworkChartMarkup(model, colors = resolveChartColors()) {
  const body = [
    chartPanel(36, 42, 600, 352, 'Hubs by degree', `${model.hubs.total} node(s) · top ${model.hubs.items.length}`, colors),
    hubsMarkup(model, colors),
    chartPanel(660, 42, 284, 170, 'Degree distribution', `${model.metrics.edges} edge(s)`, colors),
    histogramMarkup(model, colors),
    chartPanel(660, 226, 284, 168, 'Connected components', `${model.metrics.largest} in largest`, colors),
    componentsMarkup(model, colors),
  ].join('');

  return chartShell({
    titleId: 'pna-chart-title',
    descriptionId: 'pna-chart-desc',
    title: 'Protein network structure dashboard',
    description: 'Nodes ranked by degree, a degree histogram, and connected component sizes from the uploaded graph. Centrality is graph structure, not biological importance.',
    width: 980,
    height: 430,
    body,
    colors,
  });
}

function detailsMarkup(node) {
  return `<div class="module-chart-detail-title">
    <span class="module-chart-detail-dot"></span>
    <strong>${escapeXml(node.node)}</strong>
    <span>${escapeXml(node.type)} · component ${node.component}</span>
  </div>
  <dl class="module-chart-detail-grid">
    <dt>Degree</dt><dd>${node.degree}</dd>
    <dt>Betweenness</dt><dd>${node.betweenness.toFixed(4)}</dd>
    <dt>Closeness</dt><dd>${node.closeness.toFixed(4)}</dd>
    <dt>Source table</dt><dd>${escapeXml(NODE_TABLE_TITLE)}</dd>
  </dl>`;
}

export function createProteinNetworkCharts(options) {
  return createModuleCharts({
    emptyMessage: 'No network nodes match the current filters.',
    ...options,
    buildModel: (result, selectedId) => buildNetworkChartModel(result, selectedId),
    buildMarkup: buildProteinNetworkChartMarkup,
    buildDetails: detailsMarkup,
    statusText: (model) => `${model.items.length} node(s) · ranked by degree · click a bar for details`,
    legendHtml: () => '<span class="module-chart-legend-item">Bar colour = node type</span><span class="module-chart-legend-item">Centrality ≠ biological importance</span><span class="module-chart-legend-item">Membership edges are not effector-host interactions</span>',
  });
}
