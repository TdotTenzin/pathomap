/*
  host-response-analysis.js - Entry script for the Host Response Analysis page.

  Boot:
    1. Use the one-shot dataset handed off from the workspace; otherwise show a waiting state.
    2. Run the host response analysis module on the loaded dataset.
    3. Populate stats, filters, and render the tables.
*/

import { initTheme } from '../ui/theme.js';
import { consumeQueuedDataset, consumeModuleContext, queueDatasetForModule } from '../discovery/dataset-handoff.js';
import { runDiscovery } from '../discovery/engine.js';
import { downloadText, timestampSlug } from '../utils/export.js';
import { buildHostResponseReport, buildHostResponseVisualMarkup, filterHostResponseResult } from './host-response-view.js';
import { createHostResponseCharts } from '../views/host-response-charts.js';
import { bindHandoffLinks, renderHandoffPanel, renderProvenancePanel } from './cross-module.js';

initTheme();

const MODULE_ID = 'host-response-analysis';

const state = {
    dataset: null,
    datasetOrigin: 'default',
    result: null,
    filteredRows: [],
    context: null,
    filters: {
        search: '',
        process: '',
        pathogen: '',
    },
    visualGroup: 'mechanism',
};

const els = {
    search: document.getElementById('hra-search'),
    process: document.getElementById('hra-process'),
    reset: document.getElementById('hra-reset'),
    statsStatus: document.getElementById('hra-stats-status'),
    tableSource: document.getElementById('hra-table-source'),
    tableStatus: document.getElementById('hra-table-status'),
    tableEmpty: document.getElementById('hra-table-empty'),
    tablesContent: document.getElementById('hra-tables-content'),
    download: document.getElementById('hra-download'),
    chartSource: document.getElementById('hra-chart-source'),
    chartStatus: document.getElementById('hra-chart-status'),
    chartCanvas: document.getElementById('hra-chart-canvas'),
    chartEmpty: document.getElementById('hra-chart-empty'),
    chartLegend: document.getElementById('hra-chart-legend'),
    chartDetails: document.getElementById('hra-chart-details'),
    downloadChart: document.getElementById('hra-download-chart-svg'),
    provenance: document.getElementById('hra-provenance'),
    bridge: document.getElementById('hra-bridge'),
};

const charts = createHostResponseCharts({
    canvas: els.chartCanvas,
    status: els.chartStatus,
    empty: els.chartEmpty,
    legend: els.chartLegend,
    details: els.chartDetails,
    download: els.downloadChart,
    onSelect(process) {
        state.filters.process = process || '';
        if (els.process) els.process.value = state.filters.process;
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
        setStat('processes', '—');
        setStat('proteins', '—');
        setStat('mechanisms', '—');
        return;
    }

    result.metrics.forEach((metric) => {
        const keyMap = {
            'Processes represented': 'processes',
            'Effector-linked proteins': 'proteins',
            'Mechanisms recorded': 'mechanisms',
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
    if (!result || !result.tables) {
        els.tablesContent.innerHTML = '';
        return;
    }

    els.tablesContent.innerHTML = buildHostResponseVisualMarkup(result, { groupBy: state.visualGroup });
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

    const processTable = result.tables.find((t) => t.title === 'Affected processes');
    if (!processTable) return;

    const processes = [...new Set(processTable.rows.map((row) => row.process).filter(Boolean))].sort();
    populateSelect(els.process, processes, 'All processes');
}

function applyFilters() {
    if (!state.result) return;

    const filteredResult = filterHostResponseResult(state.result, state.filters);
    const filtered = filteredResult.tables?.find((table) => table.title === 'Affected processes')?.rows || [];

    renderTables(filteredResult);
    renderCharts(filteredResult);

    if (els.tableEmpty) {
        els.tableEmpty.hidden = filtered.length > 0;
    }
}

function clearFilters() {
    state.filters = {
        search: '',
        process: '',
        pathogen: '',
    };

    if (els.search) els.search.value = '';
    if (els.process) els.process.value = '';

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

    els.process?.addEventListener('change', (event) => {
        state.filters.process = event.target.value;
        applyFilters();
    });

    els.reset?.addEventListener('click', clearFilters);

    els.tablesContent?.addEventListener('change', (event) => {
        const select = event.target?.closest?.('[data-hra-group-select]');
        if (!select || els.tablesContent.contains?.(select) === false) return;
        state.visualGroup = select.value;
        if (state.result) renderTables(state.result);
    });
}

function downloadResult() {
    if (!state.result || !state.dataset) return;

    const report = buildHostResponseReport(state.dataset, state.result, state.filters, new Date());

    downloadText(
        JSON.stringify(report, null, 2),
        `pathomap-host-response-analysis-${timestampSlug()}.json`,
        'application/json;charset=utf-8'
    );
}

function downloadChartSvg() {
    const svg = charts.serializeSvg();
    if (!svg) return;
    downloadText(svg, `pathomap-host-response-charts-${timestampSlug()}.svg`, 'image/svg+xml;charset=utf-8');
}

function applyContextFilters(context) {
    const carried = context?.filters || {};
    state.filters = {
        search: carried.search || '',
        process: carried.process || '',
        pathogen: carried.pathogen || '',
    };
    if (els.search) els.search.value = state.filters.search;
    if (els.process) els.process.value = state.filters.process;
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
    populateSelect(els.process, [], 'All processes');
}

function showDataset(dataset) {
    state.dataset = dataset;
    state.datasetOrigin = 'handoff';
    state.context = consumeModuleContext(MODULE_ID);

    const results = runDiscovery(dataset);
    state.result = results.modules.find((module) => module.id === 'host-response-analysis') || null;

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
