/*
  protein-network-view.js - Pure chart data builders for the Protein Network
  Analysis page. Centrality is graph structure, not biological importance.
*/

import { escapeXml } from '../utils/export.js';
import {
  buildModuleReport,
  filterResultTable,
  firstRows,
  metricValue,
  numeric,
} from './module-view-utils.js';

export const NODE_TABLE_TITLE = 'Node attributes';

export function filterProteinNetworkResult(result, filters = {}) {
  return filterResultTable(result, NODE_TABLE_TITLE, filters, ['node'], { nodeType: 'type' });
}

export function buildHubData(resultOrRows, limit = 10) {
  const rows = [...(Array.isArray(resultOrRows) ? resultOrRows : firstRows(resultOrRows))]
    .filter((row) => row?.node)
    .sort((a, b) => numeric(b.degree) - numeric(a.degree));
  const size = Math.max(1, Math.min(30, Math.floor(limit) || 10));
  const items = rows.slice(0, size).map((row) => ({
    id: String(row.node),
    node: String(row.node),
    type: String(row.type || ''),
    degree: numeric(row.degree),
    betweenness: numeric(row.betweenness),
    closeness: numeric(row.closeness),
    component: numeric(row.component),
  }));

  return { items, total: rows.length, hidden: Math.max(0, rows.length - size) };
}

export function buildDegreeHistogram(resultOrRows, binCount = 8) {
  const rows = Array.isArray(resultOrRows) ? resultOrRows : firstRows(resultOrRows);
  const degrees = rows.map((row) => numeric(row.degree)).filter((value) => value > 0);
  const size = Math.max(2, Math.min(16, Math.floor(binCount) || 8));
  const max = Math.max(1, ...degrees);
  const step = Math.max(1, Math.ceil(max / size));
  const bins = Array.from({ length: size }, (_, index) => ({
    start: index * step,
    end: (index + 1) * step,
    count: 0,
  }));

  degrees.forEach((degree) => {
    const index = Math.min(size - 1, Math.floor(degree / step));
    bins[index].count += 1;
  });

  return { bins, total: degrees.length, max };
}

export function buildTypeCounts(resultOrRows) {
  const rows = Array.isArray(resultOrRows) ? resultOrRows : firstRows(resultOrRows);
  const counts = new Map();
  rows.forEach((row) => {
    const type = String(row.type || 'unspecified');
    counts.set(type, (counts.get(type) || 0) + 1);
  });
  return [...counts.entries()]
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
}

export function buildComponentSizes(resultOrRows) {
  const rows = Array.isArray(resultOrRows) ? resultOrRows : firstRows(resultOrRows);
  const counts = new Map();
  rows.forEach((row) => {
    const component = numeric(row.component);
    counts.set(component, (counts.get(component) || 0) + 1);
  });
  return [...counts.entries()]
    .map(([component, nodes]) => ({ component, nodes }))
    .sort((a, b) => b.nodes - a.nodes || a.component - b.component);
}

const TYPE_TOKENS = new Map([
  ['effector', 'effector'],
  ['pathogen', 'pathogen'],
  ['host protein', 'host-protein'],
  ['host', 'host'],
  ['target', 'target'],
]);

function typeToken(value) {
  const key = String(value || '').trim().toLowerCase();
  if (TYPE_TOKENS.has(key)) return TYPE_TOKENS.get(key);
  return key.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'other';
}

function decimal(value, places = 1) {
  return Number(numeric(value).toFixed(places));
}

export function buildProteinNetworkVisualMarkup(result) {
  const rows = firstRows(result);
  if (!rows.length) return '';

  const components = buildComponentSizes(rows);
  const types = buildTypeCounts(rows);
  const maxNodes = Math.max(1, ...components.map((item) => item.nodes));
  const rowsByComponent = new Map();

  rows.forEach((row) => {
    const component = numeric(row.component);
    if (!rowsByComponent.has(component)) rowsByComponent.set(component, []);
    rowsByComponent.get(component).push(row);
  });

  const islands = components.map(({ component, nodes }) => {
    const hubs = buildHubData(rowsByComponent.get(component) || [], 3).items;
    const maxDegree = Math.max(1, ...hubs.map((hub) => hub.degree));
    // Square-root scaling keeps larger components visually proportional.
    const scale = Math.sqrt(nodes / maxNodes);
    const diameter = decimal(10.5 + scale * 8.5, 2);

    const rings = hubs.map((hub, index) => {
      const token = typeToken(hub.type);
      // Base 36% plus degree share up to 90% gives higher-degree hubs larger rings.
      const ringSize = decimal(36 + (hub.degree / maxDegree) * 54);
      const angle = decimal((index * 137) % 360, 0);
      const title = `Hub ${index + 1}: ${hub.node} · ${hub.type || 'unspecified'} · degree ${hub.degree}`;
      return `<span class="pna-orbit-ring pna-orbit-ring--${token}" style="--orbit-size:${ringSize}%;--orbit-layer:${hubs.length - index};--orbit-angle:${angle}deg" title="${escapeXml(title)}" aria-hidden="true"></span>`;
    }).join('');

    const hubChips = hubs.map((hub, index) => {
      const token = typeToken(hub.type);
      return `<span class="pna-hub-chip pna-hub-chip--${token}"><span class="pna-hub-rank">${index + 1}</span><span class="pna-hub-name">${escapeXml(hub.node)}</span><span class="pna-hub-degree">degree ${escapeXml(hub.degree)}</span></span>`;
    }).join('');

    const hubSummary = hubs.map((hub) => `${hub.node}, degree ${hub.degree}, ${hub.type || 'unspecified'}`).join('; ') || 'no ranked hubs';
    const orbitLabel = `Component ${component}: ${nodes} nodes; ${hubSummary}.`;

    return `<article class="pna-island" data-component="${escapeXml(component)}" style="--island-scale:${decimal(scale, 3)};--island-diameter:${diameter}rem">
        <header class="pna-island-label">
          <span class="pna-island-name">Component ${escapeXml(component)}</span>
          <strong class="pna-island-count">${escapeXml(nodes)} node${nodes === 1 ? '' : 's'}</strong>
        </header>
        <div class="pna-island-orbit" role="img" aria-label="${escapeXml(orbitLabel)}">
          <span class="pna-island-core" aria-hidden="true"></span>
          ${rings}
        </div>
        ${hubChips ? `<div class="pna-hub-strip">${hubChips}</div>` : ''}
      </article>`;
  }).join('');

  const legend = types.map(({ type, count }) => {
    const token = typeToken(type);
    return `<span class="pna-type-key pna-type-key--${token}"><span class="pna-type-dot" aria-hidden="true"></span>${escapeXml(type)} <span class="pna-type-count">${escapeXml(count)}</span></span>`;
  }).join('');

  const summary = `${components.length} island${components.length === 1 ? '' : 's'} · ${rows.length} node${rows.length === 1 ? '' : 's'} · ${types.length} node type${types.length === 1 ? '' : 's'}`;

  return `<section class="pna-island-map" aria-labelledby="pna-island-map-title">
      <div class="pna-island-head">
        <div>
          <h4 id="pna-island-map-title">Component islands</h4>
          <p class="pna-island-note">Each island is one connected component. Island diameter follows node count; orbital rings mark the highest-degree hubs in that component and are coloured by node type. Centrality describes graph structure, not biological importance.</p>
        </div>
        <span class="pna-island-summary">${escapeXml(summary)}</span>
      </div>
      <div class="pna-island-grid">${islands}</div>
      <div class="pna-island-legend" aria-label="Node type colours">${legend}</div>
    </section>`;
}

export function buildNetworkChartModel(result, selectedId = null) {
  const rows = firstRows(result);
  const hubs = buildHubData(rows);
  return {
    items: hubs.items,
    selectedId,
    hubs,
    histogram: buildDegreeHistogram(rows),
    types: buildTypeCounts(rows),
    components: buildComponentSizes(rows),
    metrics: {
      nodes: metricValue(result, 'Nodes'),
      edges: metricValue(result, 'Edges'),
      components: metricValue(result, 'Components'),
      largest: metricValue(result, 'Largest component'),
    },
  };
}

export function buildNetworkReport(dataset, result, filters = {}, date = new Date()) {
  return buildModuleReport({
    source: 'pathomap-protein-network-analysis',
    datasetStats: { interactions_count: dataset?.interactions?.length || 0 },
    result: filterProteinNetworkResult(result, filters),
    filters,
    date,
  });
}
