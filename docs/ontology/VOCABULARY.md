# InterPSS vocabulary for Phase 1 arm C

This is the rendered form of [interpss-vocabulary.schema.json](interpss-vocabulary.schema.json). InterPSS remains the source of instances. Object IDs are InterPSS IDs.

## Objects

| Type | ID example | Fields and units |
| --- | --- | --- |
| `StudyCase` | case path | `onCopy` is true when the working copy is active. `solved` is AC load-flow convergence. |
| `Bus` | `Bus16` | `number` and `name` are fields. `nomVoltV` is volts: `100000` is 100 kV. |
| `Branch` | `Bus16->Bus15(1)` | Directional ID. Lookups accept either endpoint order and return the canonical ID. Transformers are branches with `isXfmr=true`. `rateAMva` and `rateBMva` are MVA. |
| `Generator` | `Bus31-G1` | Attached to a bus. `pMinPu` and `pMaxPu` are pu on the 100 MVA system base. |
| `Load` | `Bus3-L1` | Attached to a bus. `pPu` and `qPu` are pu. |
| `ContingencyResult` | outage ID + monitored branch ID | One CA row. Cite those two IDs; CSV row order can change. `postFlowMw` is MW. `analysis` is `DCLF`. |

## Rules

- **Overloaded:** post-contingency loading of at least 100% on the stated rating. Rows from 90% to 100% are near-limit.
- **Near a generator:** fewest in-service branches between either terminal of the monitored branch and the generator bus, with the outaged branch removed. Two hops or fewer.
- **Ratings:** base-case AC `Loading%` uses rating A. Contingency `LoadingPercent` uses the CA rating provider. The default provider is rating B. When rating MVA 2 is zero, a line's rating B is rating A × 1.15 and a transformer's rating B is rating A × 1.35.
- **AC and DC:** base-case loading comes from AC load flow. Contingency loading comes from DC analysis. They are not directly comparable.
- **Units:** generator `PMax` in the gen CSV is pu. Contingency `PostFlowMW` is MW.
- **N-1 coverage:** the default outage list skips branches connected to the swing bus. For IEEE 39 that includes `Bus6->Bus31(1)`.
- **Working copy:** after `interpss_case_copy`, CA writes `result/copied/` with the `_copy` stem. Base `result/` is a different set.
- **Stale results:** a Groovy or other live-network change can leave an earlier contingency CSV in place. Compare the CA sidecar `networkFingerprint` with the live network. A mismatch means the CSV may be stale.

## Read-only tools

- `interpss_get_network_entity`
- `interpss_get_neighborhood`
- `interpss_get_contingency_context`
