# InterPSS Chat Tools

The persistent DSH plugin (`@deepseek-ai/dsh-interpss`) registers model **Tools**, so the
InterPSS capability is reachable from the chat agent and not only from the InterPSS tab.
This document covers what each tool accepts, what it returns, how its card renders, and how
the tools relate to the tab, the `/api` RPCs, and the agent skills.

Reference implementation: `interpss-persistent/lib/index.js` (Host) and
`interpss-persistent/lib/client.js` (Client). Current version: **1.2.1**.

## Tool surface

| Tool | Purpose | Side effects |
| --- | --- | --- |
| `interpss_case_load` | Load the selected case into the embedded bridge | Parses the case file when the bridge does not already hold it; no-op otherwise |
| `interpss_case_copy` | Deep-copy the held base case into a working copy (`jsonCopy`) | Creates/replaces the in-memory working copy; later tools prefer that copy until load/reload |
| `interpss_network_info` | Show the network information of a simulation case | Loads the case into the embedded JVM when it is not already held |
| `interpss_run_aclf` | Run an AC load flow (ACLF) and report convergence | Writes `<stem>_DF_{bus,branch,gen,load}.csv` and `<stem>_network_info.txt` under `wspace/<case dir>/result/` |
| `interpss_case_summary` | Summarize the bridge-held case: net totals, or a top-N ranking by scope | None — reads the in-memory model |
| `interpss_run_ca` | DC contingency analysis (N-1 screening) with the CA dialog bypassed, and report the overload summary | Writes `<stem>_DF_contingency.csv` under `wspace/<case dir>/result/` |
| `interpss_case_optadj` | Generator redispatch (OptAdj) for basecase, N-1, or combined (`genAdjBoth`) overloads: SSA scan → linear-program redispatch → re-check, and report before/after counts | **Mutates the working copy's generator P**; always runs on the working copy created by `interpss_case_copy` and writes `<stem>_copy_DF_optadj_gen.csv` / `<stem>_copy_DF_optadj_branch.csv` under `wspace/<case dir>/result/copied/` — the base `result/` is untouched |
| `interpss_run_gvy` | Apply Groovy to the bridge-held case — a `.gvy` file from the case folder's `scripts/` directory, the source itself (0.4.9+), or an array of those applied in order (0.4.11+) | Mutates the held model in place (no rollback); `reload: true` re-parses the case once, before the first script |

Those eight study tools, plus the ten read-only `ipss_onto_get_*` queries (**1.2.0+**), are
registered once at the end of `apply()` and are **global to the host process**;
every call is gated on the iPSS Agent workspace check, so a non-`iPSS Agent` workspace gets an
explicit failure message rather than a missing tool. The Ontology tab documents those queries
below; the MCP server and Codex plugin serve the same eighteen-tool surface.

`interpss_case_load` is the explicit first step: its description, the other tools'
descriptions, and every `ipss-case-*` skill (`info`, `aclf`, `summary`, `script`, `ca`, `optadj`) say to call
it before the others when the selected case has not been loaded yet. Nothing enforces the order — each tool
still loads on demand, so skipping the step is safe, just less explicit. After a successful
`interpss_case_copy`, summary / CA / Groovy run against the working copy until
`interpss_case_load` or `reload: true` replaces the base and discards that copy. ACLF stays
explicit: a default run takes the base (and leaves the copy alone), and `onCopy: true` takes
the copy and writes beside it under `result/copied`. OptAdj (**1.2.0+**) always takes the copy.

```js
// lib/index.js — apply()
const tools = ctx.get('tools')
if (tools !== undefined) {
  const chatToolDefs = [caseLoadTool(ctx), caseCopyTool(ctx), networkInfoTool(ctx), runAclfTool(ctx),
    caseSummaryTool(ctx), runGvyTool(ctx), runCaTool(ctx), caseOptAdjTool(ctx)]
  for (const definition of chatToolDefs) {
    ctx.effect(() => tools.register(definition))
  }
  diag('chat tools registered: ' + chatToolDefs.map((definition) => definition.name).join(', '))
}
```

`ctx.get('tools')` is guarded rather than injected (the row only injects `typert`), and both
outcomes are recorded in `$TMPDIR/dsh-interpss-diagnostic.log`.

## Case selection

Every tool takes an optional `case` argument (the others are tool-specific — see each section
below) and otherwise resolves the current case through the shared `resolveToolCase()` helper, in
this order:

1. the `case` argument, when supplied;
2. the case currently selected in the InterPSS tab;
3. the case the embedded bridge already holds.

| `case` form | Example |
| --- | --- |
| Workspace-relative path | `data/ieee/Ieee118Bus/ieee118.ieee` |
| Workspace-relative, as the session shows it | `wspace/data/ieee/Ieee118Bus/ieee118.ieee` (the `wspace/` and `./wspace/` prefixes are stripped before matching — 0.3.18) |
| Absolute path containing `/wspace/data/` | `/…/ipss-agent/wspace/data/ieee/Ieee14Bus/ieee14.ieee` |
| BPA Dat case (0.7.1+) | `data/bpa/ieee9/IEEE9.dat` — a `.dat`/`.DAT` path resolves with `format: 'bpa'` |
| Preset label (case-insensitive) | `IEEE 118-bus`, `IEEE 14-bus`, `Texas 2K-bus` |

Anything else fails with `unrecognized case selector …` before the bridge is touched.

Resolution reports where the case came from as `source`:

| `source` | Meaning |
| --- | --- |
| `argument` | The `case` argument was used |
| `selection` | The case selected in the InterPSS tab |
| `bridge` | The case the JVM already held |
| `none` | Nothing resolved — the failure case |

**How the tab's selection reaches the Host.** The tab calls the `checkResult` RPC on mount and
on every selection change (preset switch, custom path, file picker, remount). The Host records
a valid `data/…` path per session there, and `loadCase` records it again with the explicit
format. No client-side reporting call and no extra endpoint were added for this.

## `interpss_case_load`

| | |
| --- | --- |
| Input | `{ case?: string }` |
| Output | `{ ok, case, source, format, alreadyLoaded, busCount?, branchCount?, error? }` |
| `presentationMeta` | `{ ok, case, source, format, alreadyLoaded }` |
| Card key | `interpss_case_load` (0.3.6+) |

Behaviour: resolves the case like the other tools and then calls
`javaBridge.caseInfo(format, absCase)` — the same "load if absent, else reuse" path they use.
So the tool is a **no-op** reporting `alreadyLoaded: true` when the bridge already holds that
exact case (no re-parse, no JVM round trip beyond the state check), and otherwise parses the case
file and reports the active bus/branch counts with `alreadyLoaded: false`.

It is the explicit "get the case into memory" step: call it before the other tools when the
selected case has not been loaded yet. It deliberately does **not** return the network-info text —
that is `interpss_network_info`'s job — and it does not change the tab's **Load** button, which
always re-parses by design.

**Loading also moves the tab (0.3.19/0.3.22).** A tool that loads — or switches to — a case records it
as the session's current case (`adoptLoadedCase()`), and the Client mirrors the bridge's case into the
tab's **Simu Case** picker through the `interpss/getBridgeCase` RPC (polled while the tab is mounted,
plus on window focus). So after a chat call loads Texas 2K, the picker shows *Texas 2K-bus* (or the
custom-path row for a case with no preset) and the next no-argument tool call resolves to that case
rather than to whatever the tab had selected. The RPC carries the case's bus/branch counts too, so the
tab also prints its `✓ Loaded: N buses, M branches` indicator and refills its network-info panel —
exactly what its own **Load** button does. Since switching views unmounts the tab, its first poll after
a remount re-shows that indicator whenever the picker's case is the loaded one (0.3.23), so the
confirmation survives moving between Chat and the tab.

Failure payloads are the same shape as the other tools, and reuse their messages for the workspace
gate, a missing bridge and an unrecognized selector. The one message specific to this tool is
reached when nothing is selected and nothing is held:

- `no simulation case is selected: pick one in the InterPSS tab, or pass `case` (a data/... path, an absolute path containing /wspace/data/, or a preset label)`

## `interpss_case_copy`

| | |
| --- | --- |
| Input | `{ case?: string }` |
| Output | `{ ok, case, source, copyName?, busCount?, branchCount?, usingCopy, error? }` |
| `presentationMeta` | `{ ok, case, source, copyName, usingCopy }` |
| Card key | `interpss_case_copy` (0.8.30+) |

Behaviour: the bridge must already hold a case (`interpss_case_load` first). The tool then
calls `javaBridge.copyCase()`, which runs `SimuModelRepository.copyAclfNetBase()` — a
`jsonCopy()` of the base network into the working-copy slot, named `<baseName>_copy`. After a
successful copy, **copy-and-switch** applies: `interpss_case_summary`, `interpss_network_info`,
`interpss_run_aclf`, `interpss_run_ca`, `interpss_run_gvy` and `interpss_case_optadj` prefer that
working copy. The base case stays pristine, so calling `interpss_case_copy` again refreshes the
copy from base (a cheap undo of what-if edits). `interpss_case_load` or any `reload: true` path
replaces the base and clears the copy, returning tools to base-only.

Failure payloads reuse the workspace / bridge / selector messages. The copy-specific ones:

- `no simulation case is loaded in the InterPSS bridge: call interpss_case_load first`
- `failed to copy the loaded base case` (bridge-side, when the base slot is unexpectedly empty)

## `interpss_network_info`

| | |
| --- | --- |
| Input | `{ case?: string }` |
| Output | `{ ok, case, source, busCount?, branchCount?, lfConverged, reused, networkInfo, error? }` |
| `presentationMeta` | `{ ok, case, source, lfConverged }` |
| Card key | `interpss_network_info` (0.3.4+) |

Behaviour: the case is loaded into the embedded bridge as part of the call via
`javaBridge.caseInfo(format, absCase)`. A case the bridge already holds is **reused** rather
than re-parsed, so a converged ACLF result is preserved and reported (`reused: true`) instead
of being replaced by base-case values. `busCount` / `branchCount` are parsed from the
network-info text, and are omitted from the result when absent so the value always satisfies
the declared output schema.

Failure payloads use the same shape with `ok: false` and an `error` string, for example:

- `InterPSS is not available in this workspace: the workspace README.md first heading must be "iPSS Agent"`
- `the in-process InterPSS bridge is unavailable; install java-bridge and rebuild the uber JAR (see scripts/setup-java-bridge.sh)`
- `no simulation case is loaded in the InterPSS bridge`

## `interpss_run_aclf`

| | |
| --- | --- |
| Input | `{ case?: string, onCopy?: boolean }` |
| Output | `{ ok, case, source, format, onCopy?, converged, busCount?, branchCount?, resultDir, files[], networkInfo, error? }` |
| `presentationMeta` | `{ ok, case, source, resultDir, onCopy, converged, files[] }` |
| Card key | `interpss_run_aclf` (0.3.2+) |

Behaviour:

- **Default (and `onCopy: false`) solves the base case (`aclfNetBase`), even when a working copy
  exists.** The copy is left untouched, so an `onCopy` run still has its model — but note that later
  reads (network info, summary) still prefer the copy, which was not the model just solved. Reuses
  the loaded base (no re-parse), otherwise loads the case first; the solve itself always runs.
- Solver options come from the case-folder `config/aclf_run.json` when present, otherwise
  `config/aclf_run.json` — the same two-tier rule as `ProjectPaths`, shared with the tab's
  `runAclf` RPC through `resolveAclfConfigPath()`.
- Writes `<stem>_DF_bus.csv`, `<stem>_DF_branch.csv`, `<stem>_DF_gen.csv`,
  `<stem>_DF_load.csv` and `<stem>_network_info.txt` under `wspace/<case dir>/result/`.
  `*_DF_contingency.csv` is untouched — that comes from a contingency run.
- **`onCopy: true`** solves the working copy (`aclfNetCopy`, created by
  `interpss_case_copy`) instead of the base case. It writes
  `<stem>_copy_DF_{bus,branch,gen,load}.csv` and `<stem>_copy_network_info.txt` under
  `wspace/<case dir>/result/copied/`, leaving the base `result/` files untouched. The tool does
  not create a copy: without one for this case it returns a "call `interpss_case_copy` first"
  error. The card explorer reads the `result/copied` files; its **Report** button is hidden for a
  copy run (the report generator reads the base `result/` files).
- A solve that does **not** converge is still a successful call: `ok: true, converged: false`.
  The mismatch and its bus are in the network-info text; do not report the case as solved and
  do not retry the identical call unchanged.
- **The runner settles the solution before writing results.** InterPSS can return from
  `algo.loadflow()` with a converged NR loop whose *last adjustment* — a switched-shunt step, a
  PV→PQ Q-limit conversion, a tap move — was never carried into the solved state; the returned
  voltages then violate that bus's balance. On Texas 2K this left Bus2127 (MIAMI 0, a PV bus
  converted to PQ next to a 200 Mvar switched shunt) 2.26 pu out of balance behind a
  "converged" result. `AclfRunner.settle()` re-solves while `net.maxMismatch(NR)` exceeds
  1e-4 pu (bounded at three passes, stopping as soon as the residual stops improving), so the
  CSVs, the network info and every tool describe the state actually returned. It fires only
  when the violation exists: IEEE 14 and IEEE 118 still solve in one pass, unchanged.
- **One mismatch source.** `_network_info.txt` and `interpss_case_summary` both report
  `net.maxMismatch(NR)` — the same value the NR loop logs per iteration, in pu on the 100 MVA
  base. (Before this, the network info substituted `gen − calNetPQResults()`, which is
  `load − capacitorQ` by construction and reported ~0 for exactly the buses that were out of
  balance, so the tool and the report disagreed.)
- Large cases (PSS/E 2K-bus and up) can take minutes (the settle pass adds at most one more
  solve, and only on a case that needs it).

## `interpss_run_ca`

| | |
| --- | --- |
| Input | `{ case?: string, contingencyFile?: string, monitorFile?: string, overloadThreshold?: number, caConfig?: object }` — all optional |
| Output | `{ ok, case, source, format, resultDir, contingencyCsv, contingencyFile?, monitoredBranchFile?, threshold?, contingencies?, monitoredBranches?, overloads?, caSummary, error? }` |
| `presentationMeta` | `{ ok, case, source, resultDir, contingencyCsv }` |
| Card key | `interpss_run_ca` (0.4.1+; its **Explore result → Contingency** row since 0.4.2) |

A DC contingency analysis driven entirely from chat — **the Contingency Analysis dialog is not
involved and nothing is prompted for**. It calls the same `javaBridge.runContingencyWithConfig()`
the tab's dialog uses (the config-carrying entry point since 0.7.2; it falls back to
`runContingency()` against a bridge that only has the 7-argument call), so the result file is
identical; the tool simply resolves the inputs itself:

1. the `contingencyFile` / `monitorFile` argument;
2. the case folder's `config/ca_run.json` (what the dialog would have saved);
3. the case-folder discovery heuristic (first `*contingenc*.json`, first `*monitor*.json`);
4. the Java defaults — N-1 outages on every branch not connected to the reference bus, every branch
   monitored, 90 % overload threshold.

`overloadThreshold` (0.4.6+) follows the same ladder and is the value the dialog's **Over Loading
Threshold(%)** field writes: the argument wins, else the case's `config/ca_run.json`, else 90. It is a
loading percentage (`0 < t <= 1000`); anything else is rejected before the bridge is called. Each
argument overrides **only the keys it names** (0.4.7+), so `interpss_run_ca(overloadThreshold: 80)`
keeps the case's own contingency and monitored-branch selection and just reports from 80 % — the same
way `contingencyFile` alone keeps the case's monitored set. The threshold is no longer a constant, so
`ca_run.json` carries a fifth key, and the dialog's **OK** persists it alongside the other four:

```json
{ "contingencyMode": "custom", "contingencyFile": "…", "monitorMode": "all", "monitoredBranchFile": null, "overloadThreshold": 85 }
```

`caConfig` (0.7.2+) carries the **solver knobs** — the fields of ipss.core.lib's
`DclfContingencyConfig`, which `ContingencyRunner` now copies onto the solver, plus the worker
count. It is a partial object merged over the case's `config/ca_run.json` (then overridden by the
scalar `overloadThreshold`), keyed exactly like the file, and an unknown key is rejected with the
list of known ones. Every default is the value the runner used before the keys existed, so omitting
`caConfig` behaves as it always did:

| Key | Default | Notes |
| --- | --- | --- |
| `dclfInclLoss` | `true` | DC model with losses (`INC_LOSS`) |
| `solutionMethod` | `SparseEqnSolve` | `SparseEqnSolve` \| `WoodburyMatrixUpdate` |
| `kluEndpointRhsBatchSize` | `0` | `>= 0`; `0` keeps the default path |
| `woodburyMonitorBatchSize` | `0` | `>= 0`; `0` = off (Woodbury method's monitor batch size) |
| `cacheViolationCombinedShiftFactors` | `false` | |
| `islandingTreatment` | `ANCHORED_COMPENSATE_ONE_BUS` | `SKIP` \| `ANCHORED_COMPENSATE_ONE_BUS` \| `FULL_DCLF_REPLAY` |
| `n1IslandingReplayEnabled` | `false` | |
| `multiOutageReplayMode` | `EXACT_TOPOLOGY` | `EXACT_TOPOLOGY` \| `HIGH_IMPEDANCE` |
| `highImpedanceReactancePu` | `10000` | must be `> 0` |
| `turnOffIslandBus` | `true` | |
| `autoTurnLine2Xfr` | `true` | |
| `ratingProvider` | `default` | Which rating the overload check uses: `default` keeps the engine's own (`RATING_B`: rating MVA 2, falling back to rating MVA 1 × 1.15 for a line and × 1.35 for a transformer when MVA 2 is zero), `RATING_A` (rating MVA 1), `RATING_B` |
| `threads` | `0` | `>= 0`; `0` = one worker per available processor |

The Host validates the object (`unsupported solutionMethod … (expected SparseEqnSolve|WoodburyMatrixUpdate)`,
`woodburyMonitorBatchSize must be 0 or more`, …) and the Java `CaRunConfig` validates it
again, so an unusable knob is an error naming the key rather than a run that silently ignores it.

| Argument form | Resolves to |
| --- | --- |
| `2k_contingencies_115kVAbove.json` | `wspace/<case dir>/2k_contingencies_115kVAbove.json` |
| `data/psse/Texas2K/x.json` | that path under `wspace/` (the `wspace/` and `./wspace/` prefixes are stripped) |
| an absolute path containing `/wspace/data/` | the same file, converted to the `data/…` form |

A non-`.json` file, a `..` segment, a path outside `wspace/` or a file that does not exist is rejected
before the bridge is called.

`render()` prints the threshold it used (the resolved one — argument, `ca_run.json` or 90), the
contingency / monitored-branch / overload counts, the inputs actually used (`all N-1 outages` / `all
branches monitored` when the defaults applied) and the CSV path. `caSummary` carries the runner's raw
`ContAnalysisSummary` text for cross-checking.

Behaviour and caveats:

- The dialog's over-loading threshold field is right-justified, 64 px wide (0.9.13).
- The runner solves its **own DC load flow**, so the case only has to be loaded — not solved — and a
  prior `interpss_run_aclf` does not change the result. It is screening, not an AC assessment.
- **It screens the bridge's active net (0.9.16):** the working copy when one exists, otherwise the
  base case. A copy that carries a redispatch or an AC solve has different injections, so the same
  branch/outage reads differently there; the reply's `net` field (`copy` / `base`) and the card's
  `screened:` label say which. An OptAdj `Before` column is always measured on a fresh copy of the
  base, so reload before a CA when the two must be compared.
- **Overload detection compares post-contingency flow against a branch rating** (`LimMvaA`/
  `LimMvaB`/`LimMvaC`, selected by `ratingProvider`). A case whose branch table carries no ratings
  reports **0 overloads at any threshold** — the `ieee39.ieee` fixture is one until its
  `scripts/ieee39_limit_setup.gvy` rates it (34 lines @ 600 MVA, 12 transformers @ 800 MVA). With
  those ratings the same N-1 scan reports 20 overloads at 90 % under the default provider
  (`RATING_B`, which checks 690 MW against a 600 MVA line and 1080 MW against an 800 MVA
  transformer), 25 with `ratingProvider: 'RATING_A'` (600 / 800 MW) and 7 at
  `overloadThreshold: 100`.
- It **overwrites** `<stem>_DF_contingency.csv` and its run-summary sidecar; a NERC report built from
  the previous files becomes stale. Beside the violations-only CSV the runner writes
  `<stem>_DF_contingency_summary.json` (`schemaVersion`, `thresholdPct`, `contingencies`,
  `monitoredBranches`, `resultRows`) so a later report can distinguish a completed zero-overload
  scan from missing data and can state the real screened/monitored totals. Copied-case runs use the
  same `_copy` stem. The NERC report prefers this summary; older results without it are reported
  as present-but-unverified (or list their overload rows), not as “no contingency data”.
- Large cases take minutes (Texas 2K is ~3200 N-1 outages at 3220 monitored branches).
- The CSV columns are `BranchID, BranchName, BranchCode, IsXfmr, ContingencyName, OutageBranchId,
  OutageBranchName, BasecaseFlowMW, PostFlowMW, LineRatingMW, LoadingPercent` — one row per
  (monitored branch, contingency) pair above the threshold.

The card carries an **Explore result** row with a single **Contingency** button, paging the
contingency CSV through the same `interpss/readCsv` endpoint the tab's Contingency tab uses (100 rows
per page, next page auto-loaded on scroll). The table opens **sorted by `LoadingPercent`, worst first**, and any
column header is clickable to sort by it (a second click flips the direction) — `readCsv` sorts the
whole file before slicing a page, so the order holds across paging. It reuses the ACLF card's panel with one scope and no
**Report** button — generating the NERC TPL-001-5 report stays a separate step, since that report
needs the ACLF CSVs too.

## `interpss_case_optadj`

Generator redispatch for thermal limits (OptAdj): a DC-sensitivity (SSA) scan collects the branches
(or post-contingency pairs) above a **scan** threshold, a linear program moves the control
generators' active power so the monitored loadings stay under an **OptAdj** threshold, and the same
monitored set is re-evaluated after the adjustment. The method, its prerequisites and the core
regression anchors live in [gen_opt_adjustment.md](gen_opt_adjustment.md); this section is the
tool's contract.

| Argument | Default | Meaning |
| --- | --- | --- |
| `case` | tab selection | The case to run, resolved like every other tool (`data/…`, `wspace/data/…`, an absolute path under `/wspace/data/`, or a preset label) |
| `optAdjType` | `genAdjBaseCase` | `genAdjBaseCase` relieves pre-contingency (basecase) loading; `genAdjCA_N-1` relieves post-contingency loading for single branch outages; `genAdjBoth` scans both at one threshold and optimizes them together (`IEEE39_OptBoth_SsaResult_Sparse_Sample`) |
| `scanLoadingThreshold` | `50` / `80` | Candidate-collection percentage (`0 < t <= 1000`): 50 in the basecase mode, 80 in the N-1 **and combined** modes, when unset |
| `optAdjLoadingThreshold` | `100` | The percentage the optimizer enforces (`0 < t <= 1000`) |
| `contingencyFile` | all N-1 outages | `genAdjCA_N-1` / `genAdjBoth`: the contingency JSON, addressable exactly like the CA tool's `contingencyFile`. The basecase mode **rejects** it |
| `optAdjConfig` | — | The same keys as one object (partial; an unknown key is rejected with the list of known ones). The scalar arguments above win per key |
| `reload` | — | Not supported: OptAdj always runs on the working copy, and a reload replaces the base and clears that copy — reload, call `interpss_case_copy`, then run |
| `onCopy` | — | Accepted for compatibility only: OptAdj always runs on the working copy created by `interpss_case_copy` (which must exist), writing `<stem>_copy_DF_optadj_gen.csv` / `<stem>_copy_DF_optadj_branch.csv` under `result/copied` (one pair for every mode since 0.9.4). Passing `false` has no effect |
| `applyAndSolve` | `false` | Write the LP's per-generator `adjP` back onto the working copy as `genP + adjP`, then run an AC load flow on that copy into `result/copied`. Adds `aclfRan` / `aclfConverged` to the reply |

The run configuration resolves most-specific-first: `optAdjConfig` → the scalar file-key arguments →
the case folder's `config/opt_adj_run.json` → the built-in defaults. There is no filename
discovery (unlike CA): only the N-1 mode reads a contingency file, and it must be named. The file
carries **eight** keys: `scanLoadingThreshold`, `optAdjLoadingThreshold`, `contingencyMode`
(`all` \| `custom`), `contingencyFile`, `monitorMode` (`all` \| `custom`), `monitoredBranchFile`,
`sparseSenMatrix` (boolean, default `true` = sparse sensitivities; `false` selects the dense path)
and `threads` (`0` = one SSA worker per available processor). **1.2.1+** case files may also name
`optAdjType`; that is a Host-side mode, not one of the eight Java payload keys.

The monitor pair (`monitorMode` / `monitoredBranchFile`, 0.9.11) restricts **which branches the scan and the LP watch**: `all` keeps every branch in the case, `custom` names a monitored-branch JSON (wspace-relative, exactly the CA table's file) and only those branches become constraints and rows of the result pair. A `custom` mode with no readable file is refused, like the contingency pair. **The pair opens from the case's `ca_run.json`**: when `opt_adj_run.json` does not name it, the CA config's `monitorMode` / `monitoredBranchFile` are copied in, so a case that already screens a named branch set redispatches against that same set; an explicit value in `opt_adj_run.json` always wins, so `monitorMode: "all"` stays an opt-out.

`optAdjType` is **not** one of those keys — since 0.7.11 the mode travels as its own argument to the
bridge (the record itself now holds the eight file keys above, including the monitor pair from
0.9.11), so the payload the Host sends never contains the mode. The Host is the layer that decides
it: the tool argument wins, then an `optAdjType` named in `optAdjConfig` or in the case file
(0.7.4–0.7.10 files name it there), and when neither names one a contingency file means N-1 and
otherwise the basecase — the same inference the CLI makes, so a GUI-less run and a chat run of one
file agree.

**Mode-token compatibility.** The Java record renamed the N-1 token to `genAdjCA_N-1` in 0.7.8 (the
0.7.4–0.7.7 spelling was `genAdjCaN_1`). The bridge accepts only the canonical token, so every Host
half maps the retired spelling onto it wherever the mode is read — the argument, the `optAdjConfig`
object or the file — before the call: both spellings run the same N-1 mode (and since 0.9.4 write the same result pair).
The tool's own `optAdjType` argument advertises the canonical token only.

| Result file | Columns |
| --- | --- |
| `<stem>_copy_DF_optadj_gen.csv` | `genName,genP,adjP,limitMax,limitMin` — one row per generator the optimizer reported on, largest `adjP` first, in **MW** (the optimizer's own unit: a `[0, 7] pu` limit appears as `limitMax = 700`) |
| `<stem>_copy_DF_optadj_branch.csv` | `branchId,outageBranchId,loadingType,limitMW,baseFlowMW,loadingBeforePct,shiftedFlowMWAfter,loadingAfterPct` — one row per scanned entry, before **and** after; `outageBranchId` is empty for a basecase entry and names the outage for an N-1 pair, so a combined run carries both kinds of row |

**Always on the working copy.** OptAdj always drives `IpssAgentBridge.runOptAdjOnCopy*`, which
redispatches `aclfNetCopy` (`OptAdjRunner.runOnNet`) and writes the pair under `result/copied` with the
`<stem>_copy` stem, so the stored base case and its `result/` files are never touched. The working
copy must exist (`interpss_case_copy` first; the bridge answers `no working copy; run
interpss_case_copy first` otherwise). `onCopy` is accepted for compatibility and always true;
`reload` is refused with the reason (a reload replaces the base and clears the copy). There is no CLI
path — `IpssCmd optadj` parses the case in its own JVM and holds no working copy — so it needs the
in-process bridge.

**One result pair for every mode (0.9.4).** `genAdjBaseCase`, `genAdjCA_N-1` and `genAdjBoth` all write
`<stem>_DF_optadj_gen.csv` / `<stem>_DF_optadj_branch.csv`, so a file name says "this case's OptAdj
result" and nothing else. The trade-off is that the **last run of a case wins** — re-run the mode you
want to read before opening the tables. The mode stays visible in the rows (an empty `outageBranchId`
is a basecase entry, a named one an N-1 pair, a combined run carries both).

**Combined basecase + N-1 (0.9.1).** `optAdjType: "genAdjBoth"` is
`IEEE39_OptBoth_SsaResult_Sparse_Sample`: one `baseCaseScan` and one `contingencyScan` at the same
threshold (default **80 %** for both; the sample passes `OptAdjRunConfig(90.0, 100.0)` explicitly), merged with
`new SsaResultContainer(base, n1)` and optimized as a single constraint set by
`AclfNetContigencyOptimizer`, then re-checked per family (`calBaseCaseLoading` for the base entries,
`contingencyScan` for the outage pairs). Since **0.9.4** it writes the same unified
`_DF_optadj_*` pair as the other modes (the short-lived `_both` infix is retired). Pass
`scanLoadingThreshold` to widen the basecase side — the single value applies to both scans.

**Applying the redispatch (0.8.47).** The LP's `adjP` otherwise lives only in the two CSVs: the
runner reports the move and leaves the model's schedule alone. `applyAndSolve: true` closes that gap —
`OptAdjRunner.runOnNet(..., applyToNet)` sets each reported generator to `genP + adjP` (absolute, in pu
on the network's MVA base, reactive part untouched) and the bridge then runs `AclfRunner.runOnNet` on the
same working copy, so an adjusted operating point reaches the held model and every later tool. The ACLF
tables go to `result/copied/` with the `<stem>_copy` stem — `<stem>_copy_DF_bus/branch/gen/load.csv`
plus `<stem>_copy_network_info.txt` — alongside the OptAdj pair. It drives
`runOptAdjOnCopyAndSolve`, so a JAR that predates it is reported instead of silently skipping the half.

The result value carries the mode, both resolved thresholds, `contingencies`, `scanned` (candidate
entries), `overLimitBefore`/`overLimitAfter` (entries at or above the OptAdj threshold),
`controlGens`, `gensAdjusted`, the two file names and the runner's `OptAdjSummary` text. The card
renders that summary plus an **Explore results** row with a *Gen adjustments* and a *Branch loading*
table, paged through the same `interpss/readCsv` endpoint the tab uses and opened worst
`loadingAfterPct` first. Since **0.9.5** the Diagram tab pages the OptAdj **branch** table on
**CopiedCase** only and adds `OptAdj Basecase Loading(%)` / `OptAdj N-1 Loading(%)` from the row's
`loadingType` (**0.9.10+**; plain `OptAdj Loading(%)` if the column is missing).

Behaviour and caveats:

- **The run mutates the held model's generator P** (the DCLF model is redispatched), so a later
  `interpss_run_aclf`, `interpss_run_ca` or report sees the adjusted dispatch and a second
  `interpss_case_optadj` continues from it. Pass `reload: true` — or reload the case in the tab — to
  start from the case file again.
- **Two preconditions, both refused with the reason** rather than silently ignored: every active
  generator needs a **P gen limit** (the optimizer dereferences it without a null check) and every
  branch needs a **rating MVA 1** (the scan divides the flow by it, so an unrated branch would read
  as infinite loading). The IEEE 39 fixture carries neither, so apply its
  `scripts/ieee39_limit_setup.gvy` first through `interpss_run_gvy` (34 lines @ 600 MVA,
  12 transformers @ 800 MVA, plus the sample's P limits).
- The scan always measures loading against **rating MVA 1** (`getRatingMvaA`). `ratingProvider` is a
  CA knob and does not exist here — the file's ratings, not the provider, decide the loading.
- An empty scan (nothing above the scan threshold) writes both CSVs header-only, reports
  `gensAdjusted: 0` and does not call the optimizer.
- The post-opt re-check tracks **only the entries the scan found**; it does not discover new
  overloads elsewhere. OptAdj is a DCLF/LODF redispatch, not an AC OPF — confirm a stressed
  operating point with ACLF.
- Measured on that fixture in this workspace (0.7.4): basecase at 50 %/100 % → 20 candidates and
  2 → 2 entries at or above 100 %, peak loading **103.4 % → 100.0 %**, 3 of 10 control generators
  adjusted; N-1 at 90 %/100 % → 45 contingencies, 20 candidates, **7 → 4** entries, peak
  **138.8 % → 125.3 %**, 6 of 10 generators adjusted.

## `interpss_case_summary`

| | |
| --- | --- |
| Input | `{ scope?: 'net' \| 'bus' \| 'gen' \| 'load' \| 'branch', sortRule?: string, numRec?: number }` |
| Output | `{ ok, case, source, scope, converged?, buses?, branches?, generationMw?, loadMw?, maxMismatchP?, maxMismatchQ?, rows?, error? }` — `converged` on every scope; the other totals only with `scope: 'net'` |
| `presentationMeta` | `{ ok, case, scope, rowCount }` |
| Card key | `interpss_case_summary` (0.3.7+) |

A port of `IpssAgentBridge.summarize()`. It reads the **cached model**, so the case only has to be
loaded — not solved — and a base case reports base-case values. `scope` defaults to `net` (the
case-wide totals); the other scopes add `rows` ranked by the InterPSS adapter:

| `scope` | Ranked by | Order |
| --- | --- | --- |
| `net` (default) | — | no rows, just the totals |
| `bus` | voltage magnitude | lowest first, or highest when `sortRule` contains `"High"` |
| `gen` | generation | largest first |
| `load` | load | largest first |
| `branch` | from-side flow **magnitude** | largest first |

Row shape is uniform: `{ id, name, bus?, value, unit, mvar? }`, where `unit` is `pu` (bus),
`MW` (gen/load) or `MVA` (branch). `numRec` defaults to 10 and is capped at 100; rows whose ranked
quantity is missing are dropped rather than reported as 0.

Three deliberate differences from the raw RPC:

1. **The container is sliced, not forwarded.** The Java result container *always* carries every
   section — only the requested one is ranked and limited — so on a large case the bridge payload
   is large (megabytes for a 2K-bus case). The tool parses it, keeps `netResults` plus the
   requested section, and returns a bounded row list. `text` is a JSON string inside the JSON
   envelope, so this means a second parse inside the Host.
2. **An unknown `scope` is rejected.** The RPC's `switch` silently falls back to `net`, which
   truncates every section in *model order* — a "summary" that is not a ranking. The tool fails
   with `unknown scope "…"` instead.
3. **`net` returns no rows.** The RPC's `net` branch truncates each section to `numRec` in model
   order (Bus1…BusN); the tool uses `net` for the totals only.

No `interpss_case_summary` call has a card: the tool **returns** its totals or its `rows` — that is
what the agent builds the chat report from — and renders **nothing** in the conversation. The card
would only repeat the report, so 0.3.11 dropped it for the ranked scopes and 0.3.12 for `net` too
(0.3.9/0.3.10 had already removed its `case · scope · converged` preamble). `case`, `scope` and
`converged` stay in the tool result for the report.

Caveats worth knowing: branch ranking is by flow magnitude, **not** by rating loading, so it will
not reproduce a "highest-loaded branches" list — read the `Loading%` column from the result CSV for
that. `sortRule` is only read by the `bus` scope, and only as a substring test on `"High"`;
`gen`/`load`/`branch` ignore it. With nothing loaded, the tool reports
`no simulation case is loaded in the InterPSS bridge: call interpss_case_load first`.

## `interpss_run_gvy`

| | |
| --- | --- |
| Input | `{ script: string \| string[], case?: string, reload?: boolean, onCopy?: boolean }` — `script` is required: a `.gvy` selector, inline Groovy source (0.4.9+), or an array of those (0.4.11+, ≤ 20) |
| Output | `{ ok, case, source, format, script, reload?, onCopy?, elapsedMs?, returnValue?, returnType?, stdout?, line?, buses?, branches?, loadMw?, generationMw?, loadMwBefore?, generationMwBefore?, lfConverged?, scripts?, scriptCount?, applied?, failedScript?, steps?, error? }` — the `scripts`/`scriptCount`/`applied`/`failedScript`/`steps` group belongs to the array form (0.4.11+) |
| `presentationMeta` | `{ ok, case, source, script, onCopy }` |
| Card key | `interpss_run_gvy` (0.3.17+) |

Applies a Groovy script to the **live** `AclfNetwork` held in the bridge, using
the agent's own adapter `org.interpss.agent.script.gvy.AclfNetDshGvyScriptProcessor` (see
[groovy-script-adapter-architecture.md](groovy-script-adapter-architecture.md)): the network is bound
as `aclfnet` and a DC sensitivity analyser as `senAlgo`, `Complex` and the sensitivity types are
pre-imported, and property assignment maps to JavaBean setters (`bus.loadP = 0.18`,
`branch.status = false`, `load.loadCP = new Complex(p, q)`). The `Dsh` infix (0.4.10+) marks the
agent's processors apart from the older `org.interpss.script.gvy.*` classes that still ship inside
`ipss-runnable`.

**`onCopy: true`** applies the script to the working copy (`aclfNetCopy`, created by
`interpss_case_copy`) instead of the base/active model. The copy must exist for this case; the
call fails with “call `interpss_case_copy` first” otherwise. `onCopy` cannot be combined with
`reload: true` — a reload replaces the base and clears the copy, so reload, copy again, then
apply. Edits stay on the copy; the base model and its result files are untouched.

**Where the script comes from.** `script` carries the adapter's **two entry points** — a file
selector, or the source itself:

| `script` form | Resolves to |
| --- | --- |
| `ieee14_adjBus14.gvy` | `wspace/<case dir>/scripts/ieee14_adjBus14.gvy` |
| `data/ieee/Ieee14Bus/scripts/ieee14_adjBranch1_2.gvy` | that path, verbatim |
| an absolute path containing `/wspace/data/` | the same file, converted to the `data/…` form |
| `wspace/script/ieee14_adjBus14.gvy` | `wspace/script/ieee14_adjBus14.gvy` — the **workspace fixtures folder**, read by the Host and evaluated as source (0.4.12+) |
| an absolute path containing `/wspace/script/` | the same workspace file |
| `aclfnet.getBus('Bus14').getContributeLoad('Bus14-L1').loadCP = new Complex(0.50, 0.30)` | evaluated as inline Groovy — no file written (0.4.9+) |

The rule between them is the value's shape: a single bare word is a **file selector**, so
`ieee14_adjBus14.gvy` and a `data/…/scripts/x.gvy` path stay file names; anything carrying
**whitespace or statement punctuation** (`=`, `(`, `;`, braces, quotes, commas…) is **source** — which
covers both one-liners and multi-line scripts. A single token that names something else (`scripts/x.txt`)
stays a selector, so it keeps the actionable `unrecognized script selector` error rather than being
evaluated as Groovy.

**Several scripts in one call.** Pass an **array** (0.4.11+) and the tool applies every entry, in
order, to the same held model:

```
interpss_run_gvy({ script: ['mask_branch.gvy', "aclfnet.getBus('Bus14').loadP = 0.5", 'export.gvy'] })
```

- Every entry is classified and resolved **before the first one runs**, so a typo in the last selector
  fails the call without touching the model (`script 2 of 3 …`).
- `reload: true` re-parses the case **once**, before the first script; later scripts must see the
  earlier edits (that is the point of a sequence).
- The run **stops at the first failure** — earlier edits stay applied, like any failed script — and the
  result reports `applied` (how many ran), `failedScript`, `error` and `line`. Nothing is rolled back.
- The digest spans the whole run (`loadMwBefore` from the first script, `loadMw` from the last) and
  `steps` carries one entry per script: its `script` label, `elapsedMs`, `loadMw`/`loadMwBefore`
  delta, `returnValue`/`returnType` and any `stdout`.
- The card lists the steps, one per line, with each step's own delta and return value.
- Up to 20 scripts per call; a `.gvy` file and inline source mix freely in the array.

There are two script folders, and they differ in who opens the file. A **case script**
(`<case folder>/scripts/x.gvy`, or a bare `x.gvy`) is handed to the JVM as a path — the tool and the
Java side both refuse anything outside that folder, so a case script can never be shared silently. A
**workspace script** (`wspace/script/x.gvy`, 0.4.12+) is read by the **Host** and sent as source, which
is what makes one fixtures folder usable from every case; the JVM still opens nothing outside the case
folder, and the card names the workspace path (`script/x.gvy`) rather than `inline Groovy (N lines)`.

A file selector that leaves those folders, is not a `.gvy` file or contains a `..`
segment is rejected before the bridge is called, and a missing file fails with the names of the `.gvy`
files that *are* there; the Java side re-checks the same rule (`.gvy`, regular file, under
`<case folder>/scripts/`, ≤ 256 KB) so a direct bridge caller cannot bypass it. Inline source is
evaluated as given (`inline Groovy (N lines)` is what the result and the card call it) and is bounded
by the same 256 KB limit.

Both paths land in the same JVM call and the same digest: `IpssAgentBridge.runGvy` (a file, through
`GvyScriptRunner.runOnNet`) and `IpssAgentBridge.runGvySource` (source, through
`GvyScriptRunner.runSourceOnNet`) share the model load, the scalar-only result rendering and the
`{ ok, error, line }` failure shape.

**It queries as well as edits.** `senAlgo` (0.4.10+) is a `SenAnalysisAlgorithm` over the same live
network — `calBusSensitivity(SenAnalysisType.QVOLTAGE, fromBus, toBus)` for dV/dQ,
`calGenShiftFactor(injBusId, branch)` for a GSF, `addInjectBus` / `addWithdrawBus` +
`genTransferDistFactor(branch)` for weighted transfers — with its types pre-imported and its DC base
case built on demand (no ACLF *required*):

```
interpss_run_gvy({ script: "senAlgo.calBusSensitivity(SenAnalysisType.QVOLTAGE, 'Bus14', 'Bus14')" })
  Returned: 0.4436834940076393
```

The answer describes **the state the bridge holds**, so solve first when it must describe the solved
operating point: on `data/ieee/Ieee14Bus_LargeLoadQ/ieee14.ieee`, Bus14's self dV/dQ is `0.2558` pu/pu on
the freshly parsed case and `0.4437` pu/pu after `interpss_run_aclf` (V(Bus14) = 0.8714).

That case is the worked load-Q workflow — size from dV/dQ, solve, trim the reactive load with a fresh
parse, solve again: `ieee14_dvdq_Bus14_0p90to0p91.gvy` → `interpss_run_aclf` →
`ieee14_adjBus14Q_0p90to0p91.gvy` (`reload: true`) → `interpss_run_aclf`. It is written up in
[load-q-adjustment.md](load-q-adjustment.md) and the
[Loadflow Adjustment User Guide](user_guide/loadflow-adjustment-user-guide.md). The array form is for
edits that chain on the held model — `['mask_branch.gvy', "aclfnet.getBus('Bus14').loadP = 0.5"]` — not
for steps that each need their own solve, which keep an `interpss_run_aclf` between them as this
workflow does.

**What it returns.** The digest is measured around the evaluation, so a mutation-only script still
shows its effect: `loadMw` / `generationMw` after the run, `loadMwBefore` / `generationMwBefore`
before it, plus `buses`, `branches` and `lfConverged`. The script's last expression is reported as
`returnValue` **only when it is a scalar** (`String`, `Number`, `Boolean`, `Character`, `Complex`);
a model object is never serialized — its simple class name comes back as `returnType` instead. Extra
`println` output from the script is captured and returned as `stdout` (truncated at 8000 characters).

**Mutating semantics** (the whole point, and the main caveat):

- Edits happen **in place** on the held model and are **never rolled back**; a script that fails
  halfway keeps what it already changed, and the failure carries `line` — the line **in the script you
  passed**, since the adapter subtracts the `GVY_IMPORTS` block it prepends in front of it — so the
  caller can fix it.
- Running the same script twice applies it twice, unless it assigns absolute values. `reload: true`
  re-parses the case from disk before evaluating, which is the only reset.
- This tool **only edits**: solving stays with `interpss_run_aclf`, which the caller runs afterwards
  (the digest says `not solved` until then).
- `.gvy` files are executable code with full access to the bound model: only run scripts you trust.

Worked example — the shipped IEEE 14 fixtures:

```
interpss_run_gvy({ script: 'ieee14_adjBus14.gvy', case: 'IEEE 14-bus' })
  Model: 14 buses · 20 branches · load 259.00 → 262.10 MW (+3.10) · gen 272.35 → 272.35 MW · not solved

interpss_run_gvy({ script: "aclfnet.getBus('Bus14').getContributeLoad('Bus14-L1').loadCP = new Complex(0.50, 0.30)",
                   case: 'IEEE 14-bus', reload: true })
  Model: 14 buses · 20 branches · load 259.00 → 294.10 MW (+35.10) · gen 272.35 → 272.35 MW · not solved

interpss_run_aclf()          # solves the edited case and rewrites the result CSVs
```

## Ontology tab (1.1.1)

A third conversation view next to **Diagram** (slot `conversation.view`, id `ontology`,
order 3). It has three read-only panels:

- **Vocabulary browser** — the 27 concepts of the shipped vocabulary: the 10 network
  and result concepts (`StudyCase`, `Bus`, `Branch`, `Generator`, `Load`,
  `ContingencyResult`, `Sensitivity`, `Substation`, `NBNode`, `NBSwitch`) and 17 process
  concepts such as `WorkingCopy`, `RunConfig`, `OptAdjRun`, `ReactiveBalance`, and
  `Criterion`. Each shows its field types and meanings, with units in the descriptions.
  The Host serves it from `lib/ontology-vocabulary.js`, a static module generated
  from `docs/ontology/interpss-vocabulary.schema.json`; the tab prints the
  `vocabularyVersion` / `contractVersion` pins.
- **Query console** — pick one of the ten read-only tools
  (`ipss_onto_get_network_entity`, `…_neighborhood`, `…_contingency_context`,
  `…_voltage_context`, `…_sensitivity`, `…_redispatch_context`, `…_substation`,
  `…_study_context`, `…_aclf_context`, `…_optadj_result`), fill
  a form generated from that tool's own JSON Schema, and see the canonical JSON
  result. The form never asks for `case`: the tab always passes the case selected in
  the InterPSS tab (the same shared selection Diagram follows). **1.2.1+** adds a
  live-network entity-ID picker (`ontologyEntityIds` Host RPC, Groovy fallback) and
  the sensitivity type `PTDF` (contract v6). Each panel header
  carries a `▶` / `◀` toggle: a hidden panel collapses to its header and the other
  panel takes the width.
- **Process catalog** — eleven business processes from case setup to the batch
  workflow, each with its goal, prerequisites, ordered steps, outputs, and pitfalls.
  Every step names its tool or skill and whether it changes the model. Clicking a
  query step opens that query in the console, and clicking a concept opens it in the
  vocabulary browser. The catalog runs nothing. It ships as `lib/ontology-processes.js`,
  generated from `docs/ontology/interpss-processes.json` by
  `node scripts/sync-ontology-assets.mjs`.

Two Host RPCs back it. `ontologyManifest` returns the vocabulary, the process catalog, and each
`ipss_onto_get_*` tool's name, title, description and parameter schema — built from
`createChatToolDefinitions` (the same definitions the chat agent calls), so it cannot
drift. `runOntologyQuery({ tool, args, sessionId })` runs one of those ten tools
through its own handler and returns its value unchanged; any other tool name is
refused, and the tool's own validation, `errorCode` contract and read-only guarantee
apply. The manifest never starts the JVM; a query starts it through the tool's own
`caseInfo` path.

## MCP server (1.0.1)

The same study tools and ontology queries are served over the **Model Context Protocol** by
`interpss-mcp` (`lib/mcp.js`, bin `interpss-mcp`), a standalone stdio process
that needs no DeepSeek Harness around it. It is an alternative *surface* for the
tools, not a second implementation:

- **One source of truth.** `lib/mcp.js` calls `createChatToolDefinitions(ctx)`
  exported from `lib/index.js` — the exact array `apply()` registers — so each
  name, description and JSON Schema is declared once. The tool names are the
  eight `interpss_*` names above plus the ten `ipss_onto_get_*` queries
  (**18 tools**, contract v6).
- **A headless context.** `lib/headless.js` supplies the three services the tool
  bodies read (`fs`, `javaBridge`, `sandboxPolicy.workspaceRoot`); `shell`,
  `subprocess`, `sessions` and `agents` are absent because no tool needs them.
  `fs` is a node:fs shim that keeps the contract the Host's filesystem service
  has (stat → `undefined` when missing, listDir entries carry `target`).
- **Its own bridge.** The process owns a separate JVM and its own base/copy pair;
  `interpss_case_copy` and `onCopy` runs act on that state only, independent of
  the tab and the chat agent. The workspace is fixed at startup, so case
  resolution is: `case` argument → the last case this server loaded → none.
- **Results.** `content` carries the tool's own `output.render` text (the same
  line/table the chat card prints); `structuredContent` carries the canonical
  value; `isError: true` marks `{ok: false}` and thrown errors. Unknown tool names
  and unknown arguments (`additionalProperties: false`) are rejected before the
  tool runs, mirroring the registry's argument validation.
- **stdout is the protocol.** Diagnostics go to stderr, `console.log` is
  redirected, and the JVM boots with `-Dipss.log.console.threshold=off`
  (`IPSS_LOG_CONSOLE=off`) so log4j2 cannot write a frame; the file appender under
  `wspace/logs/` keeps every line. `scripts/test-interpss-mcp.mjs` asserts that
  every stdout line parses as JSON-RPC.

```sh
interpss-mcp --workspace /path/to/ipss-agent            # or IPSS_WORKSPACE
interpss-mcp --workspace … --jar /path/to/ipss-agent-cmd-1.0.0-uber.jar
interpss-mcp --workspace … --xmx 4g                     # or IPSS_XMX
```

The workspace must contain `wspace/` and a built uber JAR (the highest
`target/ipss-agent-cmd-*-uber.jar` wins, or `--jar` / `IPSS_UBER_JAR`). The
activation gate is unchanged: a workspace whose README first H1 is not `iPSS
Agent` still starts, and every tool returns that failure. Not implemented:
request cancellation, progress notifications, resources and prompts.

The guard is separate from the client guard because it packs and installs the
plugin in a temp directory first — that is the only way to catch a `files` entry
that drops `lib/mcp.js` or `lib/headless.js` from the tarball:

```sh
node scripts/test-interpss-mcp.mjs
```

## Tool cards

Cards are registered in the session-scoped `tool.call.toolview` slot, keyed by the wire
tool name:

```js
slots.inject('tool.call.toolview', () => slots.register(
  { name: 'tool.call.toolview', key: 'interpss_run_aclf' },
  (props) => React.createElement(AclfResultCard, { … }),
))
slots.inject('tool.call.toolview', () => slots.register(
  { name: 'tool.call.toolview', key: 'interpss_network_info' },
  (props) => React.createElement(NetworkInfoCard, { block: props && props.block }),
))
slots.inject('tool.call.toolview', () => slots.register(
  { name: 'tool.call.toolview', key: 'interpss_case_load' },
  (props) => React.createElement(CaseLoadCard, { block: props && props.block }),
))
slots.inject('tool.call.toolview', () => slots.register(
  { name: 'tool.call.toolview', key: 'interpss_case_copy' },
  (props) => React.createElement(CaseCopyCard, { block: props && props.block }),
))
slots.inject('tool.call.toolview', () => slots.register(
  { name: 'tool.call.toolview', key: 'interpss_case_summary' },
  (props) => React.createElement(CaseSummaryCard, { block: props && props.block }),
))
slots.inject('tool.call.toolview', () => slots.register(
  { name: 'tool.call.toolview', key: 'interpss_run_gvy' },
  (props) => React.createElement(RunGvyCard, { block: props && props.block }),
))
slots.inject('tool.call.toolview', () => slots.register(
  { name: 'tool.call.toolview', key: 'interpss_run_ca' },
  (props) => React.createElement(RunCaCard, { block: props && props.block }),
))
```

The short-result tools share one implementation: `toolTextCard(label)` returns a hook-free
component that renders the settled text directly (or a title line while running), and
`NetworkInfoCard` / `CaseLoadCard` / `CaseCopyCard` / `CaseSummaryCard` / `RunGvyCard` /
`RunCaCard` are that factory bound to their labels. Only the ACLF card needs hooks, because it
fetches rows.

`CaseSummaryRow` wraps `CaseSummaryCard` with one gate: **every settled, successful** summary block
returns `null`, so nothing is shown for any scope. Because a keyed `toolview` replaces the whole tool
row, that removes the row and the card together — the summary is invisible by design and the chat
report is the only place its numbers appear. A failed call always renders its error, and an unsettled
or metadata-less (replayed) block falls back to the text card instead of disappearing.

Two rules shape them:

1. **A registered key replaces the generic row.** The shipped `ToolRow` keeps a tool's output
   behind an expand toggle (`expanded` defaults to `false`), which is why
   `interpss_network_info` gained its own card in 0.3.4 and why `interpss_case_load` and
   `interpss_case_summary` have one — their summaries would otherwise be invisible in the
   conversation. Because the key is a
   replacement, a card that returned `null` would leave an **empty cell**; every card therefore
   renders in every state (running, error, or a replayed log with no usable metadata).
2. **Hooks stay stable across the running → settled transition.** The short cards are hook-free
   entirely; the ACLF card is a hook-free gate (`AclfResultCard`) that narrows the immutable
   block into plain props and hands them to a hook-using panel, so the hook order never depends
   on that transition.

`toolResultText()` joins **every** text block of a settled result. Requiring exactly one block
silently dropped the summary whenever the content layout differed.

### Result explorer (ACLF card, 0.3.2+)

The settled card shows an **Explore results** row with **Bus / Branch / Gen / Load**. Each
scope fetches 100 rows through the existing `interpss/readCsv` RPC — the same endpoint the
tab's explorer uses — and appends the next page automatically when the table is scrolled to
the bottom (the same 40 px threshold as the tab's `handleCsvScroll`; there is no *Load more*
control as of 0.3.5). A ref gates the in-flight fetch so a burst of scroll events cannot
request the same page twice.

### Report button (ACLF card, 0.3.3+)

Next to the scopes, **Report** generates the AC Loadflow Markdown report from the run's CSVs
and opens `wspace/<case dir>/result/AC_Loadflow_Report.md` in the harness file surface (via
the card's `openFile` prop). It passes `reportType: 'aclf'` explicitly, because the Host's
`runReport` otherwise auto-selects NERC when a `*_DF_contingency.csv` exists — the tab's own
Report button keeps that auto-selection.

## Relationship to the tab and the RPCs

| Capability | InterPSS tab | Chat tool | Underlying RPC / service |
| --- | --- | --- | --- |
| Load the selected case | Load button (always re-parses) | `interpss_case_load` (reuses when held) | `interpss/loadCase`, `javaBridge.caseInfo` |
| Copy base → working copy | — (the tab has no equivalent) | `interpss_case_copy` | `javaBridge.copyCase` |
| Show the case the bridge holds | Simu Case picker (mirrors it, 0.3.19) | — | `interpss/getBridgeCase` |
| Case totals / top-N ranking | — (the tab has no equivalent) | `interpss_case_summary` | `interpss/summarizeResult` |
| Network info | Network info panel | `interpss_network_info` | `interpss/getNetworkInfo`, `javaBridge.caseInfo` |
| Run ACLF | ACLF button | `interpss_run_aclf` | `interpss/runAclf` |
| Run DC contingency analysis | CA dialog (or bypassed) | `interpss_run_ca` (dialog-free) | `interpss/runCa`, `javaBridge.runContingency` |
| Apply a Groovy scenario edit / query | — (the tab has no script surface) | `interpss_run_gvy` (a file, inline source, or an array) | `interpss/runGvy`, `javaBridge.runGvy` / `runGvySource` (0.4.9+) |
| Browse results | Bus/Branch/Gen/Load tabs | card's Explore row | `interpss/readCsv` |
| Generate report | Report button | card's Report button | `interpss/runReport` |

The tools add **no** `/api` endpoint of their own. `METHODS` had gained only the CA-dialog methods
(`listCaFiles`, `getCaOptions`, `saveCaOptions`); 0.3.19 adds `getBridgeCase`, which the tab's picker
polls and no tool calls — 18 in total.
The one Host RPC signature that grew is `runReport`, which now accepts an optional
`reportType` (`aclf` | `nerc`) that takes precedence over the contingency-based auto rule.

The bridge's `lastLoadedAbs` mirrors `IpssAgentBridge.loadedInput` and is updated by
`loadCase`, `runAclf`, `runGvy` / `runGvySource` and `runContingency` — every JVM load goes through this module's
`javaBridge` provider, so the mirror cannot drift in practice. It backs the `bridge` source in
case resolution, `reused` in `caseInfo`, and (0.3.19) the `case` that `getBridgeCase` hands the
tab's picker.

## Related skills

| Skill | Use |
| --- | --- |
| `ipss-case-load` | Load a case into the bridge and report its counts (wraps `interpss_case_load`) |
| `ipss-case-info` | Report the current case's network info (wraps `interpss_network_info`) |
| `ipss-case-aclf` | Run ACLF for the current case (wraps `interpss_run_aclf`) |
| `ipss-adj-aclf-loadq` | Adjust bus load Q to bring a bus voltage into a target band — dV/dQ sizing, scripted edit, ACLF confirmation (guides `interpss_run_gvy` + `interpss_run_aclf`) |
| `ipss-case-summary` | Summarize the current case — totals or a top-N ranking (wraps `interpss_case_summary`) |
| `ipss-case-script` | Apply a scenario edit to the current case — `.gvy` scripts and/or inline Groovy, one call or a sequence (wraps `interpss_run_gvy`) |
| `ipss-case-ca` | DC contingency analysis for the current case, dialog-free (wraps `interpss_run_ca`) |
| `ipss-adj-optgenp` | Redispatch generation to relieve basecase or N-1 overloads on the current case (wraps `interpss_case_optadj`) |
| `ipss-case-diagram` | Draw the current case's one-line diagram — `.drawio` plus a PNG preview under the case's `diagram/` folder, in the template's style, from its ACLF result tables (`src/main/py/diagram/gen_oneline_diagram.py`) |
| `ipss-sim` | Full simulation and reporting workflow through the Java CLI (`IpssCmd`) |
| `nerc-report-html`, `nerc-report-slides` | Follow-on artifacts from a NERC report |

Canonical skill sources live in `.agents/skills/<name>/SKILL.md`. DSH discovers them as `/<name>`
when the session workspace is this repository, and `~/.dsh/skills/<name>/SKILL.md` (installed by
`SYNC_DSH_SKILLS=1 scripts/sync_ipss_skills.sh`) makes them available in every session; the same
script installs the Codex prompts under `~/.codex/prompts/`.

## Adding another tool

1. Define a factory in `interpss-persistent/lib/index.js` returning the definition
   (`name`, `description`, raw JSON Schema `parameters`, `output.schema`, `output.render`,
   optional `output.presentationMeta`, `execute`). Object nodes in `output.schema` must
   declare `additionalProperties` explicitly.
2. Reuse the shared helpers: `resolveToolCase()` for selection, `resolveWorkspaceRoot()`,
   `isIpssWorkspace()`, `casePartsOf()`, `resolveAclfConfigPath()`.
3. Add the factory to `chatToolDefs` in `apply()`.
4. Optionally register a card in `lib/client.js` under `tool.call.toolview` keyed by the new
   wire name — the key domain is open, so this is additive for your own tool.
5. Bump the package version, repack and reinstall — see
   [persistent-plugin-rebuild.md](persistent-plugin-rebuild.md).

Prefer returning a small `presentationMeta` (scalars and file names only, never rows or live
objects) so a card can render without re-deriving paths from the result text.

## Version history

| Version | Change |
| --- | --- |
| 0.3.0 | `interpss_network_info`; per-session tab-selection recording; `javaBridge.caseInfo` |
| 0.3.1 | `interpss_run_aclf`; shared `resolveToolCase` / `casePartsOf` / `resolveAclfConfigPath` |
| 0.3.2 | ACLF card with the Bus / Branch / Gen / Load explorer (`presentationMeta` + `tool.call.toolview`) |
| 0.3.3 | ACLF card **Report** button; explicit `reportType` on `runReport` |
| 0.3.4 | Network-info card (renders the summary instead of the generic expand toggle); multi-block-safe result text |
| 0.3.5 | Explorer pages auto-load on scroll, replacing the *Load more* control |
| 0.3.6 | `interpss_case_load` (explicit load step) + its card; shared `toolTextCard` for the two short-result cards |
| 0.3.7 | `interpss_case_summary` (port of `summarize()`) + its card: net totals, or a sliced top-N ranking |
| 0.3.8 | Summary totals belong to `scope: "net"`; ranked scopes carry only their rows (+`converged`) instead of repeating the totals on every card |
| 0.3.9 | A ranked summary card renders its table alone — the `case · scope · converged` header line and the blank line after it are gone |
| 0.3.10 | No summary card carries the `case · scope · converged` preamble any more: the `net` card is its two totals lines (the case identity stays in the tool result and the chat report) |
| 0.3.11 | A ranked summary call shows **no card**: its rows still reach the agent, but the card would only repeat the chat report's table, so the gate in `CaseSummaryRow` hides the row entirely |
| 0.3.12 | The `net` totals card goes the same way: no `interpss_case_summary` call renders anything (the chat report is the summary) |
| 0.3.17 | `interpss_run_gvy`: apply a Groovy `.gvy` script from the case folder's `scripts/` directory to the held case, with a before/after digest and captured script stdout (Java: `GvyScriptRunner` + `IpssAgentBridge.runGvy`, Groovy 4.0.x added to the uber JAR) |
| 0.3.18 | Every `case` / `script` selector also accepts the `wspace/data/…` (and `./wspace/data/…`) spelling a session shows, not just `data/…` |
| 0.3.19 | The tab's Simu Case picker mirrors the case the bridge holds (`interpss/getBridgeCase`, polled + on focus), and a tool that loads a case adopts it as the session's current case, so picker, selection and model agree |
| 0.3.20 | The bridge JVM starts with `-Xmx8g` instead of `-Xmx4g`, so the 78k-bus Eastern Interconnect case fits |
| 0.3.21 | The load card prints the tab's confirmation line, `✓ Loaded: N buses, M branches` (`✓ Already loaded: …` for a no-op) |
| 0.3.22 | `getBridgeCase` also carries the held case's bus/branch counts, so the tab prints its `✓ Loaded: N buses, M branches` indicator and refills the network-info panel for a load driven from chat |
| 0.3.23 | Switching between the Chat view and the InterPSS tab restores that indicator: the view's first poll re-shows `✓ Loaded: …` whenever the picker already points at the loaded case, instead of blanking on remount |
| 0.4.2 | The CA card gains an **Explore result → Contingency** row (the ACLF explorer panel parameterized: one scope, no Report button, its own labels) |
| 0.4.3 | Explorer tables sort: `readCsv` takes `sortColumn`/`sortDesc` and sorts the whole file before paging, headers are clickable with a ▲/▼ marker, and the CA table opens worst-`LoadingPercent`-first |
| 0.4.4 | The tab's result tables sort too: `renderCsvTable`/`renderBusTable` gain clickable headers (▲/▼) and the tab's **Contingency** table opens worst-`LoadingPercent`-first, paging and all |
| 0.4.5 | Version-only repack of the configuration relocation: `aclf_run.json` and `ca_run.json` move to `<case folder>/config/` (the project default stays `config/aclf_run.json`), and every tool/RPC/dialog path follows — `ProjectPaths`, `getAclfOptions`/`getCaOptions`/`saveCaOptions` and the tools' descriptions |
| 0.4.6 | A configurable **over loading threshold** replaces the fixed 90 % threshold: the CA dialog renders a numeric field (seeded from `getCaOptions`, validated before OK), `interpss_run_ca` accepts `overloadThreshold`, `config/ca_run.json` gains the key, and the value reaches the runner through `runContingency`/`resolveInputs`/`setOverloadThreshold` instead of a constant |
| 0.4.7 | Two CA-round-trip fixes: `saveCaOptions` persists `overloadThreshold` with the other four keys (0.4.6 dropped it, so a dialog run at 80 % reopened at 90 % and a later CLI/tool run used 90), and the tool merges its arguments **per key** over the resolved case config instead of replacing it — `interpss_run_ca(overloadThreshold: 80)` no longer discards the case's contingency/monitored-branch selection |
| 0.4.8 | The dialog field is labelled **Over Loading Threshold(%)** (it read *Violation Check Loading (%)* in 0.4.6/0.4.7), and its validation message follows: `over loading threshold must be a percentage between 0 and 1000` |
| 0.4.9 | `interpss_run_gvy`: `script` accepts the Groovy **source itself** as well as a `.gvy` selector (the adapter's inline entry point) — `GvyScriptRunner.runSourceOnNet`, `IpssAgentBridge.runGvySource`, and one `gvyThrough` shared with the file path; the rule is shape-based (a single bare word is a file name, whitespace or statement punctuation means source) |
| 0.4.10 | The Groovy adapter is the agent's own `org.interpss.agent.script.gvy` pair — `BaseDshGvyScriptProcessor` / `AclfNetDshGvyScriptProcessor` (the `Dsh` infix separates them from the older `org.interpss.script.gvy.*` classes still inside `ipss-runnable`) — and it also binds `senAlgo`, a `SenAnalysisAlgorithm` on the same live network, with `Complex`, `SenAnalysisType`, `ContingencyBranchOutageType` and `DclfAlgoObjectFactory` pre-imported, so a script can query dV/dQ, GSF and transfer factors without leaving Groovy; a failure now reports the line in the caller's own script (the prepended `GVY_IMPORTS` block is subtracted) |
| 0.4.11 | `interpss_run_gvy`: `script` also takes an **array**, applying several scripts (files and/or inline source, up to 20) in order on the held model — all entries resolve before the first runs, `reload` still re-parses once, the run stops at the first failure, and `steps`/`applied`/`failedScript` report what each script did; the single-script result and card are unchanged |
| 0.4.12 | `interpss_run_gvy` also accepts the workspace fixtures folder — `wspace/script/x.gvy` or `script/x.gvy` — read by the Host and evaluated as source (so the JVM still opens only case-folder files), and labels the step with that path; the batch card's per-step elapsed time shows its `ms` unit |
| 0.4.13 | Config writes from the ACLF / CA dialogs survive an app-hosted profile: `writeConfigText` keeps the fenced DSH `fs` service when it allows the write and, on `FS_SANDBOX_DENIED` for a path inside the resolved workspace, persists through the plugin's own `node:fs` |
| 0.4.14 | That fallback writes through the caller's absolute path string (the opaque `fs.resolve()` handle is not a `node:fs` path), so both dialogs save in the app-hosted profile |
| 0.5.0 | Version-only minor release rolling up 0.4.1–0.4.14: the dialog-free CA tool, the configurable **Over Loading Threshold(%)** with its `config/ca_run.json` round trip, the agent `*Dsh*` Groovy adapter with the `senAlgo` binding, and inline / array / workspace-`script/` Groovy runs — no behaviour change beyond 0.4.14 |
| 0.4.1 | `interpss_run_ca`: DC contingency analysis from chat with the CA dialog bypassed (explicit inputs → `ca_run.json` → case-folder discovery → N-1 defaults), plus its card and the `ipss-case-ca` skill |
| 0.4.0 | Version-only release: the first 0.4.x, carrying 0.3.17–0.3.23 unchanged (the `interpss_run_gvy` tool and its skill, the `ipss-case-load` skill, `wspace/…` selector spellings, the Simu Case picker + `✓ Loaded:` sync, `-Xmx8g`, and the load card's confirmation line) |
| 0.5.1 | The connection modal renders three full-precision columns to four decimals — `PFrom2To` and `QFrom2To` on the Branch tab (source columns 19/20) and `QGen` on the Gen tab (column 12): `renderConnTable` takes a per-source-column `decimals` map and routes those cells through the existing `formatValue`, so an already-short column stays exactly as the Host sent it |
| 0.6.0 / 0.6.1 | The tab's **Diagram** button: it lists the workspace's `.drawio` files over `listDrawioFiles` / `readDrawio` and renders the chosen one as inline SVG with a **Rendered / Source** toggle — no frames (the preview CSP forbids them) and no MCP call. `diagramXmlFrom` accepts plain XML and draw.io's `base64(raw-deflate(uri-encoded))`; `parseDrawioScene` resolves geometry down the parent chain and skips `group` containers. 0.6.0 shipped a render-time ordering defect (the focus effect above its own state) that blanked the whole tab — silent, since the failure is entirely client-side — and 0.6.1 moved the effect below the state it reads |
| 0.6.2 | Diagram **pan / zoom / fit**: the wheel zooms about the cursor (0.1x–12x), dragging pans, **Fit** returns to the scene viewBox, and the header shows the live percentage. The wheel listener is native and non-passive so `preventDefault` holds, and the cursor anchor is computed through the letterbox `xMidYMid meet` actually draws. The guard suite grows to 55 checks: §5 exercises the zoom/pan math, §7 asserts statically that no `useEffect` reads a binding declared below it, and §8 renders the modal *open* — nothing did before, so a reference error in the toolbar could ship |
| 0.6.3 | The dynamic and persistent plugins are put back **in sync**, and a guard keeps them there: the dynamic body had never received the sortable CSV headers (`csvHeaderCell` + the sort flow) or the CA **Over Loading Threshold(%)** field, and dynamic `client.js` lacked the 0.5.1 connection-table `decimals`. Both halves now carry both features — `applyCsvSort` byte-identical in both hosts, `readCsv` sorting the whole file before slicing a page, `overloadThreshold` validated and round-tripped through `config/ca_run.json`. `nextCsvSort` moved out of the persistent-only tool-card region into the shared body (hoisting had hidden that dependency), and the guard's §9 fails on any drift beyond the documented transport/timer swap. Chat tools stay persistent-only: the dynamic Host is an injected body with no imports, so it cannot carry `node:fs` helpers |
| 0.6.4 | Two Diagram-preview rendering defects. **Paint order**: the preview drew every edge and only then every vertex, so this diagram's `bg` cell — an opaque 900×760 white rectangle declared *before* the branches — covered all 27 of them and the preview showed a one-line diagram with no lines. `parseDrawioScene` now records each cell's document position and `DrawioDiagram` emits groups sorted by it, the way draw.io paints. The no-`strokeColor` fallback also moved from slate `#64748b` to mxGraph's default `#000000` (2 of the 27 edges name no stroke and were the only two in a different color). **Latent crash**: `from`/`to` were `const` yet reassigned for an edge that names no source/target cell, so any diagram with a free-floating edge threw `Assignment to constant variable` instead of rendering. Guard grows to 73 checks, asserting the page fill precedes every branch, the emitted order is non-decreasing document order, the stroke fallback, and the free-floating-edge path. The workspace diagram itself was corrected in the same pass: the transformer rings are now unfilled so both interlocking circles draw complete (the second ellipse's opaque white fill erased the first one's inner arc, leaving a broken open arc), and the 2 stray `xf10b → bg` edges that drew long diagonals across the drawing plus a spurious arrowhead are deleted — 25 edges, no arrowheads. Diagram-file changes are read from the workspace at preview time, so they need no plugin reinstall |
| 0.6.5 | The Diagram preview follows the **app theme**. A draw.io model carries its own palette and these diagrams are ink on paper, so the preview dropped a glaring white slab with black lines into the dark theme. `drawioThemeColor` now re-expresses the grayscale palette at paint time as theme tokens — paper → `--dsw-alias-bg-layer-1`, ink → `--dsw-alias-label-primary`, mid greys → `--dsw-alias-label-secondary` — and the pane's own background uses the paper token, so the letterbox padding matches. Tokens rather than a computed colour, so no theme detection, no `theme` service dependency, and an instant re-colour on a switch; only near-grayscale values are re-mapped, so a deliberately coloured element keeps its identity in either theme. The lightness extremes are tested before saturation because HSL saturation is ill-conditioned near black and white (`#111827`, draw.io's default text colour, computes as 39% "saturated" while reading as ink). Applied in `DrawioDiagram` rather than the parser, so the scene keeps the authored colours. Guard grows to 86 checks |
| 0.6.6 | Diagrams become **per case**. `listDrawioFiles` now takes the selected case and lists the `.drawio` files directly inside `<case folder>/diagram/` (workspace-relative, name-sorted), replacing the workspace-wide `scanDrawio` walk — that scanner and its skip-list/depth/count constants are deleted, and the guard asserts neither host still carries them. The tab's **Diagram** button is enabled only when that folder holds at least one `.drawio`: one answer from one fetch drives both the button's `disabled` state and the picker list, so the two cannot disagree, and a stale answer cannot land on a newer case selection. A case with **exactly one** diagram opens it directly and skips the picker (`drawioDirectPath`, a pure module-level helper); several open the picker, which re-reads the folder on open. An absent case or folder is an empty list rather than an error, since "this case has no diagram yet" is a state the tab renders. Guard grows to 96 checks |
| 0.6.7 | **Tooltips on the diagram's bus and branch elements**, matching the Bus connection diagram: hovering a bus bar (or its `Bus-N` label) shows `busTooltip(record)`, and hovering a branch line — either half of a transformer's two-edge chain, or the transformer symbol — shows `branchTooltip(row)`. Both builders are the connection diagram's own, so the wording cannot drift. The parser now keeps each edge's `id`/`source`/`target` and each vertex's `parent`, and `drawioBranchPairs` resolves every element to a `busa|busb` key once per scene (a transformer's two chained edges are paired through their group cell; the symbol's nodes take the same key). Because a branch is a 1.5px line, each interactive element also emits an invisible hit shape — a wide transparent twin polyline, or a rect padded 4 units — inside the SVG, so nothing is recomputed on zoom or pan. The branch table is indexed once per opened diagram from `<case>/result/<stem>_DF_branch.csv` (paged `readCsv`, an array per pair so parallel circuits all match) along with the canonical `BusN` spelling the Host matches on; bus records are fetched lazily per hovered bus through the existing `busConnections` and cached, which also warms the neighbours. No result table means the tooltip names the element and says `no result data — run ACLF` with no call at all; failures degrade silently rather than erroring the preview. No Host change, `METHODS` unchanged. Guard grows to 124 checks |
| 0.6.8 | **A Diagram tab.** The one-line diagram becomes its own conversation view — Chat · InterPSS · **Diagram** · Trajectory, registered `{ id: 'diagram', order: 2 }` beside the InterPSS tab — instead of a modal only reachable from that tab's action row. It draws the **selected case's** `diagram/*.drawio` full-size, so the InterPSS tab keeps owning "the current case": `onCaseChanged` publishes its selection to a module-level `selectedCaseInput`, the tab seeds from it on mount (a conversation view is mounted one at a time, so there is never a second mounted view to miss a change), and a one-shot `getBridgeCase` on mount adopts a case a chat tool loaded — no timer, and no second divergence between the dynamic and persistent bodies. `drawioTabChoice(files, remembered)` reopens the diagram the user last chose while it is still in the folder (the module-level `diagramChoice` survives the unmount a tab switch causes), else the first, and `null` for an empty folder, which the tab renders as "no diagram yet". Everything else is reused as-is — `diagramXmlFrom`, `parseDrawioScene`, `DrawioDiagram`, the pan/zoom math and both tooltip builders — with no new Host endpoint: `listDrawioFiles`, `readDrawio`, `checkResult` (the result dir the tooltips page `<stem>_DF_branch.csv` from) and `busConnections`. Guard grows to 148 checks: §12 renders the view idle, with no case, with no diagram, with a failed listing, with an open scene, with a tooltip on screen and in its Source view, and asserts the new effects are the ones §7 parses |
| 0.6.9 | The InterPSS tab's **Diagram** button is **removed**, with the modal it opened and the machinery behind it, so the preview has exactly one surface and the action row reads **ACLF · ⚙ · CA · Report**. `refreshCaseDiagrams`, the `drawio*` state (`drawioOpen` / `drawioFiles` / `drawioFilesError` / `drawioPath` / `drawioXml` / `drawioScene` / `drawioLoading` / `drawioError` / `drawioView` / `drawioRect` / `drawioDragging`), the picker and preview bodies, the four effects they drove (focus, branch-index, tip-drop, wheel) and the pure `drawioDirectPath` helper are deleted rather than left unreachable — a second, unmounted copy of the preview would drift from the tab's, and `readDrawio` now has exactly one caller. The renderer helpers and the tooltip builders stay, because the tab uses the same ones; `diagramSeq` and `diagramChoice` stay too, now owned by the tab. The workspace style reference also lost the last documented stray edge (`id="8"`, `xf10b -> bg`), so the reference and the 14-bus case diagram parse to the same 25 edges. Guard: §8 (which rendered the modal open) is retired — the section numbers are left unchanged, since the docs reference them by number — and §10 asserts the action row carries ACLF / CA / Report with no Diagram button, plus the absence of `drawioFiles` / `drawioOpen` / `drawioDirectPath`. 138 checks |
| 0.6.10 | The **Diagram tab's own heading and subtitle are removed** — the `<h2>Diagram</h2>` block and its `The one-line diagram of the case selected in the InterPSS tab.` line. The tab bar already names the view and the first row (`Simu Case <path>`) says what is drawn, so a title block only pushed the drawing down. The tab now renders `caseRow`, `toolbar`, `body`, `tipEl` and nothing above them; the root keeps its `padding: 20px / gap: 10px` layout. Guard §12 asserts the absence (no `h2`, no subtitle string) so the block cannot creep back, and its idle-render check now keys off the **Simu Case** row. 139 checks |
| 0.6.11 | The Diagram toolbar's **`Scroll to zoom · drag to pan` hint is removed**, so the row ends at **Fit** (`Rendered · Source · − · 100% · + · Fit`, with the diagram picker first when the case has several files). The gestures are discoverable without it, and the toolbar stays a row of controls rather than controls plus prose. Guard §12 asserts the string is absent from both the rendered tree and the body. 140 checks |
| 0.6.12 | **Edit the diagram in the local draw.io app.** A draw.io-marked button at the end of the Diagram tab's toolbar hands the open file to the desktop editor — the round trip the one-line diagram workflow already did from a shell (`open -a draw.io <file>`) is now one click from the picture. The browser cannot start a process, so this is a new Host endpoint, `openDrawio` (the 21st `METHODS` entry): the same workspace-relative path and validation as `readDrawio`, resolved to a host path with `fs.processPath`, then launched. The launch goes through the **`subprocess` service**, not `node:child_process`, because the dynamic half is an injected body with no imports; the shared launcher block is byte-identical in both hosts and tries `open -a draw.io <file>` → `open <file>` → `xdg-open <file>` (`cmd /c start "" <file>` on Windows), each rung resolving its executable *before* spawning so a missing command is a message rather than a spawn failure, and reporting every failure with that launcher's own stderr. `open` exits 0 once the OS holds the file, so the answer means "launched", not "saved". The button disables itself while the call is in flight and prints its outcome beside the toolbar (`Launched draw.io (open -a draw.io)`, or the Host's reason); the mark is drawn inline because the page CSP cannot be assumed and the tab works offline. Guard grows to 154 checks: §13 slices the launcher out of the host file and drives the whole ladder against a fake `subprocess` provider — argv, fall-through, no-spawn-when-unavailable, the stderr report and the Windows rung — and §12 clicks the button in a rendered tree to prove it reaches `openDrawio` with the diagram on screen. **This release changes the Host half, so it needs an app restart** (every 0.6.8–0.6.11 change was client-only) |
| 0.6.13 | The draw.io button **moves out of the toolbar into the tab's lower-right corner**: its own row below the drawing (`display: flex; justifyContent: flex-end`), with the launch outcome printing to its left. The toolbar is the view/zoom control row again — `Rendered · Source · − · 100% · + · Fit` — and the one control that leaves the app no longer sits among them. Client-only. Guard §12 stops looking for the button by presence alone: it walks the button's **ancestor chain** to require that right-aligned row, and asserts the toolbar row still ends at **Fit** and contains no draw.io button, so the placement cannot drift back. 156 checks |
| 0.6.14 | **The draw.io button is pinned where it can be seen.** 0.6.13 put it in the tab's lower-right corner as a row appended after the drawing, and with a 70vh canvas plus the tab's chrome that row landed **below the fold** — the button looked like it had disappeared. The row is now `position: sticky; bottom: 8px`, so it stays pinned to the bottom of the tab's scrollport (at the right edge) until its own place scrolls into view, and the canvas is a little shorter (`62vh`, minimum `300px`) so it is normally on screen before any scrolling. Because the pinned strip spans the canvas width, it is `pointerEvents: none` with `auto` on the button and the message, so a drag or a wheel over the strip still reaches the drawing, and the button carries a shadow so it reads as floating above it. Client-only. Guard §12 now asserts the sticky placement and that pointer-events split, not just the flex-end row. 157 checks |
| 0.6.15 | The draw.io button **moves to the upper-right corner**: the last child of the header row that names the case (`justifyContent: space-between` — `Simu Case <path>` on the left, the launch outcome and the button on the right). 0.6.12 put it at the end of the toolbar, among the view/zoom controls, and the two lower-right attempts (0.6.13's plain row below the drawing, 0.6.14's sticky strip over it) both cost something — a button below the fold, then a full-width floating strip that needed `pointerEvents` carve-outs and a shorter canvas to stay off the fold. The header needs none of that, so the canvas goes back to `70vh` (min `320px`) and the view carries no sticky element or pointer-events exception. Client-only. Guard §12 walks the button's ancestor chain to require the `space-between` top row with the edit controls as its **last** child, and asserts the retired workarounds are gone (no `position: sticky`, no `pointerEvents` on the button); §12's toolbar check still holds that row to `Rendered · Source · − · 100% · + · Fit`. 157 checks |
| 0.6.16 | **The draw.io desktop path becomes configuration instead of code.** The launcher ladder was macOS-shaped (`open -a draw.io`, then the generic handlers), which left a Windows or Linux install depending on a file association. `config/ipss_plugin_env.json` (new, project-level beside `aclf_run.json`) now carries an ordered `drawio.launchers` list — `exe`, `args`, an optional `label` and an optional `platform` tag (`darwin` / `win32` / `linux`, with `macos` / `windows` / `posix` accepted) — and the file being edited is appended to `args`. Entries for this machine's platform are tried first, then the untagged association fallbacks; an entry for another OS is skipped, and each entry still resolves its executable before spawning, so a missing path is a message rather than a failure. `process.platform` supplies the tag hint and is read defensively (the dynamic half imports nothing), and when it is unavailable every launcher is tried in file order. The list compiled into the plugin is exactly the shipped file's list, so deleting the file changes nothing, and a malformed list falls back to those defaults **with a warning** appended to the button's error instead of silently doing nothing. Ships defaults for all three platforms: `open -a draw.io` / `/Applications/draw.io.app` on macOS, `C:\Program Files\draw.io\draw.io.exe` / `cmd.exe /c start ""` on Windows, `drawio` / `/opt/drawio/drawio` / `xdg-open` on Linux. **Host change — needs an app restart.** Guard §13 grew from the ladder to the whole config contract (file matches the constants, per-OS ordering, alias spellings, fallback on a broken config, argv per platform). 168 checks |
| 0.6.17 | The Diagram toolbar's view toggle becomes the **single letters `R` and `S`** — `R · S · − · 100% · + · Fit` — because the spelled-out `Rendered` / `Source` took a third of a row that is otherwise the drawing's zoom controls. The meaning moves into the buttons' `title` and `aria-label` (`Rendered view` / `Source view — the raw draw.io XML`), so nothing is lost on hover and the accessible names stay words; the InterPSS report viewer keeps its full `Rendered` / `Source` labels, which is a different surface with room for them. `R` / `S` are also a touch narrower (`minWidth: 34px`, centred) to match the zoom buttons beside them. Client-only. Guard §12 finds the toolbar row by the new letter, asserts the long labels are gone **from that row only**, and asserts each letter still carries its tooltip and accessible name — a bare letter would otherwise pass a pixel-level review. 170 checks |
| 0.6.18 | **Out-of-band buses are painted red at render time.** A bus whose solved `VoltMag` is outside **[0.9, 1.1] pu** gets a red bar (`#CC0000` fill, `#7F0000` outline) and a red `Bus-N` label in the Diagram tab's inline SVG, and hovering it adds `⚠ |V| outside 0.9–1.1 pu` to the tooltip it already shows — colour alone is not accessible. **The `.drawio` file is never touched**: `DrawioDiagram` takes an optional `alert` map of lowercase `busN` ids and chooses the colours at paint time, the parsed scene keeps its authored grays, and with no `alert` prop the emitted tree is byte-identical to before (asserted). The data arrives over the existing `readCsv` (`_DF_bus.csv` was already whitelisted), paged with an early stop, with the columns located by **header name** — `VoltAng`/`NomVolt` sit right beside `VoltMag`, so a positional read would paint the wrong buses — and the band is checked strictly (`0.9`/`1.1` are in band; blank or non-numeric never flags). No new endpoint and no write path: the desktop app and the generator's PNG preview still show the authored file, which is the point. The label's white paper box stays white (it masks the wires) — both label spellings in the wild are covered, the generated `rounded=0;fillColor=#FFFFFF` rect and the older `text;` cell with `labelBackgroundColor`. Verified against real data: `Ieee14Bus_LargeLoadQ` → exactly Bus-14 (`0.8714`) red; `Ieee14Bus_LargeLoadQ2` → Bus-13/Bus-14; `Ieee118Bus` and `ieee39` → nothing. Client-only. Guard gains §14 (band rule, header-name lookup, scene-limited answers, painting on the real scene plus a synthetic generated-format label, red surviving the theme mapping) and the invariant the design exists for: the parsed scene is unchanged after an alerted render. 188 checks |
| 0.6.19 | **The size limits go up: 2000 → 20000 cells and 2 MiB → 5 MiB.** A 2000-bus case was unreachable for three independent reasons, so all three ceilings move together: the preview's `DRAWIO_MAX_CELLS` (client), the Host's `MAX_DRAWIO_BYTES` (both halves, checked before the read so an oversized file never reaches the RPC payload) and the generator's own self-check (`len(cells) > 20000`). Texas 2K — 2000 bars + 3220 branches + 861 transformer symbols — needs ~10671 cells and ~3 MB of XML, so it now fits all three. The preview is O(cells) React elements: 20000 is roomy without letting a pathological file lock the tab up. Guard gains §15, which pins all three values and exercises the boundary on both sides with a synthetic scene (exactly at the cap the parse gets past the size check; one cell over it fails with `20001 cells (limit 20000)`). Two older assertions became **fixture-relative** in the same pass, because a case diagram is a file the draw.io button invites you to edit: the group-origin check now reads the group's own `mxGeometry` from the file instead of hard-coding `462,306`, and the template comparison compares the drawing's inventory (ids, kinds, edges) rather than its coordinates — a local draw.io edit that nudged transformer group 3 to `x=503` failed both while breaking nothing the preview depends on. 193 checks |
| 0.6.20 | **The draw.io read cap is trimmed to 4 MiB** (`MAX_DRAWIO_BYTES = 4 * 1024 * 1024`, 4 194 304 bytes) in both hosts. 0.6.19 had raised it 2 -> 5 MiB; the largest drawing this workspace produces is the 2000-bus Texas 2K one-line diagram at 2.95 MiB, so 4 MiB keeps a comfortable margin while bounding the RPC payload. Checked **before** the read, so an oversized file never reaches the payload. This is a **Host** value: it takes effect on the next app start, which is also why a client-only refresh still reported the old `limit 2097152`. Host-only. Guard §15 pins the new number in both hosts, together with the 20000-cell preview cap and the generator's own self-check. 193 checks |
| 0.6.21 | **The Diagram tab's zoom readout becomes a picker.** The `100%` label between `−` and `+` is now a `select` (accessible name *Zoom level*) offering **25 / 50 / 75 / 100 / 125 / 150 / 200 / 300 / 400 %**; picking one zooms about the centre of the current view and is clamped by the same limits the wheel uses. A level reached with the wheel or a pinch is listed as an extra entry **and shown as the selection** — the screenshot behind this was at 745 %, and a picker that rounded to 400 % would be lying about the view; the old level stays one click away after picking a preset. `−`, `+` and `Fit` are unchanged, and the picker sits exactly between the two step buttons. Client-only (reload the page; no restart). Guard §12 gains five checks: the presets render, the list is the documented one, every preset round-trips through `drawioZoomPercent`, the control is a *Zoom level* select sitting between `−` and `+` with a handler that does not throw, and a wheel-zoomed (745 %) fixture is shown and offered back in order — three of those a stale screenshot would pass. 200 checks |
| 0.6.22 | **Fit moves into the zoom picker.** The standalone `Fit` button is gone; the picker's last entry is now `Fit`, and while the view is fitted the control reads `Fit` instead of claiming a percentage — so the toolbar row is `R · S · − · [level ▾] · +` and ends at `+`. The two are genuinely different views and both stay available: `Fit` shows the whole page from its origin, while picking `100 %` only rescales about the current centre (from a 300 % view of the top-left corner, `100 %` keeps that corner). `Fit` still clears the drag state. Client-only (reload the page). Guard §12 was re-pointed rather than extended: the row must end at `+` with no Fit button, the option list must be the presets plus `Fit` last, the fixture's fitted state must select `fit`, and the handler must route both a percentage and `fit`. 200 checks |
| 0.6.23 | **Search and Filter buttons in the Diagram toolbar.** Two icon buttons after the zoom controls, each opening a dialog with **OK** / **Cancel** (the fields are a draft; only OK applies, so Cancel cancels). *Search* takes a bus number, a `Bus-N` id, part of a case bus name, or an `A-B` pair, and repaints what it found in the search blue — bar, label text and branch — with a `N buses, M branches` count beside the buttons. *Filter* keeps one area and/or zone (lists read from the case's bus table, zones scoped to the chosen area) and/or only the buses outside 0.9–1.1 pu, hiding everything else **including its branches and transformer symbols**; the funnel stays lit while it is applied and the status text clears it. Both are paint-time overrides like the voltage alert: `hidden` skips a cell, `match` recolours one, and the `.drawio`, the parsed scene and the desktop app see neither. The bus table is fetched on demand, when a dialog opens — the drawing path never waits for it. Client-only (reload the page). Guard §16 is new: every edge must resolve to a bus pair through its transformer group's sibling ring (0 of 25 unresolved) or those branches could never be searched or filtered, plus the query forms, the name match, the `A-B` pair, the area/zone folds, the band filter, that a branch with a hidden end is hidden, and that hidden cells leave the tree while matched ones take the highlight. 226 checks |
| 0.6.24 | **The filter dialog's message follows the dialog, live.** Changing Area, Zone or the band checkbox now rewrites `Showing K of N buses (area 7 COAST, zone 1 BAY CITY).` immediately; before, the sentence was computed from the *applied* filter, so it kept reporting the previous criteria until OK — the screenshot that reported this had `7 COAST` / `1 BAY CITY` selected above a line still reading `area 1, zone 9`. Area and zone are named as the selects show them (numbers alone when the bus table has no name for them), and the toolbar status deliberately keeps the **applied** filter, so the drawing and the status only move on OK and Cancel still cancels. Client-only (reload the page). Guard §12 gains the regression test — a fixture with draft `area 2` over applied `area 1` must render `area 2 SOUTH` in the message while the toolbar still says `area 1` — and §16 pins the named sentence against the numeric toolbar label. 229 checks |
| 0.6.25 | **Branch search is written with an arrow, and the search help is about the case.** `1001->1002` finds the branches between two buses (`-`, `/` and the unicode arrow still work); the dialog's placeholder and help line are now built from the case in front of it — the bus count and range the diagram actually draws, a branch example from its own numbers, and a name from its own bus table, e.g. `14 buses here (Bus-1 to Bus-14). A number or id finds one bus, 1->2 the branches between two, and part of a name like "ODESSA" finds every bus whose name contains it.` When the case has no ACLF result table it says names cannot be searched instead of suggesting one. Client-only (reload the page). Guard §16 pins the arrow spellings (`1->2`, `1-2`, `1/2`, `1→2` all resolve to the same two buses) and the help for a case with names, a case without a table, and no scene at all; §12 renders the dialog's case-specific help. 235 checks |
| 0.6.26 | **One-line diagram config options: a gear dialog editing `config/net_diagram.json`.** The gear sits beside the draw.io button and opens a form for the file's seven settings — bus flag limits and colour, base-case branch flow percent and colour, contingency branch flow percent and colour — with **OK** / **Cancel**; the Host reads and writes the workspace-level file through two new RPCs (`getNetDiagramOptions` / `saveNetDiagramOptions`, 23 methods), sanitizes on save, merges over what is on disk so unknown keys survive, and a missing or unparseable file falls back to the built-in defaults instead of failing the diagram. The drawing then **honours those flags**: buses outside the band are painted `Bus_flag_color` (the bar and its label text — this replaces the hard-coded 0.9–1.1/red of 0.6.18), branch pairs whose highest `Loading%` reaches the base-case percent are painted its colour, and pairs whose worst contingency `LoadingPercent` reaches the contingency percent are painted theirs (a contingency flag outranks a base-case one; a search still outranks every flag). A **flags:** summary beside the toolbar counts each family and reopens the dialog. On Texas 2K that is 12 buses, 32 branch pairs ≥80 % and 8 contingency pairs ≥100 %. Flags stay a preview: no colour reaches the `.drawio`. Host + client, so the new RPCs need an app restart. Guard §17 is new — the shipped file, the client defaults and both hosts must agree on all seven keys, plus the sanitizer, the form validation, the name-based flow readers (parallel circuits take their highest loading) and the paint precedence, plus the flags summary — and §14/§16 were re-pointed from `alert`/`match` to the single `paint` map. 259 checks |
| 0.6.27 | **Every surface that quotes the voltage band reads it from `config/net_diagram.json`.** The Filter dialog's checkbox was the last literal: it said `Only buses with |V| outside 0.9–1.1 pu` no matter what the file said. One helper (`drawioBandText`, which sanitizes whatever it is handed) now spells the band for the checkbox, the filter's own live count (`Showing … (|V| outside 0.95–1.05 pu)`), the toolbar's filter label and the bus tooltip, so a band tuned in the gear dialog shows up everywhere at once — with this workspace's file that is `0.9–1.05 pu`. The guard's own invariant was corrected in the same pass: it had asserted the code's fallback constants *equal* the shipped file, which cannot hold once the file is tuned as intended; it now asserts that the fallback and the file carry the same seven keys, and that the file as written is already valid (the sanitizer changes nothing). Client-only (reload the page). 263 checks |
| 0.6.28 | **Birdseye view.** A thumbnail of the whole drawing sits in the canvas's bottom-right corner with the visible rectangle outlined on it, and **clicking or dragging inside it moves the view** — the answer to "where am I?" once you zoom past fit on a large case. It is not a second render of the diagram: `drawioBirdseyePaths` flattens the scene into **two** svg paths (all branches, all bars), so the 2000-bus Texas 2K scene costs 2 ms, 180 KB and 2 DOM elements instead of another ~10k elements, with `vectorEffect=non-scaling-stroke` keeping the strokes visible at thumbnail scale. `drawioBirdseyeRect` centres the same-size window and holds it inside the drawing (a window as large as the drawing cannot move), out-of-range fractions are clamped, and the thumbnail stops its own pointer events so dragging it never pans the canvas underneath. Client-only (reload the page). Guard §18 is new (path structure, the hop polylines, the empty scene, and the click geometry) and §12 renders the overlay. 275 checks |
| 0.6.29 | **The birdseye view gets a switch.** `config/net_diagram.json` carries one more setting, `Show_birdseye_view` (on by default), and the gear dialog shows it as a checkbox in a new *View* group — so the thumbnail can be turned off without a code change. The canvas does not render the overlay at all when it is off (nothing is hidden with CSS), the file's word spellings count for a hand edit (`"false"`, `0`), a switch is never a validation error, and a save from the dialog writes the key back — the Host preserves keys it does not know, so a running Host from before this release still round-trips it. Client behaviour, Host sanitizer: reload the page for the switch, restart for a fresh Host to validate it itself. Guard §17 covers the switch's defaulting and spellings and §12 renders the dialog's checkbox and the canvas with the setting off. 280 checks |
| 0.6.30 | **The branch tooltip shows its flow loadings.** Hovering a branch in the Diagram tab now ends with `Basecase Loading(%): 13.4%` (the branch table's own `Loading%`, i.e. `|flow| / LimMvaA` — the same field the base-case flags compare against, so tooltip and colour cannot disagree) and `Contingency Loading(%): 118%` **when available**: only the Diagram tab reads the CA result table (for the flags), and that table holds just the branches at or above the CA's `overloadThreshold` (90 % by default), so a lightly loaded branch simply has no contingency line. The connection diagram's tooltips are unchanged: they pass no contingency, and a row without a loading column gets neither line. Percentages are printed to one decimal with a pointless `.0` dropped (`59%`, `118.3%`). Client-only (reload the page). Guard §11 covers both lines, the formatting, either line on its own, and the no-column case. 285 checks |
| 0.6.31 | **The contingency data now actually reaches the tab — two bugs behind "no `Contingency Loading(%)`".** First, `checkResult`'s `files` list never named `<stem>_DF_contingency.csv`, and that list is the only way the tab discovers a result file, so the contingency table was never read: no contingency tooltip line and no blue flags, whatever the CA wrote or the threshold was set to. Both Hosts list it now (whether or not a CA has run — an absent file just means "no contingency data"). Second, the client's load maps were filtered by the **display** thresholds before the tooltip saw them, so a 70 % contingency was hidden whenever the contingency flag was 100 %; the maps now keep every row (max per bus pair) and the **paint and the status counts apply the thresholds**, which also means changing a threshold in the gear dialog repaints without re-reading the CSVs. With the regenerated Texas 2K table (329 branches ≥50 %) that is 110 branches with a worst contingency ≥70 % and 9 at ≥100 %. Host + client: **restart the app** for the file list. Guard pins both Hosts' `checkResult` list and the "available but not painted" rule. 287 checks |
| 0.6.32 | **The Filter dialog gains the two branch-loading criteria** (`Only branches with base-case loading ≥ …` and `… contingency loading ≥ …`, each labelled from `config/net_diagram.json`, so the dialog and the flag colours quote the same numbers). They are the "only" kind of criterion: branches below the threshold go, **and so do the buses that are not an end of a branch that stays** — otherwise ticking one would still draw every bus. Combinations narrow together (area 1 + base-case ≥70% = the overloaded branches inside area 1) and the sentence reports in **branches** when a flow criterion is active, naming both counts when buses were hidden too. The two boxes are offered but not tappable while their table is missing (`no branch table yet` / `no CA table yet`), instead of silently emptying the drawing. Cross-checked against the real Texas 2K data: the filter keeps **86 of 2678** branch pairs at ≥70% and **8** at ≥100% — exactly the counts the flags summary shows, because both read the same maps. The wording follows the mock's intent (`≥` rather than `outside`, which belongs to the voltage band). Client-only (reload the page). 295 checks |
| 0.6.33 | **Preview fidelity: the SVG now draws what the .drawio says.** Comparing the tab with the draw.io app exposed three misread style keys. **`rounded` was treated as a presence, not a value** — every workspace file writes `rounded=0`, so all 2,000 Texas 2K bars rendered as pills (`rx=8`, which SVG clamps to half the 6-unit width) where draw.io draws squares; the value is honoured now, and `rounded=1` rounds by draw.io's `min(w,h) * arcSize` (default 15 %) instead of a fixed 8. **`align`/`verticalAlign`/`spacing` were ignored** — labels were always centred, so Texas 2K's 7,540-wide title box drew its text at x≈3,810 instead of ≈42 (ieee39's title +220, ieee14's legend +(80,36)). **`labelBackgroundColor` was never read** — a `text` cell has no box of its own, so the labels in the five hand-laid diagrams lost the mask that keeps wires out of the glyphs. Guard §19 is new (a fixture for every honoured key plus the tracked reference diagrams), and the existing `rounded=0` fixture now asserts square. Client-only (reload the page). 309 checks |
| 0.6.34 | **The `R` / `S` view toggle is gone; the tab always draws the rendered scene.** The two letter buttons led the toolbar, and the Source view they switched to dumped the raw `.drawio` XML into a `<pre>`. The tab now has one view: the toolbar reads **− · [level ▾] · + · 🔍 · ▼** (plus the flags summary), the zoom/search/filter controls no longer gate on a view state, and the `view` state and its `view === 'source'` branch are deleted rather than left dangling. The raw XML is still read (it is what gets parsed) — it just has no surface. The InterPSS report view's own **Rendered** / **Source** buttons are a different control and stay. Client-only (reload the page). Guard: the toolbar row is now located by the Search button, the toggle check became a "no view control of any spelling, row starts at zoom-out" check, and the Source-view assertion became proof that the raw file is never shown. 308 checks |
| 0.6.35 | **A branch search may name its ends as ids — `Bus-1 -> Bus-2`.** The pair form accepted bare numbers only, so the spelling the drawing itself shows was the one spelling that failed: `Bus-1 -> Bus-2` fell through the pair rule (the `Bus-` prefix broke its `^(\d+)…(\d+)$` shape) and out of the id rule too (which matches a single bus), ending as `Nothing matches "Bus-1 -> Bus-2"`. Each end now takes an optional `bus` prefix, with its hyphen and all spacing optional, so `Bus-1 -> Bus-2`, `Bus-1->Bus-2`, `bus1 -> bus2`, `Bus-1/2` and a mixed `1 -> Bus-2` reach exactly the bars and branches `1->2` reaches; the separators are unchanged (`->`, `→`, `-`, `/`). The reply names the buses the way the drawing does — `3 branches between Bus-1 and Bus-2.` — whichever spelling was typed, and the dialog's case-specific placeholder and help now lead with the id form (`1, Bus-1, ODESSA, Bus-1 -> Bus-2`; `… a number or id finds one bus, 1->2 or Bus-1 -> Bus-2 the branches between two …`). Client-only (reload the page). Guard §16 pins ten id spellings, the id/number equivalence, the id-spelled reply and the no-branch message; §12 renders the case-specific placeholder and help. 310 checks |
| 0.6.36 | **The search highlight is green.** A matched bus or branch was painted the accent blue `#1F6FEB` — the colour of a link, and of the birdseye's viewport frame, so "what I found" and "where I am looking" were one colour. `DRAWIO_MATCH_FILL` is now `#2EA043`: a mid-luminance green that keeps the `Bus-N` label legible on the light **and** the dark canvas (plain `green` is too dark on the dark one, and it is the base-case flow flag's own default, which a search must outrank rather than match). The bus bar, its `Bus-N` text and the branch line (still thicker) all take it; the label's white mask still stays white. The birdseye frame deliberately did **not** follow — it is now its own constant, `DRAWIO_BIRDSEYE_FRAME`, and keeps the blue, because the frame answers "where am I looking", not "what did I find". Client-only (reload the page). Guard: §16 pins the highlight to the green and to a colour of its own, and §18 renders the frame to prove it wears the frame colour rather than the match colour. 312 checks |
| 0.6.37 | **A search brings what it selected to the middle of the view.** A match was painted green wherever it happened to be, which on a 118-bus (or Texas 2K) drawing can be off screen: found, counted and coloured, and the user still had to hunt for it. **OK** (or Enter) now centres the window on the hit. The window keeps its **size** — the zoom is the one the user chose, so only the position moves — and it is centred on the **union of the hit boxes**, so `Bus-1 -> Bus-2` frames between its two bars and a name that found several buses frames all of them (a matched node contributes its rectangle, a matched branch its polyline). The clamp the birdseye already uses keeps the window on the paper, so a hit near an edge is centred as far as the paper allows and is always inside the window. Three cases leave the view exactly where it was: a query that found nothing, no scene, and a **fitted** view (`rect === null`) — the whole drawing is on screen there, so a window equal to the page would move nothing and would only cost the picker its `Fit` entry. The recentre rides on the deliberate act and not on an effect keyed on the query: an effect would re-centre on every later render and undo the pan the moment the user looked elsewhere. Client-only (reload the page). Guard §16 pins the centring (Bus-5's bar+label box centres the window on `155,213` while it keeps its `235×200` size; the `1->2` pair on x `173` with its y clamped to the paper's top edge; nothing found, a null scene and Fit all unchanged) and that the call sits in `applySearch` and nowhere else. 316 checks |
| 0.7.0 | **The version line moves to 0.7.0 — no code change.** The plugin's version, its tarball (`deepseek-ai-dsh-interpss-0.7.0.tgz`) and the Desktop profile pin move together, and every Host and Client file is byte-identical to 0.6.37: the whole 0.6.34 → 0.6.37 body of work (the `R` / `S` toggle and its Source view removed, bus-id branch search, the green highlight, and the search centring) is unchanged. The bump exists so the next release starts a new minor line rather than a fourth patch on 0.6 — and a new `file:` version installs with a plain add, where a re-pack of the same version needs a profile relink that pnpm answers with `ambiguous-install`. Because no code moved, a running tab needs nothing: not a refresh, not a restart. 316 checks |
| 0.7.1 | **The Simu Case data-file-type choice gains BPA Dat (`.dat` / `.DAT`).** The Java half already parsed BPA (`NetworkLoader` → `BpaFileAdapter` → `BPADirectParser`, wired in 0.7.0's line), but the tab could not reach it: the format select offered `IEEE CDF` / `PSS/E RAW` only, and the Host's `CASE_PATH_RE`, `formatOfCasePath`, case stems and `listCases` scanner each hard-coded `.ieee` / `.raw`, so a `data/bpa/**/*.dat` path was rejected as `Invalid case path` before the bridge saw it. One client table now drives all four places that name a type — the `<option>` list, the picker row's `IEEE` / `PSSE` / `BPA` badge, the empty-picker sentence (the type's own label and extension: `No BPA Dat (.dat) files found under wspace/data.`) and the path placeholder, which follows the selection (`data/bpa/ieee9/IEEE9.dat` for BPA) — and the Host gained the same three: `CASE_FORMATS`, `normalizeCaseFormat` (a declared format wins, else the path decides) and `caseStem`. Every two-extension regex literal became one case-insensitive `CASE_PATH_RE` — so `IEEE90.DAT` is a case too — the scanner lists `.dat` as `bpa` in the allow-list, `checkResult` / `checkResultFiles` / `listDrawioFiles` / `runAclf` / `runCa` / `loadCase` / `runReport` / `runGvy` and `resolveCaseArgument` (`caseInfo`) all accept it, and the stem strips `.dat` exactly as the Java `ProjectPaths.stem` does, so the run still writes `IEEE9_network_info.txt` rather than `IEEE9.dat_network_info.txt` and the tab finds it. Both halves changed (Client + all three Host halves), so this one needs a page refresh **and** an app restart — the latter also retires a bridge JVM that may have loaded `NetworkLoader` before the BPA jar. Verified against the workspace's three BPA cases: `ieee9/IEEE9.dat` (9 buses / 9 branches) and `IEEE30/ieee30.dat` (30 buses / 43 branches) both parse and converge through the same `NetworkLoader` the bridge calls, and `IEEE90/IEEE90.DAT` parses to no network because its **bus names are GBK multi-byte**, which shifts the fixed-column cards (renaming them to ASCII at the same byte width loads the same 9-bus system and converges) — a data issue in that one file, not a picker one. Guard §20 is new (the three-row table and its labels in dropdown order, `.dat`/`.DAT` → `bpa` with the IEEE fallback, the stem for all four extensions, the BPA-loaded-by-a-tool picker row, the rendered `<select>` and its placeholder, and that all three host halves and both client copies carry the third type). 329 checks |

| 0.7.2 | **The CA dialog and `interpss_run_ca` drive the whole DC contingency solver, not just its threshold.** `ContingencyRunner` hands `ParallelDclfContingencyAnalyzer.executeContingencyAnalysis` a complete `DclfContingencyConfig` (ipss.core.lib 1.4.0 moved the analyzer *and* its config into `com.interpss.core.algo.dclf`), so the fifteen knobs that config carries are no longer the runner's private business: `CaRunConfig` gains them with loud validation, `ContingencyRunner.dclfConfig(config)` copies every one onto the solver (including the two whose library defaults it used to inherit), `IpssAgentBridge.runContingencyWithConfig(format, case, cont, monitor, resultsDir, stem, caConfigJson)` takes the payload, and `threads` replaces the hard-wired `availableProcessors()`. The CA dialog grows a **▸ Advanced solver settings** disclosure (loss inclusion, screening and its two cutoffs, solution method, KLU RHS batch size, shift-factor caching, islanding treatment, N-1 islanding replay, multi-outage replay and its reactance, turn-off-island-buses, auto line→transformer, rating provider, threads), `config/ca_run.json` grows from five keys to twenty, and `interpss_run_ca` accepts the same object as `caConfig` (partial, merged per key, an unknown key rejected with the list). Every default is the value the runner used before the panel existed, so an unopened panel and an omitted argument change nothing. **The overload check is a rating comparison**: the library's default provider is `RATING_B` (rating MVA 2 — 690 MVA on the IEEE 39 fixture, where `RATING_A`'s 600 MVA reports five more overloads), and a case whose branch tables carry no ratings reports 0 overloads at any threshold — which is why the docs now say so and that fixture needs its `scripts/ieee39_limit_setup.gvy` first. Java tests: `CaRunConfigTest` (defaults, round-trip, every rejection) and `ContingencyRunnerTest` (the mapping field by field); the whole suite is green. Host + Java changed, so an app restart is needed, not only a page refresh. Guard §21 is new (the 20-key/15-field agreement across Java, all three Host halves and the client, the enum lists, and the client form's defaults/validation/payload). 338 checks |

| 0.7.3 | **The plug-in's CA mirror is re-aligned with the refactored Java run configuration — no Host and no Client behaviour changes.** The backend moved `CaRunConfig` out of `org.interpss.agent.util` into a new `org.interpss.agent.runner.config` package (beside the new `OptAdjRunConfig`), so guard §21 no longer hard-codes the old path: it locates `CaRunConfig.java` under `src/main/java`, and a new first check pins the exact `runner/config` file and its `package` line — a future move is a named failure now, instead of an `ENOENT` that killed the whole guard before it could report anything (which is exactly what this refactor did to 0.7.2's guard). The rating caveats were re-measured too, against the current `ieee39_limit_setup.gvy` (34 lines @ 600 MVA, 12 transformers @ 800 MVA — it no longer rates all 46 branches at 600) and against the library's own accessors: `RATING_A` is `getRatingMvaA()` = rating MVA 1, while `RATING_B` — the engine's default, which `ratingProvider: 'default'` leaves in place — is `getRatingMvaB()` = rating MVA 2, falling back per branch type to rating MVA 1 × 1.15 (line) / × 1.35 (transformer) when MVA 2 is zero. This fixture leaves MVA 2 at zero, so the default check compares against 690 MW for a 600 MVA line and 1080 MW for an 800 MVA transformer. The counts are unchanged (20 overloads at 90 % by default, 25 under `RATING_A`, 7 at `overloadThreshold: 100`). OptAdj is deliberately **not** wired into the plug-in: `OptAdjRunConfig` (mode, scan and OptAdj thresholds) has no runner, no bridge method and no `opt_adj_run.json` yet — `docs/gen_opt_adjustment.md` says so. The Host's own `ratingProvider` text (the `DEFAULT_CA_CONFIG` comment in all three Host halves and the `caConfig` schema description of `interpss_run_ca`) was corrected to the measured rule, so a running app should be restarted for that description to come from the new bundle; the CA code path is untouched. 339 checks |
| 0.7.4 | **The plug-in gains the generator-redispatch tool — `interpss_case_optadj`.** The OptAdj workflow that [gen_opt_adjustment.md](gen_opt_adjustment.md) documents (SSA scan → linear-program redispatch → re-scan) is now reachable from chat. A new Java `OptAdjRunner` (`run`, `runOnNet`, `resolveInputs`) drives `AclfNetSsaHelper.baseCaseScan` / `contingencyScan` plus `AclfNetLoadFlowOptimizer` / `AclfNetContigencyOptimizer` and writes `<stem>_DF_optadj_gen.csv` (`genName, genP, adjP, limitMax, limitMin`, in MW — the optimizer's own unit) and `<stem>_DF_optadj_branch.csv` (`branchId, outageBranchId, limitMW, baseFlowMW, loadingBeforePct, shiftedFlowMWAfter, loadingAfterPct`, one row per scanned entry, before and after). `IpssAgentBridge.runOptAdjWithConfig(format, case, cont, resultsDir, stem, reload, json)` takes the payload — with a `reload` flag, because the run **redispatches the held model's generator P** — and `OptAdjRunConfig` grows from the doc's three fields to six: `contingencyMode`/`contingencyFile` (a `custom` N-1 input, the same JSON CA reads) and `threads` (`0` = one SSA worker per processor), with its validators shared with `CaRunConfig` so the two run configs cannot drift. `ProjectPaths.caseOptAdjRunConfig` gives it `config/opt_adj_run.json`, `ContingencyRunner`'s N-1 outage-list builder and its config-path resolution become package-visible for reuse, and `IpssCmd optadj` runs it from the CLI. The Host adds the tool (`case`, `optAdjType`, `scanLoadingThreshold`, `optAdjLoadingThreshold`, `contingencyFile`, `optAdjConfig`, `reload`), the `runOptAdj` RPC, the `runOptAdjWithConfig` provider method and a six-key `DEFAULT_OPTADJ_CONFIG` mirrored into all three Host halves; the persistent client adds a card whose **Explore results** row pages both CSVs (kinds `optadj_gen` / `optadj_branch`, opened worst `loadingAfterPct` first). Two preconditions are refused with the reason instead of being silently ignored: every active generator needs a **P gen limit** (the optimizer dereferences it without a null check) and every branch a **rating MVA 1** (the scan divides the flow by it, so an unrated branch reads as infinite loading) — the IEEE 39 fixture needs its `scripts/ieee39_limit_setup.gvy` first. An empty scan skips the optimizer and writes header-only CSVs. Measured on that fixture: basecase 50 %/100 % → 20 candidates, 2 → 2 entries at or above 100 %, peak **103.4 % → 100.0 %**, 3 of 10 control generators adjusted; N-1 90 %/100 % → 45 contingencies, 20 candidates, **7 → 4**, peak **138.8 % → 125.3 %**, 6 of 10 adjusted. Host + Java + Client changed, so the app needs a restart **and** the page a refresh. Guard §22 is new (the record's location/package, the six keys and the mode table in all three Host halves vs the Java defaults, the tool/RPC/card registration, the two CSV names across Java/Host/client, and the runner/bridge/config entry points). 345 checks |

| 0.7.5 | **The OptAdj N-1 run writes its own result pair.** `OptAdjRunner` now derives both CSV names from the run mode: the basecase keeps `<stem>_DF_optadj_gen.csv` / `<stem>_DF_optadj_branch.csv`, and `optAdjType: "genAdjCA_N-1"` writes `<stem>_DF_optadj_N1_gen.csv` / `<stem>_DF_optadj_N1_branch.csv`, so the two modes can share one `result/` folder instead of the second run silently overwriting the first. The bridge reply's `genFile`/`branchFile` already carried the runner's names, so the Host side is the mirror it keeps for the two paths that have no reply to read — the CLI fallback and a JAR that predates those keys — now one `optAdjResultNames(stem, optAdjType)` helper in all three Host halves. The client's card needed a real fix: its explorer resolved a kind to a file by a bare `_DF_<kind>.csv` suffix, so `optadj_gen` would have matched nothing against `_DF_optadj_N1_gen.csv` and the card would have rendered empty with no error; `kindFileSuffixes` now also matches the same suffix with the `N1` mode infix in front of the last segment. Guard §22 pins the rule in all three places and **runs** the extracted Host helper and client lookup for both modes (the N-1 kind must find its own file and not the other kind's). Java: `OptAdjRunnerTest` asserts an N-1 run writes the `_N1_` pair and does not write the basecase pair. The tool description, `IpssCmd.md`, both user guides, the architecture pipeline and `$ipss-adj-optgenp` name both pairs. Java changed, so restart the app. 347 checks |

| 0.7.6 | **The Diagram tab's branch tooltip shows the OptAdj loadings.** Each OptAdj run already writes a per-branch table; the tab now reads it and adds one line per mode under the plain loading it belongs to: `Basecase OptAdj Loading(%): 41.3%` from `result/<stem>_DF_optadj_branch.csv` and `Contingency OptAdj Loading(%): 88%` from the N-1 pair `result/<stem>_DF_optadj_N1_branch.csv` (0.7.5's mode-suffixed names), each read as `loadingAfterPct` — the loading the redispatch achieved — and each absent when its file is absent or does not list that branch, so a case with no OptAdj run is unchanged. The two tables are discovered the way the CA table is (0.6.31): `checkResult`'s file list names both in both Host halves, and the tab's paged `readCsv` maps them by the `branchId` bus pair, worst row first (one row per outage in the N-1 table). The pair parser and the max-per-pair map are now one shared `drawioPairLoads`, used by the CA table's `drawioContingencyLoads` and the new `drawioOptAdjLoads`, and `branchTooltip` takes `optAdjLoading` / `optAdjN1Loading` next to `contingencyLoading`; the InterPSS connection-diagram popup still passes none, exactly as in 0.6.30. Client + Host changed, so **restart the app and refresh the page**. Guard §11 covers the four lines' order, each OptAdj line on its own, the plain tooltip unchanged, `loadingAfterPct` (never `loadingBeforePct`) with the worst-outage max, and both Hosts' file lists. **Correction (0.7.7):** the lines could not actually appear in 0.7.6 — `readCsv`'s result-path allow-list below names only the five older families, so both OptAdj reads were rejected and the client, which treats a rejected table as "no data", left the lines off with no error; see the 0.7.7 row. 351 checks |

| 0.7.7 | **The Diagram tab's OptAdj tooltip lines actually work — `readCsv`'s family allow-list was the missing piece.** 0.7.6 added the two loading lines and listed both OptAdj tables in `checkResult`, but every read of them goes through the Host's `readCsv`, whose path gate is a family allow-list (`…/result/<stem>_DF_(bus|branch|gen|load|contingency)\.csv`). `_DF_optadj_branch.csv` and `_DF_optadj_N1_branch.csv` match none of those families, so the Host answered `Invalid result path`, the client's paged read took that as "no data" and left the maps null — the lines stayed empty with no error anywhere, and every other layer of the feature was correct, which is why the guard passed. All three Host halves now name both OptAdj families, and guard §11 **extracts that pattern from each half and runs it** over the seven result families the client looks up, plus a junk family and a `..` traversal that must still be rejected — so discovery (`checkResult`) and reading (`readCsv`) can no longer drift apart. Verified by running the shipped `readCsv` over this case's real tables: `ieee39_DF_optadj_branch.csv` → 20 rows, `ieee39_DF_optadj_N1_branch.csv` → 20 rows, `ieee39_DF_secret.csv` → still `Invalid result path`. Host only, so **restart the app** (the client half is unchanged from 0.7.6). 352 checks |
| 0.7.8 | **The OptAdj config follows the backend's sparse-sensitivity change.** The Java commit that added `OptAdjRunConfig.sparseSenMatrix` also renamed the N-1 mode token, and both move the Host: `DEFAULT_OPTADJ_CONFIG` gains `sparseSenMatrix` (boolean, default `true` — the sparse path `AclfNetLoadFlowOptimizer` / `AclfNetContigencyOptimizer` were constructed with before the knob, so an absent key changes no result), and the mode token becomes **`genAdjCA_N-1`** (`OptAdjRunConfig.GEN_ADJ_CA_N1`). The bridge accepts the canonical token only, so all three Host halves gained one `canonicalOptAdjType` mapping that folds the retired 0.7.4–0.7.7 spelling `genAdjCaN_1` onto it — a `config/opt_adj_run.json` or `optAdjConfig` object written against the older docs still runs, and both spellings yield the same `_DF_optadj_N1_` pair, while the tool's `optAdjType` argument advertises the canonical token. The same pass repaired the backend commit's own tests: `OptAdjRunConfigTest` (four stale payloads) and `IpssAgentBridgeTest` still asserted the old token, so `./mvnw test` was red, and `CliArgs`' usage line and the record's javadoc still spelled it; the record now has a test pinning that it **rejects** the retired token, which is what keeps the alias a Host concern. Host + Java changed, so the app needs a restart (the client half is unchanged). Guard §22 grew to eight checks: the seven-key table in all three halves, the Java record's token/defaults/`DEFAULT_SPARSE_SEN_MATRIX` against the Host's, both optimizers receiving `sparseSenMatrix`, the name rule still run per half — now composing each half's real `canonicalOptAdjType` — over the canonical **and** retired spelling, and the validator's normalization in every half. 354 checks |
| 0.7.9 | **Hotfix — 0.7.8's Host half did not parse, so no InterPSS tool ever registered.** The 0.7.8 pass that inserted the `sparseSenMatrix` block spliced it between `validateOptAdjConfig`'s `loading` helper and that function's `rawThreads` block but left the helper and its `scanLoadingThreshold` / `optAdjLoadingThreshold` loop in place below the new code, so `lib/index.js` declared `const loading` **twice in the same scope** and Node refused the module outright: `SyntaxError: Identifier 'loading' has already been declared`. A module that cannot be parsed never applies, so the Cordis loader mounted no `interpss` row, `ctx.get('tools')` was never consulted and all seven chat tools (`interpss_case_load`, `interpss_network_info`, `interpss_run_aclf`, `interpss_case_summary`, `interpss_run_gvy`, `interpss_run_ca`, `interpss_case_optadj`) were absent from the session — with **no diagnostic line**, because `diag()` is called from `apply()`, which never ran; a stale `$TMPDIR/dsh-interpss-diagnostic.log` is the signature (the troubleshooting table now says so). The fix deletes the duplicated helper and its loop — a pure duplicate, identical body and identical idempotent effect, so behaviour is unchanged — and `node --check`, a full Host-half import with the profile's dependencies and the client guard are all green again. The duplicated block was the **only** damage: no other construct in the packed file appears twice, and the 0.7.8 → 0.7.9 diff is exactly that deletion. Host only, so install the 0.7.9 tarball through the app's plugin manager and restart the app; the client half is unchanged |
| 0.7.10 | **Hotfix — the OptAdj card's *Gen adjustments* button always answered `Invalid result path`.** The card's two explorer kinds are `optadj_gen` and `optadj_branch`, each resolving to its basecase and `_N1_` table, but only the **branch** pair ever reached the two Host-side gates that stand between a card and a table: `readCsv`'s allow-list named `optadj_branch` / `optadj_N1_branch` and stopped there (0.7.7 taught it the branch families for the Diagram tab's tooltip, which is the only consumer that existed then), and `checkResult`'s discovery list named the same two files, so `_DF_optadj_gen.csv` / `_DF_optadj_N1_gen.csv` — the pair 0.7.4 introduced *for this card* — were neither listed nor readable. The visible symptom is the card's own error line, `Invalid result path: data/ieee/ieee39/result/ieee39_DF_optadj_N1_gen.csv`, while **Branch loading** next to it works. Both gates now carry all four OptAdj families in all three Host halves. The reason no check caught it: §11's family list — the names it runs each half's extracted pattern over — was `bus, branch, gen, load, contingency, optadj_branch, optadj_N1_branch`, i.e. exactly the families that already worked; it now includes the two OptAdj `gen` families, and a **new** check pins the other half of the contract, that every Host half's `checkResult` list names every OptAdj family its reader allows (discovery and reading can no longer drift apart — the same class of bug 0.7.6/0.7.7 fixed on the branch side). Host only, so reinstall the 0.7.10 tarball and restart the app; the client half is unchanged |
| 0.7.11 | **The OptAdj mode leaves the config file and becomes a call argument — the plugin follows, without losing file compatibility.** The backend dropped `optAdjType` from `OptAdjRunConfig` (six file keys now), added `parseType` / `isCaN1(String)` / `scanLoadingThresholdOrDefault(String)` and moved the mode into `OptAdjRunner.runOnNet` and `IpssAgentBridge.runOptAdjWithConfig` (`… reload, optAdjType, optAdjConfigJson`); the CLI **infers** it — a contingency path means N-1, otherwise basecase — and a leftover `optAdjType` in a file is ignored by Java. The Host therefore sends the mode as its own argument and its payload is exactly the six keys Java reads, checked by *running* the payload builder in all three halves. The Host keeps honoring an `optAdjType` in `optAdjConfig` or in `config/opt_adj_run.json` (0.7.4–0.7.10 files name it), canonicalising the retired `genAdjCaN_1` on the way, so an older file still runs as the N-1 scan it asks for; when neither the argument nor the config names a mode, the Host uses the CLI's own inference, so a chat run and a CLI run of one file agree. Precedence is argument → object/file → contingency inference → basecase. Host + Java changed (the client half did not), so **restart the app**. Guard §22 gains three checks (record/signature split, the six-key payload per half, the mode beside the payload plus the file/object read-back) and now runs a brace-matched body extractor, since the payload builder's `for` loop defeated the old non-greedy regex. 358 checks |
| 0.7.14 | **Optional generator / load symbols, driven by the equipment tables — and the preview learns draw.io's `triangle`.** The generator gains `--symbols none\|gen\|load\|both` (default `none`): a bus gets a generator symbol iff `result/<stem>_DF_gen.csv` has **a row** whose `BusID` is that bus, and a load symbol iff `_DF_load.csv` does. Status is row presence only — `InService` and the per-bus MW columns are deliberately ignored, so a 0-MW condenser still draws its circle (IEEE 14 has 5 generator buses, only 2 with P > 0) and an out-of-service unit still marks its bus. The generator hangs off the **left** edge of the bar, the load off the **right**. The body is a `style=group` cell around one vertex (`ggN`/`genN` `ellipse` labelled `~`, or `lgN`/`ldN` `shape=triangle;direction=south`), so draw.io moves it as one object like the transformer rings; the lead is a real EDGE `sgN` / `slN` -- `endArrow=none`, source the bus, target the symbol, with one waypoint for the load's lead-then-drop -- anchored at both ends exactly like a branch stub, so moving the bus OR the symbol keeps the connection (the earlier rect leads only touched the bar and left a gap). The load lead deliberately carries **no fixed entry point**: draw.io resolves a pinned entry against the triangle's *unrotated* box, which put the wire on the arrow's side and made the canvas and the SVG disagree; without one the edge attaches at the triangle's actual top-centre. That is 3 cells per symbol. Every part fits inside the existing 52×72 bus footprint (generator circle at 34 % of the bar height, load lead at 55 % with a 9 px drop and a narrow 6.5 x 13 arrow), so the layout, the page size and the no-overlap rule do not change, the leads are edges, so the self-check recognises them as symbol leads (excluded from the branch-pair rule) while still requiring `endArrow=none`, and the app preview's pair resolver leaves them unpaired too. The force path routes branches around them, the lattice path draws wires under them like under bars, and the legend adds a line only for a family actually drawn. `--check` validates a symbols file against the tables (missing/orphan symbols and missing leads fail, a symbol-less file still passes), any edge that is not a generated `eN`/`sgN`/`slN` id — or that connects no bus — now fails too (a stray edge saved from draw.io used to pass and made the editor and the tab show different diagrams), and the 20000-cell cap is checked **before** the layout, so a 78k-bus case is refused immediately. The tab needed one preview change: `shape=triangle` used to degrade to a black rectangle, so `parseDrawioScene` now yields a `triangle` node with a `direction` (default `east`) and `DrawioDiagram` draws it as a closed polygon. Client + repo tooling; the Host half is unchanged, so **restart the app** to load 0.7.14. Guard §19 gains the triangle parse/render/hover checks and §25 pins the generator contract (flag/default, equipment tables, group + lead EDGE + symbol cell ids/parents/styles, the lead's bus→symbol anchor, footprint fit, scoped ring count, shared cap, missing-table refusal, conditional legend). 406 checks |
| 0.7.15 | **The preview draws an edge whose end is a bare point.** draw.io lets one edge end stay on a cell while the other end is a free `sourcePoint`/`targetPoint` -- what you get when a stub is dragged off its ring, or an edge is relaid by hand. `parseDrawioScene` read those points only when the SOURCE was free, so a `source cell + targetPoint` edge was dropped: a hand-adjusted transformer then showed one stub in the Diagram tab while draw.io drew both. Each end is now resolved independently (cell exit/entry or box centre on one side, the bare point on the other), so the edge draws exactly as in the editor and still pairs as before (a free-end edge has at most one bus end, so it takes no branch key). Guard §3 gains a cell+targetPoint fixture. The guard's hand-laid checks now read the stable `wspace/template/oneline-diagram.drawio` instead of the per-case `ieee14-oneline.drawio`, which is a user-editable working file (it can carry the generated symbols, moved buses or detached stubs); the search-centering expectation follows the template's label geometry (135,210). Client-only; restart the app to load 0.7.15. 410 checks |
| 0.7.16 | **The diagram-config dialog joins the contingency dialog's settings family.** The gear dialog (bus/branch flag limits and colours, birdseye toggle) was the last surface on the compact shell: a 14 px title, 11 px secondary section headings and 12 px dim labels, next to the Run Contingency Analysis dialog's 16/600 title, 15/600 headings and 14 px primary labels. It now uses that same type scale and button weight (`cfgDialogShell`: 16 px title, 15 px/600 primary section headings, 14 px primary labels, 12 px hint and error lines, CA-style Cancel/OK with the brand-text OK, same overlay and rounding) while keeping its narrower 440 px column; Search and Filter intentionally keep the compact shell so the tab's two settings dialogs read as one family without resizing the pickers. Guard pins the scale (`cfgDialogShell` + the 15/600 and 14 px styles). Client-only; restart the app to load 0.7.16. The repo now ships only `interpss-persistent` (the tab source lives in its `src/client-body.js`; `interpss-dynamic` was removed), so the guard is 408 checks. |
| 0.7.17 | **One JVM per process, even across plugin reloads.** Re-installing or hot-swapping the plugin loads a second copy of `lib/index.js` in the same Node process while the first copy's java-bridge JVM is still alive; the new copy called `ensureJvm()` again, and the native layer refused with `Failed to create JavaVM: VM already created`, so the tab's Load (and every other bridge call) failed until the whole app restarted. The bridge promise and the java-bridge namespace now live on `globalThis` under a stable `Symbol.for('@deepseek-ai/dsh-interpss/bridge')`: a later module instance adopts the live bridge instead of starting a second JVM, and a genuinely orphaned VM reports a restart hint rather than the raw JNI error. Host-only; **one app restart is still needed** for the fix itself, because the process that hit the error was loaded before the shared state existed. Guard pins the symbol and the adoption path. 409 checks |
| 0.7.18 | **InterPSS Workspace card on the Start page.** The right sidebar's guide now lists **InterPSS Workspace** directly under Workspace files (`order: 20`). It is a page-type tab (`interpss-workspace`, id `@deepseek-ai/dsh-interpss/workspace`) contributed by the InterPSS client bundle: the body lists the session workspace's `wspace/` folder lazily through the `workspaceFiles` Remote, sorted directories-first, with per-directory loading/empty/error rows and a Refresh button; clicking a file opens the normal viewer through its `dsh-resource://file/session/<session>/wspace/<path>` address (the grammar is inlined in the bundle, so no util package is required). Nothing above `wspace` is reachable and the existing Workspace files card is untouched. Client-only; restart the app to load 0.7.18. Guard pins the tab kind/guide, the lazy list, the address builder, the service inject list and the manifest's client packages. 412 checks |
| 0.7.19 | **The InterPSS Workspace tab actually lists `wspace`.** The 0.7.18 body treated the generated Remote call as if it returned the listing itself, but `workspaceFiles.list` returns a `RemoteResult` (`{ok:true,value:{entries,truncated}}` or `{ok:false,error}`), so `entries` was always undefined and the new tab showed `empty` even with a full `wspace`. The body now unwraps `result.value` (and surfaces `result.error` on failure), and lists through the absolute session root `<cwd>/wspace` — the spelling the builtin files body has always used — instead of a relative path. Client-only; restart the app to load 0.7.19. 412 checks |
| 0.7.20 | **InterPSS Workspace browser polish.** The tab's root label is now **InterPSS Workspace** (the on-disk folder stays `wspace`); every entry whose name starts with `.` is hidden (`.DS_Store`, `.git`, …), and directories named `script`, `scripts` or `template` are hidden at every depth so the browser shows case data, results and diagrams rather than generator helpers. Filters run on every listing before the directories-first sort. Client-only; restart the app to load 0.7.20. 412 checks |
| 0.7.21 | **Folder rows in the InterPSS Workspace tab use a folder glyph.** The `\u25b8`/`\u25be` caret beside each directory is replaced by the outline folder icon (the same `WorkspaceFolderIcon` used by the Start card), and the name no longer carries a trailing slash: `data`, `bpa`, `ieee`, `pssse`. The icon and name are one button, so clicking either expands or collapses the folder; files keep the same icon column as a spacer. Client-only; restart the app to load 0.7.21. 412 checks |
| 0.7.22 | **The ACLF tab's log panel shows the JVM output.** The javaBridge provider already captured stdout/stderr around `runAclf`, but the Host service returned them as empty strings, so **Show log info** displayed `--- stdout ---` / `--- stderr ---` with nothing under them. The service now forwards `parsed.stdout` / `parsed.stderr` (AclfRunner's `Using config file: …` line and any log4j2/System.out output), and the panel renders them. Host-only; restart the app to load 0.7.22. 413 checks |
| 0.7.23 | **The CA result panel gets the ACLF log control.** The Host's `runCa` already returned `stdout`/`stderr` (captured around the bridge call by `withCaStdio`), but the tab rendered only the success line, so there was no way to see the runner's output. The CA panel now has **Show log info** / **Hide log info** under the success line, rendering the same `--- stdout ---` / `--- stderr ---` sections as the ACLF panel, and the panel resets closed on a new run or case change. Client-only; restart the app to load 0.7.23. 414 checks |
| 0.7.24 | **Build stamp on the CA success line.** Since the client bundle is only re-read on a page/app reload, a stale page made it impossible to tell whether the 0.7.23 **Show log info** control was live. The CA completion line now reads `✓ Contingency analysis complete · v0.7.24`; if the stamp is absent, the page is still running an older bundle and must be hard-reloaded or the app fully restarted. Confirm the stamp first, then the log control sits directly under it. Client-only. 414 checks |
| 0.7.25 | **The CA log control sits on the completion row.** The 0.7.23/0.7.24 button was a sibling under the success line; a user who saw the stamped line still reported no control (stale bundle or layout), so the completion line and **Show log info** are now one flex row: if `✓ Contingency analysis complete · v0.7.25` is visible, the button is in that same row. Expanded, it still renders the captured `--- stdout ---` / `--- stderr ---` sections. Client-only. 414 checks |
| 0.7.26 | **CA and ACLF log controls are separate and labelled.** After a CA run the result panel still showed the ACLF result block, whose unlabelled **Show log info** printed the ACLF log (`Using config file: …/aclf_run.json`) — exactly what a CA user should not see. The result panel now carries **Show CA log info** (when a CA result exists) and **Show ACLF log info** (when a load-flow result exists), each opening its own `--- stdout ---` / `--- stderr ---` block; the CA completion row keeps the same CA control. Client-only. 414 checks |
| 0.7.27 | **Log-toggle order.** In the result panel the **Show ACLF log info** control always sits on the left, with **Show CA log info** to its right (it was CA-first); with only one result present the single control takes that left position. Labels and per-run content are unchanged. Client-only; 414 checks |
| 0.7.28 | **Shorter log labels.** The result-panel controls are now **Show ACLF Log** (left) and **Show CA Log** (right), with **Hide ACLF Log** / **Hide CA Log** expanded; the CA completion row uses the same **Show CA Log** label. Behaviour is unchanged. Client-only; 414 checks |
| 0.8.0 | **Version bump to 0.8.0.** No behavior change beyond 0.7.28; the CA completion-row build stamp now reads `v0.8.0`, so a page still showing `v0.7.28` is on the previous bundle. 414 checks |
| 0.8.2 | **The InterPSS Workspace opens on the selected simulation case.** On mount (and after **Refresh**) the tab reads the shared `selectedCaseInput`, normalizes it to a `wspace`-relative path, expands and loads each ancestor folder, scrolls the case row into view and highlights it (hover background, brand text, semibold). Clicking another file still opens it without moving the highlight — the highlight is the current Simu Case. A case outside `wspace` or a missing file leaves the ancestors expanded with no highlight. 414 checks |
| 0.8.3 | **The explorer follows a live Simu Case change.** The shared `selectedCaseInput` is now published through a small `selectionListeners` set: `onCaseChanged` (InterPSS tab) and `adoptSelectedCase` call `publishSelection`, and the mounted Workspace tab subscribes, re-running the reveal/highlight immediately when the user picks another case. Opening the tab still reveals on mount and on **Refresh**. 414 checks |
| 0.8.4 | **A case switch resets the explorer.** Before revealing the newly selected Simu Case, the tab now collapses the tree back to `InterPSS Workspace/` and clears the previous expansion/highlight, then expands only the new case's ancestors and highlights it. A `revealSeq` guard drops an in-flight reveal when another selection arrives. **Refresh** uses the same reset. 414 checks |
| 0.8.5 | **More room in the one-line diagram options dialog.** Padding 18 → 22 px, dialog/section gaps 12 → 16/10 px, field rows get 2 px vertical padding, and each section's fields sit behind a 1 px left rule with 16 px indentation (matching the spaced layout). Footer separation 12 → 16 px. 414 checks |
| 0.8.6 | **More room in the Run Contingency Analysis dialog.** Padding 18 → 22 px; header/threshold/case spacing 10/12 → 14/16 px; the advanced solver grid sits behind a 1 px left rule with 16 px indentation and 10×14 px gaps; section titles get 8 px separation; footer 16/12 → 20/16 px. 415 checks |
| 0.8.7 | **Run CA dialog reordered.** The Case line now sits under the threshold, above the branch definitions; each branch section's radios and count message sit behind the same 1 px left rule with 16 px indentation; **Advanced solver settings** moves below the two sections, just above the footer. Divider 18 px, warning spacing 12 px. 415 checks |
| 0.8.8 | **ipss_runnable.jar refreshed (plugin core 1.4.7 / ipss.core.lib 1.4.9).** `DclfContingencyConfig` dropped `dclfScreening`/`dcLoadingCutoff`/`dcFlowChangeCutoff` (still read from legacy `ca_run.json`, never applied) and gained `woodburyMonitorBatchSize`. `CaRunConfig` carries the new key, `ContingencyRunner` copies it, and the CA dialog/tool/host offer it while the three retired knobs leave the dialog and `caConfig`. JKLU 2.0.2 is the only new transitive and was already bundled. Java tests cover the new knob and legacy keys. 415 checks |
| 0.8.9 | **Bigger CA disclosure glyph.** The **▸ / ▾** on the Run CA dialog's **Advanced solver settings** button is now its own 16 px span (line-height 1) with a 6 px gap, instead of a 12 px text prefix, so the control reads clearly at the button's normal size. Client-only; 415 checks |
| 0.8.10 | **One type scale for the three run dialogs.** Run AC Loadflow now states its 16 px title; the Run CA and One-line diagram dialogs drop to the same scale — 13 px/600 section titles, 12 px field/radio labels, 11 px hints — instead of 15/14/12. Layout, colours and behaviour are unchanged. Client-only; 415 checks |
| 0.8.11 | **Report button on the CA result card.** The CA card's explorer row now carries **Report** immediately after **Contingency**. It calls the same `runReport` endpoint as the ACLF card but with `reportType: 'nerc'`, writes/opens `NERC_TPL_001_5_Report.md` under the case's `result/`, and labels the control `NERC TPL-001-5`. The `ipss-case-ca` skill documents the button. Client-only; 416 checks |
| 0.8.12 | **Report failure names the right report.** The shared result panel's error line now uses the card's report name (`NERC TPL-001-5 report failed: …` on the CA card, `AC Loadflow report failed: …` on the ACLF card) instead of always saying AC Loadflow. 416 checks |
| 0.8.13 | **Clean CA completion row.** Removed the `· v0.8.12` build stamp and the duplicate **Show CA Log** button from the `✓ Contingency analysis complete` line. The result panel keeps its **Show CA Log** control (beside **Show ACLF Log**), so the CA stdout/stderr is still reachable when the result panel is present. 416 checks |
| 0.8.14 | **Right-click actions in the InterPSS Workspace.** Right-clicking a row (or the empty tree) opens **Copy**, **New Folder** and **Paste Item**. Copy remembers one workspace-relative item; New Folder prompts for a name and creates it in the target folder; Paste Item copies the remembered item there (no overwrite). Two new Host RPCs, `createWorkspaceFolder` and `copyWorkspaceItem`, validate that every source/destination is a real path under `wspace`, reject symlinks and self-copies, and use `mkdir`/`cp`. 417 checks |
| 0.8.15 | **Fix the workspace context-menu 404.** `createWorkspaceFolder` / `copyWorkspaceItem` were added to the service class but not to the `METHODS` list that builds the Typert descriptors, so the client got `HTTP 404` for `/api/interpss/copyWorkspaceItem` (and would for New Folder too). Both are now declared, which exposes the RPCs the menu calls. Host-only; 417 checks |
| 0.8.16 | **Workspace menu order + Delete.** The right-click menu is now **New Folder**, **Paste Item**, separator, **Copy**, **Delete**. Delete asks for confirmation (naming the item and noting a folder's contents), then calls the new `deleteWorkspaceItem` RPC; like the other mutations it accepts only a real path under `wspace`, refuses the root, and removes files or folders recursively. 417 checks |
| 0.8.17 | **Workspace menu matches the sketch.** **New Folder**, separator, **Copy**, **Paste** (renamed from Paste Item), **Delete**. Behaviour is unchanged; only the order and the label. 417 checks |
| 0.8.18 | **Add File in the workspace menu.** **New Folder**, **Add File**, separator, **Copy**, **Paste**, **Delete**. Add File opens the browser file picker and copies the chosen file into the target folder via the new `uploadWorkspaceFile` RPC (base64 payload, 16 MB cap, no overwrite; the file lands in the right-clicked folder or a file row's parent). Errors show under the tab header. 417 checks |
| 0.8.19 | **New Folder / Add File require a folder.** Right-clicking a file row keeps Copy, Paste (its parent), and Delete, but greys out **New Folder** and **Add File** with the tooltip “Select a folder first”; right-clicking a folder or the empty tree area keeps them enabled. 417 checks |
| 0.8.20 | **Rename in the workspace menu.** **New Folder**, **Add File**, **Rename**, separator, **Copy**, **Paste**, **Delete**. Rename prompts for a new name, calls the new `renameWorkspaceItem` RPC (same real-path guard, refuses the root, symlinks and overwrite), and reloads the parent; a renamed Simu Case keeps its highlight at the new path. 417 checks |
| 0.8.21 | **NR Config label.** The ACLF options row **Optimize Algorithm** is now **Non-Divergent Opt Algo**; the field, options and saved key are unchanged. 417 checks |
| 0.8.22 | **Embedded bridge log goes to `wspace/logs/`.** The JVM is created with `-Dipss.log.file=<workspace>/wspace/logs/ipss.agent.log` (directory created first), so the app's log4j2 RollingFile sits beside the case data instead of in the dsh process cwd. CLI runs keep the relative default. Host-only; restart the app. 418 checks |
| 0.8.23 | **First bridge call keeps the wspace log.** `summarizeResult` / `getNetworkInfo` now pass the session workspace root into the bridge provider (`summarize(scope, sortRule, numRec, root)`, `networkInfo(root)`) instead of booting with `rootFor('')`, so a network-info/summary call before any case load still creates the JVM with `-Dipss.log.file=<workspace>/wspace/logs/ipss.agent.log`. The diagnostic log now records JVM **boot** (root + log target) or **adoption** of a live JVM. 418 checks |
| 0.8.24 | **JVM boot-order bug: `-Xmx8g` / `-Dipss.log.file` were dropped.** java-bridge's `appendClasspath()` calls `ensureJvm()` itself, so the plugin's old order (append classpath, then `ensureJvm({opts})`) created the VM with **default options**; every `-D` and the heap flag were silently ignored. The plugin now boots with `ensureJvm({opts: ['-Xmx8g', '-Dipss.log.file=…/wspace/logs/ipss.agent.log']})` **first**, then appends the uber JAR. Restart to create a new JVM. 418 checks |
| 0.8.25 | **Show case `scripts/` folders.** The workspace tree now hides only `script` and `template` (the generator helpers); a case folder's own `scripts/` directory — e.g. `data/ieee/ieee39/scripts` — is listed when it exists. Dotfiles stay hidden. 418 checks |
| 0.8.26 | **Saving options into a case folder without `config/`.** A copied case such as `Ieee14Bus_issue` had no `config/` directory; `writeConfigText` called `fs.writeText` directly, which reported a sandbox denial, then the node:fs fallback failed with `ENOENT`. The helper now creates the target's parent directory first (`mkdirSync(dirname(...), {recursive:true})`), so saving `aclf_run.json` / `ca_run.json` / `net_diagram.json` works for any writable case folder. 418 checks |
| 0.8.27 | **Diagram bus tooltip shows Gen/Load as complex pu.** The final tooltip lines are now `Gen (pu): 0.00 + j0.00` and `Load (pu): 0.00 + j0.00` (2 dp, ` - j` for negative Q) instead of separate Total Gen P/Q. `busConnections` sums `PLoadTotal`/`QLoadTotal` from the load table into `totalLoadP/totalLoadQ` on each bus record; missing values render zeros. 419 checks |
| 0.8.28 | **Bus tooltip drops the load-detail block.** Removed `Bus LoadCode:`, `Number of loads:` and `Load ID:` from the hover text; the load is represented by the new `Load (pu): P + jQ` line. Generator details (code/count/IDs) stay. 419 checks |
| 0.8.29 | **Bus tooltip detail balance.** Restored `Bus GenCode` / `Number of generators` and `Bus LoadCode` / `Number of loads`; only `Gen ID` and `Load ID` stay removed. The `Gen (pu)` / `Load (pu)` summary lines are unchanged. 419 checks |
| 0.8.30 | **`interpss_case_copy` (copy-and-switch).** `SimuModelRepository` gains a working-copy slot (`copyAclfNetBase` / `getAclfNetCopy`, cleared whenever the base is replaced). `IpssAgentBridge.copyCase()` deep-copies the held base via `jsonCopy`; summarize / network info / ACLF / CA / Groovy / OptAdj then prefer that copy until `loadCase` or `reload: true` clears it. The Host registers `interpss_case_copy` (with a short text card) and exposes `javaBridge.copyCase`. Call again to refresh the copy from the pristine base. |
| 0.8.31 | **Network info shows the case name.** `IpssNetworkInfo.format` writes `Case name: <AclfNetwork.getName()>` between the section header and `Number of Active Buses`, so the network-info card and the `_network_info.txt` files name the model (e.g. `IEEECDF Loadflow Case`). Report parsing ignores the extra line. Java + uber JAR rebuilt. 419 checks |
| 0.8.32 | **`interpss_run_aclf({ onCopy: true })`.** Solves the working copy (`aclfNetCopy`) with the new bridge entry point `runAclfOnCopy`, writing `<case dir>/result/copied/<stem>_copy_DF_{bus,branch,gen,load}.csv` and `<stem>_copy_network_info.txt`; the base `result/` files are untouched. Requires `interpss_case_copy` (no auto-copy), errors when the copy belongs to another case, and the ACLF card's **Report** button is hidden for copy results. Java + uber JAR rebuilt; 420 checks |
| 0.8.33 | **`interpss_run_gvy({ onCopy: true })`.** Applies file or inline Groovy to the working copy via the new bridge entry points `runGvyOnCopy` / `runGvySourceOnCopy`; requires an existing `interpss_case_copy` and refuses `reload` (a reload would clear the copy). Edits stay on the copy; the base model/results are untouched. Java + uber JAR rebuilt; 421 checks |
| 0.8.34 | **Default ACLF runs the base case.** `interpss_run_aclf({ onCopy: false })` (the default) now solves `aclfNetBase` through the new bridge entry point `runAclfOnBase`; a working copy is cleared after the solve so later reads see the solved base. `onCopy: true` keeps the copy path. Java + uber JAR rebuilt; 422 checks |
| 0.8.35 | **Base ACLF keeps the working copy.** `runAclfOnBase` no longer clears `aclfNetCopy`; a base run and a later `onCopy` run can coexist. Later reads still prefer the copy. Java + uber JAR rebuilt; 422 checks |
| 0.8.36 | **ACLF tool description correction.** The `interpss_run_aclf` description now states that the default solve is the base case and that a working copy is left untouched (the 0.8.34 text change had not applied). No behaviour change. |
| 0.8.37 | **Diagram tab result-source dropdown.** A `Basecase` / `Copy` select beside the zoom control chooses which result set the drawing annotates: `result/` or the working copy's `result/copied/<stem>_copy_*`. `checkResult` gained an `onCopy` mode, and the `readCsv` / `busConnections` path allow-lists accept `result/copied/`. Switching clears the old flags/tooltips before the new listing lands; absent copy results simply leave the drawing unannotated. 423 checks |
| 0.8.38 | **Diagram `Copy` is disabled without `result/copied`.** `checkResult` reports `copyDirExists` (a stat of `<case>/result/copied`), the dropdown disables the Copy option while it is absent, and a selected Copy falls back to Basecase if the folder disappears. 424 checks |
| 0.8.39 | **Diagram source label.** The result-source entry reads **CopiedCase** instead of Copy; behaviour is unchanged. 424 checks |
| 0.8.40 | **Copy results move to `result/copied`.** `interpss_run_aclf({ onCopy: true })` and the Diagram tab now use `<case>/result/copied/<stem>_copy_*` instead of `result/tmp`; the path allow-lists and `copyDirExists` follow. Existing `result/tmp` folders must be renamed (the workspace Ieee14Bus folder was). Java + uber JAR rebuilt; 424 checks |
| 0.8.41 | **Fix: `checkResult` still read `result/tmp`.** The copy branch of the result-dir expression kept the old name, so the Diagram tab's CopiedCase source found no tables and tooltips said “no result data”. It now uses `result/copied`. 425 checks |
| 0.8.42 | **CopiedCase requires this case's copy results.** `result/copied` can be shared by several cases; `checkResult` now returns `copyResultExists` (a stat of `<stem>_copy_network_info.txt`), and the selector disables CopiedCase unless that file exists for the selected case. 425 checks |
| 0.8.43 | **ToTop / ToEnd in the file preview header.** The plugin contributes two text buttons to `sidebar.right.tab.document.actions`; each walks to the preview body's overflowing scrollport (code body or plain text) and jumps to its start or end. 426 checks |
| 0.8.44 | **ToTop / ToEnd use icons.** The two preview-header actions render the `assets/to-top.svg` / `assets/to-end.svg` glyphs inline (arrow into the top/bottom rule) instead of text labels; tooltips and accessible names keep the ToTop/ToEnd wording. 426 checks |
| 0.8.45 | **ToEnd reaches the true file end.** The button now clicks the preview's `Load more` control until every text page is loaded (or EOF/120 s), then scrolls to the real bottom, instead of jumping only to the end of the cached pages. 426 checks |
| 0.8.46 | **OptAdj can redispatch the working copy.** `interpss_case_optadj` gains `onCopy`: the run drives the new `IpssAgentBridge.runOptAdjOnCopy`, which calls `OptAdjRunner.runOnNet` on `aclfNetCopy` and writes the quad under `result/copied` with the `<stem>_copy` stem (`<stem>_copy_DF_optadj_gen.csv` / `<stem>_copy_DF_optadj_branch.csv`, `_N1` infix included), so a what-if redispatch leaves the stored case and its `result/` files alone. The default becomes the *base* run explicitly — `targetBaseNet`, the OptAdj counterpart of `runAclfOnBase` — so a copy in the repository is no longer redispatched by a plain call; `onCopy` with `reload` is refused (a reload replaces the base and clears the copy), and the copy variant has no CLI fallback because `IpssCmd optadj` holds no working copy. `checkResult`'s copy file list gains the four `_copy_DF_optadj_*` names so the Diagram tab's CopiedCase tooltip can read them, and the bridge reply is now built by one `optAdjJson` helper shared by both entry points. Host + Java changed, so install the tarball and restart the app; the client half is unchanged. 428 checks |
| 0.8.47 | **OptAdj can apply the redispatch and solve it.** `interpss_case_optadj` gains `applyAndSolve`: the run writes each reported generator's `adjP` back onto the redispatch target (`OptAdjRunner.runOnNet(..., applyToNet)` sets `genP + adjP` in pu on the MVA base, reactive part untouched) and then solves that net in AC, so the adjusted operating point reaches the held model instead of living only in the two CSVs. Two distinct bridge entry points carry it — `runOptAdjAndSolve` (base) and `runOptAdjOnCopyAndSolve` (copy) — both delegating to one private `runOptAdjOn` with the four public methods, and the ACLF tables land in the run's own folder (`result/`, or `result/copied/` with the `<stem>_copy` stem) beside the OptAdj pair; the reply adds `aclfRan` / `aclfConverged` and the card a convergence line. The apply flag is explicit, not implied by the ACLF config path, so a case without `config/aclf_run.json` can still ask for it. Host + Java changed, so install the tarball and restart the app. 429 checks |
| 0.9.0 | **Release milestone: the OptAdj base/copy + apply-and-solve line.** Version-only bump over **0.8.47** — the behaviour shipped in **0.8.46** (`onCopy`: redispatch the working copy, results in `result/copied`) and **0.8.47** (`applyAndSolve`: write `genP + adjP` back onto the redispatch target and solve it in AC). No Host, client or Java change beyond the version: the three tarballs' code is identical, so this release exists to name the line and re-sync the skill texts (`ipss-adj-optgenp` now states the copy-before-every-`onCopy`-call rule; its frontmatter is repaired after an editor turned `name:` into a heading, which had silently dropped the skill from the catalog). 429 checks |
| 0.9.1 | **OptAdj gains the combined basecase + N-1 mode.** `optAdjType: "genAdjBoth"` is `IEEE39_OptBoth_SsaResult_Sparse_Sample`: one `baseCaseScan` and one `contingencyScan` at the same threshold (default 90, the sample's `OptAdjRunConfig(90.0, 100.0)`), merged with `new SsaResultContainer(base, n1)`, optimized as one constraint set by `AclfNetContigencyOptimizer`, then re-checked per family (`calBaseCaseLoading` / `contingencyScan`). `OptAdjRunConfig` gains `GEN_ADJ_BOTH` (third entry in `TYPES`, so `parseType` accepts it) and routes its scan default to 90; `OptAdjRunner.overLimitInfo` now concatenates both families and `branchFrame` keeps the outage column, so the `_both` branch table carries basecase rows (empty `outageBranchId`) *and* outage rows. Results go to `<stem>_DF_optadj_both_gen.csv` / `_both_branch.csv`, mirrored by the Host's `optAdjResultNames`, listed by `checkResult` (base and copy), accepted by the `readCsv` allow-list, and resolved by the client explorer via a third kind suffix — so all three modes coexist in one folder. Host + Java changed, so install the tarball and restart the app. 430 checks |
| 0.9.2 | **The Diagram tooltip shows the combined OptAdj line.** The third OptAdj result table is read the same way as the other two: the tab detects `<stem>_DF_optadj_both_branch.csv` from `checkResult`, pages it through `readCsv`, and folds it into a per-branch max with the shared `drawioOptAdjLoads` helper — the merged table needs no special case because the helper ignores the outage column, so the line is the worst of the basecase and N-1 rows. New tooltip line **`Basecase+N-1 OptAdj Loading(%):`**, after the basecase and contingency OptAdj lines. Client only (`src/client-body.js` → `lib/client.js`), so install the tarball and reload the page. 431 checks |
| 0.9.3 | **The OptAdj card labels a combined run correctly.** A `genAdjBoth` run printed `Inputs: basecase (no contingencies)` and omitted the outage count, because the card derived both from `optAdjType === 'genAdjCA_N-1'` only. It now treats the combined mode like N-1 for those two fields — `basecase + all N-1 outages` (or `<file> + basecase` for a custom set) and the contingency count — so the card matches the run. Host only. 432 checks |
| 0.9.4 | **One OptAdj result pair for every mode.** `genAdjBaseCase`, `genAdjCA_N-1` and `genAdjBoth` now all write `<stem>_DF_optadj_gen.csv` / `<stem>_DF_optadj_branch.csv`; the `_N1` (0.7.5) and `_both` (0.9.1) infixes are retired, so a file name says "this case's OptAdj result" and the **last run wins** (the mode stays readable in the rows: an empty `outageBranchId` is a basecase entry). Consequence: the Diagram tooltip's three OptAdj lines collapse into one **`OptAdj Loading(%)`** line — with a single file there is no way to label it by mode — and `kindFileSuffixes` is back to the bare `_DF_<kind>.csv` rule. `checkResult` lists the one pair, `readCsv` allows the one family, and `OptAdjRunner`'s suffix is a constant. Orphaned `_N1_` / `_both_` files in existing result folders were removed (re-run the mode you want). Host + client + Java changed, so install the tarball, restart the app and reload the page. 432 checks |
| 0.9.5 | **The Basecase diagram no longer shows the OptAdj line.** `checkResult`'s base file list drops `<stem>_DF_optadj_branch.csv` / `_gen.csv`, so the Diagram tab's Basecase source has no OptAdj table to read and the tooltip keeps just `Basecase Loading(%)` and `Contingency Loading(%)`; the copy list still names `<stem>_copy_DF_optadj_*`, so **CopiedCase** is where the `OptAdj Loading(%)` line appears. The OptAdj card is unaffected — its explorer reads the tool reply, not `checkResult`. Host only, so install the tarball and reload the page. 432 checks |
| 0.9.6 | **The CopiedCase diagram colours a branch by its worst base-case/OptAdj loading.** A redispatch can leave a branch above its pre-redispatch loading, and the flags/filters previously measured only the ACLF `Loading%` — the IEEE 39 combined run leaves `BUS-22 → BUS-21` at 74.5 % base but **113.8 %** post-redispatch, so the branch drew unpainted. New pure `drawioMergedLoadings(base, optAdj)` takes the larger of the two per pair; the flag paint, the `flags: N branches ≥x%` count and both flow filters consume it, while the toolbar's "no branch table yet" gating still reads the raw ACLF map. Basecase is unaffected (its source never carries an OptAdj table since 0.9.5). Client only, so install the tarball and reload the page. 433 checks |
| 0.9.7 | **Branch flags became two severity levels over one merged loading.** The gear dialog's per-source pair (`Basecase_branch_flow_flag_percent` / `Contingency_branch_flow_flag_percent`, green/blue) is replaced by **`Branch_flow_heavy_flag_percent` / `_color`** (90, yellow) and **`Branch_flow_overlimit_flag_percent` / `_color`** (100, red). A branch is painted from its worst loading across the base-case `Loading%`, the CA table and the OptAdj `loadingAfterPct` (0.9.6 merged the first two; contingency joins them here), overlimit outranking heavy. The retired keys migrate onto the new ones on both halves — current key wins, the old one is then dropped — so a hand-edited file keeps its numbers. The dialog's two flow filters now quote heavy (base-case) and overlimit (contingency), and the status line counts each severity. `config/net_diagram.json` in this workspace was rewritten to the new keys. Host + client, so install the tarball and reload the page. 434 checks |
| 0.9.8 | **The result tables print percentages and power magnitudes to two decimals.** The card explorer and the tab's CSV/bus tables rendered the CSV text as it stands, so `loadingBeforePct` read `103.4056` and `baseFlowMW` read `-827.2444`. New pure `formatCellText(value, column)` picks the formatting from the COLUMN NAME — a column matching `%`, `pct`, `percent`, `mw` or `mva` prints `n.toFixed(2)` (`103.41`, `-827.24`, `0.00`); every other numeric column keeps `formatValue`'s four-decimal trim and non-numeric cells pass through, so pu values, ids and flags are unchanged. Used by the card's table (which now passes the column) and by both shared renderers. Client only, so install the tarball and reload the page. 435 checks |
| 0.9.9 | **The OptAdj gen table is formatted too.** 0.9.8 decided the format from the column name, and the gen table's headers carry no unit — `genName, genP, adjP, limitMax, limitMin` — so `adjP` still printed `31.9089`. Those four names are now an explicit MW set in `formatCellText`, matched **case-sensitively** so the bus table's per-unit `GenP`/`GenQ` keep their decimals. Client only, so install the tarball and reload the page. 435 checks |
| 0.9.10 | **The OptAdj tooltip names the family of the row it reports.** The card's branch table gained a `loadingType` column (`Basecase` / `N-1`) written by the runner, and the Diagram tooltip now reads it: `OptAdj Basecase Loading(%): …` or `OptAdj N-1 Loading(%): …` instead of one mode-blind label. The map keeps the type of the row that WON the worst `loadingAfterPct`, so a combined run's mixed table labels each branch correctly; a file written before the column falls back to plain `OptAdj Loading(%): `. Java (the column) + client (the label), so install the tarball, restart the app for the runner and reload the page. 437 checks |
| 0.9.11 | **The OptAdj run config carries the CA table's monitor pair.** `opt_adj_run.json` gains `monitorMode` (`all` / `custom`) and `monitoredBranchFile`, so a run can watch a named subset of branches instead of all 3220 of a 2K-bus case. `custom` narrows **both** what the scan collects and what the LP constrains: the N-1 family goes through the library's monitored-set `contingencyScan(contList, monitoredIds, threshold)`, the basecase family (no such overload) is filtered on its result, and the branch CSV then lists only monitored entries. The Host validates the pair exactly like the contingency pair — `custom` with no readable file is refused — and the bridge resolves the `data/…` path against the wspace root, so the file's spelling matches `ca_run.json`'s. The Texas 2K fixture's `opt_adj_run.json` now names its 1308-branch monitor file. Java + Host changed, so install the tarball, **restart the app** and reload the page. 437 checks |
| 0.9.12 | **A new OptAdj config opens with the CA config's monitor pair.** `resolveOptAdjRunConfig` now seeds `monitorMode` / `monitoredBranchFile` from the case's `config/ca_run.json` whenever `opt_adj_run.json` does not name them (and when that file is absent altogether), so a case that already screens a named branch set redispatches against the same set instead of all 3220 branches. Only an ABSENT key is seeded: `monitorMode: "all"` in `opt_adj_run.json` is an explicit opt-out and survives, and an explicit `monitoredBranchFile` beats the CA one. `DEFAULT_OPTADJ_CONFIG` leaves both null on purpose, so the resolver can tell "not set" from "set to all". Host only, so install the tarball and reload the page — the Java side from 0.9.11 already honors the pair. 439 checks |
| 0.9.13 | **The CA dialog's threshold is right-justified and narrow.** The over-loading field is 64 px wide with right-aligned digits, so a short percentage reads as a number instead of a text box. Client only; reload the page. |
| 0.9.14 | **Added, then removed in 0.9.15: a CA Method engine selector.** It shipped a `caMethod` key (`dclf` / `lodf`), a second CA backend built on `AclfNetSsaHelper.contingencyScan`, dialog radios and a reply field. Both engines evaluate outage distribution factors on one base-case DC solution and measured identically (Texas 2K at 90 %: 53 rows, `Bus3101→Bus3104` 180.30 %), so the extra key and UI earned nothing; 0.9.15 took them back out. |

| 0.9.15 | **Rolled back the CA Method engine selection.** `config/ca_run.json` has no `caMethod` key again (18 keys: the five case-input keys plus the thirteen solver knobs), the Host drops the key, its validation and the CA reply's `caMethod` field, the Java runner keeps `ParallelDclfContingencyAnalyzer` only (`createContingencyAnalysisAlgorithm(net)`; the `AclfNetSsaHelper` path, `runLodfOnNet` and the SSA CSV adapter are gone), and the **Run Contingency Analysis** dialog shows no `CA Method` row. Kept from 0.9.13: the 64 px, right-justified threshold field. A stale `caMethod` left in a saved `ca_run.json` is ignored (unknown keys fall through to the defaults), and passing `caMethod` in the tool's `caConfig` is rejected with the known-key list. A guard pin now fails if any half of the removed feature returns. 441 checks |

| 0.9.16 | **CA and ACLF say which net they acted on, and the OptAdj/CA mismatch is documented.** The bridge's CA and ACLF replies gain `net` (`copy` when a working copy exists, else `base`), the CA card prints `screened: working copy / base case`, and the CA/OptAdj docs spell out the trap: CA screens the *copy*, which may carry an earlier redispatch and its AC solve, while OptAdj's `Before` column is always measured on a fresh copy of the pristine base — Texas 2K reads `Bus3101→Bus3104` 180.30 % before a redispatch and 102.44 % when CA screens the redispatched copy, and the two agree exactly (180.30 %) once the case is reloaded. 441 checks |
| 0.9.17 | **The `net` label is declared, passed through and rendered on both surfaces** — a UAT fix. 0.9.16 added `net` to the bridge's CA/ACLF replies and set it on the CA tool result, but the tool `output.schema` (with `additionalProperties: false`) never declared it, so the Host rejected the CA payload and the `screened:` label never appeared; ACLF had no `net` at all. Now both schemas declare `net`, both ACLF bridge entries label themselves (`runAclfOnBase` → `base`, `runAclfOnCopy` → `copy`), the ACLF tool result carries it, the tab's `runCa` reply passes it through, and the two success lines read `✓ Contingency analysis complete · screened: working copy|base case` and `InterPSS AC load flow … · solved: working copy|base case`. 442 checks |
| 0.9.18 | **The ACLF success line names the net it solved.** The tab's line reads `✓ Load flow converged · working copy` or `✓ Load flow converged · basecase`, matching the CA line's `screened:` suffix; the `runAclf` reply now forwards the bridge's `net` label (`runAclf` → the active net, `runAclfOnCopy` → the copy), and a stored-result row (`Previous results found`) deliberately carries no net because it describes an earlier run. 443 checks |
| 0.9.19 | **`screened: basecase`, matching the ACLF line.** The CA success line and card said `screened: base case` while the ACLF line said `· basecase`; one word now covers both, so the two lines read `✓ Contingency analysis complete · screened: working copy\|basecase` and `✓ Load flow converged · working copy\|basecase`. 443 checks |

| 0.9.20 – 0.9.22 | **Removed in 0.9.23: pasting host-OS files/folders into the Workspace card.** Tried a browser `paste` listener (`webkitGetAsEntry` walk → `pasteWorkspaceItems`), a `text/uri-list` path route (`importWorkspacePaths`, `fs.cp`), and finally a Host-side clipboard read (`pasteSystemClipboard`: `pbpaste -Prefer NSFilenamesPboardType`, then osascript, then plain text). The OS half worked — `pbpaste` returns the Finder selection as a plist and `fs.cp` copies a folder whole — but the browser-side paste never delivered a usable payload in this GUI, so the feature never actually pasted. All three RPCs, the listener, the status line and the menu changes were reverted in 0.9.23. |
| 0.9.23 | **Rolled the local copy/paste work back out.** The Workspace card's right-click menu is the 0.8.14 set again — New Folder / Add File / Rename / **Copy** / **Paste** / Delete, with Paste enabled only when something was copied *inside* the tree (`copyWorkspaceItem`). Gone: `pasteWorkspaceItems`, `importWorkspacePaths`, `pasteSystemClipboard`, the `paste` listener, the `webkitGetAsEntry` walker, `snapshotPaste`, the paste status line and the menu's Finder hints. Whatever a local copy needs, it arrives through **Add File** or a terminal `cp` for now. A guard pin fails if any half of the removed surface returns. 444 checks |

| 0.9.24 | **A finished run is no longer reported as a converged one.** The ACLF panel keyed its success line on `result.ok`, which only means the run completed, so a divergent load flow showed a green `✓ Load flow converged · basecase` directly above the network info's own `Loadflow converged: false`. The line now follows `result.converged`: `✓ Load flow converged · …` in the success colour, `✗ Load flow did not converge · …` in the error colour (a stored-result row keeps `Previous results found`). The chat card's suffix does the same — `· solved: working copy\|base case` only when converged, `· not converged: …` otherwise. 445 checks || Symptom | Fix |

| 0.9.25 | **The ACLF card drops its `Files:` row.** Five wrapped lines repeating the same `<stem>_DF_bus/branch/gen/load.csv` + `<stem>_network_info.txt` set pushed *Explore result files* off the card; `Results written to: …` and the file-kind buttons already say everything it did. The `files` array stays in the tool result — the tabs and the report consume it. 446 checks || --- | --- |

| 0.9.26 | **A run on the working copy writes under `result/copied`.** The tab's ACLF (and CA) run on the *active* net — the copy when one exists — but still wrote `<stem>_DF_*.csv` into the base `result/`, overwriting the stored case's tables and leaving the card pointing at them. The bridge now routes any copy-screened run to `<case dir>/result/copied` with the `<stem>_copy` stem, for ACLF **and** CA, replies with `subDir` / `stem` so the Host reports the real directory and file names, and the cards follow: `Results written to: data/ieee/Ieee118Bus/result/copied`. Same rule OptAdj's copy runs already used. 446 checks || Tool missing from the registry | Check `$TMPDIR/dsh-interpss-diagnostic.log` for `chat tools registered: interpss_case_load, interpss_case_copy, interpss_network_info, interpss_run_aclf, interpss_case_summary, interpss_run_gvy, interpss_run_ca, interpss_case_optadj` and `tools=true`; a row that applied without the `tools` service logs the `NOT registered` line instead. If the file is **stale** — no line from this boot at all — the row never applied: the usual cause is a packaged `lib/index.js` that does not parse, so run `node --check` on the installed copy (0.7.8 shipped exactly that, a duplicated declaration) |

| 0.9.27 | **The Diagram toolbar states convergence beside the flag counts.** `Convergence: true` / `Convergence: false` (success / error colour) from the `converged` flag `checkResult` already parses out of `<stem>_network_info.txt`, shown for the result set the drawing is annotated from — including the copy when **CopiedCase** is selected. It renders even when nothing is flagged, so `Convergence: false` with no flags reads as "solved and clean of thresholds, but not converged". 448 checks || Edits from Groovy/OptAdj vanished after a reload | Expected with 0.8.30+: a working copy is discarded when the base is re-parsed. Call `interpss_case_copy` again after load if you need a fresh what-if slot |

| **1.0.0** | **First stable release.** The 0.9 line closed with the copy-screened result routing (0.9.26) and the Diagram toolbar's convergence indicator (0.9.27). 1.0.0 is a version bump, not a behaviour change: the tool surface, the config schemas (`aclf_run.json`, `ca_run.json`, `opt_adj_run.json`, `net_diagram.json`), the result CSV columns and the skill set are what 0.9.27 shipped, now declared stable instead of provisional. 448 checks |
| Want to undo what-if edits without re-parsing | Call `interpss_case_copy` again — it refreshes the working copy from the still-pristine base |
| **1.0.1** | **The eight chat tools are also served over MCP, from a standalone process.** New `lib/mcp.js` (bin `interpss-mcp`, export `./mcp`) speaks MCP over stdio with its own JVM, so Claude Desktop / Cursor / another harness can drive InterPSS with no DSH running. It serves `createChatToolDefinitions` — the array factory now exported from the Host half and used by `apply()` — so names, descriptions and JSON Schemas cannot drift, and `lib/headless.js` supplies the `fs` / `javaBridge` / `sandboxPolicy` context the tool bodies read. Results carry the tool's own rendered card text plus `structuredContent`; unknown tool names and unknown arguments are rejected before the tool runs, mirroring the registry. stdout stays protocol-only (`console.log` redirected, `-Dipss.log.console.threshold=off` for the log4j2 Console appender), the uber JAR is discovered (`IPSS_UBER_JAR` → highest `target/ipss-agent-cmd-*-uber.jar` → the old fixed name) instead of hard-coded, `IPSS_XMX` sets the heap, and a workspace README that is not `iPSS Agent` still fails every tool with the activation message. New `scripts/test-interpss-mcp.mjs` packs and installs the plugin in a temp directory, completes a handshake, checks the eight schemas and runs load → copy → ACLF over the real transport. 453 checks |
| **1.1.0** | **Codex Desktop plugin on the same MCP surface.** Ships `plugins/ipss-agent` (Codex marketplace + MCP Apps result cards) beside the DSH package; shared MCP runtime, separate DSH/Codex skill trees, formatted result tables, and auto-open for generated reports. Version pins for DSH (`@deepseek-ai/dsh-interpss`) and Codex (`@interpss/codex-ipss-agent` / `plugin.json`) move together to **1.1.0**. |
| **1.1.1** | **An Ontology tab next to Diagram.** A new `conversation.view` slot (`id: ontology`, order 3) renders the shipped ontology vocabulary — the 10 object concepts with field types and units — beside a query console for the seven read-only `interpss_get_*` tools, with a form generated from each tool's own JSON Schema and the canonical JSON result. Two Host RPCs back it: `ontologyManifest` (vocabulary asset plus the query tools' schemas, taken from `createChatToolDefinitions` so the tab cannot drift from the tools; never starts the JVM) and `runOntologyQuery` (runs one of the seven read-only tools by name, refusing every other tool). The tab passes the case selected in the InterPSS tab automatically. The vocabulary schema ships in the package under `lib/ontology-vocabulary.js`. |
| **1.2.0** | **Ontology expansion and copy-consistent results.** Phase 4 added the process catalogue (eleven processes) and vocabulary v2 (27 concepts) with three new read-only queries — `ipss_onto_get_study_context`, `ipss_onto_get_aclf_context`, `ipss_onto_get_optadj_result` — and the ten `ipss_onto_get_*` tools now take `entityType` where an ID needs one; contract versions advanced to v5 (`cgsfThreshold` on contingency context, `highCgsfGenerators` + CGSF on redispatch context). OptAdj always redispatches the working copy (`result/copied`, `_copy` stem; `onCopy` kept for compatibility, `reload` refused), and contingency/redispatch context prefer the copy's CA table before falling back to the base table. The Ontology tab has the vocabulary browser, query console and process catalogue (Query right, Concepts/Processes left by default, each collapsible); the InterPSS Workspace lists `wspace` through the WorkspaceLocation API and opens files with absolute resource addresses. DSH and Codex plugin versions move together to **1.2.0**. |
| **1.2.1** | **OptAdj defaults, config-backed results, and ontology contract v6.** The OptAdj N-1 and combined scan default is **80 %** (basecase remains 50 %) across Java, Host, skill and docs. `ipss_onto_get_optadj_result` prefers the copy OptAdj pair (`result/copied/<stem>_copy_DF_optadj_*`) and falls back to the base pair, and reads `optAdjType`, `scanThresholdPct`, `enforceThresholdPct` from the case's `config/opt_adj_run.json` when present (otherwise `unknown`). Ontology query contract **v6**: `BRANCH_FLOW` is renamed `PTDF`, the Ontology tab gains live-network entity-ID search backed by the new `ontologyEntityIds` Host RPC with a Groovy fallback, and `NetworkQuery` searches IDs by type. Version pins for DSH (`@deepseek-ai/dsh-interpss`) and Codex (`@interpss/codex-ipss-agent` / `plugin.json`) move to **1.2.1**. |
| Summary absent from a card | The card needs 0.3.4+ (network info) or 0.3.2+ (ACLF). Older cards fall back to the generic row, collapsed by default |
| `alreadyLoaded: true` when a reload was wanted | The tool reuses the held model by design; the tab's **Load** button is the way to force a re-parse |
| The picker shows a different case than the tools use | Fixed in 0.3.19: the picker mirrors the bridge through `getBridgeCase`. On an older plugin, reload the page after a tool load — or pass `case` explicitly |
| `interpss_case_summary` returns no rows | `scope: "net"` is the totals-only mode; pass `bus`, `gen`, `load` or `branch` for rows |
| The summary card is missing entirely | By design since 0.3.12 (ranked scopes since 0.3.11) — no `interpss_case_summary` call renders a card; its value is in the tool result, and the chat report repeats it |
| A ranked summary card shows no counts/mismatch | By design since 0.3.8 — the totals are on the `net` call |
| A summary card shows no case/scope/converged header | By design since 0.3.10 (ranked cards since 0.3.9) — the tool row names the tool and its arguments; the tool result still carries `case` and `converged` for the report |
| Branch ranking looks wrong for loadability | `interpss_case_summary` ranks by flow magnitude; the `Loading%` column in the result CSV is the rating-based measure |
| `script not found: …` | The tool lists the `.gvy` files that exist in that `scripts/` folder; a bare name resolves against the **resolved case's** folder, so pass `case` when the selected case is not the one holding the script |
| `unrecognized script selector` for a path that exists | Only `<case folder>/scripts/` and the workspace `wspace/script/` folder are read; another folder needs the script copied into one of them (or its content passed as inline source) |
| Only the first few scripts of a batch ran | The run stops at the first failure: read `applied` and `failedScript`, fix that script, and re-run — the earlier edits are still on the held model (pass `reload: true` to start from the case file again) |
| Inline Groovy was expected but a file error came back | A value with no whitespace or statement punctuation is read as a file name: add the punctuation (e.g. `x=1`, not `x` alone) or write the script to `<case folder>/scripts/*.gvy` |
| `this bridge cannot evaluate inline Groovy yet` | The uber JAR predates 0.4.9: rebuild it (or pass a `.gvy` file, which the older JAR evaluates) |
| `unrecognized script selector` / `must live in …/scripts/` | Scripts are confined to `<case folder>/scripts/` and must end in `.gvy`; `..` is rejected |
| A script edit vanished | Mutations live on the held model until the case is re-parsed: pass `reload: true`, or load another case and come back |
| A script change had no effect on the totals | Contribute-model networks (`isContributeGenLoadModel()`) carry load on the contribute objects: edit `bus.getContributeLoad(id).loadCP`, not the aggregate `bus.loadP` |
| A branch change had no effect | `branch.status = false` drops the digest's `branches` count immediately (20 → 19 on IEEE 14), so that count is the check — a script whose status line is missing changes nothing there, and the result CSV's `Status` column stays `true` |
| `MissingMethodException` / `noSuchProperty` on `senAlgo` | The `senAlgo` binding needs plugin 0.4.10+ and its own uber JAR; on an older pair, edit the model only or rebuild (`scripts/setup-java-bridge.sh`) and restart `dsh web` |
| `noSuchProperty` / `MissingMethodException` from a script | The failure names the property and the script line; check the JavaBean names in `docs/groovy-script-adapter-architecture.md` |
| `InterPSS is not available in this workspace` | The workspace `README.md` first heading must be exactly `iPSS Agent` |
| `contingencyFile not found` / `monitorFile not found` | The CA argument is wrong or the file is not under `wspace/`; omit it to fall back to `config/ca_run.json`, discovery and the Java N-1 defaults |
| `interpss_run_ca` reports zero overloads | Expected on a lightly loaded case — the default threshold is 90 % of rating; check `threshold` and the monitored set, or pass a lower `overloadThreshold` |
| `overloadThreshold must be a loading percentage between 0 and 1000` | The CA threshold argument is out of range or not a number (the dialog's field validates the same way); pass a percentage such as `80`, or omit it for `config/ca_run.json`/90 |
| The tab's Contingency table is not sorted | Needs 0.4.4+: the tab reads through the same `readCsv` sort, and its Contingency table defaults to `LoadingPercent` descending; Bus/Branch/Gen/Load keep file order |
| A sorted explorer table reorders only some rows | Fixed in 0.4.3: the Host sorts before slicing the page, so paging follows the order; a column it cannot find returns the file order and no sort marker |
| The CA card shows no **Explore result** row | The row needs 0.4.2+ and a settled, successful call; a failed or still-running call, or a replayed older block, falls back to the plain text card |
| Very large case is slow or runs out of memory | The bridge JVM runs with `-Xmx8g` (0.3.20+; `-Xmx4g` before); the CLI is a separate JVM and needs its own `-Xmx` flag. See `Setup.md` |
| `the in-process InterPSS bridge is unavailable` | Install `java-bridge` and build the uber JAR (`scripts/setup-java-bridge.sh`), then restart `dsh web` |
| `Cannot find module 'java-bridge-<platform>'` | The profile lockfile lost java-bridge's optional native package (a `pnpm remove` of the plugin can do this). In `~/.dsh/profiles/web`: `cp pnpm-lock.yaml /tmp/pnpm-lock.web.bak && rm -f pnpm-lock.yaml && pnpm install`, verify `node -e "require.resolve('java-bridge-darwin-arm64')"`, then restart `dsh web` — a failed module load cannot recover inside the running process |
| `no simulation case is selected` | Select a case in the InterPSS tab, or pass `case` explicitly |
| Wrong case used | Trust `source`: `selection` is the tab, `bridge` is the last case the JVM held — pass `case` to be explicit |
| `Converged: false` | Tune `maxIterations` / `tolerance` / limit-control flags in the case-folder `config/aclf_run.json`; report the mismatch bus rather than retrying unchanged |
| A change to `lib/client.js` has no effect | The Client half is served with the plugin bundle: reinstall the package, restart `dsh web`, then hard-reload the page |
