/*
  dataset.js - Validation and normalization utilities for PathoMap datasets.

  Purpose: Cleans and validates raw JSON (from the curated file or a user
  upload) into a consistent internal shape before it reaches the UI. Ensures
  every pathogen/effector/host-protein row has the correct types, valid enum
  values, and unique IDs regardless of input quality.

  Exports:
    validateDataset(data)     Returns { valid, errors[], warnings[] }.
                              Errors block loading (structural problems);
                              warnings are non-fatal (bad enums, dupes, etc.).
    normalizeDataset(data)    Returns { meta, pathogens[], effectors[],
                              host_proteins[], host_targets[], references[] }
                              with every field coerced to
                              its expected type and unknown values defaulted.

  Private helpers:
    cleanString(v)    Coerce to trimmed string ('' for null/undefined).
    nullableString(v) Same but returns null instead of '' when empty.
    asNumber(v)       Parse float; null if not finite / empty.
    asInteger(v)      Parse integer; null if not a whole number.
    asBoolean(v)      Truthy coercion accepting true/1/'yes'/'y' strings.
    inferGenus(name)  Fallback: first word of the organism name.
    normalizeEntityId(v, type, used, fallback)  Preserve or generate a PM-* ID.

  Normalization guarantees:
    - pathogen_id / host_protein_id are unique positive integers (auto-assigned
      when missing, non-positive, or duplicated).
    - Every entity has a unique canonical entity_id (PM-PAT / PM-EFF / PM-HST /
      PM-TGT / PM-REF).
      Existing valid IDs are preserved; missing ones are generated.
    - Effector pathogen_id is resolved by name when absent; host-target links
      are stored through host_target_id and target-to-protein resolution lives
      in the host_targets table.
    - Effector sequence features are derived from `sequence` for any missing
      numeric feature column, matching uploaded-row ingest behavior.
    - Enum fields (gram_stain, strategy, assembly_level, curation_status for pathogens)
      fall back to 'unknown' / 'needs_review' when the value isn't in the allowed set.
    - Output rows contain ONLY the columns declared in schema.js (extras dropped).
    - meta.tables always reflects the post-normalization row counts.

  Used by: js/data/loader.js (setDataset/loadDataset) and js/ui/upload.js
  (validateDataset before accepting an upload).
*/

import {
  ASSEMBLY_LEVEL_VALUES,
  CURATION_STATUS_VALUES,
  GRAM_STAIN_VALUES,
  PATHOGEN_COLUMNS,
  SCHEMA_VERSION,
  STRATEGY_VALUES,
  STRATEGY_CODES,
  EFFECTOR_COLUMNS,
  HOST_PROTEIN_COLUMNS,
  HOST_TARGET_COLUMNS,
  REFERENCE_COLUMNS,
  AUDIT_STATUS_VALUES,
  RESOLUTION_STATUS_VALUES,
  INTERACTION_EVIDENCE_CLASS_VALUES,
} from '../data/schema.js';
import {
  canonicalEntityId,
  cleanIdentifier,
  isEntityId,
  makeEntityId,
  normalizeAccession,
} from '../data/identifiers.js';
import { OMICS_ARRAYS } from '../data/omics-schema.js';
import { calculateFeatures, SEQUENCE_FEATURE_KEYS } from '../experiment/features.js';

// ---------------------------------------------------------------------------
// Type-coercion helpers (private)
// ---------------------------------------------------------------------------

// Convert a value to a trimmed string, defaulting to empty string
function cleanString(value) {
  return value === null || value === undefined ? '' : String(value).trim();
}

// Convert a value to a trimmed string or null if empty (for nullable columns)
function nullableString(value) {
  const text = cleanString(value);
  return text || null;
}

// Convert a value to a number or null if invalid/empty
function asNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

// Convert a value to an integer or null if it's not a whole number
function asInteger(value) {
  const number = asNumber(value);
  return number !== null && Number.isInteger(number) ? number : null;
}

// Convert a value to a boolean (accepts true/false, 0/1, 'yes'/'no', 'y'/'n')
function asBoolean(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const text = cleanString(value).toLowerCase();
  return ['true', 'yes', '1', 'y'].includes(text);
}

// Keep a value only when it is an array (used for domains, GO terms, etc.)
function asArray(value) {
  return Array.isArray(value) ? value : [];
}

// Normalize an array of scalar strings (references, aliases, evidence URLs)
function asStringArray(value) {
  return asArray(value).map(cleanString).filter(Boolean);
}

// Accept pathway annotations from either the canonical array column or the
// convenience "pathways" list used by CSV/JSON uploads.
function annotationArray(value) {
  const values = Array.isArray(value) ? value : String(value ?? '').split(/[;,|]/);
  return [...new Set(values.map(cleanIdentifier).filter(Boolean))];
}

// Normalize an array of member objects (host-target family/complex members)
function asMemberArray(value) {
  return asArray(value)
    .filter((member) => member && typeof member === 'object' && !Array.isArray(member))
    .map((member) => ({
      name: cleanString(member.name),
      gene_symbol: cleanString(member.gene_symbol),
      uniprot_id: cleanString(member.uniprot_id),
    }))
    .filter((member) => member.name || member.gene_symbol || member.uniprot_id);
}

// Preserve only syntactically valid PM-REF identifiers.
function asReferenceIds(value) {
  return asStringArray(value).filter((id) => isEntityId(id, 'reference'));
}

// Keep a value only when it is a plain object (e.g. signal_peptide), else null
function asObjectOrNull(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

// Shared sequence/annotation enrichment added by the API build pipeline.
function normalizeSequenceEnrichment(row) {
  return {
    sequence: nullableString(row.sequence),
    domains: asArray(row.domains),
    go_terms: asArray(row.go_terms),
  };
}

// Host proteins also carry molecular metrics computed during the protein build.
function normalizeHostProteinFeatures(row) {
  return {
    ...normalizeSequenceEnrichment(row),
    sequence_length: asInteger(row.sequence_length),
    molecular_weight_da: asNumber(row.molecular_weight_da),
    isoelectric_point: asNumber(row.isoelectric_point),
    gravy_score: asNumber(row.gravy_score),
  };
}

// Effectors may carry numeric features or only a sequence; derive what is
// missing so both sources present a complete feature vector when possible.
function normalizeEffectorFeatures(row) {
  const provided = {
    sequence_length: asInteger(row.sequence_length),
    molecular_weight_da: asNumber(row.molecular_weight_da),
    isoelectric_point: asNumber(row.isoelectric_point),
    gravy_score: asNumber(row.gravy_score),
  };
  if (SEQUENCE_FEATURE_KEYS.every((key) => provided[key] !== null)) return provided;

  const derived = calculateFeatures(row.sequence);
  return Object.fromEntries(
    SEQUENCE_FEATURE_KEYS.map((key) => [key, provided[key] ?? derived[key]])
  );
}

// Prefer an explicit effector phenotype; otherwise inherit a non-unknown
// pathogen strategy so every derived label stays traceable to its source.
function normalizeEffectorLabel(row, pathogenId, pathogenStrategyById) {
  const direct = nullableString(row.phenotype);
  if (direct) {
    return {
      phenotype: direct,
      phenotype_source: 'direct',
      phenotype_code: STRATEGY_CODES[direct] ?? null,
    };
  }

  const strategy = pathogenId === null ? null : pathogenStrategyById.get(pathogenId) ?? null;
  if (!strategy || strategy === 'unknown') {
    return { phenotype: null, phenotype_source: null, phenotype_code: null };
  }

  return {
    phenotype: strategy,
    phenotype_source: 'pathogen.strategy',
    phenotype_code: STRATEGY_CODES[strategy] ?? null,
  };
}

// Infer genus from a pathogen name (first word) when the genus field is empty
function inferGenus(name) {
  return name.split(/\s+/).filter(Boolean)[0] || '';
}

// Preserve a valid, unused entity ID; otherwise derive one from the curated
// numeric key (pathogens/host proteins) or assign the next free sequence.
function normalizeEntityId(value, entityType, usedIds, fallbackNumber = null) {
  const canonical = canonicalEntityId(value, entityType);
  if (canonical && !usedIds.has(canonical)) {
    usedIds.add(canonical);
    return canonical;
  }
  let number =
    Number.isInteger(fallbackNumber) && fallbackNumber > 0 ? fallbackNumber : 1;
  let generated = makeEntityId(entityType, number);
  while (usedIds.has(generated)) {
    number += 1;
    generated = makeEntityId(entityType, number);
  }
  usedIds.add(generated);
  return generated;
}

// Report malformed/duplicate entity IDs without blocking an upload.
function validateEntityIds(rows, entityType, warnings, label) {
  const seen = new Set();
  rows.forEach((row, index) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return;
    const id = row.entity_id;
    if (id === undefined || id === null || id === '') return;
    if (!isEntityId(id, entityType)) {
      warnings.push(`${label} row ${index + 1}: invalid entity_id "${id}".`);
      return;
    }
    if (seen.has(id)) {
      warnings.push(`${label} row ${index + 1}: duplicate entity_id ${id}.`);
    }
    seen.add(id);
  });
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

// Validate a dataset structure and return errors (fatal) + warnings (advisory)
export function validateDataset(data) {
  const errors = [];
  const warnings = [];

  // Check basic structure: must be a non-array object with a pathogens array
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { valid: false, errors: ['Dataset must be a JSON object.'], warnings };
  }
  if (!Array.isArray(data.pathogens)) {
    return {
      valid: false,
      errors: ['Missing required array: pathogens.'],
      warnings,
    };
  }
  if (data.pathogens.length === 0) {
    warnings.push('The pathogens array is empty.');
  }

  // Warn about unrecognized top-level arrays (ignored by the app)
  const knownTables = [
    'pathogens',
    'effectors',
    'host_proteins',
    'host_targets',
    'references',
    'interactions',
    'interaction_evidence',
    'external_identifiers',
    'external_records',
    'annotations',
    ...OMICS_ARRAYS,
  ];
  const extraTables = Object.keys(data).filter(
    (key) => !['meta', ...knownTables].includes(key) && Array.isArray(data[key])
  );
  if (extraTables.length) {
    warnings.push(`Ignored unrecognized tables: ${extraTables.join(', ')}.`);
  }

  // Track duplicates across rows for name and id uniqueness checks
  const seenNames = new Set();
  const seenIds = new Set();

  // Validate each pathogen row (structural errors vs advisory warnings)
  data.pathogens.forEach((row, index) => {
    const label = `Row ${index + 1}`;
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      errors.push(`${label}: expected an object.`);
      return;
    }
    const name = cleanString(row.name);
    if (!name) {
      errors.push(`${label}: name is required.`);
    } else if (seenNames.has(name.toLowerCase())) {
      warnings.push(`${label}: duplicate pathogen name "${name}".`);
    } else {
      seenNames.add(name.toLowerCase());
    }

    // Duplicate IDs are warned (not errored) — normalizeDataset will reassign
    const id = asInteger(row.pathogen_id);
    if (id !== null) {
      if (seenIds.has(id)) warnings.push(`${label}: duplicate pathogen_id ${id}.`);
      seenIds.add(id);
    }

    // Validate enum values (unknown values are warnings; normalize defaults them)
    if (row.gram_stain !== undefined && !GRAM_STAIN_VALUES.includes(row.gram_stain)) {
      warnings.push(`${label}: unknown gram_stain "${row.gram_stain}".`);
    }
    if (row.strategy !== undefined && !STRATEGY_VALUES.includes(row.strategy)) {
      warnings.push(`${label}: unknown strategy "${row.strategy}".`);
    }
    if (row.assembly_level !== undefined && !ASSEMBLY_LEVEL_VALUES.includes(row.assembly_level)) {
      warnings.push(`${label}: unknown assembly_level "${row.assembly_level}".`);
    }
    if (
      row.curation_status !== undefined &&
      !CURATION_STATUS_VALUES.includes(row.curation_status)
    ) {
      warnings.push(`${label}: unknown curation_status "${row.curation_status}".`);
    }

    // Validate numeric fields (must parse to a finite number when present)
    ['genome_size_mb', 'gc_content', 'n_contigs', 'tax_id'].forEach((key) => {
      if (row[key] !== undefined && row[key] !== null && row[key] !== '' && asNumber(row[key]) === null) {
        warnings.push(`${label}: ${key} is not numeric.`);
      }
    });

    // DOIs should start with "10." per the DOI standard
    if (row.reference_doi && !cleanString(row.reference_doi).startsWith('10.')) {
      warnings.push(`${label}: reference_doi does not look like a DOI.`);
    }
  });

  // Entity-ID format/uniqueness for every table
  validateEntityIds(data.pathogens, 'pathogen', warnings, 'Pathogen');
  const effectorRows = Array.isArray(data.effectors) ? data.effectors : [];
  const hostProteinRows = Array.isArray(data.host_proteins) ? data.host_proteins : [];
  const hostTargetRows = Array.isArray(data.host_targets) ? data.host_targets : [];
  const referenceRows = Array.isArray(data.references) ? data.references : [];
  const interactionRows = Array.isArray(data.interactions) ? data.interactions : [];
  const interactionEvidenceRows = Array.isArray(data.interaction_evidence) ? data.interaction_evidence : [];
  validateEntityIds(effectorRows, 'effector', warnings, 'Effector');
  validateEntityIds(hostProteinRows, 'host_protein', warnings, 'Host protein');
  validateEntityIds(hostTargetRows, 'host_target', warnings, 'Host target');
  validateEntityIds(referenceRows, 'reference', warnings, 'Reference');
  interactionRows.forEach((row, index) => {
    if (!isEntityId(row?.interaction_id, 'interaction')) warnings.push(`Interaction row ${index + 1}: invalid interaction_id.`);
  });
  interactionEvidenceRows.forEach((row, index) => {
    if (!isEntityId(row?.evidence_id, 'interaction_evidence')) warnings.push(`Interaction evidence row ${index + 1}: invalid evidence_id.`);
    if (row?.evidence_class && !INTERACTION_EVIDENCE_CLASS_VALUES.includes(row.evidence_class)) warnings.push(`Interaction evidence row ${index + 1}: invalid evidence_class.`);
  });

  // Referential integrity for foreign keys (advisory; normalization keeps rows)
  const pathogenIds = new Set(
    data.pathogens.map((row) => asInteger(row?.pathogen_id)).filter((id) => id !== null)
  );
  const hostProteinIds = new Set(
    hostProteinRows.map((row) => asInteger(row?.host_protein_id)).filter((id) => id !== null)
  );
  const hostTargetIds = new Set(
    hostTargetRows.map((row) => asInteger(row?.host_target_id)).filter((id) => id !== null)
  );
  const referenceIds = new Set(referenceRows.map((row) => row?.entity_id).filter(Boolean));
  effectorRows.forEach((row, index) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return;
    const label = `Effector row ${index + 1}`;
    const pathogenId = asInteger(row.pathogen_id);
    if (pathogenId !== null && !pathogenIds.has(pathogenId)) {
      warnings.push(`${label}: unknown pathogen_id ${pathogenId}.`);
    }
    const hostTargetId = asInteger(row.host_target_id);
    if (hostTargetId !== null && !hostTargetIds.has(hostTargetId)) {
      warnings.push(`${label}: unknown host_target_id ${hostTargetId}.`);
    }
  });
  [
    ['Pathogen', data.pathogens],
    ['Effector', effectorRows],
    ['Host protein', hostProteinRows],
  ].forEach(([label, rows]) => {
    rows.forEach((row, index) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) return;
      asStringArray(row.reference_ids).forEach((refId) => {
        if (!referenceIds.has(refId)) {
          warnings.push(`${label} row ${index + 1}: unknown reference_id ${refId}.`);
        }
      });
    });
  });
  hostTargetRows.forEach((row, index) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return;
    const label = `Host target row ${index + 1}`;
    const hostProteinId = asInteger(row.host_protein_id);
    if (hostProteinId !== null && !hostProteinIds.has(hostProteinId)) {
      warnings.push(`${label}: unknown host_protein_id ${hostProteinId}.`);
    }
    if (row.audit_status && !AUDIT_STATUS_VALUES.includes(row.audit_status)) {
      warnings.push(`${label}: unknown audit_status "${row.audit_status}".`);
    }
    if (row.resolution_status && !RESOLUTION_STATUS_VALUES.includes(row.resolution_status)) {
      warnings.push(`${label}: unknown resolution_status "${row.resolution_status}".`);
    }
  });

  // Legacy/uploaded rows without IDs still load; normalization assigns them.
  if (data.pathogens.some((row) => !row?.entity_id)) {
    warnings.push('Some pathogens lack an entity_id; IDs will be generated on load.');
  }
  if (effectorRows.some((row) => !row?.entity_id)) {
    warnings.push('Some effectors lack an entity_id; IDs will be generated on load.');
  }
  if (hostProteinRows.some((row) => !row?.entity_id)) {
    warnings.push('Some host proteins lack an entity_id; IDs will be generated on load.');
  }
  if (hostTargetRows.some((row) => !row?.entity_id)) {
    warnings.push('Some host targets lack an entity_id; IDs will be generated on load.');
  }
  if (referenceRows.some((row) => !row?.entity_id)) {
    warnings.push('Some references lack an entity_id; IDs will be generated on load.');
  }

  return { valid: errors.length === 0, errors, warnings };
}

// Compute dataset quality metrics
export function computeDatasetQuality(data) {
  const metrics = {
    tables: {},
    overall: { score: 0, issues: [], strengths: [] },
  };

  const tables = [
    { name: 'pathogens', rows: data.pathogens || [], required: true },
    { name: 'effectors', rows: data.effectors || [], required: false },
    { name: 'host_proteins', rows: data.host_proteins || [], required: false },
    { name: 'host_targets', rows: data.host_targets || [], required: false },
    { name: 'references', rows: data.references || [], required: false },
    { name: 'interactions', rows: data.interactions || [], required: false },
    { name: 'interaction_evidence', rows: data.interaction_evidence || [], required: false },
  ];

  // Build ID sets for referential integrity checks
  const pathogenIds = new Set(
    (data.pathogens || []).map((row) => asInteger(row?.pathogen_id)).filter((id) => id !== null)
  );
  const hostProteinIds = new Set(
    (data.host_proteins || []).map((row) => asInteger(row?.host_protein_id)).filter((id) => id !== null)
  );
  const hostTargetIds = new Set(
    (data.host_targets || []).map((row) => asInteger(row?.host_target_id)).filter((id) => id !== null)
  );
  const referenceIds = new Set((data.references || []).map((row) => row?.entity_id).filter(Boolean));
  const effectorIds = new Set((data.effectors || []).map((row) => row?.entity_id).filter(Boolean));
  const interactionIds = new Set((data.interactions || []).map((row) => row?.interaction_id).filter(Boolean));

  tables.forEach(({ name, rows, required }) => {
    if (rows.length === 0) {
      metrics.tables[name] = {
        row_count: 0,
        completeness: 0,
        has_entity_ids: false,
        referential_integrity: null,
      };
      if (required) {
        metrics.overall.issues.push(`${name} table is empty (required)`);
      }
      return;
    }

    // Field completeness: percentage of non-null values across all fields
    const totalFields = rows.length * Object.keys(rows[0] || {}).length;
    const filledFields = rows.reduce((sum, row) => {
      return sum + Object.values(row || {}).filter((v) => v !== null && v !== undefined && v !== '').length;
    }, 0);
    const completeness = totalFields > 0 ? (filledFields / totalFields) * 100 : 0;

    // Entity ID coverage
    const hasEntityIds = rows.some((row) => row?.entity_id);
    const entityIdCoverage = rows.filter((row) => row?.entity_id).length / rows.length;

    // Referential integrity based on table type
    let referentialIntegrity = null;
    let integrityIssues = [];

    if (name === 'effectors') {
      const resolvedPathogens = rows.filter((row) => {
        const pid = asInteger(row?.pathogen_id);
        return pid === null || pathogenIds.has(pid);
      }).length;
      const resolvedTargets = rows.filter((row) => {
        const tid = asInteger(row?.host_target_id);
        return tid === null || hostTargetIds.has(tid);
      }).length;
      referentialIntegrity = ((resolvedPathogens + resolvedTargets) / (rows.length * 2)) * 100;
      if (resolvedPathogens < rows.length) {
        integrityIssues.push(`${rows.length - resolvedPathogens} effectors reference unknown pathogens`);
      }
      if (resolvedTargets < rows.length) {
        integrityIssues.push(`${rows.length - resolvedTargets} effectors reference unknown host targets`);
      }
    }

    if (name === 'host_targets') {
      const resolvedProteins = rows.filter((row) => {
        const pid = asInteger(row?.host_protein_id);
        return pid === null || hostProteinIds.has(pid);
      }).length;
      referentialIntegrity = (resolvedProteins / rows.length) * 100;
      if (resolvedProteins < rows.length) {
        integrityIssues.push(`${rows.length - resolvedProteins} host targets reference unknown proteins`);
      }
    }

    if (name === 'interactions') {
      const resolvedEffectors = rows.filter((row) => effectorIds.has(row?.effector_id)).length;
      const resolvedProteins = rows.filter((row) => hostProteinIds.has(row?.host_protein_id)).length;
      referentialIntegrity = ((resolvedEffectors + resolvedProteins) / (rows.length * 2)) * 100;
      if (resolvedEffectors < rows.length) {
        integrityIssues.push(`${rows.length - resolvedEffectors} interactions reference unknown effectors`);
      }
      if (resolvedProteins < rows.length) {
        integrityIssues.push(`${rows.length - resolvedProteins} interactions reference unknown proteins`);
      }
    }

    if (name === 'interaction_evidence') {
      const resolvedInteractions = rows.filter((row) => interactionIds.has(row?.interaction_id)).length;
      referentialIntegrity = (resolvedInteractions / rows.length) * 100;
      if (resolvedInteractions < rows.length) {
        integrityIssues.push(`${rows.length - resolvedInteractions} evidence records reference unknown interactions`);
      }
    }

    metrics.tables[name] = {
      row_count: rows.length,
      completeness: Math.round(completeness),
      entity_id_coverage: Math.round(entityIdCoverage * 100),
      referential_integrity: referentialIntegrity !== null ? Math.round(referentialIntegrity) : null,
      integrity_issues: integrityIssues,
    };

    // Track overall strengths/issues
    if (completeness > 80) {
      metrics.overall.strengths.push(`${name} table has high field completeness (${Math.round(completeness)}%)`);
    } else if (completeness < 50 && rows.length > 0) {
      metrics.overall.issues.push(`${name} table has low field completeness (${Math.round(completeness)}%)`);
    }

    if (entityIdCoverage < 0.5) {
      metrics.overall.issues.push(`${name} table lacks entity IDs (${Math.round(entityIdCoverage * 100)}% covered)`);
    }

    if (referentialIntegrity !== null && referentialIntegrity < 80) {
      metrics.overall.issues.push(`${name} referential integrity is low (${Math.round(referentialIntegrity)}%)`);
    }
  });

  // Enum coverage for pathogens
  if (data.pathogens && data.pathogens.length > 0) {
    const strategies = new Set(data.pathogens.map((p) => p.strategy).filter(Boolean));
    const strategyCoverage = (strategies.size / STRATEGY_VALUES.length) * 100;
    metrics.tables.pathogens.strategy_coverage = Math.round(strategyCoverage);
    if (strategyCoverage > 60) {
      metrics.overall.strengths.push(`Good strategy diversity (${strategies.size}/${STRATEGY_VALUES.length} represented)`);
    }
  }

  // External-source coverage: imported evidence must stay attributable.
  const evidenceRows = Array.isArray(data.interaction_evidence) ? data.interaction_evidence : [];
  const evidenceBySource = {};
  evidenceRows.forEach((row) => {
    const source = typeof row?.source_database === 'string' && row.source_database
      ? row.source_database
      : 'curated';
    evidenceBySource[source] = (evidenceBySource[source] || 0) + 1;
  });
  const identifierRows = Array.isArray(data.external_identifiers) ? data.external_identifiers : [];
  const identifiersBySource = {};
  identifierRows.forEach((row) => {
    const source = typeof row?.source_database === 'string' && row.source_database
      ? row.source_database
      : 'unknown';
    identifiersBySource[source] = (identifiersBySource[source] || 0) + 1;
  });
  const importedEvidence = evidenceRows.filter(
    (row) => typeof row?.source_database === 'string'
      && !['curated', 'manual', 'pathomap-derived'].includes(row.source_database),
  ).length;
  metrics.external = {
    evidence_records: evidenceRows.length,
    evidence_by_source: evidenceBySource,
    imported_evidence: importedEvidence,
    external_identifiers: identifierRows.length,
    identifiers_by_source: identifiersBySource,
  };

  // Calculate overall score (0-100)
  const tableScores = Object.values(metrics.tables)
    .filter((t) => t.row_count > 0)
    .map((t) => {
      let score = t.completeness * 0.4;
      score += t.entity_id_coverage * 0.3;
      if (t.referential_integrity !== null) {
        score += t.referential_integrity * 0.3;
      } else {
        score += 100 * 0.3; // No referential checks needed
      }
      return score;
    });

  metrics.overall.score = tableScores.length > 0
    ? Math.round(tableScores.reduce((a, b) => a + b, 0) / tableScores.length)
    : 0;

  return metrics;
}

// ---------------------------------------------------------------------------
// Normalization
// ---------------------------------------------------------------------------

// Normalize a dataset: coerce types, dedupe IDs, apply enum fallbacks, and
// restrict output to the columns declared in schema.js
export function normalizeDataset(data) {
  const sourceRows = Array.isArray(data?.pathogens) ? data.pathogens : [];
  const usedIds = new Set();
  const usedEntityIds = new Set();
  let nextId = 1;

  const pathogens = sourceRows
    .filter((row) => row && typeof row === 'object' && !Array.isArray(row))
    .map((row) => {
      const name = cleanString(row.name);
      const genus = cleanString(row.genus) || inferGenus(name);
      const species = cleanString(row.species) || name;
      let pathogenId = asInteger(row.pathogen_id);
      // Assign a fresh ID if missing, non-positive, or already used
      if (
        pathogenId === null ||
        pathogenId <= 0 ||
        usedIds.has(pathogenId)
      ) {
        while (usedIds.has(nextId)) nextId += 1;
        pathogenId = nextId;
      }
      usedIds.add(pathogenId);
      nextId = Math.max(nextId, pathogenId + 1);

      // Normalize all fields: enums fall back to defaults, numbers to null
      const normalized = {
        entity_id: normalizeEntityId(
          row.entity_id,
          'pathogen',
          usedEntityIds,
          pathogenId
        ),
        pathogen_id: pathogenId,
        name,
        genus,
        species,
        serovar: nullableString(row.serovar),
        tax_id: asInteger(row.tax_id),
        family: cleanString(row.family),
        order_name: cleanString(row.order_name),
        class_name: cleanString(row.class_name),
        phylum: cleanString(row.phylum),
        gram_stain: GRAM_STAIN_VALUES.includes(row.gram_stain) ? row.gram_stain : 'unknown',
        acid_fast: asBoolean(row.acid_fast),
        strategy: STRATEGY_VALUES.includes(row.strategy) ? row.strategy : 'unknown',
        genome_accession: nullableString(row.genome_accession),
        assembly_level: ASSEMBLY_LEVEL_VALUES.includes(row.assembly_level)
          ? row.assembly_level
          : 'unknown',
        genome_size_mb: asNumber(row.genome_size_mb),
        gc_content: asNumber(row.gc_content),
        n_contigs: asInteger(row.n_contigs),
        reference_doi: cleanString(row.reference_doi),
        reference_ids: asReferenceIds(row.reference_ids),
        description: cleanString(row.description),
        curation_status: CURATION_STATUS_VALUES.includes(row.curation_status)
          ? row.curation_status
          : 'needs_review',
        last_updated: cleanString(row.last_updated),
      };

      // Keep only declared columns (drops unknown/extra keys from input)
      return Object.fromEntries(PATHOGEN_COLUMNS.map((key) => [key, normalized[key]]));
    });

  // Resolve effector -> pathogen links by display name when the integer FK is
  // missing (legacy uploads) so the stable identifier link survives import.
  const pathogenIdByName = new Map(
    pathogens
      .filter((row) => row.name)
      .map((row) => [row.name.toLowerCase(), row.pathogen_id])
  );
  const pathogenStrategyById = new Map(
    pathogens
      .filter((row) => row.strategy && row.strategy !== 'unknown')
      .map((row) => [row.pathogen_id, row.strategy])
  );

  // Normalize effectors (stable ID plus nullable foreign keys)
  const sourceEffectors = Array.isArray(data?.effectors) ? data.effectors : [];
  const usedEffectorEntityIds = new Set();
  const effectors = sourceEffectors
    .filter((row) => row && typeof row === 'object' && !Array.isArray(row))
    .map((row) => {
      const pathogenId =
        asInteger(row.pathogen_id) ??
        pathogenIdByName.get(cleanString(row.pathogen_name).toLowerCase()) ??
        null;
      const label = normalizeEffectorLabel(row, pathogenId, pathogenStrategyById);
      const normalized = {
        entity_id: normalizeEntityId(
          row.entity_id,
          'effector',
          usedEffectorEntityIds
        ),
        effector_name: cleanString(row.effector_name),
        effector_name_class: cleanString(row.effector_name_class),
        pathogen_id: pathogenId,
        pathogen_name: cleanString(row.pathogen_name),
        host_target_id: asInteger(row.host_target_id),
        host_target: cleanString(row.host_target),
        host_target_class: cleanString(row.host_target_class),
        type: cleanString(row.type),
        type_class: cleanString(row.type_class),
        mechanism: cleanString(row.mechanism),
        mechanism_class: cleanString(row.mechanism_class),
        ...label,
        uniprot_id: normalizeAccession(row.uniprot_id),
        ...normalizeSequenceEnrichment(row),
        ...normalizeEffectorFeatures(row),
        signal_peptide: asObjectOrNull(row.signal_peptide),
        transmembrane_regions: asArray(row.transmembrane_regions),
        reference_ids: asReferenceIds(row.reference_ids),
      };

      // Keep only declared columns
      return Object.fromEntries(EFFECTOR_COLUMNS.map((key) => [key, normalized[key]]));
    });

  // Normalize host_proteins (same ID-dedup pattern as pathogens)
  const sourceHostProteins = Array.isArray(data?.host_proteins) ? data.host_proteins : [];
  const usedHostProteinIds = new Set();
  const usedHostEntityIds = new Set();
  let nextHostProteinId = 1;
  const host_proteins = sourceHostProteins
    .filter((row) => row && typeof row === 'object' && !Array.isArray(row))
    .map((row) => {
      let hostProteinId = asInteger(row.host_protein_id);
      // Assign a fresh ID if missing, non-positive, or already used
      if (
        hostProteinId === null ||
        hostProteinId <= 0 ||
        usedHostProteinIds.has(hostProteinId)
      ) {
        while (usedHostProteinIds.has(nextHostProteinId)) nextHostProteinId += 1;
        hostProteinId = nextHostProteinId;
      }
      usedHostProteinIds.add(hostProteinId);
      nextHostProteinId = Math.max(nextHostProteinId, hostProteinId + 1);

      const normalized = {
        entity_id: normalizeEntityId(
          row.entity_id,
          'host_protein',
          usedHostEntityIds,
          hostProteinId
        ),
        host_protein_id: hostProteinId,
        protein_name: cleanString(row.protein_name),
        gene_name: cleanString(row.gene_name),
        uniprot_id: normalizeAccession(row.uniprot_id),
        ...normalizeHostProteinFeatures(row),
        localization: cleanString(row.localization),
        function: cleanString(row.function),
        pathway: nullableString(row.pathway),
        pathways_detailed: annotationArray([
          ...asArray(row.pathways),
          ...asArray(row.pathways_detailed),
        ]),
        interacting_partners: asArray(row.interacting_partners),
        reference_doi: nullableString(row.reference_doi),
        reference_ids: asReferenceIds(row.reference_ids),
        evidence_source: nullableString(row.evidence_source),
        last_updated: cleanString(row.last_updated),
      };

      // Keep only declared columns
      return Object.fromEntries(HOST_PROTEIN_COLUMNS.map((key) => [key, normalized[key]]));
    });

  // Normalize audited host targets. Keep the original target annotation and
  // ensure that only known resolution statuses make it into the UI state.
  const sourceHostTargets = Array.isArray(data?.host_targets) ? data.host_targets : [];
  const usedHostTargetIds = new Set();
  const usedHostTargetEntityIds = new Set();
  let nextHostTargetId = 1;
  const host_targets = sourceHostTargets
    .filter((row) => row && typeof row === 'object' && !Array.isArray(row))
    .map((row) => {
      let hostTargetId = asInteger(row.host_target_id);
      if (hostTargetId === null || hostTargetId <= 0 || usedHostTargetIds.has(hostTargetId)) {
        while (usedHostTargetIds.has(nextHostTargetId)) nextHostTargetId += 1;
        hostTargetId = nextHostTargetId;
      }
      usedHostTargetIds.add(hostTargetId);
      nextHostTargetId = Math.max(nextHostTargetId, hostTargetId + 1);

      const auditStatus = AUDIT_STATUS_VALUES.includes(row.audit_status)
        ? row.audit_status
        : 'unresolved';
      const resolutionStatus = RESOLUTION_STATUS_VALUES.includes(row.resolution_status)
        ? row.resolution_status
        : 'unresolved';
      const normalized = {
        entity_id: normalizeEntityId(
          row.entity_id,
          'host_target',
          usedHostTargetEntityIds,
          hostTargetId
        ),
        host_target_id: hostTargetId,
        name: cleanString(row.name),
        host_target_class: cleanString(row.host_target_class),
        host_protein_id: asInteger(row.host_protein_id),
        resolution_status: resolutionStatus,
        audit_status: auditStatus,
        resolved_name: nullableString(row.resolved_name),
        gene_symbol: nullableString(row.gene_symbol),
        uniprot_id: normalizeAccession(row.uniprot_id),
        aliases: asStringArray(row.aliases),
        members: asMemberArray(row.members),
        evidence_sources: asStringArray(row.evidence_sources),
        audit_notes: nullableString(row.audit_notes),
      };
      return Object.fromEntries(HOST_TARGET_COLUMNS.map((key) => [key, normalized[key]]));
    });

  // Normalize DOI references independently of the rows that cite them. A
  // missing ID remains loadable, but gets a stable PM-REF identifier in memory.
  const sourceReferences = Array.isArray(data?.references) ? data.references : [];
  const usedReferenceEntityIds = new Set();
  const references = sourceReferences
    .filter((row) => row && typeof row === 'object' && !Array.isArray(row))
    .map((row, index) => {
      const doi = cleanIdentifier(row.doi)?.toLowerCase() || null;
      const pmid = cleanIdentifier(row.pmid) || null;
      const normalized = {
        entity_id: normalizeEntityId(
          row.entity_id,
          'reference',
          usedReferenceEntityIds,
          index + 1
        ),
        doi,
        pmid,
        source_database: nullableString(row.source_database) || 'curated',
        url:
          nullableString(row.url) ||
          (doi
            ? `https://doi.org/${doi}`
            : pmid
              ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`
              : null),
      };
      return Object.fromEntries(REFERENCE_COLUMNS.map((key) => [key, normalized[key]]));
    });

  const interactions = (Array.isArray(data?.interactions) ? data.interactions : [])
    .filter((row) => row && typeof row === 'object' && !Array.isArray(row))
    .map((row) => ({
      interaction_id: canonicalEntityId(row.interaction_id, 'interaction'),
      effector_id: canonicalEntityId(row.effector_id, 'effector'),
      host_protein_id: canonicalEntityId(row.host_protein_id, 'host_protein'),
      mechanism: nullableString(row.mechanism),
      interaction_type: cleanString(row.interaction_type),
      provenance: cleanString(row.provenance),
    }))
    .filter((row) => row.interaction_id && row.effector_id && row.host_protein_id);
  const interaction_evidence = (Array.isArray(data?.interaction_evidence) ? data.interaction_evidence : [])
    .filter((row) => row && typeof row === 'object' && !Array.isArray(row))
    .map((row) => ({
      evidence_id: canonicalEntityId(row.evidence_id, 'interaction_evidence'),
      interaction_id: canonicalEntityId(row.interaction_id, 'interaction'),
      evidence_class: INTERACTION_EVIDENCE_CLASS_VALUES.includes(row.evidence_class) ? row.evidence_class : 'hypothetical',
      doi: cleanIdentifier(row.doi)?.toLowerCase() || null,
      pmid: cleanIdentifier(row.pmid),
      database_accession: nullableString(row.database_accession),
      provenance: cleanString(row.provenance),
      note: nullableString(row.note),
      source_database: nullableString(row.source_database),
      source_record_id: nullableString(row.source_record_id),
      detection_method: nullableString(row.detection_method),
      interaction_type: nullableString(row.interaction_type),
      confidence_value: asNumber(row.confidence_value),
      confidence_method: nullableString(row.confidence_method),
      retrieved_at: nullableString(row.retrieved_at),
    }))
    .filter((row) => row.evidence_id && row.interaction_id);

  // Omics tables are computed observations, not curated interaction evidence.
  // Preserve them as shallow copies so a separate catalog can be attached
  // without changing the curated tables.
  const omics = {};
  OMICS_ARRAYS.forEach((key) => {
    omics[key] = (Array.isArray(data?.[key]) ? data[key] : [])
      .filter((row) => row && typeof row === 'object' && !Array.isArray(row))
      .map((row) => ({ ...row }));
  });
  const omicsMeta = data?.omics_meta && typeof data.omics_meta === 'object' ? { ...data.omics_meta } : null;

  // Merge caller meta with our own fields; tables[] always reflects final counts
  const tableCounts = {
    pathogens: pathogens.length,
    effectors: effectors.length,
    host_proteins: host_proteins.length,
    host_targets: host_targets.length,
    references: references.length,
    interactions: interactions.length,
    interaction_evidence: interaction_evidence.length,
  };
  OMICS_ARRAYS.forEach((key) => {
    if (omics[key].length > 0) tableCounts[key] = omics[key].length;
  });
  const meta = {
    dataset: 'pathomap',
    schema_version: SCHEMA_VERSION,
    ...(data?.meta && typeof data.meta === 'object' ? data.meta : {}),
    tables: tableCounts,
  };

  return {
    meta,
    pathogens,
    effectors,
    host_proteins,
    host_targets,
    references,
    interactions,
    interaction_evidence,
    ...omics,
    ...(omicsMeta ? { omics_meta: omicsMeta } : {}),
  };
}
