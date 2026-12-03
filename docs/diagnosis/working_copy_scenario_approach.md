# Working-Copy Scenario Studies with Groovy

A generic method for repeated what-if runs on an InterPSS case: one in-memory deep copy
(`aclfNetCopy`) holds the scenario, a Groovy script edits one or more parameters per trial, and the normal  
solve tools run on that copy. Nothing is written to the case folder except result files (ACLF copy  
runs land in `result/copied/`), and the base case stays pristine — so a study can run dozens of
trials without generating trial case files or disturbing the base results.

This note abstracts the mechanics used by the two diagnosis processes
(`aclf_diverge_diagnosis_process.md`, `aclf_low_voltage_diagnosis_process.md`) so the same approach  
can be applied to any parameter: a load, a generator limit, a branch rating or status, an impedance,  
a tap or combination of these parameters.

---

## When to use it — and when not to

| Use it for | Skip it for |
| --- | --- |
| Parameter sweeps (loadability, sensitivity, limit finding) | A single, permanent edit — edit the case file and reload |
| "What if this branch were out / this limit were different" repeated over points | A run you want recorded as the base case's official result |
| Trials whose results must not overwrite the case's `result/` | Anything that must survive a reload (the copy is scratch) |
| Studies where the starting point matters (cold start per point) | Read-only reporting (`summary`, `network info`) |

The copy is **scratch state**, never a deliverable. The deliverable is the table/CSV you record from
the trial outputs.

---

## The two primitives

### 1. The working copy (`aclfNetCopy`)

```text
interpss_case_copy({case})      # jsonCopy of the held base -> copy slot, named <network name>_copy
```

- One slot per loaded case. Calling it again **refreshes** the copy from the base — the cheap undo of
every scenario edit.
- Loading a case, or any `reload: true`, replaces the base and **clears the copy**.
- The copy inherits the base's bus voltages. After a fresh parse those are the case file's values;
after a base solve they are that solution. This is what decides each trial's start point.

Which model each tool actually touches while a copy exists:

| Tool                                             | Model used                                        | Notes                                                                                                                                        |
| ------------------------------------------------ | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `interpss_case_summary`, `interpss_network_info` | **the copy**                                      | the active model; they report the scenario, not the base                                                                                     |
| `interpss_run_aclf`                              | base by default; **the copy with** `onCopy: true` | copy results go to `result/copied/<stem>_copy_`*                                                                                             |
| `interpss_run_gvy`                               | base by default; **the copy with** `onCopy: true` | the scenario editor                                                                                                                          |
| `interpss_run_ca`                                | **the copy**                                      | no switch: CA follows the active model, but still writes `_DF_contingency.csv` into `result/` — move or rename it if the base's copy matters |
| `interpss_case_optadj`                           | **the base**                                      | it has no copy path; do not expect it to see scenario edits                                                                                  |

### 2. The Groovy script (`interpss_run_gvy`)

| Property | Behaviour |
| --- | --- |
| Bindings | `aclfnet` (the network), `senAlgo` (DC sensitivity on the same network) |
| Pre-imported | `Complex`, `DclfAlgoObjectFactory`, `SenAnalysisType`, `ContingencyBranchOutageType` |
| Semantics | mutates **in place**, no copy-on-eval, **no rollback** — a failing script keeps what it changed |
| Return value | whatever the script `return`s (use it to report a probe) |
| Input forms | inline source, a `.gvy` file in the case's `scripts/` dir, or an array of either applied in order |
| `onCopy` | edits the working copy; **cannot** be combined with `reload` |

Common edits and probes (JavaBean property syntax maps to the setters shown):

| Intent | Script |
| --- | --- |
| Bus load (P + jQ, pu) | `b.getContributeLoad("Bus14-L1").loadCP = new Complex(0.149, 1.162)` |
| Bus aggregate load | `b.loadP = 0.149; b.loadQ = 1.162` |
| Generator P limit | `import org.interpss.numeric.datatype.LimitType; g.pGenLimit = new LimitType(7.0, 0.0)` |
| Branch rating | `br.ratingMva1 = 600.0` |
| Branch out of service | `br.status = false` |
| Branch impedance | `br.z = new Complex(r, x)` |
| Transformer tap | `br.fromTurnRatio = 0.969` |
| Read the solved voltage | `b.getVoltageMag()` |

---

## The canonical loop

```text
setup (once)
  1  interpss_case_load({case})                     # registers the case with the bridge
  2  interpss_run_gvy({case, reload: true, script: 'return "pristine"'})   # fresh parse
  3  interpss_case_copy({case})                     # deep copy -> scenario slot

per trial (repeat)
  4  interpss_case_copy({case})                     # refresh: reset to the base state (cold start)
  5  interpss_run_gvy({case, onCopy: true, script: edit-and-probe})
  6  interpss_run_aclf({case, onCopy: true})        # solve the scenario
  7  read: interpss_case_summary({scope:"bus", numRec:5})
          or <case>/result/copied/<stem>_copy_DF_*.csv / _copy_network_info.txt

teardown
  8  interpss_run_gvy({case, reload: true, script: 'return "done"'})  # clears the copy
```

Step 2 is not optional when the base was already solved: a copy taken from a solved base starts every
trial from that solution (a diverged base starts them from garbage). `reload` first, then copy.

---

## Rules that make the results trustworthy

1. **Edit absolutely, never relatively.** `loadCP = new Complex(P, Q)` sets the value; `+=` or

   “scale by 0.9” accumulates across calls and makes trials non-reproducible.
2. **One parameter per trial.** Everything else stays as the base has it, so a difference between two

   trials is attributable.
3. **Probe the previous value inside the edit script.** `return "prev V = " + b.getVoltageMag()`

   reports the start point of the trial you are about to run; on a refreshed copy it should equal the
    base value — that is how you know the refresh worked.
4. **Refresh for a cold start, skip it for speed.** A refresh makes the trial independent of history

   (reproducible, matches a table built point by point). Skipping it warm-starts from the previous
    solution: cheaper (one call fewer) and fine while tracing one branch, but it can hide multiple
    solutions — a point can then look non-monotone or converge where the cold start failed.
5. **Refresh after a failure.** A diverged solve leaves the copy in a non-physical state; the next

   trial would start from it.
6. **Read the active model, and know what that means.** While a copy exists, `summary` and

   `network info` describe the copy; `run_aclf` without `onCopy` still solves the base, so a base run
    followed by a summary reads two different models. Prefer the copy's own CSV when a number matters.
7. **The solver options are the case's.** A copy run uses `<case>/config/aclf_run.json` (else the

   project default). For a loadability or feasibility study, set `busLoadLowVoltAdj: false`, otherwise
    stressed points "converge" by shedding load.
8. **Do not quote the scenario as the case.** Base `result/` and `result/copied/` are separate; the

   card and the CSVs say which is which.

---

## Reading the outcome

| Signal | Where | Meaning |
| --- | --- | --- |
| `Converged` | ACLF card | solved / no solution at this point |
| `Max Mismatch` + bus | ACLF card | which bus and variable carry the violation |
| `Total Load` vs the case's nominal load | card, `_DF_load.csv` | if it is lower, the load model is relaxing — not a constant-power result |
| Ranked voltages | `interpss_case_summary({scope:"bus"})` | the scenario's profile |
| Branch flows / gen Q | `result/copied/*_DF_branch.csv`, `*_DF_gen.csv` | saturation, overload, which element binds |
| Node balance | the same CSVs | `Σ(branch P_out+P_in) = gen − load`; `Σ Q = ΣQ_gen + ΣQ_shunt − ΣQ_load` — reconcile before quoting totals |

Two habits keep conclusions honest: check that the loads were served in full, and check that the PV
buses are still at their setpoints. A converged point where the PV buses have drifted is on a
different solution branch, not a data point on the one you meant to trace.

---

## Bracketing and bisection

When the question is *"does a solution exist at X?"*, convergence itself is the outcome function:

1. **Bracket**: find one value that solves and one that does not, changing only the parameter.
2. **Halve until the bracket is finer than your tolerance** (0.2 MVAr was enough for a 14-bus pocket

   whose fold sat near 116 MVAr — a dozen solves).
3. **Keep the last converged point as the result** and quote the parameter *and* the state there

   (voltage, flows, which element binds).
4. **Expect multiplicity.** Non-monotone points are usually a different solution branch. Prefer cold

   starts for the bracket, and drop any point whose PV buses are not at their setpoints.

For parameter studies that need a curve rather than a limit, sample both sides of the interesting
region and keep the same start policy across all points.

---

## Failure handling

| Symptom | Cause | Action |
| --- | --- | --- |
| `onCopy` fails "no working copy" | never copied, or a load/reload cleared it | `interpss_case_copy` |
| `onCopy` fails "the working copy is for …" | the copy belongs to another loaded case | load this case, copy again |
| `reload` rejected with `onCopy` | the tools refuse the combination by design | reload, then copy, then run |
| Trial converges to a nonsense voltage | relaxation on, or a warm start on a bad branch | check `PLoadTotal` vs `PLoad`; refresh and re-solve |
| Results identical after editing | the script targeted the base while the run used the copy (or vice versa) | check `onCopy` on both calls |
| OptAdj ignores the scenario | OptAdj has no copy path | run it on the base after making the edit permanent, or accept that it does not see copy edits |

---

## Cost

A trial is 3–4 tool calls (refresh, edit, solve, read) and no case file to write or clean up. A
12-point bisection is therefore ~40 calls and leaves nothing behind except `result/copied/`, which
the next `onCopy` run overwrites. The alternative — a generated case file per point — is one process
spawn per point plus files to clean up, and it puts trial cases where the InterPSS tab lists cases.

---

## Template

```groovy
// one trial: set one parameter, probe the previous state, let the tool solve
def monitor = aclfnet.getBus("Bus14")
def before  = monitor.getVoltageMag()
monitor.getContributeLoad("Bus14-L1").loadCP = new Complex(0.149, 1.162)   // absolute, pu
return "prev V14 = " + before + " pu -> Q14 = 116.2 MVAr"
```

```text
interpss_case_copy({case})                 # refresh (drop for a warm start)
interpss_run_gvy({case, onCopy: true, script: <above>})
interpss_run_aclf({case, onCopy: true})
interpss_case_summary({scope: "bus", numRec: 5})
```

Record each row as `parameter, converged, monitor quantity, note` and keep it next to the case's
results when the study is an artifact (for example `result/q14_max_loadability.csv` in the worked
example).

---

## Worked applications

- `aclf_diverge_diagnosis_process.md` — uses this loop to find a P–V nose: bracket, bisect, validate
the limit point, then interpret the distance past it.
- `aclf_low_voltage_diagnosis_process.md` — uses the same primitives to compare a degraded profile
with the reference case and attribute the drop per branch.
- `docs/load-q-adjustment.md` — the packaged measure → size → apply loop, which edits a load Q the
same way (there on the base, as a fix rather than a scenario).
