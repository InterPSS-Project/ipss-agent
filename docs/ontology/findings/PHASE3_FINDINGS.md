# Phase 3 findings: query hardening

Date: 2026-12-27. Phase 3 was started by request after the Phase 2 stop. Work stayed on the `ontology` branch. Nothing was merged.

This document records the Phase 3 hardening named in [ontology_impl_plan.md](../ontology_impl_plan.md). Phase 3 did not reopen the Phase 1 keep rules. The work stopped here for review.

## 1. Recommendation

**Stop for review. Do not merge.**

Phase 3 pinned the query contract, added explicit error codes, shipped the vocabulary with the Codex plugin, and checked IEEE 118, a PSS/E IEEE 9 case, and Texas 2K. InterPSS remains the source of instances. The query tools stay read-only.

## 2. What was built

- `QueryContract` and `QueryException` pin `contractVersion` 1 and `vocabularyVersion` 1.
- Successful query replies carry those versions. Failures return `ok: false`, `error`, and `errorCode`.
- A reversed branch lookup still returns the canonical ID, and now sets `storedId` false with a note that the requested ID is not a stored branch ID.
- List replies are capped: 100 contingency/redispatch rows, 100 buses outside a voltage band, 200 substations. The full count is still returned, and `truncated` is true when the cap applied.
- Codex plugin packaging copies the schema, [VOCABULARY.md](../VOCABULARY.md), and [QUERY_CONTRACT.md](../QUERY_CONTRACT.md) into the plugin archive. The bundled JAR is checked for `StudyQuery` and `QueryContract`.

## 3. Error contract

| Code | Confirmed case |
| --- | --- |
| `NO_CASE` | Query with a blank path and no loaded network |
| `UNKNOWN_ID` | IEEE 14 `Bus999` |
| `MISSING_RESULTS` | Contingency context with no CSV |
| `NOT_SOLVED` | Voltage query on an unsolved IEEE 14 case |
| `NOT_NODE_BREAKER` | Substation query on IEEE 14, IEEE 118, and Texas 2K |
| `NO_CASE_VLIMIT` | Unchanged from Phase 2: band `case` needs a usable `vLimit` |

Stale contingency results remain a successful reply with `mayBeStale` true.

## 4. Regression and scale

| Case | Role | Confirmed result |
| --- | --- | --- |
| IEEE 118 CDF | Regression, not a scale test | 118 buses after ACLF. `Bus1` entity, reversed `Bus2->Bus1(1)` to canonical `Bus1->Bus2(1)` with `storedId` false, 1-hop neighborhood, and voltage context. Substation query fails with `NOT_NODE_BREAKER`. |
| PSS/E IEEE 9 RAW | PSS/E regression required by the plan risk table | 9 buses, ACLF converged, `Bus1` voltage near 1.04 pu, reversed branch lookup returns the canonical ID. |
| Texas 2K PSS/E RAW | Scale case | 2000 buses. After ACLF, NERC P0 listed 0 buses outside band. A tight custom band truncated the outside-bus list at 100. Entity, 2-hop neighborhood, voltage list, and PTDF stayed under the test time bounds. Measured query times on the last full suite run: entity 0 ms, neighborhood 3 ms, voltage 1 ms, PTDF 8 ms. The Texas RAW has an empty Substation Data group, so the substation query returns `NOT_NODE_BREAKER`. |

## 5. Tests

- Focused query tests plus the full Maven suite: 180 tests, 0 failures, 1 skipped
- MCP packed-install guard: 15 chat tools, all checks passed
- Client guard: ALL CHECKS PASSED
- Codex plugin checks: all passed after `node scripts/build-codex-plugin.mjs`
- Packed plugin archive includes `ontology/interpss-vocabulary.schema.json`, `VOCABULARY.md`, and `QUERY_CONTRACT.md`
- `git diff --check`: clean

## 6. Caveats

- Phase 1 keep rules already failed. Phase 3 hardens the unmerged Phase 1 and Phase 2 tools; it does not change that score.
- Texas 2K after a converged ACLF happened to sit inside NERC P0 on this run. The payload cap was exercised with a custom band.
- IEEE 118 and IEEE 9 regressions check identity, units, reversed IDs, and solved voltage. They do not repeat the IEEE 39 contingency table.
- After Phase 3, DSH plugin 1.1.1 added an Ontology tab that reuses these query tools and this contract. See section 8 of [ontology_impl_plan.md](../ontology_impl_plan.md).
- Query tools still load a case when the caller passes a path. `NO_CASE` applies when no path is given and no network is loaded. Chat tools already require a selected case before they call the bridge.
