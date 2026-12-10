/*
  comparative-pathogen-view.js - Pure chart data builders for the Comparative
  Pathogen Analysis page. Similarity is descriptive Jaccard overlap only.
*/

import { escapeXml } from '../utils/export.js';
import {
  buildModuleReport,
  filterResultTable,
  metricValue,
  numeric,
  rowsForTitle,
} from './module-view-utils.js';

export const REPERTOIRE_TITLE = 'Shared and unique repertoire';
export const SIMILARITY_TITLE = 'Effector similarity (Jaccard)';
export const CLUSTER_TITLE = 'Descriptive clusters';

export function filterComparativeResult(result, filters = {}) {
  const filtered = filterResultTable(result, REPERTOIRE_TITLE, filters, ['pathogen']);
  if (!filtered?.tables) return filtered;
  const repertoire = filtered.tables.find((table) => table.title === REPERTOIRE_TITLE);
  if (!repertoire) return filtered;
  return {
    ...filtered,
    tables: [repertoire, ...filtered.tables.filter((table) => table !== repertoire)],
  };
}

export function buildRepertoireData(resultOrRows, limit = 12) {
  const sourceRows = Array.isArray(resultOrRows)
    ? resultOrRows
    : rowsForTitle(resultOrRows, REPERTOIRE_TITLE);
  const rows = [...sourceRows]
    .filter((row) => row?.pathogen)
    .sort((a, b) => numeric(b.effectors) - numeric(a.effectors));
  // Clamp display limit to 30 items; floor of 1 prevents empty display.
  const size = Math.max(1, Math.min(30, Math.floor(limit) || 12));
  const items = rows.slice(0, size).map((row) => ({
    id: String(row.pathogen),
    pathogen: String(row.pathogen),
    effectors: numeric(row.effectors),
    shared: numeric(row.shared),
    unique: numeric(row.unique),
    targets: numeric(row.targets),
  }));

  return { items, total: rows.length, hidden: Math.max(0, rows.length - size) };
}

export function buildSimilarityData(result, limit = 10) {
  const table = result?.tables?.find((item) => item.title === SIMILARITY_TITLE);
  const columns = (table?.columns || []).filter((column) => column.key !== 'pathogen');
  // Clamp display limit to 12 items; floor of 1 prevents empty display.
  const size = Math.max(1, Math.min(12, Math.floor(limit) || 10));
  const pathogens = (table?.rows || []).slice(0, size).map((row) => ({
    id: String(row.pathogen),
    label: String(row.pathogen),
  }));
  const cells = [];

  pathogens.forEach((pathogen, rowIndex) => {
    columns.slice(0, size).forEach((column, colIndex) => {
      const source = table.rows[rowIndex];
      cells.push({
        row: pathogen.id,
        column: String(column.key),
        label: String(column.label || column.key),
        value: numeric(source?.[column.key]),
        diagonal: rowIndex === colIndex,
      });
    });
  });

  return { pathogens, cells, totalPathogens: (table?.rows || []).length };
}

export function buildClusterData(result) {
  return rowsForTitle(result, CLUSTER_TITLE).map((row) => ({
    cluster: String(row.cluster || ''),
    pathogens: String(row.pathogens || ''),
    meanEffectors: numeric(row.mean_effectors),
  }));
}

// Default limits balance chart detail vs render cost.
const DEFAULT_LEDGER_LIMIT = 12;
const DEFAULT_SIMILARITY_LIMIT = 10;

function splitPathogenNames(value) {
  return String(value || '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
}

function share(value, max) {
  if (!max) return 0;
  return Math.max(0, Math.min(100, (numeric(value) / max) * 100));
}

function percentText(value) {
  return `${value.toFixed(1)}%`;
}

export function buildComparativeVisualModel(result, options = {}) {
  const repertoire = buildRepertoireData(result, options.ledgerLimit ?? DEFAULT_LEDGER_LIMIT);
  const similarity = buildSimilarityData(result, options.similarityLimit ?? DEFAULT_SIMILARITY_LIMIT);
  const clusters = buildClusterData(result);

  const clusterByPathogen = new Map();
  const membersByCluster = new Map();
  clusters.forEach((cluster) => {
    membersByCluster.set(cluster.cluster, []);
    splitPathogenNames(cluster.pathogens).forEach((name) => {
      if (!clusterByPathogen.has(name)) clusterByPathogen.set(name, cluster);
    });
  });

  const unclustered = [];
  repertoire.items.forEach((item) => {
    const cluster = clusterByPathogen.get(item.pathogen);
    if (cluster) membersByCluster.get(cluster.cluster).push(item);
    else unclustered.push(item);
  });

  const visibleIds = new Set(repertoire.items.map((item) => item.id));
  const hiddenRows = rowsForTitle(result, REPERTOIRE_TITLE)
    .filter((row) => !visibleIds.has(String(row.pathogen)));
  const hidden = {
    count: repertoire.hidden,
    effectors: hiddenRows.reduce((sum, row) => sum + numeric(row.effectors), 0),
    shared: hiddenRows.reduce((sum, row) => sum + numeric(row.shared), 0),
    unique: hiddenRows.reduce((sum, row) => sum + numeric(row.unique), 0),
    targets: hiddenRows.reduce((sum, row) => sum + numeric(row.targets), 0),
  };
  const maxEffectors = Math.max(1, ...repertoire.items.map((item) => numeric(item.effectors)));

  return {
    repertoire,
    similarity,
    clusters,
    membersByCluster,
    unclustered,
    hidden,
    maxEffectors,
  };
}

function renderLedgerRow(item, maxEffectors, selectedId) {
  const selected = item.id === selectedId;
  const sharedWidth = share(item.shared, maxEffectors);
  const uniqueWidth = share(item.unique, maxEffectors);
  const targetPosition = share(item.targets, maxEffectors);
  const label = escapeXml(item.pathogen);

  return `
        <li class="cpa-ledger-row">
          <button type="button" class="cpa-ledger-hit${selected ? ' is-selected' : ''}"
            data-chart-id="${escapeXml(item.id)}" aria-pressed="${selected ? 'true' : 'false'}"
            aria-label="Filter by ${label}: ${item.shared} shared, ${item.unique} unique, ${item.targets} host targets">
            <span class="cpa-ledger-node" aria-hidden="true"></span>
            <span class="cpa-ledger-name">${label}</span>
            <span class="cpa-ledger-track" aria-hidden="true">
              <span class="cpa-ledger-shared" style="width: ${escapeXml(percentText(sharedWidth))}"></span>
              <span class="cpa-ledger-unique" style="width: ${escapeXml(percentText(uniqueWidth))}"></span>
              <span class="cpa-ledger-target" style="left: ${escapeXml(percentText(targetPosition))}"></span>
            </span>
            <span class="cpa-ledger-total">${item.effectors} effectors</span>
            <span class="cpa-ledger-targets">${item.targets} targets</span>
          </button>
        </li>`;
}

function renderConstellation(cluster, members, maxEffectors, selectedId) {
  const memberCount = splitPathogenNames(cluster.pathogens).length;
  const hiddenCount = Math.max(0, memberCount - members.length);
  const rows = members.map((item) => renderLedgerRow(item, maxEffectors, selectedId)).join('');

  return `
      <section class="cpa-constellation" data-cluster="${escapeXml(cluster.cluster)}">
        <header class="cpa-constellation-head">
          <span class="cpa-constellation-star" aria-hidden="true"></span>
          <strong>Cluster ${escapeXml(cluster.cluster)}</strong>
          <span class="cpa-constellation-meta">${memberCount} pathogens · mean ${cluster.meanEffectors} effectors</span>
        </header>
        ${rows ? `<ol class="cpa-ledger-list">${rows}
        </ol>` : ''}
        ${hiddenCount ? `<p class="cpa-constellation-more">+ ${hiddenCount} cluster member${hiddenCount === 1 ? '' : 's'} outside the top ledger</p>` : ''}
      </section>`;
}

function renderSimilarityRow(pathogen, cells) {
  const links = cells
    .filter((cell) => cell.row === pathogen.id && !cell.diagonal && numeric(cell.value) > 0)
    .sort((a, b) => numeric(b.value) - numeric(a.value))
    .slice(0, 3);
  const linkMarkup = links.length
    ? links.map((cell) => `
            <span class="cpa-similarity-link" style="--similarity: ${escapeXml(percentText(numeric(cell.value) * 100))}">
              <span class="cpa-similarity-fill" aria-hidden="true"></span>
              <span class="cpa-similarity-neighbor">${escapeXml(cell.label)}</span>
              <span class="cpa-similarity-value">${numeric(cell.value).toFixed(2)}</span>
            </span>`).join('')
    : '<span class="cpa-similarity-none">No overlap in the sampled neighbors</span>';

  return `
        <div class="cpa-similarity-row">
          <span class="cpa-similarity-source">${escapeXml(pathogen.label)}</span>
          <div class="cpa-similarity-links">${linkMarkup}
          </div>
        </div>`;
}

export function buildComparativeVisualMarkup(result, selectedId = null, options = {}) {
  const model = buildComparativeVisualModel(result, options);
  if (!model.repertoire.items.length) return '';

  const constellations = model.clusters
    .map((cluster) => renderConstellation(
      cluster,
      model.membersByCluster.get(cluster.cluster) || [],
      model.maxEffectors,
      selectedId
    ))
    .join('');
  const unclustered = model.unclustered.length
    ? `
      <section class="cpa-constellation cpa-constellation--unclustered">
        <header class="cpa-constellation-head">
          <span class="cpa-constellation-star" aria-hidden="true"></span>
          <strong>Outside descriptive clusters</strong>
        </header>
        <ol class="cpa-ledger-list">${model.unclustered
          .map((item) => renderLedgerRow(item, model.maxEffectors, selectedId))
          .join('')}
        </ol>
      </section>`
    : '';
  const other = model.hidden.count
    ? `
      <div class="cpa-other-pathogens">
        <span class="cpa-other-label">Other pathogens</span>
        <span class="cpa-other-count">${model.hidden.count} not shown</span>
        <span class="cpa-other-meta">${model.hidden.effectors} effectors · ${model.hidden.shared} shared · ${model.hidden.unique} unique · ${model.hidden.targets} host targets</span>
      </div>`
    : '';
  const similarityRows = model.similarity.pathogens
    .map((pathogen) => renderSimilarityRow(pathogen, model.similarity.cells))
    .join('');
  const clusterNodes = model.clusters.map((cluster) => `
          <div class="cpa-cluster-node" data-cluster="${escapeXml(cluster.cluster)}">
            <span class="cpa-cluster-index-dot" aria-hidden="true"></span>
            <strong>Cluster ${escapeXml(cluster.cluster)}</strong>
            <span>${splitPathogenNames(cluster.pathogens).length} pathogens · ${cluster.meanEffectors} mean effectors</span>
          </div>`).join('');

  return `
  <section class="cpa-visual-section cpa-repertoire-visual" aria-labelledby="cpa-repertoire-visual-title">
    <div class="cpa-visual-head">
      <h4 id="cpa-repertoire-visual-title">Shared and unique repertoire</h4>
      <p class="cpa-visual-note">Top ${model.repertoire.items.length} of ${model.repertoire.total} pathogens · solid bar = shared effectors, faded bar = unique, dot = host targets.</p>
    </div>
    <div class="cpa-ledger-legend" aria-label="Repertoire ledger legend">
      <span class="cpa-ledger-key cpa-ledger-key--shared">Shared</span>
      <span class="cpa-ledger-key cpa-ledger-key--unique">Unique</span>
      <span class="cpa-ledger-key cpa-ledger-key--target">Host targets</span>
    </div>
    <div class="cpa-cluster-field">${constellations}${unclustered}${other}
    </div>
  </section>

  <section class="cpa-visual-section cpa-similarity-visual" aria-labelledby="cpa-similarity-visual-title">
    <div class="cpa-visual-head">
      <h4 id="cpa-similarity-visual-title">Effector similarity (Jaccard)</h4>
      <p class="cpa-visual-note">Top ${model.similarity.pathogens.length} of ${model.similarity.totalPathogens} pathogens · links show the three strongest sampled overlaps. Descriptive only.</p>
    </div>
    <div class="cpa-similarity-list">${similarityRows}
    </div>
  </section>

  <section class="cpa-visual-section cpa-cluster-visual" aria-labelledby="cpa-cluster-visual-title">
    <div class="cpa-visual-head">
      <h4 id="cpa-cluster-visual-title">Descriptive clusters</h4>
      <p class="cpa-visual-note">Cluster nodes are descriptive groupings, not evolutionary relatedness.</p>
    </div>
    <div class="cpa-cluster-rail">${clusterNodes}
    </div>
  </section>`;
}

export function buildComparativeChartModel(result, selectedId = null) {
  const repertoire = buildRepertoireData(rowsForTitle(result, REPERTOIRE_TITLE));
  return {
    items: repertoire.items,
    repertoire,
    similarity: buildSimilarityData(result),
    clusters: buildClusterData(result),
    metrics: {
      pathogens: metricValue(result, 'Pathogens compared'),
      effectors: metricValue(result, 'Effectors compared'),
      targets: metricValue(result, 'Targeted host proteins'),
      clusters: metricValue(result, 'Effector clusters'),
    },
  };
}

export function buildComparativeReport(dataset, result, filters = {}, date = new Date()) {
  return buildModuleReport({
    source: 'pathomap-comparative-pathogen-analysis',
    datasetStats: { pathogens_count: dataset?.pathogens?.length || 0 },
    result: filterComparativeResult(result, filters),
    filters,
    date,
  });
}
