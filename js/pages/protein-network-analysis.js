/*
  protein-network-analysis.js - Entry script for the Protein Network Analysis page.

  Boot:
    1. Use the one-shot dataset handed off from the workspace; otherwise show a waiting state.
    2. Run the protein network analysis module on the loaded dataset.
    3. Populate stats, filters, and render the tables.
*/

import { initTheme } from '../ui/theme.js';
import { consumeQueuedDataset, consumeModuleContext, queueDatasetForModule } from '../discovery/dataset-handoff.js';
import { runDiscovery } from '../discovery/engine.js';
import { downloadText, timestampSlug } from '../utils/export.js';
import {
  buildNetworkReport,
  buildProteinNetworkVisualMarkup,
  filterProteinNetworkResult,
} from './protein-network-view.js';
import { createProteinNetworkCharts } from '../views/protein-network-charts.js';
import { bindHandoffLinks, renderHandoffPanel, renderProvenancePanel } from './cross-module.js';

initTheme();

const MODULE_ID = 'protein-network-analysis';

const state = {
    dataset: null,
    datasetOrigin: 'default',
    result: null,
    filteredRows: [],
    context: null,
    filters: {
        search: '',
        nodeType: '',
    },
};

const els = {
    search: document.getElementById('pna-search'),
    nodeType: document.getElementById('pna-node-type'),
    reset: document.getElementById('pna-reset'),
    statsStatus: document.getElementById('pna-stats-status'),
    tableSource: document.getElementById('pna-table-source'),
    tableStatus: document.getElementById('pna-table-status'),
    tableEmpty: document.getElementById('pna-table-empty'),
    tablesContent: document.getElementById('pna-tables-content'),
    download: document.getElementById('pna-download'),
    chartSource: document.getElementById('pna-chart-source'),
    chartStatus: document.getElementById('pna-chart-status'),
    chartCanvas: document.getElementById('pna-chart-canvas'),
    chartEmpty: document.getElementById('pna-chart-empty'),
    chartLegend: document.getElementById('pna-chart-legend'),
    chartDetails: document.getElementById('pna-chart-details'),
    downloadChart: document.getElementById('pna-download-chart-svg'),
    provenance: document.getElementById('pna-provenance'),
    bridge: document.getElementById('pna-bridge'),
};

const charts = createProteinNetworkCharts({
    canvas: els.chartCanvas,
    status: els.chartStatus,
    empty: els.chartEmpty,
    legend: els.chartLegend,
    details: els.chartDetails,
    download: els.downloadChart,
    onSelect(node) {
        state.filters.search = node || '';
        if (els.search) els.search.value = state.filters.search;
        applyFilters();
    },
});

let searchTimer = null;

function setStat(key, value) {
    const el = document.querySelector(`[data-stat="${key}"]`);
    if (el) el.textContent = value;
}

function setPageStatus(message) {
    if (!els.statsStatus) return;
    els.statsStatus.textContent = message || '';
    els.statsStatus.hidden = !message;
}

function renderStats(result) {
    if (!result) {
        setStat('nodes', '—');
        setStat('edges', '—');
        setStat('components', '—');
        setStat('largest-component', '—');
        return;
    }

    result.metrics.forEach((metric) => {
        const keyMap = {
            'Nodes': 'nodes',
            'Edges': 'edges',
            'Components': 'components',
            'Largest component': 'largest-component',
        };
        const key = keyMap[metric.label];
        if (key) setStat(key, metric.value);
    });
}

function renderSourceNote() {
    let message = 'Source details appear once a dataset is loaded.';

    if (state.dataset) {
        const origin = state.datasetOrigin === 'handoff' ? 'Workspace dataset' : 'Curated dataset';
        const count = state.dataset?.interactions?.length || 0;
        message = `${origin} · Analysis of ${count} interaction(s).`;
    }

    if (els.tableSource) els.tableSource.textContent = message;
    if (els.chartSource) els.chartSource.textContent = message;
}

function renderTables(result) {
    els.tablesContent.innerHTML = buildProteinNetworkVisualMarkup(result);
}

function renderCharts(result) {
    charts.render(result);
}

function populateSelect(select, values, allLabel) {
    if (!select) return;
    const current = select.value;
    select.replaceChildren();

    const all = document.createElement('option');
    all.value = '';
    all.textContent = allLabel;
    select.appendChild(all);

    values.forEach((value) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = value;
        select.appendChild(option);
    });

    if ([...select.options].some((option) => option.value === current)) {
        select.value = current;
    }
}

function populateFilters(result) {
    if (!result || !result.tables) return;

    const primaryTable = result.tables[0];
    if (!primaryTable) return;

    const nodeTypes = [...new Set(primaryTable.rows.map((row) => row.type).filter(Boolean))].sort();
    populateSelect(els.nodeType, nodeTypes, 'All node types');
}

function applyFilters() {
    if (!state.result) return;

    const filteredResult = filterProteinNetworkResult(state.result, state.filters);
    const filtered = filteredResult.tables?.[0]?.rows || [];

    renderTables(filteredResult);
    renderCharts(filteredResult);

    if (els.tableEmpty) {
        els.tableEmpty.hidden = filtered.length > 0;
    }
}

function clearFilters() {
    state.filters = {
        search: '',
        nodeType: '',
    };

    if (els.search) els.search.value = '';
    if (els.nodeType) els.nodeType.value = '';

    charts.clearSelection();
    applyFilters();
    els.search?.focus();
}

function bindFilters() {
    els.search?.addEventListener('input', (event) => {
        state.filters.search = event.target.value;
        clearTimeout(searchTimer);
        // 120ms debounce balances responsiveness vs input cost.
        searchTimer = setTimeout(applyFilters, 120);
    });

    els.nodeType?.addEventListener('change', (event) => {
        state.filters.nodeType = event.target.value;
        applyFilters();
    });

    els.reset?.addEventListener('click', clearFilters);
}

function downloadResult() {
    if (!state.result || !state.dataset) return;

    const report = buildNetworkReport(state.dataset, state.result, state.filters, new Date());

    downloadText(
        JSON.stringify(report, null, 2),
        `pathomap-protein-network-analysis-${timestampSlug()}.json`,
        'application/json;charset=utf-8'
    );
}

function downloadChartSvg() {
    const svg = charts.serializeSvg();
    if (!svg) return;
    downloadText(svg, `pathomap-protein-network-charts-${timestampSlug()}.svg`, 'image/svg+xml;charset=utf-8');
}

function applyContextFilters(context) {
    const carried = context?.filters || {};
    state.filters = {
        search: carried.search || '',
        nodeType: carried.nodeType || '',
    };
    if (els.search) els.search.value = state.filters.search;
    if (els.nodeType) els.nodeType.value = state.filters.nodeType;
}

function renderCrossModule() {
    if (els.provenance) {
        els.provenance.innerHTML = renderProvenancePanel({
            dataset: state.dataset,
            origin: state.datasetOrigin,
            moduleId: MODULE_ID,
            result: state.result,
            context: state.context,
        });
        els.provenance.hidden = !els.provenance.innerHTML;
    }
    if (els.bridge) {
        els.bridge.innerHTML = renderHandoffPanel(MODULE_ID, state);
        els.bridge.hidden = !els.bridge.innerHTML;
    }
}

function showWaitingState() {
    renderStats(null);
    renderSourceNote();
    renderCrossModule();
    setPageStatus('No dataset on this page. Load data in the Workspace, then open this module.');
    if (els.tableStatus) els.tableStatus.textContent = 'Waiting for data';
    if (els.tableEmpty) els.tableEmpty.hidden = false;
    els.tablesContent.innerHTML = '';
    els.download.disabled = true;
    charts.clear('Waiting for data');
    populateSelect(els.nodeType, [], 'All node types');
}

function showDataset(dataset) {
    state.dataset = dataset;
    state.datasetOrigin = 'handoff';
    state.context = consumeModuleContext(MODULE_ID);

    const results = runDiscovery(dataset);
    state.result = results.modules.find((module) => module.id === 'protein-network-analysis') || null;

    if (!state.result || state.result.status !== 'complete') {
        showWaitingState();
        return;
    }

    renderStats(state.result);
    renderSourceNote();
    setPageStatus('');
    if (els.tableStatus) els.tableStatus.textContent = '';
    if (els.tableEmpty) els.tableEmpty.hidden = true;
    populateFilters(state.result);
    applyContextFilters(state.context);
    charts.clearSelection();
    applyFilters();
    renderCrossModule();
    els.download.disabled = false;
    if (els.downloadChart) els.downloadChart.disabled = false;
}

// Initialize
showWaitingState();

// Bind events
bindFilters();
bindHandoffLinks(els.bridge, { moduleId: MODULE_ID, getState: () => state });
els.download?.addEventListener('click', downloadResult);
els.downloadChart?.addEventListener('click', downloadChartSvg);

// Move the current dataset across module-page nav links, then clear it on
// arrival. This is a one-shot handoff, not a persistent cache.
document.querySelectorAll('.nav-module a').forEach((link) => {
    link.addEventListener('click', () => {
        if (state.dataset) queueDatasetForModule(state.dataset);
    });
});

// Consume queued dataset if available
const queued = consumeQueuedDataset();
if (queued) showDataset(queued);
