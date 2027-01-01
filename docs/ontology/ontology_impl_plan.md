# Open Ontology integration plan for `ipss-agent`

Status: **Phases 0–4 implemented; Ontology tab added in plugin 1.1.1** (2026-12-27). Phases 0–3, the Ontology tab and Phase 4 are committed on the `ontology` branch (Phase 4: `5f990544`). Nothing has been merged into `master`. Phase records are in [findings/](findings/).

| Document | Contents |
| --- | --- |
| [interpss-vocabulary.schema.json](interpss-vocabulary.schema.json) | Source vocabulary schema and version pins |
| [VOCABULARY.md](VOCABULARY.md) | Rendered vocabulary, domain rules, and query tools |
| [QUERY_CONTRACT.md](QUERY_CONTRACT.md) | Reply fields, error codes, payload bounds, and the Ontology tab RPCs |
| [findings/PHASE0_FINDINGS.md](findings/PHASE0_FINDINGS.md) | Open Ontology evaluation and arm A baseline |
| [findings/PHASE1_FINDINGS.md](findings/PHASE1_FINDINGS.md) | Three-arm IEEE 39 test |
| [findings/PHASE2_FINDINGS.md](findings/PHASE2_FINDINGS.md) | Voltage, sensitivity, redispatch, and substation queries |
| [findings/PHASE3_FINDINGS.md](findings/PHASE3_FINDINGS.md) | Contract hardening, packaging, regression, and Texas 2K performance |

## 1. Goal and the question to settle

The goal is for the agent to give more accurate and traceable engineering answers about networks, equipment, limits, and contingency results.

InterPSS remains the only source of network data and calculations. Open Ontology is a **candidate**, not a decision. The plan separates three questions that are easy to confuse:

| Question | Settled by |
| --- | --- |
| Do typed retrieval tools improve answers? | Phase 1, arm B against arm A |
| Does a domain vocabulary improve answers beyond those tools? | Phase 1, arm C against arm B |
| Is Open Ontology a better way to author that vocabulary than a plain schema? | Phase 0 evaluation |

The third is an engineering choice. The agent sees rendered vocabulary, so an agent test cannot distinguish Open Ontology from a plain schema with the same content.

## 2. Current system

### 2.1 Before the ontology work

The plan was written against this baseline.

| Surface | Mechanism |
| --- | --- |
| CLI | `IpssCmd` in the uber JAR |
| Skills | `.agents/skills/`, using tools, result CSVs, and reports |
| DSH and `interpss-mcp` | Eight Node tools from `createChatToolDefinitions`, calling `IpssAgentBridge` |
| Codex plugin | The same eight tools plus `interpss_status`, `interpss_job_status`, `interpss_generate_report`, and `interpss_read_rows` |

Facts that constrain the design:

- `IpssAgentBridge` holds a base `AclfNetwork` and an optional working copy. Which one a call uses depends on the operation: summary, CA, and Groovy follow the copy when one exists, while the ACLF and OptAdj tools use the base unless `onCopy: true`.
- The `busConnections` Host RPC already returns a bus's incident branches and the generators and loads around it, read from result CSVs. It is not exposed as a chat tool. Reuse or extend it before writing a new neighborhood query.
- `interpss_read_rows` already gives Codex paged access to result CSVs, including contingency results.
- `interpss_run_gvy` already accepts inline Groovy source. This plan does not change that, but no new tool may add another unrestricted execution path.
- `scripts/test-interpss-mcp.mjs` asserts the exact list of eight tools, and `plugins/ipss-agent/tests/plugin.test.mjs` also lists tool names. Adding tools means updating both.
- Network object APIs live in `ipss-core`. Adapters live in `ipss-plugin`. Apache Jena is used there for CIM import and is not a dependency of `ipss-agent`.

The older `ipss.ai.mcp` server is out of scope.

### 2.2 On the `ontology` branch

| Surface | Mechanism |
| --- | --- |
| DSH and `interpss-mcp` | Eighteen Node tools: the original eight plus ten read-only `ipss_onto_get_*` query tools |
| Codex plugin | The same eighteen tools plus the four Codex-only tools. The build copies the schema, the process catalog, `VOCABULARY.md`, and `QUERY_CONTRACT.md` into `plugins/ipss-agent/ontology/` |
| Ontology tab (DSH 1.1.1) | A conversation view next to Diagram with a vocabulary browser, a process catalog, and a query console for the ten query tools |
| Java | `org.interpss.agent.query` reads the live `AclfNetwork` through `IpssAgentBridge` |

The Ontology tab is backed by three Host RPCs, `ontologyManifest`, `runOntologyQuery` and `ontologyEntityIds` (live-network entity-ID search for the form fields). Its vocabulary and process catalog are the static modules `interpss-persistent/lib/ontology-vocabulary.js` and `ontology-processes.js`, which the client guard checks against the JSON sources in this folder. `node scripts/sync-ontology-assets.mjs` regenerates them.

## 3. Open Ontology v0.1 constraints

Source: [project README](https://github.com/bjacobso/open-ontology) and [authoring guide](https://open-ontology.com/llms-full.txt), read on 2026-12-27.

- Experimental, TypeScript only, Node 22+, and not published to npm
- In-memory runtime with no persistence, server, or authorization
- Named queries take no parameters
- No enums, deletes, or unlinks
- `required`, cardinality, and uniqueness are recorded but not enforced on write
- Fields have no unit metadata; only `:required` is carried into the IR
- Package consumers need the repository's dependency overrides and Triplex patch

The useful parts today are the authoring language, the model checker, and the JSON IR. The runtime is not a fit for live network queries.

## 4. Design decisions

1. **Schema only.** The ontology defines names, relationships, and meanings. Instances stay in InterPSS. A seeded Triplex snapshot is out of scope because it would be a second copy of the network that needs rebuilding after every mutation.
2. **Existing boundary.** Tool definitions stay in Node. Java is added only where a query needs the live `AclfNetwork`. No new Maven module.
3. **Read-only.** New tools never mutate the network. Changes stay on the existing tools.
4. **InterPSS IDs.** Ontology object IDs are InterPSS IDs, unchanged.
5. **Removable.** The retrieval tools must work without the ontology, so either can be kept or dropped on its own evidence.
6. **CIM as aliases.** CIM names may be attached where useful but do not drive the model.

## 5. Domain model for the prototype

| Concept | InterPSS ID example | Notes |
| --- | --- | --- |
| `StudyCase` | case path | Format, base or working copy, solved state |
| `Bus` | `Bus16` | Number and name are fields, not the ID |
| `Branch` | `Bus16->Bus15(1)` | First-class: from, to, circuit, status, ratings |
| `Generator` | `Bus30-G1` | Attached to a bus |
| `Load` | `Bus3-L1` | Attached to a bus |
| `ContingencyResult` | outage branch ID + monitored branch ID | One contingency CSV row |

Rules:

- **Branch direction.** IDs are directional. `Bus16->Bus15(1)` exists and `Bus15->Bus16(1)` does not. Lookups accept either endpoint order and return the canonical ID.
- **Transformers.** In IEEE CDF these are branches with `IsXfmr=true`, not a separate entity.
- **Units.** Every numerical field states its unit in its name or tool contract. Result CSVs mix units: generator `PMax` and branch flows are in pu, contingency flows are in MW, and `NomVolt` is in volts (`100000.0` is 100 kV).
- **Ratings.** Every loading percentage states its rating basis. In the current IEEE 39 results, base-case `Loading%` uses rating A (600 for most lines), while contingency `LoadingPercent` uses 690, which matches rating B.
- **AC and DC.** Base-case loading comes from AC load flow, and contingency loading comes from DC analysis. They are not directly comparable.

Phase 2 added `Sensitivity`, `Substation`, `NBNode`, and `NBSwitch`, plus voltage-limit fields on `Bus`. The IEEE 39 CDF case contains no substation objects, so substations use a separate node-breaker fixture. Phase 4 added 17 process concepts for study runs, adjustments, diagnosis, and outputs, and a descriptive catalog of eleven business processes. Still deferred: three-winding transformers, HVDC, and stability.

## 6. Phase 0: investigation and go/no-go

No changes to production source, dependencies, MCP tools, or skills.

1. **Evaluate Open Ontology.** Pin a commit. In a throwaway clone outside this repository, compile the section 5 model and record the checker output, the IR, and what could not be expressed. Express the same model in JSON Schema and compare effort, checking, and readability.
2. **Build the reproducible fixture** described in section 7.1 and confirm its expected answers.
3. **Write the question set** and score arm A, the current agent.
4. **Decide what is missing.** If arm A already answers nearly everything correctly, stop.

Deliverable: one document, `docs/ontology/findings/PHASE0_FINDINGS.md`, containing the evaluation, fixture recipe, question set, baseline scores, proposed tool contracts, and a go/no-go recommendation. Stop for review.

Phase 0 findings were written on 2026-12-27. Arm A later scored 60/60, so the stop rule applies.

## 7. Phase 1: three-arm test on IEEE 39

### 7.1 Fixture

The source `ieee39.ieee` has zero branch ratings, so loading an unmodified case cannot produce this study. Generated files under `wspace/**/result/` are gitignored, so expected results must be committed separately, for example under `src/test/resources/cases/ieee39/`.

Setup sequence:

1. Load the case and apply `ieee39_limit_setup.gvy` with `reload: true`.
2. Run ACLF.
3. Run CA with the reporting threshold (90%) and rating provider set explicitly.
4. Commit the inputs, settings, and expected answers.

The script sets rating A but not rating B. The default CA rating provider is `RATING_B`. When rating B is zero, the engine uses rating A × 1.15 for a line and × 1.35 for a transformer, which gives 690 MVA for a 600 MVA line and 1080 MVA for an 800 MVA transformer. Phase 0 confirms this against the fixture and pins `ratingProvider` explicitly.

### 7.2 Definitions

- **Overloaded:** post-contingency loading of at least 100% on the stated rating. Rows from 90% to 100% are near-limit, not overloaded.
- **Near a generator:** the fewest in-service branches between either terminal of the overloaded branch and the generator bus, with the outaged branch removed. The test uses two hops or fewer.
- **Limitation:** hop count describes topology only. It does not show that redispatching a generator would relieve the overload; that needs sensitivities, which are deferred to Phase 2.
- **N-1 coverage:** the default outage list skips branches connected to the swing bus. For IEEE 39 that includes `Bus6->Bus31(1)`. Answers must not claim full N-1 coverage.

### 7.3 Reference answer

Reproduced on 2026-12-27 by reloading `ieee39.ieee`, applying `ieee39_limit_setup.gvy`, running ACLF, and running CA at 90% with `RATING_B`. The contingency CSV has 20 rows, of which 7 are overloads on 5 distinct branches. Cite outage ID and monitored branch ID; parallel CA can change row order.

| Overloaded branch | Outage | Loading | Generators within two hops |
| --- | --- | --- | --- |
| `Bus7->Bus6(1)` | `Bus6->Bus5(1)` | 108.6% | `Bus31-G1` (1) |
| `Bus7->Bus6(1)` | `Bus8->Bus5(1)` | 103.7% | `Bus31-G1` (1) |
| `Bus6->Bus5(1)` | `Bus7->Bus6(1)` | 127.2% | `Bus31-G1` (1) |
| `Bus8->Bus5(1)` | `Bus7->Bus6(1)` | 103.4% | `Bus31-G1` (2), `Bus39-G1` (2) |
| `Bus6->Bus5(1)` | `Bus14->Bus13(1)` | 106.9% | `Bus31-G1` (1) |
| `Bus24->Bus23(1)` | `Bus22->Bus21(1)` | 138.8% | `Bus36-G1` (1), `Bus35-G1` (2) |
| `Bus22->Bus21(1)` | `Bus24->Bus23(1)` | 138.8% | `Bus35-G1` (1), `Bus36-G1` (2) |

A short script can produce this table from three CSVs, so it is one test question and not the gate by itself.

### 7.4 Arms

| Arm | Agent has |
| --- | --- |
| A | Current tools and skills |
| B | Arm A plus the typed read-only tools |
| C | Arm B plus the domain vocabulary, rendered from the schema chosen in Phase 0 |

Candidate tools, to be confirmed in Phase 0:

- `ipss_onto_get_network_entity`: one object by ID, with units and source
- `ipss_onto_get_neighborhood`: objects within N hops of a bus or branch, with an optional outage
- `ipss_onto_get_contingency_context`: an overload with its outage, rating basis, and nearby generators

Build them on a feature branch and update the two tool-list tests there. Nothing merges until the test is scored.

### 7.5 Questions and scoring

Use about 12 questions, at least half of them testing meaning rather than lookup:

- overloaded or only near-limit
- rating A or rating B
- pu or MW
- AC base case or DC contingency result
- base case or working copy
- reversed branch endpoints
- results older than the latest network change
- outages the N-1 list did not cover

Run each question five times per arm in fresh sessions, with the same model and settings. Score two things against the committed answers: correctness, and whether every cited ID and source row exists and supports the claim.

Proposed decision rule, to be fixed before any arm B or C run:

| Result | Decision |
| --- | --- |
| B beats A by at least 10 points on correctness or traceability, with no loss on the other | Keep the tools |
| C beats B by the same margin | Keep the vocabulary |
| C does not beat B | Drop the ontology; keep the tools if they passed |
| Neither passes | Stop |

The existing test suites must also pass. With 60 runs per arm, treat a result close to 10 points as inconclusive and add questions before deciding.

## 8. After Phase 1

The plan allowed only the parts that passed to continue. Phases 1, 2, and 3 were each started by request despite the earlier stop recommendations.

- **Phase 2, scope:** voltage limits, generator sensitivities, redispatch context, and a node-breaker fixture for substations. Implemented on 2026-12-27; see [PHASE2_FINDINGS.md](findings/PHASE2_FINDINGS.md).
- **Phase 3, hardening:** version pinning, error contracts, Codex plugin packaging, and performance on Texas 2K. IEEE 118 is a regression case, not a scale test. Implemented on 2026-12-27; see [PHASE3_FINDINGS.md](findings/PHASE3_FINDINGS.md).
- **Ontology tab, plugin 1.1.1:** a DSH view that browses the vocabulary and runs the seven query tools against the case selected in the InterPSS tab. Added after Phase 3 with no Java changes. See [interpss-tools.md](../interpss-tools.md).
- **Phase 4, business processes:** vocabulary version 2, the process catalog, and three read-only queries for study context, ACLF context, and OptAdj results. Contingency context and sensitivity were extended. Implemented on 2026-12-27; see [PHASE4_FINDINGS.md](findings/PHASE4_FINDINGS.md).

Open items:

- OptAdj results write their mode and thresholds to `<stem>_optadj.json`, so `ipss_onto_get_optadj_result` reads them from that sidecar (older results without it report unknown).
- The Phase 1 keep rules failed. No later agent-score test has been run.

## 9. Tool contract requirements

Every new tool must:

- identify the case and whether it read the base or the working copy
- return InterPSS IDs, units, and rating basis
- name its source: the live network, or a result file and row
- return explicit errors for no loaded case, unknown ID, and missing results
- report when results may be out of date

The contingency CSV has no run identifier, and a Groovy or OptAdj change can leave earlier result files in place. CA runs now store a network fingerprint in the sidecar, and the contingency queries report `mayBeStale` when it no longer matches.

The implemented contract is in [QUERY_CONTRACT.md](QUERY_CONTRACT.md). No separate loader, validator, action service, or provenance service was built.

## 10. Risks

| Risk | Mitigation |
| --- | --- |
| Tool benefits are credited to the ontology | Three-arm test |
| Upstream breaking changes | Pin a commit; keep the plain-schema alternative |
| Answers mix stale and current results | Staleness reporting; dedicated test questions |
| IEEE 39 results do not generalize | Repeat on a PSS/E case before Phase 3. Phase 3 added IEEE 9 RAW and Texas 2K query tests |
| Extra tools make tool selection worse | Check for losses against arm A. Arm B scored 57/60 against A's 60/60 |
| Shipped vocabulary drifts from the schema | The client guard compares `lib/ontology-vocabulary.js` and `lib/ontology-processes.js` with their sources |

## 11. Decisions recorded

Accepted on 2026-12-27:

1. Phase 0 is approved as scoped, with one findings document.
2. The design is schema-only. The Triplex snapshot is out of scope.
3. Phase 1 uses the three-arm test and the 10-point decision rule.
4. Phase 1 treats "near" as within two hops. Sensitivities are deferred.

Phase 1 was not approved by these decisions. It waited for the Phase 0 go/no-go review, then was reopened by request on 2026-12-27.

Accepted on 2026-12-27 from the Phase 0 findings:

5. JSON Schema, rather than Open Ontology, is the Phase 1 vocabulary source.
6. Arm A is scored before any Phase 1 implementation.
7. Stale contingency results are detected with a network fingerprint in the CA sidecar.

Arm A scored 60/60 on 2026-12-27. Phase 1 was later reopened, implemented on the `ontology` branch, and scored. See [PHASE1_FINDINGS.md](findings/PHASE1_FINDINGS.md). The keep rules failed. Phases 2, 3, and 4 and the Ontology tab followed on the same branch, which remains unmerged.
