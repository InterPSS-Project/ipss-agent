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
| 5. Bracket and bisect | Where is the limit? | V vs Q sweep, last converged / first failed |
| 6. Validate the limit point | Is the limit state physical? | PV buses at setpoints, branch flows, Q balance |
| 7. Interpret | How far past the limit, and what remedy? | distance to the fold, size of the fix |

---

## 0. Facts the workflow relies on

- **Case resolution**: an explicit `case` argument, else the InterPSS tab selection, else whatever
  the bridge holds. Pass `case` explicitly whenever the tab could have moved.
- **The bridge caches the parsed model.** `runAclf` reuses the held network when the case path
  matches (`IpssAgentBridge.runAclf`: `loadedInput.equals(absoluteCasePath)`), and `caseInfo` —
  behind `interpss_case_load` / `interpss_network_info` — reuses when the path matches its own
  `lastLoadedAbs`. **Editing a case file on disk does not change what the next run solves.**
- **Run config**: `<case folder>/config/aclf_run.json` when it exists, otherwise
  `<project>/config/aclf_run.json`. Two cases in the same folder can therefore solve under
  different load models.
- **Artifacts**: `<case>/result/<stem>_DF_bus.csv|_DF_branch.csv|_DF_gen.csv|_DF_load.csv` and
  `<stem>_network_info.txt`, all overwritten by every run.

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

Two facts make this cheap: the limit is monotone in one parameter, and the solver only needs a
fresh case file per trial.

### Scratch workspace

Do **not** edit the case under investigation, and do not leave trial cases in a folder the
InterPSS tab lists. Use a subfolder with its own config, then delete it:

```text
wspace/data/ieee/Ieee14Bus_issue/bisect/
├── config/aclf_run.json      # project default with busLoadLowVoltAdj: false
├── q005.ieee ... q150.ieee   # generated: only Bus 14's load Q differs
└── result/<stem>_*           # per-trial outputs, one stem per trial
```

Generate each trial by replacing **one whitespace token** in the Bus 14 record — line index 15
(0-based) of the `.ieee`, token 10 (0 = bus number, 7 = VM, 8 = VA, 9 = load P, **10 = load Q**):

```python
line = src[15]
spans = [(m.start(), m.end()) for m in re.finditer(r'\S+', line)]
lines[15] = line[:spans[10][0]] + f"{q:.4f}" + line[spans[10][1]:]
```

Solve each trial with the CLI from the project root (one JVM per point, ~2 s, no bridge state):

```bash
java -jar target/ipss-agent-cmd-1.0.0-uber.jar aclf ieee \
     data/ieee/Ieee14Bus_issue/bisect/q120.ieee
```

Read `<stem>_network_info.txt` (`Loadflow converged:`) and `<stem>_DF_bus.csv` (`VoltMag` of the
monitor bus) per trial.

### The sweep

Keep the rest of the case fixed (Bus 13 at 50.8 MVAr, as edited) and bracket [converges, diverges],
then bisect. The worked example, with `busLoadLowVoltAdj: false`:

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

At **30 MVAr** the flat start converged to a *depressed* branch (V14 = 0.8095) even though 60 MVAr
solves at 0.8744. NR has several solutions to find; a non-monotone point is usually a different
branch, not a different physical answer. Discard it (or re-solve from a nearby converged state) and
judge monotonicity only over points whose PV buses sit at their setpoints.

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
6  sweep Q in a scratch folder with the CLI       # bracket + bisect to 0.2 MVAr
7  delete the scratch folder                      # leave only the summary CSV
```

Deliverable from the worked example: `wspace/data/ieee/Ieee14Bus_issue/result/q14_max_loadability.csv`
(columns: `bus14_Q_MVAr, load_model, converged, bus14_V_pu, served_Q14_MVAr, note`).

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

## Related

- `.agents/skills/ipss-case-aclf/SKILL.md` — the run/solve skill this process starts from
- `.agents/skills/ipss-case-script/SKILL.md` — forcing a re-parse and probing values with Groovy
- `docs/load-q-adjustment.md` — sizing the reactive fix once the limit is known
- `docs/oneline-diagram-process.md` — drawing the case for a review of where the pocket sits
- `aclf_low_voltage_diagnosis_process.md` — the same case when it converges but runs low

## Appendix — sweep data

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
