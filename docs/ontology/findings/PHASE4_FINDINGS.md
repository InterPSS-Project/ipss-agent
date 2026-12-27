# Phase 4 findings: business process coverage

Date: 2026-12-27. Phase 4 was started by request after the Ontology tab. Work stayed on the `ontology` branch (committed as `5f990544`; the DSH plugin 1.1.1 package rebuilt from it is installed in the `desktop` profile). Nothing was merged.

This document records the Phase 4 expansion named in [ontology_impl_plan.md](../ontology_impl_plan.md). The processes come from the DSH, load-flow adjustment, batch, one-line diagram, and Codex user guides, and from the two ACLF diagnosis skills.

## 1. Recommendation

**Stop for review. Do not merge.**

Phase 4 extends the vocabulary from network objects to the business processes around them and adds three read-only query tools. InterPSS remains the source of instances. Existing skills and user guides were left unchanged.

## 2. What was built

- `vocabularyVersion` is now 2. `contractVersion` stays 1 because the changes only add fields and tools.
- `Bus`, `Branch`, `Generator`, and `Load` gained fields for area and zone, bus type, angle, impedance, flow, base-case loading, generator Q limits and setpoint, and served load. `ipss_ontology_get_network_entity` returns them.
- 17 process concepts cover study runs, adjustments, diagnosis, and outputs. The vocabulary now has 27 concepts.
- [interpss-processes.json](../interpss-processes.json) describes eleven processes. The Ontology tab shows the catalog in a Processes panel.
- `ProcessQuery` implements `ipss_ontology_get_study_context`, `ipss_ontology_get_aclf_context`, and `ipss_ontology_get_optadj_result`.
- `ipss_ontology_get_contingency_context` adds the run's scan threshold and screened and monitored counts.
- `ipss_ontology_get_sensitivity` adds a load-Q sizing estimate when a target band is given.
- `scripts/sync-ontology-assets.mjs` regenerates the shipped vocabulary and catalog modules.
- The Codex plugin build now copies both ontology modules and the process catalog.

## 3. Design choices

- **Run settings** are resolved by the same Host helpers the ACLF, CA, and OptAdj tools use, so the study context reports what the next run would use.
- **OptAdj readiness** calls the runner's own missing-limit and missing-rating checks.
- **ACLF context** also answers for an unconverged network, because non-convergence diagnosis needs that evidence. It leaves the verdict to the agent.
- **Reactive balance** sums contribute loads directly. The engine's `calNetLoadResults` rewrites the bus load fields, so the query avoids it.
- **OptAdj mode and thresholds** are reported as `unknown`. The CSV pair does not record them, and the current config may differ from the run that wrote the files.
- **Load-Q sizing** uses a separate bridge method, `getSensitivityWithBand`, because the bridge avoids overloaded method names.

## 4. Confirmed results

| Case | Confirmed result |
| --- | --- |
| IEEE 14 | Study context lists settings, results, reports, and diagrams. Reactive balance matches the diagnosis reference: 73.5 MVAr load, about 82.4 MVAr generation, 30.1 MVAr branch loss, and 21.2 MVAr shunt. Angle spread is about 16°. Approximate feeder drops match the solved drops. The query leaves the network unchanged. |
| Low-voltage IEEE 14 | `Bus14` is the lowest bus and generators are at Q limits. The B″ estimate for 0.90–0.91 pu is about 42.4 MVAr, matching the load-Q skill. Raising the low-voltage threshold reports short-served loads. |
| IEEE 39 | OptAdj readiness fails before the limit script and passes after it. Contingency context reports the 90% scan threshold. A combined OptAdj run with apply reports both branch families and a matching live dispatch. |
| Texas 2K | Reactive balance closes within 1 MVAr. Study context took 2 ms and ACLF context 6 ms on the full suite run. |

## 5. Tests

- Full Maven suite: 188 tests, 0 failures, 1 skipped
- Client guard: ALL CHECKS PASSED
- MCP packed-install guard: 18 chat tools, all checks passed, including live calls to the new queries
- Codex plugin checks: all passed after `node scripts/build-codex-plugin.mjs`
- Packed plugin archive includes the process catalog and both ontology modules
- `git diff --check`: clean

## 6. Caveats

- No agent-score test was run for the new tools. The Phase 1 keep rules still failed.
- The Ontology tab is now verified in the running DSH 1.1.1 plugin: Vocabulary v2 shows 27 concepts, the Processes panel lists the 11 processes, and the query selector lists all 10 tools. The three Java-backed Phase 4 queries (study context, ACLF context, OptAdj result) need the app restarted so its JVM loads the rebuilt uber JAR; before the restart they return `this bridge JAR has no get…Context entry point; rebuild the uber JAR`.
- `approxDropPu` ignores transformer taps, so transformer rows can differ from the solved drop.
- The reactive balance does not account for HVDC separately. Any such contribution appears in `residualMvar`.
- `runConfigs` describes the next run. It does not record the settings of an earlier run.
- The plugin version stays 1.1.1.
- `plugins/ipss-agent/shared/lib/index.js` is tracked in Git even though that folder is ignored. It now imports the two ontology modules, which Git ignores. Run the Codex build before using the plugin from a fresh checkout, or force-add those modules when committing.
