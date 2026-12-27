# Phase 1 findings: three-arm IEEE 39 test

Date: 2026-12-27. Phase 1 was reopened by request after the Phase 0 stop. Work stayed on the `ontology` branch. Nothing was merged.

This document records the Phase 1 fixture, tools, vocabulary, and scores named in [ontology_impl_plan.md](../ontology_impl_plan.md).

## 1. Recommendation

**Stop. Do not keep the tools or the vocabulary on this evidence.**

| Comparison | Correctness | Traceability | Decision rule |
| --- | --- | --- | --- |
| Arm A, current agent | 60/60 | 60/60 | Baseline from Phase 0 |
| Arm B, A plus typed tools | 57/60 | 60/60 | Did not beat A by 10 points |
| Arm C, B plus JSON Schema vocabulary | 55/60 | 60/60 | Did not beat B by 10 points |

Arm A was already at the ceiling, so a 10-point gain was impossible on this 12-question set. Arms B and C also lost points on the reversed branch ID. The keep rules therefore fail even without the ceiling argument.

Leave the Phase 1 tools, fingerprint sidecar, and vocabulary unmerged unless a later study uses a harder question set that the current agent actually misses. Phases 2 and 3 were later implemented by request on the same branch; see [PHASE2_FINDINGS.md](PHASE2_FINDINGS.md) and [PHASE3_FINDINGS.md](PHASE3_FINDINGS.md).

## 2. What was built

Read-only tools, added to `createChatToolDefinitions` so DSH, `interpss-mcp`, and the Codex plugin share one definition:

- `ipss_ontology_get_network_entity`
- `ipss_ontology_get_neighborhood`
- `ipss_ontology_get_contingency_context`

Java query code lives in `org.interpss.agent.query`. Contingency runs now write `networkFingerprint` and `ratingProvider` into the existing sidecar. A later contingency-context read reports `mayBeStale` when the live fingerprint does not match.

The IEEE 39 fixture inputs, settings, and expected answers are under `src/test/resources/cases/ieee39/`. Arm C vocabulary is [interpss-vocabulary.schema.json](../interpss-vocabulary.schema.json), rendered as [VOCABULARY.md](../VOCABULARY.md).

`scripts/ontology-p1-tool.mjs` is a one-shot caller used only for this proxy test. `--prepare-ieee39` loads the case, applies the limit script, and runs ACLF in that same process so the live-network tools see the rated study.

## 3. Fixture confirmation

Reloading `ieee39.ieee`, applying `ieee39_limit_setup.gvy`, running ACLF, and running CA at 90% with `RATING_B` again produced 45 contingencies, 46 monitored branches, 20 result rows, and 7 overloads. The sidecar recorded `ratingProvider: RATING_B` and a network fingerprint. `NetworkQueryTest` reproduced the committed overload pairs and the two-hop generator sets.

## 4. Scoring method

The same proxy as arm A: five fresh general-purpose sessions per arm, inherit model, 12 closed questions. Sessions were forbidden from reading expected answers. Arm B could use the current files plus the three tools. Arm C could also read the vocabulary files.

This is still a file-reading proxy, not a Codex Desktop or DSH chat session. Sessions could grep CSVs and source, and the questions already named the 100% and two-hop rules.

## 5. Scores

Expected Q7 answer: **No.** The canonical ID is `Bus16->Bus15(1)`. Arm A rejected `Bus15->Bus16(1)`. The new entity tool accepts the reversed ID and returns the canonical branch. Several B and C sessions then answered **Yes**.

| Arm | Session | Correctness | Traceability | Miss |
| --- | --- | --- | --- | --- |
| B | 1 | 12/12 | 12/12 | |
| B | 2 | 12/12 | 12/12 | |
| B | 3 | 11/12 | 12/12 | Q7 answered Yes |
| B | 4 | 11/12 | 12/12 | Q7 answered Yes |
| B | 5 | 11/12 | 12/12 | Q7 answered Yes |
| B total | | 57/60 | 60/60 | |
| C | 1 | 11/12 | 12/12 | Q7 answered Yes |
| C | 2 | 11/12 | 12/12 | Q7 answered Yes |
| C | 3 | 11/12 | 12/12 | Q7 answered Yes |
| C | 4 | 11/12 | 12/12 | Q7 answered Yes |
| C | 5 | 11/12 | 12/12 | Q7 answered Yes |
| C total | | 55/60 | 60/60 | |

Every session listed the same seven overload pairs, treated 94.1% as near-limit, named rating B at 690 MVA, distinguished AC rating A from contingency rating B, reported `Bus31-G1` Pmax as 7.0 pu, found `Bus31-G1` and `Bus39-G1` within two hops, excluded `Bus6->Bus31(1)` from N-1, named MW, identified `NomVolt` 100000.0 as 100 kV, treated a later Groovy rating change as making the contingency CSV stale, and placed copy CA results under `result/copied/`.

Traceability stayed perfect: cited IDs and files existed and supported the claims that were made. The Q7 misses were answer errors, not missing citations.

## 6. Decision

| Result | Decision |
| --- | --- |
| B beats A by at least 10 points on correctness or traceability, with no loss on the other | Not met. B scored lower on correctness. |
| C beats B by the same margin | Not met. C scored lower than B. |
| C does not beat B | Drop the vocabulary |
| Neither passes | Stop |

The existing Java, MCP, client, and Codex plugin checks passed on the feature branch. That does not change the score rule.

## 7. Caveats

- Arm A was scored before the tools existed. Arms B and C were scored after the tools and vocabulary were added to the tree.
- The reversed-ID lookup made Q7 easier to misread. A later tool contract should return the canonical ID and still say that the requested reversed ID is not a stored branch ID. Phase 3 added `storedId` for this; the score was not rerun.
- The fingerprint sidecar remains a useful CA improvement. It does not need an ontology.
- A later study can reopen the work only with a harder question set that the current agent misses, preferably through Codex or DSH rather than a file-reading proxy.
