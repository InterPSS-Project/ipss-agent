# Loadflow Adjustment User Guide

Two practical adjustment workflows for InterPSS DSH Chat:

1. **Load-Q (voltage)** — raise or lower bus voltages by changing reactive load, using a
  `dV/dQ` sensitivity approach to size the step and AC load flow to confirm it  (`$ipss-adj-aclf-loadq`).
2. **Gen OptAdj (thermal)** — relieve basecase or N-1 branch overloads by redispatching
  generator active power via a DC-sensitivity scan and Linear Programming  (`$ipss-adj-optgenp` / `interpss_case_optadj`).

Both Chat workflows run what-ifs on the bridge **working copy** (`interpss_case_copy` +
`onCopy: true`), so the stored case and its `result/` set stay untouched. Copy ACLF / OptAdj
outputs land under `result/copied/<stem>_copy_*`.

Engineering detail: [load-q-adjustment.md](../load-q-adjustment.md) (voltage) and
[gen_opt_adjustment.md](../gen_opt_adjustment.md) (generator redispatch). Plugin overview:
[dsh_plugin_user_guide.md](dsh_plugin_user_guide.md). Working-copy mechanics:
[working_copy_scenario_approach.md](../diagnosis/working_copy_scenario_approach.md).

---



## When to use this


| Situation                                                                  | Approach                                                             |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| One bus is outside a voltage band; other targets are weakly coupled        | Adjust **one** load Q (scalar `dV/dQ`)                               |
| Two or more buses must land in the same band and move each other’s voltage | Adjust the loads **together using an** N×N `dV/dQ` sensitivity matrix |
| Pre-contingency branch loading is above rating                             | LP-based Gen optimization adjustment **basecase** (`genAdjBaseCase`) |
| Post-contingency (N-1 branch outage) loading is above rating               | LP-based Gen optimization adjustment **CA N-1** (`genAdjCA_N-1`)      |
| Both pre- and post-contingency loadings need one redispatch                | Combined mode **`genAdjBoth`** (Chat skill `$ipss-adj-optgenp` default, **0.9.1+**) |


Typical voltage goal: bring a depressed bus into a band such as **[0.90, 0.91]** pu by reducing bus load Q (active power left unchanged). The shipped IEEE14 fixtures use that band.

Typical thermal goal: redispatch gen P on IEEE 39 (or your own rated case) so monitored branch
loadings stay under **100%** of rating.

---



# Part 1 — Bus Load-Q adjustment (voltage)



## Prerequisites

- InterPSS DSH Plugin with Chat tools available — see [dsh_plugin_user_guide.md](dsh_plugin_user_guide.md)
- A loaded simulation case (IEEE CDF, PSS/E RAW or BPA Dat) under `wspace/data/**`
- Prefer **Creater** mode in Chat so the agent can call `interpss_case_load`,
  `interpss_case_copy`, `interpss_run_aclf`, and `interpss_run_gvy`
- Optional Groovy under the case folder’s `scripts/` directory — create only the setter you need;
  pass the same few lines as inline `script` when `scripts/` is empty. Do not restore historical
  script variants.

There is **no CLI path** for these scripts: `IpssCmd` has no `gvy` subcommand. Run
adjustments through DSH Chat (or an equivalent bridge session).

---



## Core ideas (short)

1. **Working copy, not the base.** After load, call `interpss_case_copy()`. Measure, edit, and
  confirm with `onCopy: true`. Results go to `result/copied/`; the base `result/` stays clean.
   Refresh the copy (`interpss_case_copy()` again) between independent probes. `reload: true`
   cannot combine with `onCopy` — a reload replaces the base and discards the copy.
2. **Injection vs load.** Sensitivity is reported as `dV / dQ_injection` (positive self term:
  injecting Q raises voltage). A load is a *negative* injection — to **raise** voltage,
   **reduce** load Q.
3. **B″ is a first cut.** `SenAnalysisType.QVOLTAGE` is fast and useful for ranking / a
  starting step. Size the final Q from AC solves (secants or a re-measured Jacobian).
4. **Target a band, not a point.** Aiming at exactly the edge often lands just outside.
  For one bus, use the **midpoint** of the band. For multi-bus “max load under the band”,
   use a slightly **inset** corner.
5. **Edit contribute loads.** On contribute gen/load models, set
  `bus.getContributeLoad(loadId).loadCP` — do not rely on aggregate `bus.loadP` / `bus.loadQ`.

---



## Workflow overview

```text
1. Load case
2. Create working copy  (interpss_case_copy)
3. Solve ACLF on the copy  (or start from a solvable anchor if the stored case does not converge)
4. Measure dV/dQ on the copy  (B″ script or inline, then AC check if stressed)
5. Size load-Q change for the voltage band
6. Refresh copy → apply Groovy edit  (onCopy: true; never reload + onCopy)
7. Solve ACLF on the copy and verify bus voltages in result/copied/*_copy_DF_bus.csv
8. Re-measure if the operating point moved a lot or generators hit Q limits
```

Natural-language prompts the agent can map to tools:


| You say                           | Typical tools / skills                           |
| --------------------------------- | ------------------------------------------------ |
| Load the large-load-Q IEEE14 case | `$ipss-case-load` / `interpss_case_load`         |
| Make a working copy               | `$ipss-case-copy` / `interpss_case_copy`         |
| Run ACLF on the copy              | `$ipss-case-aclf` / `interpss_run_aclf({ onCopy: true })` |
| Run the dV/dQ script on the copy  | `$ipss-case-script` / `interpss_run_gvy({ onCopy: true })` |
| Adjust load Q to a target band    | `$ipss-adj-aclf-loadq` (this whole workflow)   |
| Summarize lowest voltages         | `$ipss-case-summary` / `interpss_case_summary`   |


Bare script names resolve to the case folder’s `scripts/` directory.

---



## Example A — Single bus: IEEE14 Bus14

**Goal:** raise V(Bus14) into **[0.90, 0.91]** pu by reducing Bus14 load Q only.


|                |                                                                  |
| -------------- | ---------------------------------------------------------------- |
| Case           | `wspace/data/ieee/Ieee14Bus_LargeLoadQ/ieee14.ieee`              |
| Starting point | Bus14 = 14.9 MW + j50.0 MVAr, V ≈ 0.871 pu (only bus below 0.90) |
| Applied result | Q 50.0 → **44.1 MVAr**, V(Bus14) ≈ **0.905** pu                  |




### Scripts


| Script                             | What it does                                                             |
| ---------------------------------- | ------------------------------------------------------------------------ |
| `ieee14_dvdq_Bus14.gvy`            | Read-only. Prints `dV(Bus14)/dQ(Bus14)` and the B″-implied load-Q window |
| `ieee14_dvdq_Bus14_0p90to0p91.gvy` | Read-only. Same sensitivity sized for the **[0.90, 0.91]** window        |
| `ieee14_adjBus14Q_0p90to0p91.gvy`  | Sets Bus14 load to 14.9 MW + j44.1 MVAr                                  |


Create a script only if it is absent; otherwise pass the same lines as inline `script`. Do not
restore every historical variant when `scripts/` was rebuilt empty.



### Steps in Chat

```text
/ipss-case-load wspace/data/ieee/Ieee14Bus_LargeLoadQ/ieee14.ieee
/ipss-adj-aclf-loadq adjust Bus14 load Q to raise bus voltage to [0.90, 0.91]
Show the lowest bus voltages
```

Equivalent tool sequence:

```text
interpss_case_load({ case: 'wspace/data/ieee/Ieee14Bus_LargeLoadQ/ieee14.ieee' })
interpss_case_copy()
interpss_run_aclf({ onCopy: true })
interpss_run_gvy({ script: 'ieee14_dvdq_Bus14_0p90to0p91.gvy', onCopy: true })
interpss_case_copy()                                                  # fresh copy for the setter
interpss_run_gvy({ script: 'ieee14_adjBus14Q_0p90to0p91.gvy', onCopy: true })
interpss_run_aclf({ onCopy: true })                                   # → result/copied
```

With no setter file:

```text
interpss_run_gvy({ onCopy: true,
  script: "b = aclfnet.getBus('Bus14'); b.getContributeLoad('Bus14-L1').loadCP = new Complex(0.149, 0.441)" })
```



### What to expect

- B″ may suggest a more aggressive Q cut than AC reality (on this case, B″ window ≈ 41.3–43.5 MVAr;
AC window ≈ 43.1–45.1 MVAr). Prefer the AC-sized value (**44.1** MVAr midpoint). A B″ midpoint
alone can land above the band (≈ 42.4 MVAr → V ≈ 0.913); take an AC secant when that happens.
- After ACLF on the copy, Bus14 should sit near **0.905** pu inside the band; no bus below 0.90 pu.
- Base `result/` files are untouched; read `result/copied/<stem>_copy_DF_bus.csv`.



### Apply your own Q (template)

```groovy
busId  = "Bus14";
loadId = "Bus14-L1";
loadP  = 0.149;   // MW in pu on system base — leave unchanged
loadQ  = 0.441;   // MVAr in pu — the adjusted value

bus  = aclfnet.getBus(busId);
load = bus.getContributeLoad(loadId);
load.loadCP = new Complex(loadP, loadQ);
```

Save under the case `scripts/` folder (or pass inline) and run with `$ipss-case-script` /
`onCopy: true`, then ACLF on the copy.

---



## Example B — Coupled buses: IEEE14 Bus13 + Bus14

**Goal:** bring **both** Bus13 and Bus14 into **[0.90, 0.91]** pu by adjusting both load Q
values together.


|                |                                                                                      |
| -------------- | ------------------------------------------------------------------------------------ |
| Case           | `wspace/data/ieee/Ieee14Bus_LargeLoadQ2/ieee14.ieee`                                 |
| Starting point | Both buses at j50.0 MVAr — past the nose point; ACLF does **not** converge as stored |
| Applied result | Q13 → **47.33**, Q14 → **17.51** MVAr; V13 ≈ **0.905**, V14 ≈ **0.905** pu           |


Do **not** adjust one bus at a time here: near the target, cross terms are ~70–80% of the
self terms, so each Q move strongly affects the other voltage.

### Scripts


| Script                              | What it does                                                                         |
| ----------------------------------- | ------------------------------------------------------------------------------------ |
| `ieee14_qv_adjust.gvy`              | Older adjuster for the previous band; kept for reference                             |
| `ieee14_qv_adjust_0p90to0p91.gvy`   | Starts from a solvable anchor and walks both Q values into **[0.90, 0.91]** (Newton) |
| `ieee14_adjBus1314Q_0p90to0p91.gvy` | Sets Bus13 to 13.5 MW + j47.33 MVAr and Bus14 to 14.9 MW + j17.51 MVAr (one shot)    |


As in Example A, the adjuster **derives** the two Q values and the setter **applies** them; once the
values are known, the setter alone reproduces the state. Create only what you need.

### Steps in Chat

```text
/ipss-case-load wspace/data/ieee/Ieee14Bus_LargeLoadQ2/ieee14.ieee
/ipss-adj-aclf-loadq adjust Bus13 and Bus14 load Q to raise bus voltage to [0.90, 0.91]
Show the lowest bus voltages
```

Equivalent tool sequence:

```text
interpss_case_load({ case: 'wspace/data/ieee/Ieee14Bus_LargeLoadQ2/ieee14.ieee' })
interpss_case_copy()
interpss_run_gvy({ script: 'ieee14_qv_adjust_0p90to0p91.gvy', onCopy: true })   # derives Q13/Q14 (~8 passes)
interpss_case_copy()                                                            # fresh copy for the setter
interpss_run_gvy({ script: 'ieee14_adjBus1314Q_0p90to0p91.gvy', onCopy: true }) # applies those values
interpss_run_aclf({ onCopy: true })
```

No ACLF is needed before the adjuster — the stored case does not converge; the script resets to a
solvable anchor and iterates on the copy. Refresh the copy before the setter so it starts from the
pristine base rather than a degraded post-diverge state (see **Common pitfalls**).

### What to expect

- The stored case may fail ACLF until the adjuster has run — that is intentional.
- Final voltages: Bus13 ≈ **0.905**, Bus14 ≈ **0.905** (both near the band midpoint, ~0.005 pu
clear of each edge).
- Generators may be at Q limits (`GenPQ`); that is why B″ alone is a poor guide on this case.



### Apply your own Q (template)

```groovy
// pu Q on the system base; MW left as stored (13.5 / 14.9 MW)
def LOAD_Q = ['Bus13': 0.4733d, 'Bus14': 0.1751d]

LOAD_Q.each { id, q ->
    def load = aclfnet.getBus(id).getContributeLoad(id + '-L1')
    load.loadCP = new Complex(load.loadCP.real, q)
}
```

Save under the case `scripts/` folder (or pass inline) and run with `$ipss-case-script` /
`onCopy: true`, then ACLF on the copy.

---



## Checklist for load-Q on your own case

1. Identify buses outside the voltage band and whether they are strongly coupled.
2. Decide **single-bus** vs **multi-bus** adjustment (table at the top).
3. Load → `interpss_case_copy()` → work only with `onCopy: true`.
4. Copy or adapt the Example A / B scripts (or pass inline): change `busId`, `loadId`, voltage band, and
  (for multi-bus) the bus list and anchor Q values. Create only the setter you need.
5. Keep roles separate when using files: a **read-only** sensitivity script, a **mutating**
  adjuster that derives the Q values, and a small **mutating setter** that applies them.
6. Solve copy → measure → size → refresh copy → apply → solve copy → verify from
  `result/copied/*_copy_DF_bus.csv`.
7. If the case does not converge as stored, give the adjuster a **solvable anchor** (known good
  Q values + flat start) before the first Newton pass.
8. Persist calibrated Q into the case file only when the edit must survive the next case load —
  bridge edits (and the working copy) are in-memory only.

---



# Part 2 — Gen Optimize Adjustment (OptAdj)

Relieve **branch thermal overloads** by redispatching generator active power (P). An SSA
(DC-sensitivity) scan collects branches — or post-contingency pairs — above a *scan* threshold; a Linear Programming approach moves control generators so monitored loadings stay under an *OptAdj* (enforce) threshold; the same monitored set is re-checked. Modes cover basecase only, N-1 only, or **both in one run** (`genAdjBoth`).

Packaged as `$ipss-adj-optgenp` / `interpss_case_optadj`. Method, Java samples, and
regression anchors: [gen_opt_adjustment.md](../gen_opt_adjustment.md).


|                               | **Basecase**                                 | **N-1 contingency**                                   | **Combined (`genAdjBoth`, 0.9.1+)**                    |
| ----------------------------- | -------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------- |
| When                          | Pre-contingency loading above rating         | Post-contingency (branch outage) loading above rating | Both families in one LP                               |
| `optAdjType`                  | `genAdjBaseCase` (tool default)              | `genAdjCA_N-1`                                         | `genAdjBoth` (Chat skill `$ipss-adj-optgenp` default) |
| Typical scan / opt thresholds | 50% scan → 100% opt                          | 80% scan → 100% opt                                   | 80% for **both** scans → 100% opt                     |
| Contingency input             | None (rejects a contingency file)            | All N-1, or a listed `contingencyFile`                | Same as N-1 for the contingency half                  |
| Sensitivity path              | `sparseSenMatrix: true` (default)            | same                                                  | same                                                  |
| IEEE39 sample                 | `IEEE39_OptBasecase_SsaResult_Sparse_Sample` | `IEEE39_OptN1Scan_SsaResult_Sparse_Sample`            | `IEEE39_OptBoth_SsaResult_Sparse_Sample`              |

The N-1 token was renamed from `genAdjCaN_1` to `genAdjCA_N-1` in 0.7.8. The bridge accepts the
canonical token only and the Host maps the retired spelling wherever it reads the mode — the
`optAdjType` argument above, an `optAdjType` inside `optAdjConfig`, or the one in a
`config/opt_adj_run.json` written from an older copy of this guide — so such a file still runs. The
mode is not one of the **eight** file keys (`scan` / `opt` thresholds, contingency pair, monitor
pair **0.9.11+**, `sparseSenMatrix`, `threads`): when neither the argument nor the file names one, a
contingency file means N-1 and otherwise the basecase, which is how a CLI run of the same file
decides it. When `opt_adj_run.json` omits the monitor pair, it is seeded from the case’s
`ca_run.json` so OptAdj watches the same branches CA screens.

**Preferred Chat path (working copy + apply).** Tool defaults for `onCopy` and `applyAndSolve` are
both `false`; the tool’s own `optAdjType` default is `genAdjBaseCase`. The Chat skill
`$ipss-adj-optgenp` always passes `onCopy` / `applyAndSolve` explicitly and defaults the mode to
**`genAdjBoth`**:

```text
interpss_case_load({ case: '…' })
# … limit setup on the base if needed …
interpss_case_copy()
interpss_case_optadj({ optAdjType: 'genAdjBoth', onCopy: true, applyAndSolve: true })
```

Pass `genAdjBaseCase` or `genAdjCA_N-1` only for a single-family study.

**Base or working copy (0.8.46).** A plain run is the *base* run: it redispatches the cached base case even
when a working copy exists, and leaves that copy untouched. Pass `onCopy: true` to redispatch the copy that
`interpss_case_copy` made instead — the two result files then land under `result/copied` as
`<stem>_copy_DF_optadj_gen.csv` / `<stem>_copy_DF_optadj_branch.csv` (one pair for **every** mode since
**0.9.4**; `_N1` / `_both` infixes retired), beside the copy's ACLF tables, and the stored case's
`result/` files stay untouched. **Every** `onCopy: true` OptAdj call must be immediately preceded by
`interpss_case_copy` (one copy per OptAdj call) — without it the run is refused. `onCopy` cannot be
combined with `reload`, and it has no CLI equivalent.

**Applying the redispatch (0.8.47).** Without `applyAndSolve`, the LP's `adjP` lives only in the two CSVs
and the model keeps its schedule. With `applyAndSolve: true` the run writes `genP + adjP` back onto the
redispatch target, then solves that net in AC — so a following ACLF, CA or report sees the adjusted
operating point. The ACLF tables land in the same folder as the OptAdj pair (`result/`, or
`result/copied/` for a copy run) and the card reports `aclfRan` / `aclfConverged`.


---



## Prerequisites (OptAdj)

The tool **refuses** a case that is missing either of these — it does not guess limits or ratings:


| Requirement                                  | Why                                                 | How to satisfy                                                                      |
| -------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------- |
| A **P gen limit** on every active generator  | Optimizer constraint builder needs `getPGenLimit()` | Run a `scripts/*.gvy` that sets `gen.pGenLimit` (IEEE 39: `ieee39_limit_setup.gvy`) |
| **Rating MVA 1** (`LimMvaA`) on every branch | Scan uses `abs(flow / ratingMvaA) * 100`            | Same script sets `ratingMva1` (lines 600 MVA, transformers 800 MVA on IEEE 39)      |


Also:

- InterPSS DSH Plugin with Chat tools — see [dsh_plugin_user_guide.md](dsh_plugin_user_guide.md)
- A loaded case under `wspace/data/**` (IEEE CDF, PSS/E RAW or BPA Dat)
- Prefer **Creater** mode so the agent can call `interpss_case_load`, `interpss_case_copy`,
`interpss_run_gvy`, and `interpss_case_optadj`

CLI alternative (no Chat / no working copy): `IpssCmd optadj` — see [IpssCmd.md](../../IpssCmd.md).

---



## Core ideas (short)

1. **Scan threshold vs OptAdj threshold.** The scan uses a *lower* percent (50% basecase / 80%
  N-1) so near-limit branches enter the sparse sensitivity set. The LP enforces a *higher*
   limit (typically **100%** of rating).
2. **Sparse SSA path.** The runner wraps the scan in `OptAdjResultContainer` and uses the sparse
  optimizer — control gens and monitored branches come from the over-limit set, not the full
   network.
3. **Base vs copy.** A plain call redispatches the base and mutates that held model. The Chat path
  uses `onCopy: true` so the base stays pristine; each such call starts from a **fresh** copy of
   the base (call `interpss_case_copy` first). A second OptAdj does not inherit a prior
   `applyAndSolve` dispatch unless you deliberately chain without refreshing.
4. **DCLF, not AC OPF.** Confirm stressed solutions with ACLF when it matters (`applyAndSolve`
  does that in one step).
5. **Config.** Thresholds, contingency/monitor pairs, and solver knobs live in
  `OptAdjRunConfig` / optional `config/opt_adj_run.json` beside `ca_run.json`. Mode is a call
   argument (`optAdjType`), not a file key. Tool scalars override the file; an unset monitor
   pair is seeded from `ca_run.json` (**0.9.11+**).

---



## Workflow overview

```text
1. Load case
2. Apply gen P limits + branch ratingMva1 on the base  (if the case file does not already have them)
3. interpss_case_copy
4. interpss_case_optadj  (genAdjBoth by default in Chat; or basecase / genAdjCA_N-1, onCopy: true, applyAndSolve: true)
5. Read gen / branch OptAdj CSVs under result/copied  (or the card’s Explore results tables)
6. Optional follow-on ACLF/CA on the copy if you need more than the applied solve already wrote
```

Natural-language prompts the agent can map to tools:


| You say                                          | Typical tools / skills                               |
| ------------------------------------------------ | ---------------------------------------------------- |
| Load the IEEE39 case                             | `$ipss-case-load` / `interpss_case_load`             |
| Apply IEEE39 gen limits and branch ratings       | `$ipss-case-script` / `interpss_run_gvy`             |
| Relieve basecase + N-1 overloads (combined)      | `$ipss-adj-optgenp` / `optAdjType: genAdjBoth`       |
| Relieve basecase overloads by redispatching gens | `$ipss-adj-optgenp` with `optAdjType: genAdjBaseCase` |
| Relieve N-1 overloads by redispatching gens      | `$ipss-adj-optgenp` with `optAdjType: genAdjCA_N-1`  |
| Confirm with AC load flow                        | `$ipss-case-aclf` / `interpss_run_aclf`              |


---



## Case setup (IEEE39)

Shared fixture for both OptAdj modes. Java: `IEEE39_Sample_Data.createTestCaseNetwork()`.
Groovy: `wspace/data/ieee/ieee39/scripts/ieee39_limit_setup.gvy`.


| Setting                  | Value                                 |
| ------------------------ | ------------------------------------- |
| Case file                | `wspace/data/ieee/ieee39/ieee39.ieee` |
| Zero-P contribute gens   | Cleared                               |
| `Bus39-G1` P limit       | `[0, 10.0]` pu                        |
| `Bus38-G1` P limit       | `[0, 8.3]` pu                         |
| Other gens P limit       | `[0, 7.0]` pu                         |
| Line `ratingMva1`        | 600 MVA                               |
| Transformer `ratingMva1` | 800 MVA                               |


Without these, the IEEE-39 demos do not show meaningful overloads (and the Chat tool refuses).

---



## Example C — Basecase OptAdj: IEEE39

**Goal:** Reduce pre-contingency branch loadings that exceed rating by redistributing gen P.


|               |                                                                                                                      |
| ------------- | -------------------------------------------------------------------------------------------------------------------- |
| Case          | `wspace/data/ieee/ieee39/ieee39.ieee`                                                                                |
| Config        | `optAdjType: genAdjBaseCase`, scan **50%**, enforce **100%**                                                         |
| Limits script | `ieee39_limit_setup.gvy`                                                                                             |
| Result files  | `result/copied/ieee39_copy_DF_optadj_gen.csv`, `…_optadj_branch.csv` (Chat path); base run writes under `result/` without `_copy` |




### Steps in Chat

```text
/ipss-case-load wspace/data/ieee/ieee39/ieee39.ieee; apply wspace/data/ieee/ieee39/scripts/ieee39_limit_setup.gvy; Run Loadflow; List overloading branches
/ipss-adj-optgenp basecase
```

Equivalent tool sequence:

```text
interpss_case_load({ case: 'wspace/data/ieee/ieee39/ieee39.ieee' })
interpss_run_gvy({ script: 'ieee39_limit_setup.gvy', reload: true })
interpss_case_copy()
interpss_case_optadj({ optAdjType: 'genAdjBaseCase', onCopy: true, applyAndSolve: true })
```

Defaults when thresholds are omitted: scan **50%**, OptAdj **100%**.

### What to expect

- Card summary: mode, both thresholds, `scanned`, `overLimitBefore` → `overLimitAfter`,
`controlGens` / `gensAdjusted`, plus `aclfRan` / `aclfConverged` when `applyAndSolve` is on.
- **Explore results:** Gen adjustments (`adjP` in MW) and Branch loading
(`loadingBeforePct` / `loadingAfterPct`).
- On the IEEE 39 fixture with the limit script applied, expect several generators with material
`adjP` and peak monitored loading reduced toward (or under) 100%. Exact counts depend on the
library build; see [gen_opt_adjustment.md](../gen_opt_adjustment.md) for regression anchors.

---



## Example D — N-1 OptAdj: IEEE39

**Goal:** Reduce post-contingency loadings for single branch outages by redistributing gen P.


|               |                                                               |
| ------------- | ------------------------------------------------------------- |
| Case          | `wspace/data/ieee/ieee39/ieee39.ieee`                         |
| Config        | `optAdjType: genAdjCA_N-1`, scan **80%**, enforce **100%**     |
| Contingencies | All N-1 (branches not on the reference bus), or a listed JSON |




### Steps in Chat

```text
/ipss-case-load wspace/data/ieee/ieee39/ieee39.ieee; apply wspace/data/ieee/ieee39/scripts/ieee39_limit_setup.gvy; Run CA N-1; List overloading branches (max 10)
/ipss-adj-optgenp CA N-1
```

Equivalent tool sequence:

```text
interpss_case_load({ case: 'wspace/data/ieee/ieee39/ieee39.ieee' })
interpss_run_gvy({ script: 'ieee39_limit_setup.gvy', reload: true })
interpss_case_copy()
interpss_case_optadj({ optAdjType: 'genAdjCA_N-1', onCopy: true, applyAndSolve: true })
# or a listed contingency set:
# interpss_case_copy()
# interpss_case_optadj({ optAdjType: 'genAdjCA_N-1', onCopy: true, contingencyFile: 'sub_115kV.json' })
```

Defaults when thresholds are omitted: scan **80%**, OptAdj **100%**.
`contingencyFile` is rejected in basecase mode. Refreshing the copy before N-1 means the scan
starts from the pristine base (not from a prior basecase OptAdj dispatch) unless you deliberately
chain without a new copy.

### What to expect

- `contingencies` ≈ 45 on IEEE 39 (non-ref branches); `outageBranchId` filled in the branch CSV.
- Peak contingency loading on the SSA-tracked pairs drops after redispatch; some pairs may remain
above 100% when gen limits bind — that is normal for the LP.
- Prefer the card’s tables over pasting CSV rows into Chat.

---



## Example E — Combined OptAdj (`genAdjBoth`): IEEE39

**Goal:** Relieve both pre-contingency and post-contingency overloads in **one** LP (Chat skill default).


|               |                                                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Case          | `wspace/data/ieee/ieee39/ieee39.ieee`                                                                                    |
| Config        | `optAdjType: genAdjBoth`, scan **80%** (both families), enforce **100%**                                                 |
| Sample        | `IEEE39_OptBoth_SsaResult_Sparse_Sample`                                                                                 |
| Result files  | Same pair as C/D: `result/copied/ieee39_copy_DF_optadj_gen.csv` / `…_optadj_branch.csv` (last run wins, **0.9.4+**)      |


### Steps in Chat

```text
/ipss-case-load wspace/data/ieee/ieee39/ieee39.ieee; apply wspace/data/ieee/ieee39/scripts/ieee39_limit_setup.gvy
/ipss-adj-optgenp
```

Equivalent tool sequence:

```text
interpss_case_load({ case: 'wspace/data/ieee/ieee39/ieee39.ieee' })
interpss_run_gvy({ script: 'ieee39_limit_setup.gvy', reload: true })
interpss_case_copy()
interpss_case_optadj({ optAdjType: 'genAdjBoth', onCopy: true, applyAndSolve: true })
```

### What to expect

- Branch CSV mixes basecase rows (empty `outageBranchId`) and N-1 pairs; `loadingType` is
  `Basecase` or `N-1` (**0.9.10+**).
- Card labels the combined inputs (`basecase + all N-1 outages`, **0.9.3+**).
- Diagram **CopiedCase** tooltips show both OptAdj family lines from that one file (**0.9.5+** /
  **0.9.10+**).

---



## Reading OptAdj results


| Field / file                         | Meaning                                                                                                                                                                                                                   |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `overLimitBefore` / `overLimitAfter` | Entries at or above the OptAdj threshold, before and after                                                                                                                                                                |
| `controlGens` / `gensAdjusted`       | Generators considered / moved by a material `adjP`                                                                                                                                                                        |
| `<stem>_DF_optadj_gen.csv`           | `genName, genP, adjP, limitMax, limitMin` — MW; largest `adjP` first. **One pair for every mode since 0.9.4** (`_N1` / `_both` infixes retired; the last run of a case wins) |
| `<stem>_DF_optadj_branch.csv`        | `branchId, outageBranchId, loadingType, limitMW, …, loadingBeforePct, loadingAfterPct` — `outageBranchId` empty for a basecase row, named for an N-1 pair; `loadingType` is `Basecase` / `N-1` (**0.9.10+**); copy runs write the same pair with the `<stem>_copy` prefix under `result/copied` |
| `<stem>_optadj.json`                 | The effective `OptAdjRunConfig` for that run — `optAdjType`, resolved scan / enforce thresholds, contingency and monitor inputs, `sparseSenMatrix`, `threads` — under `result/copied` with the `<stem>_copy` prefix |


Suggested follow-on: `$ipss-case-aclf` / `$ipss-case-ca` on the redispatched model. After a Chat
copy run with `applyAndSolve`, the copy already holds the adjusted dispatch and ACLF tables sit
beside the OptAdj pair under `result/copied`. Use `reload: true` (or a fresh load) only when you
need the file’s original dispatch on the base.

---



## Checklist for OptAdj on your own case

1. Confirm every active generator has a **P gen limit** and every branch has **ratingMva1**.
2. Decide **combined** (`genAdjBoth`, Chat default), **basecase**, or **N-1**.
3. Optionally persist defaults in `config/opt_adj_run.json` (including monitor pair); override per call with tool args.
4. For Chat what-ifs: `interpss_case_copy` → `optadj` with `onCopy: true` and `applyAndSolve: true`.
5. Run OptAdj → read gen / branch CSVs (or the card) → optional further ACLF/CA confirm.
6. Remember: plain OptAdj mutates the base; copy runs leave the stored case alone. Each
  `onCopy` call needs its own preceding `interpss_case_copy`. The last OptAdj mode wins the CSV pair.

---



## Common pitfalls


| Symptom                                          | Likely cause                                                          | What to do                                                                       |
| ------------------------------------------------ | --------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Voltage moves the wrong way after raising load Q | Injection/load convention mixed up                                    | Reduce load Q to raise V; use `J = −M` for Newton                                |
| B″ window looks good but ACLF misses the band    | Stressed bus / Q-limited gens                                         | Size from AC secants or re-measure `J` each pass                                 |
| Numbers drift between identical Q values         | Reused copy after control adjustments                                 | Call `interpss_case_copy()` before each comparative solve                        |
| Same Q values now give a lower voltage           | A diverged ACLF left the generators switched to `GenPQ` at constant Q | Refresh the copy (`interpss_case_copy()`) before applying — a load-only script cannot restore PV |
| Aggregate `bus.loadQ` change has no effect       | Contribute gen/load model                                             | Edit `getContributeLoad(loadId).loadCP`                                          |
| Next load restores old Q                         | Edit never written to disk                                            | Update the case file or re-run the adjuster script                               |
| Result CSVs look “old” after another ACLF        | Each ACLF overwrites its target folder                                | Re-read CSVs / regenerate reports after the final solve; copy runs use `result/copied` |
| Base case changed during a what-if               | Script or solve ran without `onCopy: true`                            | Reload/copy, then re-apply on the copy only                                      |
| `no working copy; run interpss_case_copy first`  | `onCopy: true` without a prior copy                                   | Call `interpss_case_copy` immediately before the tool                            |
| OptAdj refuses: generators have no P gen limit   | Missing `pGenLimit`                                                   | Run the case’s limit-setup script (IEEE39: `ieee39_limit_setup.gvy`)             |
| OptAdj refuses: branches have no rating MVA 1    | Missing `ratingMva1` / `LimMvaA`                                      | Same — rate branches before the scan                                             |
| `a basecase OptAdj run has no contingencies`     | `contingencyFile` passed with `genAdjBaseCase`                        | Drop the file, or switch to `genAdjCA_N-1`                                        |
| ACLF/CA still show pre-OptAdj dispatch           | Ran without `applyAndSolve`, or reloaded / refreshed the copy         | Pass `applyAndSolve: true`, or re-apply from the gen CSV; do not refresh if you want the redispatched state |
| Some N-1 pairs still above 100% after OptAdj     | Gen P limits / LP feasibility                                         | Normal when limits bind; check `adjP` and tighten ratings or widen gen limits    |


---



## Related

- [load-q-adjustment.md](../load-q-adjustment.md) — load-Q method, conventions, IEEE14 walkthroughs
- [gen_opt_adjustment.md](../gen_opt_adjustment.md) — OptAdj method, samples, SSA/null paths, anchors
- [working_copy_scenario_approach.md](../diagnosis/working_copy_scenario_approach.md) — working-copy what-if pattern
- [oneline_diagram_user_guide.md](oneline_diagram_user_guide.md) — Diagram tab OptAdj loading tooltips (0.7.7+); CopiedCase source for copy results
- [dsh_plugin_user_guide.md](dsh_plugin_user_guide.md) — InterPSS tab, Chat tools, OptAdj overview
- [batch_chat_user_guide.md](batch_chat_user_guide.md) — batch `/ipss-sim` style runs
- [IpssCmd.md](../../IpssCmd.md) — CLI `optadj` subcommand
- [Release-V1.1.0.md](../release_note/Release-V1.1.0.md) — current line; OptAdj trail in [Release-V1.0.0.md](../release_note/Release-V1.0.0.md) / [Release-V0.9.16.md](../release_note/Release-V0.9.16.md) / [Release-V0.7.15.md](../release_note/Release-V0.7.15.md)
- [interpss-tools.md](../interpss-tools.md) — current package **1.1.0** changelog
- Skills: `$ipss-adj-aclf-loadq` (load-Q), `$ipss-adj-optgenp` (gen redispatch), `$ipss-case-load`,
`$ipss-case-copy`, `$ipss-case-aclf`, `$ipss-case-ca`, `$ipss-case-script`, `$ipss-case-summary`
- Load-Q Example A scripts: `wspace/data/ieee/Ieee14Bus_LargeLoadQ/scripts/`
- Load-Q Example B scripts: `wspace/data/ieee/Ieee14Bus_LargeLoadQ2/scripts/`
- OptAdj IEEE39 limits: `wspace/data/ieee/ieee39/scripts/ieee39_limit_setup.gvy`
- OptAdj samples: `src/main/java/org/interpss/sample/optadj/`
  (`IEEE39_OptBasecase_SsaResult_Sparse_Sample`, `IEEE39_OptN1Scan_SsaResult_Sparse_Sample`,
  `IEEE39_OptBoth_SsaResult_Sparse_Sample`)
