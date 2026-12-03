# Load-Q Adjustment to Control Bus Voltage via dV/dQ Sensitivity

Raise (or lower) bus voltages by changing reactive load, using a `dV/dQ` sensitivity to size
the step and AC load flow to confirm it. The linearised (B″) sensitivity is a *first cut only*;
once the case is stressed, the value that governs the operating point must be measured from AC
solves.

This note states the method in general form, then illustrates it with the IEEE 14-bus system:
**Bus14** alone (single load), and **Bus13 + Bus14** together (coupled loads).

The packaged workflow for agents is the **`$ipss-case-aclf-adjust`** skill
(`.agents/skills/ipss-case-aclf-adjust/SKILL.md`), which walks the same measure → size → apply →
confirm sequence with the tool calls; this note is the engineering behind it.

**The what-if runs on the bridge's working copy, not the base case.** After loading the case,
`interpss_case_copy()` deep-copies `aclfNetBase` into `aclfNetCopy`; every measurement, edit and
confirming solve then targets that copy (`onCopy: true`), so the stored case and its `result/` set
stay untouched. The copy's ACLF results land in `result/copied/<stem>_copy_*`.

| Step | Call |
| --- | --- |
| Start the scratch model | `interpss_case_load(...)` then `interpss_case_copy()` |
| Measure / edit the copy | `interpss_run_gvy({ script: '…', onCopy: true })` |
| Confirm on the copy | `interpss_run_aclf({ onCopy: true })` → `result/copied` |
| Reset between independent probes | `interpss_case_copy()` again (refreshes from the pristine base) |

`reload: true` cannot be combined with `onCopy` — a reload replaces the base and discards the copy.
Use `interpss_case_copy()` (refresh) as the reset, and never write the scenario into the case file
until the Q values are final.

**Scripts are fixtures, not installation files.** A case folder's `scripts/` directory can be empty
or get rebuilt; create only the setter you need and do **not** restore historical variants. When no
file is wanted, pass the same few lines as inline source — still with `onCopy: true`:

```groovy
bus = aclfnet.getBus('Bus14');
bus.getContributeLoad('Bus14-L1').loadCP = new Complex(0.149, 0.441)
```

The setter always edits `aclfNetCopy`; never apply it to the base model.

### Without scripts: sensitivity-only sizing

If `scripts/` is empty, do not create fixtures. Measure B″ inline on the solved copy, apply the
first-cut Q on a fresh copy, then refine with AC secants:

```text
interpss_case_load({ case: '…' }); interpss_case_copy(); interpss_run_aclf({ onCopy: true })
interpss_run_gvy({ onCopy: true, script: "b=aclfnet.getBus('Bus14'); l=b.getContributeLoad('Bus14-L1'); v0=b.voltageMag; q0=l.loadCP.imaginary; d=senAlgo.calBusSensitivity(SenAnalysisType.QVOLTAGE,'Bus14','Bus14'); return (q0-(0.905-v0)/d)*100" })
```

Apply the returned Q with the same inline pattern on a fresh copy (`interpss_case_copy()`), solve
with `{ onCopy: true }`, and read `result/copied/<stem>_copy_DF_bus.csv`. One AC secant is usually
enough:

```text
dQ = (V_target − V1) / ((V1 − V0) / (Q1 − Q0))       [MVAr, same units]
Q2 = Q1 + dQ
```

On this case the B″ first cut was **42.413 MVAr** (V0 = 0.871340, dV/dQ = 0.44368). Solving it
gave **V = 0.913456** — outside the band, because B″ understates the AC stiffness. Two AC secants
landed on **Q = 44.1043 MVAr, V = 0.904989 pu**:

| Q (MVAr) | V(Bus14) pu | How |
| --- | --- | --- |
| 50.000 | 0.871340 | base |
| 42.413 | 0.913456 | B″ first cut — above 0.91, so not usable alone |
| 43.937 | 0.905838 | AC secant #1 |
| **44.104** | **0.904989** | AC secant #2 — applied |

A B″ midpoint is therefore a starting point, not a result: always confirm it with at least one AC
solve and take a secant step when it lands outside the band.


|                | **Single load**                                                        | **Multiple loads**                                                                      |
| -------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| When           | One bus is outside the voltage band; coupling to other targets is weak | Two or more buses must land in the same band and are strongly coupled                   |
| Sensitivity    | Scalar `dV/dQ` at the monitor bus                                      | N×N `dV/dQ` matrix among the adjusted buses                                             |
| Sizing         | B″ first cut, then AC secant steps; target = midpoint of the band      | Re-measure the matrix by finite differences each pass; damped Newton with a line search |
| IEEE14 example (shipped **[0.90, 0.91]** band) | Bus14 only → Q 50.0 → **44.1** MVAr, V ≈ **0.905** pu | Bus13 + Bus14 → Q → **47.33 / 17.51** MVAr, V ≈ **0.905 / 0.905** pu |


---



## Method



### Convention

`SenAnalysisType.QVOLTAGE` returns the linearised `dV/dQ` from the B″ network. The Groovy
binding exposes it as:

```groovy
dVdQ = senAlgo.calBusSensitivity(SenAnalysisType.QVOLTAGE, injectBus, monitorBus)
```

Signature is `dV(monitorBus)/dQ(injectBus)`, in pu voltage per pu reactive **injection**. The
self term is positive (`dVdQ > 0`: injecting Q raises the bus voltage). A load is a *negative*
injection, so reaching a higher voltage means **reducing** load Q:

```text
dQinject = (targetV - V0) / dVdQ      [pu injection, positive]
Qload    = Qload0 - dQinject          [the load moves the other way]
```

For N buses, form the injection-convention matrix `M` from `senAlgo`, then the load-convention
Jacobian the adjuster steps on:

```text
M[f][t] = dV(bus_t) / dQinjection(bus_f)         (positive self terms)
J[r][c] = dV(bus_r) / dQload(bus_c) = -M[r][c]   (negative self terms)

Newton step:  dQload = inv(J) @ (V_measured - V_target)     [pu on system MVA base]
```

A step that *increases* load Q must *lower* voltage, so `J` is negative and the correction is
`inv(J) @ (V - Vtarget)`, not `inv(J) @ (Vtarget - V)`.

### Why B″ is not enough

B″ is a linearisation at V ≈ 1.0 pu and ignores reactive losses, so it understates the stiffness
of a depressed bus and drifts when bus types change (PV→PQ at Q limits). Use it to rank buses
and pick a starting step; size the final Q from AC finite differences or secants.

### Workflow (any case)

1. **Load and copy** the case (`interpss_case_copy()`), then **solve the copy** (or find a
  solvable anchor if the stored case does not converge). The base stays untouched.
2. **Measure** `dV/dQ` on the copy — B″ for a first cut; AC finite difference for the operating
  point.
3. **Size** the load-Q change for a voltage **band** (not a single point), using the midpoint for
  one bus, or a band-inset corner when maximising load under a multi-bus constraint.
4. **Apply** the edit to the copy through the contribute load
  (`bus.getContributeLoad(loadId).loadCP`, `onCopy: true`), not the aggregate `bus.loadP` /
  `bus.loadQ`, on contribute gen/load models.
5. **Confirm** with a fresh ACLF on the copy (`{ onCopy: true }`); between independent probes,
  refresh the copy (`interpss_case_copy()`) so control adjustments do not drift it away from a
  fresh-parse solution.
6. **Re-measure** before the next step when the operating point has moved or generators have
  hit Q limits — do not extrapolate a single linear value across a large voltage swing.

### Caveats (general)

- Refresh the working copy (`interpss_case_copy()`) per independent solve when comparing voltages
  across Q values; `reload: true` cannot be combined with `onCopy` and would discard the copy.
- Treat B″ as a first cut; final size from AC secants or a re-measured Jacobian.
- A voltage target is a band, not a point — asking for exactly the edge often lands just outside.
- Copy ACLF writes `result/copied/<stem>_copy_*`; the base `result/*_DF_*.csv` and
  `_network_info.txt` are untouched.
- Script edits live on `aclfNetCopy`; refreshing the copy or loading another case discards them.
- Keep scenario scripts in version control (or a shared `wspace/script/` fixture directory).
- To inspect the copy's solved voltages/flows in the Diagram tab, pick **CopiedCase**; the base
  **Basecase** view still reads the untouched `result/` set. Reports generated by the ACLF card are
  hidden for copy runs for the same reason.

---



## Example A — Single load: IEEE14 Bus14

Raise V(Bus14) into **[0.89, 0.90]** pu by reducing Bus14 load Q only.


|         |                                                                               |
| ------- | ----------------------------------------------------------------------------- |
| Case    | `wspace/data/ieee/Ieee14Bus_LargeLoadQ/ieee14.ieee`                            |
| Problem | Bus14 carries 14.9 MW + j50.0 MVAr; solved V = 0.871 pu (only bus below 0.90) |
| Result  | Q 50.0 → **46.0 MVAr**, **V(Bus14) = 0.895243 pu**                            |




### Scripts


| File                                                              | Role                                                              |
| ----------------------------------------------------------------- | ----------------------------------------------------------------- |
| `…/Ieee14Bus_LargeLoadQ/scripts/ieee14_dvdq_Bus14.gvy`             | Read-only. `dV(Bus14)/dQ(Bus14)` and the B″-implied load-Q window |
| `…/Ieee14Bus_LargeLoadQ/scripts/ieee14_dvdq_Bus14_0p90to0p91.gvy`  | Read-only. Same for the **[0.90, 0.91]** band (Example A′); create on demand |
| `…/Ieee14Bus_LargeLoadQ/scripts/ieee14_adjBus14Q_0p90to0p91.gvy`   | Mutating. Sets Bus14 load to 14.9 MW + j44.1 MVAr; create on demand |

The historical `[0.89, 0.90]` setter (`ieee14_adjBus14Q_0p89to0p90.gvy`) is intentionally not
restored; create only the `*0p90to0p91*` setter (or pass it inline) for the current band.


Bare script names resolve to the case folder's `scripts/` directory under `interpss_run_gvy`.

### Measure (B″)

```groovy
dVdQ = senAlgo.calBusSensitivity(SenAnalysisType.QVOLTAGE, 'Bus14', 'Bus14')
```


| Quantity                                  | Value                               |
| ----------------------------------------- | ----------------------------------- |
| Base voltage V0                           | 0.871352 pu                         |
| Base load                                 | 14.9 MW + j50.0 MVAr                |
| `dV(Bus14)/dQ(Bus14)` (B″)                | **0.4437 pu/pu**                    |
| B″-implied load-Q window for [0.89, 0.90] | 43.54 … 45.80 MVAr (midpoint 44.67) |


AC finite difference near the base is ~0.638 pu/pu (~1.4× B″), falling to ~0.52 pu/pu as the
bus recovers toward 0.90. The B″ window is therefore too optimistic (AC window ≈ 45.1–46.9 MVAr).

### Size from AC secants

Each row starts from a fresh working copy (`interpss_case_copy()`), applies the probe with
`onCopy: true`, and confirms with `{ onCopy: true }`; steps after the probe use
`(V2−V1)/(Q2−Q1)` rather than B″.


| Q (MVAr)  | V(Bus14) pu  | How                                     |
| --------- | ------------ | --------------------------------------- |
| 50.00     | 0.871352     | base                                    |
| 49.00     | 0.877732     | finite-difference probe                 |
| 45.51     | 0.897791     | secant — in window                      |
| 45.13     | 0.899754     | secant — top edge                       |
| 45.00     | 0.900423     | over-corrected                          |
| **46.00** | **0.895243** | **applied** — midpoint of the AC window |


```groovy
busId  = "Bus14";
loadId = "Bus14-L1";
loadP  = 0.149;   // 14.9 MW — untouched
loadQ  = 0.460;   // 46.0 MVAr

bus  = aclfnet.getBus(busId);
load = bus.getContributeLoad(loadId);
load.loadCP = new Complex(loadP, loadQ);
```



### Verify

Converged; lowest voltages: Bus14 **0.895243**, Bus13 0.979, Bus10 0.988. No bus below 0.89 pu.

### Reproduce

```text
interpss_case_load({ case: 'wspace/data/ieee/Ieee14Bus_LargeLoadQ/ieee14.ieee' })
interpss_case_copy()
interpss_run_aclf({ onCopy: true })                                   # solve the copy
interpss_run_gvy({ script: 'ieee14_dvdq_Bus14_0p90to0p91.gvy', onCopy: true })  # create if absent
interpss_case_copy()                                                  # fresh copy for the setter
interpss_run_gvy({ script: 'ieee14_adjBus14Q_0p90to0p91.gvy', onCopy: true })   # create if absent
interpss_run_aclf({ onCopy: true })                                   # confirm on the copy
```

If `scripts/` is empty, create only the setter (or pass its lines as the inline `script`); do not
restore the other historical scripts. With no setter file:

```text
interpss_run_gvy({ onCopy: true,
  script: "b = aclfnet.getBus('Bus14'); b.getContributeLoad('Bus14-L1').loadCP = new Complex(0.149, 0.441)" })
```

There is no CLI path for these scripts: `IpssCmd` has no `gvy` subcommand, and a CLI `aclf`
run is its own JVM — nothing stays loaded for the next command.

**Lesson from this example:** aiming at exactly a band edge overshoots; the working target is the
midpoint (see Example A′ for the shipped **[0.90, 0.91]** numbers).

---



## Example B′ — the coupled pair, band one tenth higher: [0.90, 0.91]

Same two buses, same case, target moved up — and now **both** buses must rise, so the band midpoint
(0.905 pu for each) is the target rather than a maximum-load corner. The coupling is what makes this
a matrix problem: at the solution the measured `dV/dQ` Jacobian is

```text
        dQ13      dQ14
Bus13  -0.49     -0.37
Bus14  -0.38     -0.54      [pu/pu, by finite differences]
```

so each bus's load moves the other's voltage by ~0.76 of its own — a scalar `dV/dQ` sized per bus
would overshoot one of them straight out of the band.


|         |                                                                                            |
| ------- | ------------------------------------------------------------------------------------------ |
| Case    | `wspace/data/ieee/Ieee14Bus_LargeLoadQ2/ieee14.ieee`                                        |
| Problem | Q13 = Q14 = **50.0 MVAr** in the file — past the nose point, ACLF does not converge         |
| Result  | Q13 → **47.332**, Q14 → **17.510** MVAr; **V13 = 0.904929**, **V14 = 0.904935** pu (8 passes) |


| Pass | Q13, Q14 (MVAr) | V13, V14 (pu) | Note |
| ---- | --------------- | ------------- | ---- |
| start | 5.80, 5.00 | 1.05038, 1.03553 | anchor: the plain IEEE-14 loads, flat start |
| 1 | 26.86, 8.84 | 1.00867, 1.00217 | far: predicted voltage move capped at 0.020 pu |
| 4 | 40.50, 15.06 | 0.96526, 0.96095 | |
| 6 | 45.36, 16.89 | 0.92303, 0.92154 | local: cap tightens to 0.006 pu |
| **8** | **47.33, 17.51** | **0.904929, 0.904935** | converged, max \|V − target\| = 7.1e-5 pu |


Applying the rounded pair (47.33 / 17.51 MVAr) with the setter re-solves to V13 = 0.904972,
V14 = 0.904975 pu — still ~0.005 pu inside each edge — and no bus drops below 0.90.

## Example A′ — the same bus, band one tenth higher: [0.90, 0.91]

The control is identical; only the window moves up, so Bus14 sheds ~1.9 MVAr more. Worth keeping
as a second data point because it shows the B″ error **shrinking** as the bus recovers: near
0.871 pu the AC stiffness is 0.638 pu/pu (1.44× B″), but at this operating point it is
0.507 pu/pu (1.14×), so the B″ window (41.3 … 43.5 MVAr) is closer to the truth than it was for
Example A — yet still 1.5 MVAr optimistic at the 0.90 edge.


|         |                                                                                    |
| ------- | ---------------------------------------------------------------------------------- |
| Case    | `wspace/data/ieee/Ieee14Bus_LargeLoadQ/ieee14.ieee` — same case as Example A        |
| Problem | Bus14 at 14.9 MW + j50.0 MVAr, V = 0.871352 pu; target band **[0.90, 0.91]**        |
| Result  | Q 50.0 → **44.1 MVAr**, **V(Bus14) = 0.905016 pu** — the band midpoint              |


| File                                                                     | Role                                                                 |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| `…/Ieee14Bus_LargeLoadQ/scripts/ieee14_dvdq_Bus14_0p90to0p91.gvy`        | Read-only. `dV(Bus14)/dQ(Bus14)` and the B″-implied window for this band |
| `…/Ieee14Bus_LargeLoadQ/scripts/ieee14_adjBus14Q_0p90to0p91.gvy`         | Mutating. Sets Bus14 load to 14.9 MW + j44.1 MVAr                    |


| Q (MVAr)  | V(Bus14) pu  | How                                            |
| --------- | ------------ | ---------------------------------------------- |
| 50.00     | 0.871352     | base                                           |
| 45.00     | 0.900423     | AC probe — the 0.90 edge sits just below this  |
| 43.20     | 0.909548     | AC probe — the 0.91 edge sits just above this  |
| **44.10** | **0.905016** | **applied** — midpoint of the AC window        |


The AC window is **43.11 … 45.08 MVAr** (0.507 pu/pu near 0.90), so 44.1 MVAr keeps ~0.005 pu of
margin on each edge. No other bus moves below 0.90 (next lowest Bus13 = 0.9854 pu).

Re-measured with the sensitivity-only procedure (no scripts): the B″ midpoint **42.413 MVAr** solved
to **0.913456 pu** — above the band — and AC secants gave 43.937 → 0.905838, then **44.104 →
0.904989**. B″ alone is not a safe target even here; see “Without scripts” above.

```groovy
busId  = "Bus14";
loadId = "Bus14-L1";
loadP  = 0.149;   // 14.9 MW — untouched
loadQ  = 0.441;   // 44.1 MVAr
```


## Example B — Multiple loads: IEEE14 Bus13 + Bus14

Bring **both** buses into **[0.89, 0.90]** pu by adjusting their load Q together. Single-bus
adjustments do not generalise here — near the target the cross terms are ~0.7–0.8 of the self
terms, so each bus's Q moves the other's voltage almost as much as its own.


|         |                                                                                                   |
| ------- | ------------------------------------------------------------------------------------------------- |
| Case    | `wspace/data/ieee/Ieee14Bus_LargeLoadQ2/ieee14.ieee`                                               |
| Problem | Bus13 and Bus14 both carry j50.0 MVAr — past the nose point; ACLF does not converge               |
| Result  | Q13 50.0 → **45.505**, Q14 50.0 → **21.320** MVAr; **V13 = 0.899**, **V14 = 0.891** pu (7 passes) |




### Scripts


| File                                                              | Role                                                                                                                                        |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `…/Ieee14Bus_LargeLoadQ2/scripts/ieee14_qv_adjust.gvy`             | The adjuster. Walks Q13/Q14 from a solvable anchor to the largest load Q that keeps both buses inside the band                                |
| `…/Ieee14Bus_LargeLoadQ2/scripts/ieee14_qv_adjust_0p90to0p91.gvy`  | The same adjuster for the [0.90, 0.91] band, targeting the midpoint (Example B′); create on demand                                          |
| `…/Ieee14Bus_LargeLoadQ2/scripts/ieee14_adjBus1314Q_0p90to0p91.gvy` | Mutating. Sets Bus13 to 13.5 MW + j47.33 MVAr and Bus14 to 14.9 MW + j17.51 MVAr — the pair Example B′ found; create on demand            |

The `[0.89, 0.90]` companions this table used to name (`ieee14_dvdq_matrix.gvy`,
`ieee14_adjBus1314Q_0p89to0p90.gvy`) are intentionally not restored; case-folder `scripts/`
directories are fixtures and do get rebuilt. Create only the setter for the band you need. The
adjuster is the derivation; re-running it reproduces the 45.5053 / 21.3202 MVAr pair.

Bare script names resolve to the case folder's `scripts/` directory under `interpss_run_gvy`. The
adjuster is the **derivation** of the two Q values; the setter is the **fixture** that applies them.




### Why the reference matrix alone fails

B″ moves with bus type and is far from the AC sensitivity on a stressed path:


| Network state                                                    | `dV/dQinjection` (pu/pu)            |
| ---------------------------------------------------------------- | ----------------------------------- |
| Fresh parse — generators regulating as PV                        | `[ 0.1172 0.0608 ; 0.0608 0.2558 ]` |
| After limit-controlled solves — generators at Q limits (`GenPQ`) | `[ 0.3731 0.2723 ; 0.2723 0.4437 ]` |


AC `|dV(Bus13)/dQload(Bus13)|` grows from 0.086 pu/pu at the anchor (V13 ≈ 1.05) to 0.509 at
the target (V13 ≈ 0.90). The adjuster therefore re-measures `J` at the current point every pass
and keeps B″ only as a fallback when a probe will not solve.

### Measure the operating-point matrix

Perturb one load Q at a time, solve, divide voltage response by the perturbation, then restore
Q **and** saved bus voltages and re-solve before the next column:

```groovy
EPS = 0.01d                       // pu, 1 MVAr
BUSES.eachWithIndex { id, c ->
    def qSave = BUSES.collect { qOf(it) }
    def vSave = snapV()
    setQ(id, qSave[c] + EPS)      // +EPS of *load* Q
    if (solveLf()) {
        def vp = BUSES.collect { vOf(it) }
        BUSES.eachWithIndex { bid, r -> J[r][c] = (vp[r] - v0[r]) / EPS }
    } else {
        J[0][c] = -M[0][c]; J[1][c] = -M[1][c]
    }
    BUSES.eachWithIndex { bid, i -> setQ(bid, qSave[i]) }
    restoreV(vSave); solveLf()
}
```


| V13 / V14 (pu)      | J self terms        | J cross term |
| ------------------- | ------------------- | ------------ |
| 1.0504 / 1.0355     | -0.086 / -0.209     | -0.047       |
| 0.9450 / 0.9368     | -0.424 / -0.487     | -0.330       |
| **0.8990 / 0.8910** | **-0.509 / -0.575** | **-0.408**   |




### Adjuster loop

Start from a solvable anchor (base IEEE-14 Q13 = 5.8, Q14 = 5.0 MVAr, flat start) because the
stored case has no solution. Each pass: measure V, measure J, take a damped Newton step with a
predicted-move cap and a line search that halves until `max|V − target|` improves.


| Pass | Q13, Q14 (MVAr)    | V13, V14 (pu)        |
| ---- | ------------------ | -------------------- |
| 1    | 26.514, 9.458      | 1.00847, 1.00084     |
| 4    | 38.794, 17.493     | 0.94500, 0.93684     |
| 7    | **45.505, 21.320** | **0.89900, 0.89100** |


The target is the band corner inset by 1e-3 pu (V13 → 0.899, V14 → 0.891) — the largest load Q
that keeps both buses *strictly* inside [0.89, 0.90]. Unlike Example A, this is not the midpoint:
the point of the exercise is maximising reactive load under the band.

### Verify

Converged; Bus14 **0.891**, Bus13 **0.899** remain the lowest buses and sit inside the window.
All four generators are pinned at reactive limits (`GenPQ`) — both buses are held by the network
alone, which is why the reference matrix and the AC Jacobian diverge so far.

### Reproduce

```text
interpss_case_load({ case: 'wspace/data/ieee/Ieee14Bus_LargeLoadQ2/ieee14.ieee' })
interpss_case_copy()
interpss_run_gvy({ script: 'ieee14_qv_adjust_0p90to0p91.gvy', onCopy: true })   # adjusts + solves the copy; create if absent
interpss_case_copy()                                                           # fresh copy for the setter
interpss_run_gvy({ script: 'ieee14_adjBus1314Q_0p90to0p91.gvy', onCopy: true }) # create if absent
interpss_run_aclf({ onCopy: true })                                            # confirm V13 / V14
```

With no setter file, pass the two edits inline:

```text
interpss_run_gvy({ onCopy: true,
  script: "aclfnet.getBus('Bus13').getContributeLoad('Bus13-L1').loadCP = new Complex(0.135, 0.4733); aclfnet.getBus('Bus14').getContributeLoad('Bus14-L1').loadCP = new Complex(0.149, 0.1751)" })
```

No ACLF is needed before the first step: the stored case does not converge, and the adjuster anchors
itself. Once the two Q values are known, the setter reproduces the state on its own — refresh the
working copy (`interpss_case_copy()`) and run it with `onCopy: true` so it starts from the stored
case. Prefer the shipped **[0.90, 0.91]** pair (Example B′); `ieee14_qv_adjust.gvy` is the older band
adjuster kept for reference.

**Lessons from this example:** solve the pair together; re-measure every pass; start from a
solvable anchor; mind the injection vs load convention (`J = −M`).

### Caveat — apply the values on a fresh working copy

A diverged ACLF leaves the model it ran on degraded: the generators stay switched to `GenPQ` at
constant Q, and a script that only edits loads cannot put them back to PV. The same Q values applied
on such a model do **not** reproduce these voltages — that state is roughly 4× stiffer (anchor `J`
self term −0.340 against −0.086 pu/pu) and reached the band with only Q13 = 33.9 / Q14 = 16.6 MVAr.
Apply the setter on a fresh working copy (`interpss_case_copy()`), which is also what makes the
result reproducible; the pristine base is never left degraded.

---



## Related

- `docs/user_guide/loadflow-adjustment-user-guide.md` — practical how-to for DSH Chat
- `docs/groovy-script-adapter-architecture.md` — `aclfnet` / `senAlgo` binding and sensitivity semantics
- `docs/interpss-tools.md` — `interpss_run_gvy` / `interpss_run_aclf` contracts
- Example A′ (scripts created on demand): `Ieee14Bus_LargeLoadQ/scripts/ieee14_dvdq_Bus14_0p90to0p91.gvy`,
  `ieee14_adjBus14Q_0p90to0p91.gvy`
- Example B′ (scripts created on demand): `Ieee14Bus_LargeLoadQ2/scripts/ieee14_qv_adjust_0p90to0p91.gvy`,
  `ieee14_adjBus1314Q_0p90to0p91.gvy`
- Skills: `ipss-case-aclf-adjust` (the packaged workflow), `ipss-case-script`, `ipss-case-aclf`
- Release: [Release-V0.7.0.md](release_note/Release-V0.7.0.md) (Diagram line); load-Q fixtures
  refreshed with the 0.6.33 → 0.7.0 workspace updates

