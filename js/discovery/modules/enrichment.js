/* Module 04 - Functional Enrichment (hypergeometric test with Benjamini-Hochberg FDR). */

import { annotationLabels, eligible, round, unique } from '../utils.js';
import { buildProteinLookup, reportResolutionResults, resolveHostProtein } from '../identifier-resolution.js';

export const FDR_THRESHOLD = 0.05;

// Cache log(n!) values so large factorials are not recomputed per term.
const factorialCache = [0, 0];

function logFactorial(n) {
  while (factorialCache.length <= n) {
    factorialCache.push(factorialCache[factorialCache.length - 1] + Math.log(factorialCache.length));
  }
  return factorialCache[n];
}

function logChoose(n, k) {
  if (k < 0 || k > n) return -Infinity;
  return logFactorial(n) - logFactorial(k) - logFactorial(n - k);
}

// Hypergeometric survival computed in log-space for numerical stability.
export function hypergeometricSurvival(N, K, n, k) {
  if (k <= 0) return 1;
  const upper = Math.min(n, K);
  if (k > upper) return 0;

  const denominator = logChoose(N, n);
  let logSum = -Infinity;
  for (let i = k; i <= upper; i += 1) {
    const term = logChoose(K, i) + logChoose(N - K, n - i) - denominator;
    if (term === -Infinity) continue;
    // Stable log-add: never discard the accumulated mass when a later term
    // becomes the new maximum.
    logSum = term > logSum
      ? term + Math.log1p(Math.exp(logSum - term))
      : logSum + Math.log1p(Math.exp(term - logSum));
  }
  return Math.min(1, Math.exp(logSum));
}

// Backward pass enforces monotone q-values (Benjamini-Hochberg).
export function benjaminiHochberg(pValues) {
  const indexed = pValues.map((p, index) => ({ p, index }));
  indexed.sort((a, b) => a.p - b.p);
  const m = indexed.length;
  const adjusted = new Array(m);
  let running = 1;

  for (let i = m - 1; i >= 0; i -= 1) {
    const rank = i + 1;
    running = Math.min(running, (indexed[i].p * m) / rank);
    adjusted[indexed[i].index] = Math.min(1, running);
  }
  return adjusted;
}

function pathwaysFor(protein) {
  return unique([
    ...annotationLabels(protein.pathways),
    ...annotationLabels(protein.pathway),
    ...annotationLabels(protein.pathways_detailed),
  ]);
}

export default {
  id: 'functional-enrichment',
  number: '04',
  name: 'Functional Enrichment',
  question: 'Are any host pathways over-represented among effector-associated proteins?',
  description: 'Hypergeometric test with false-discovery-rate control and explicit background.',

  canRun(dataset) {
    const reasons = [];
    const proteins = dataset?.host_proteins || [];
    if (proteins.length < 2) reasons.push('At least two host proteins are required to define a background.');
    if (!proteins.some((protein) => pathwaysFor(protein).length > 0)) {
      reasons.push('Pathway annotations are required to define tested terms.');
    }
    if ((dataset?.interactions?.length || 0) === 0) reasons.push('Interactions are required to define the query protein set.');
    return eligible(reasons.length === 0, reasons);
  },

  run(dataset) {
    const proteins = dataset.host_proteins || [];

    // The background universe is every distinct host protein in the upload.
    // Unannotated proteins belong to the universe but to no pathway term, which
    // is what the hypergeometric N/K/n/k contingency table assumes.
    const proteinLookup = buildProteinLookup(proteins);
    const { universe } = proteinLookup;
    const N = universe.size;

    const interactions = dataset.interactions || [];
    const resolved = interactions.map((interaction) => resolveHostProtein(interaction, proteinLookup));

    const query = new Set();
    resolved.forEach((key) => {
      if (key) query.add(key);
    });
    const n = query.size;

    // Log resolution statistics
    const resolutionStats = reportResolutionResults(resolved, interactions, 'host protein');
    if (resolutionStats.unresolved > 0) {
      console.warn('Identifier resolution:', resolutionStats);
    }

    const pathwaySets = new Map();
    [...universe.entries()].forEach(([key, protein]) => {
      pathwaysFor(protein).forEach((pathway) => {
        const set = pathwaySets.get(pathway) || new Set();
        set.add(key);
        pathwaySets.set(pathway, set);
      });
    });

    const terms = [...pathwaySets.entries()].map(([pathway, ids]) => ({
      pathway,
      K: ids.size,
      k: [...ids].filter((id) => query.has(id)).length,
      ids,
    }));

    const pValues = terms.map((term) => hypergeometricSurvival(N, term.K, n, term.k));
    const qValues = benjaminiHochberg(pValues);

    const rows = terms
      .map((term, index) => {
        const expected = N ? (n * term.K) / N : 0;
        const contributors = [...universe.entries()]
          .filter(([key]) => term.ids.has(key) && query.has(key))
          .map(([, protein]) => protein.protein_name || protein.entity_id);
        const pValue = round(pValues[index], 6);
        const qValue = round(qValues[index], 6);
        return {
          pathway: term.pathway,
          k: term.k,
          n,
          K: term.K,
          N,
          expected: round(expected, 6),
          fold_enrichment: expected > 0 ? round(term.k / expected, 6) : 0,
          p_value: pValue,
          q_value: qValue,
          significant: qValue <= FDR_THRESHOLD ? 'yes' : 'no',
          contributing_proteins: contributors.join(', ') || '—',
        };
      })
      .sort((a, b) => a.q_value - b.q_value || b.k - a.k);

    const significant = rows.filter((row) => row.significant === 'yes');
    const warnings = [];
    if (n < 3) warnings.push('Fewer than three query proteins; interpret enrichment cautiously.');
    if (resolutionStats.unresolved > 0) {
      warnings.push(`${resolutionStats.unresolved} interaction row(s) could not be matched to a host protein in the background.`);
    }

    return {
      metrics: [
        { label: 'Background proteins', value: String(N) },
        { label: 'Query proteins', value: String(n) },
        { label: 'Terms tested', value: String(rows.length) },
        { label: 'Significant after FDR', value: String(significant.length) },
      ],
      findings: significant.slice(0, 5).map((row) => `${row.pathway}: ${row.k}/${row.n} query proteins (q = ${row.q_value})`),
      tables: [
        {
          title: 'Enrichment results',
          columns: [
            { key: 'pathway', label: 'Pathway' },
            { key: 'k', label: 'k' },
            { key: 'n', label: 'n' },
            { key: 'K', label: 'K' },
            { key: 'N', label: 'N' },
            { key: 'p_value', label: 'p-value' },
            { key: 'q_value', label: 'q-value' },
            { key: 'significant', label: `FDR ≤ ${FDR_THRESHOLD}` },
            { key: 'contributing_proteins', label: 'Contributing proteins' },
          ],
          rows,
        },
      ],
      notes: [
        'Background = every distinct host protein in the upload (annotated or not); query = host proteins linked by uploaded interactions.',
        'Expected overlap is n × K / N; fold enrichment is k / expected.',
        'q-values use Benjamini-Hochberg correction across all tested pathways.',
        'Small sets and incomplete annotations produce unstable results; do not treat q-values as proof of mechanism.',
      ],
      warnings,
    };
  },

  validate(result) {
    const rows = result.tables?.[0]?.rows || [];
    const issues = rows
      .filter((row) => row.p_value === null || row.q_value === null)
      .map((row) => `Missing statistics for ${row.pathway}.`);
    return { valid: issues.length === 0, issues };
  },
};
