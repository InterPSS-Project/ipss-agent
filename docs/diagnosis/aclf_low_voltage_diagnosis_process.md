# AC Load Flow Low-Voltage Diagnosis Process

A repeatable procedure for the opposite failure to `aclf_diverge_diagnosis_process.md`: the load flow
**converges**, but a group of buses sits below its voltage band. The question is never "which bus is
lowest" — it is *what reactive power is being moved, across which impedances, and why no voltage
source is holding the bus up*.

Worked example: **`wspace/data/ieee/Ieee14Bus_issue/ieee14_issue.ieee`**, an IEEE 14-bus case whose
35 kV pocket (buses 6–14) was loaded with far more MVAr than the base case. Two snapshots were
diagnosed in sequence, both with the same signature:

| Snapshot | Bus 13 Q | Bus 14 Q | Worst buses |
| --- | --- | --- | --- |
| A (as found) | 5.8 MVAr | **70.0** MVAr | Bus 14 = 0.681, Bus 13 = 0.841, Bus 9 = 0.865 |
| B (after the first edit) | **30.8** MVAr | **40.0** MVAr | Bus 14 = 0.836, Bus 13 = 0.892, Bus 12 = 0.916 |

The same process explained both, and predicted what the next edit would do — which is the test of a
good diagnosis.

---

## Quick reference

| Step | Question it answers | Evidence |
| --- | --- | --- |
| 1. Establish the symptom | Which buses are out of band, and is the solve sound? | `interpss_case_summary` (bus, `numRec`) + the bus CSV |
| 2. Qualify the state | Did the model serve the load it claims? | `PLoadTotal` vs `PLoad`; angles; shunt output |
| 3. Isolate the change | What was edited relative to the reference case? | line diff of the `.ieee` |
| 4. Account for reactive power | Where do the megavars come from and go? | Q load / Q gen / Q limits / Q loss / shunt — one identity |
| 5. Attribute the drop | Which branch is responsible at each bus? | `ΔV ≈ (P·R + Q·X)/V` per feeding branch |
| 6. Check the controls | Why is nothing holding the voltage? | generator Q vs `QMax`, taps, shunt (V²), branch status |
| 7. Separate MW from MVAr | Is this a transfer problem or a reactive one? | voltage-angle spread vs the reference |
| 8. Conclude and size the remedy | Is the data wrong, or is the demand real? | distance to the P–V nose (`aclf_diverge_diagnosis_process.md`) |

---

## 1. Establish the symptom

```text
interpss_case_load({case: "data/ieee/Ieee14Bus_issue/ieee14_issue.ieee"})
interpss_run_aclf   ({case: "data/ieee/Ieee14Bus_issue/ieee14_issue.ieee"})
interpss_case_summary({scope: "bus", numRec: 5})      # ranked by voltage, lowest first
```

Snapshot A's five lowest — all of them in the 35 kV area:

| # | Bus | V (pu) | V (kV @ 35 kV) |
| --- | --- | --- | --- |
| 1 | Bus 14 | 0.6810 | 23.8 |
| 2 | Bus 13 | 0.8405 | 29.4 |
| 3 | Bus 10 | 0.8630 | 30.2 |
| 4 | Bus 9 | 0.8645 | 30.3 |
| 5 | Bus 12 | 0.8664 | 30.3 |

The **one-line diagram** flags the same buses (red bus labels for the 9–14 group in the screenshot
that started this investigation). Treat it as a pointer, not evidence: confirm every claim against
`VoltMag`.

Rank order is not a diagnosis. Between snapshots A and B the table changed shape — Bus 12 moved up to
third, Bus 11 entered at fifth, Bus 9 dropped out — while the cause stayed identical. The ranking
moved with the *pattern* of the load, not with the cause.

---

## 2. Qualify the state before believing it

A converged solve is only usable if the model served what the case says:

1. **Load model.** Check `<case>/config/aclf_run.json`, else the project default. With
   `busLoadLowVoltAdj: true`, buses below 0.7 pu are served as const-I (0.5 pu: const-Z), so a low
   bus can be an artefact of shedding. Compare in `_DF_load.csv`:

   ```text
   LoadID     PLoadTotal  QLoadTotal  PLoad  QLoad
   Bus14-L1   0.148729    0.698727    0.149  0.700    <- 99.8 % served: const-P, 0.681 pu
   ```

   In this case the 0.2 % shortfall was the relaxation biting just below its 0.7 pu threshold —
   small enough to accept, but it had to be *checked*, not assumed.
2. **Angles.** A sane profile has a small, monotone angle spread — 16.0° in the base case,
   17.5° in snapshot A; a spread that jumps to 30–60° would point at a transfer problem instead.
3. **Shunts.** The 19 MVAr capacitor at Bus 9 injects `0.19·V²` (pu), i.e. 21.2 MVAr at 1.056 pu but
   only **14.2 MVAr at 0.865 pu**. Never quote a capacitor's nameplate MVAr in a low-voltage state.

---

## 3. Isolate the change against the reference case

With a sibling case that solves normally, a line diff answers "what is different" outright:

```bash
diff wspace/data/ieee/Ieee14Bus/ieee14.ieee \
     wspace/data/ieee/Ieee14Bus_issue/ieee14_issue.ieee
```

```text
14c14
<   14 Bus 14    LV  1  1  0 1.036 -16.04     14.9      5.0  ...   <- reference
---
>   14 Bus 14    LV  1  1  0 1.036 -16.04     14.9     70.0  ...   <- snapshot A
```

One number: **Bus 14's reactive load, 5.0 → 70.0 MVAr (14×)**. Branches, taps and Q limits are
identical, so the comparison *is* the controlled experiment — same network, one parameter.

Rule of thumb: a **MW** edit moves angles and thermal loading; a **MVAr** edit at a weak bus moves
voltages and nothing else. Snapshot A's angles barely moved (16.0° → 17.5°) while voltage fell
0.19–0.35 pu: a reactive signature.

---

## 4. Account for the reactive power

One identity explains every low-voltage result here:

```text
Σ Q_gen  =  Σ Q_load  +  Σ Q_branch_loss  −  Σ Q_shunt
```

and all four terms are in the CSVs (`_DF_gen.csv` `QGen`, `_DF_bus.csv` `LoadQ`, the branch
`QFrom2To + QTo2From` summed, and `B·V²` for the capacitor).

| MVAr | Base | Snapshot A | Snapshot B |
| --- | --- | --- | --- |
| Q load | 73.5 | 138.4 | 133.5 |
| Q generation | 82.4 | 203.1 | 166.4 |
| Q lost in branches | 30.1 | **78.9** | 49.9 |
| Bus 9 capacitor (`0.19·V²`) | 21.2 | 14.2 | 17.0 |
| Real power lost (MW) | 13.4 | 26.6 | 18.2 |

Two observations do the heavy lifting:

- **The loss term explodes.** Moving 65 MVAr of extra demand through a network with ≈0.9 pu of
  equivalent reactance cost **+48.8 MVAr of losses**: the "demand" is 65 MVAr, the "generation"
  is +121 MVAr, and most of the difference is burned as I²X.
- **The shunt shrinks exactly when needed.** 21.2 → 14.2 MVAr of reactive support disappears as the
  voltage falls (`V²`), and 21.2 → 14.2 is a real 7 MVAr of the deficit.

Compare generator output with its limit — the second half of the story (step 6):

| Gen | Base Q | Snapshot A Q | `QMax` |
| --- | --- | --- | --- |
| Bus 1 (slack) | −16.5 | **+65.1** | — |
| Bus 2 | 43.6 | 50.0 | 50 |
| Bus 3 | 25.1 | 40.0 | 40 |
| Bus 6 | 12.7 | 24.0 | 24 |
| Bus 8 | 17.6 | 24.0 | 24 |

---

## 5. Attribute the drop branch by branch

For each branch the solved drop should satisfy the linearised relation — if it does, the cause is
impedance × reactive flow and nothing else (no bad tap, no open branch, no wrong impedance):

```text
ΔV ≈ (P·R + Q·X) / V_from
```

Snapshot B, branches feeding the low buses (Q at the sending end; predicted vs solved drop):

| Bus | Fed by | Q send | ΔV solved | ΔV predicted |
| --- | --- | --- | --- | --- |
| 14 (0.8363) | 9–14 (X .270) | 32.9 MVAr | 0.1090 | 0.1091 |
| 14 | 13–14 (X .348) | 11.5 MVAr | 0.0559 | 0.0559 |
| 13 (0.8922) | 6–13 (X .130) | 36.9 MVAr | 0.0627 | 0.0628 |
| 13 | 12–13 (X .200) | 7.9 MVAr | 0.0241 | 0.0242 |
| 12 (0.9163) | 6–12 (X .256) | 10.0 MVAr | 0.0387 | 0.0387 |
| 10 (0.9387) | 9–10 (X .085) | 5.2 MVAr | 0.0066 | 0.0066 |
| 11 (0.9429) | 6–11 (X .199) | 2.6 MVAr | 0.0120 | 0.0121 |

Read the third column: it says *who is carrying the megavars*, and therefore who is guilty.

- **Bus 14** is the customer: its own load draws 40 MVAr, delivered over two long lines (29.3 + 10.7).
- **Bus 13** is a second conduit — 36.9 MVAr crosses 6–13 to reach it, most of it its own load.
- **Bus 12** only carries 10 MVAr; its 0.039 pu drop exists because **Bus 6 is at 0.955**, not
  because of its own 1.6 MVAr load. It is a victim.
- **Bus 10** is the cleanest proof: its own line carries ~5 MVAr and drops 0.0066 pu, yet it reads
  0.939 — it simply inherits Bus 9's voltage.

Classify every low bus as **source** (its own demand), **conduit** (through-flow) or **victim**
(inherited from upstream). Only the first two are actionable; a plan that "fixes" the victims wastes
money.

---

## 6. Check why nothing is holding the voltage

1. **Generator Q limits.** A PV bus reading well below its setpoint is not a PQ bus in the data — it
   is a PV bus that converted. Snapshot A: Bus 6 setpoint 1.070 reads 0.907, Bus 8 setpoint 1.090
   reads 0.959, both pinned at `QGen = QMax = 24`. Once the 35 kV PV buses convert, the whole pocket
   floats on impedance.
   Note: the run's "PV bus limit controls: 4" line counts PV buses *with limit data* (it reads 4 in
   the healthy base case too) — it is not a violation count. Read `QGen` vs `QMax`.
2. **Transformer taps.** Already boosting: 5–6 at 0.932, 4–9 at 0.969, 4–7 at 0.978 (a tap below 1.0
   raises the LV side). Tap headroom is spent; do not plan a fix around it without checking.
3. **Shunts.** `V²` again — see step 4.
4. **Branch status.** All 20 branches `Status: true`; a masked branch would show as a larger angle
   spread, not just low voltage.

---

## 7. Separate MW from MVAr before picking a story

| | Base | Snapshot A | Snapshot B |
| --- | --- | --- | --- |
| Total load (MW) | 259.0 | 259.0 | 259.0 |
| Voltage-angle spread | 16.0° | 17.5° | 16.1° |
| Worst-bus voltage | 1.035 | 0.681 | 0.836 |

Identical MW, near-identical angles, collapsed voltages: **the active-power network is untouched.**
A transfer-limit problem widens angles; a reactive shortage moves magnitudes. This one test keeps
the diagnosis from drifting into "the lines are overloaded" when they are not.

---

## 8. Conclude and size the remedy

- **Is the data wrong?** In snapshot A the answer was yes: 70 MVAr where the reference has 5.0
  (the shape of a 0.70 pu value written into an MVAr column). Restoring 5.0 MVAr restores the
  base profile exactly — the network never needed changing.
- **If the demand is real**, the fix is reactive support at the *source* buses (13/14), sized with a
  re-solve, not extrapolated: snapshot B (40 MVAr at Bus 14, Bus 13 at 30.8) already leaves Bus 14
  at 0.836 pu, and the later sweep — with Bus 13 raised to its 50.8 MVAr edit — put the P–V nose for
  that pocket near 116 MVAr at Bus 14 (`aclf_diverge_diagnosis_process.md`). The same sweep is the way to
  quote a limit for whatever Bus 13 value is actually in the case.
- **Order-of-magnitude sensitivity** from the A-vs-base pair (same Bus 13, one parameter changed):
  `ΔV/ΔQ` ≈ −0.55 pu/pu at Bus 14, −0.32 at Bus 13, −0.29 at Bus 9, −0.06 at Bus 3. A secant over a
  large step near collapse — use it to pick a starting guess, then measure properly with
  `docs/load-q-adjustment.md`.

---

## Reading the artifacts

| File / field | Use | Watch for |
| --- | --- | --- |
| `_DF_bus.csv` — `VoltMag`, `VoltAng` | the profile; angle spread separates MW from MVAr | base-case values if the model was only loaded, not solved |
| `_DF_bus.csv` — `LoadQ` | demand booked at each bus | may be the const-P nominal, or relaxed — check the load CSV |
| `_DF_load.csv` — `PLoadTotal/QLoadTotal` vs `PLoad/QLoad` | whether the load was served in full | a shortfall means relaxation / voltage-dependent models |
| `_DF_gen.csv` — `QGen` vs `QMax` | which voltage controls are saturated | `QGen == QMax` on every PV bus is the tell |
| `_DF_branch.csv` — `PFrom2To`, `QFrom2To` | pu on a 100 MVA base → ×100 for MW/MVAr | reading them as MW gives a 100× error |
| `_network_info.txt` | convergence and the quick balance | its totals can come from a different iterate than the CSVs |

Two checks worth running before any conclusion:

```text
Σ(branch P_from + P_to)  ==  gen − load                     (P loss conservation)
Σ(branch Q_from + Q_to)  ==  Σ Q_gen + Σ shunt − Σ Q_load   (Q balance, step 4)
```

---

## Reproduction, end to end

```text
1  interpss_case_load(case) + interpss_run_aclf(case)     # symptom, convergence
2  interpss_case_summary(scope="bus", numRec=5)           # the low set
3  read _DF_load.csv: PLoadTotal vs PLoad                 # was the load served?
4  diff(base, case)                                       # isolate the edited data
5  build the Q identity (gen / load / loss / shunt)       # why the profile exists
6  for each low bus: ΔV ≈ (PR+QX)/V on its feeders        # source / conduit / victim
7  gen QGen vs QMax, taps, shunt output                   # why no voltage support
8  compare angle spread with the base                     # MW vs MVAr
9  fix the data, or size the support and re-solve         # confirm the profile returns
```

Artifacts: `result/ieee14_issue_DF_*.csv` currently holds the **snapshot B** solve (Bus 13 = 30.8,
Bus 14 = 40, written 07:34); the snapshot-A CSVs were overwritten by that re-run, so its numbers are
preserved only in this note — re-edit Bus 14 Q to 70.0 if you need them again. `result/ieee14_issue1_DF_*.csv`
holds the later 150 MVAr run that diverged, and `result/q14_max_loadability.csv` is the sweep, both
covered by `aclf_diverge_diagnosis_process.md`.

---

## Pitfalls

| Symptom | Cause | Check / fix |
| --- | --- | --- |
| Ranked list reorders between runs | the load pattern moved, not the cause | classify each bus as source / conduit / victim |
| A PV bus reads 0.90 against a 1.07 setpoint | its generator is at `QMax` and converted | `QGen` vs `QMax` in `_DF_gen.csv` |
| "PV bus limit controls: 4" in a healthy case too | it counts buses with limit data, not violations | read the generator CSV |
| Voltage lower than `(PR+QX)/V` predicts | a tap is boosting the LV side (0.932 / 0.969 / 0.978 here) | include the tap ratio in the prediction |
| Capacitor helps less than its nameplate | output scales with `V²` | compute `B·V²` at the solved voltage |
| "Converged" but loads are short | `busLoadLowVoltAdj` relaxed them | compare `PLoadTotal` with `PLoad` |
| Case starts diverging as the load grows | the demand crossed the P–V nose | switch to `aclf_diverge_diagnosis_process.md` |
| Diagram colours disagree with the table | presentation thresholds, not results | confirm with `VoltMag` |

## Related

- `aclf_diverge_diagnosis_process.md` — when the same case stops converging instead of running low
- `load-q-adjustment.md` — measure `dV/dQ` and size a load-Q or support change properly
- `working_copy_scenario_approach.md` — the generic copy + Groovy method behind this process
- `.agents/skills/ipss-case-aclf/SKILL.md`, `ipss-case-summary/SKILL.md` — the run and ranking tools
- `.agents/skills/ipss-case-aclf-adjust/SKILL.md` — the packaged measure → size → apply loop
