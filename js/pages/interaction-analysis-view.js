/*
  interaction-analysis-view.js - Visual markup for the Interaction Analysis page.

  The target-resolution report is shown as a triage board: fixed status lanes
  contain target tokens grouped by host-target class. The underlying rows stay
  in the page state for filters and CSV export; this module only renders markup.
*/

import { escapeXml } from '../utils/export.js';

export const RESOLUTION_LANES = [
  { status: 'resolved_protein', label: 'Resolved protein' },
  { status: 'protein_family', label: 'Protein family' },
  { status: 'protein_complex', label: 'Protein complex' },
  { status: 'non_protein', label: 'Non-protein' },
  { status: 'ambiguous', label: 'Ambiguous' },
  { status: 'unresolved', label: 'Unresolved' },
];

const UNCLASSIFIED = 'Unclassified target';
const OTHER_LANE = { status: 'other', label: 'Other status' };

function effectorCount(row) {
  const value = row.effector_count ?? (row.effector_ids || []).length;
  const count = Number(value);
  return Number.isFinite(count) ? count : 0;
}

function tokenDetail(row) {
  const effectors = (row.effector_names || []).join(', ') || (row.effector_ids || []).join(', ');
  const parts = [];
  if (effectors) parts.push(`Effectors: ${effectors}`);
  if (row.reason) parts.push(`Reason: ${row.reason}`);
  if (row.audit_notes) parts.push(`Audit: ${row.audit_notes}`);
  return parts.join(' · ') || 'Curated target annotation.';
}

function tokenMarkup(row) {
  const name = row.resolved_name || row.target_name || String(row.host_target_id ?? 'Unknown');
  const count = effectorCount(row);
  const detail = tokenDetail(row);
  const ariaLabel = `${name}, ${count} effector${count === 1 ? '' : 's'}. ${detail}`;

  return `<span class="ia-target-token" data-effectors="${escapeXml(count)}" data-detail="${escapeXml(detail)}" tabindex="0" role="img" aria-label="${escapeXml(ariaLabel)}">
        <span class="ia-token-count" aria-hidden="true">${escapeXml(count)}</span>
        <span class="ia-token-name">${escapeXml(name)}</span>
      </span>`;
}

function groupMarkup(targetClass, rows) {
  const label =
    targetClass === UNCLASSIFIED ? UNCLASSIFIED : String(targetClass).replaceAll('_', ' ');
  const tokens = [...rows]
    .sort((a, b) =>
      String(a.resolved_name || a.target_name || a.host_target_id || '').localeCompare(
        String(b.resolved_name || b.target_name || b.host_target_id || '')
      )
    )
    .map(tokenMarkup)
    .join('');

  return `<div class="ia-lane-group" data-class="${escapeXml(targetClass)}">
      <h5 class="ia-lane-group-label">${escapeXml(label)}</h5>
      <div class="ia-token-list">${tokens}</div>
    </div>`;
}

function laneMarkup(lane, rows) {
  const groups = new Map();
  rows.forEach((row) => {
    const targetClass = row.host_target_class || UNCLASSIFIED;
    if (!groups.has(targetClass)) groups.set(targetClass, []);
    groups.get(targetClass).push(row);
  });

  const content = groups.size
    ? `<div class="ia-lane-groups">${[...groups.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([targetClass, grouped]) => groupMarkup(targetClass, grouped))
        .join('')}</div>`
    : '<p class="ia-lane-empty">No targets in this lane</p>';

  return `<section class="ia-lane ia-lane--${escapeXml(lane.status)}" data-status="${escapeXml(lane.status)}">
      <header class="ia-lane-header">
        <span class="ia-lane-flag" aria-hidden="true"></span>
        <h4 class="ia-lane-title">${escapeXml(lane.label)}</h4>
        <span class="ia-lane-total" aria-label="${rows.length} targets">${rows.length}</span>
      </header>
      ${content}
    </section>`;
}

export function renderResolutionBoard(rows, { hasRows = rows.length > 0 } = {}) {
  if (!rows.length) {
    const message = hasRows
      ? 'No target annotations match these filters.'
      : 'No target annotations reported.';
    return `<p class="ia-board-empty">${escapeXml(message)}</p>`;
  }

  const known = new Set(RESOLUTION_LANES.map((lane) => lane.status));
  const lanes = [...RESOLUTION_LANES];
  if (rows.some((row) => row.resolution_status && !known.has(row.resolution_status))) {
    lanes.push(OTHER_LANE);
  }

  const byStatus = new Map();
  rows.forEach((row) => {
    const status = known.has(row.resolution_status) ? row.resolution_status : 'other';
    if (!byStatus.has(status)) byStatus.set(status, []);
    byStatus.get(status).push(row);
  });

  return `<div class="ia-board-grid">${lanes
    .map((lane) => laneMarkup(lane, byStatus.get(lane.status) || []))
    .join('')}</div>`;
}
