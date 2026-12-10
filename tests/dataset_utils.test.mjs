import test from 'node:test';
import assert from 'node:assert/strict';

import {
    EFFECTOR_COLUMNS,
    HOST_PROTEIN_COLUMNS,
    HOST_TARGET_COLUMNS,
    PATHOGEN_COLUMNS,
    REFERENCE_COLUMNS,
    SCHEMA_VERSION,
} from '../js/data/schema.js';
import { computeDatasetQuality, normalizeDataset, validateDataset } from '../js/utils/dataset.js';

test('validateDataset reports advisory warnings without blocking the dataset', () => {
    const result = validateDataset({
        mystery: [1],
        pathogens: [
            { entity_id: 'bad', pathogen_id: 1, name: 'Alpha' },
            {
                entity_id: 'PM-PAT-0001',
                pathogen_id: 1,
                name: 'alpha',
                gram_stain: 'weird',
                reference_doi: 'oops',
                tax_id: 'nope',
            },
            { pathogen_id: 2, name: 'Gamma', strategy: 'cryptic' },
            { entity_id: 'PM-PAT-0001', pathogen_id: 3, name: 'Delta' },
        ],
        effectors: [{ entity_id: 'PM-EFF-0001', pathogen_id: 999 }],
        host_targets: [{ entity_id: 'PM-TGT-0001', host_protein_id: 999, audit_status: 'bogus' }],
        interactions: [{ interaction_id: 'bad' }],
        interaction_evidence: [{ evidence_id: 'bad', evidence_class: 'maybe' }],
    });

    assert.equal(result.valid, true);
    assert.deepEqual(result.errors, []);
    assert.ok(result.warnings.some((warning) => warning.includes('Ignored unrecognized tables: mystery')));
    assert.ok(result.warnings.some((warning) => warning.includes('duplicate pathogen name "alpha"')));
    assert.ok(result.warnings.some((warning) => warning.includes('duplicate pathogen_id 1')));
    assert.ok(result.warnings.some((warning) => warning.includes('unknown gram_stain "weird"')));
    assert.ok(result.warnings.some((warning) => warning.includes('tax_id is not numeric')));
    assert.ok(result.warnings.some((warning) => warning.includes('reference_doi does not look like a DOI')));
    assert.ok(result.warnings.some((warning) => warning.includes('invalid entity_id "bad"')));
    assert.ok(result.warnings.some((warning) => warning.includes('duplicate entity_id PM-PAT-0001')));
    assert.ok(result.warnings.some((warning) => warning.includes('IDs will be generated on load')));
    assert.ok(result.warnings.some((warning) => warning.includes('unknown pathogen_id 999')));
    assert.ok(result.warnings.some((warning) => warning.includes('unknown host_protein_id 999')));
    assert.ok(result.warnings.some((warning) => warning.includes('invalid interaction_id')));
    assert.ok(result.warnings.some((warning) => warning.includes('invalid evidence_id')));
    assert.ok(result.warnings.some((warning) => warning.includes('invalid evidence_class')));
});

test('validateDataset blocks structural errors', () => {
    assert.deepEqual(validateDataset(null), {
        valid: false,
        errors: ['Dataset must be a JSON object.'],
        warnings: [],
    });
    assert.deepEqual(validateDataset({}).errors, ['Missing required array: pathogens.']);
    assert.deepEqual(validateDataset({ pathogens: [null] }).errors, ['Row 1: expected an object.']);
    assert.deepEqual(validateDataset({ pathogens: [{}] }).errors, ['Row 1: name is required.']);
});

test('normalizeDataset generates unique canonical IDs and resolves links by name', () => {
    const normalized = normalizeDataset({
        meta: { built_at: '2026-01-01T00:00:00Z' },
        pathogens: [
            { pathogen_id: 1, name: 'Alpha one' },
            { entity_id: 'PM-PAT-0001', pathogen_id: 1, name: 'Beta two' },
            { entity_id: 'bad', pathogen_id: 0, name: 'Gamma three' },
        ],
        effectors: [
            { effector_name: 'Effector X', pathogen_name: 'Alpha one' },
            { entity_id: 'PM-EFF-0001', effector_name: 'Effector Y' },
        ],
        host_proteins: [{ host_protein_id: 4, protein_name: 'Protein P' }],
        host_targets: [{ host_target_id: 2, name: 'Target T' }],
        references: [
            { doi: '10.1000/a' },
            { entity_id: 'PM-REF-0001', doi: '10.1000/b' },
        ],
    });

    assert.deepEqual(normalized.pathogens.map((row) => row.entity_id), [
        'PM-PAT-0001',
        'PM-PAT-0002',
        'PM-PAT-0003',
    ]);
    assert.deepEqual(normalized.pathogens.map((row) => row.pathogen_id), [1, 2, 3]);
    assert.deepEqual(normalized.effectors.map((row) => row.entity_id), [
        'PM-EFF-0001',
        'PM-EFF-0002',
    ]);
    assert.equal(normalized.effectors[0].pathogen_id, 1);
    assert.equal(normalized.effectors[1].pathogen_id, null);
    assert.equal(normalized.host_proteins[0].entity_id, 'PM-HST-0004');
    assert.equal(normalized.host_targets[0].entity_id, 'PM-TGT-0002');
    assert.deepEqual(normalized.references.map((row) => row.entity_id), [
        'PM-REF-0001',
        'PM-REF-0002',
    ]);
});

test('normalizeDataset derives missing effector features from sequence', () => {
    const normalized = normalizeDataset({
        effectors: [
            { effector_name: 'Derived', sequence: 'MKTAILVFVKRLREGYDCPHQNA' },
            { effector_name: 'Explicit', sequence: 'A', molecular_weight_da: 999, isoelectric_point: 7, gravy_score: 1 },
            { effector_name: 'No sequence' },
        ],
    });
    const [derived, explicit, missing] = normalized.effectors;

    assert.equal(derived.sequence_length, 23);
    assert.equal(derived.molecular_weight_da, 2690.2);
    assert.equal(derived.isoelectric_point, 9.37);
    assert.equal(derived.gravy_score, -0.291);
    assert.deepEqual(
        [explicit.sequence_length, explicit.molecular_weight_da, explicit.isoelectric_point, explicit.gravy_score],
        [1, 999, 7, 1],
    );
    assert.deepEqual(
        [missing.sequence_length, missing.molecular_weight_da, missing.isoelectric_point, missing.gravy_score],
        [null, null, null, null],
    );
});

test('normalizeDataset propagates pathogen strategies as traceable effector phenotypes', () => {
    const normalized = normalizeDataset({
        pathogens: [
            { pathogen_id: 1, name: 'Alpha one', strategy: 'escape' },
            { pathogen_id: 2, name: 'Beta two', strategy: 'unknown' },
            { pathogen_id: 3, name: 'Gamma three', strategy: 'arrest' },
        ],
        effectors: [
            { effector_name: 'By id', pathogen_id: 1 },
            { effector_name: 'By name', pathogen_name: 'Gamma three' },
            { effector_name: 'Direct', pathogen_id: 1, phenotype: 'intracellular' },
            { effector_name: 'Unknown strategy', pathogen_id: 2 },
            { effector_name: 'No pathogen' },
        ],
    });
    const [byId, byName, direct, unknownStrategy, noPathogen] = normalized.effectors;

    assert.equal(byId.phenotype, 'escape');
    assert.equal(byId.phenotype_source, 'pathogen.strategy');
    assert.equal(byId.phenotype_code, 2);
    assert.equal(byName.phenotype, 'arrest');
    assert.equal(byName.phenotype_source, 'pathogen.strategy');
    assert.equal(byName.phenotype_code, 1);
    assert.equal(direct.phenotype, 'intracellular');
    assert.equal(direct.phenotype_source, 'direct');
    assert.equal(direct.phenotype_code, null);
    assert.equal(unknownStrategy.phenotype, null);
    assert.equal(unknownStrategy.phenotype_source, null);
    assert.equal(noPathogen.phenotype, null);
    assert.equal(noPathogen.phenotype_code, null);
});

test('normalizeDataset drops undeclared fields and reports final row counts', () => {
    const normalized = normalizeDataset({
        pathogens: [{ entity_id: 'PM-PAT-0001', pathogen_id: 1, name: 'Alpha', mystery: 'drop' }],
        effectors: [{ entity_id: 'PM-EFF-0001', effector_name: 'Effector', mystery: 'drop' }],
        host_proteins: [{ entity_id: 'PM-HST-0001', host_protein_id: 1, protein_name: 'P', mystery: 'drop' }],
        host_targets: [{ entity_id: 'PM-TGT-0001', host_target_id: 1, name: 'T', mystery: 'drop' }],
        references: [{ entity_id: 'PM-REF-0001', doi: '10.1000/a', mystery: 'drop' }],
        interactions: [{
            interaction_id: 'PM-INT-0001',
            effector_id: 'PM-EFF-0001',
            host_protein_id: 'PM-HST-0001',
            mystery: 'drop',
        }],
        interaction_evidence: [{
            evidence_id: 'PM-EVD-0001',
            interaction_id: 'PM-INT-0001',
            mystery: 'drop',
        }],
    });

    assert.deepEqual(Object.keys(normalized.pathogens[0]), PATHOGEN_COLUMNS);
    assert.deepEqual(Object.keys(normalized.effectors[0]), EFFECTOR_COLUMNS);
    assert.deepEqual(Object.keys(normalized.host_proteins[0]), HOST_PROTEIN_COLUMNS);
    assert.deepEqual(Object.keys(normalized.host_targets[0]), HOST_TARGET_COLUMNS);
    assert.deepEqual(Object.keys(normalized.references[0]), REFERENCE_COLUMNS);
    assert.equal('mystery' in normalized.interactions[0], false);
    assert.equal('mystery' in normalized.interaction_evidence[0], false);

    assert.equal(normalized.meta.dataset, 'pathomap');
    assert.equal(normalized.meta.schema_version, SCHEMA_VERSION);
    assert.deepEqual(normalized.meta.tables, {
        pathogens: 1,
        effectors: 1,
        host_proteins: 1,
        host_targets: 1,
        references: 1,
        interactions: 1,
        interaction_evidence: 1,
    });
});

test('normalizeDataset resolves PMID-only references and keeps imported evidence provenance', () => {
    const normalized = normalizeDataset({
        pathogens: [{ entity_id: 'PM-PAT-0001', pathogen_id: 1, name: 'Alpha' }],
        references: [{ entity_id: 'PM-REF-0001', pmid: '38064550', source_database: 'intact' }],
        interactions: [{
            interaction_id: 'PM-INT-0001',
            effector_id: 'PM-EFF-0001',
            host_protein_id: 'PM-HST-0001',
        }],
        interaction_evidence: [{
            evidence_id: 'PM-EVD-0001',
            interaction_id: 'PM-INT-0001',
            evidence_class: 'experimental',
            source_database: 'intact',
            source_record_id: 'intact:EBI-1',
            detection_method: 'affinity chromatography',
            confidence_value: '0.35',
        }],
    });

    const reference = normalized.references[0];
    assert.equal(reference.doi, null);
    assert.equal(reference.pmid, '38064550');
    assert.equal(reference.url, 'https://pubmed.ncbi.nlm.nih.gov/38064550/');
    assert.equal(reference.source_database, 'intact');

    const evidence = normalized.interaction_evidence[0];
    assert.equal(evidence.source_database, 'intact');
    assert.equal(evidence.source_record_id, 'intact:EBI-1');
    assert.equal(evidence.detection_method, 'affinity chromatography');
    assert.equal(evidence.confidence_value, 0.35);
});

test('computeDatasetQuality returns structured quality metrics', () => {
    const quality = computeDatasetQuality({
        pathogens: [
            { pathogen_id: 1, name: 'Alpha', strategy: 'escape', gram_stain: 'Gram-negative' },
            { pathogen_id: 2, name: 'Beta', strategy: 'arrest' },
        ],
        effectors: [
            { entity_id: 'PM-EFF-0001', pathogen_id: 1, effector_name: 'Effector A' },
            { entity_id: 'PM-EFF-0002', pathogen_id: 999, effector_name: 'Effector B' },
        ],
        host_proteins: [
            { host_protein_id: 1, protein_name: 'Protein X' },
        ],
        host_targets: [
            { entity_id: 'PM-TGT-0001', host_target_id: 1, host_protein_id: 1, name: 'Target T' },
        ],
        interactions: [
            { interaction_id: 'PM-INT-0001', effector_id: 'PM-EFF-0001', host_protein_id: 1 },
        ],
    });

    assert.ok(quality.tables);
    assert.ok(quality.overall);
    assert.equal(typeof quality.overall.score, 'number');
    assert.ok(quality.overall.score >= 0 && quality.overall.score <= 100);

    // Check pathogens table metrics
    assert.equal(quality.tables.pathogens.row_count, 2);
    assert.ok(quality.tables.pathogens.completeness > 0);
    assert.ok(quality.tables.pathogens.strategy_coverage > 0);

    // Check effectors referential integrity
    assert.ok(quality.tables.effectors.referential_integrity !== null);
    assert.ok(quality.tables.effectors.integrity_issues.length > 0);
    assert.ok(quality.tables.effectors.integrity_issues.some((issue) => issue.includes('unknown pathogens')));

    // Check interactions referential integrity
    assert.ok(quality.tables.interactions.referential_integrity !== null);
    assert.equal(quality.tables.interactions.integrity_issues.length, 0);

    // Check overall issues
    assert.ok(Array.isArray(quality.overall.issues));
    assert.ok(Array.isArray(quality.overall.strengths));
});

test('computeDatasetQuality reports external evidence and identifier provenance', () => {
    const quality = computeDatasetQuality({
        pathogens: [{ pathogen_id: 1, name: 'Alpha' }],
        interaction_evidence: [
            { evidence_id: 'PM-EVD-0001', interaction_id: 'PM-INT-0001', source_database: 'intact' },
            { evidence_id: 'PM-EVD-0002', interaction_id: 'PM-INT-0001', source_database: 'curated' },
        ],
        external_identifiers: [
            { entity_id: 'PM-EFF-0001', source_database: 'uniprot' },
            { entity_id: 'PM-EFF-0002', source_database: 'uniprot' },
            { entity_id: 'PM-PAT-0001', source_database: 'ncbi_taxonomy' },
        ],
    });

    assert.equal(quality.external.evidence_records, 2);
    assert.deepEqual(quality.external.evidence_by_source, { intact: 1, curated: 1 });
    assert.equal(quality.external.imported_evidence, 1);
    assert.equal(quality.external.external_identifiers, 3);
    assert.deepEqual(quality.external.identifiers_by_source, { uniprot: 2, ncbi_taxonomy: 1 });
});

test('computeDatasetQuality handles empty datasets', () => {
    const quality = computeDatasetQuality({ pathogens: [] });

    assert.equal(quality.tables.pathogens.row_count, 0);
    assert.equal(quality.tables.pathogens.completeness, 0);
    assert.ok(quality.overall.issues.some((issue) => issue.includes('pathogens table is empty')));
    assert.equal(quality.overall.score, 0);
});
