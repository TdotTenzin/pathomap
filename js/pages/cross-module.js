/*
  cross-module.js - Shared related-analysis links and provenance presentation.

  Each module page can hand the active dataset and the active filters to a
  connected module. The handoff is explicit and one-shot: numbers shown here
  come from the current dataset/result only, never from cross-study pooling.
*/

import { modulePageFor } from '../discovery/module-pages.js';
import { queueDatasetWithContext } from '../discovery/dataset-handoff.js';
import { EVIDENCE_CLASS_LABELS } from '../utils/labels.js';
import { escapeXml as escapeHtml } from '../utils/export.js';

const MODULE_LABELS = {
  'interaction-analysis': 'Interaction Analysis',
  'sequence-analysis': 'Effector Sequence Analysis',
  'pathway-analysis': 'Pathway Analysis',
  'functional-enrichment': 'Functional Enrichment',
  'protein-network-analysis': 'Protein Network Analysis',
  'comparative-pathogen-analysis': 'Comparative Pathogen Analysis',
  'host-response-analysis': 'Host Response Analysis',
  'geo-omics-integration': 'GEO Omics Integration',
};

export const CROSS_MODULE_LINKS = {
  'interaction-analysis': [
    {
      id: 'host-response-analysis',
      title: 'Map targets to host processes',
      description: 'Carry the active pathogen filter and inspect process annotations for these host proteins.',
    },
  ],
  'host-response-analysis': [
    {
      id: 'interaction-analysis',
      title: 'Trace the underlying evidence',
      description: 'Open the effector-host network and evidence records behind these process summaries.',
    },
  ],
  'pathway-analysis': [
    {
      id: 'functional-enrichment',
      title: 'Test pathway over-representation',
      description: 'Carry the active pathway or search filter into the enrichment test.',
    },
  ],
  'functional-enrichment': [
    {
      id: 'pathway-analysis',
      title: 'Inspect pathway membership',
      description: 'Carry the active pathway or search filter back to the full annotation list.',
    },
  ],
  'protein-network-analysis': [
    {
      id: 'comparative-pathogen-analysis',
      title: 'Compare pathogen repertoires',
      description: 'Carry the active search term into the effector and target comparison.',
    },
  ],
  'comparative-pathogen-analysis': [
    {
      id: 'protein-network-analysis',
      title: 'Inspect the interaction network',
      description: 'Carry the selected pathogen or search term into the protein network.',
    },
  ],
};

export function moduleLabel(moduleId) {
  return MODULE_LABELS[moduleId] || moduleId || 'Unknown module';
}

function firstValue(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== '');
}

function namedFilter(dataset, key, value) {
  if (!value) return '';
  const rows = dataset?.[key] || [];
  const match = rows.find((row) => (
    String(row.entity_id) === String(value)
    || String(row.pathogen_id) === String(value)
    || String(row.host_protein_id) === String(value)
    || String(row.id) === String(value)
  ));
  return firstValue(match?.name, match?.protein_name, match?.pathogen_name, value);
}

export function handoffContext(moduleId, targetId, state = {}) {
  const filters = state.filters || {};
  const dataset = state.dataset || {};
  const carried = {};

  if (moduleId === 'interaction-analysis' && targetId === 'host-response-analysis') {
    const pathogen = namedFilter(dataset, 'pathogens', filters.pathogenId);
    if (pathogen) carried.pathogen = pathogen;
    if (filters.search) carried.search = filters.search;
  }

  if (targetId === 'functional-enrichment' || targetId === 'pathway-analysis') {
    if (filters.pathway) carried.pathway = filters.pathway;
    if (filters.search) carried.search = filters.search;
  }

  if (targetId === 'comparative-pathogen-analysis') {
    const term = filters.pathogen || filters.search;
    if (term) carried.search = term;
  }

  if (targetId === 'protein-network-analysis') {
    const term = filters.pathogen || filters.search;
    if (term) carried.search = term;
  }

  if (targetId === 'interaction-analysis' && filters.search) {
    carried.search = filters.search;
  }

  return {
    from: moduleId,
    to: targetId,
    filters: carried,
    captured_at: new Date().toISOString(),
  };
}

export function describeContext(context) {
  const entries = Object.entries(context?.filters || {}).filter(([, value]) => value !== '' && value !== null && value !== undefined);
  return entries.map(([key, value]) => `${key}: ${value}`).join(' · ');
}

export function renderHandoffPanel(moduleId, state = {}) {
  const links = CROSS_MODULE_LINKS[moduleId] || [];
  if (!links.length) return '';

  const cards = links.map((link) => {
    const context = handoffContext(moduleId, link.id, state);
    const summary = describeContext(context);
    const carries = summary ? `Carries ${summary}` : 'Carries the current dataset';
    return `
      <a class="module-bridge-card" href="${escapeHtml(modulePageFor(link.id))}" data-module-handoff="${escapeHtml(link.id)}">
        <span class="module-bridge-kicker">${escapeHtml(moduleLabel(link.id))}</span>
        <span class="module-bridge-title">${escapeHtml(link.title)}</span>
        <span class="module-bridge-description">${escapeHtml(link.description)}</span>
        <span class="module-bridge-context">${escapeHtml(carries)}</span>
      </a>
    `;
  }).join('');

  return `
    <section class="module-bridge" aria-label="Connected analyses">
      <p class="module-bridge-heading">Connected analyses</p>
      <div class="module-bridge-grid">${cards}</div>
      <p class="module-bridge-note">Each analysis keeps its own statistics and evidence; the handoff carries the dataset and filters, not a shared result.</p>
    </section>
  `;
}

export function bindHandoffLinks(root, { moduleId, getState }) {
  if (!root?.addEventListener) return () => {};

  const handler = (event) => {
    const link = event.target?.closest?.('[data-module-handoff]');
    if (!link || root.contains?.(link) === false) return;
    const state = getState?.() || {};
    if (!state.dataset) return;

    const targetId = link.getAttribute?.('data-module-handoff')
      || link.dataset?.moduleHandoff;
    if (!targetId) return;

    queueDatasetWithContext(state.dataset, handoffContext(moduleId, targetId, state));
  };

  root.addEventListener('click', handler);
  return () => root.removeEventListener?.('click', handler);
}

export function scopeFor(moduleId, { dataset = {}, result = null } = {}) {
  const metric = (label) => (result?.metrics || []).find((item) => item.label === label)?.value;
  const count = (key) => (dataset?.[key] || []).length;

  switch (moduleId) {
    case 'interaction-analysis':
      return `${metric('Interactions') ?? count('interactions')} interaction(s), ${metric('Evidence records') ?? count('interaction_evidence')} evidence record(s)`;
    case 'host-response-analysis':
      return `${metric('Processes represented') ?? 0} process(es), ${count('interactions')} interaction(s)`;
    case 'pathway-analysis':
      return `${metric('Host proteins') ?? count('host_proteins')} host protein(s), ${metric('Pathways represented') ?? 0} pathway row(s)`;
    case 'functional-enrichment':
      return `${metric('Query proteins') ?? 0} query protein(s), ${metric('Terms tested') ?? 0} term(s) tested`;
    case 'protein-network-analysis':
      return `${metric('Nodes') ?? 0} node(s), ${metric('Edges') ?? 0} edge(s)`;
    case 'comparative-pathogen-analysis':
      return `${metric('Pathogens compared') ?? count('pathogens')} pathogen(s) compared`;
    default:
      return '';
  }
}

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toISOString().slice(0, 10);
}

export function renderProvenancePanel({ dataset, origin, moduleId, result, context = null } = {}) {
  if (!dataset) return '';
  const meta = dataset.meta || {};
  const facts = [
    ['Source', origin === 'handoff' ? 'Workspace dataset' : 'Curated dataset'],
    ['Schema', meta.schema_version || 'Not recorded'],
    ['Dataset built', formatDate(firstValue(meta.built_at, meta.generated_at)) || 'Not recorded'],
    ['Scope', scopeFor(moduleId, { dataset, result }) || 'Current module results'],
  ];

  if (context?.from) facts.push(['Opened from', moduleLabel(context.from)]);
  const carried = describeContext(context);
  if (carried) facts.push(['Carried filters', carried]);

  const factsHtml = facts.map(([label, value]) => `
    <span class="module-provenance-fact">
      <span class="module-provenance-label">${escapeHtml(label)}</span>
      <span class="module-provenance-value">${escapeHtml(value)}</span>
    </span>
  `).join('');

  const legend = Object.entries(EVIDENCE_CLASS_LABELS).map(([key, label]) => (
    `<li class="module-evidence-chip" data-evidence-class="${escapeHtml(key)}">${escapeHtml(label)}</li>`
  )).join('');

  return `
    <section class="module-provenance" aria-label="Evidence and provenance">
      <div class="module-provenance-facts">${factsHtml}</div>
      <p class="module-provenance-note">Evidence class ranks inference strength, not probability. Annotation co-membership and network position do not confirm a physical interaction.</p>
      <ul class="module-evidence-legend" aria-label="Evidence class legend">${legend}</ul>
    </section>
  `;
}
