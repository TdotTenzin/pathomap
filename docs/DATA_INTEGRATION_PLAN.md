# PathoMap External Data Integration Plan

**Status:** Revised draft (supersedes the first "External Biological Data Integration & Database
Architecture Refactor" draft)
**Date:** 2026-12-05
**Scope check:** audit performed against the working tree, not the draft's assumptions.

This revision keeps the draft's goal — replace manual curation with source-driven ingestion without
rebuilding the app — and fixes the parts that conflict with the repository as it actually exists.

## Implementation status (2026-12-05)

- **D1 confirmed by owner:** JSON is the canonical application dataset; SQLite remains generated.
- **M0 audit:** complete (sections 1–2).
- **M1 adapters:** `scripts/ingestion/` (cache policy, normalizer, source registry) and
  `scripts/sources/` (uniprot, interpro, string) are in place. `scripts/api_clients.py` is now a
  compatibility facade; `build_effectors_host_proteins.py` imports the adapters directly.
- **M2 coverage:** `scripts/report_mapping_coverage.py` is now a build stage
  (`coverage`) tracked by the manifest. It writes `data/derived/mapping_coverage.json`.
  Current coverage: effectors 90.2% (222/246), host proteins 100% (33/33), host targets
  18.6% (24/129).
- **Resolution provenance:** the effector stage writes
  `data/derived/effector_uniprot_resolution.json`, recording `curated_mapping` (41),
  `search_fallback` (181) and `unresolved` (24) per accession. The coverage report surfaces
  the same `by_resolution_method` breakdown.
- **M3 schema:** `external_identifiers`, `external_records` and `annotations` tables, plus
  imported-evidence provenance columns; `references` now accepts DOI *or* PMID.
- **M4 IntAct slice:** `scripts/sources/intact.py` parses PSI-MITAB, attaches mapped records as
  experimental evidence and stages everything else with an explicit mapping status.
- **M5 PHI-base/HPIDB:** `scripts/sources/phibase.py` imports phenotypes as effector annotations;
  `scripts/sources/hpidb.py` reuses the IntAct parser behind an availability gate.
- **Build stage:** `scripts/build_external.py` (stage `external`) derives identifiers, runs the
  configured adapters, rebuilds the external tables and writes `data/derived/external_ingestion.json`.
- **M6 HPIDB memo:** documented go/no-go in Phase D; adapter stays gated behind a user-supplied
  download and is `skipped` otherwise.
- **M7 transparency + quality:** `pages/transparency.html` renders source attribution from
  `meta.external_sources`/`meta.tables` (`js/pages/transparency.js`), and
  `computeDatasetQuality` reports `evidence_by_source`, imported-evidence counts and
  `external_identifiers` by source.
- **Remaining:** populate real IntAct/PHI-base downloads, then review-gate promoted interactions.

---

## 1. Audit summary

### 1.1 What already exists

| Area | Reality in the repo |
|---|---|
| Pipeline | `scripts/build_all.py` runs seven in-process stages (`pathogens`, `effectors`, `interactions`, `external`, `analysis`, `geo`, `coverage`) in dependency order, backs up artifacts before a build, restores on failure, writes hashed states to `data/build-manifest.json`, and supports `--check` (no writes) and `--no-network` (cache only). |
| Source of truth | `data/sources/*.json` curated seeds plus persistent ID registries. Each stage writes JSON and SQLite from the same in-memory rows. |
| JSON | `data/pathomap-dataset.json` is the frontend contract: `{ meta, pathogens, references, effectors, host_proteins, host_targets, interactions, interaction_evidence, external_identifiers, annotations }`, `meta.schema_version = "3.0"`, per-table row counts, identifier scheme, source URLs. `data/sample-dataset.json` is a deterministic subset. |
| SQLite | `data/pathomap.db` + `data/schema.sql` are **siblings** of the JSON, regenerated per stage with an atomic temp-file swap (`begin_sqlite_write`, `scripts/build_common.py`). SQLite is not upstream of JSON today. |
| Already integrated sources | NCBI Taxonomy + Datasets (pathogens), UniProt, InterPro, Pfam, STRING (proteins), NCBI GEO via E-utilities + FTP (separate `data/derived/geo/` layer). |
| Identifiers | `PM-<TYPE>-<NNNN>` via `scripts/identifiers.py`, with persistent JSON registries for effectors, host targets, references, interactions, evidence. |
| Evidence | `interaction_evidence` already has `evidence_class ∈ {experimental, predicted, annotation-derived, hypothetical}`, `doi`, `pmid`, `database_accession`, `provenance`, `note`; `interactions` is unique on `(effector_id, host_protein_id)`. |
| Derived data | `data/derived/interaction_analysis.json` and the GEO omics layer are deliberately outside the curated envelope (`docs/ANALYSES.md` §9 guardrails). |

**Current dataset size:** 53 pathogens, 58 references, 246 effectors, 33 host proteins, 129 host
targets, 39 interactions, 69 evidence rows.

### 1.2 Gaps that make the original draft unrealistic

1. **Mapping coverage is the binding constraint, not transport.** The built dataset looks well
   covered (222/246 effectors carry a `uniprot_id`), but only **41 of those come from the curated
   mapping file** (`data/sources/effector_uniprot_mapping.json`); the other 181 come from a
   name+organism search fallback (now recorded per accession in
   `data/derived/effector_uniprot_resolution.json`). On the host side,
   only **24 of 129 host targets** resolve to one of the 33 `host_proteins` rows (26 ambiguous, 14
   protein families, 13 complexes, 52 non-protein). Bulk HPIDB/IntAct imports are keyed on UniProt
   accessions, so most incoming host–pathogen pairs will not attach to a curated entity. The plan
   needs an explicit staging/quarantine path, not just "map identifiers".
2. **`references.doi` was `NOT NULL UNIQUE`** and the URL had to be `https://doi.org/<doi>`
   (`scripts/build_common.py`). HPIDB/PHI-base/IntAct rows frequently cite PMIDs without a DOI.
   *Resolved in M3:* `references` now accepts DOI **or** PMID (`doi` and `pmid` are each nullable and
   unique, with a `CHECK` that at least one is present).
3. **HPIDB availability is doubtful.** Its original portal was unreachable during independent
   curation checks in 2026; only a legacy download at `cales.arizona.edu/hpidb` remains. It must not
   be a hard build dependency or the first integration.
4. **Flat rows are the frontend contract.** `js/utils/dataset.js` validates and normalizes row arrays
   (`domains`, `go_terms`, `localization`, `function`, …). A pure EAV `annotations` table with no
   projection back to those fields would break every analysis module.
5. **Existing enrichment is already adapter-shaped in one file.** Splitting it into
   `scripts/sources/{uniprot,interpro}.py` is fine, but it must not create a second, parallel
   convention next to `build_*.py` and the current cache layout (`data/sources/<source>/`).
6. **The draft's data flow is inverted** (`SQLite → versioned JSON export`). Today each stage emits
   both; analyses read JSON. Changing the ownership direction is a real migration with a migration
   plan, not a side effect of adding sources.

### 1.3 Verdict

The objective and guardrails are right; the sequencing, schema, and data-flow direction are not.
Proceed with the corrected plan below, phased so each step is shippable and reversible.

---

## 2. Corrected architecture

### 2.1 Data flow (keep JSON and SQLite as siblings)

```
data/sources/*_seed.json  +  data/sources/<source>/ cache
                    │
            source adapters (HTTP/download/parse)
                    │
        normalize → resolve IDs → validate → dedupe
                    │
        stage rows (in memory, canonical)
             ┌──────┴───────┐
     JSON envelope      SQLite projection
  data/pathomap-dataset  data/pathomap.db
             │                │
     JS analysis engines   SQL / auditing / external queries
```

**Decision D1 — source of truth stays JSON (confirmed 2026-12-05).** SQLite remains a rebuildable
projection. Rationale: the
app is static and loads JSON directly; `docs/ARCHITECTURE.md` states the web app never rewrites curated
data; making SQLite upstream would require an export stage, a second validation surface, and a
frontend contract migration for zero user-visible gain. Revisit only if a real query API appears.

There is no `scripts/export_dataset.py` in the repo, and this plan does not add one. JSON is written
directly by each `build_*.py` stage (`build_pathogens.py`, `build_effectors_host_proteins.py`,
`build_interactions.py`). An export script only becomes necessary under the rejected alternative in
D1, where SQLite is upstream and JSON must be derived from it.

**Decision D2 — no source writes directly to JSON or SQLite.** Adapters return normalized records plus
provenance to the owning build stage; the stage keeps its atomic write, manifest hashing, and
`--check` behavior.

### 2.2 Module layout (smaller than the draft)

Adapt the existing flat convention instead of mirroring the draft's five new directories:

```text
scripts/
├── ingestion/
│   ├── __init__.py
│   ├── http_cache.py        # wraps scripts/http_client.py + data/sources/<source>/
│   ├── normalizer.py        # shared field coercion, dates, organisms
│   └── staging.py           # external_records write/read, mapping status
├── sources/
│   ├── __init__.py
│   ├── uniprot.py           # extracted from api_clients.py + build_effectors_host_proteins.py
│   ├── interpro.py          # same
│   ├── intact.py            # new
│   ├── phibase.py           # new
│   └── hpidb.py             # new, gated on availability
├── build_*.py               # unchanged entry points; call adapters
└── build_all.py             # unchanged orchestration; sources become inputs, not stages
```

No new frameworks, servers, or schedulers. Add a `--source <name>` filter to the owning stage rather
than one pipeline stage per source.

### 2.3 Provenance and attribution

Every imported row must carry: `source_database`, `source_record_id`, `source_release` (or retrieval
date when no release exists), `retrieved_at`, and the license/attribution string. Attribution is
surfaced on `pages/transparency.html` and in `meta.sources`.

---

## 3. Schema changes (minimal, staged)

Add only what the existing model cannot express. All changes regenerate `data/schema.sql`; no manual
DB edits.

### 3.1 `external_identifiers` (new, high value)

```sql
CREATE TABLE external_identifiers (
  identifier_id   INTEGER PRIMARY KEY,
  entity_type     TEXT NOT NULL CHECK (entity_type IN
                    ('pathogen','effector','host_protein','host_target','interaction','reference')),
  entity_id       TEXT NOT NULL,
  source_database TEXT NOT NULL,
  accession       TEXT NOT NULL,
  is_primary      INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0,1)),
  retrieved_at    TEXT NOT NULL,
  UNIQUE (source_database, accession, entity_type, entity_id)
);
```

Notes:
- Needed because `host_proteins.uniprot_id` is `NOT NULL UNIQUE` — one accession per protein. NCBI
  Gene, Ensembl, PHI-base gene IDs, and secondary UniProt accessions do not fit there.
- Polymorphic `entity_id` cannot use a foreign key in SQLite; enforce with a build-time validator
  (`scripts/validation/validate_identifiers.py`) and a query-time join helper, not triggers.
- Keep the existing `uniprot_id` columns as the fast path for the 33 + 39 mapped entities.

### 3.2 `external_records` (new, staging/quarantine)

```sql
CREATE TABLE external_records (
  source_database  TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  record_type      TEXT NOT NULL,          -- interaction | protein | annotation | study
  retrieved_at     TEXT NOT NULL,
  payload_sha256   TEXT NOT NULL,
  payload          TEXT NOT NULL,          -- canonical JSON
  mapping_status   TEXT NOT NULL CHECK (mapping_status IN
                     ('mapped','partial','unmapped','ambiguous','rejected')),
  mapped_entity_id TEXT,
  mapping_notes    TEXT,
  PRIMARY KEY (source_database, source_record_id)
);
```

This is the piece the draft was missing. Unmappable records are **retained and reported**, never
silently dropped and never inserted into `interactions`. This also gives us a coverage metric
("IntAct: 12,403 read, 218 mapped to 39 interactions, 3 ambiguous") that can go in the UI.

### 3.3 `interaction_evidence` (extend, do not replace)

Keep the table and its `evidence_class` vocabulary. Add:

- `source_database TEXT` (e.g. `intact`, `phibase`, `manual`)
- `source_record_id TEXT`
- `detection_method TEXT` (PSI-MI name, e.g. `two hybrid`)
- `interaction_type TEXT` (PSI-MI term)
- `confidence_value REAL`, `confidence_method TEXT` (raw score + scale; never a bare normalized score)
- `retrieved_at TEXT`

Why not the draft's `evidence` table: it would duplicate an existing, tested model
(`tests/evidence_aggregation.test.mjs`, `js/discovery/evidence-aggregation.js`) and break the
`docs/EVIDENCE_UNIFICATION.md` contract. If PSI-MI terms do not fit the four classes, add a documented
mapping table in `scripts/annotations/` — do not widen the enum ad hoc.

### 3.4 `annotations` (defer; project into existing columns)

The draft's generic `annotations` table duplicates `domains`, `go_terms`, `pathway`,
`pathways_detailed`, `localization`, `function`. Introduce it only if/when annotations outgrow those
fields (e.g. multiple InterPro entries with coordinates). If introduced, it is a mirror and a
projection step must still populate the flat columns consumed by `js/utils/dataset.js`.

### 3.5 `references` (relax for imported citations)

Allow `doi` **or** `pmid` as the stable citation key: make `doi` nullable, add `UNIQUE(pmid)` where
present, keep the `doi.org` URL rule when a DOI exists, and add a `source_database` column. Backfill
missing DOIs via Crossref only if a DOI is required for display; do not block ingestion on it.

### 3.6 Ingest audit

Do **not** add a competing `ingestion_runs` table. Extend `data/build-manifest.json` (or a sibling
`data/sources/ingestion-log.json`) with per-source `release`, `retrieved_at`, `records_read`,
`records_mapped`, `records_rejected`, `status`, `error`. `build_all.py --check` already reasons about
freshness; reuse it.

---

## 4. Source plan (revised order)

Ordering criteria: liveness, license clarity, mapping feasibility against the current 39 effectors /
33 host proteins, and testability without network.

### Phase A — harden what exists (no new sources)

1. **UniProt** (already integrated): extract the request/parse logic from
   `build_effectors_host_proteins.py` into `scripts/sources/uniprot.py`; keep the existing cache and
   response validation; add pagination and `retrieved_at`; add explicit per-accession failure reporting.
2. **InterPro** (already integrated): same extraction; store InterPro accession + coordinates instead
   of only a display string.
3. **Coverage work, the real win:** record *how* each of the 222 resolved effector accessions was
   found (curated mapping vs search fallback, with the search term and organism), and raise host-target
   resolution from 24/129 using the existing audit file (`data/sources/host_target_audit.json`) as the
   review surface. Every new mapping is reviewable and reversible. Without this, Phase B is mostly
   staging data.
4. **Coverage report:** `scripts/report_mapping_coverage.py` writes
   `data/derived/mapping_coverage.json` with effector/host-target/evidence coverage and the current gap
   lists. It is derived data and never mutates the curated envelope.

**Gate A:** `build_all.py --check` passes; mapping coverage reported; no curated row changed except
intended ones; snapshot tests updated deliberately.

### Phase B — one vertical slice: IntAct

**IntAct** (`www.ebi.ac.uk/intact`, PSI-MI XML 2.5/3.0.0 + MITAB 2.5/2.7 bulk downloads; REST exists
but bulk is the stable path):

- Ingest only interactions where **both** participants resolve to existing curated entities.
- Attach as additional `interaction_evidence` rows to existing `(effector, host_protein)` pairs;
  never create new `interactions` in this phase.
- Map PSI-MI detection method → `detection_method`; PSI-MI interaction type → `interaction_type`;
  keep the raw term in `provenance`.
- Everything else goes to `external_records` as `unmapped`/`ambiguous` with counts in the report.
- Tests: recorded MITAB fixture, ID-mapping unit tests, dedupe test (same pair + same PMID must not
  duplicate evidence), no-network build.

**Why IntAct first:** it is live, it is the source HPIDB itself re-exports, it has documented PSI-MI
formats, and it validates the entire path (transport → staging → mapping → evidence → JSON → UI) with
one integration.

### Phase C — PHI-base (phenotype, not interaction)

**PHI-base 5** (releases ~6-monthly, CC BY 4.0, Zenodo-archived, Frictionless data packages):

- Import **gene/phenotype** records as annotations on effectors/pathogens — virulence phenotype,
  pathogen gene, host species, phenotype ontology terms.
- Explicitly do **not** create `interactions` rows from phenotype records; those are not direct
  molecular interactions (the draft already says this — keep it as an enforced guardrail, per
  `docs/ANALYSES.md` §9 style).
- Requires the `external_identifiers` table (PHI-base gene IDs do not fit existing columns) and the
  relaxed `references` rule.

### Phase D — HPIDB, only if it is alive

Check the legacy download and version stamp before writing an adapter. If unreachable:

- Document the attempt and the date, keep `external_records` empty, and **do not** block the build.
- If it is alive, it is mostly redundant with IntAct (HPIDB integrates IntAct); ingest it only for
  records IntAct does not carry, and label `source_database = 'hpidb'` so duplicate evidence stays
  distinguishable.

**M6 go/no-go memo (2026-12-05).** HPIDB's original portal (`hpidb2.centenary.org.au`) was
unreachable during independent curation checks in 2026; only a legacy download under
`cales.arizona.edu/hpidb` remains, and its terms are not clearly stated on the legacy page.
Decision: **no-go as a required source.** `scripts/sources/hpidb.py` exists but is gated — it runs
only when a non-empty user-supplied MITAB file is present under `data/sources/hpidb/`, and a missing
file is reported as `skipped`, never an error. Revisit if the portal returns with an explicit license.

### Phase E — GEO (already separate; do not fold in)

GEO is implemented and intentionally lives in `data/derived/geo/` with its own client, caches,
fixtures, and guardrails. Do not move it into the new adapter tree or join omics data to
`interactions`. The only integration work is shared code extraction (HTTP cache, identifier mapping)
and the `gene_protein_map.json` coverage report.

---

## 5. Cross-cutting requirements

### 5.1 HTTP and caching

Reuse `scripts/http_client.py` and `scripts/api_clients.py`; do not add `requests`-wrapper frameworks.
Per-source rules:

- identify a contact in `User-Agent`; respect `Retry-After`; exponential backoff with a cap.
- disk cache in `data/sources/<source>/`, keyed by request, with `--refresh` bypass and `--no-network`
  cache-only mode (already the build contract).
- record the source release/retrieval date in the cache metadata, not only in the DB.
- NCBI: support an API key via environment variable; default to 3 requests/s without one.
- bulk downloads (IntAct, PHI-base, HPIDB): stream to a temp file, checksum it, record the checksum;
  never parse a partial file.

### 5.2 Validation and dedupe

- Adapter output is validated before it touches stage rows.
- Interaction identity is `(effector_id, host_protein_id)`; evidence identity is
  `(interaction_id, source_database, source_record_id)` — plus a content hash for sources without
  stable row IDs.
- Re-importing the same release must produce byte-identical JSON (deterministic ordering), so
  `build-manifest` hashes only change when data changes.
- Ambiguous mappings stay ambiguous; no fuzzy gene-symbol joins (existing GEO rule, applied globally).

### 5.3 Licensing and redistribution

| Source | Implementation note |
|---|---|
| UniProt | CC BY 4.0; attribution required. |
| InterPro | CC BY 4.0; per-member-DB terms; attribution required. |
| IntAct | CC BY 4.0; cite the release. |
| PHI-base | CC BY 4.0 (v5); cite release + Zenodo DOI. |
| HPIDB | **Verify license and liveness before use.** |
| GEO | NCBI terms; public metadata only; keep derived, not redistributed as curated. |

Add a `data/sources/LICENSES.md`, and surface it on the transparency page. If a source cannot be
redistributed, cache it locally and keep it out of the committed JSON.

### 5.4 Frontend and contract

- No change to module APIs. Imports land in existing arrays; annotations land in existing columns.
- `js/utils/dataset.js` validation and `computeDatasetQuality` gain: evidence coverage by source,
  unmapped-record counts, and per-source freshness.
- `pages/transparency.html` gains per-source release, retrieval date, license, and record counts.

---

## 6. Milestones and acceptance criteria

| # | Deliverable | Acceptance |
|---|---|---|
| M0 | This audit + decision log committed | `build_all.py --check` unchanged, no data diff |
| M1 | UniProt/InterPro extraction, per-accession error report | same output bytes; adapters covered by fixtures; no network in tests |
| M2 | Mapping coverage report for effectors/host targets | coverage number in `meta`; new mappings reviewable via audit file |
| M3 | `external_identifiers` + `external_records` + relaxed references | schema regenerated; validator + tests; existing rows unchanged |
| M4 | IntAct vertical slice | >=1 new evidence row on an existing interaction in a fixture; unmapped records reported; deterministic rebuild |
| M5 | PHI-base annotations | phenotypes attached to >=1 effector; zero new `interactions`; license recorded |
| M6 | HPIDB go/no-go memo | documented reachability + license check; adapter only if positive |
| M7 | Transparency page + quality metrics | source attribution visible; counts match DB |

Each milestone is independently revertible: new data lives in new tables or new columns, and the
curated seeds keep working if an adapter is disabled (`--source` filter + `--no-network`).

---

## 7. Risks

| Risk | Mitigation |
|---|---|
| Mapping starvation (90% effector / 19% host-target coverage) | Phase A before any bulk import; persist resolution provenance; report coverage; staging table keeps unmapped rows visible |
| Source goes dark (HPIDB) | Availability gate before adapter work; cache + `--no-network`; adapter failure is a warning with `status: failed`, never a fabricated row |
| Schema churn breaking the frontend | Flat-row projection mandatory; snapshot tests must be updated deliberately, never regenerated blindly |
| Duplicate/conflicting evidence | Per-source evidence rows, no dedupe across sources; content hash for unstable record IDs |
| Licensing/redistribution | License file + transparency page; bulk sources cached, not committed if restricted |
| Build time and flakiness | Cache-first, per-source budget, partial failure isolation, no network in tests |

---

## 8. Open decisions

1. **Source of truth:** confirm JSON stays canonical (recommended) or commit to SQLite-upstream with a
   migration plan.
2. **Import target granularity:** should external interactions attach only to resolved
   `host_proteins`, or may they target `host_targets` (protein family/complex) with a weaker
   `mapped` status?
3. **Predicted interactions:** keep `evidence_class = 'predicted'` out of the curated set, or import
   and filter in the UI?
4. **PMID-only references:** relax `references` (recommended) or require Crossref DOI resolution?
5. **HPIDB:** attempt the legacy download, or archive the decision and skip it?
6. **EAV annotations:** defer until a concrete annotation cannot fit the existing columns?

---

## 9. What changed from the original draft

- Data flow corrected: JSON and SQLite stay siblings; JSON remains canonical.
- Priorities reordered: UniProt/InterPro are hardening work, not new integrations; IntAct is the first
  new source; HPIDB is gated on liveness.
- Added `external_records` staging/quarantine — the missing concept that makes bulk imports safe.
- Merged the draft's `evidence` table into the existing `interaction_evidence`.
- Deferred the generic `annotations` table and required a flat-row projection if it is ever added.
- Added the uncovered schema blockers: `references.doi NOT NULL UNIQUE` and
  `host_proteins.uniprot_id NOT NULL UNIQUE`.
- Replaced the five-directory layout with a two-package layout plus unchanged `build_*.py` entry points.
- Added license/attribution, determinism, and no-network test requirements.
- Added milestone gates, risks, and open decisions.
