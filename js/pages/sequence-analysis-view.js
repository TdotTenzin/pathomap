/*
  sequence-analysis-view.js - Pure filtering/export helpers for the sequence page.

  Kept DOM-free so filters, feature-matrix export and status messages can be
  tested without a browser.
*/

import { mean, round } from '../discovery/utils.js';
import { STANDARD_AMINO_ACIDS } from '../experiment/features.js';
import { escapeXml as escapeHtml, toCsv } from '../utils/export.js';

export const FEATURE_TABLE_TITLE = 'Per-effector features';

export const DISTRIBUTION_TITLE = 'Distribution by phenotype';
export const COMPOSITION_TITLE = 'Amino acid composition';
export const MISSING_TITLE = 'Missing sequences';

export const PROFILE_GROUPS = [
  { key: 'phenotype', label: 'Phenotype', fallback: 'No phenotype' },
  { key: 'type_class', label: 'Effector class', fallback: 'Unclassified' },
  { key: 'mechanism_class', label: 'Mechanism class', fallback: 'Unclassified' },
  { key: 'host_target_class', label: 'Host target class', fallback: 'Unclassified' },
  { key: 'pathogen', label: 'Pathogen', fallback: '—' },
];

const RESIDUES = [...STANDARD_AMINO_ACIDS];

const RESIDUE_FAMILY = Object.fromEntries(RESIDUES.map((residue) => {
  if ('AVILMFWPG'.includes(residue)) return [residue, 'hydrophobic'];
  if ('STCYNQ'.includes(residue)) return [residue, 'polar'];
  if ('KRH'.includes(residue)) return [residue, 'positive'];
  return [residue, 'negative'];
}));

export const SEQUENCE_METRICS = [
  { key: 'sequence_length', label: 'Length', shortLabel: 'Length', unit: 'aa' },
  { key: 'molecular_weight_da', label: 'Molecular weight', shortLabel: 'MW', unit: 'Da' },
  { key: 'isoelectric_point', label: 'Isoelectric point', shortLabel: 'pI', unit: '' },
  { key: 'gravy_score', label: 'GRAVY hydropathy', shortLabel: 'GRAVY', unit: '' },
];

const METRIC_KEYS = new Set(SEQUENCE_METRICS.map((metric) => metric.key));

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function paddedDomain(values) {
  if (!values.length) return { min: 0, max: 1 };
  let min = Math.min(...values);
  let max = Math.max(...values);
  // 5% pad when min==max, 6% otherwise; prevents zero-width domains.
  if (min === max) {
    const pad = Math.abs(min) * 0.05 || 1;
    min -= pad;
    max += pad;
  } else {
    const pad = (max - min) * 0.06;
    min -= pad;
    max += pad;
  }
  return { min: round(min, 6), max: round(max, 6) };
}

function featureValue(row, key) {
  const value = Number(row?.[key]);
  return Number.isFinite(value) ? value : null;
}

export function featureRowsFromResult(result) {
  const table = (result?.tables || []).find((item) => item.title === FEATURE_TABLE_TITLE);
  return table?.rows || [];
}

function formatFeatureValue(key, value) {
  if (value === null) return '—';
  if (key === 'sequence_length') return String(Math.round(value));
  if (key === 'molecular_weight_da') return Math.round(value).toLocaleString('en-US');
  if (key === 'isoelectric_point') return value.toFixed(2);
  return value.toFixed(3);
}

export function buildFingerprintMarkup(table, selectedId = '', groupKey = 'phenotype') {
  const rows = table?.rows || [];
  if (!rows.length) return '';

  const visible = rows.slice(0, 100);
  const domains = Object.fromEntries(SEQUENCE_METRICS.map((metric) => {
    const values = rows
      .map((row) => featureValue(row, metric.key))
      .filter((value) => value !== null);
    const min = values.length ? Math.min(...values) : 0;
    const max = values.length ? Math.max(...values) : 1;
    return [metric.key, { min, span: max > min ? max - min : 1 }];
  }));

  const definition = profileDefinition(groupKey);
  const chipLabels = [...new Set(rows.map((row) => profileGroupValue(row, definition)))].sort();
  const toneByLabel = new Map(chipLabels.map((label, index) => [label, index % 6]));

  const cards = visible.map((row) => {
    const id = String(row.entity_id || row.effector || '');
    const name = String(row.effector || id || 'Unlabelled');
    const chipLabel = profileGroupValue(row, definition);
    const selected = Boolean(id) && id === String(selectedId);
    const tone = toneByLabel.get(chipLabel) ?? 0;

    const metrics = SEQUENCE_METRICS.map((metric) => {
      const value = featureValue(row, metric.key);
      const domain = domains[metric.key];
      // Fill clamped to 2-100% and scaled to the domain span.
      const fill = value === null
        ? 0
        : round(Math.max(2, Math.min(100, ((value - domain.min) / domain.span) * 100)), 1);
      return `<div class="sa-fp-metric">
        <span class="sa-fp-metric-label">${escapeHtml(metric.shortLabel)}</span>
        <span class="sa-fp-metric-track"><span class="sa-fp-metric-fill" style="--fill:${fill}%"></span></span>
        <span class="sa-fp-metric-value">${escapeHtml(formatFeatureValue(metric.key, value))}</span>
      </div>`;
    }).join('');

    const residues = RESIDUES.map((residue) => ({
      residue,
      count: Number(row[`aa_${residue}`]) || 0,
    }));
    const residueTotal = residues.reduce((sum, item) => sum + item.count, 0);
    const residueMarkup = residues.map((item) => {
      const fraction = residueTotal ? item.count / residueTotal : 0;
      const weight = round(Math.min(1, fraction * 8), 3);
      const percent = round(fraction * 100, 1);
      return `<span class="sa-fp-residue sa-fp-residue--${RESIDUE_FAMILY[item.residue]}" style="--aa-weight:${weight}" title="${item.residue}: ${percent}%">
        <span class="sa-fp-residue-value">${percent}%</span>
        <span class="sa-fp-residue-bar"></span>
      </span>`;
    }).join('');

    return `<article class="sa-fp-card sa-fp-card--tone-${tone}${selected ? ' is-selected' : ''}" data-fingerprint-id="${escapeHtml(id)}" role="button" tabindex="0" aria-pressed="${selected}">
      <div class="sa-fp-head">
        <strong class="sa-fp-name">${escapeHtml(name)}</strong>
        <span class="sa-fp-chip">${escapeHtml(chipLabel)}</span>
      </div>
      <p class="sa-fp-meta">${escapeHtml(String(row.pathogen || '—'))} · ${escapeHtml(String(row.unknown_residues ?? '0'))} unknown residue(s)</p>
      <div class="sa-fp-metrics">${metrics}</div>
      <div class="sa-fp-residues" role="img" aria-label="Amino acid composition for ${escapeHtml(name)}">${residueMarkup}</div>
    </article>`;
  }).join('');

  const note = rows.length > visible.length
    ? `<p class="sa-table-note">Showing first ${visible.length} of ${rows.length} fingerprints. Use filters or export for the full set.</p>`
    : '';

  return `<section class="sa-fingerprint-section disc-table-section">
    <h4>Per-effector fingerprints</h4>
    <p class="sa-fingerprint-note">Each card pairs four sequence descriptors with a 20-residue composition strip. Click a card to inspect it in the landscape above.</p>
    <div class="sa-fingerprint-grid">${cards}</div>
    ${note}
  </section>`;
}

function visualSection(title, note, body) {
  return `<section class="sa-visual-section disc-table-section">
    <h4>${escapeHtml(title)}</h4>
    <p class="sa-visual-note">${escapeHtml(note)}</p>
    ${body}
  </section>`;
}

function formatMean(key, value) {
  if (value === null) return '—';
  if (key === 'mean_length') {
    return round(value, 1).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  }
  if (key === 'mean_mw') return Math.round(value).toLocaleString('en-US');
  if (key === 'mean_pi') return value.toFixed(2);
  return value.toFixed(3);
}

function profileDefinition(groupKey) {
  return PROFILE_GROUPS.find((group) => group.key === groupKey) || PROFILE_GROUPS[0];
}

function formatGroupLabel(value) {
  const text = String(value).trim();
  if (!text) return 'Unclassified';
  if (!text.includes('_') && text !== text.toLowerCase()) return text;

  const acronyms = { t3ss: 'T3SS', t4ss: 'T4SS', t6ss: 'T6SS' };
  return text.replace(/_/g, ' ').split(' ').map((word) => (
    acronyms[word.toLowerCase()] || word.replace(/\b[a-z]/, (char) => char.toUpperCase())
  )).join(' ');
}

function profileGroupValue(row, definition) {
  const value = row?.[definition.key];
  const text = value === null || value === undefined ? '' : String(value).trim();
  if (!text || (definition.key === 'phenotype' && text === 'Unlabelled')) return definition.fallback;
  return formatGroupLabel(text);
}

export function defaultProfileGroup(rows) {
  const phenotype = PROFILE_GROUPS[0];
  const hasPhenotype = (rows || []).some((row) => profileGroupValue(row, phenotype) !== phenotype.fallback);
  return hasPhenotype ? phenotype.key : 'type_class';
}

function profileGroups(rows, groupKey) {
  const definition = profileDefinition(groupKey);
  const groups = new Map();
  for (const row of rows) {
    const label = profileGroupValue(row, definition);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(row);
  }

  return [...groups.entries()].map(([label, members]) => ({
    label,
    n: members.length,
    mean_length: round(mean(members.map((row) => featureValue(row, 'sequence_length'))), 1),
    mean_mw: round(mean(members.map((row) => featureValue(row, 'molecular_weight_da'))), 1),
    mean_pi: round(mean(members.map((row) => featureValue(row, 'isoelectric_point'))), 2),
    mean_gravy: round(mean(members.map((row) => featureValue(row, 'gravy_score'))), 3),
  })).sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
}

export function buildGroupProfileMarkup(rows, groupKey = 'phenotype') {
  if (!rows?.length) return '';

  const definition = profileDefinition(groupKey);
  const groups = profileGroups(rows, definition.key);
  const cards = groups.map((group, index) => {
    const metrics = [
      { label: 'Length', value: formatMean('mean_length', group.mean_length), unit: 'aa' },
      { label: 'MW', value: formatMean('mean_mw', group.mean_mw), unit: 'Da' },
      { label: 'pI', value: formatMean('mean_pi', group.mean_pi), unit: '' },
      { label: 'GRAVY', value: formatMean('mean_gravy', group.mean_gravy), unit: '' },
    ].map((metric) => `<div class="sa-profile-metric">
      <span>${escapeHtml(metric.label)}</span>
      <strong>${escapeHtml(metric.value)}</strong>
      ${metric.unit ? `<small>${escapeHtml(metric.unit)}</small>` : ''}
    </div>`).join('');

    return `<article class="sa-profile-card sa-fp-card--tone-${index % 6}">
      <div class="sa-profile-head">
        <strong>${escapeHtml(group.label)}</strong>
        <span>${group.n.toLocaleString('en-US')} sequence${group.n === 1 ? '' : 's'}</span>
      </div>
      <div class="sa-profile-metrics">${metrics}</div>
    </article>`;
  }).join('');

  const options = PROFILE_GROUPS.map((group) => (
    `<option value="${group.key}"${group.key === definition.key ? ' selected' : ''}>${escapeHtml(group.label)}</option>`
  )).join('');

  const aggregateNote = groups.length === 1 && groups[0].label === definition.fallback
    ? ` No ${escapeHtml(definition.label.toLowerCase())} annotations in this dataset, so all sequenced effectors are shown together.`
    : '';

  return `<section class="sa-visual-section disc-table-section">
    <div class="sa-visual-head">
      <div>
        <h4>Group averages</h4>
        <p class="sa-visual-note">Arithmetic means by selected category from the filtered effector set. Categories come from dataset metadata; no per-group effect is implied.</p>
      </div>
      <label class="sa-profile-control">Group by
        <select class="sa-profile-select" id="sa-profile-group" aria-label="Group sequence averages by">${options}</select>
      </label>
    </div>
    <p class="sa-profile-summary">${groups.length} group${groups.length === 1 ? '' : 's'} · ${rows.length.toLocaleString('en-US')} sequenced effectors.${aggregateNote}</p>
    <div class="sa-profile-grid">${cards}</div>
  </section>`;
}

function compositionGroups(rows, groupKey) {
  const definition = profileDefinition(groupKey);
  const groups = new Map();
  for (const row of rows) {
    const label = profileGroupValue(row, definition);
    if (!groups.has(label)) {
      groups.set(label, {
        n: 0,
        counts: Object.fromEntries(RESIDUES.map((residue) => [residue, 0])),
      });
    }
    const group = groups.get(label);
    group.n += 1;
    for (const residue of RESIDUES) {
      group.counts[residue] += Number(row[`aa_${residue}`]) || 0;
    }
  }

  return [...groups.entries()].map(([label, group]) => {
    const total = RESIDUES.reduce((sum, residue) => sum + group.counts[residue], 0);
    return {
      label,
      n: group.n,
      total,
      residues: RESIDUES.map((residue) => ({
        residue,
        count: group.counts[residue],
        fraction: total ? group.counts[residue] / total : 0,
      })),
    };
  }).sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
}

export function buildCompositionSpectrumMarkup(rows, groupKey = 'phenotype') {
  if (!rows?.length) return '';

  const definition = profileDefinition(groupKey);
  const groups = compositionGroups(rows, definition.key);
  const cards = groups.map((group, index) => {
    const maxFraction = Math.max(0.0001, ...group.residues.map((item) => item.fraction));
    const columns = group.residues.map((item) => {
      const family = RESIDUE_FAMILY[item.residue] || 'polar';
      const height = round(Math.max(2, (item.fraction / maxFraction) * 100), 1);
      const label = `${item.residue} · ${item.count.toLocaleString('en-US')} residue(s) · ${round(item.fraction * 100, 2)}%`;
      return `<div class="sa-aa-column sa-aa-column--${family}" style="--aa-height:${height}" title="${escapeHtml(label)}">
        <span class="sa-aa-value">${round(item.fraction * 100, 1)}%</span>
        <span class="sa-aa-bar"></span>
        <span class="sa-aa-letter">${escapeHtml(item.residue)}</span>
      </div>`;
    }).join('');

    return `<article class="sa-spectrum-card sa-fp-card--tone-${index % 6}">
      <div class="sa-spectrum-head">
        <strong>${escapeHtml(group.label)}</strong>
        <span>${group.n.toLocaleString('en-US')} seq · ${group.total.toLocaleString('en-US')} residues</span>
      </div>
      <div class="sa-aa-spectrum-scroll">
        <div class="sa-aa-spectrum sa-aa-spectrum--mini">${columns}</div>
      </div>
    </article>`;
  }).join('');

  const options = PROFILE_GROUPS.map((group) => (
    `<option value="${group.key}"${group.key === definition.key ? ' selected' : ''}>${escapeHtml(group.label)}</option>`
  )).join('');

  const total = rows.reduce((sum, row) => (
    sum + RESIDUES.reduce((inner, residue) => inner + (Number(row[`aa_${residue}`]) || 0), 0)
  ), 0);

  return `<section class="sa-visual-section disc-table-section">
    <div class="sa-visual-head">
      <div>
        <h4>Amino acid spectrum</h4>
        <p class="sa-visual-note">Residue share by selected category from the filtered sequences. Bar height is relative share within each group, not amino-acid property magnitude.</p>
      </div>
      <label class="sa-profile-control">Group by
        <select class="sa-profile-select" id="aa-spectrum-group" aria-label="Group amino acid spectrum by">${options}</select>
      </label>
    </div>
    <p class="sa-profile-summary">${groups.length} group${groups.length === 1 ? '' : 's'} · ${rows.length.toLocaleString('en-US')} sequenced effectors · ${total.toLocaleString('en-US')} residues.</p>
    <div class="sa-spectrum-grid">${cards}</div>
    <div class="sa-aa-legend">
      <span class="sa-aa-legend-item sa-aa-column--hydrophobic">Hydrophobic</span>
      <span class="sa-aa-legend-item sa-aa-column--polar">Polar</span>
      <span class="sa-aa-legend-item sa-aa-column--positive">Positive</span>
      <span class="sa-aa-legend-item sa-aa-column--negative">Negative</span>
    </div>
  </section>`;
}

export function buildMissingSequencesMarkup(table) {
  const rows = table?.rows || [];
  if (!rows.length) return '';

  const groups = new Map();
  for (const row of rows) {
    const pathogen = String(row.pathogen || 'Unspecified pathogen');
    if (!groups.has(pathogen)) groups.set(pathogen, []);
    groups.get(pathogen).push({
      effector: String(row.effector || 'Unlabelled'),
      reason: String(row.reason || 'Missing sequence'),
    });
  }

  const cards = [...groups.entries()].map(([pathogen, items], index) => {
    const chips = items.map((item) => `<span class="sa-missing-chip" title="${escapeHtml(item.reason)}">${escapeHtml(item.effector)}</span>`).join('');
    return `<article class="sa-missing-card sa-fp-card--tone-${index % 6}">
      <div class="sa-missing-head">
        <strong>${escapeHtml(pathogen)}</strong>
        <span>${items.length}</span>
      </div>
      <div class="sa-missing-chips">${chips}</div>
    </article>`;
  }).join('');

  return visualSection(
    'Missing sequence watchlist',
    `${rows.length} effector(s) without a sequence across ${groups.size} pathogen(s); counts follow the active filters.`,
    `<div class="sa-missing-grid">${cards}</div>`
  );
}

export function buildDistributionData(resultOrRows, metricKey = 'sequence_length', binCount = 12) {
  const rows = Array.isArray(resultOrRows) ? resultOrRows : featureRowsFromResult(resultOrRows);
  const key = METRIC_KEYS.has(metricKey) ? metricKey : 'sequence_length';
  const bins = Math.max(2, Math.min(30, Math.floor(binCount) || 12));
  const values = rows.map((row) => featureValue(row, key)).filter((value) => value !== null);
  const domain = paddedDomain(values);
  const step = (domain.max - domain.min) / bins;
  const buckets = Array.from({ length: bins }, (_, index) => ({
    start: round(domain.min + index * step, 6),
    end: round(domain.min + (index + 1) * step, 6),
    count: 0,
    byPhenotype: {},
  }));
  const phenotypes = [...new Set(
    rows
      .filter((row) => featureValue(row, key) !== null)
      .map((row) => row.phenotype || 'Unlabelled')
  )].sort();

  for (const row of rows) {
    const value = featureValue(row, key);
    if (value === null) continue;
    const index = Math.min(bins - 1, Math.floor((value - domain.min) / step));
    const phenotype = row.phenotype || 'Unlabelled';
    buckets[index].count += 1;
    buckets[index].byPhenotype[phenotype] = (buckets[index].byPhenotype[phenotype] || 0) + 1;
  }

  return {
    key,
    ...domain,
    bins: buckets,
    phenotypes,
    total: values.length,
    mean: values.length ? round(mean(values), 6) : 0,
    median: values.length ? round(median(values), 6) : 0,
  };
}

export function buildScatterData(resultOrRows) {
  const rows = Array.isArray(resultOrRows) ? resultOrRows : featureRowsFromResult(resultOrRows);
  const points = rows
    .map((row) => ({
      id: String(row.entity_id || row.effector || ''),
      label: String(row.effector || row.entity_id || 'Unlabelled'),
      pathogen: String(row.pathogen || '—'),
      phenotype: String(row.phenotype || 'Unlabelled'),
      x: featureValue(row, 'isoelectric_point'),
      y: featureValue(row, 'gravy_score'),
    }))
    .filter((point) => point.x !== null && point.y !== null && point.id);

  return {
    points,
    xDomain: paddedDomain(points.map((point) => point.x)),
    yDomain: paddedDomain(points.map((point) => point.y)),
    phenotypes: [...new Set(points.map((point) => point.phenotype))].sort(),
  };
}

export function buildCompositionData(resultOrRows) {
  const rows = Array.isArray(resultOrRows) ? resultOrRows : featureRowsFromResult(resultOrRows);
  const totals = Object.fromEntries(RESIDUES.map((aa) => [aa, 0]));
  for (const row of rows) {
    for (const aa of RESIDUES) totals[aa] += Number(row[`aa_${aa}`]) || 0;
  }
  const total = Object.values(totals).reduce((sum, count) => sum + count, 0);
  return {
    total,
    residues: RESIDUES.map((aa) => ({
      residue: aa,
      count: totals[aa],
      fraction: total ? round(totals[aa] / total, 6) : 0,
    })),
  };
}

function matchesFilters(row, query, pathogen, phenotype) {
  const searchable = [row.effector, row.pathogen, row.phenotype, row.residue, row.reason]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return (!query || searchable.includes(query))
    && (!pathogen || row.pathogen === pathogen)
    && (!phenotype || row.phenotype === phenotype);
}

function distributionRows(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = row.phenotype || 'Unlabelled';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.entries()].map(([phenotype, group]) => ({
    phenotype,
    n: group.length,
    mean_length: round(mean(group.map((row) => row.sequence_length)), 1),
    mean_mw: round(mean(group.map((row) => row.molecular_weight_da)), 1),
    mean_pi: round(mean(group.map((row) => row.isoelectric_point)), 2),
    mean_gravy: round(mean(group.map((row) => row.gravy_score)), 3),
  }));
}

function compositionRows(rows) {
  const totals = Object.fromEntries(RESIDUES.map((aa) => [aa, 0]));
  for (const row of rows) {
    for (const aa of RESIDUES) totals[aa] += row[`aa_${aa}`] || 0;
  }
  const totalResidues = Object.values(totals).reduce((sum, count) => sum + count, 0);
  return RESIDUES.map((aa) => ({
    residue: aa,
    count: totals[aa],
    fraction: totalResidues ? round(totals[aa] / totalResidues, 4) : 0,
  }));
}

export function filterResult(result, filters = {}) {
  if (!result) return result;

  const query = String(filters.search || '').trim().toLowerCase();
  const pathogen = filters.pathogen || '';
  const phenotype = filters.phenotype || '';
  const matches = (row) => matchesFilters(row, query, pathogen, phenotype);

  const featureTable = (result.tables || []).find((table) => table.title === FEATURE_TABLE_TITLE);
  const featureRows = (featureTable?.rows || []).filter(matches);

  const tables = (result.tables || []).map((table) => {
    if (table.title === FEATURE_TABLE_TITLE) return { ...table, rows: featureRows };
    if (table.title === DISTRIBUTION_TITLE) return { ...table, rows: distributionRows(featureRows) };
    if (table.title === COMPOSITION_TITLE) return { ...table, rows: compositionRows(featureRows) };
    if (table.title === MISSING_TITLE) return { ...table, rows: (table.rows || []).filter(matches) };
    return table;
  });

  return { ...result, tables };
}

export function unavailableMessage(result) {
  const label = result?.status === 'failed' ? 'Analysis failed' : 'Insufficient data';
  const reasons = result?.reasons?.length ? result.reasons.join(' ') : 'No details provided.';
  return `${label}: ${reasons}`;
}

export function buildReport(dataset, result, filters = {}, origin = 'default', date = new Date()) {
  return {
    meta: {
      generated_at: date.toISOString(),
      source: 'pathomap-sequence-analysis',
      source_kind: 'dataset-handoff',
      origin,
    },
    dataset: {
      effectors_count: dataset?.effectors?.length || 0,
      origin,
    },
    filters: { ...filters },
    result: filterResult(result, filters),
  };
}

export function featureMatrixCsv(result, filters = {}, context = {}, date = new Date()) {
  const filtered = filterResult(result, filters);
  const table = (filtered?.tables || []).find((item) => item.title === FEATURE_TABLE_TITLE);
  const baseKeys = [
    'entity_id',
    'effector',
    'pathogen',
    'phenotype',
    'sequence_length',
    'molecular_weight_da',
    'isoelectric_point',
    'gravy_score',
    'unknown_residues',
  ];
  const columns = [
    ...baseKeys.map((key) => ({ key, label: key })),
    ...RESIDUES.map((aa) => ({ key: `aa_${aa}`, label: `aa_${aa}` })),
  ];
  const meta = [
    '# source=pathomap-sequence-analysis',
    `# generated_at=${date.toISOString()}`,
    `# status=${filtered?.status || 'unknown'}`,
    `# origin=${context.origin || 'default'}`,
    `# effectors=${context.effectors ?? datasetEffectorCount(context)}`,
    `# filters=${JSON.stringify(filters)}`,
  ];
  return `${meta.join('\n')}\n${toCsv(columns, table?.rows || [])}`;
}

function datasetEffectorCount(context) {
  return context.dataset?.effectors?.length || 0;
}
