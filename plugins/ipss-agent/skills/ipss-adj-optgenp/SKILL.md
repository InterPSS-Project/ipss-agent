---
name: ipss-adj-optgenp
description: Use when asked to relieve basecase, N-1 or combined branch thermal overloads on the current InterPSS simulation case (or a named IEEE CDF / PSS/E RAW / BPA Dat case) by redispatching generator active power — the generator optimization adjustment (OptAdj) — and to report the gen adjustments and the before/after branch loadings.
metadata:
  short-description: Redispatch generation to relieve overloads (basecase + N-1 by default)
---
## Codex Desktop runtime

- Before the first InterPSS call, run `interpss_status({ workspaceRoot: "/absolute/path/to/ipss-agent" })`. The MCP process locks to that workspace; use a new chat for another repository.
- DSH tabs are not available here. The current case is the case loaded in the bridge, or pass `case` explicitly. Use Codex-native file tools for workspace browsing, Markdown reports, and generated diagrams.
- A JVM-intensive call may return `{ jobId, status }`. Poll `interpss_job_status({ jobId, waitSeconds: 30 })` until `completed` or `failed`, then read `result`.
- Use the interactive result card for Bus/Branch/Gen/Load/Contingency/OptAdj tables and report actions. `interpss_read_rows` is the same bounded paging API for chat-driven exploration.

# InterPSS Generator Redispatch (OptAdj)

Relieve **branch thermal overloads** on the current simulation case by moving control generators'
active power: a DC-sensitivity (SSA) scan collects the branches above a *scan* threshold, a linear
program redispatches the generators so the monitored loadings stay under a percent-of-rating
*OptAdj* threshold, and the same monitored set is re-checked. In DeepSeek Harness this is a single
tool call; other agents use [Fallbacks](#fallbacks).

The method, its prerequisites and the core regression anchors are documented in
[docs/gen_opt_adjustment.md](../../../docs/gen_opt_adjustment.md).

## Prerequisites — the tool refuses without both

| Requirement | Why | How to satisfy |
|---|---|---|
| A **P gen limit** on every active generator | The optimizer's constraint builder dereferences `getPGenLimit()` with no null check | Apply a `scripts/*.gvy` that sets `gen.pGenLimit` (the IEEE 39 fixture's `scripts/ieee39_limit_setup.gvy` is the pattern) |
| **Rating MVA 1** (`LimMvaA`) on every branch | The scan computes `abs(flow / getRatingMvaA()) * 100`, so an unrated branch reads as infinite loading | The same script sets `ratingMva1` (34 lines @ 600 MVA, 12 transformers @ 800 MVA on IEEE 39) |

Neither is guessed for you: a case that lacks them fails with the generator/branch names and the
count. Loading is measured against rating MVA 1 only — `ratingProvider` is a CA knob and does not
exist here.

## Tool call at a glance

```
interpss_case_optadj({ case?, optAdjType?, scanLoadingThreshold?, optAdjLoadingThreshold?,
                       contingencyFile?, optAdjConfig?, reload? })
```

| Argument                 | Default          | Meaning                                                                                                                                                                                                                                                                                   |
| ------------------------ | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `case`                   | loaded bridge case    | The case to run, resolved like every other tool (`data/…`, `wspace/data/…`, an absolute path under `/wspace/data/`, or a preset label)                                                                                                                                                    |
| `optAdjType`             | `genAdjBoth`     | **This skill's default is `genAdjBoth`** (0.9.1): one basecase scan + one N-1 scan at one threshold, optimized together,  `genAdjBaseCase` (the tool's own default) does pre-contingency only; `genAdjCA_N-1` does post-contingency only. Pick a single family only for a targeted study |
| `scanLoadingThreshold`   | `80`             | Candidate-collection percentage (`0 < t <= 1000`): 50 in the basecase mode, 80 in the N-1 **and combined** modes, when unset — the combined mode uses the one value for both of its scans                                                                                                                                                                                |
| `optAdjLoadingThreshold` | `100`            | The percentage the LP enforces (`0 < t <= 1000`)                                                                                                                                                                                                                                          |
| `contingencyFile`        | all N-1 outages  | `genAdjCA_N-1` only: the contingency JSON, addressed exactly like the CA tool's argument; the basecase mode **rejects** it                                                                                                                                                                |
| `optAdjConfig`           | —                | The same keys as one partial object; an unknown key is rejected with the list of known ones. The scalar arguments win per key                                                                                                                                                             |
| `reload`                 | —                | Not supported: OptAdj always runs on the working copy, and reload replaces the base and clears that copy — reload, call `interpss_case_copy`, then run                                                                                                                                     |
| `onCopy`                 | —                | Accepted for compatibility only: OptAdj always runs on the working copy created by `interpss_case_copy`, and the pair lands under `result/copied` as `<stem>_copy_DF_optadj_gen.csv` / `<stem>_copy_DF_optadj_branch.csv` .**Every call must be preceded by `interpss_case_copy`** (Step 2 below) — no exception, including a second redispatch |
| `applyAndSolve`          | `true`           | After the redispatch, set every reported generator to `genP + adjP` on the working copy and run an AC load flow on it into `result/copied`. The reply adds `aclfRan` / `aclfConverged`                                                                                                         |

Resolution is most-specific-first: `optAdjConfig` → the scalar file-key arguments → the case folder's
`config/opt_adj_run.json` → the built-in defaults. `optAdjType` is **not** one of the six keys the Java
record reads — it travels as its own argument to the bridge, so the payload never contains it. The
Host resolves it as **tool argument → an** `optAdjType` **in** `optAdjConfig` **or in the file (0.7.4–0.7.10
files name it there) → a contingency file means N-1, otherwise basecase**, the same inference the CLI
makes. There is no filename discovery (unlike CA): only the N-1 mode reads a contingency file, and it
must be named.

The file has **eight** keys: `scanLoadingThreshold`, `optAdjLoadingThreshold`, `contingencyMode`
(`all`  `custom`), `contingencyFile`, `monitorMode` (`all`  `custom`), `monitoredBranchFile`,
`sparseSenMatrix` (boolean, `true` = sparse sensitivities, the default; `false` selects the dense
path) and `threads` (`0` = one SSA worker per available processor).

The monitor pair (`monitorMode` / `monitoredBranchFile`, 0.9.11) restricts **which branches the scan and the LP watch**: `all` keeps every branch in the case, `custom` names a monitored-branch JSON (wspace-relative, exactly the CA table's file) and only those branches become constraints and rows of the result pair. A `custom` mode with no readable file is refused, like the contingency pair. When `opt_adj_run.json` does not name the pair, it is **copied from the case's `ca_run.json`** at run time, so the redispatch watches the same branches the CA screens do; an explicit value (including `"all"`) in `opt_adj_run.json` always wins.

**The N-1 mode token changed in 0.7.8.** The Java record renamed `genAdjCaN_1` to `genAdjCA_N-1`, and
the bridge now accepts the canonical token only. The Host maps the retired spelling wherever it reads
the mode — the argument, `optAdjConfig` or the file — so `optAdjType: 'genAdjCaN_1'` still runs and
still runs the N-1 scan (and, since 0.9.4, writes the same single result pair); the tool advertises the canonical token, and a bad token
reports `expected genAdjBaseCase|genAdjCA_N-1`.

The skill's default mode is **`genAdjBoth`**; the tool's own default is `genAdjBaseCase`, so always pass `optAdjType: 'genAdjBoth'` explicitly on a normal run. The tool's built-in default for `applyAndSolve` is `false`. OptAdj **always runs on the working copy** (`onCopy` is accepted for compatibility and is always true). This skill always **passes `applyAndSolve: true` explicitly** — the applied solve is what proves the dispatch. **Call `interpss_case_copy` first, on that same call** — one copy per OptAdj call.

The call returns the mode, both resolved thresholds, `contingencies`, `scanned`,
`overLimitBefore` / `overLimitAfter`, `controlGens`, `gensAdjusted`, the two result file names and
the runner's raw `OptAdjSummary` — field by field below under [Reading the result](#reading-the-result).

**Always the working copy.** OptAdj always redispatches `aclfNetCopy`: it writes beside the copy's ACLF tables under `result/copied` with the `<stem>_copy` stem, so a what-if redispatch never touches the stored case's `result/` files. The copy must exist — call `interpss_case_copy` first, otherwise the run is refused with `no working copy; run interpss_case_copy first`. `onCopy` is accepted for compatibility and always true; `reload` is refused (a reload replaces the base and clears the copy), and there is no CLI path — `IpssCmd optadj` holds no working copy:

```
interpss_case_load({ case: '…' })
interpss_case_copy({ case: '…' })                                       // required before every OptAdj call
interpss_case_optadj({ optAdjType: 'genAdjBoth', applyAndSolve: true }) // result/copied
```

**Applying the redispatch (0.8.47).** By default the LP's `adjP` lives only in the two CSVs — the
model keeps its schedule. `applyAndSolve: true` writes `genP + adjP` back onto the redispatch target
and solves that net in AC, so a later `interpss_run_aclf`, `interpss_case_ca` or report sees the
adjusted operating point:

```
interpss_case_copy({ case: '<case>' })                                   // required for onCopy
interpss_case_optadj({ optAdjType: 'genAdjBoth', onCopy: true, applyAndSolve: true })
```

The ACLF tables land in the run's own folder (`result/copied/` with the `<stem>_copy` stem for a copy
run) as `<stem>_DF_bus/branch/gen/load.csv` + `<stem>_network_info.txt`, and the reply reports
`aclfRan` / `aclfConverged`.

## Preferred path (DeepSeek Harness)

### Step 0 — load the selected case

```
interpss_case_load({})
```

A no-op (`alreadyLoaded: true`) when the bridge already holds the case. Pass `case` to target a
different one.

### Step 1 — make the case adjustable (only if it is not already)

```
interpss_run_gvy({ script: 'ieee39_limit_setup.gvy', reload: true })
```

Check the script's return value for the gen and branch counts. Skip this step when the case file
itself carries the limits and ratings.

### Step 2 — the copy rule (a copy before every OptAdj call)

**Rule: every `interpss_case_optadj` call is immediately preceded by
`interpss_case_copy`.** Not once per session, not once per study — per call.
`interpss_case_optadj` always redispatches `aclfNetCopy`, and that copy exists only after `interpss_case_copy`;
without it the run is refused with `no working copy; run interpss_case_copy first`, and it never
falls back to the base silently.

That means each OptAdj run starts from a **fresh copy of the pristine base**: a second run does not
inherit the dispatch an earlier `applyAndSolve` run applied. If one run must build on another's
adjusted dispatch, that is a deliberate chain — say so, and treat the second run's "before" numbers
as the first run's "after" state.

Because of that refresh, the `Before` column is always the **pristine** operating point, while a CA run
in the same session screens the *working copy* — which still carries the earlier redispatch and its AC
solve. The two then differ by one dispatch (Texas 2K: `Bus3101→Bus3104` 180.30 % before the run vs
102.44 % when CA screens the redispatched copy). Reload the case before the CA to compare like with
like, and read the CA card's `screened:` label (0.9.16) to know which net it used.

### Step 3 — redispatch (default: basecase + N-1 together, `genAdjBoth`)

```
interpss_case_copy({ case: '<case>' })                                                    // onCopy ⇒ copy first
interpss_case_optadj({ optAdjType: 'genAdjBoth', onCopy: true, applyAndSolve: true })
```

This is the **default the skill runs**: `IEEE39_OptBoth_SsaResult_Sparse_Sample` — one basecase scan
and one N-1 scan at the same `scanLoadingThreshold` (default **80** for both), merged into a single
constraint set, optimized together with the contingency optimizer, then re-checked per family. Use it
whenever the ask does not name one family: a basecase-only fix waits until an outage makes the branch
overload, and an N-1-only fix leaves the intact network worse, so the combined run is the one that
holds under both.

The pair is the case's usual `<stem>_copy_DF_optadj_gen.csv` / `_branch.csv` (one pair for every mode,
0.9.4) and its branch table carries **both** kinds of row: basecase rows with an empty `outageBranchId`
and N-1 rows that name the outage. `applyAndSolve` writes the bus/branch/gen/load
tables beside them and the adjusted dispatch reaches the copy; `optAdjLoadingThreshold` (100 by
default) is the percentage the LP enforces.

Reference numbers on IEEE 39 (limits applied, 90 %/100 %): 45 contingencies, **22 scanned entries
(2 basecase + 20 outage)**, 9 → 5 at or above 100 %, 7 of 10 control generators adjusted.

### Step 4 — basecase only (`genAdjBaseCase`)

```
interpss_case_copy({ case: '<case>' })                                                    // onCopy ⇒ copy first
interpss_case_optadj({ optAdjType: 'genAdjBaseCase', onCopy: true, applyAndSolve: true })
```

Pre-contingency loading only — the tool's own default, and the right mode when the ask is explicitly
about today's intact network (e.g. "the basecase has two lines over 100 %"). Scan defaults to 50 %,
which is a wider candidate net than the combined mode's 80 %. Results: `result/copied` as the same
`<stem>_copy_DF_optadj_gen.csv` / `_branch.csv` pair (the last run of the case wins).

### Step 5 — N-1 only (`genAdjCA_N-1`)

```
interpss_case_copy({ case: '<case>' })                                                    // onCopy ⇒ copy first
interpss_case_optadj({ optAdjType: 'genAdjCA_N-1', onCopy: true, applyAndSolve: true })   // all N-1 outages, scan 80 %

interpss_case_copy({ case: '<case>' })                                                    // onCopy ⇒ copy first
interpss_case_optadj({ optAdjType: 'genAdjCA_N-1', onCopy: true, contingencyFile: 'sub_115kV.json' })
```

Post-contingency only — use it when the question is about outage performance and the intact network is
not the subject. The copy is refreshed here exactly as in Steps 3–4 (the rule has no exception), so the
scan starts from the pristine base and its `genP` column shows the scheduled values. If you want a
basecase dispatch as this run's starting point, say so explicitly; otherwise the runs are independent
and their numbers are comparable.

`contingencyFile` is a file in the resolved case's folder or a `data/…` path, exactly like
`interpss_run_ca`'s argument. It is **only** meaningful for `genAdjCA_N-1`; a basecase run rejects it.
The N-1 listed default is every branch not connected to the reference bus.

`reload: true` re-parses the case file first — see the mutation caveat below.

### Reading the result

| Field | Meaning |
|---|---|
| `optAdjType` | The mode actually run |
| `scanLoadingThreshold` / `optAdjLoadingThreshold` | The thresholds actually applied (the mode's default when unset) |
| `contingencies` | Outages applied (0 in basecase mode, 45 on IEEE 39) |
| `scanned` | Candidate entries the scan collected above the scan threshold |
| `overLimitBefore` / `overLimitAfter` | Entries at or above the OptAdj threshold, before and after the redispatch |
| `controlGens` / `gensAdjusted` | Generators the optimizer considered / moved by a material `adjP` |
| `genFile` / `branchFile` | The two result CSVs under `wspace/<case dir>/result/` |
| `optAdjSummary` | The runner's raw `OptAdjSummary` text, for cross-checking |

| CSV | Columns |
|---|---|
| `<stem>_DF_optadj_gen.csv` (every mode) | `genName, genP, adjP, limitMax, limitMin` — one row per reported generator, largest `adjP` first, in **MW** (a `[0, 7] pu` limit shows as `700`) |
| `<stem>_DF_optadj_branch.csv` (every mode) | `branchId, outageBranchId, loadingType, limitMW, baseFlowMW, loadingBeforePct, shiftedFlowMWAfter, loadingAfterPct` — `loadingType` says `Basecase` or `N-1` — one row per scanned entry, before and after; `outageBranchId` empty in basecase mode. The runner writes `shiftedFlowMWAfter` as `0.0` on every row, so read `loadingAfterPct` (or derive `loadingAfterPct × limitMW / 100`) rather than that column |

**One pair for every mode (0.9.4):** `genAdjBaseCase`, `genAdjCA_N-1` and `genAdjBoth` all write
`<stem>_DF_optadj_gen.csv` / `<stem>_DF_optadj_branch.csv`, so **the last run of a case wins** — re-run the
mode you want to read. The mode is still visible in the rows: an empty `outageBranchId` is a basecase
entry, a named one an N-1 pair, and a combined run carries both.

The settled card shows the summary plus an **Explore results** row with a **Gen adjustments** and a
**Branch loading** table, paged through the same endpoint the tab uses and opened worst
`loadingAfterPct` first. Point the user at it instead of pasting rows.

Measurements on the IEEE 39 fixture (this workspace): **combined 90 %/100 % → 45 contingencies, 22
entries (2 basecase + 20 outage), 9 → 5 at or above 100 %, 7 of 10 control generators adjusted**; N-1
90 %/100 % → 45 contingencies, 7 → 4 entries, peak 138.8 % → 125.3 %, 6 of 10 adjusted; basecase
50 %/100 % → 20 candidates, 2 → 2 entries, peak 103.4 % → 100.0 %, 3 of 10 adjusted.

### Listing the branches after the run

When the ask is the **branch loading after the adjustment** — not just the summary — read
`<stem>_DF_optadj_branch.csv`. The card's **Branch loading** table opens on the same data and sorts
the same way; list the rows yourself only when the caller wants them in the reply.

Show one row per entry, worst `loadingAfterPct` first:

| Column | Show as | Note |
|---|---|---|
| `branchId` | branch | The monitored branch |
| `outageBranchId` | outage | The contingency that produced the entry; empty in basecase mode |
| `loadingType` | type | `Basecase` for an entry with no outage, `N-1` for one that names one (0.9.10) |
| `limitMW` | rating | The rating the scan measured against, i.e. rating MVA 1 |
| `baseFlowMW` | — | The **pre-contingency (basecase) flow**, in MW and signed by flow direction. It is *not* the MW behind `loadingBeforePct` in N-1 mode — do not show it as the "before MW" there |
| `loadingBeforePct` | before % | The scan's pre-redispatch loading (post-contingency, in N-1 mode) |
| `loadingAfterPct` | after % | The post-redispatch loading — the number to filter and sort on |
| — | before MW | Derive as `loadingBeforePct × limitMW / 100` — the flow that produced the percentage, and therefore the flow the outage actually causes. **Do not** read `baseFlowMW` for this |
| — | after MW | Derive as `loadingAfterPct × limitMW / 100`; **do not** read `shiftedFlowMWAfter`, which the runner writes as `0.0` on every row |

The two MW columns both come from the percentages, so a row is internally consistent: MW and % then
describe the same flow. `baseFlowMW` matches the derived before MW only in basecase mode (there the
scan is pre-contingency, so the two are the same state); in N-1 mode it is the pre-outage flow and is
typically far smaller — IEEE 39 `Bus24->Bus23(1)` under outage `Bus22->Bus21(1)` is
`baseFlowMW = −351.6` but `loadingBeforePct = 138.85 %` of 690 MVA = **958.1 MW**, which is the number
the CA post-contingency flow also reports.

```bash
cd wspace/<case dir>/result
python3 - <<'EOF'
import csv
rows = list(csv.DictReader(open('<stem>_DF_optadj_branch.csv')))
f = lambda r, k: float(r[k] or 0)
T = 100.0                                   # the run's resolved optAdjLoadingThreshold
rows.sort(key=lambda r: -f(r, 'loadingAfterPct'))
for r in rows:
    lim, bf, af = f(r, 'limitMW'), f(r, 'loadingBeforePct'), f(r, 'loadingAfterPct')
    if af >= T:
        print(f"{r['branchId']:<20}{r['outageBranchId']:<20}{lim:>7.0f}"
              f"{bf*lim/100:>9.1f}{bf:>8.2f}%{af:>8.2f}%{af*lim/100:>9.1f} MW")
EOF
```

Filter at the run's **resolved** `optAdjLoadingThreshold`, not a hard-coded 100: it is 100 by default
but may have been overridden, and `overLimitBefore`/`overLimitAfter` count entries at or above exactly
that value. State which threshold the list uses.

Four scope limits worth stating with the list:

- it covers **only the scan's candidates** — entries at or above `scanLoadingThreshold` (50 % basecase,
80 % N-1) *before* the redispatch. A branch below that bar is absent from the file entirely, so the
list is not the case's full branch set and cannot prove no other branch overloads;
- the redispatch can **raise** a listed entry (`Bus3→Bus2` 61.69 % → 64.45 % on the IEEE 39 basecase
run) — the scan's candidate set, not the pre-redispatch overload set, is what gets re-checked;
- it is the **DCLF/LODF study state**, not an AC solution, and (per the caveat below) the held model
usually still carries the scheduled dispatch — so this CSV is the only place the post-adjustment
state exists until the setpoints are re-applied with a script;
- the `adjP` column of the gen CSV sums to ~zero — the redispatch moves MW between machines, it does
not create it (IEEE 39 basecase: `+37.28 − 27.25 − 10.03 = 0`). Entries with identical before and
after are the ones the optimizer's constraints left alone.

Worked example (IEEE 39 basecase, 50 %/100 %): 20 rows, 2 at/above 100 % after — worst
`Bus29->Bus38(1)` 103.41 % → **100.02 %** (800 MVA) and `Bus22->Bus21(1)` 101.08 % → **100.01 %**
(600 MVA); six rows bit-identical before and after, and one worse.

### Replying after a run

Reply with **two tables** — the before/after overload card, then the generator adjustments.
Label the after-column **`After`** — no solver qualifier in the header; the prose under the
table carries the DCLF-versus-AC distinction when it matters. The tool
card carries the counts, so the reply does not restate them.

```
Basecase redispatch ran (scan 50 %, enforce 100 %) — the two basecase overloads are driven onto the limit:

| Branch | Rating | Before | After |
|---|---|---|---|
| BUS-29 → BUS-38 | 800 MVA | 103.41 % (−827.2 MW) | **100.02 %** (800.2 MW) |
| BUS-22 → BUS-21 | 600 MVA | 101.08 % (606.5 MW) | **100.01 %** (600.1 MW) |

Adjustments (3 of 10 control generators moved):

| Generator | Scheduled | AdjGenP | Limit |
|---|---|---|---|
| Bus30-G1 | 250.0 MW | **+37.28 MW** | max 700 |
| Bus38-G1 | 830.0 MW | **−27.25 MW** | max 830 (already at its cap) |
| Bus35-G1 | 650.0 MW | **−10.03 MW** | max 700 |
```

That example is the IEEE 39 basecase run verbatim, read off `ieee39_DF_optadj_branch.csv` and
`ieee39_DF_optadj_gen.csv`. Both cells read percentage-then-MW; in basecase mode the Before MW equals
the CSV's `baseFlowMW`; in N-1 mode
it does **not**, and the card takes the flow the outage produces instead:

| Branch | Rating | Before | After |
|---|---|---|---|
| BUS-24 → BUS-23 (outage BUS-22 → BUS-21) | 690 MVA | 138.85 % (−958.1 MW) | **125.25 %** (864.2 MW) |
| BUS-22 → BUS-21 (outage BUS-24 → BUS-23) | 690 MVA | 138.85 % (958.1 MW) | **113.79 %** (785.2 MW) |

`baseFlowMW` for those two rows is only −351.6 / 606.5 MW — the pre-outage flow, which pairs with no
percentage on the card.

**Overload table** — one row per entry at or above the resolved `optAdjLoadingThreshold`, worst
`loadingAfterPct` first, so the row count equals `overLimitAfter`. Build the rows per
[Listing the branches after the run](#listing-the-branches-after-the-run):

- **Branch** — `branchId`, rendered with `→` instead of `->`; in N-1 mode append the outage that
produced the row (`BUS-24 → BUS-23 (outage BUS-22 → BUS-21)`);
- **Rating** — `limitMW` in MVA, the basis the scan measured against;
- **Before** — same shape as After (0.9.16): the percentage first, the flow in parentheses —
`loadingBeforePct %` (`loadingBeforePct × limitMW / 100` MW). Leave the Before percentage **unbolded**
so the bold After figure stays the outcome to read. **Never** use `baseFlowMW` for that MW in N-1 mode:
it is the pre-contingency flow and is typically far smaller than the post-contingency flow the
percentage describes (the CA file's `PostFlowMW`, or `baseFlowMW`'s sign, gives the direction);
- **After** — `loadingAfterPct` in **bold**, then the flow in parentheses:
`**loadingAfterPct %**` (`loadingAfterPct × limitMW / 100` MW) — the same cell shape as Before, so the
two columns line up. Do not read `shiftedFlowMWAfter` (always `0.0`).

A row sitting *on* the threshold (`100.02 %`, `100.01 %`) is the LP boundary, not a violation: say so
rather than calling it an overload. When `overLimitAfter` is 0, say the overloads cleared and carry the
peak before → after in the lead line; the table then shows the worst few rows instead of an empty body.

**Adjustments table** — every generator row in `<stem>_DF_optadj_gen.csv`, largest `adjP` first, headed
`Adjustments (<gensAdjusted> of <controlGens> control generators moved):`

- **Generator** — `genName`;
- **Scheduled** — `genP` in MW — the pre-adjustment schedule, not the post-run value;
- **AdjGenP** — the CSV's `adjP` column, in MW, in **bold** with an explicit `+` on increases;
  the column sums to ~0. The reply header is `AdjGenP`; the file's column stays `adjP`.
- **Redispatched** — optional, `genP + adjP` in MW: the setpoint the run leaves behind. Label it
  `Redispatched`, never `Applied` or `New`;
- **Limit** — `max <limitMax>` (add `min <limitMin>` only when it is non-zero and binding), with
`(already at its cap)` when `genP == limitMax` — that is what explains a residual overload.

Then add prose only when it matters:

- the LP ran out of room — name the generators pinned at their P limit, which is why entries remain;
- a follow-up ACLF/CA is planned — say the model still holds the scheduled dispatch (caveat below), so
the tables' numbers live in the OptAdj CSVs only;
- the case was **refused** for a missing limit/rating — name the script step that fixes it;
- a **next step** is needed — `$ipss-case-aclf` to confirm the redispatched operating point in AC,
or `$ipss-case-ca` to re-screen it, or the NERC report.

### Choosing the right tool

| Want | Use |
|---|---|
| Redispatch generation to relieve basecase or N-1 overloads | `interpss_case_optadj` |
| DC contingency screening (what is overloaded, no adjustment) | `interpss_run_ca` (`$ipss-case-ca`) |
| Solve the case in AC and write the DF CSVs | `interpss_run_aclf` (`$ipss-case-aclf`) |
| Set the limits/ratings the redispatch needs | `interpss_run_gvy` (`$ipss-case-script`) |
| Summarize the case | `interpss_case_summary` |
| Explain which adjustment contributed to which overload (relief contribution) | Option 1 below (ontology query based) |
| Explain why residual overloads cannot be cleared (overloading limit) | Option 2 below (ontology query based) |

Typical order: `$ipss-case-load` → `$ipss-case-script` (limits/ratings, scenario edits) →
`$ipss-case-ca` (see what overloads) → `$ipss-case-copy` (the `onCopy` surface) →
`$ipss-adj-optgenp` (default `optAdjType: 'genAdjBoth'`) → `$ipss-case-aclf` (confirm in AC) →
the NERC report. With `applyAndSolve` the
OptAdj call already solves the redispatch, so the separate `$ipss-case-aclf` step is only needed when
you want the base case solved too.

## Optional follow-ups — ontology-query based

Two read-only analyses after a redispatch, run only when the caller asks for them. Both use the
`ipss_onto_*` ontology query tools (the InterPSS ontology toolset must be loaded); neither changes
the model or the CSVs.

### Option 1 — Relief contribution analysis (ontology query based)

Decompose the before→after change into per-generator contributions — "which adjustment relieved
which overload, by how much, and which ones worked against it".

1. **Applied adjustments** — `<stem>_copy_DF_optadj_gen.csv` under
   `wspace/<case dir>/result/copied/`: `genName`, `genP`, `adjP` (MW), `limitMax`, `limitMin`. Or
   `ipss_onto_get_optadj_result` (it also reports whether the live dispatch matches `genP + adjP`).
2. **Sensitivities at the redispatch point** —

       ipss_onto_get_redispatch_context({ minLoadingPct: <the run's resolved optAdjLoadingThreshold> })

   Each row is a monitored branch + outage with `postFlowMw` (signed), `ratingMw`, `loadingPct`
   and `highCgsfGenerators.rows`: `id`, `cgsf` (pu/pu), `loadingFactor` (= `sign(postFlowMw) × cgsf`),
   `pGenPu`, `upHeadroomPu`, `downHeadroomPu`, `swing`. Check `mayBeStale`; when true, run CA on the
   same copy first (`interpss_run_ca`) so the sidecar matches the post-redispatch dispatch. For one
   generator/branch pair use
   `ipss_onto_get_sensitivity({ type: 'CGSF', injectId: '<gen or bus id>', monitorId: '<branchId>', outageBranchId: '<outageId>' })`
   and apply the `sign(postFlowMw)` yourself.
3. **Contribution of adjustment `g` to constraint `r`** —

       ΔP_pu     = adjP(g) / 100                  // MW on the 100 MVA base — scale if the case base differs
       Δloading% = loadingFactor(g, r) × ΔP_pu × 100 / ratingMw(r) × 100

   - negative → **relief**, positive → **worsening** (percentage points of the branch rating);
   - sum over the adjusted generators and compare with the observed
     `loadingAfterPct − loadingBeforePct` from `<stem>_copy_DF_optadj_branch.csv`;
   - `loadingFactor` is evaluated at the post-redispatch operating point. DCLF with losses is only
     approximately linear for large moves (4–5 pu), so the sum gives the direction and ranking;
     the OptAdj branch CSV's before→after is the realized change.
4. **Reply** — per residual constraint (worst first), list the largest relief and worsening
   contributions, or one row per constraint with its top-N contributors. Call out the balance rule
   (the `adjP` column sums to ≈0, so increases are paid for by back-downs) and any unit pinned at
   its P limit (`upHeadroomPu`/`downHeadroomPu` = 0).

   IEEE 39 example (combined 90 %/100 % run, Bus6→Bus5(1) under outage Bus7→Bus6(1), 127.21 % →
   107.94 %): +4.5 pu on Bus30-G1 with loadingFactor −0.704 contributes ≈ −45.9 %-pts; +1.6 pu on
   Bus37-G1 ≈ −16.2 %-pts; the back-downs −2.68 pu on Bus35-G1 (+23.8 %-pts), −3.58 pu on Bus32-G1
   (+12.3 %-pts) and −0.27 pu on Bus38-G1 (+2.6 %-pts) are the counter-moves that also buy the
   relief on the Bus22→Bus21 / Bus24→Bus23 outage pair.

### Option 2 — Overloading limit analysis (ontology query based)

Explain whether and why the residual overloads above the enforce threshold cannot be cleared by P
redispatch — from the sensitivity and headroom data, not from iteration counts.

1. **Rows at/above the limit** — use the run's resolved `optAdjLoadingThreshold` (default 100;
   never hardcode it):

       ipss_onto_get_redispatch_context({ minLoadingPct: <optAdjLoadingThreshold> })

   The reply carries `mayBeStale`, `scanThresholdPct`, `contingencies`, `monitoredBranches`,
   `resultRows`, and per row `postFlowMw`, `ratingMw`, `loadingPct` and `highCgsfGenerators`.
   `loadingPct` is the screening state; the post-run percentage is the OptAdj branch CSV's
   `loadingAfterPct`.
2. **Needed relief** per row: `(loadingPct − T) / 100 × ratingMw` MW. A generator's relief
   direction follows the sign of its `loadingFactor` — increase output when negative, back it down
   when positive. Available relief in that direction ≈ `headroom × |loadingFactor| × 100 MVA`, capped
   by `upHeadroomPu` or `downHeadroomPu` (swap with pGenPu when one side is 0). Sum the candidates and
   compare with the needed MW — a screen, not a proof; the LP also holds the bus balance and every
   other monitored constraint.
3. **Which limit pattern applies** —
   - **P-limit-limited** — the strongest relievers are pinned: `pGenPu == pMaxPu` (upHeadroom 0) or at
     `pMinPu` (downHeadroom 0). Name them (IEEE 39: Bus39-G1 10/10 pu, Bus30-G1 7/7, Bus37-G1 7/7).
   - **Conflicting constraints** — the same generator shows opposite-sign `loadingFactor` on two
     residual rows, so one direction relieves one outage and adds to the other (IEEE 39: Bus35-G1 /
     Bus36-G1 are +1.0 on the Bus22→Bus21 / Bus24→Bus23 pair and −0.61 on Bus6→Bus5 under
     Bus7→Bus6, so backing them down for the pair raises the corridor).
   - **Balance-limited** — spare headroom is on weak-sensitivity units or is needed to make up a
     back-down elsewhere: every backed-down MW has to be picked up by another unit (`Σ ΔP = 0`).
4. **Verdict and reply** — per row: needed MW, top relievers with loadingFactor and headroom, the
   pinned units and any conflict pair. A residual on the threshold (e.g. 100.02 %) is the LP
   boundary, not a violation — say so. A row that stays above the limit with relief headroom still
   on the table is not proven infeasible — check for a missed input or a configuration issue before
   attributing it to the P limits. To actually clear the overloads: raise Pmax on the pinned units,
   add dispatchable generation/transfer, or use non-P controls (topology switching, phase shifters,
   demand response), then re-run OptAdj and re-screen in CA/ACLF. This analysis changes nothing on
   the copy.

## Caveats

- **By default the run leaves the model's schedule alone**: the LP's `adjP` is reported in the two
CSVs and nothing else changes. `applyAndSolve: true` is what moves the model — it sets each
reported generator to `genP + adjP` on the redispatch target and solves that net in AC, after which
a later `interpss_run_aclf`, `interpss_run_ca` or report sees the adjusted operating point. With the
flag, a second OptAdj call continues from the adjusted dispatch; `reload: true` (or reloading in the
tab) starts from the case file again.
- **Why the model used to keep its schedule (0.8.46 and earlier).** The runner only ever wrote the
LP's `adjP` to the two CSVs; the optimizer's internal DCLF mutation did not survive, which is what
the 2026-10-10 measurement recorded (scheduled `Bus30=2.5, Bus32=6.5, Bus35=6.5, Bus37=5.4 pu`
after a run, and a byte-identical `ieee39_DF_branch.csv` on the next ACLF). `applyAndSolve: true`
(0.8.47) is the supported way to move the model: it applies `genP + adjP` explicitly and solves.
Without it, treat the adjusted dispatch as CSV-only and re-apply the `genName`/`adjP` pairs with an
`interpss_run_gvy` script if you need a different tool to see them.
- **OptAdj is a DCLF/LODF redispatch, not an AC OPF.** Confirm a stressed operating point with
`interpss_run_aclf` before acting on it.
- The post-opt re-check tracks **only the entries the scan found**; it does not discover new
overloads on other branches. Run `$ipss-case-ca` afterwards for a fresh screening.
- An **empty scan** (nothing above the scan threshold) writes both CSVs header-only, reports
`gensAdjusted: 0`, and does not call the optimizer — that is a result, not an error.
- The outcome is bounded by the case's own generator P limits; a case that cannot move enough MW
will still show residual overloads.
- Large cases take minutes: the SSA scan and the LODF constraints scale with contingencies ×
branches. `threads` in `optAdjConfig` (`0` = one worker per processor) is the only knob;
`sparseSenMatrix` picks the sensitivity path but does not change the work the scan does.
- The mode token is `genAdjCA_N-1` since 0.7.8. `genAdjCaN_1` still works on the tool's `optAdjType`
argument (Host-side alias). The CLI does not take a mode flag: it infers N-1 when a contingency
path is present (positional `cont_file` or `contingencyMode: custom` in the case config), otherwise
basecase. A leftover `optAdjType` in `config/opt_adj_run.json` is ignored.

## Fallbacks

Use these when `interpss_case_optadj` is unavailable — Codex, the Claude Code CLI, or a DSH
workspace where the tool reports `InterPSS is not available in this workspace`.

```bash
cd wspace
java -jar ../target/ipss-agent-cmd-1.0.0-uber.jar optadj ieee <input_path> [<cont_file>]
```

The CLI reads the same case-folder `config/opt_adj_run.json` (thresholds / contingency / sparse /
threads) and takes at most one positional file (the N-1 contingency JSON: a monitor file is
rejected). A contingency path selects N-1; otherwise the run is basecase — the CLI has no mode flag, so
**`genAdjBoth` is tool/bridge-only** (run it from chat or the bridge). It writes the same two
CSVs under `<input_parent>/result/`. It is its own JVM, so the case is parsed again and nothing
stays loaded.

The samples `org.interpss.sample.optadj.IEEE39_OptBasecase_SsaResult_Sparse_Sample` and
`IEEE39_OptN1Scan_SsaResult_Sparse_Sample` run the same flow from an IDE run configuration.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `… generator(s) have no P gen limit: …` | The case has no `pGenLimit`s; apply the case's limit script first (`interpss_run_gvy`) |
| `… branch(es) have no rating MVA 1 (LimMvaA): …` | The case carries no branch ratings; apply the ratings script first |
| `no working copy; run interpss_case_copy first` | `onCopy: true` was passed without one. Call `interpss_case_copy` (after `interpss_case_load` for that case), then re-run — the tool never falls back to the base silently |
| A previous run's tables were replaced | Expected since 0.9.4: every mode writes one pair, so re-running overwrites it. Re-run the mode you want to read |
| A second run's `genP` column shows the scheduled values again | Expected: `interpss_case_copy` refreshed the copy from the pristine base. Chain deliberately if you wanted the earlier dispatch — and say so |
| `the working copy belongs to <case A>, not <case B>` | The copy was made for another case: `interpss_case_load` the intended case, then `interpss_case_copy`, then re-run |
| `a basecase OptAdj run has no contingencies` | Drop `contingencyFile`, or switch `optAdjType` to `genAdjCA_N-1` |
| `unsupported optAdjType …` | Use `genAdjBoth` (this skill's default), `genAdjBaseCase` or `genAdjCA_N-1` on the tool/bridge arg (not in the config file); a JAR older than 0.9.1 has no `genAdjBoth` |
| `unsupported optAdjType 'genAdjCaN_1'` from the **bridge** | Pass the canonical `genAdjCA_N-1`, or let the Host map the retired spelling on the tool arg |
| `scanLoadingThreshold must be a loading percentage between 0 and 1000` | The threshold is out of range or not a number; pass a percentage such as `80` |
| Both CSVs are header-only | Nothing was above the scan threshold — normal for an unloaded case; lower `scanLoadingThreshold` if you expected candidates |
| `overLimitAfter` equals `overLimitBefore` | The generators' P limits left no room; check `gensAdjusted` and the `adjP` column |
| `the in-process InterPSS bridge is unavailable` | Install `java-bridge` and build the uber JAR (`scripts/setup-java-bridge.sh`), then restart `dsh web` |

## Related

- `$ipss-case-ca` — what is overloaded in the first place, and the fresh screening afterwards
- `$ipss-case-copy` — create/refresh the working copy the `onCopy` runs need (call it first)
- `$ipss-case-aclf` — confirm the redispatched dispatch in AC
- `$ipss-case-script` — set the gen P limits and branch ratings the run needs
- [docs/gen_opt_adjustment.md](../../../docs/gen_opt_adjustment.md) — the method, the samples and the anchors
- [docs/interpss-tools.md](../../../docs/interpss-tools.md) — the `interpss_case_optadj` tool contract
