/* Module 09 - GEO Omics Integration (computed expression observations). */

import { eligible, round } from '../utils.js';
import { buildPathogenLookup, resolvePathogen } from '../identifier-resolution.js';
import { indexOmics, validateOmicsDataset } from '../omics-model.js';

const DIFFERENTIAL_TITLE = 'Differential host proteins';
const OVERLAP_TITLE = 'Curated interaction overlap';
const STUDIES_TITLE = 'GEO studies';
const CONTRASTS_TITLE = 'Infected/control contrasts';

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function geneLabel(result) {
  return result.gene_symbol || result.gene_key || result.result_key || '—';
}

function studyLabel(study) {
  return study?.geo_accession || study?.entity_id || '—';
}

function contrastLabel(contrast, study) {
  const name = contrast?.name || contrast?.entity_id || '—';
  return `${studyLabel(study)} · ${name}`;
}

function sortByStrength(a, b) {
  const qa = finiteNumber(a.q_value) ? a.q_value : Infinity;
  const qb = finiteNumber(b.q_value) ? b.q_value : Infinity;
  if (qa !== qb) return qa - qb;
  const fa = finiteNumber(a.log2_fold_change) ? Math.abs(a.log2_fold_change) : 0;
  const fb = finiteNumber(b.log2_fold_change) ? Math.abs(b.log2_fold_change) : 0;
  return fb - fa;
}

function buildInteractionIndex(dataset) {
  const proteins = new Map((dataset.host_proteins || []).map((protein) => [protein.entity_id, protein]));
  const effectors = new Map((dataset.effectors || []).map((effector) => [effector.entity_id, effector]));
  const pathogenLookup = buildPathogenLookup(dataset.pathogens || []);
  const byProtein = new Map();

  (dataset.interactions || []).forEach((interaction) => {
    if (!interaction.host_protein_id) return;
    const effector = effectors.get(interaction.effector_id);
    const pathogen = resolvePathogen(effector, pathogenLookup);
    const entry = byProtein.get(interaction.host_protein_id) || {
      count: 0,
      effectors: new Set(),
      pathogens: new Set(),
    };
    entry.count += 1;
    entry.effectors.add(effector?.effector_name || interaction.effector_id || '—');
    entry.pathogens.add(pathogen?.name || effector?.pathogen_name || '—');
    byProtein.set(interaction.host_protein_id, entry);
  });

  return { proteins, byProtein };
}

function datasetReasons(contrasts) {
  const statuses = new Set(contrasts.map((contrast) => contrast.status));
  const reasons = ['GEO studies are present but no contrast has been analyzed.'];
  if (statuses.has('candidate')) {
    reasons.push('Some contrasts are candidates and need metadata confirmation before statistics.');
  }
  if (statuses.has('insufficient_replicates')) {
    reasons.push('Some contrasts have fewer than two samples per group.');
  }
  if (statuses.has('unsupported_matrix')) {
    reasons.push('Some studies use raw counts or an unsupported expression matrix.');
  }
  if (statuses.has('failed')) {
    reasons.push('Some contrasts failed during parsing or testing.');
  }
  return reasons;
}

export default {
  id: 'geo-omics-integration',
  number: '09',
  name: 'GEO Omics Integration',
  question: 'Which host genes change during infection, and how do they relate to known effector targets?',
  description: 'Infected/control expression contrasts mapped to curated host proteins, with statistics separated from curated interaction evidence.',

  canRun(dataset) {
    const studies = Array.isArray(dataset?.omics_studies) ? dataset.omics_studies : [];
    if (studies.length === 0) {
      return eligible(false, ['No GEO study catalog is loaded.']);
    }

    const contrasts = Array.isArray(dataset?.omics_contrasts) ? dataset.omics_contrasts : [];
    if (contrasts.length === 0) {
      return eligible(false, ['GEO studies are present but no infected/control contrast was built.']);
    }

    const analyzed = contrasts.filter((contrast) => contrast.status === 'analyzed');
    if (analyzed.length === 0) {
      return eligible(false, datasetReasons(contrasts));
    }

    return eligible(true);
  },

  run(dataset) {
    const index = indexOmics(dataset);
    const { proteins, byProtein } = buildInteractionIndex(dataset);
    const proteinIds = new Set((dataset.host_proteins || []).map((protein) => protein.entity_id));
    const datasetIssues = validateOmicsDataset(dataset, proteinIds);
    const analyzedContrasts = index.contrasts.filter((contrast) => contrast.status === 'analyzed');
    const analyzedIds = new Set(analyzedContrasts.map((contrast) => contrast.entity_id));
    const analyzedResults = index.results.filter((result) => analyzedIds.has(result.contrast_id));
    // result.significant means q <= 0.05 and |log2FC| >= 1 (set upstream).
    const significantResults = analyzedResults.filter((result) => result.significant);

    const studyRows = index.studies.map((study) => ({
      accession: study.geo_accession,
      organism: study.organism || (study.tax_id ? `tax ${study.tax_id}` : '—'),
      samples: index.samples.filter((sample) => sample.omics_id === study.entity_id).length || study.n_samples || 0,
      contrasts: index.contrasts.filter((contrast) => contrast.omics_id === study.entity_id).length,
      mapped_features: study.mapped_feature_count ?? 0,
      status: study.status,
    }));

    const contrastRows = index.contrasts.map((contrast) => {
      const study = index.studyById.get(contrast.omics_id);
      return {
        study: studyLabel(study),
        name: contrast.name || contrast.entity_id,
        case_label: contrast.case_label || 'case',
        control_label: contrast.control_label || 'control',
        n_case: (contrast.case_sample_ids || []).length,
        n_control: (contrast.control_sample_ids || []).length,
        pairing: contrast.pairing || 'unpaired',
        status: contrast.status,
        warnings: (contrast.warnings || []).join('; '),
      };
    });

    const differentialRows = analyzedResults
      .map((result) => {
        const contrast = index.contrastById.get(result.contrast_id);
        const study = index.studyById.get(contrast?.omics_id);
        const protein = proteins.get(result.protein_entity_id);
        return {
          gene: geneLabel(result),
          protein: protein?.protein_name || protein?.gene_name || result.protein_entity_id || '—',
          log2_fold_change: finiteNumber(result.log2_fold_change) ? round(result.log2_fold_change, 4) : null,
          p_value: finiteNumber(result.p_value) ? round(result.p_value, 6) : null,
          q_value: finiteNumber(result.q_value) ? round(result.q_value, 6) : null,
          direction: result.direction || '—',
          significant: result.significant ? 'yes' : 'no',
          contrast: contrast?.name || result.contrast_id,
          study: studyLabel(study),
        };
      })
      .sort(sortByStrength);

    const overlapMap = new Map();
    significantResults.forEach((result) => {
      const interactions = byProtein.get(result.protein_entity_id);
      if (!interactions) return;
      const contrast = index.contrastById.get(result.contrast_id);
      const study = index.studyById.get(contrast?.omics_id);
      const protein = proteins.get(result.protein_entity_id);
      const key = `${result.contrast_id}|${result.protein_entity_id}`;
      if (!overlapMap.has(key)) {
        overlapMap.set(key, {
          protein: protein?.protein_name || protein?.gene_name || result.protein_entity_id,
          study: studyLabel(study),
          contrast: contrast?.name || result.contrast_id,
          direction: result.direction || '—',
          log2_fold_change: finiteNumber(result.log2_fold_change) ? round(result.log2_fold_change, 4) : null,
          q_value: finiteNumber(result.q_value) ? round(result.q_value, 6) : null,
          interactions: interactions.count,
          effectors: [...interactions.effectors].sort().join(', '),
          pathogens: [...interactions.pathogens].sort().join(', '),
        });
      }
    });
    const overlapRows = [...overlapMap.values()].sort((a, b) => b.interactions - a.interactions);

    const findings = [];
    analyzedContrasts.forEach((contrast) => {
      const study = index.studyById.get(contrast.omics_id);
      const results = analyzedResults.filter((result) => result.contrast_id === contrast.entity_id);
      const up = results.filter((result) => result.significant && result.direction === 'up').sort(sortByStrength)[0];
      const down = results.filter((result) => result.significant && result.direction === 'down').sort(sortByStrength)[0];
      if (up) {
        findings.push(`${contrastLabel(contrast, study)}: ${geneLabel(up)} up (log2FC ${round(up.log2_fold_change, 2)}, q ${round(up.q_value, 4)}).`);
      }
      if (down) {
        findings.push(`${contrastLabel(contrast, study)}: ${geneLabel(down)} down (log2FC ${round(down.log2_fold_change, 2)}, q ${round(down.q_value, 4)}).`);
      }
      if (!up && !down) {
        findings.push(`${contrastLabel(contrast, study)}: no host gene passed both q <= 0.05 and |log2FC| >= 1.`);
      }
    });

    const topOverlap = overlapRows[0];
    if (topOverlap) {
      findings.push(
        `${topOverlap.protein} has the strongest curated overlap: ${topOverlap.interactions} interaction(s) with ${topOverlap.effectors}.`
      );
    }

    const warnings = [];
    if (datasetIssues.length > 0) warnings.push(...datasetIssues);
    index.studies
      .filter((study) => study.status !== 'parsed')
      .forEach((study) => warnings.push(`${study.geo_accession} status is ${study.status}.`));
    index.contrasts
      .filter((contrast) => contrast.status !== 'analyzed')
      .forEach((contrast) => {
        const study = index.studyById.get(contrast.omics_id);
        warnings.push(`${contrastLabel(contrast, study)} was not analyzed (${contrast.status}).`);
      });
    const excluded = index.samples.filter((sample) => sample.included === false);
    if (excluded.length > 0) warnings.push(`${excluded.length} sample(s) were excluded from analysis.`);
    const unmapped = index.features.filter((feature) => feature.mapping_status && feature.mapping_status !== 'resolved');
    if (unmapped.length > 0) warnings.push(`${unmapped.length} feature(s) remain unmapped or ambiguous.`);
    if (analyzedContrasts.length > 0 && significantResults.length === 0) {
      warnings.push('No analyzed result passed the significance threshold; absence of a call is not evidence of no response.');
    }

    const mappedProteins = new Set(analyzedResults.map((result) => result.protein_entity_id).filter(Boolean));
    const significantProteins = new Set(significantResults.map((result) => result.protein_entity_id).filter(Boolean));
    const overlappingProteins = new Set(
      significantResults
        .filter((result) => byProtein.has(result.protein_entity_id))
        .map((result) => result.protein_entity_id)
    );

    return {
      metrics: [
        { label: 'GEO studies cataloged', value: String(index.studies.length) },
        { label: 'Analyzed contrasts', value: String(analyzedContrasts.length) },
        { label: 'Genes tested', value: String(new Set(analyzedResults.map((result) => result.gene_key)).size) },
        { label: 'Mapped host proteins', value: String(mappedProteins.size) },
        { label: 'Significant host proteins', value: String(significantProteins.size) },
        { label: 'Significant proteins with curated interactions', value: String(overlappingProteins.size) },
      ],
      findings,
      tables: [
        {
          title: STUDIES_TITLE,
          columns: [
            { key: 'accession', label: 'Study' },
            { key: 'organism', label: 'Organism' },
            { key: 'samples', label: 'Samples' },
            { key: 'contrasts', label: 'Contrasts' },
            { key: 'mapped_features', label: 'Mapped features' },
            { key: 'status', label: 'Status' },
          ],
          rows: studyRows,
        },
        {
          title: CONTRASTS_TITLE,
          columns: [
            { key: 'study', label: 'Study' },
            { key: 'name', label: 'Contrast' },
            { key: 'case_label', label: 'Case' },
            { key: 'control_label', label: 'Control' },
            { key: 'n_case', label: 'n case' },
            { key: 'n_control', label: 'n control' },
            { key: 'pairing', label: 'Pairing' },
            { key: 'status', label: 'Status' },
            { key: 'warnings', label: 'Warnings' },
          ],
          rows: contrastRows,
        },
        {
          title: DIFFERENTIAL_TITLE,
          columns: [
            { key: 'gene', label: 'Gene' },
            { key: 'protein', label: 'Host protein' },
            { key: 'log2_fold_change', label: 'log2 FC' },
            { key: 'p_value', label: 'p-value' },
            { key: 'q_value', label: 'q-value' },
            { key: 'direction', label: 'Direction' },
            { key: 'significant', label: 'Significant' },
            { key: 'contrast', label: 'Contrast' },
            { key: 'study', label: 'Study' },
          ],
          rows: differentialRows,
        },
        {
          title: OVERLAP_TITLE,
          columns: [
            { key: 'protein', label: 'Host protein' },
            { key: 'study', label: 'Study' },
            { key: 'contrast', label: 'Contrast' },
            { key: 'direction', label: 'Direction' },
            { key: 'log2_fold_change', label: 'log2 FC' },
            { key: 'q_value', label: 'q-value' },
            { key: 'interactions', label: 'Curated interactions' },
            { key: 'effectors', label: 'Effectors' },
            { key: 'pathogens', label: 'Pathogens' },
          ],
          rows: overlapRows,
        },
      ],
      notes: [
        'Omics results are computed observations, not curated interaction evidence.',
        'Only confirmed contrasts with at least two samples per group are tested.',
        'Each contrast is analyzed independently; no cross-study meta-analysis is performed.',
        'Interaction overlap is a presentation join and does not upgrade evidence classes.',
      ],
      warnings,
      omics_validation_issues: datasetIssues,
    };
  },

  validate(result) {
    const issues = [...(result.omics_validation_issues || [])];
    const tables = result.tables || [];
    const byTitle = new Map(tables.map((table) => [table.title, table]));
    [STUDIES_TITLE, CONTRASTS_TITLE, DIFFERENTIAL_TITLE, OVERLAP_TITLE].forEach((title) => {
      if (!byTitle.has(title)) issues.push(`Missing table: ${title}.`);
    });

    const differential = byTitle.get(DIFFERENTIAL_TITLE)?.rows || [];
    differential.forEach((row) => {
      ['log2_fold_change', 'p_value', 'q_value'].forEach((field) => {
        const value = row[field];
        if (value !== null && value !== undefined && !finiteNumber(value)) {
          issues.push(`Differential result for ${row.gene || '(unknown)'} has a non-numeric ${field}.`);
        }
      });
      ['p_value', 'q_value'].forEach((field) => {
        const value = row[field];
        if (finiteNumber(value) && (value < 0 || value > 1)) {
          issues.push(`Differential result for ${row.gene || '(unknown)'} has an out-of-range ${field}.`);
        }
      });
    });

    return { valid: issues.length === 0, issues };
  },
};
