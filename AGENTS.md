# Efficiency rules

- For non-trivial code work, load the `token-efficiency` skill before searching.
- Comment-heavy files: skip header comments; grep code symbols and read only the needed slice.
- Grep/glob before read; never read a file you can search.
- Read with offset/limit — only the lines you need, never whole files by default.
- Batch independent tool calls in one message.
- Delegate broad codebase exploration to the `explore` subagent; keep results, not raw dumps, in main context.
- Do not re-read files already shown in context; edit directly.
- No file edits unless asked; no commits/pushes/PRs unless asked.
- Write code immediately when the task is clear — no restating the plan, no narration, no dumping full files back.
- Keep replies to a few lines; bullets over paragraphs.

## Verification commands

- Run statistical tests: `node --test tests/statistical_outputs.test.mjs`
- Run Python tests: `python -m pytest tests/`
- Run all JS tests: `node --test tests/*.test.mjs`
- Validate GEO omics artifacts: `python scripts/build_geo.py --check`

## Known-answer test fixtures

- Statistical outputs: `tests/statistical_outputs.test.mjs` (hypergeometric, Benjamini-Hochberg, Jaccard)
- Enrichment fixture: `tests/enrichment-fixture.mjs` (enrichment dataset and result helper)
- Interaction analysis: `tests/test_analyze_interactions.py` (Python, network validation)
- Network calculations: `tests/network_calculations.test.mjs` (centrality, degree, components)
- Identifier resolution: `tests/identifier_resolution.test.mjs` (protein/pathogen lookup edge cases)
- Evidence aggregation: `tests/evidence_aggregation.test.mjs` (evidence indexing, validation, coverage)

## Shared utilities

- Identifier resolution: `js/discovery/identifier-resolution.js` (buildProteinLookup, resolveHostProtein, buildPathogenLookup, resolvePathogen)
- Evidence aggregation: `js/discovery/evidence-aggregation.js` (buildEvidenceIndex, countEvidenceByClass, strongestEvidenceClass, evidenceCoverage, validateEvidenceRecord, validateEvidenceDataset)
- Statistical functions: `js/discovery/modules/enrichment.js` (hypergeometricSurvival, benjaminiHochberg)
- Network building: `js/analysis/network.js` (buildNetworkModel, filterNetwork)

## Evidence and provenance

- Schema: `js/data/schema.js` (INTERACTION_EVIDENCE_COLUMNS_META, INTERACTION_EVIDENCE_CLASS_VALUES)
- Documentation: `docs/EVIDENCE_UNIFICATION.md` (implemented utility, patterns, recommendations)
- Shared utility: `js/discovery/evidence-aggregation.js` (replaces duplicate evidence indexing in interaction.js and host-response.js)

## Response footer

- End every main-assistant final answer with a `Suggestions:` section containing exactly three distinct, context-aware next steps.
- Make each suggestion specific to the current task or repository; prefer concrete tests, files, commands, or follow-up changes over generic advice.
- Do not repeat suggestions already given in the current conversation unless the context has materially changed.
- Do not add this footer to tool-only progress messages or subagent results; only user-visible final answers from the main assistant.
