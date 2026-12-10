/**
 * PathoMap - Transparency page source attribution.
 *
 * Renders the dataset release summary (build date, row counts, external-source
 * status) from `meta`, so the page never hard-codes numbers that drift from the
 * generated dataset. Imported values are escaped; a failed load leaves the
 * static limitations text untouched.
 */

import { DEFAULT_DATASET_URL } from '../data/loader.js';
import { escapeXml } from '../utils/export.js';

function listHtmlItems(items) {
  return items.filter(Boolean).map((item) => `<li>${item}</li>`).join('');
}

function formatCount(value) {
  return Number.isFinite(value) ? String(value) : '0';
}

/**
 * Build the source-attribution section markup for a normalized dataset.
 * Returns an empty string when the dataset has no usable meta block.
 */
export function buildSourceAttributionMarkup(dataset) {
  const meta = dataset && typeof dataset === 'object' ? dataset.meta : null;
  if (!meta || typeof meta !== 'object') return '';

  const tables = meta.tables && typeof meta.tables === 'object' ? meta.tables : {};
  const items = [];

  const builtAt = typeof meta.built_at === 'string' ? meta.built_at : '';
  if (builtAt) {
    items.push(`<strong>Dataset built:</strong> <time datetime="${escapeXml(builtAt)}">${escapeXml(builtAt)}</time>`);
  }

  const rowBits = [
    ['pathogens', 'pathogens'],
    ['effectors', 'effectors'],
    ['host_proteins', 'host proteins'],
    ['host_targets', 'host targets'],
    ['interactions', 'interactions'],
    ['interaction_evidence', 'evidence records'],
    ['external_identifiers', 'external identifiers'],
    ['annotations', 'annotations'],
  ]
    .filter(([key]) => tables[key] !== undefined)
    .map(([key, label]) => `${formatCount(tables[key])} ${label}`);
  if (rowBits.length) {
    items.push(`<strong>Current release:</strong> ${rowBits.join(', ')}`);
  }

  const sources = Array.isArray(meta.external_sources) ? meta.external_sources : [];
  if (sources.length) {
    const sourceBits = sources
      .filter((source) => source && typeof source === 'object')
      .map((source) => {
        const name = escapeXml(String(source.name || 'unknown'));
        const status = escapeXml(String(source.status || 'unknown'));
        const license = source.license ? `, ${escapeXml(String(source.license))}` : '';
        return `${name} &mdash; ${status}${license}`;
      });
    if (sourceBits.length) {
      items.push(`<strong>External sources:</strong> ${sourceBits.join('; ')}`);
    }
  }

  if (!items.length) return '';

  return `<section id="source-attribution" class="section">
      <div class="container">
        <div class="section-header">
          <p class="section-label">Data release</p>
          <h2 class="section-title">Source attribution</h2>
          <p class="section-subtitle">Generated from the loaded dataset&rsquo;s <code>meta</code> block.</p>
        </div>
        <ul class="transparency-list">${listHtmlItems(items)}</ul>
      </div>
    </section>`;
}

/**
 * Mount the attribution section before the shared footer when the dataset loads.
 */
export async function initSourceAttribution({
  url = DEFAULT_DATASET_URL,
  fetchImpl = typeof fetch === 'function' ? fetch : null,
  mount = document.getElementById('source-attribution-mount'),
} = {}) {
  if (!mount || !fetchImpl) return null;
  try {
    const response = await fetchImpl(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const dataset = await response.json();
    const markup = buildSourceAttributionMarkup(dataset);
    if (markup) mount.innerHTML = markup;
    return markup;
  } catch (error) {
    mount.innerHTML = `<p class="transparency-note">Source attribution unavailable: ${escapeXml(
      error && error.message ? error.message : 'dataset could not be loaded',
    )}</p>`;
    return null;
  }
}
