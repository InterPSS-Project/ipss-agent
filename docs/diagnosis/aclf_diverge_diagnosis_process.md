# AC Load Flow Divergence Investigation Process

A repeatable procedure for the most common "the load flow stopped working" call: a case that used
to solve now reports `Converged: false`, or reports a solution whose voltages are impossible. The
goal is to decide **which of three things happened** before changing anything:

| Diagnosis | What it looks like | What to do |
| --- | --- | --- |
| **No solution exists** (past the P–V nose) | Diverges only above some load level; below it the curve turns over | Reduce the demand, add reactive support, or reinforce the path |
| **Data error** (a load/gen/tap typo or a stale file) | A single field differs from the reference case | Fix the data |
| **Model/config masking** | "Converges" to 0.0 pu, or to a state the solver reached by shedding load | Fix the load model / config before believing any number |

Worked example throughout: **`wspace/data/ieee/Ieee14Bus_issue/ieee14_issue1.ieee`**, an IEEE
14-bus case whose 35 kV pocket loads were edited far past the network's transfer limit. Outcome:
the case has **no solution above ≈116 MVAr** at Bus 14, where that bus sits at **0.535 pu**.

---

## Quick reference

| Step | Question it answers | Evidence to collect |
| --- | --- | --- |
| 1. Reproduce | Does it fail, and where? | `Converged`, the dP/dQ mismatch bus, generation/load |
| 2. Verify the input | Am I solving the file on disk? | file mtime, a forced re-parse, a value probe |
| 3. Diff the case | What changed vs the reference? | line-level diff of the `.ieee` |
| 4. Check config + load model | Is the model hiding the collapse? | `aclf_run.json`; `PLoadTotal` vs `PLoad` |
| 5. Bracket and bisect | Where is the limit? | V vs Q sweep on the working copy, last converged / first failed |
| 6. Validate the limit point | Is the limit state physical? | PV buses at setpoints, branch flows, Q balance |
| 7. Interpret | How far past the limit, and what remedy? | distance to the fold, size of the fix |

---

## 0. Facts the workflow relies on

- **Case resolution**: an explicit `case` argument, else the InterPSS tab selection, else whatever
  the bridge holds. Pass `case` explicitly whenever the tab could have moved.
- **The bridge caches the parsed model.** `runAclfOnBase` solves the held base network, and
  `caseInfo` — behind `interpss_case_load` / `interpss_network_info` — reuses the parse when the path
  matches its own `lastLoadedAbs`. **Editing a case file on disk does not change what the next run
  solves.**
- **Base and working copy are separate slots.** `interpss_case_copy` deep-copies the base into
  `aclfNetCopy` (named after the network, e.g. `IEEECDF Loadflow Case_copy`); `interpss_run_aclf` and
  `interpss_run_gvy` with `onCopy: true` — and the reads, `summary` and `network info` — use that copy.
  Any load or `reload: true` replaces the base and **clears the copy**.
- **Run config**: `<case folder>/config/aclf_run.json` when it exists, otherwise
  `<project>/config/aclf_run.json`. Two cases in the same folder can therefore solve under
  different load models.
- **Artifacts**: base runs write `<case>/result/<stem>_DF_*.csv` and `<stem>_network_info.txt`; copy
  runs write `<stem>_copy_*` under `<case>/result/copied/`. Both are overwritten by every run.

---

## 1. Reproduce the failure and capture it

```text
interpss_case_load({case: "data/ieee/Ieee14Bus_issue/ieee14_issue1.ieee"})
interpss_run_aclf   ({case: "data/ieee/Ieee14Bus_issue/ieee14_issue1.ieee"})
```

Record the card verbatim — the mismatch bus names the electrical neighbourhood of the problem:

```text
=====Aclf Network Information:=====
Number of Active Buses: 14
Number of Active Branches: 20
Total Generation (MW): -673.81        <-- impossible: a divergence artefact
Total Load (MW): 259.00
PV bus limit controls: 4

===== Loadflow Run Information:=====
Loadflow converged: false
Max Mismatch: dPmax :  48.1180 at Bus : Bus9,     dQmax : 147.89493 at Bus : Bus14
```

Then check whether the returned state is *physical* at all — read the bus CSV of the failed run:

| Bus | Voltage (pu) | Reading |
| --- | --- | --- |
| 4, 5 | 1.358, 1.310 | above anything the grid can produce |
| 9, 13 | 2.331, 2.034 | non-physical |
| 14 | 5.118 | non-physical |
| 1, 2, 3, 6, 8 | 1.060, 1.045, 1.010, 1.070, 1.090 | still at their setpoints |

The PV buses holding their setpoints while the PQ island runs to 2–5 pu is the signature of NR
wandering off on a diverging iterate: the negative generation and the huge mismatch are the same
fact, not a dispatch result. **Never quote a total from a non-converged run.**

---

## 2. Confirm you are solving the file on disk

The most expensive mistake in this workflow is diagnosing a model that the tool no longer reads.
Because the bridge reuses the held model by path, a case edited after the last load keeps being
solved in its *old* state.

In the worked example the file was edited twice mid-investigation:

| Time | Bus 13 Q | Bus 14 Q | Consequence if unnoticed |
| --- | --- | --- | --- |
| 15:08 (yesterday) | 30.8 | 40.0 | solved at 0.836 pu |
| 15:54 | 50.8 | 80.0 | solved at 0.399 pu only via load relaxation |
| 08:09 (today) | 50.8 | **150.0** | no solution — the run under investigation |

Force a re-parse and prove the value with a one-line Groovy probe (a no-op edit is the only
reliable reload path; `interpss_case_load` reports "already loaded" and does *not* re-read):

```text
interpss_run_gvy({
  case:   "data/ieee/Ieee14Bus_issue/ieee14_issue1.ieee",
  reload: true,
  script: 'return "re-parsed: Bus14 loadQ = " + ' +
          'aclfnet.getBus("Bus14").getContributeLoad("Bus14-L1").loadCP.imaginary + " pu"'
})
```

```text
Returned: re-parsed: Bus14 loadQ = 1.5 pu        <-- 150 MVAr, the file's current value
```

Checklist before trusting any run: file mtime, the probe value, and — if the case is under version
control — `git status` on the case file.

---

## 3. Diff the case against its reference

With a known-good sibling case, a line diff usually names the cause outright:

```bash
diff wspace/data/ieee/Ieee14Bus/ieee14.ieee \
     wspace/data/ieee/Ieee14Bus_issue/ieee14_issue1.ieee
```

```text
15,16c15,16
<   13 Bus 13    LV  1  1  0 1.050 -15.16     13.5      5.8  ...
<   14 Bus 14    LV  1  1  0 1.036 -16.04     14.9      5.0  ...
---
>   13 Bus 13    LV  1  1  0 1.050 -15.16     13.5     50.8  ...
>   14 Bus 14    LV  1  1  0 1.036 -16.04     14.9    150.0  ...
```

Nothing else differs: same branches, same taps (0.932 / 0.969 / 0.978), same generator Q limits.
**Only reactive load at the two electrically weakest buses changed.** That converts an open-ended
debug into a specific question: *how much Q can that pocket actually serve?* — which step 5 answers.

Rule of thumb: a MW change moves angles and thermal loading; a **MVAr** change at a weak bus moves
voltages and nothing else. Confirm it from the angles — if the angle spread is unchanged while
voltages collapse, the problem is reactive and local.

---

## 4. Check the configuration and the load model before believing any "converged"

Two runs of the *same file* can report different loads because of one switch:

| Key (in `aclf_run.json`) | Default (project) | Effect |
| --- | --- | --- |
| `busLoadLowVoltAdj` | `true` | below `vConstPMin` the const-P load is treated as const-I, below `vConstIMin` as const-Z |
| `vConstPMin` / `vConstIMin` | `0.7` / `0.5` pu | the thresholds for that transition |
| `applyLimitControl`, `pvBusLimitControl` | `true` | PV buses convert to PQ at their Q limits |
| `nonDivergent` | `true` | divergence handling inside NR |
| `tolerance`, `maxIterations` | `1e-4`, `100` | stopping rule |

With relaxation **on**, demand past the nose does not fail — it is silently shed, and the run
reports success:

| Bus 14 Q (MVAr) | "Converged"? | V14 (pu) | Q actually served |
| --- | --- | --- | --- |
| 80 | yes | 0.3989 | 48.7 of 80 |
| 100 | yes | **0.0000** | **0 of 100** |
| 120 | yes | **0.0000** | 0 of 120 |
| 130 | yes | **0.0000** | 0 of 130 |
| 150 | yes | 0.2403 | 39.5 of 150 |

A zero-voltage bus serving zero load is a degenerate state, not a solution. With relaxation
**off** (as in this case's `config/aclf_run.json`) the same demands fail honestly.

The step 5 sweep inherits that same **case-folder** config — the working copy is a copy of the model,
not of the folder — so confirm the flag before sweeping.

How to tell which model a run used, from its own CSVs — compare the load's nominal P/Q with the
"total" columns actually delivered:

```text
LoadID     LoadCode  PLoadTotal  QLoadTotal  PLoad  QLoad
Bus14-L1   ConstP    0.0907      0.4870      0.149  0.800   <- 61 % of nominal Q served
Bus2-L1    ConstP    0.2170      0.1270      0.217  0.127   <- served in full
```

`QLoadTotal < QLoad` on some buses and equality on others means relaxation (or a voltage-dependent
load model) is active; the case cannot be read as a constant-power result.

---

## 5. Bracket and bisect the transfer limit

The limit is monotone in one parameter, and the solver needs a clean starting point per trial. Both
come from the bridge's **working copy**: one deep copy of the case holds every trial, a Groovy script
edits the one load under test, and each solve writes to `result/copied/`. No trial case files, and the
base case's `result/` is never touched. (Calls below abbreviate the case selector as `case`.)

### Working copy

```text
interpss_run_gvy({case, reload: true, script: 'return "pristine base"'})   # fresh parse of the file
interpss_case_copy({case})                                                 # jsonCopy -> working copy
```

The reload is not optional: step 1 solved the base case, and a copy taken from a *solved* base would
inherit its voltages — the diverged state — as every trial's starting point. Any `reload: true` also
**discards an existing copy**, so the order is always reload → copy.

The copy runs under the **case folder's** `config/aclf_run.json` — there is no scratch folder to hold
a different one — so that file must carry `busLoadLowVoltAdj: false`. The project default has it
`true` and would "solve" the sweep by shedding load (step 4).

### One trial = one script + one solve

```text
interpss_case_copy({case})                       # refresh: restart from the base-case voltages
interpss_run_gvy({
  case, onCopy: true,
  script: '''
def b = aclfnet.getBus("Bus14")
def v = b.getVoltageMag()
b.getContributeLoad("Bus14-L1").loadCP = new Complex(0.149, 1.162)
return "prev V14 = " + v + " pu -> Q14 = 116.2 MVAr"
'''
})
interpss_run_aclf({case, onCopy: true})          # solve the copy -> result/copied/
interpss_case_summary({scope: "bus", numRec: 5})  # the copy is the active net
```

- **Absolute assignment.** `loadCP = new Complex(P, Q)` sets the load in pu; it does not add to it, so
  trials cannot accumulate. `Complex` is pre-imported for scripts, `aclfnet` is the copy under
  `onCopy: true`, and `getVoltageMag()` returns the previous trial's voltage — **1.036 pu on a
  refreshed copy**, which is how you can see the start point is the base case.
- **Results never touch the base.** `onCopy: true` writes `<stem>_copy_DF_*.csv` and
  `<stem>_copy_network_info.txt` under `result/copied/`, leaving the base files from steps 1–4 alone.
- **Read from the active net.** While a copy exists, `interpss_case_summary` and
  `interpss_network_info` describe the copy rather than the base — exactly what a trial needs.
- **A failed trial poisons the copy.** On `Converged: false`, record "no solution" and run
  `interpss_case_copy` again *before* the next trial; otherwise the diverged voltages become the next
  start point.
- **The refresh is what makes each point a cold start.** Dropping it warm-starts from the previous
  solution (three calls instead of four) — fine while tracing one branch, but it can hide
  multiplicity (step 6).

### The sweep

Keep the rest of the case fixed (Bus 13 at 50.8 MVAr, as edited) and bracket [converges, diverges],
then bisect. The worked example below uses the case's `busLoadLowVoltAdj: false` config, each point a
cold start from the base-case voltages.

| Bus 14 Q (MVAr) | Converged | V14 (pu) | V14 (kV @ 35 kV) |
| --- | --- | --- | --- |
| 5 | yes | 0.9551 | 33.4 |
| 30 | yes | 0.8095 | 28.3 (lower branch — see step 6) |
| 60 | yes | 0.8744 | 30.6 |
| 90 | yes | 0.7651 | 26.8 |
| 100 | yes | 0.7145 | 25.0 |
| 105 | yes | 0.6831 | 23.9 |
| 110 | yes | 0.6434 | 22.5 |
| 112 | yes | 0.6228 | 21.8 |
| 114 | yes | 0.5964 | 20.9 |
| 115 | yes | 0.5783 | 20.2 |
| 116.0 | yes | 0.5487 | 19.2 |
| **116.2** | **yes** | **0.5350** | **18.7** |
| 116.4 | no | — | — |
| 116.6 | no | — | — |
| 117.2 | no | — | — |

**Limit ≈ 116.3 MVAr at V14 ≈ 0.53 pu**, resolved by bisection to 0.2 MVAr (about a dozen solves:
the bracket, eight halvings, then two refinement points). The requested 150 MVAr is ~34 MVAr past
the fold, which is exactly why the ACLF diverges instead of returning a low-voltage solution.

---

## 6. Validate the limit point

A converged point is only a solution if the whole state is consistent. Check, at the last
converged trial:

1. **PV buses at their setpoints** — proof the solve is on the voltage-regulated branch:
   `Bus 4 = 0.983, Bus 6 = 1.070, Bus 8 = 1.090, Bus 9 = 0.894, Bus 12 = 0.973, Bus 13 = 0.893,
   Bus 14 = 0.535`. Buses 6 and 8 are exactly at their 24 MVAr `QMax` yet still hold 1.070 / 1.090,
   so voltage control is at its edge — the binding limit is the transfer path, not a PQ conversion.
2. **The drop matches the flows** — `ΔV ≈ (P·R + Q·X)/V` reproduces every branch's drop to 3
   decimals (Bus 13→14: predicted 0.160, solved 0.160). If it does not, look for a tap, an open
   branch or bad impedance data instead of a load problem.
3. **Which element binds** — here it is the 9–14 / 13–14 line pair, which must carry the bus's
   116 MVAr **plus its own losses**; generation is not the constraint (the slack is *absorbing*
   about 14 MVAr at the limit, and the local generators are pinned at Qmax).

### Multiplicity caveat

At **30 MVAr** the cold start (the base-case voltages) converged to a *depressed* branch
(V14 = 0.8095) even though 60 MVAr solves at 0.8744. NR has several solutions to find; a non-monotone
point is usually a different branch, not a different physical answer — and because the start point
decides which one is found, a warm-started sweep can disagree with a cold-started one. Judge
monotonicity only over points whose PV buses sit at their setpoints, and if a point looks off-trend,
refresh the copy and re-solve it.

---

## 7. Interpret and choose the remedy

- **Distance to the fold**: `Q_requested − Q_max` = 150 − 116.3 ≈ **34 MVAr** short of feasibility.
- **Feasible is not acceptable**: 60 MVAr already leaves Bus 14 at 0.87 pu, so supporting a normal
  voltage band at 50–60 MVAr needs local reactive support of the same order as the load itself.
  Size it with a re-solve (see `docs/load-q-adjustment.md`), not by extrapolating the curve.
- **Remedies, in order of cost**: correct the data if the number is a typo; add capacitors /
  STATCOM at the bus; reinforce the feeder pair or the 132/35 transformation; then re-run this
  same sweep to confirm the new limit (the fold moves, the shape does not).
- **What not to conclude**: a `Converged: true` from a run with relaxation on is not evidence the
  load is served; and a negative total generation is not a dispatch — it is a diverged iterate.

---

## Reading the result artifacts

| File / field | Use | Watch for |
| --- | --- | --- |
| `_network_info.txt` — `Loadflow converged` | pass/fail of the solve | "converged" under relaxed loads is meaningless |
| `_network_info.txt` — `Total Generation/Load` | quick balance | can come from a different iterate than the CSVs; reconcile against branch flows |
| `_DF_bus.csv` — `VoltMag`, `VoltAng` | voltages; angle spread separates MW from MVAr problems | non-physical values on a failed run |
| `_DF_bus.csv` — `GenP/GenQ`, `LoadQ` | injections as booked at the bus | the slack `GenP` column can hold the pre-solve schedule, not the solved output |
| `_DF_branch.csv` — `PFrom2To`, `QFrom2To`, `Flow@FromSide` | pu on a 100 MVA base → ×100 for MW/MVAr | reading them as MW hides a 100× error |
| `_DF_load.csv` — `PLoadTotal` vs `PLoad` | whether loads were served in full | a shortfall means relaxation / voltage-dependent models |
| `_DF_gen.csv` — `QGen` vs `QMax` | saturation of voltage control | `QGen == QMax` on every PV bus explains a flat, depressed profile |
| `<case>/result/copied/<stem>_copy_*` | the working copy's trial results | only the last trial — each solve overwrites them |

Two consistency checks are worth running on any important conclusion:

```text
sum(branch P_from + P_to)  ==  generation − load        (loss conservation)
sum(branch Q_from + Q_to)  ==  sum Q_gen + sum shunt − sum Q_load
```

In this session both checks caught stale summary numbers (the info block reporting 274.28 MW
generation where the flows balanced at 285.5 MW, and a bus CSV slack of 232.4 MW where the flows
required 237.1 MW). When they disagree, the branch flows are the physical truth.

---

## Reproduction, end to end

```text
1  interpss_case_load(case)                       # registers the case with the bridge
2  interpss_run_gvy(case, reload=true, probe)     # force a re-parse, prove the edited value
3  interpss_run_aclf(case)                        # reproduce: not converged, mismatch bus
4  diff(base, case)                               # isolate the edited fields
5  read <case>/config/aclf_run.json               # confirm the load model (busLoadLowVoltAdj)
6  interpss_run_gvy(reload=true) + interpss_case_copy(case)   # pristine base, then a working copy
7  per trial: copy(refresh) -> gvy(set Q, onCopy) -> aclf(onCopy) -> summary(bus)
8  write the collected points to result/q14_max_loadability.csv
```

Deliverable from the worked example: `wspace/data/ieee/Ieee14Bus_issue/result/q14_max_loadability.csv`
(columns: `bus14_Q_MVAr, load_model, converged, bus14_V_pu, served_Q14_MVAr, note`). It is recorded
from the sweep's tool results, not written by a tool.

---

## Pitfalls

| Symptom | Cause | Check / fix |
| --- | --- | --- |
| Results unchanged after editing the case | bridge reuses the held model by path | force a re-parse and probe a value (step 2) |
| `Converged: true` at a nonsense voltage | `busLoadLowVoltAdj` relaxed the load | compare `PLoadTotal` with `PLoad`; set the flag `false` for loadability work |
| Negative total generation | diverged iterate, not a solution | ignore the totals; read the mismatch bus |
| `Total Load` ≠ the sum of the case's loads | relaxation active, or a stale summary | reconcile with `_DF_load.csv` and the branch flows |
| Curve not monotone | an earlier point landed on the depressed branch | keep only points with PV buses at setpoints |
| Limit moves between runs | taps / PV→PQ switching at Q limits | compare `_DF_gen.csv` `QGen` vs `QMax` at each point |
| Case "solves" at one Q and fails at a nearby one | the fold is steep; 0.2 MVAr resolution is needed | bisect, do not sample |
| `onCopy` run fails: "no working copy" | never copied, or a load/`reload` cleared it | `interpss_case_copy` before the trial |
| Summary/network info describe an unexpected state | a working copy is active | while a copy exists those reads report the copy |
| The next trial starts from the previous solution | the refresh was skipped | copy per trial for the cold-start table |
| A copy starts from a diverged state | the base was solved before copying | `reload: true`, then copy |

## Related

- `.agents/skills/ipss-case-aclf/SKILL.md` — the run/solve skill this process starts from
- `.agents/skills/ipss-case-copy/SKILL.md` — the working-copy tool this sweep is built on
- `working_copy_scenario_approach.md` — the generic copy + Groovy method behind this process
- `docs/interpss-tools.md` — `interpss_case_copy` / `onCopy` reference (result paths, errors)
- `.agents/skills/ipss-case-script/SKILL.md` — forcing a re-parse and probing values with Groovy
- `docs/load-q-adjustment.md` — sizing the reactive fix once the limit is known
- `docs/oneline-diagram-process.md` — drawing the case for a review of where the pocket sits
- `aclf_low_voltage_diagnosis_process.md` — the same case when it converges but runs low

## Appendix — sweep data

The `ConstP` rows are cold-start solves under the case's `busLoadLowVoltAdj: false` config, which is
why 30 MVAr sits on the depressed branch while 60 MVAr does not. The copy-based procedure in step 5 is
equivalent to the file-based sweep that first produced the table (both start NR from the base-case
voltages): the four points re-checked on the working copy — 60, 116.0, 116.2 and the 116.4 failure —
reproduce to 1e-4 pu. The `relaxed` rows repeat step 4's experiment (flip the flag to `true` on a copy)
and are kept only to show what "converged" means once the load is being shed.

```text
bus14_Q_MVAr,load_model,converged,bus14_V_pu,served_Q14_MVAr,note
5,ConstP,true,0.9551,5.0,
30,ConstP,true,0.8095,30.0,low-voltage branch
60,ConstP,true,0.8744,60.0,
90,ConstP,true,0.7651,90.0,
100,ConstP,true,0.7145,100.0,
105,ConstP,true,0.6831,105.0,
110,ConstP,true,0.6434,110.0,
112,ConstP,true,0.6228,112.0,
114,ConstP,true,0.5964,114.0,
115,ConstP,true,0.5783,115.0,
116.0,ConstP,true,0.5487,116.0,
116.2,ConstP,true,0.5350,116.2,
116.4,ConstP,false,,,no solution
116.6,ConstP,false,,,no solution
117.2,ConstP,false,,,no solution
80,relaxed (default config),true,0.3989,48.7,
100,relaxed (default config),true,0.0000,0.0,degenerate (zero-voltage) state
120,relaxed (default config),true,0.0000,0.0,degenerate (zero-voltage) state
130,relaxed (default config),true,0.0000,0.0,degenerate (zero-voltage) state
150,relaxed (default config),true,0.2403,39.5,degenerate (zero-voltage) state
```
