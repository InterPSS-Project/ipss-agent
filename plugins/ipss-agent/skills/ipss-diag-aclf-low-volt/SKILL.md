---
name: ipss-diag-aclf-low-volt
description: "Use when an InterPSS AC load flow converges but a group of buses sits below its voltage band — for the current simulation case or a named IEEE CDF / PSS/E RAW / BPA Dat case — to find why: whether the case data was edited, whether the demand is genuinely too large for that network pocket, and which buses are the source, the conduit, or merely victims of the buses above them."
metadata:
  short-description: Diagnose low bus voltages on a converged ACLF
---
## Codex Desktop runtime

- Before the first InterPSS call, run `interpss_status({ workspaceRoot: "/absolute/path/to/ipss-agent" })`. The MCP process locks to that workspace; use a new chat for another repository.
- DSH tabs are not available here. The current case is the case loaded in the bridge, or pass `case` explicitly. Use Codex-native file tools for workspace browsing, Markdown reports, and generated diagrams.
- A JVM-intensive call may return `{ jobId, status }`. Poll `interpss_job_status({ jobId, waitSeconds: 30 })` until `completed` or `failed`, then read `result`.
- Use the interactive result card for Bus/Branch/Gen/Load/Contingency/OptAdj tables and report actions. `interpss_read_rows` is the same bounded paging API for chat-driven exploration.

# InterPSS Low-Voltage Diagnosis

The solve succeeded, so the question is never "which bus is lowest". It is **what reactive power is
being moved, across which impedances, and why no voltage source is holding the bus up**. Classify
before you fix:

| Verdict | Signature | Action |
| --- | --- | --- |
| **Data error** | one field differs from a reference case; restoring it restores the profile | correct the data |
| **Real demand** | the edit is genuine and the pocket is weak (high equivalent X, saturated controls) | size reactive support |
| **Model masking** | "converged" with loads served short, or a 0.0 pu bus | fix the config first |

Worked anchor: an IEEE 14-bus case whose 35 kV pocket carried 70 MVAr at one bus (14× the reference)
and solved at 0.681 pu there. The full process is in
`docs/diagnosis/aclf_low_voltage_diagnosis_process.md`; the copy/Groovy method it builds on in
`docs/diagnosis/working_copy_scenario_approach.md`.

---

## Step 0 — reproduce and rank

```
interpss_case_load({case})
interpss_run_aclf({case})
interpss_case_summary({scope: "bus", numRec: 5})
```

Note the low set and the band it violates. These runs write the base `result/`; if those artifacts
must be preserved, copy the case first and solve with `onCopy: true` (`$ipss-case-copy`).

Two cautions before reading anything into the list:

- **Rank order is not a diagnosis.** It moves with the *pattern* of the load: in the worked example
  Bus 12 moved from fifth to third while the cause stayed identical.
- **A diagram that colours the low buses is a pointer, not evidence** — confirm with `VoltMag`.

## Step 1 — qualify the state

A converged solve is only usable if the model served what the case says:

1. **Load model.** The run uses `<case>/config/aclf_run.json` else the project default. If
   `busLoadLowVoltAdj: true`, buses below 0.7 pu are served as const-I (below 0.5 pu const-Z). Compare
   in `_DF_load.csv`: `QLoadTotal < QLoad` on some buses and equality on others means shedding, not a
   constant-power result. In the worked example the shortfall was 0.2 % — small, but checked, not
   assumed.
2. **Angles.** A sane profile has a small, monotone angle spread (16–18° in the worked example). A
   spread of 30–60° means the problem is transfer, not reactive.
3. **Shunts.** A capacitor injects `B·V²`: the 19 MVAr bank at 1.056 pu delivers 21.2 MVAr, but only
   14.2 at 0.865 pu. Never quote nameplate MVAr in a low-voltage state.

## Step 2 — isolate against a reference case

```bash
diff wspace/data/.../reference.ieee wspace/data/.../case.ieee
```

With a sibling case the diff usually names the cause outright — in the worked example a single line:
Bus 14 load Q 5.0 → 70.0 MVAr.

Read it with the **MW/MVAr rule**: a MW edit moves angles and thermal loading; a MVAr edit at a weak
bus moves voltage magnitudes and nothing else. Angles unchanged while voltages collapse means the
active-power network is untouched.

## Step 3 — account for the reactive power

One identity explains the profile:

```text
Σ Q_gen  =  Σ Q_load  +  Σ Q_branch_loss  −  Σ Q_shunt
```

All four terms are in the CSVs: `_DF_gen.csv` `QGen`, `_DF_bus.csv` `LoadQ`, the branch
`QFrom2To + QTo2From` summed, and `B·V²` for each shunt. Build the table for the base and the case:

| MVAr | Base | Case |
| --- | --- | --- |
| Q load | 73.5 | 138.4 |
| Q generation | 82.4 | 203.1 |
| Q lost in branches | 30.1 | **78.9** |
| Bus 9 capacitor (`0.19·V²`) | 21.2 | 14.2 |
| Real power lost (MW) | 13.4 | 26.6 |

Two observations do the work:

- **The loss term explodes.** Moving +65 MVAr of demand through a weak network cost +48.8 MVAr of
  branch loss — the "demand" was 65, the generation rose by 121.
- **The shunt shrinks exactly when needed** (`V²`): 21.2 → 14.2 MVAr is 7 MVAr of the deficit.

Also tabulate each generator's `QGen` against `QMax`: saturation is the other half of the story.

## Step 4 — attribute the drop branch by branch

For every branch feeding a low bus, check that the solved drop matches the linearised relation — if it
does, the cause is impedance × reactive flow and nothing else (no bad tap, no open branch, no wrong
impedance):

```text
ΔV ≈ (P·R + Q·X) / V_from
```

Then read the **Q carried** on each feeder: it says who is carrying the megavars, and therefore who is
guilty. Classify every low bus:

| Class | Evidence | Actionable? |
| --- | --- | --- |
| **Source** | its own load is the demand; its feeders carry it in | yes |
| **Conduit** | a large Q through-flow passes through to a downstream bus | yes |
| **Victim** | its own feeder carries almost nothing; it inherits the bus above | no — fixing it buys nothing |

The worked example's cleanest proof was a bus reading 0.939 whose own line carried ~5 MVAr and dropped
0.0066 pu: it simply inherited the bus above it. If `(PR+QX)/V` does *not* match, look for a tap, an
open branch or bad impedance data instead of a load problem.

## Step 5 — check why nothing holds the voltage

1. **Generator Q limits.** A PV bus reading well below its setpoint is not a PQ bus in the data — it
   is a PV bus that converted at `QGen = QMax`. In the worked example the two 35 kV PV buses read
   0.907 and 0.959 against setpoints of 1.070 and 1.090, both pinned at 24 MVAr.
2. **The run's "PV bus limit controls: N" line is not a violation count** — it counts PV buses that
   carry limit data (it reads the same in the healthy base case). Read `QGen` vs `QMax`.
3. **Transformer taps.** Check the direction: a from-side tap below 1.0 raises the LV side. Already
   boosting (0.932 / 0.969 / 0.978 in the worked example) means tap headroom is spent.
4. **Branch status.** A masked branch shows as a larger angle spread, not as isolated low voltage.

## Step 6 — separate MW from MVAr

| | Base | Case |
| --- | --- | --- |
| Total load (MW) | 259.0 | 259.0 |
| Voltage-angle spread | 16.0° | 17.5° |
| Worst-bus voltage | 1.035 | 0.681 |

Identical MW, near-identical angles, collapsed voltages: the active-power network is untouched. This
one test stops the diagnosis drifting into "the lines are overloaded" when they are not.

## Step 7 — conclude and size the remedy

Report, in this order:

- **verdict**: data error / real demand / model masking, with the one field or one measurement behind
  it;
- **the low set**, labelled source / conduit / victim, and why each is in that class;
- **the reactive accounting** (the identity table) and the binding element — feeder pair, transformer,
  or generation;
- **the fix**: correct the data (`Qload` back to the reference value), or add reactive support at the
  **source** buses, sized by a re-solve — not extrapolated.

Sizing notes that keep the recommendation honest: a secant from the data pair gives an order of
magnitude only (`ΔV/ΔQ` ≈ −0.55 pu/pu at the loaded bus in the worked example, −0.06 at a 132 kV bus
— strongly nonlinear near collapse), and the pocket's ceiling comes from the loadability sweep in
`$ipss-diag-aclf-nonverge` / `docs/load-q-adjustment.md`, not from the present profile.

## Step 8 — close with a summary

Always end with a short summary **after** the detailed diagnosis, standing on its own so a reader can
stop there. Numbers, not adjectives; and a row for what the problem is *not*, because the plausible
wrong answers are the ones a reviewer will ask about:

| | |
| --- | --- |
| **Case state** | converged or not, loads served in full or short, angle spread |
| **Symptom** | the low set and the band, the worst bus against the reference |
| **Cause** | the one field or measurement behind it, quantified |
| **Mechanism** | the reactive arithmetic — demand added, generation it cost, where the difference went |
| **Who is guilty** | source / conduit / victim, by bus |
| **What it is not** | ruled out: transfer problem, network defect, proximity to collapse |
| **Fix** | restore the data, or the support to add and the skill that sizes it |

Close with one sentence naming the kind of problem it is and whether the network itself is sound.

Worked-model of the table, from the IEEE 14-bus case: *converged, 259 MW served, 16.1° → five 35 kV
buses below 0.94 → two edited reactive loads (+60 MVAr) → 84 MVAr of extra generation, 20 lost as
I²X → source Bus 14, conduits 6 and 9, victims 10/11/12 → not a transfer problem, not a network
defect, not near collapse → restore 5.8/5.0 MVAr, or ~20 MVAr at Bus 14 sized by
`$ipss-adj-aclf-loadq`.*

## Pitfalls

| Symptom | Cause | Fix |
| --- | --- | --- |
| Ranked list reorders between runs | the load pattern moved, not the cause | classify source / conduit / victim |
| A PV bus reads 0.90 against a 1.07 setpoint | its generator is at `QMax` and converted | `QGen` vs `QMax` in `_DF_gen.csv` |
| "PV bus limit controls: 4" in a healthy case too | it counts limit data, not violations | read the generator CSV |
| Voltage lower than `(PR+QX)/V` predicts | a tap is boosting the LV side | include the tap ratio in the prediction |
| Capacitor helps less than its nameplate | output scales with `V²` | compute `B·V²` at the solved voltage |
| "Converged" but the loads are short | `busLoadLowVoltAdj` relaxed them | compare `PLoadTotal` with `PLoad` |
| Case starts diverging as the load grows | the demand crossed the P–V nose | switch to `$ipss-diag-aclf-nonverge` |
| Diagram colours disagree with the table | presentation thresholds, not results | confirm with `VoltMag` |
| Summary disagrees with the body | written from memory instead of the step 3–6 tables | rebuild it from those numbers |

## Related

- `$ipss-case-aclf` — the solve this diagnosis starts from; `$ipss-case-summary` — the ranked read
- `$ipss-adj-aclf-loadq` — measure `dV/dQ`, size the fix, apply and confirm
- `$ipss-diag-aclf-nonverge` — when the same case stops converging instead of running low
- `docs/diagnosis/aclf_low_voltage_diagnosis_process.md` — the full process with the worked case
- `docs/diagnosis/working_copy_scenario_approach.md` — the copy/Groovy method for scenario trials
