# InterPSS vocabulary

This is the rendered form of [interpss-vocabulary.schema.json](interpss-vocabulary.schema.json). InterPSS remains the source of instances. Object IDs are InterPSS IDs.

Pinned versions: `vocabularyVersion` 1, `contractVersion` 1. Query replies carry both. Error codes and payload bounds are in [QUERY_CONTRACT.md](QUERY_CONTRACT.md).

## Objects

| Type | ID example | Fields and units |
| --- | --- | --- |
| `StudyCase` | case path | `onCopy` is true when the working copy is active. `solved` is AC load-flow convergence. |
| `Bus` | `Bus16` | `number` and `name` are fields. `nomVoltV` is volts: `100000` is 100 kV. `voltageMagPu` is pu. A usable case `vLimit` is stored as `vMinPu`/`vMaxPu`. |
| `Branch` | `Bus16->Bus15(1)` | Directional ID. Lookups accept either endpoint order and return the canonical ID. Transformers are branches with `isXfmr=true`. `rateAMva` and `rateBMva` are MVA. |
| `Generator` | `Bus31-G1` | Attached to a bus. `pMinPu` and `pMaxPu` are pu on the 100 MVA system base. Redispatch context adds `upHeadroomPu` and DC `ptdf`. |
| `Load` | `Bus3-L1` | Attached to a bus. `pPu` and `qPu` are pu. |
| `ContingencyResult` | outage ID + monitored branch ID | One CA row. Cite those two IDs; CSV row order can change. `postFlowMw` is MW. `analysis` is `DCLF`. |
| `Sensitivity` | inject ID + monitor ID | `QVOLTAGE` is B″ `dV/dQ` in pu/pu. `BRANCH_FLOW` is DC PTDF in pu/pu. |
| `Substation` | `1` / `STATION 1` | Node-breaker station. Contains nodes, switches, and equipment terminals. |
| `NBNode` | `NBNode_1-1@STATION 1` | Node-breaker node attached to a planning bus. |
| `NBSwitch` | `NBSwitch_1-1-2-1@STATION 1` | Breaker or switch. `closed` is true when current status is 1. |

## Rules

- **Overloaded:** post-contingency loading of at least 100% on the stated rating. Rows from 90% to 100% are near-limit.
- **Near a generator:** fewest in-service branches between either terminal of the monitored branch and the generator bus, with the outaged branch removed. Two hops or fewer. Hop count is topology only.
- **Voltage bands:** default study band is NERC P0 `0.95–1.05` pu. NERC P1–P7 uses `0.90–1.05` pu. `case` uses the bus `vLimit` when that band is usable. IEEE CDF files often have no stored voltage limits.
- **Sensitivities:** `QVOLTAGE` needs a converged AC load flow. `BRANCH_FLOW` uses DC PTDF after a DC load flow. Swing-bus injection has PTDF 0. A nearby generator with high PTDF still cannot raise P if `upHeadroomPu` is 0.
- **Ratings:** base-case AC `Loading%` uses rating A. Contingency `LoadingPercent` uses the CA rating provider. The default provider is rating B. When rating MVA 2 is zero, a line's rating B is rating A × 1.15 and a transformer's rating B is rating A × 1.35.
- **AC and DC:** base-case loading comes from AC load flow. Contingency loading comes from DC analysis. They are not directly comparable.
- **Units:** generator `PMax` in the gen CSV is pu. Contingency `PostFlowMW` is MW.
- **N-1 coverage:** the default outage list skips branches connected to the swing bus. For IEEE 39 that includes `Bus6->Bus31(1)`.
- **Working copy:** after `interpss_case_copy`, CA writes `result/copied/` with the `_copy` stem. Base `result/` is a different set.
- **Stale results:** a Groovy or other live-network change can leave an earlier contingency CSV in place. Compare the CA sidecar `networkFingerprint` with the live network. A mismatch means the CSV may be stale.
- **Node-breaker:** a bus-branch CDF or RAW without a Substation Data group is not a node-breaker model. Switch names such as `Sw-BusBars` can repeat across stations; cite the full switch ID.

## Read-only tools

- `interpss_get_network_entity`
- `interpss_get_neighborhood`
- `interpss_get_contingency_context`
- `interpss_get_voltage_context`
- `interpss_get_sensitivity`
- `interpss_get_redispatch_context`
- `interpss_get_substation`
