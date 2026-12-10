/*
  comparative-pathogen-analysis.js - Entry script for the Comparative Pathogen Analysis page.

  Boot:
    1. Use the one-shot dataset handed off from the workspace; otherwise show a waiting state.
    2. Run the comparative pathogen analysis module on the loaded dataset.
    3. Populate stats, filters, and render the tables.
*/

import { initTheme } from '../ui/theme.js';
import { consumeQueuedDataset, consumeModuleContext, queueDatasetForModule } from '../discovery/dataset-handoff.js';
import { runDiscovery } from '../discovery/engine.js';
import { downloadText, timestampSlug } from '../utils/export.js';
import { buildComparativeReport, buildComparativeVisualMarkup, filterComparativeResult } from './comparative-pathogen-view.js';
import { createComparativeCharts } from '../views/comparative-pathogen-charts.js';
import { bindHandoffLinks, renderHandoffPanel, renderProvenancePanel } from './cross-module.js';

initTheme();

const MODULE_ID = 'comparative-pathogen-analysis';

const state = {
    dataset: null,
    datasetOrigin: 'default',
    result: null,
    filteredRows: [],
    context: null,
    filters: {
        search: '',
        pathogen: '',
    },
};

const els = {
    search: document.getElementById('cpa-search'),
    pathogen: document.getElementById('cpa-pathogen'),
    reset: document.getElementById('cpa-reset'),
    statsStatus: document.getElementById('cpa-stats-status'),
    tableSource: document.getElementById('cpa-table-source'),
    tableStatus: document.getElementById('cpa-table-status'),
    tableEmpty: document.getElementById('cpa-table-empty'),
    tablesContent: document.getElementById('cpa-tables-content'),
    download: document.getElementById('cpa-download'),
    chartSource: document.getElementById('cpa-chart-source'),
    chartStatus: document.getElementById('cpa-chart-status'),
    chartCanvas: document.getElementById('cpa-chart-canvas'),
    chartEmpty: document.getElementById('cpa-chart-empty'),
    chartLegend: document.getElementById('cpa-chart-legend'),
    chartDetails: document.getElementById('cpa-chart-details'),
    downloadChart: document.getElementById('cpa-download-chart-svg'),
    provenance: document.getElementById('cpa-provenance'),
    bridge: document.getElementById('cpa-bridge'),
};

const charts = createComparativeCharts({
    canvas: els.chartCanvas,
    status: els.chartStatus,
    empty: els.chartEmpty,
    legend: els.chartLegend,
    details: els.chartDetails,
    download: els.downloadChart,
    onSelect(pathogen) {
        selectPathogen(pathogen);
    },
});

let searchTimer = null;

function selectPathogen(pathogen) {
    const next = state.filters.pathogen === pathogen ? '' : pathogen || '';
    state.filters.pathogen = next;
    if (els.pathogen) els.pathogen.value = next;
    applyFilters();
}

function bindVisualSelection() {
    if (!els.tablesContent?.addEventListener) return;

    els.tablesContent.addEventListener('click', (event) => {
        const row = event.target?.closest?.('[data-chart-id]');
        if (!row || !els.tablesContent.contains(row)) return;
        selectPathogen(row.getAttribute('data-chart-id'));
    });

    els.tablesContent.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const row = event.target?.closest?.('[data-chart-id]');
        if (!row || !els.tablesContent.contains(row)) return;
        event.preventDefault();
        selectPathogen(row.getAttribute('data-chart-id'));
    });
}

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
        setStat('pathogens', '—');
        setStat('effectors', '—');
        setStat('targets', '—');
        setStat('clusters', '—');
        return;
    }

    result.metrics.forEach((metric) => {
        const keyMap = {
            'Pathogens compared': 'pathogens',
            'Effectors compared': 'effectors',
            'Targeted host proteins': 'targets',
            'Effector clusters': 'clusters',
        };
        const key = keyMap[metric.label];
        if (key) setStat(key, metric.value);
    });
}

function renderSourceNote() {
    let message = 'Source details appear once a dataset is loaded.';

    if (state.dataset) {
        const origin = state.datasetOrigin === 'handoff' ? 'Workspace dataset' : 'Curated dataset';
        const count = state.dataset?.pathogens?.length || 0;
        message = `${origin} · Analysis of ${count} pathogen(s).`;
    }

    if (els.tableSource) els.tableSource.textContent = message;
    if (els.chartSource) els.chartSource.textContent = message;
}

function renderTables(result, selectedId = null) {
    if (!result || !result.tables) {
        els.tablesContent.innerHTML = '';
        return;
    }

    els.tablesContent.innerHTML = buildComparativeVisualMarkup(result, selectedId);
    if (els.tableStatus) {
        els.tableStatus.textContent = 'Repertoire ledger · click a pathogen to filter';
    }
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

    const repertoireTable = result.tables.find((t) => t.title === 'Shared and unique repertoire');
    if (!repertoireTable) return;

    const pathogens = [...new Set(repertoireTable.rows.map((row) => row.pathogen).filter(Boolean))].sort();
    populateSelect(els.pathogen, pathogens, 'All pathogens');
}

function applyFilters() {
    if (!state.result) return;

    const filteredResult = filterComparativeResult(state.result, state.filters);
    const filtered = filteredResult.tables?.find((table) => table.title === 'Shared and unique repertoire')?.rows || [];

    renderTables(filteredResult, state.filters.pathogen);
    renderCharts(filteredResult);

    if (els.tableEmpty) {
        els.tableEmpty.hidden = filtered.length > 0;
    }
}

function clearFilters() {
    state.filters = {
        search: '',
        pathogen: '',
    };

    if (els.search) els.search.value = '';
    if (els.pathogen) els.pathogen.value = '';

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

    els.pathogen?.addEventListener('change', (event) => {
        state.filters.pathogen = event.target.value;
        applyFilters();
    });

    els.reset?.addEventListener('click', clearFilters);
}

function downloadResult() {
    if (!state.result || !state.dataset) return;

    const report = buildComparativeReport(state.dataset, state.result, state.filters, new Date());

    downloadText(
        JSON.stringify(report, null, 2),
        `pathomap-comparative-pathogen-analysis-${timestampSlug()}.json`,
        'application/json;charset=utf-8'
    );
}

function downloadChartSvg() {
    const svg = charts.serializeSvg();
    if (!svg) return;
    downloadText(svg, `pathomap-comparative-charts-${timestampSlug()}.svg`, 'image/svg+xml;charset=utf-8');
}

function showWaitingState() {
    renderStats(null);
    renderSourceNote();
    setPageStatus('No dataset on this page. Load data in the Workspace, then open this module.');
    if (els.tableStatus) els.tableStatus.textContent = 'Waiting for data';
    if (els.tableEmpty) els.tableEmpty.hidden = false;
    els.tablesContent.innerHTML = '';
    els.download.disabled = true;
    charts.clear('Waiting for data');
    populateSelect(els.pathogen, [], 'All pathogens');
}

function showDataset(dataset) {
    state.dataset = dataset;
    state.datasetOrigin = 'handoff';

    const results = runDiscovery(dataset);
    state.result = results.modules.find((module) => module.id === 'comparative-pathogen-analysis') || null;

    if (!state.result || state.result.status !== 'complete') {
        showWaitingState();
        return;
    }

    renderStats(state.result);
    renderSourceNote();
    setPageStatus('');
    if (els.tableStatus) els.tableStatus.textContent = '';
    if (els.tableEmpty) els.tableEmpty.hidden = true;
    renderTables(state.result);
    charts.clearSelection();
    renderCharts(state.result);
    populateFilters(state.result);
    els.download.disabled = false;
    if (els.downloadChart) els.downloadChart.disabled = false;
}

// Initialize
showWaitingState();

// Bind events
bindFilters();
bindVisualSelection();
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
