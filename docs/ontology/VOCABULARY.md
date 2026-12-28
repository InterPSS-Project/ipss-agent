# InterPSS vocabulary

This is the rendered form of [interpss-vocabulary.schema.json](interpss-vocabulary.schema.json). InterPSS remains the source of instances. Object IDs are InterPSS IDs and are unique only within an entity type.

Pinned versions: `vocabularyVersion` 2, `contractVersion` 5. Query replies carry both. Error codes and payload bounds are in [QUERY_CONTRACT.md](QUERY_CONTRACT.md).

## Objects

| Type | ID example | Fields and units |
| --- | --- | --- |
| `StudyCase` | case path | Look up with the case path, its file name, or `StudyCase`. `onCopy` is true when the working copy is active. `solved` is AC load-flow convergence. Also returns `activeBusCount` and `activeBranchCount`. |
| `Bus` | `Bus16` | `number` and `name` are fields. `nomVoltV` is volts: `100000` is 100 kV. `voltageMagPu` is pu. A usable case `vLimit` is stored as `vMinPu`/`vMaxPu`. `substationId` is present on a node-breaker model. `areaNum`/`areaName` and `zoneNum`/`zoneName` place the bus. `busType` is `Swing`, `PV`, or `PQ`. `voltageAngDeg` is degrees; the bus CSV `VoltAng` is radians. |
| `Branch` | `Bus16->Bus15(1)` | Directional ID. Lookups accept either endpoint order and return the canonical ID; a reversed lookup sets `storedId` false. Transformers are branches with `isXfmr=true`. `rateAMva` and `rateBMva` are MVA. `rPu` and `xPu` are pu. On a converged network, `pFromPu` and `qFromPu` are the flow leaving the from bus, and `loadingPct` is the apparent flow as a percent of rating A. |
| `Generator` | `Bus31-G1` | Attached to a bus. `pMinPu`, `pMaxPu`, and `pGenPu` are pu on the 100 MVA system base. `qGenPu`, `qMinPu`, `qMaxPu`, and `vSchedPu` are pu. Redispatch context adds `cgsf`, `loadingFactor`, `upHeadroomPu`, `downHeadroomPu`, and `swing`. |
| `Load` | `Bus3-L1` | Attached to a bus. `pPu` and `qPu` are the constant-power load in pu. `loadCode` names the load model. `pServedPu` and `qServedPu` are the load served at the present voltage. |
| `ContingencyResult` | outage ID + monitored branch ID | One CA row. Cite those two IDs; CSV row order can change. `postFlowMw` is MW. `ratingMw` is the MVA rating used for `loadingPct`. `ratingProvider` names the rating basis. `analysis` is `DCLF`. |
| `Sensitivity` | inject ID + monitor ID | `QVOLTAGE` is B″ `dV/dQ` in pu/pu (`analysis` `Bprime`). `BRANCH_FLOW` is DC PTDF in pu/pu (`analysis` `DCLF`). `CGSF` is the combined generator shift factor in pu/pu for one `outageBranchId` (`analysis` `DCLF`). |
| `Substation` | `1` / `STATION 1` | Node-breaker station. Contains nodes, switches, and equipment terminals. |
| `NBNode` | `NBNode_1-1@STATION 1` | Node-breaker node attached to a planning bus. |
| `NBSwitch` | `NBSwitch_1-1-2-1@STATION 1` | Breaker or switch. `closed` is true when current status is 1. `fromNodeId` and `toNodeId` name its nodes. |

## Process concepts

| Group | Type | Meaning |
| --- | --- | --- |
| Study and runs | `WorkingCopy` | In-memory copy of the base case. Its results use `result/copied/` and the `<stem>_copy` stem. |
| | `RunConfig` | Effective ACLF, CA, or OptAdj settings and their `source`: `case`, `project`, `suggested`, `default`, or `request`. |
| | `AclfRun` | One AC solve, with convergence and mismatch. |
| | `ContingencyRun` | One DC contingency run, with its scan threshold and screened and monitored counts. |
| | `ContingencySet`, `MonitorSet` | Outages screened and branches watched, either `all` or a `custom` JSON file. |
| | `ResultSet` | Result files present for the base or the copy. |
| Adjustments | `ScenarioScript` | Groovy edit applied in place to the base or the copy. |
| | `LoadQAdjustment` | Load-Q change sized toward a voltage band. |
| | `OptAdjRun` | Generator redispatch run. Mode is `genAdjBaseCase`, `genAdjCA_N-1`, or `genAdjBoth`. |
| | `GenAdjustment` | One OptAdj generator row in MW. |
| | `OptAdjBranchResult` | One OptAdj branch row, `Basecase` or `N-1`. |
| Diagnosis | `ReactiveBalance` | `qGen = qLoad + qBranchLoss - qShunt` in MVAr. |
| | `DiagnosisFinding` | A verdict (`no_solution`, `data_error`, `real_demand`, `model_masking`) and a bus class (`source`, `conduit`, `victim`). |
| Outputs | `Report` | ACLF or NERC Markdown report. |
| | `Diagram` | One-line `.drawio` file in the case `diagram/` folder. |
| | `Criterion` | A named threshold, its value and unit, and the config key it comes from. |

## Process catalog

[interpss-processes.json](interpss-processes.json) describes eleven processes: case setup, AC load flow, contingency analysis, working-copy what-if, load-Q adjustment, OptAdj redispatch, non-convergence diagnosis, low-voltage diagnosis, reporting, one-line diagram, and the batch workflow. Each entry lists its goal, prerequisites, ordered steps, outputs, and pitfalls. Each step names the tool or skill that performs it and whether it changes the model. The catalog is descriptive and runs nothing.

## Rules

- **Overloaded:** post-contingency loading of at least 100% on the stated rating. Rows from 90% to 100% are near-limit.
- **Near a generator:** fewest in-service branches between either terminal of the monitored branch and the generator bus, with the outaged branch removed. Two hops or fewer. Hop count is topology only.
- **Voltage bands:** default study band is NERC P0 `0.95–1.05` pu. NERC P1–P7 uses `0.90–1.05` pu. `case` uses the bus `vLimit` and fails when that band is unusable. Supplying both `vMinPu` and `vMaxPu` makes a `custom` band. IEEE CDF files have no stored voltage limits, and the bundled PSS/E parser does not store RAW `NVHI`/`NVLO` on `AclfBus.vLimit`.
- **Sensitivities:** `QVOLTAGE` needs a converged AC load flow. `BRANCH_FLOW` uses DC PTDF after a DC load flow; an optional `withdrawId` makes a transfer PTDF. Swing-bus injection has PTDF 0. A generator with high CGSF still cannot raise P if `upHeadroomPu` is 0.
- **CGSF:** `CGSF = GSF(g, m) + GSF(g, k) * LODF(m, k)` for injection bus `g`, monitored branch `m`, and outaged branch `k`. It is relative to the reference bus; an optional `withdrawId` returns `CGSF(inject) - CGSF(withdraw)`. Multiply CGSF by the sign of the post-contingency flow before ranking generators. Treat values for outages that island part of the network with caution.
- **High CGSF generators:** with `includeHighCgsfGenerators` or `cgsfThreshold`, each contingency row lists the in-service generators anywhere in the network whose `abs(CGSF)` is above `cgsfThreshold` (default 0.05), strongest first. `loadingFactor` is `sign(postFlowMw) * cgsf`; a positive value means the generator adds to the loading.
- **Ratings:** base-case AC `Loading%` uses rating A. Contingency `LoadingPercent` uses the CA rating provider. The default provider is rating B. When rating MVA 2 is zero, a line's rating B is rating A × 1.15 and a transformer's rating B is rating A × 1.35.
- **AC and DC:** base-case loading comes from AC load flow. Contingency loading comes from DC analysis. They are not directly comparable.
- **Units:** generator `PMax` in the gen CSV is pu. Contingency `PostFlowMW` is MW. OptAdj generator values are MW.
- **OptAdj:** uses rating A and a DC model. It needs a P limit on every active generator and rating A on every branch. Every mode writes the same CSV pair, so the last run wins. The redispatch reaches the live network only with `applyAndSolve`.
- **Load-Q sizing:** `dV/dQ` is for Q injection, so reducing load Q raises voltage. The B″ estimate is a first cut that needs AC confirmation.
- **Thresholds by process:** the CA scan threshold defaults to 90%, while an overload is at least 100%. Heavy loading is 80% in `config/gen_report.json` and 90% in `config/net_diagram.json`. The diagram voltage band is 0.9–1.1 pu. Cite the `Criterion` source with a threshold.
- **N-1 coverage:** the default outage list skips branches connected to the swing bus. For IEEE 39 that includes `Bus6->Bus31(1)`.
- **Working copy:** after `interpss_case_copy`, CA writes `result/copied/` with the `_copy` stem. Base `result/` is a different set. Contingency and redispatch context queries use the copy's CA table when it exists, otherwise fall back to the base case's `result/` CA table (the reply's `resultDir` names the one read).
- **Stale results:** a Groovy or other live-network change can leave an earlier contingency CSV in place. Compare the CA sidecar `networkFingerprint` with the live network. A mismatch means the CSV may be stale. The fingerprint covers branch status and ratings and generator status and P limits, so a load or dispatch change alone does not set `mayBeStale`.
- **Node-breaker:** a bus-branch CDF or RAW without substation data is not a node-breaker model. Switch names such as `Sw-BusBars` can repeat across stations; cite the full switch ID.

## Read-only tools

| Tool | Returns |
| --- | --- |
| `ipss_onto_get_network_entity` | One object by required `entityType` and ID, with units and `storedId`. `entityType` is `StudyCase`, `Bus`, `Branch`, `Generator`, `Load`, `Substation`, `NBNode`, or `NBSwitch` |
| `ipss_onto_get_neighborhood` | Buses, branches, generators, and loads within 0–2 hops of the object named by required `entityType` and ID, with an optional outage. `entityType` is `Bus`, `Branch`, `Generator`, `Load`, `Substation`, or `NBNode` |
| `ipss_onto_get_contingency_context` | CA rows at or above `minLoadingPct` (default 100), rating basis, staleness, and the run's scan threshold and screened and monitored counts. `includeHighCgsfGenerators` adds the generators with `abs(CGSF)` above `cgsfThreshold` (default 0.05) |
| `ipss_onto_get_voltage_context` | One bus against a voltage band, or every active bus outside it |
| `ipss_onto_get_sensitivity` | `QVOLTAGE` `dV/dQ`, `BRANCH_FLOW` DC PTDF, or `CGSF` for one `outageBranchId`. A target band adds a load-Q sizing estimate |
| `ipss_onto_get_redispatch_context` | CA rows with the generators whose `abs(CGSF)` is above `cgsfThreshold` (default 0.05) and their headroom. Does not run OptAdj |
| `ipss_onto_get_substation` | Node-breaker substation list, or one station's connectivity |
| `ipss_onto_get_study_context` | Active network, working copy, effective run settings, present outputs, criteria, and CA and OptAdj readiness |
| `ipss_onto_get_aclf_context` | Convergence, mismatch, reactive balance, generators at Q limits, short-served loads, angle spread, and an optional bus's branches |
| `ipss_onto_get_optadj_result` | Last OptAdj generator and branch tables in MW and whether the live dispatch matches them |

## Where the vocabulary is used

- **DSH Ontology tab (1.1.1):** browses the 27 concepts and the process catalog and runs the ten query tools against the case selected in the InterPSS tab. The plugin ships the schema and catalog as `interpss-persistent/lib/ontology-vocabulary.js` and `ontology-processes.js`. After editing either source, run `node scripts/sync-ontology-assets.mjs`; the client guard checks that they are equal.
- **Codex plugin:** `scripts/build-codex-plugin.mjs` copies the schema, the process catalog, this file, and `QUERY_CONTRACT.md` into the plugin's `ontology/` folder.
