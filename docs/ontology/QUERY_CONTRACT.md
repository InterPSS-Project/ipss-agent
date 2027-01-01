# Query contract

Pinned versions: `contractVersion` 6, `vocabularyVersion` 2.

This contract covers the ten read-only `ipss_onto_get_*` tools listed in [VOCABULARY.md](VOCABULARY.md). The versions are defined in `QueryContract.java` and repeated in [interpss-vocabulary.schema.json](interpss-vocabulary.schema.json).

## Successful replies

Every successful reply carries:

| Field | Meaning |
| --- | --- |
| `ok` | `true` |
| `case` | Case path that was read |
| `net`, `onCopy` | `base` or `copy`, and whether the working copy was read |
| `contractVersion`, `vocabularyVersion` | Pinned versions |
| `source` or `sourceFile` | `live-network`, `result-files`, or the contingency CSV file name |

## Error codes

Failures from the Java query layer return `ok: false`, `error`, `errorCode`, and the same version pins. The Node tools pass these fields through.

| `errorCode` | Meaning |
| --- | --- |
| `NO_CASE` | No live network is loaded and no case path was given. |
| `LOAD_FAILED` | The case path could not be loaded. |
| `UNKNOWN_ID` | The requested InterPSS ID does not resolve. For `ipss_onto_get_network_entity` and `ipss_onto_get_neighborhood`, no object of the requested `entityType` has that ID. |
| `AMBIGUOUS_ID` | A name matches more than one substation, node, or switch. |
| `MISSING_RESULTS` | The contingency CSV or an OptAdj CSV for this case/copy is absent. |
| `NOT_SOLVED` | AC load flow has not converged. Required for voltage and `QVOLTAGE`. |
| `NOT_CONVERGED` | DC load flow did not converge for a sensitivity or redispatch query. |
| `NOT_NODE_BREAKER` | The case has no node-breaker substations. |
| `NO_CASE_VLIMIT` | Band `case` was requested and the bus has no usable `vLimit`. |
| `INVALID_ARGUMENT` | Hops, band, type, `entityType`, or another argument is out of contract. Unexpected Java exceptions also use this code. |

Errors raised by the Node tool before it calls Java return `ok: false`, `error`, and `source` without an `errorCode`. These include no selected case, a missing required argument, an unavailable bridge, and a failed case load.

Stale contingency results are not an error. The reply sets `mayBeStale` true and gives a `staleReason` when the live network fingerprint differs from the CA sidecar or the sidecar has no fingerprint. The fingerprint covers branch status and ratings and generator status and P limits.

Contingency-sourced queries (`ipss_onto_get_contingency_context`, `ipss_onto_get_redispatch_context`) prefer the working copy's table (`result/copied/<stem>_copy_DF_contingency.csv`) when a copy exists and that file is present; when the copy has no CA table they fall back to the base case's `result/<stem>_DF_contingency.csv`. The reply's `resultDir`, `stem` and `sourceFile` name the table actually read, and `mayBeStale` compares its sidecar fingerprint with the live network.

## Entity IDs

An InterPSS ID is unique only within its entity type. `ipss_onto_get_network_entity` requires `entityType` and `id` and searches only objects of that type. `entityType` is one of `StudyCase`, `Bus`, `Branch`, `Generator`, `Load`, `Substation`, `NBNode`, or `NBSwitch`.

`ipss_onto_get_neighborhood` also requires `entityType` and `id` to name the object the walk starts from. It accepts `Bus`, `Branch`, `Generator`, `Load`, `Substation`, or `NBNode`. Its optional `outageBranchId` is looked up among branches only.

## Branch IDs

Branch IDs are directional. Lookup accepts the reversed endpoint order and returns the canonical stored ID. `ipss_onto_get_network_entity` sets `storedId` false when the requested ID is not itself a stored object ID, and adds `storedIdNote` for a reversed branch ID.

## Payload bounds

On large cases, list replies are capped and report the full count:

| Reply | Cap | Full count | Returned count |
| --- | --- | --- | --- |
| Contingency and redispatch rows | `QueryContract.MAX_ROWS` (100) | `matchCount` | `rowCount` |
| Buses outside a voltage band | `QueryContract.MAX_OUTSIDE_BUSES` (100) | `outsideCount` | Length of `busesOutsideBand` |
| ACLF context and OptAdj lists | `QueryContract.MAX_ROWS` (100) | `count` | Length of `rows` |
| `highCgsfGenerators` on a contingency or redispatch row | `QueryContract.MAX_ROWS` (100) | `count` | Length of `rows` |
| Substation list | `QueryContract.MAX_SUBSTATIONS` (200) | `substationCount` | Length of `substations` |

`truncated` is true when the cap applied. OptAdj branch lists are sorted by `loadingBeforePct`, highest first. `highCgsfGenerators` is sorted by `abs(cgsf)`, highest first. Other capped lists keep source order. Filter by ID to retrieve a specific row.

## Process queries

| Tool | Arguments | Reply |
| --- | --- | --- |
| `ipss_onto_get_study_context` | none | `workingCopyExists`, `workingCopy`, `runConfigs` (`aclf`, `ca`, `optadj`, each with `source` and `settings`), `resultSets`, `reports`, `diagrams`, `readiness.ca`, `readiness.optadj`, and `criteria`. |
| `ipss_onto_get_aclf_context` | optional bus `id` | `converged`, `mismatch`, `reactiveBalance`, `generatorsAtQLimit`, `loadsServedShort`, `angleSpread`, `voltageRange`, and `bus` with its connected `branches`. |
| `ipss_onto_get_optadj_result` | optional `loadingType` (`Basecase` or `N-1`) | `generators`, `liveDispatch`, and `branches.basecase` and `branches.n1`. |

- **Run settings:** `runConfigs` holds the settings the next run would use. An invalid config file sets `error` on that entry and blocks readiness for that run.
- **Readiness:** OptAdj readiness uses the same missing-limit and missing-rating checks as the OptAdj runner. CA readiness fails when no active branch has a rating on the CA rating basis.
- **ACLF evidence:** an unconverged network still returns a reply, with `stateNote`. Generator Q limits use `generator.q_at_limit_margin` from `config/gen_report.json`. A load is short-served when it is below its value at 1.0 pu. `approxDropPu` is `(P·R + Q·X)/V` and ignores transformer taps. The reply gives no diagnosis verdict.
- **OptAdj result:** prefers the copy's OptAdj tables (`result/copied/<stem>_copy_DF_optadj_gen.csv` and `_branch.csv`) when that pair exists, and falls back to the base pair (`result/<stem>_DF_optadj_*.csv`) when the copy has none. `resultDir` and `stem` name the pair actually read. `optAdjType`, `scanThresholdPct`, and `enforceThresholdPct` are read from the `<stem>_optadj.json` run-config sidecar beside the pair when present; older results without it report `unknown`. `liveDispatch.state` is `applied`, `not_applied`, `differs`, or `no_adjustment`, using a 0.05 MW tolerance. Older files without `loadingType` infer it from `outageBranchId`.
- **Contingency run summary:** `ipss_onto_get_contingency_context` sets `runSummaryAvailable` and, when the CA sidecar is usable, adds `scanThresholdPct`, `contingencies`, `monitoredBranches`, and `resultRows`.
- **Load-Q sizing:** `targetMinPu` and `targetMaxPu` on a `QVOLTAGE` call add `loadQSizing`, aimed at the band midpoint. `loadQChangePu` is the change in load Q at the inject bus. The estimate has `method` `Bprime` and `needsAcConfirmation` true. A target band on `PTDF` is `INVALID_ARGUMENT`.
- **CGSF:** `type` `CGSF` on `ipss_onto_get_sensitivity` requires `outageBranchId` and takes a branch as `monitorId`. The reply adds `outageBranchId` and the components `gsfMonitor`, `gsfOutage`, and `lodf`, where `value = gsfMonitor + gsfOutage * lodf`. With `withdrawId`, `value` and both GSF terms are the injection minus the withdrawal. CGSF is relative to the reference bus, so align its sign with the post-contingency flow before ranking generators, and treat values for islanding outages with caution. A missing `outageBranchId`, the same branch for monitor and outage, an out-of-service branch or bus, or `outageBranchId` on another type is `INVALID_ARGUMENT`. The tool rejects a missing or misplaced `outageBranchId` and a target band on `CGSF` before calling Java.
- **High CGSF generators:** `inclHighCgsfGenerators` true on `ipss_onto_get_contingency_context` adds `highCgsfGenerators` to each row and reports the `cgsfThreshold` used. `cgsfThreshold` defaults to 0.05 and must be at least 0. Supplying it turns the list on; supplying it with `inclHighCgsfGenerators` false is rejected. The list covers every in-service generator with `abs(cgsf)` above the threshold. Each entry adds `cgsf`, `cgsfUnit`, and `loadingFactor`, which is `sign(postFlowMw) * cgsf`. A row whose branches cannot be evaluated gets `cgsfError` instead. A failed DC load flow returns `NOT_CONVERGED`.
- **Redispatch context:** `ipss_onto_get_redispatch_context` always returns `highCgsfGenerators`, using the same `cgsfThreshold` (default 0.05) and `cgsfError` behavior. Each generator adds `swing`, `upHeadroomPu`, and `downHeadroomPu`. The reply sets `sensitivity` to `CGSF`.

## Ontology tab RPCs

The DSH Ontology tab (1.1.1) uses three Host RPCs:

- `ontologyManifest` returns the vocabulary, the process catalog as `processes`, both version pins, and each query tool's name, title, description, and parameter schema. It does not start the JVM.
- `runOntologyQuery({ tool, args, sessionId })` runs one `ipss_onto_get_*` tool through that tool's own handler and returns its reply unchanged. Any other tool name is refused with `ok: false` and `error`.
- `ontologyEntityIds({ entityTypes, query?, limit?, case?, sessionId })` searches the live network (the working copy when one exists) for entity IDs. `entityTypes` is a non-empty array of the entity types above and `query` is an optional case-insensitive substring of the ID or its display detail. Each returned item is `{ id, entityType, detail? }`; `items` is capped at `limit` (default 100, maximum 500), while `matchCount` is the full number of matches across all requested types and `truncated` says whether any matches were omitted. An unsupported type, an empty type list, or a failed live-network lookup returns `ok: false` with `error`.

## Engine pin

This checkout's query tools run against `ipss.core.lib` 1.4.9 and the matching `ipss_runnable.jar` already bundled in the repository.
