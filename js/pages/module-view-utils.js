/*
  module-view-utils.js - Shared DOM-free helpers for module chart data.
*/

export function numeric(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function rowsForTitle(result, title) {
  return result?.tables?.find((table) => table.title === title)?.rows || [];
}

export function firstRows(result) {
  return result?.tables?.[0]?.rows || [];
}

export function metricValue(result, label) {
  const metric = (result?.metrics || []).find((item) => item.label === label);
  return numeric(metric?.value);
}

export function replaceTableRows(result, title, rows) {
  if (!result) return result;
  return {
    ...result,
    tables: (result.tables || []).map((table) => (
      table.title === title ? { ...table, rows } : table
    )),
  };
}

export function filterResultTable(result, title, filters = {}, searchFields = [], exactFields = {}, containsFields = {}) {
  if (!result) return result;
  const query = String(filters.search || '').trim().toLowerCase();
  const active = Object.entries(filters).filter(([key, value]) => key !== 'search' && value);
  // exactFields/containsFields remap filter keys to result-table column names.
  const exact = active
    .filter(([key]) => !containsFields[key])
    .map(([key, value]) => [exactFields[key] || key, value]);
  const contains = active
    .filter(([key]) => containsFields[key])
    .map(([key, value]) => [containsFields[key], String(value).toLowerCase()]);

  const rows = rowsForTitle(result, title).filter((row) => {
    const haystack = searchFields.map((key) => String(row[key] ?? '')).join(' ').toLowerCase();
    return (!query || haystack.includes(query))
      && exact.every(([key, value]) => String(row[key]) === String(value))
      && contains.every(([key, value]) => String(row[key] ?? '').toLowerCase().includes(value));
  });

  return replaceTableRows(result, title, rows);
}

export function buildModuleReport({ source, datasetStats, result, filters, date = new Date() }) {
  return {
    meta: {
      generated_at: date.toISOString(),
      source,
      source_kind: 'dataset-handoff',
      filters: { ...filters },
    },
    dataset: { ...datasetStats },
    result,
  };
}
