---
name: ipss-case-load
description: Use when asked to load or refresh a power-system simulation case into the embedded InterPSS bridge — the case held in the InterPSS bridge, or a named IEEE CDF / PSS/E RAW / BPA Dat case — and to report its active bus and branch counts. A normal load refreshes the case from disk by default, discarding prior solved state and any working copy, and can apply a Groovy .gvy script in the same call.
metadata:
  short-description: Refresh-load a simulation case, optionally with a .gvy script
---
## Codex Desktop runtime

- Before the first InterPSS call, run `interpss_status({ workspaceRoot: "/absolute/path/to/ipss-agent" })`. The MCP process locks to that workspace; use a new chat for another repository.
- DSH tabs are not available here. The current case is the case loaded in the bridge, or pass `case` explicitly. Use Codex-native file tools for workspace browsing, Markdown reports, and generated diagrams.
- A JVM-intensive call may return `{ jobId, status }`. Poll `interpss_job_status({ jobId, waitSeconds: 30 })` until `completed` or `failed`, then read `result`.
- Use the interactive result card for Bus/Branch/Gen/Load/Contingency/OptAdj tables and report actions. `interpss_read_rows` is the same bounded paging API for chat-driven exploration.

# InterPSS Case Load

**Refresh load is the default for every load request.** Load a simulation case into the
**embedded InterPSS bridge** by re-parsing it from disk, replacing any previously held state, and
report what it holds. The refreshed case is the "current simulation case" the chat works on until
another case replaces it.

Loading **parses the case into the model and caches it** — it does not solve anything. Follow with
`$ipss-case-aclf` when solved values are needed.

A load request may also name a **Groovy script** — "load this case and run `x.gvy`", or a call
carrying a `.gvy` path. The default refresh path evaluates that script immediately after parsing;
see **Loading with a script** below.

## Preferred path (DeepSeek Harness)

### Step 1 — resolve the case

With no `case` argument, `interpss_run_gvy` resolves the case exactly like the other tools:

1. the `case` argument, when supplied;
2. the case currently held by the active InterPSS bridge;
3. the case the embedded bridge already holds.

Pass `case` to switch to a specific case — required when the loaded bridge case is not the case you mean:

```
interpss_run_gvy({ case: 'IEEE 118-bus', reload: true, script: "println 'solved=' + aclfnet.isLfConverged()" })
interpss_run_gvy({ case: 'data/psse/Texas2K/Texas2k_series24_case1_2016summerPeak_v36.RAW', reload: true, script: "println 'solved=' + aclfnet.isLfConverged()" })
interpss_run_gvy({ case: 'wspace/data/ieee/Ieee14Bus/ieee14.ieee', reload: true, script: "println 'solved=' + aclfnet.isLfConverged()" })
```

| `case` form | Example |
|---|---|
| Workspace-relative path | `data/ieee/Ieee118Bus/ieee118.ieee` |
| Workspace-relative, as the session shows it | `wspace/data/ieee/Ieee118Bus/ieee118.ieee` (the `wspace/` and `./wspace/` prefixes are stripped; plugin 0.3.18+) |
| Absolute path containing `/wspace/data/` | `/…/ipss-agent/wspace/data/ieee/Ieee14Bus/ieee14.ieee` |
| BPA Dat case (plugin 0.7.1+) | `data/bpa/ieee9/IEEE9.dat` — a `.dat`/`.DAT` path resolves as `bpa` |
| Preset label (case-insensitive) | `IEEE 118-bus`, `IEEE 14-bus`, `Texas 2K-bus` |

Anything else fails with `unrecognized case selector …` before the bridge is touched.

### Step 2 — refresh-load it (default)

Use `interpss_run_gvy` with `reload: true` and the one-line read-only probe below. This is the
default load path because `interpss_case_load` cannot force a re-parse: when the bridge already
holds the same case, it is only a no-op.

```
interpss_run_gvy({
  case: '<resolved case>',
  reload: true,
  script: "println 'solved=' + aclfnet.isLfConverged()"
})
```

Omit `case` when the active bridge-held case is the intended target. `reload: true` re-parses the
case **from disk** before the probe runs, so the call always produces a fresh, unsolved base model,
even when that same case was already held. It also discards any prior AC solution, Groovy edits, and
the working copy.

The probe is read-only: it prints only whether the freshly parsed model is solved and does not
modify the case. Follow with `$ipss-case-aclf` when solved values are needed.

### Reading the refresh result

| Field | Meaning |
|---|---|
| `case` | The workspace-relative case path the bridge now holds |
| `source` | Where it came from: `argument`, `selection` (the tab) or `bridge` |
| `reload` | `true` — the case was re-parsed from disk rather than reused |
| `buses` / `branches` | Active (in-service, non-islanded) equipment in the refreshed model |
| `lfConverged` | `false` after a plain refresh, because the probe did not solve the case |
| `stdout` | The probe output, e.g. `solved=false` |
| `error` | Set instead of the above when the load failed |

A large case (PSS/E 2K-bus and up) takes seconds to parse; the call is otherwise instant.

### Loading with a script

When the request names a `.gvy` file, use it in place of the probe while keeping `reload: true`:

```
interpss_run_gvy({ case: 'data/ieee/Ieee14Bus_LargeLoadQ2/ieee14.ieee',
                   script: 'ieee14_adjBus1314Q_0p90to0p91.gvy',
                   reload: true })
```

`reload: true` re-parses the case **from disk** before the script is evaluated, so one call does both
halves: a fresh model — the stored, unedited case, replacing any solved state or earlier script edit
the bridge was holding — plus the script's edit on top of it. The script is resolved inside the
resolved case's `scripts/` folder, so pass `case` whenever the loaded bridge case is not the case that owns
the script.

Reading a call that carries a script path:

- `@wspace/data/ieee/Ieee14Bus_LargeLoadQ2/scripts/ieee14_adjBus1314Q_0p90to0p91.gvy` → case
  `data/ieee/Ieee14Bus_LargeLoadQ2/ieee14.ieee` (the `.ieee` / `.RAW` file in the folder **above**
  `scripts/`), script `ieee14_adjBus1314Q_0p90to0p91.gvy`.
- A bare `x.gvy` → the script in the resolved case's `scripts/` folder (argument → tab → bridge), so
  name `case` explicitly when the loaded bridge case may differ.
- If that folder holds no case file, or several, do not guess — pass `case` explicitly or ask.

A `.gvy` path is never a valid `case` selector: `interpss_case_load` refuses it with
`unrecognized case selector …` before the bridge is touched.

**After the call** the model is the freshly parsed case plus the script's edit — still **unsolved**
unless the script solves it itself (some adjuster scripts run their own load flow). Follow with
`$ipss-case-aclf` when solved values are needed. The card carries the script, the case and its
`source`, the load/generation delta and the script's return value or stdout; do not restate it.

The full script contract — file vs inline source, the `wspace/script/` fixtures folder, the array
form, the 20-script limit — belongs to `$ipss-case-script`.

### Non-refresh load (explicit request only)

Use `interpss_case_load` only when the caller explicitly asks to load without refreshing or to
reuse the currently held model:

```
interpss_case_load({ case: 'IEEE 118-bus' })
```

It resolves the case in the same order but cannot force a re-parse. Its result carries `case`,
`source`, `alreadyLoaded`, `busCount`, and `branchCount`; `alreadyLoaded: true` means the bridge
already held that exact case and nothing changed. A different case is still parsed fresh, replaces
the base, and clears the working copy.

## What refresh loading does — and what it destroys

- The case becomes the bridge's **base case**: the object `interpss_network_info`,
  `interpss_run_aclf`, `interpss_run_gvy` and `interpss_case_summary` all read.
- It also becomes the session's **current case** (plugin 0.3.19+): the tab's **Simu Case** picker
  follows it through the `getBridgeCase` RPC, the tab prints its `✓ Loaded: N buses, M branches`
  indicator and refills its network-info panel (0.3.22+, and it survives switching between the Chat
  view and the tab, 0.3.23+), and the next no-argument tool call resolves
  to it instead of the case the tab had selected. Before 0.3.19 the picker kept showing the old case —
  pass `case` explicitly on every call when in doubt.
- A default refresh load **re-parses from disk even when the same case is already held**. Any
  converged AC solution, `interpss_run_gvy` script edits, and working copy are discarded; the base
  returns to the unsolved state stored in the case file.
- Loading does **not** write, read or invalidate the result CSVs under
  `wspace/<case dir>/result/`; those belong to a run, not to the model.
- Refresh loading and `interpss_case_load` never solve: `Loadflow converged: false` from
  `$ipss-case-info` right after a load is the normal base-case state, not a failure.

### Replying after a call

The tool card carries the case, `source`, counts, reload status, and probe/script output; do not
restate them. Reply with at most a one-line confirmation. Add prose only when the caller needs
something the card cannot carry:

- the load **failed** — report the message (an unrecognized selector, a missing file, an unreadable
  case);
- it loaded an **unexpected case** — for example `source: selection` picked up a tab that changed,
  or a preset label was misread;
- a refresh **discarded** a solved state, script edits, or a working copy, and the caller needs to
  know that before continuing;
- the requested case and the loaded case disagree — say which case the next call will resolve to.

### Choosing the right tool

| Want | Use |
|---|---|
| Refresh-load a case from disk (default for `$ipss-case-load`) | `interpss_run_gvy({ case?, reload: true, script: <probe> })` |
| Load or reuse the held case without refreshing | `interpss_case_load` |
| Show the loaded case's network info, without solving | `interpss_network_info` |
| Solve the loaded case and write result CSVs | `interpss_run_aclf` |
| Apply a scenario edit to the loaded case | `interpss_run_gvy` |
| Summarize the loaded case | `interpss_case_summary` |

The other tools load on demand, so a missing step 0 costs an extra parse, not a failure.

## Fallbacks

`IpssCmd` has **no standalone load command**: the Java CLI parses a case as part of `aclf`, `ca` or
`report`, and the DSH bridge is what holds a base case between calls. From Codex or the Claude Code
CLI:

1. **A previous run exists** — read `wspace/<case dir>/result/<stem>_network_info.txt`; its
   `Number of Active Buses` / `Branches` lines carry the stored counts (from the last run, not from a
   live model).
2. **No previous run** — produce it with the CLI, which parses and solves in one step:

   ```bash
   cd wspace
   java -jar ../target/ipss-agent-cmd-1.0.0-uber.jar aclf <ieee|psse> <input_path>
   ```

State clearly that such a run is its own JVM: nothing stays "loaded" for the next command, so every
CLI invocation re-parses the case.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `unrecognized case selector` | Use a `data/…` (or `wspace/data/…`) path, an absolute path containing `/wspace/data/`, or one of the three preset labels |
| `no simulation case is selected` | Nothing is in the tab and the bridge is empty — pass `case` explicitly |
| `alreadyLoaded: true` when a refresh was intended | You used `interpss_case_load`, which cannot re-parse the held case. Use `interpss_run_gvy` with `reload: true` and the probe |
| A `.gvy` path passed as `case` | A script is not a case: `interpss_case_load` answers `unrecognized case selector`. Name the case (the `.ieee` / `.RAW` above `scripts/`) and pass the script to `interpss_run_gvy` separately |
| `script not found: … (no .gvy files there)` | The **case folder** in that path does not exist — it was renamed or moved, so its `scripts/` folder is missing too. Check `wspace/data/…` for the current folder name and pass that case; on a folder that exists the message instead lists the `.gvy` files it holds |
| The loaded case is not the one expected | Trust `source`: `selection` is the tab, `argument` is what you passed; pass `case` to be explicit |
| A solved state, script edit, or working copy vanished | A refresh load replaces the base from disk and clears the copy. Re-apply any edit and solve again |
| `InterPSS is not available in this workspace` | The workspace `README.md` first heading must be exactly `iPSS Agent` |
| `the in-process InterPSS bridge is unavailable` | Install `java-bridge` and build the uber JAR (`scripts/setup-java-bridge.sh`), then restart `dsh web` |
| Very large case is slow or runs out of memory | The bridge JVM runs with `-Xmx8g` (4g before plugin 0.3.20); see `Setup.md` for heap guidance |

## Related

- `$ipss-case-info` — network info of the loaded case (base case, or solved after an ACLF run)
- `$ipss-case-aclf` — solve the loaded case and write the result files
- `$ipss-case-script` — the script contract (file vs inline source, `wspace/script/` fixtures, array
  form, inline bounds) and the reload + apply pattern used to load a case together with a script
- `$ipss-case-summary` — summarize the loaded case
- [docs/interpss-tools.md](../../../docs/interpss-tools.md) — the `interpss_case_load` tool contract and the case-resolution rules
