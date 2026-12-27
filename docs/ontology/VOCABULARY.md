# InterPSS vocabulary

This is the rendered form of [interpss-vocabulary.schema.json](interpss-vocabulary.schema.json). InterPSS remains the source of instances. Object IDs are InterPSS IDs.

Pinned versions: `vocabularyVersion` 1, `contractVersion` 1. Query replies carry both. Error codes and payload bounds are in [QUERY_CONTRACT.md](QUERY_CONTRACT.md).

## Objects

| Type | ID example | Fields and units |
| --- | --- | --- |
| `StudyCase` | case path | Look up with the case path, its file name, or `StudyCase`. `onCopy` is true when the working copy is active. `solved` is AC load-flow convergence. Also returns `activeBusCount` and `activeBranchCount`. |
| `Bus` | `Bus16` | `number` and `name` are fields. `nomVoltV` is volts: `100000` is 100 kV. `voltageMagPu` is pu. A usable case `vLimit` is stored as `vMinPu`/`vMaxPu`. `substationId` is present on a node-breaker model. |
| `Branch` | `Bus16->Bus15(1)` | Directional ID. Lookups accept either endpoint order and return the canonical ID; a reversed lookup sets `storedId` false. Transformers are branches with `isXfmr=true`. `rateAMva` and `rateBMva` are MVA. |
| `Generator` | `Bus31-G1` | Attached to a bus. `pMinPu`, `pMaxPu`, and `pGenPu` are pu on the 100 MVA system base. Redispatch context adds `upHeadroomPu`, `downHeadroomPu`, `swing`, and DC `ptdf`. |
| `Load` | `Bus3-L1` | Attached to a bus. `pPu` and `qPu` are pu. |
| `ContingencyResult` | outage ID + monitored branch ID | One CA row. Cite those two IDs; CSV row order can change. `postFlowMw` is MW. `ratingMw` is the MVA rating used for `loadingPct`. `ratingProvider` names the rating basis. `analysis` is `DCLF`. |
| `Sensitivity` | inject ID + monitor ID | `QVOLTAGE` is B″ `dV/dQ` in pu/pu (`analysis` `Bprime`). `BRANCH_FLOW` is DC PTDF in pu/pu (`analysis` `DCLF`). |
| `Substation` | `1` / `STATION 1` | Node-breaker station. Contains nodes, switches, and equipment terminals. |
| `NBNode` | `NBNode_1-1@STATION 1` | Node-breaker node attached to a planning bus. |
| `NBSwitch` | `NBSwitch_1-1-2-1@STATION 1` | Breaker or switch. `closed` is true when current status is 1. `fromNodeId` and `toNodeId` name its nodes. |

## Rules

- **Overloaded:** post-contingency loading of at least 100% on the stated rating. Rows from 90% to 100% are near-limit.
- **Near a generator:** fewest in-service branches between either terminal of the monitored branch and the generator bus, with the outaged branch removed. Two hops or fewer. Hop count is topology only.
- **Voltage bands:** default study band is NERC P0 `0.95–1.05` pu. NERC P1–P7 uses `0.90–1.05` pu. `case` uses the bus `vLimit` and fails when that band is unusable. Supplying both `vMinPu` and `vMaxPu` makes a `custom` band. IEEE CDF files have no stored voltage limits, and the bundled PSS/E parser does not store RAW `NVHI`/`NVLO` on `AclfBus.vLimit`.
- **Sensitivities:** `QVOLTAGE` needs a converged AC load flow. `BRANCH_FLOW` uses DC PTDF after a DC load flow; an optional `withdrawId` makes a transfer PTDF. Swing-bus injection has PTDF 0. A nearby generator with high PTDF still cannot raise P if `upHeadroomPu` is 0.
- **Ratings:** base-case AC `Loading%` uses rating A. Contingency `LoadingPercent` uses the CA rating provider. The default provider is rating B. When rating MVA 2 is zero, a line's rating B is rating A × 1.15 and a transformer's rating B is rating A × 1.35.
- **AC and DC:** base-case loading comes from AC load flow. Contingency loading comes from DC analysis. They are not directly comparable.
- **Units:** generator `PMax` in the gen CSV is pu. Contingency `PostFlowMW` is MW.
- **N-1 coverage:** the default outage list skips branches connected to the swing bus. For IEEE 39 that includes `Bus6->Bus31(1)`.
- **Working copy:** after `interpss_case_copy`, CA writes `result/copied/` with the `_copy` stem. Base `result/` is a different set.
- **Stale results:** a Groovy or other live-network change can leave an earlier contingency CSV in place. Compare the CA sidecar `networkFingerprint` with the live network. A mismatch means the CSV may be stale. The fingerprint covers branch status and ratings and generator status and P limits, so a load or dispatch change alone does not set `mayBeStale`.
- **Node-breaker:** a bus-branch CDF or RAW without substation data is not a node-breaker model. Switch names such as `Sw-BusBars` can repeat across stations; cite the full switch ID.

## Read-only tools

| Tool | Returns |
| --- | --- |
| `interpss_get_network_entity` | One object by ID, with units and `storedId` |
| `interpss_get_neighborhood` | Buses, branches, generators, and loads within 0–2 hops, with an optional outage |
| `interpss_get_contingency_context` | CA rows at or above `minLoadingPct` (default 100), rating basis, nearby generators, and staleness |
| `interpss_get_voltage_context` | One bus against a voltage band, or every active bus outside it |
| `interpss_get_sensitivity` | `QVOLTAGE` `dV/dQ` or `BRANCH_FLOW` DC PTDF |
| `interpss_get_redispatch_context` | CA rows with nearby-generator headroom and PTDF. Does not run OptAdj |
| `interpss_get_substation` | Node-breaker substation list, or one station's connectivity |

## Where the vocabulary is used

- **DSH Ontology tab (1.1.1):** browses the ten object concepts and runs the seven query tools against the case selected in the InterPSS tab. The plugin ships the schema as `interpss-persistent/lib/ontology-vocabulary.js`. After editing the schema, update that module to match; the client guard checks that they are equal.
- **Codex plugin:** `scripts/build-codex-plugin.mjs` copies the schema, this file, and `QUERY_CONTRACT.md` into the plugin's `ontology/` folder.
