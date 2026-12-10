/*
  host-response-view.js - Pure chart data builders for the Host Response
  Analysis page. Values are annotation counts, not measured responses.
*/

import {
  buildModuleReport,
  filterResultTable,
  metricValue,
  numeric,
  rowsForTitle,
} from './module-view-utils.js';
import { escapeXml } from '../utils/export.js';

export const PROCESS_TITLE = 'Affected processes';
export const MECHANISM_TITLE = 'Mechanism distribution';
export const PRESENCE_TITLE = 'Cross-pathogen process presence';

export function filterHostResponseResult(result, filters = {}) {
  return filterResultTable(
    result,
    PROCESS_TITLE,
    filters,
    ['process', 'pathogen_names'],
    { process: 'process' },
    { pathogen: 'pathogen_names' }
  );
}

export function buildProcessData(resultOrRows, limit = 12) {
  const rows = [...(Array.isArray(resultOrRows) ? resultOrRows : [])]
    .filter((row) => row?.process)
    .sort((a, b) => numeric(b.proteins) - numeric(a.proteins));
  const size = Math.max(1, Math.min(30, Math.floor(limit) || 12));
  const items = rows.slice(0, size).map((row) => ({
    id: String(row.process),
    process: String(row.process),
    proteins: numeric(row.proteins),
    pathogens: numeric(row.pathogens),
    pathogenNames: String(row.pathogen_names || ''),
    mechanisms: String(row.mechanisms || '—'),
    evidenceClasses: String(row.evidence_classes || '—'),
  }));

  return { items, total: rows.length, hidden: Math.max(0, rows.length - size) };
}

export function buildMechanismData(result) {
  return rowsForTitle(result, MECHANISM_TITLE)
    .map((row) => ({ mechanism: String(row.mechanism || ''), count: numeric(row.count) }))
    .sort((a, b) => b.count - a.count || a.mechanism.localeCompare(b.mechanism));
}

export function buildPresenceData(result, limit = 12) {
  const table = result?.tables?.find((item) => item.title === PRESENCE_TITLE);
  const pathogenIds = (table?.columns || [])
    .filter((column) => column.key !== 'process')
    .slice(0, 10)
    .map((column) => ({ id: String(column.key), label: String(column.label?.name || column.label || column.key) }));
  const items = (table?.rows || []).slice(0, Math.max(1, Math.min(20, Math.floor(limit) || 12)))
    .map((row) => ({
      process: String(row.process || ''),
      cells: pathogenIds.map((pathogen) => ({
        id: pathogen.id,
        present: numeric(row[pathogen.id]) > 0,
      })),
    }));

  return { pathogens: pathogenIds, items, total: (table?.rows || []).length };
}

const VISUAL_GROUPS = [
  { key: 'mechanism', label: 'mechanism' },
  { key: 'evidence', label: 'evidence class' },
  { key: 'pathogen', label: 'pathogen' },
];

function visualTokens(value) {
  return String(value || '')
    .split(/[;,]/)
    .map((token) => token.trim())
    .filter(Boolean);
}

// Percent floor keeps even zero-share bands visible in visual tracks.
function visualPercent(value, floor = 10) {
  const number = Number(value);
  if (!Number.isFinite(number)) return floor;
  return Math.max(floor, Math.min(100, Math.round(number)));
}

function visualGroupFor(item, groupKey, presenceByProcess, pathogens) {
  if (groupKey === 'evidence') {
    const label = visualTokens(item.evidenceClasses)[0] || 'Evidence class not recorded';
    return { key: label, label };
  }

  if (groupKey === 'pathogen') {
    const cells = presenceByProcess.get(item.process.trim().toLowerCase()) || [];
    const index = cells.findIndex((cell) => cell.present);
    if (index < 0) return { key: 'no-pathogen', label: 'No annotated pathogen' };
    const pathogen = pathogens[index] || { id: cells[index].id, label: cells[index].id };
    return { key: pathogen.id, label: pathogen.label };
  }

  const label = visualTokens(item.mechanisms)[0] || 'Mechanism not recorded';
  return { key: label, label };
}

function ribbonBands(item, mechanismCounts) {
  const labels = visualTokens(item.mechanisms).slice(0, 4);
  if (!labels.length) labels.push('Mechanism not recorded');
  // Share splits evenly among bands, with a bonus for high-count mechanisms.
  const share = Math.round(100 / labels.length);

  return labels.map((label, index) => {
    const count = mechanismCounts.find((entry) => entry.mechanism.toLowerCase() === label.toLowerCase())?.count || 0;
    const span = visualPercent(share + Math.min(count, 6), 12);
    return `<span class="hra-ribbon-band" style="--band-span:${span}%;--band-tone:${(index % 5) + 1}" title="${escapeXml(label)}"><span class="hra-band-label">${escapeXml(label)}</span></span>`;
  }).join('');
}

function ribbonTicks(item) {
  const labels = visualTokens(item.evidenceClasses).slice(0, 4);
  if (!labels.length) labels.push('Evidence class not recorded');

  return labels.map((label, index) => `
    <span class="hra-evidence-tick" data-evidence-class="${escapeXml(label)}" title="${escapeXml(label)}" style="--tick-tone:${(index % 4) + 1}">
      <span class="hra-evidence-mark" aria-hidden="true"></span>
      <span class="hra-evidence-label">${escapeXml(label)}</span>
    </span>
  `).join('');
}

function presenceDots(cells, pathogens) {
  if (!cells?.length) return '<span class="hra-presence-empty">No presence row for this process</span>';

  return cells.map((cell) => {
    const pathogen = pathogens.find((entry) => entry.id === cell.id);
    const label = pathogen?.label || cell.id;
    const state = cell.present ? 'present' : 'absent';
    return `<span class="hra-presence-dot is-${state}" data-pathogen-id="${escapeXml(cell.id)}" title="${escapeXml(label)}: ${state}" aria-label="${escapeXml(label)} ${state}"></span>`;
  }).join('');
}

function ribbonSectionMarkup(result, groupKey) {
  const processes = buildProcessData(rowsForTitle(result, PROCESS_TITLE));
  const mechanismCounts = buildMechanismData(result);
  const presence = buildPresenceData(result, Math.max(12, processes.items.length));
  const presenceByProcess = new Map(
    presence.items.map((item) => [item.process.trim().toLowerCase(), item.cells])
  );
  const groups = new Map();

  processes.items.forEach((item) => {
    const group = visualGroupFor(item, groupKey, presenceByProcess, presence.pathogens);
    if (!groups.has(group.key)) groups.set(group.key, { ...group, items: [] });
    groups.get(group.key).items.push(item);
  });

  const groupMarkup = [...groups.values()].map((group) => `
    <section class="hra-ribbon-group" data-group-key="${escapeXml(group.key)}">
      <header class="hra-ribbon-group-head">
        <strong class="hra-ribbon-group-label">${escapeXml(group.label)}</strong>
        <span class="hra-ribbon-group-count">${group.items.length} process(es)</span>
      </header>
      <div class="hra-ribbon-list">
        ${group.items.map((item) => {
          const cells = presenceByProcess.get(item.process.trim().toLowerCase()) || [];
          return `
            <article class="hra-ribbon-row" data-ribbon-process="${escapeXml(item.id)}">
              <div class="hra-ribbon-label">
                <strong>${escapeXml(item.process)}</strong>
                <span>${item.proteins} protein(s) · ${item.pathogens} pathogen(s)</span>
              </div>
              <div class="hra-ribbon-track" role="img" aria-label="Mechanisms for ${escapeXml(item.process)}">${ribbonBands(item, mechanismCounts)}</div>
              <div class="hra-ribbon-under">
                <div class="hra-ribbon-ticks" aria-label="Evidence classes for ${escapeXml(item.process)}">${ribbonTicks(item)}</div>
                <div class="hra-ribbon-dots" aria-label="Pathogen presence for ${escapeXml(item.process)}">${presenceDots(cells, presence.pathogens)}</div>
              </div>
            </article>
          `;
        }).join('')}
      </div>
    </section>
  `).join('');

  const optionsMarkup = VISUAL_GROUPS.map((group) => `
    <option value="${group.key}"${group.key === groupKey ? ' selected' : ''}>${escapeXml(group.label)}</option>
  `).join('');
  const note = processes.hidden
    ? `Showing ${processes.items.length} of ${processes.total} processes, ranked by annotated proteins. Filters narrow the full result.`
    : `Showing all ${processes.total} processes, ranked by annotated proteins.`;

  return `
    <section class="hra-visual-section hra-ribbon-section">
      <div class="hra-visual-head">
        <div>
          <h4>${escapeXml(PROCESS_TITLE)}</h4>
          <p class="hra-visual-note">Each ribbon follows a host process into its mechanisms, then down to evidence ticks and pathogen-presence dots.</p>
        </div>
        <label class="hra-group-control">
          <span>Group ribbons by</span>
          <select class="tool-input hra-group-select" data-hra-group-select aria-label="Group process ribbons">${optionsMarkup}</select>
        </label>
      </div>
      <div class="hra-ribbon-board" data-hra-group="${escapeXml(groupKey)}">
        <p class="hra-ribbon-note">${escapeXml(note)}</p>
        <div class="hra-ribbon-groups">${groupMarkup || '<p class="hra-visual-empty">No process annotations to draw.</p>'}</div>
      </div>
    </section>
  `;
}

function mechanismSectionMarkup(mechanisms) {
  const visible = mechanisms.slice(0, 10);
  const max = Math.max(1, ...visible.map((item) => item.count));
  const rows = visible.map((item, index) => `
    <div class="hra-stream-row" title="${escapeXml(item.mechanism)}: ${item.count} interaction(s)">
      <span class="hra-stream-label">${escapeXml(item.mechanism)}</span>
      <span class="hra-stream-track"><span class="hra-stream-band" style="--stream-span:${visualPercent((item.count / max) * 100, 8)}%;--stream-tone:${(index % 5) + 1}"></span></span>
      <span class="hra-stream-count">${item.count}</span>
    </div>
  `).join('');

  return `
    <section class="hra-visual-section hra-stream-section">
      <h4>${escapeXml(MECHANISM_TITLE)}</h4>
      <p class="hra-visual-note">Band length tracks the number of annotated interactions for each mechanism.</p>
      <div class="hra-stream-list">${rows || '<p class="hra-visual-empty">No mechanisms recorded in this result.</p>'}</div>
    </section>
  `;
}

function presenceSectionMarkup(presence) {
  const heads = presence.pathogens.map((pathogen) => `
    <span class="hra-presence-head" data-pathogen-id="${escapeXml(pathogen.id)}" title="${escapeXml(pathogen.label)}">${escapeXml(pathogen.label)}</span>
  `).join('');
  const rows = presence.items.map((item) => `
    <div class="hra-presence-row" data-presence-process="${escapeXml(item.process)}">
      <span class="hra-presence-label">${escapeXml(item.process)}</span>
      <span class="hra-presence-dots">${presenceDots(item.cells, presence.pathogens)}</span>
    </div>
  `).join('');

  return `
    <section class="hra-visual-section hra-presence-section">
      <h4>${escapeXml(PRESENCE_TITLE)}</h4>
      <p class="hra-visual-note">Filled dots mark an annotated process-pathogen pair; open dots mark absence. Hover a dot for its pathogen.</p>
      <div class="hra-presence-field">
        ${heads ? `<div class="hra-presence-heads" aria-label="Pathogen columns"><span class="hra-presence-head-spacer" aria-hidden="true"></span><div class="hra-presence-names">${heads}</div></div>` : ''}
        <div class="hra-presence-rows">${rows || '<p class="hra-visual-empty">No process presence annotations in this result.</p>'}</div>
      </div>
    </section>
  `;
}

export function buildHostResponseVisualMarkup(result, options = {}) {
  const groupKey = VISUAL_GROUPS.some((group) => group.key === options.groupBy) ? options.groupBy : 'mechanism';
  const mechanisms = buildMechanismData(result);
  const presence = buildPresenceData(result);

  return [
    ribbonSectionMarkup(result, groupKey),
    mechanismSectionMarkup(mechanisms),
    presenceSectionMarkup(presence),
  ].join('');
}

export function buildHostResponseChartModel(result, selectedId = null) {
  const processes = buildProcessData(rowsForTitle(result, PROCESS_TITLE));
  return {
    items: processes.items,
    selectedId,
    processes,
    mechanisms: buildMechanismData(result),
    presence: buildPresenceData(result),
    metrics: {
      processes: metricValue(result, 'Processes represented'),
      proteins: metricValue(result, 'Effector-linked proteins'),
      mechanisms: metricValue(result, 'Mechanisms recorded'),
    },
  };
}

export function buildHostResponseReport(dataset, result, filters = {}, date = new Date()) {
  return buildModuleReport({
    source: 'pathomap-host-response-analysis',
    datasetStats: { interactions_count: dataset?.interactions?.length || 0 },
    result: filterHostResponseResult(result, filters),
    filters,
    date,
  });
}
