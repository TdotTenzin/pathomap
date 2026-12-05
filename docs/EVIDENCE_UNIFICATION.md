# Evidence and Provenance Data Structures

## Current State

### Schema Definition (js/data/schema.js)

The evidence schema is centralized in `INTERACTION_EVIDENCE_COLUMNS_META`:

```javascript
{
  evidence_id: 'PM-EVD-0001',           // Stable identifier
  interaction_id: 'PM-INT-0001',       // Links to interaction
  evidence_class: 'experimental',       // experimental | predicted | annotation-derived | hypothetical
  doi: '10.1000/example',             // Publication DOI
  pmid: '12345678',                    // PubMed ID
  database_accession: 'STRING:ABC123', // External database reference
  provenance: 'Curated evidence',      // Source and rationale
  note: 'Additional context'          // Optional notes
}
```

Valid evidence classes are defined in `INTERACTION_EVIDENCE_CLASS_VALUES`:
- `experimental` - Direct experimental evidence
- `predicted` - Computational predictions
- `annotation-derived` - Derived from curated annotations
- `hypothetical` - Hypothetical/putative

### Shared Evidence Aggregation Utility (js/discovery/evidence-aggregation.js)

**Implemented functions:**

- `buildEvidenceIndex(dataset)` - Creates a Map<interaction_id, evidence[]> from the dataset
- `countEvidenceByClass(evidenceRecords)` - Counts evidence records by class
- `strongestEvidenceClass(evidenceRecords)` - Determines the strongest evidence class (experimental > predicted > annotation-derived > hypothetical)
- `evidenceCoverage(interactionIds, evidenceIndex)` - Calculates fraction of interactions with evidence
- `validateEvidenceRecord(record, index)` - Validates a single evidence record against schema
- `validateEvidenceDataset(dataset)` - Validates all evidence records in a dataset
- `evidenceClassOrder` - Canonical ordering: ['experimental', 'predicted', 'annotation-derived', 'hypothetical']

**Test coverage:** 31 tests in `tests/evidence_aggregation.test.mjs` covering all functions and edge cases

### Module Usage Patterns

#### 1. Interaction Analysis (interaction.js)

**Evidence aggregation:**
- Uses `buildEvidenceIndex()` to create evidence lookup
- Uses `countEvidenceByClass()` to count evidence by class
- Uses `evidenceCoverage()` to calculate coverage percentage

**Evidence presentation:**
- Table: "Evidence classes" with `{ evidence_class, count }`
- Network edge: `strongest_evidence_class` field
- Metric: "Evidence records" (total count)
- Metric: "Evidence coverage" (percent of interactions with evidence)

**Evidence resolution:**
- Uses `buildNetworkModel` from `analysis/network.js` to attach evidence to edges
- Network edges carry `evidence_count` and `strongest_evidence_class`

#### 2. Host Response Analysis (host-response.js)

**Evidence aggregation:**
- Uses `buildEvidenceIndex()` to create evidence lookup
- Aggregates evidence classes per biological process
- Stores as Set of classes in process data

**Evidence presentation:**
- Table column: "Evidence classes" (comma-separated classes per process)
- Aggregated at process level, not per interaction

**Evidence resolution:**
- Same `buildEvidenceIndex()` pattern as interaction analysis
- Evidence classes are flattened into a comma-separated string

#### 3. Protein Network Analysis (protein-network.js)

**Evidence usage:**
- Mentions "edge provenance" in notes but doesn't explicitly use evidence data
- Uses `filterNetwork` which may include evidence metadata

#### 4. Other Modules

- **Functional Enrichment**: No direct evidence usage
- **Comparative Pathogen**: No direct evidence usage
- **Pathway Analysis**: No direct evidence usage
- **Sequence Analysis**: No direct evidence usage
- **Predictive Analysis**: No direct evidence usage

## Completed Unification Work

### 1. Shared Evidence Aggregation Utility ✅

**Status:** Implemented in `js/discovery/evidence-aggregation.js`

**Functions provided:**
- `buildEvidenceIndex(dataset)` - Creates interaction_id -> evidence[] mapping
- `countEvidenceByClass(evidenceRecords)` - Counts by evidence class
- `strongestEvidenceClass(evidenceRecords)` - Returns strongest class
- `evidenceCoverage(interactionIds, evidenceIndex)` - Calculates coverage
- `validateEvidenceRecord(record, index)` - Schema validation
- `validateEvidenceDataset(dataset)` - Batch validation
- `evidenceClassOrder` - Canonical ordering constant

**Integration:**
- `interaction.js` updated to use `buildEvidenceIndex()`, `countEvidenceByClass()`, `evidenceCoverage()`
- `host-response.js` updated to use `buildEvidenceIndex()`
- Eliminated duplicate evidence indexing logic

**Testing:**
- 31 tests in `tests/evidence_aggregation.test.mjs`
- Covers all functions, edge cases, empty/null inputs, invalid data

### 2. Evidence Presentation Components ⚠️

**Current state:**
- Interaction analysis: Table with `{ evidence_class, count }` ✅
- Host response: Comma-separated string of classes ⚠️

**Opportunity:**
- Standardize to table format for consistency
- Add helper to format evidence classes for display
- Consistent evidence class ordering (already provided by `evidenceClassOrder`)

### 3. Network Edge Evidence Metadata

**Current state:**
- Network edges have `evidence_count` and `strongest_evidence_class`
- Evidence records are attached to edges in network model

**Opportunity:**
- Add full evidence summary to edge metadata
- Include evidence class distribution
- Link to primary evidence sources (DOI/PMID)

### 4. Evidence Validation ✅

**Status:** Implemented in `js/discovery/evidence-aggregation.js`

**Functions provided:**
- `validateEvidenceRecord(record, index)` - Validates single record
- `validateEvidenceDataset(dataset)` - Validates all records

**Validation checks:**
- Evidence_id presence
- Interaction_id presence
- Evidence_class presence and validity
- Provenance field presence

**Integration:**
- Validation functions available but not yet integrated into discovery engine
- Can be called before module execution to catch errors early

### 5. Cross-Module Evidence Integration

**Current gaps:**
- Functional Enrichment doesn't consider evidence strength
- Comparative Pathogen doesn't weight by evidence
- Protein Network could use evidence to filter edges

**Opportunity:**
- Add evidence filtering option to all modules
- Allow users to filter by evidence class threshold
- Show evidence-weighted statistics

## Data Flow Diagram

```
Dataset (interaction_evidence array)
    ↓
buildEvidenceIndex() → Map<interaction_id, evidence[]>
    ↓
    ├─→ Interaction Analysis: countBy class, strongest class, coverage
    ├─→ Host Response: aggregate per process
    └─→ Network Model: attach to edges
         ↓
         ├─→ Evidence coverage metric
         ├─→ Edge strongest_evidence_class
         └─→ Evidence class table
```

## Recommendations

1. **✅ Create `js/discovery/evidence-aggregation.js`** - COMPLETED
2. **✅ Update `interaction.js` and `host-response.js`** - COMPLETED
3. **⚠️ Add evidence validation to discovery engine** - Functions ready, needs integration
4. **⚠️ Standardize evidence presentation** - Host response should use table format
5. **⚠️ Document evidence filtering** - Add to user-facing module descriptions
6. **⚠️ Consider evidence-weighted statistics** - For future comparative analysis

## Future Work

1. Integrate `validateEvidenceDataset()` into discovery engine before module execution
2. Standardize host-response evidence presentation to use table format
3. Add evidence filtering UI controls to relevant modules
4. Consider evidence-weighted similarity calculations in comparative analysis
5. Add evidence class distribution to network edge metadata
