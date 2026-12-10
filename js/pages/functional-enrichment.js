/*
  functional-enrichment.js - Entry script for the Functional Enrichment page.

  Boot:
    1. Use the one-shot dataset handed off from the workspace; otherwise show a waiting state.
    2. Run the functional enrichment module on the loaded dataset.
    3. Populate stats, filters, and render the tables.
*/

import { initTheme } from '../ui/theme.js';
import { consumeQueuedDataset, consumeModuleContext, queueDatasetForModule } from '../discovery/dataset-handoff.js';
import { runDiscovery } from '../discovery/engine.js';
import { downloadText, timestampSlug } from '../utils/export.js';
import { buildEnrichmentReport, buildSignificanceLadderMarkup, filterEnrichmentResult } from './functional-enrichment-view.js';
import { createEnrichmentCharts } from '../views/enrichment-charts.js';
import { bindHandoffLinks, renderHandoffPanel, renderProvenancePanel } from './cross-module.js';

initTheme();

const MODULE_ID = 'functional-enrichment';

const state = {
    dataset: null,
    datasetOrigin: 'default',
    result: null,
    filteredRows: [],
    context: null,
    filters: {
        search: '',
        pathway: '',
        significant: '',
    },
};

const els = {
    search: document.getElementById('fe-search'),
    pathway: document.getElementById('fe-pathway'),
    significant: document.getElementById('fe-significant'),
    reset: document.getElementById('fe-reset'),
    statsStatus: document.getElementById('fe-stats-status'),
    tableSource: document.getElementById('fe-table-source'),
    tableStatus: document.getElementById('fe-table-status'),
    tableEmpty: document.getElementById('fe-table-empty'),
    tablesContent: document.getElementById('fe-tables-content'),
    download: document.getElementById('fe-download'),
    chartSource: document.getElementById('fe-chart-source'),
    chartStatus: document.getElementById('fe-chart-status'),
    chartCanvas: document.getElementById('fe-chart-canvas'),
    chartEmpty: document.getElementById('fe-chart-empty'),
    chartLegend: document.getElementById('fe-chart-legend'),
    chartDetails: document.getElementById('fe-chart-details'),
    downloadChart: document.getElementById('fe-download-chart-svg'),
    provenance: document.getElementById('fe-provenance'),
    bridge: document.getElementById('fe-bridge'),
};

const charts = createEnrichmentCharts({
    canvas: els.chartCanvas,
    status: els.chartStatus,
    empty: els.chartEmpty,
    legend: els.chartLegend,
    details: els.chartDetails,
    download: els.downloadChart,
    onSelect(pathway) {
        state.filters.pathway = pathway || '';
        if (els.pathway) els.pathway.value = state.filters.pathway;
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
        setStat('background', '—');
        setStat('query', '—');
        setStat('terms', '—');
        setStat('significant', '—');
        return;
    }

    result.metrics.forEach((metric) => {
        const keyMap = {
            'Background proteins': 'background',
            'Query proteins': 'query',
            'Terms tested': 'terms',
            'Significant after FDR': 'significant',
        };
        const key = keyMap[metric.label];
        if (key) setStat(key, metric.value);
    });
}

function renderSourceNote() {
    let message = 'Source details appear once a dataset is loaded.';

    if (state.dataset) {
        const origin = state.datasetOrigin === 'handoff' ? 'Workspace dataset' : 'Curated dataset';
        const count = state.dataset?.host_proteins?.length || 0;
        message = `${origin} · Analysis of ${count} host protein(s). Upload-only background.`;
    }

    if (els.tableSource) els.tableSource.textContent = message;
    if (els.chartSource) els.chartSource.textContent = message;
}

function renderTables(result) {
    if (!result || !result.tables) {
        els.tablesContent.innerHTML = '';
        return;
    }

    els.tablesContent.innerHTML = result.tables.map((table) => (
        buildSignificanceLadderMarkup(table, { title: table.title || 'Results', maxRows: 100 })
    )).join('');
}

function renderCharts(result) {
    charts.render(result, {
        filters: state.filters,
        hostProteinCount: state.dataset?.host_proteins?.length || 0,
    });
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

    const pathways = [...new Set(primaryTable.rows.map((row) => row.pathway).filter(Boolean))].sort();
    populateSelect(els.pathway, pathways, 'All pathways');
}

function applyFilters() {
    if (!state.result) return;

    const filteredResult = filterEnrichmentResult(state.result, state.filters);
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
        pathway: '',
        significant: '',
    };

    if (els.search) els.search.value = '';
    if (els.pathway) els.pathway.value = '';
    if (els.significant) els.significant.value = '';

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

    els.pathway?.addEventListener('change', (event) => {
        state.filters.pathway = event.target.value;
        applyFilters();
    });

    els.significant?.addEventListener('change', (event) => {
        state.filters.significant = event.target.value;
        applyFilters();
    });

    els.reset?.addEventListener('click', clearFilters);
}

function downloadResult() {
    if (!state.result || !state.dataset) return;

    const report = buildEnrichmentReport(
        state.dataset,
        state.result,
        state.filters,
        new Date()
    );

    downloadText(
        JSON.stringify(report, null, 2),
        `pathomap-functional-enrichment-${timestampSlug()}.json`,
        'application/json;charset=utf-8'
    );
}

function downloadChartSvg() {
    const svg = charts.serializeSvg();
    if (!svg) return;
    downloadText(svg, `pathomap-enrichment-charts-${timestampSlug()}.svg`, 'image/svg+xml;charset=utf-8');
}

function applyContextFilters(context) {
    const carried = context?.filters || {};
    state.filters = {
        search: carried.search || '',
        pathway: carried.pathway || '',
        significant: carried.significant || '',
    };
    if (els.search) els.search.value = state.filters.search;
    if (els.pathway) els.pathway.value = state.filters.pathway;
    if (els.significant) els.significant.value = state.filters.significant;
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
    populateSelect(els.pathway, [], 'All pathways');
}

function showDataset(dataset) {
    state.dataset = dataset;
    state.datasetOrigin = 'handoff';
    state.context = consumeModuleContext(MODULE_ID);

    const results = runDiscovery(dataset);
    state.result = results.modules.find((module) => module.id === 'functional-enrichment') || null;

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
