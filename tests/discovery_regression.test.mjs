import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

import { DISCOVERY_MODULES } from '../js/discovery/modules/index.js';
import { normalizeDataset } from '../js/utils/dataset.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SNAPSHOT_DIR = join(__dirname, 'snapshots');

// Ensure snapshot directory exists
if (!existsSync(SNAPSHOT_DIR)) {
  mkdirSync(SNAPSHOT_DIR, { recursive: true });
}

// Load sample dataset
const sampleDatasetPath = join(__dirname, '..', 'data', 'sample-dataset.json');
const sampleDatasetRaw = JSON.parse(readFileSync(sampleDatasetPath, 'utf-8'));
const sampleDataset = normalizeDataset(sampleDatasetRaw);

test('discovery modules produce stable outputs (regression test)', () => {
  const failures = [];

  DISCOVERY_MODULES.forEach((module) => {
    const eligibility = module.canRun(sampleDataset);

    if (!eligibility.eligible) {
      console.log(`Skipping ${module.id}: ${eligibility.reasons.join(', ')}`);
      return;
    }

    try {
      const output = module.run(sampleDataset);
      const snapshotPath = join(SNAPSHOT_DIR, `${module.id}.json`);

      if (!existsSync(snapshotPath)) {
        // Create snapshot on first run
        writeFileSync(snapshotPath, JSON.stringify(output, null, 2), 'utf-8');
        console.log(`Created snapshot for ${module.id}`);
        return;
      }

      const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf-8'));

      // Compare outputs (allow for small floating-point differences in numeric fields)
      const differences = compareOutputs(snapshot, output, module.id);

      if (differences.length > 0) {
        failures.push({ module: module.id, differences });
      }
    } catch (error) {
      failures.push({ module: module.id, error: error.message });
    }
  });

  if (failures.length > 0) {
    console.error('\nRegression test failures:');
    failures.forEach(({ module, differences, error }) => {
      if (error) {
        console.error(`  ${module}: ${error}`);
      } else {
        console.error(`  ${module}:`);
        differences.forEach((diff) => console.error(`    - ${diff}`));
      }
    });
    assert.fail(`${failures.length} module(s) produced different outputs`);
  }
});

function compareOutputs(snapshot, output, moduleId) {
  const differences = [];

  // Deep compare with tolerance for floating-point numbers
  function deepCompare(a, b, path = '') {
    // Build timestamps change on every rebuild and are metadata, not analysis
    // output; comparing them would make this regression test permanently red.
    if (/(datasetBuiltAt|generatedAt|builtAt)$/.test(path)) return;

    if (a === b) return;

    if (typeof a === 'number' && typeof b === 'number') {
      // 1e-6 tolerance absorbs floating-point run-to-run differences.
      if (Math.abs(a - b) > 1e-6) {
        differences.push(`${path}: expected ${a}, got ${b}`);
      }
      return;
    }

    if (typeof a !== typeof b) {
      differences.push(`${path}: type mismatch (${typeof a} vs ${typeof b})`);
      return;
    }

    if (a === null || b === null) {
      if (a !== b) {
        differences.push(`${path}: null mismatch`);
      }
      return;
    }

    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length) {
        differences.push(`${path}: array length mismatch (${a.length} vs ${b.length})`);
        return;
      }
      a.forEach((item, i) => deepCompare(item, b[i], `${path}[${i}]`));
      return;
    }

    if (typeof a === 'object' && typeof b === 'object') {
      const keysA = Object.keys(a).sort();
      const keysB = Object.keys(b).sort();

      if (JSON.stringify(keysA) !== JSON.stringify(keysB)) {
        differences.push(`${path}: key mismatch (${keysA.join(',')} vs ${keysB.join(',')})`);
        return;
      }

      keysA.forEach((key) => deepCompare(a[key], b[key], `${path}.${key}`));
      return;
    }

    if (a !== b) {
      differences.push(`${path}: value mismatch (${a} vs ${b})`);
    }
  }

  deepCompare(snapshot, output, moduleId);
  return differences;
}
