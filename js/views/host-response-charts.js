/*
  host-response-charts.js - SVG dashboard for host process annotations.
  Values are annotation counts and presence flags, not measured responses.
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
  buildHostResponseChartModel,
} from '../pages/host-response-view.js';

// Panel coordinates leave 12px card radius plus margins between panels.
const PROCESS_PANEL = { x: 36, y: 42, width: 520, height: 352 };
const MECHANISM_PANEL = { x: 580, y: 42, width: 364, height: 176 };
const PRESENCE_PANEL = { x: 580, y: 230, width: 364, minHeight: 164 };
const PRESENCE_MATRIX = { x: 782, maxWidth: 112, minCell: 10, maxCell: 18 };
const PRESENCE_CAPTION_OFFSET = 44;
const PRESENCE_MATRIX_OFFSET = 52;
const PRESENCE_FOOTNOTE_GAP = 12;
const PRESENCE_BOTTOM_PADDING = 10;
const CHART_BOTTOM_PADDING = 36;

function presenceGeometry(model) {
  // Panel height adapts to the presence-matrix cell count.
  const columns = Math.max(1, model.presence.pathogens.length);
  const rows = Math.max(1, model.presence.items.length);
  const cell = model.presence.pathogens.length
    ? Math.max(PRESENCE_MATRIX.minCell, Math.min(PRESENCE_MATRIX.maxCell, PRESENCE_MATRIX.maxWidth / columns))
    : PRESENCE_MATRIX.maxCell;
  const matrixY = PRESENCE_PANEL.y + PRESENCE_MATRIX_OFFSET;
  const matrixHeight = rows * cell;
  const footnoteY = matrixY + matrixHeight + PRESENCE_FOOTNOTE_GAP;
  const panelHeight = Math.max(
    PRESENCE_PANEL.minHeight,
    footnoteY + PRESENCE_BOTTOM_PADDING - PRESENCE_PANEL.y
  );

  return {
    panelHeight,
    chartHeight: Math.max(
      PROCESS_PANEL.y + PROCESS_PANEL.height,
      PRESENCE_PANEL.y + panelHeight
    ) + CHART_BOTTOM_PADDING,
    captionX: PRESENCE_PANEL.x + PRESENCE_PANEL.width / 2,
    captionY: PRESENCE_PANEL.y + PRESENCE_CAPTION_OFFSET,
    matrix: { x: PRESENCE_MATRIX.x, y: matrixY, cell, height: matrixHeight },
    footnoteY,
  };
}

function processMarkup(model, colors) {
  const plot = { x: 190, y: 74, width: 338, height: 290 };
  const max = Math.max(1, ...model.items.map((item) => item.proteins));
  const slot = plot.height / Math.max(1, model.items.length);
  const bars = model.items.map((item, index) => {
    const cy = plot.y + index * slot + slot / 2;
    const width = (item.proteins / max) * plot.width;
    const selected = item.id === model.selectedId;
    const label = `${item.process}: ${item.proteins} annotated protein(s) across ${item.pathogens} pathogen(s)`;
    return [
      chartText(plot.x - 10, cy + 4, chartTruncate(item.process, 28), { fill: colors.text, size: 10, anchor: 'end' }),
      `<rect class="module-chart-point" data-chart-id="${escapeXml(item.id)}" tabindex="0" role="button" aria-label="${escapeXml(label)}" x="${plot.x}" y="${round(cy - 8, 2)}" width="${round(Math.max(2, width), 2)}" height="16" rx="4" fill="${escapeXml(colors.accent)}" fill-opacity="${selected ? 1 : 0.82}" stroke="${selected ? escapeXml(colors.text) : 'none'}" stroke-width="${selected ? 2 : 0}"><title>${escapeXml(label)}</title></rect>`,
      chartText(plot.x + Math.max(2, width) + 7, cy + 4, String(item.proteins), { fill: colors.text, size: 9 }),
    ].join('');
  }).join('');

  return [
    chartLine(plot.x, plot.y - 4, plot.x, plot.y + plot.height + 2, colors.border),
    bars,
    chartText(plot.x, plot.y + plot.height + 20, 'Annotated protein count (not expression)', { fill: colors.muted, size: 10 }),
  ].join('');
}

function mechanismMarkup(model, colors) {
  const entries = model.mechanisms.slice(0, 6);
  if (!entries.length) {
    return chartText(600, 120, 'No mechanisms recorded.', { fill: colors.muted, size: 11 });
  }

  const plot = { x: 750, y: 100, width: 150, height: 100 };
  const max = Math.max(1, ...entries.map((entry) => entry.count));
  const slot = plot.height / entries.length;
  return entries.map((entry, index) => {
    const cy = plot.y + index * slot + slot / 2;
    const width = (entry.count / max) * plot.width;
    return [
      chartText(plot.x - 8, cy + 4, chartTruncate(entry.mechanism, 16), { fill: colors.muted, size: 9, anchor: 'end' }),
      `<rect x="${plot.x}" y="${round(cy - 5, 2)}" width="${round(Math.max(2, width), 2)}" height="10" rx="3" fill="${escapeXml(colors.secondary)}" fill-opacity="0.85"><title>${escapeXml(`${entry.mechanism}: ${entry.count} interaction(s)`)}</title></rect>`,
      chartText(plot.x + Math.max(2, width) + 6, cy + 4, String(entry.count), { fill: colors.text, size: 9 }),
    ].join('');
  }).join('');
}

function presenceMarkup(model, colors, geometry) {
  const { pathogens, items } = model.presence;
  const { captionX, captionY, footnoteY, matrix } = geometry;
  if (!pathogens.length || !items.length) {
    return chartText(captionX, matrix.y + matrix.cell, 'No cross-pathogen presence table available.', {
      fill: colors.muted,
      size: 11,
      anchor: 'middle',
    });
  }

  const cells = items.flatMap((item, rowIndex) => item.cells.map((cellItem, colIndex) => (
    `<rect x="${round(matrix.x + colIndex * matrix.cell, 2)}" y="${round(matrix.y + rowIndex * matrix.cell, 2)}" width="${round(matrix.cell - 2, 2)}" height="${round(matrix.cell - 2, 2)}" rx="2" fill="${escapeXml(cellItem.present ? colors.accent : colors.border)}" fill-opacity="${cellItem.present ? 0.9 : 0.6}"><title>${escapeXml(`${item.process} · ${pathogens[colIndex]?.label || cellItem.id}: ${cellItem.present ? 'annotation present' : 'not recorded'}`)}</title></rect>`
  ))).join('');
  const labels = items.map((item, index) => chartText(
    matrix.x - 6,
    matrix.y + index * matrix.cell + matrix.cell * 0.75,
    chartTruncate(item.process, 18),
    { fill: colors.muted, size: 8, anchor: 'end' }
  )).join('');

  return [
    labels,
    cells,
    chartText(captionX, captionY, 'Cross-pathogen presence · annotation only', {
      fill: colors.text,
      size: 10,
      anchor: 'middle',
    }),
    chartText(captionX, footnoteY, 'Present = the process is annotated for that pathogen; no magnitude implied.', {
      fill: colors.muted,
      size: 8,
      anchor: 'middle',
    }),
  ].join('');
}

export function buildHostResponseChartMarkup(model, colors = resolveChartColors()) {
  const presence = presenceGeometry(model);
  const body = [
    chartPanel(PROCESS_PANEL.x, PROCESS_PANEL.y, PROCESS_PANEL.width, PROCESS_PANEL.height, 'Processes by protein count', `${model.processes.total} process(es)`, colors),
    processMarkup(model, colors),
    chartPanel(MECHANISM_PANEL.x, MECHANISM_PANEL.y, MECHANISM_PANEL.width, MECHANISM_PANEL.height, 'Mechanism distribution', `${model.mechanisms.length} mechanism(s)`, colors),
    mechanismMarkup(model, colors),
    chartPanel(PRESENCE_PANEL.x, PRESENCE_PANEL.y, PRESENCE_PANEL.width, presence.panelHeight, 'Annotated presence', `${model.presence.pathogens.length} pathogen(s)`, colors),
    presenceMarkup(model, colors, presence),
  ].join('');

  return chartShell({
    titleId: 'hra-chart-title',
    descriptionId: 'hra-chart-desc',
    title: 'Host response annotation dashboard',
    description: 'Processes ranked by annotated protein count, mechanism distribution, and binary cross-pathogen annotation presence.',
    width: 980,
    height: presence.chartHeight,
    body,
    colors,
  });
}

function detailsMarkup(item) {
  return `<div class="module-chart-detail-title">
    <span class="module-chart-detail-dot"></span>
    <strong>${escapeXml(item.process)}</strong>
    <span>${item.proteins} protein(s) · ${item.pathogens} pathogen(s)</span>
  </div>
  <dl class="module-chart-detail-grid">
    <dt>Pathogen names</dt><dd>${escapeXml(item.pathogenNames || '—')}</dd>
    <dt>Mechanisms</dt><dd>${escapeXml(item.mechanisms)}</dd>
    <dt>Evidence classes</dt><dd>${escapeXml(item.evidenceClasses)}</dd>
    <dt>Interpretation</dt><dd>Annotation-based association, not a measured cellular response.</dd>
  </dl>`;
}

export function createHostResponseCharts(options) {
  return createModuleCharts({
    emptyMessage: 'No host processes match the current filters.',
    ...options,
    buildModel: (result, selectedId) => buildHostResponseChartModel(result, selectedId),
    buildMarkup: buildHostResponseChartMarkup,
    buildDetails: detailsMarkup,
    statusText: (model) => `${model.items.length} process(es) · ranked by annotated proteins · click a bar to filter`,
    legendHtml: () => '<span class="module-chart-legend-item">Bar = annotated protein count</span><span class="module-chart-legend-item">Presence grid = annotation, not magnitude</span><span class="module-chart-legend-item">No expression or significance inferred</span>',
  });
}
