/*
  pathway-analysis.js - Entry script for the Pathway Analysis page.

  Boot:
    1. Use the one-shot dataset handed off from the workspace; otherwise show a waiting state.
    2. Run the pathway analysis module on the loaded dataset.
    3. Populate stats, filters, and render the visual results.
*/

import { initTheme } from '../ui/theme.js';
import { consumeQueuedDataset, consumeModuleContext, queueDatasetForModule } from '../discovery/dataset-handoff.js';
import { runDiscovery } from '../discovery/engine.js';
import { downloadText, timestampSlug } from '../utils/export.js';
import {
  buildPathwayReport,
  buildPathwayVisualMarkup,
  filterPathwayView,
  selectPathwayView,
} from './pathway-analysis-view.js';
import { createPathwayCharts } from '../views/pathway-charts.js';
import { bindHandoffLinks, renderHandoffPanel, renderProvenancePanel } from './cross-module.js';

initTheme();

const MODULE_ID = 'pathway-analysis';

const state = {
    dataset: null,
    datasetOrigin: 'default',
    result: null,
    context: null,
    viewId: 'broad',
    filters: {
        search: '',
        pathway: '',
    },
};

const els = {
    search: document.getElementById('pa-search'),
    pathway: document.getElementById('pa-pathway'),
    reset: document.getElementById('pa-reset'),
    statsStatus: document.getElementById('pa-stats-status'),
    chartSource: document.getElementById('pa-chart-source'),
    chartStatus: document.getElementById('pa-chart-status'),
    chartCanvas: document.getElementById('pa-chart-canvas'),
    chartEmpty: document.getElementById('pa-chart-empty'),
    chartLegend: document.getElementById('pa-chart-legend'),
    chartDetails: document.getElementById('pa-chart-details'),
    viewTabs: document.getElementById('pa-view-tabs'),
    downloadChart: document.getElementById('pa-download-chart-svg'),
    tableSource: document.getElementById('pa-table-source'),
    tableStatus: document.getElementById('pa-table-status'),
    tableEmpty: document.getElementById('pa-table-empty'),
    tablesContent: document.getElementById('pa-tables-content'),
    download: document.getElementById('pa-download'),
    provenance: document.getElementById('pa-provenance'),
    bridge: document.getElementById('pa-bridge'),
};

const charts = createPathwayCharts({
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

function activeView() {
    return selectPathwayView(state.result, state.viewId);
}

function renderStats(result) {
    if (!result) {
        setStat('host-proteins', '—');
        setStat('annotated', '—');
        setStat('pathways', '—');
        setStat('unmapped', '—');
        return;
    }

    result.metrics.forEach((metric) => {
        const keyMap = {
            'Host proteins': 'host-proteins',
            'Annotated': 'annotated',
            'Pathways represented': 'pathways',
            'Unmapped proteins': 'unmapped',
        };
        const key = keyMap[metric.label];
        if (key) setStat(key, metric.value);
    });
}

function renderSourceNote() {
    const message = !state.dataset
        ? 'Source details appear once a dataset is loaded.'
        : (() => {
            const origin = state.datasetOrigin === 'handoff' ? 'Workspace dataset' : 'Curated dataset';
            const count = state.dataset?.host_proteins?.length || 0;
            return `${origin} · Analysis of ${count} host protein(s).`;
        })();

    if (els.tableSource) els.tableSource.textContent = message;
    if (els.chartSource) els.chartSource.textContent = message;
}

function applyContextFilters(context) {
    const carried = context?.filters || {};
    state.filters = {
        search: carried.search || '',
        pathway: carried.pathway || '',
    };
    if (els.search) els.search.value = state.filters.search;
    if (els.pathway) els.pathway.value = state.filters.pathway;
}

function renderCrossModule() {
    if (els.provenance) {
        els.provenance.innerHTML = renderProvenancePanel({
            dataset: state.dataset,
            origin: state.datasetOrigin,
            moduleId: MODULE_ID,
            result: activeView(),
            context: state.context,
        });
        els.provenance.hidden = !els.provenance.innerHTML;
    }
    if (els.bridge) {
        els.bridge.innerHTML = renderHandoffPanel(MODULE_ID, state);
        els.bridge.hidden = !els.bridge.innerHTML;
    }
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function renderTables(result) {
    if (!result || !result.tables) {
        els.tablesContent.innerHTML = '';
        return;
    }

    els.tablesContent.innerHTML = buildPathwayVisualMarkup(result, {
        hostProteinCount: state.dataset?.host_proteins?.length || 0,
    });
}

function renderCharts(view) {
    charts.render(view, {
        filters: state.filters,
        hostProteinCount: state.dataset?.host_proteins?.length || 0,
    });
}

function renderViewTabs() {
    if (!els.viewTabs) return;
    const views = state.result?.views || [];
    els.viewTabs.innerHTML = views.map((view) => `
        <button type="button" class="tool-btn tool-btn-sm" data-pa-view="${escapeHtml(view.id)}" aria-pressed="${view.id === state.viewId}">
            ${escapeHtml(view.label)}
        </button>
    `).join('');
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
    if (!state.result || state.result.status !== 'complete') return;

    const view = activeView();
    if (!view?.tables?.length) return;

    const filteredResult = filterPathwayView(view, state.filters);
    renderTables(filteredResult);
    renderCharts(filteredResult);

    if (els.tableEmpty) {
        els.tableEmpty.hidden = (filteredResult.tables[0]?.rows?.length || 0) > 0;
    }
}

function clearFilters() {
    state.filters = {
        search: '',
        pathway: '',
    };

    if (els.search) els.search.value = '';
    if (els.pathway) els.pathway.value = '';

    applyFilters();
    els.search?.focus();
}

function setView(viewId) {
    const views = state.result?.views || [];
    if (!views.some((view) => view.id === viewId) || viewId === state.viewId) return;

    state.viewId = viewId;
    charts.clearSelection();
    state.filters.pathway = '';
    if (els.pathway) els.pathway.value = '';

    const view = activeView();
    renderStats(view);
    renderViewTabs();
    populateFilters(view);
    applyFilters();
    if (els.tableStatus) els.tableStatus.textContent = '';
}

function bindFilters() {
    els.viewTabs?.addEventListener('click', (event) => {
        const button = event.target?.closest?.('[data-pa-view]');
        if (!button) return;
        setView(button.getAttribute('data-pa-view'));
    });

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

    els.reset?.addEventListener('click', clearFilters);
}

function downloadResult() {
    if (!state.result || !state.dataset) return;

    const report = buildPathwayReport(
        state.dataset,
        state.result,
        state.viewId,
        state.filters,
        new Date()
    );

    downloadText(
        JSON.stringify(report, null, 2),
        `pathomap-pathway-analysis-${timestampSlug()}.json`,
        'application/json;charset=utf-8'
    );
}

function downloadChartSvg() {
    const svg = charts.serializeSvg();
    if (!svg) return;
    downloadText(svg, `pathomap-pathway-charts-${timestampSlug()}.svg`, 'image/svg+xml;charset=utf-8');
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
    if (els.viewTabs) els.viewTabs.innerHTML = '';
    populateSelect(els.pathway, [], 'All pathways');
}

function showDataset(dataset) {
    state.dataset = dataset;
    state.datasetOrigin = 'handoff';
    state.context = consumeModuleContext(MODULE_ID);

    const results = runDiscovery(dataset);
    state.result = results.modules.find((module) => module.id === 'pathway-analysis') || null;

    if (!state.result || state.result.status !== 'complete') {
        showWaitingState();
        return;
    }

    state.viewId = state.result.views?.[0]?.id || 'broad';
    state.filters = { search: '', pathway: '' };
    if (els.search) els.search.value = '';
    if (els.pathway) els.pathway.value = '';

    const view = activeView();
    renderStats(view);
    renderSourceNote();
    renderViewTabs();
    setPageStatus('');
    if (els.tableStatus) els.tableStatus.textContent = '';
    populateFilters(view);
    applyContextFilters(state.context);
    applyFilters();
    renderCrossModule();
    els.download.disabled = false;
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
