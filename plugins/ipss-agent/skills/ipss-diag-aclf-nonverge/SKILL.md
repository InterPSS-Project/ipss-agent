---
name: ipss-diag-aclf-nonverge
description: "Use when an InterPSS AC load flow reports Converged: false, or returns an impossible solution (negative generation, 2+ pu bus voltages) — for the current simulation case or a named IEEE CDF / PSS/E RAW / BPA Dat case — to decide whether the case is past its transfer limit, has a data error, or was masked by the load model, and to bracket and bisect the limit on the working copy with Groovy edits."
metadata:
  short-description: Diagnose a non-converging ACLF
---
## Codex Desktop runtime

- Before the first InterPSS call, run `interpss_status({ workspaceRoot: "/absolute/path/to/ipss-agent" })`. The MCP process locks to that workspace; use a new chat for another repository.
- DSH tabs are not available here. The current case is the case loaded in the bridge, or pass `case` explicitly. Use Codex-native file tools for workspace browsing, Markdown reports, and generated diagrams.
- A JVM-intensive call may return `{ jobId, status }`. Poll `interpss_job_status({ jobId, waitSeconds: 30 })` until `completed` or `failed`, then read `result`.
- Use the interactive result card for Bus/Branch/Gen/Load/Contingency/OptAdj tables and report actions. `interpss_read_rows` is the same bounded paging API for chat-driven exploration.

# InterPSS Non-Convergence Diagnosis

`Converged: false` is a **successful tool call with an unsuccessful solve**. Before touching the
solver, decide which of three things happened:

| Diagnosis | Signature | Where the evidence is |
| --- | --- | --- |
| **No solution** (past the P–V nose) | diverges only above some parameter value; below it the curve turns over | step 4 bracketing |
| **Data error** | one field differs from a reference case; the mismatch bus is where the edit is | step 2 diff |
| **Model/config masking** | "converges" to 0.0 pu or to a load that was silently shed | step 3 load model |

Worked anchor: an IEEE 14-bus case with 150 MVAr at one 35 kV bus — no solution above ≈116 MVAr,
where that bus sits at 0.535 pu. The full process and its pitfalls are in
`docs/diagnosis/aclf_diverge_diagnosis_process.md`; the copy/Groovy mechanics in
`docs/diagnosis/working_copy_scenario_approach.md`.

---

## Step 0 — reproduce and capture

```
interpss_case_load({case})
interpss_run_aclf({case})
```

Record from the card: `Converged`, the **mismatch buses** (they name the electrical neighbourhood),
generation and load. Then check whether the returned state is physical:

- **Negative total generation** and **bus voltages of 2–5 pu** while the PV buses sit at their
  setpoints = a diverged iterate. Do not quote any total from that run, and do not re-run the
  identical call expecting a different answer.
- PV buses at their setpoints is not evidence of health — it means the PQ island ran away.

## Step 1 — prove you are solving the file on disk

The bridge reuses the held model by path, so a case edited after the last load keeps being solved in
its old state. `interpss_case_load` reporting "Already loaded" does **not** re-read the file. Force a
re-parse and prove a value in the same call:

```
interpss_run_gvy({
  case, reload: true,
  script: 'return "re-parsed: Bus14 loadQ = " + ' +
          'aclfnet.getBus("Bus14").getContributeLoad("Bus14-L1").loadCP.imaginary + " pu"'
})
```

Any `reload: true` also clears an existing working copy — reload before copying, never during a sweep.

## Step 2 — isolate the change against a reference

With a known-good sibling case the diff usually names the cause outright:

```bash
diff wspace/data/.../reference.ieee wspace/data/.../case.ieee
```

Read it with the MW/MVAr rule: a **MW** change moves angles and thermal loading; a **MVAr** change at
a weak bus moves voltage magnitudes and nothing else. Angles unchanged while voltages collapse means
the active-power network is untouched — the problem is reactive.

## Step 3 — check the load model before believing any "converged"

The run uses `<case folder>/config/aclf_run.json` when present, else the project default.

| Key | Default (project) | Effect |
| --- | --- | --- |
| `busLoadLowVoltAdj` | `true` | below `vConstPMin` (0.7 pu) const-P loads become const-I; below `vConstIMin` (0.5) const-Z |
| `applyLimitControl`, `pvBusLimitControl` | `true` | PV buses convert to PQ at their Q limits |
| `nonDivergent` | `true` | divergence handling inside NR |

For any loadability question set `busLoadLowVoltAdj: false` in the **case folder's** config (there is
no scratch config any more). Then verify from the run's own `_DF_load.csv` that the load was served:

```text
Bus14-L1   ConstP   PLoadTotal 0.0907  QLoadTotal 0.4870   PLoad 0.149  QLoad 0.800
```

`QLoadTotal < QLoad` on some buses and equality on others = relaxation active; those points are not
constant-power results, and a 0.0 pu bus serving 0 MW is a degenerate state, not a solution.

## Step 4 — bracket and bisect on the working copy

Setup (once; the reload is required because step 0 solved the base):

```
interpss_run_gvy({case, reload: true, script: 'return "pristine"'})
interpss_case_copy({case})
```

Each trial — refresh, edit one parameter absolutely, solve the copy, read:

```
interpss_case_copy({case})                       # refresh: cold start from the base voltages
interpss_run_gvy({
  case, onCopy: true,
  script: '''
def b = aclfnet.getBus("Bus14")
def v = b.getVoltageMag()
b.getContributeLoad("Bus14-L1").loadCP = new Complex(0.149, 1.162)
return "prev V14 = " + v + " pu -> Q14 = 116.2 MVAr"
'''
})
interpss_run_aclf({case, onCopy: true})           # writes result/copied/<stem>_copy_*
interpss_case_summary({scope: "bus", numRec: 5})   # the copy is the active net
```

- The edit is **absolute** (`loadCP = new Complex(P, Q)`, pu), so trials cannot accumulate; the probe
  returns the start point (the base voltage on a refreshed copy). The load id (`Bus14-L1`) is the
  case's contribute-load id — take it from `_DF_load.csv` (`LoadID`) when porting the snippet.
- Some other parameter can be swept the same way: `gen.pGenLimit = new LimitType(pMax, 0)`,
  `branch.ratingMva1 = 600`, `branch.status = false`.
- **Bracket** [solves, fails], then halve — 0.2 MVAr resolution was enough for the worked example
  (a dozen solves). **Keep the last converged point** and quote the parameter *and* the state there.
- **On a failure, re-copy before the next trial**: a diverged solve poisons the copy. Dropping the
  refresh warm-starts from the previous point (faster, but it can hide multiple solutions).
- While a copy exists, `interpss_case_summary` / `interpss_network_info` describe the copy, and
  `interpss_run_aclf` without `onCopy` still solves the **base**.

## Step 5 — validate the limit point

Before reporting the limit, check the last converged state:

1. **PV buses at their setpoints** — proof it is the voltage-regulated branch. Buses at `QGen = QMax`
   yet still holding their setpoint are at the edge of control, not converted.
2. **ΔV ≈ (P·R + Q·X)/V** on the feeders into the failing bus — it names the driver (degrades by a
   few percent at a 0.3–0.4 pu drop, but still identifies it). If it does not match at all, look for a
   tap, an open branch or bad impedance data instead of a load problem.
3. **Q balance**: `ΣQ_gen = ΣQ_load + ΣQ_branch_loss − ΣQ_shunt`. Near the fold the branch loss term
   explodes (the worked example: 185 MVAr of loss on a 230 MVAr demand).
4. **Which element binds** — the feeder pair, a transformer, or generation. Quote it.

## Step 6 — conclude

Report, in this order:

- **verdict**: no solution / data error / masking, with the parameter value that separates them;
- **the limit and its state** (e.g. "≈116.3 MVAr at Bus 14, V14 = 0.535 pu; 116.4 fails");
- **the evidence**: mismatch bus, PV-bus status, the binding element;
- **distance past the limit** (`requested − max`, e.g. ~34 MVAr) and the remedies: correct the data,
  add reactive support at the binding bus, reinforce the path — sized with a re-solve, not by
  extrapolation (`$ipss-adj-aclf-loadq`, `docs/load-q-adjustment.md`);
- **what not to conclude**: a `Converged: true` under relaxation is not evidence the load is served,
  and a negative total generation is not a dispatch.

## Pitfalls

| Symptom | Cause | Fix |
| --- | --- | --- |
| Same result after editing the file | bridge reuses the held parse | `reload: true` + probe a value (step 1) |
| `Converged: true` at a nonsense voltage | `busLoadLowVoltAdj` relaxed the load | check `PLoadTotal` vs `PLoad`; set the flag `false` |
| Negative total generation | diverged iterate | ignore totals; read the mismatch bus |
| Curve not monotone | an off-branch solution | keep points whose PV buses are at setpoints; cold start |
| A trial diverges, the next ones fail earlier | the copy kept the diverged state | re-copy before continuing |
| `onCopy` fails "no working copy" | never copied, or a reload cleared it | `interpss_case_copy` |

## Related

- `$ipss-case-copy` — the working copy; `$ipss-case-script` — Groovy edits and probes
- `$ipss-case-aclf` — the solve this diagnosis starts from; `$ipss-case-summary` — ranked reads
- `$ipss-diag-aclf-low-volt` — when the same case converges but runs below its voltage band
- `docs/diagnosis/aclf_diverge_diagnosis_process.md` — the full process with the worked case
- `docs/diagnosis/working_copy_scenario_approach.md` — the copy/Groovy method in general
