/*
  chart-primitives.js - Shared SVG building blocks for module dashboards.

  These helpers only format markup and resolve theme colors. All data shaping
  stays in the DOM-free view helpers under js/pages/.
*/

import { escapeXml } from '../utils/export.js';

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

export function resolveChartColors() {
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

export function chartColorFor(index, colors) {
  return colors.palette[Math.abs(index) % colors.palette.length];
}

export function chartTruncate(value, limit) {
  const text = String(value || '');
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

export function chartText(x, y, value, options = {}) {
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

export function chartLine(x1, y1, x2, y2, stroke, options = {}) {
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${escapeXml(stroke)}" stroke-width="${options.width || 1}" ${options.dash ? `stroke-dasharray="${options.dash}"` : ''} />`;
}

export function chartPanel(x, y, width, height, title, subtitle, colors) {
  return [
    `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="12" fill="${escapeXml(colors.alt)}" stroke="${escapeXml(colors.border)}" />`,
    chartText(x + 16, y + 23, title, { fill: colors.text, size: 13, weight: 600 }),
    chartText(x + width - 16, y + 22, subtitle, { fill: colors.muted, size: 10, anchor: 'end' }),
  ].join('');
}

export function chartShell({ titleId, descriptionId, title, description, width, height, body, colors }) {
  return `<svg class="module-chart-svg" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" role="group" aria-labelledby="${escapeXml(titleId)} ${escapeXml(descriptionId)}">
  <title id="${escapeXml(titleId)}">${escapeXml(title)}</title>
  <desc id="${escapeXml(descriptionId)}">${escapeXml(description)}</desc>
  <style>
    .module-chart-point { cursor: pointer; }
    .module-chart-point:hover, .module-chart-point:focus-visible { stroke: currentColor; stroke-width: 2; }
    .module-chart-point:focus { outline: none; }
  </style>
  <rect width="${width}" height="${height}" fill="${escapeXml(colors.card)}" />
  ${body}
</svg>`;
}

export function chartLegendItem(label, options = {}) {
  const dot = options.dot
    ? '<span class="module-chart-legend-dot"></span>'
    : '';
  return `<span class="module-chart-legend-item">${dot}${escapeXml(label)}</span>`;
}

export function chartEmptyMarkup(message) {
  return `<p>${escapeXml(message)}</p>`;
}

export function createModuleCharts({
  canvas,
  status,
  empty,
  legend,
  details,
  download,
  onSelect,
  buildModel,
  buildMarkup,
  buildDetails,
  statusText,
  legendHtml = () => '',
  emptyMessage = 'No data to chart.',
}) {
  const state = {
    result: null,
    model: null,
    markup: '',
    selectedId: null,
    colors: null,
  };

  function setEmpty(message) {
    state.result = null;
    state.model = null;
    state.markup = '';
    state.selectedId = null;
    if (canvas) canvas.innerHTML = '';
    if (status) status.textContent = message;
    if (empty) {
      empty.innerHTML = chartEmptyMarkup(message);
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
    if (!state.model || !state.model.items?.length) {
      setEmpty(emptyMessage);
      return;
    }

    const colors = state.colors || resolveChartColors();
    state.colors = colors;
    state.markup = buildMarkup(state.model, colors);
    if (canvas) canvas.innerHTML = state.markup;
    if (status) status.textContent = statusText(state.model);
    if (empty) empty.hidden = true;
    if (legend) legend.innerHTML = legendHtml(state.model, colors);
    if (download) download.disabled = false;

    const selected = state.model.items.find((item) => item.id === state.selectedId) || null;
    if (details) {
      details.innerHTML = selected ? buildDetails(selected, state.model, colors) : '';
      details.hidden = !selected;
    }
  }

  function rebuild() {
    if (!state.result) {
      setEmpty(emptyMessage);
      return;
    }
    state.model = buildModel(state.result, state.selectedId);
    if (!state.model.items?.some((item) => item.id === state.selectedId)) {
      state.selectedId = null;
      state.model = buildModel(state.result, null);
    }
    paint();
  }

  function select(id) {
    if (!state.model || !id) return;
    state.selectedId = state.selectedId === id ? null : id;
    rebuild();
    onSelect?.(state.selectedId);
  }

  function handleSelection(event) {
    const target = event?.target?.closest?.('[data-chart-id]');
    if (!target || !canvas?.contains?.(target)) return;
    select(target.getAttribute('data-chart-id'));
  }

  canvas?.addEventListener('click', handleSelection);
  canvas?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const target = event?.target?.closest?.('[data-chart-id]');
    if (!target) return;
    event.preventDefault();
    select(target.getAttribute('data-chart-id'));
  });

  return {
    render(result) {
      state.result = result || null;
      state.colors = resolveChartColors();
      if (!state.result) {
        setEmpty(emptyMessage);
        return;
      }
      rebuild();
    },
    clearSelection() {
      state.selectedId = null;
      if (state.result) rebuild();
    },
    clear(message = 'Waiting for data') {
      setEmpty(message);
    },
    serializeSvg() {
      return state.markup;
    },
    get selectedId() {
      return state.selectedId;
    },
  };
}
