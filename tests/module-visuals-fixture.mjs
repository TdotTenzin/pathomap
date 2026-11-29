import { readFileSync } from 'node:fs';

import { ingestText } from '../js/discovery/ingest.js';
import { runDiscovery } from '../js/discovery/engine.js';

const raw = JSON.parse(readFileSync(new URL('../data/pathomap-dataset.json', import.meta.url), 'utf8'));

export const moduleVisualsDataset = ingestText(JSON.stringify(raw)).dataset;
const report = runDiscovery(moduleVisualsDataset);

export function moduleResult(id) {
  return report.modules.find((module) => module.id === id);
}
