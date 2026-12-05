/*
  omics-loader.js - Load the optional GEO omics catalog into the dataset.

  The catalog is built separately from the curated interaction dataset. A
  missing catalog is a warning, not a boot failure: the rest of the app must
  work unchanged when no GEO build exists.
*/

import { mergeOmicsCatalog } from '../discovery/omics-model.js';

export const DEFAULT_OMICS_CATALOG_URL = '../data/derived/geo/geo_catalog.json';

export async function loadOmicsCatalog(url = DEFAULT_OMICS_CATALOG_URL) {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`Could not load ${url} (HTTP ${response.status}).`);
  }
  const catalog = await response.json();
  if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog)) {
    throw new Error(`GEO omics catalog at ${url} is not a JSON object.`);
  }
  return catalog;
}

// Attach a catalog to a dataset. Returns the original dataset plus a warning
// when the catalog is unavailable so callers can decide how to surface it.
export async function attachOmicsCatalog(dataset, url = DEFAULT_OMICS_CATALOG_URL) {
  try {
    const catalog = await loadOmicsCatalog(url);
    return {
      dataset: mergeOmicsCatalog(dataset, catalog),
      catalog,
      warning: null,
    };
  } catch (error) {
    return {
      dataset,
      catalog: null,
      warning: `GEO omics catalog not loaded: ${error.message}`,
    };
  }
}
