# Phase 2 findings: voltage, sensitivity, redispatch, and node-breaker

Date: 2026-12-27. Phase 2 was started by request after the Phase 1 stop. Work stayed on the `ontology` branch. Nothing was merged.

This document records the Phase 2 implementation named in [ontology_impl_plan.md](../ontology_impl_plan.md). Phase 2 did not define a three-arm score gate. Phase 3 followed by request.

## 1. Recommendation

**Stop for review. Do not start Phase 3.**

This was the recommendation at the end of Phase 2. Phase 3 was later implemented by request; see [PHASE3_FINDINGS.md](PHASE3_FINDINGS.md).

Phase 2 added read-only study queries for the four deferred topics: voltage limits, generator sensitivities, redispatch context, and a node-breaker substation fixture. InterPSS remains the source of instances. The new tools do not run OptAdj, do not mutate the network, and do not load Open Ontology.

## 2. What was built

Read-only tools, appended to `createChatToolDefinitions`:

- `ipss_ontology_get_voltage_context`
- `ipss_ontology_get_sensitivity`
- `ipss_ontology_get_redispatch_context`
- `ipss_ontology_get_substation`

Java query code lives in `org.interpss.agent.query.StudyQuery`. `NetworkQuery` now also resolves substations, node-breaker nodes, and switches, and returns solved bus voltage plus a usable case `vLimit`.

Vocabulary updates are in [interpss-vocabulary.schema.json](../interpss-vocabulary.schema.json) and [VOCABULARY.md](../VOCABULARY.md).

## 3. Fixtures

| Fixture | Purpose | Confirmed result |
| --- | --- | --- |
| `cases/ieee14_lowvolt/` | Voltage band and `dV/dQ` | After ACLF, `Bus14` is 0.871340 pu and `Bus1` is 1.060 pu. Both sit outside NERC P0 0.95–1.05. Self `dV/dQ` at `Bus14` is 0.443683 pu/pu. The Groovy script stores a 0.95–1.05 pu case `vLimit`. |
| `cases/ieee39/` | Redispatch context | `Bus39-G1` PTDF to `Bus8->Bus5(1)` is 0.278041. Nearby generators after outage of `Bus7->Bus6(1)` are `Bus31-G1` and `Bus39-G1`. `Bus31-G1` is the swing machine. `Bus39-G1` is at Pmax 10.0 pu, so raise headroom is 0. |
| `cases/psse/nbreaker/ieee14_nodebreaker.raw` | Node-breaker substations | 14 buses, 2 substations. `STATION 1` has 5 nodes, 4 switches, 3 equipment terminals, and planning bus `Bus1`. `Sw-BusBars` is closed. |

The bundled PSS/E parser in this checkout does not store RAW `NVHI`/`NVLO` on `AclfBus.vLimit`. IEEE CDF files also have no voltage-limit fields. The voltage query therefore uses a stated study band, and uses the case `vLimit` only when that band is usable.

## 4. Query contracts

Every Phase 2 reply names the case, base or working copy, units, and live-network or contingency-file source.

- Voltage context requires a converged AC load flow. Default band is NERC P0. `nerc_p1` is 0.90–1.05 pu. `case` fails when the bus has no usable `vLimit`.
- `QVOLTAGE` returns B″ `dV/dQ` in pu/pu. `BRANCH_FLOW` returns DC PTDF after `calculateDclf()`. Swing-bus injection returns PTDF 0.
- Redispatch context reuses the contingency rows, then adds P headroom and PTDF for nearby generators. Hop count remains topology only. The query does not run OptAdj.
- Substation query fails on a bus-branch network. Station ID or unique name is accepted. Repeated switch names require the full switch ID.

## 5. Tests

- `StudyQueryTest`: 5 tests, 0 failures
- `NetworkQueryTest`: 9 tests, 0 failures
- Full Maven suite: 174 tests, 0 failures, 1 skipped
- MCP packed-install guard: 15 chat tools, all checks passed
- Client guard: ALL CHECKS PASSED
- Codex plugin checks: all passed after `node scripts/build-codex-plugin.mjs`
- `git diff --check`: clean

## 6. Caveats

- Phase 1 keep rules already failed. Phase 2 tools are unmerged with the Phase 1 tools.
- Nearby plus sensitive is not the same as dispatchable. The IEEE 39 example shows `Bus39-G1` with PTDF 0.278 and no raise headroom.
- Phase 3 later implemented error-contract hardening, Texas 2K performance, and an IEEE 118 regression. See [PHASE3_FINDINGS.md](PHASE3_FINDINGS.md).
