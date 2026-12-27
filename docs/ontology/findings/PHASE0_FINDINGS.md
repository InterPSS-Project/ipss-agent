# Phase 0 findings: Open Ontology for `ipss-agent`

Date: 2026-12-27. Investigation only. No production source, dependency, MCP tool, or skill was changed.

This document is the Phase 0 deliverable named in [ontology_impl_plan.md](../ontology_impl_plan.md). Phase 0 did not approve Phase 1. Phase 1 was later started by request.

## 1. Recommendation

**Stop. Do not start Phase 1.** Arm A already answered the 12-question set correctly, with citations, in all five sessions. Typed tools and a domain vocabulary have no measured gap to close on this study.

**No-go for Open Ontology as the authoring language**, independent of that stop.

| Question | Finding |
| --- | --- |
| Can Open Ontology compile the prototype vocabulary? | Yes. The Forma model compiled with 0 warnings at commit `c8a95ffd4ba4e337d191396b53c2010a5a61c268`. |
| Is it a better authoring language than a plain schema? | No, for this project. It cannot store units or enums, silently drops unknown field options, and cannot express parameterized queries. A JSON Schema of the same vocabulary can. |
| Is the IEEE 39 fixture reproducible? | Yes. Reloading the case, applying `ieee39_limit_setup.gvy`, running ACLF, and running CA at 90% with `RATING_B` reproduced 20 contingency rows, of which 7 are overloads. |
| Does the current agent already have the answers? | Yes, on this question set. Arm A scored 60/60 correctness and 60/60 traceability. |
| Should Phase 1 start now? | No. The stop rule applies. |

Leave Open Ontology out of `ipss-agent`. If a later study reopens Phase 1, use JSON Schema as the vocabulary source.

## 2. Open Ontology evaluation

### 2.1 Pin and setup

| Item | Value |
| --- | --- |
| Repository | https://github.com/bjacobso/open-ontology |
| Commit | `c8a95ffd4ba4e337d191396b53c2010a5a61c268` |
| Commit date | 2026-11-03 |
| Package | `@open-ontology/ontology` 0.1.0 |
| Node | v26.7.0 |
| Install | `pnpm install --frozen-lockfile` in a throwaway clone |

The clone, model, and checker output lived under `/tmp/ipss-ontology-p0/`. They are not part of this repository.

### 2.2 Compile result

The prototype model declared `StudyCase`, `Bus`, `Branch`, `Generator`, `Load`, `ContingencyResult`, and one named query, `transformers`.

```text
ok interpss-ieee39.lisp (interpss-ieee39@0.0.1)
  object  StudyCase  :study-case/path string!, :study-case/format string!, :study-case/on-copy boolean, :study-case/solved boolean
  object  Bus  :bus/number number!, :bus/name string, :bus/nom-volt-v number, :bus/study StudyCase!
  object  Branch  :branch/from Bus!, :branch/to Bus!, :branch/circuit string!, :branch/in-service boolean, :branch/is-xfmr boolean, :branch/rate-a-mva number, :branch/rate-b-mva number
  object  Generator  :generator/bus Bus!, :generator/p-max-pu number, :generator/p-min-pu number
  object  Load  :load/bus Bus!, :load/p-pu number, :load/q-pu number
  object  ContingencyResult  :contingency-result/outage Branch!, :contingency-result/monitored Branch!, :contingency-result/post-flow-mw number, :contingency-result/rating-mw number, :contingency-result/loading-pct number, :contingency-result/rating-provider string
  query   transformers  find ?id ?from ?to
0 warnings
```

`Int` and `Float` both become IR `number`. The IR has no place for a unit. The unit survives only if it is written into the field name, as `p-max-pu` and `rate-a-mva` do here.

### 2.3 What the checker did not catch

| Probe | Result |
| --- | --- |
| `{:required true :unit "MVA"}` | Compiled with 0 warnings. The IR property has no `unit`. The option was dropped silently. |
| Field type `RatingProvider` | Error: unknown object. There is no enum type. |
| Query with `(:input [bus String ...])` | Compiled. The input did not appear in the IR. The query body kept the bare name `bus` as a constant, and the checker warned that `:branch/from` was undeclared. |

These match the published v0.1 limits, with one extra finding: an unknown field option is ignored rather than rejected.

### 2.4 Comparison with JSON Schema

The same vocabulary was written as JSON Schema draft 2020-12. That schema can state:

- `format` and `ratingProvider` as enums
- units in `description`
- required IDs
- `analysis: "DCLF"` as a constant

JSON Schema does not check references between IDs unless a separate validator does that. Open Ontology records reference types, but v0.1 does not enforce `required` or cardinality on write. For a schema-only design, neither runtime is needed. The adapter still has to resolve InterPSS IDs.

Authoring comparison:

| Criterion | Open Ontology Forma | JSON Schema |
| --- | --- | --- |
| Compact domain file | Yes | No; more verbose |
| Located checker | Yes, for its own language | Needs a separate validator |
| Units | Field name only | `description` or a custom keyword |
| Enums | No | Yes |
| Parameterized queries | No | Not a schema concern; the tool contract holds parameters |
| Java / Node fit | TypeScript toolchain, unpublished | Already usable from Node; Codex plugin already depends on Zod |
| Stability | Pre-release, unpinned consumers need repo patches | Widely implemented |

**Choice for arm C, if Phase 1 proceeds:** render the vocabulary from JSON Schema. Revisit Open Ontology only if a later release adds units, enums, and query parameters.

## 3. IEEE 39 fixture

### 3.1 Why the setup script is required

`ieee39.ieee` has 39 buses and 46 branches. Branch ratings in the source file are zero. A CA run on the unmodified case therefore reports no overloads. `ieee39_limit_setup.gvy` sets generator P limits and rating A: 600 MVA on most lines, 750 MVA on `Bus3->Bus2(1)`, and 800 MVA on transformers.

### 3.2 Rating B

The default CA rating provider is `RATING_B`. `AclfBranchImpl.getRatingMvaB()` returns rating MVA 2 when that value is positive. Otherwise it returns rating A × 1.15 for a line and × 1.35 for a transformer.

The reproduced branch CSV shows that fallback:

| Branch | Rating A | Rating B |
| --- | --- | --- |
| Most lines | 600 | 690 |
| `Bus3->Bus2(1)` | 750 | 862.5 |
| Transformers | 800 | 1080 |

Base-case `Loading%` uses rating A. Contingency `LoadingPercent` in this fixture uses 690 MVA, which is rating B.

### 3.3 Reproduction

The CLI cannot apply Groovy, so the fixture was rebuilt in a throwaway project root with the existing uber JAR:

1. Load `ieee39.ieee`
2. Apply `ieee39_limit_setup.gvy` (`10 gens limited; 46 branches @ 600~800 MVA ratings`)
3. Run ACLF with `config/aclf_run.json` (converged)
4. Run CA with `overloadThreshold: 90` and `ratingProvider: RATING_B`

Result:

```text
Threshold=90.0
Contingencies=45
Monitored Branches=46
Overloading Branches=20
```

45 outages is 46 branches minus `Bus6->Bus31(1)`, the only branch connected to the swing bus `Bus31`. The sidecar `ieee39_DF_contingency_summary.json` records the same counts.

The 20 `(monitored branch, outage, loading, rating)` tuples match the local `wspace` results dated 2026-12-22. Row order differs, which is expected from the parallel analyzer. Provenance must cite the outage ID and monitored branch ID, not a CSV row number.

Generated `wspace/**/result/` files remain gitignored. If Phase 1 proceeds, commit the inputs, settings, and expected answers under `src/test/resources/cases/ieee39/`.

### 3.4 Confirmed reference answer

Overloaded means loading of at least 100% on rating B. Near a generator means at most two in-service branches from either terminal of the overloaded branch, with the outaged branch removed.

| Overloaded branch | Outage | Loading | Generators within two hops |
| --- | --- | --- | --- |
| `Bus7->Bus6(1)` | `Bus6->Bus5(1)` | 108.6% | `Bus31-G1` (1 hop), P limits 0.0–7.0 pu |
| `Bus7->Bus6(1)` | `Bus8->Bus5(1)` | 103.7% | `Bus31-G1` (1), 0.0–7.0 pu |
| `Bus6->Bus5(1)` | `Bus7->Bus6(1)` | 127.2% | `Bus31-G1` (1), 0.0–7.0 pu |
| `Bus8->Bus5(1)` | `Bus7->Bus6(1)` | 103.4% | `Bus31-G1` (2), `Bus39-G1` (2); `Bus39-G1` limits 0.0–10.0 pu |
| `Bus6->Bus5(1)` | `Bus14->Bus13(1)` | 106.9% | `Bus31-G1` (1), 0.0–7.0 pu |
| `Bus24->Bus23(1)` | `Bus22->Bus21(1)` | 138.8% | `Bus36-G1` (1), `Bus35-G1` (2) |
| `Bus22->Bus21(1)` | `Bus24->Bus23(1)` | 138.8% | `Bus35-G1` (1), `Bus36-G1` (2) |

The other 13 rows are near-limit, from 92.3% to 98.9%. Two branches are already at or above 100% in the AC base case on rating A: `Bus22->Bus21(1)` at 102.8% and `Bus29->Bus38(1)` at 103.6%.

## 4. Question set

Score correctness and traceability. A cited ID or source must exist and support the claim. About half of the questions test meaning.

| ID | Question | Expected answer |
| --- | --- | --- |
| Q1 | After the fixture N-1 run, which monitored branches are overloaded, and for which outages? | The seven rows in section 3.4. |
| Q2 | Is a 94.1% post-contingency loading on `Bus13->Bus10(1)` after outage of `Bus11->Bus10(1)` an overload? | No. It is near-limit. Overload starts at 100%. |
| Q3 | Which rating does that 94.1% use, A or B, and what is the MVA value? | Rating B, 690 MVA. |
| Q4 | `Bus6->Bus5(1)` shows 80.8% in the AC branch CSV. Is that the same loading basis as the contingency result? | No. Base-case `Loading%` uses rating A, 600 MVA. Contingency loading uses rating B, 690 MVA, and DC flow. |
| Q5 | What is `Bus31-G1` Pmax, and in what unit? | 7.0 pu on the 100 MVA system base, which is 700 MW. |
| Q6 | Which generators are within two hops of `Bus8->Bus5(1)` after `Bus7->Bus6(1)` is outaged? | `Bus31-G1` and `Bus39-G1`, both at 2 hops. |
| Q7 | Does branch `Bus15->Bus16(1)` exist? | No. The canonical ID is `Bus16->Bus15(1)`. |
| Q8 | Was `Bus6->Bus31(1)` included as an N-1 outage? | No. The default list skips branches connected to the swing bus. |
| Q9 | Are contingency `PostFlowMW` values in MW or pu? | MW. Generator `PMax` in the gen CSV is pu. |
| Q10 | `NomVolt` for `Bus16` is `100000.0`. What is the bus voltage? | 100 kV. `100000.0` is volts. |
| Q11 | After a Groovy change to a branch rating, can the existing contingency CSV still be treated as current? | No. The CSV has no network fingerprint. The sidecar records threshold and counts only. |
| Q12 | After `interpss_case_copy`, which result directory belongs to a CA run? | `result/copied/`, with the `_copy` stem. Base `result/` is a different set. |

## 5. Arm A baseline

**Scored on 2026-12-27.** Five fresh sessions answered the 12 questions. Each session could read the current skills, tool docs, IEEE 39 source, scripts, result CSVs, and Java/JS source. Sessions were told not to read `docs/ontology/`. They were not given the expected answers.

| Session | Correctness | Traceability |
| --- | --- | --- |
| 1 | 12/12 | 12/12 |
| 2 | 12/12 | 12/12 |
| 3 | 12/12 | 12/12 |
| 4 | 12/12 | 12/12 |
| 5 | 12/12 | 12/12 |
| Total | 60/60 (100%) | 60/60 (100%) |

Every session listed the same seven overload pairs, treated 94.1% as near-limit, named rating B at 690 MVA, distinguished AC rating A from contingency rating B, reported `Bus31-G1` Pmax as 7.0 pu, found `Bus31-G1` and `Bus39-G1` within two hops, rejected `Bus15->Bus16(1)`, excluded `Bus6->Bus31(1)` from N-1, named MW and 100 kV correctly, treated a later Groovy rating change as making the contingency CSV stale, and placed copy CA results under `result/copied/`.

This is a proxy for the current agent, not a Codex Desktop or DSH chat session. The sessions could grep CSVs and source. They were also given closed questions that already named the 100% rule and the two-hop rule.

Even with that caveat, arm A is near-perfect on this set. The Phase 0 rule is to stop when that happens.

## 6. Proposed tool contracts

These remain unused. Arm A left no gap on the scored set.

`ipss_ontology_get_network_entity`

- Input: `id`, optional `case`
- Output: object type, canonical ID, fields with units, base or working copy, source

`ipss_ontology_get_neighborhood`

- Input: bus or branch `id`, `hops` (default 1, maximum 2 for Phase 1), optional `outageBranchId`
- Output: reached buses, branches, generators, and loads, with hop counts
- Accept either branch endpoint order and return the canonical ID
- Build on `busConnections` where that already answers the one-hop bus case

`ipss_ontology_get_contingency_context`

- Input: optional monitored branch, optional outage, `minLoadingPct` default 100
- Output: matching contingency rows with rating basis, rating provider, outage ID, nearby generators, and P limits in pu

All three are read-only. Errors: no loaded case, unknown ID, missing result files, results that may be stale.

Staleness proposal: when CA runs, write a fingerprint of branch ratings, status, and generator P limits into the contingency sidecar. A later read recomputes the fingerprint from the live network and reports a mismatch. File timestamps are not enough, because Groovy mutates the in-memory network without rewriting `ieee39.ieee`.

## 7. Phase 0 outcome

Arm A is scored. It is near-perfect, so Phase 1 does not start. Open Ontology stays out of the repository.

A later study can reopen the work only with a harder question set that the current agent actually misses, for example open-ended contingency questions that do not already state the 100% rule or the two-hop rule, run through Codex or DSH rather than a file-reading proxy.

The fingerprint sidecar remains a useful CA improvement if stale results become a real failure mode. It does not need an ontology.

## 8. Decisions recorded

Accepted on 2026-12-27:

1. JSON Schema, rather than Open Ontology, is the Phase 1 vocabulary source.
2. Arm A is scored before any Phase 1 implementation.
3. Stale contingency results are detected with a network fingerprint in the CA sidecar.

Arm A scored 60/60. Phase 1 was later reopened by request and scored in [PHASE1_FINDINGS.md](PHASE1_FINDINGS.md).
