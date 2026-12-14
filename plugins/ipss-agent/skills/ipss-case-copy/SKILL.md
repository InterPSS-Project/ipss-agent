---
name: ipss-case-copy
description: Use when asked to make a scratch/working copy of the current InterPSS simulation case (or a named IEEE CDF / PSS/E RAW / BPA Dat case) — "copy this case", "work on a copy", "experiment without touching the base", "refresh the working copy" — creating <base>_copy with interpss_case_copy and explaining that later tools run on that copy until the base is replaced.
metadata:
  short-description: Deep-copy the held case into a working copy
---
## Codex Desktop runtime

- Before the first InterPSS call, run `interpss_status({ workspaceRoot: "/absolute/path/to/ipss-agent" })`. The MCP process locks to that workspace; use a new chat for another repository.
- DSH tabs are not available here. The current case is the case loaded in the bridge, or pass `case` explicitly. Use Codex-native file tools for workspace browsing, Markdown reports, and generated diagrams.
- A JVM-intensive call may return `{ jobId, status }`. Poll `interpss_job_status({ jobId, waitSeconds: 30 })` until `completed` or `failed`, then read `result`.
- Use the interactive result card for Bus/Branch/Gen/Load/Contingency/OptAdj tables and report actions. `interpss_read_rows` is the same bounded paging API for chat-driven exploration.

# InterPSS Case Copy

Deep-copy the **case held in the embedded InterPSS bridge** into a working copy named
`<base>_copy`, and report what was copied. The base case stays untouched; later tools
(summary, ACLF, CA, Groovy, OptAdj, network info) prefer the copy until the base is
replaced.

This is a scenario/experiment step, not a solve: the copy is still the unsolved model
the base held. Follow with `$ipss-case-aclf` (or `$ipss-case-ca`) when solved values are
wanted.

## Preferred path (DeepSeek Harness)

```
interpss_case_copy()
```

With no argument the tool resolves the case exactly like the other tools:

1. the `case` argument, when supplied;
2. the case currently held by the active InterPSS bridge;
3. the case the embedded bridge already holds.

The bridge must already hold a case — the tool does not invent one. If the resolved
target is a **different** case, the tool loads it into the bridge first, then copies it.

Pass `case` when the loaded bridge case is not the case you mean:

```
interpss_case_copy({ case: 'IEEE 14-bus' })
interpss_case_copy({ case: 'data/ieee/Ieee14Bus/ieee14.ieee' })
```

| `case` form | Example |
|---|---|
| Workspace-relative path | `data/ieee/Ieee118Bus/ieee118.ieee` |
| Workspace-relative, as the session shows it | `wspace/data/ieee/Ieee14Bus/ieee14.ieee` (the `wspace/` and `./wspace/` prefixes are stripped) |
| Absolute path containing `/wspace/data/` | `/…/ipss-agent/wspace/data/ieee/Ieee14Bus/ieee14.ieee` |
| BPA Dat case | `data/bpa/ieee9/IEEE9.dat` |
| Preset label (case-insensitive) | `IEEE 118-bus`, `IEEE 14-bus`, `Texas 2K-bus` |

Anything else fails with `unrecognized case selector …` before the bridge is touched.

## What the copy is — and its lifetime

- The bridge keeps a **base case** and one **working-copy slot**. `interpss_case_copy`
  deep-copies the base (`jsonCopy`) into that slot; the copy's network name is the
  base's name plus `_copy` (e.g. `IEEECDF Loadflow Case_copy`).
- While the copy exists, later reads and mutations (network info, summary, ACLF, CA,
  Groovy, OptAdj) operate on the **copy**; `interpss_network_info` shows
  `Case name: …_copy`.
- The copy is **in memory only** — no new case folder is created. A run writes the same
  `<case dir>/result/<stem>_DF_*.csv` files as the base case, now describing the copy's
  state (they overwrite the base-case results, so a later base run refreshes them again).
- Loading a **different** case (`interpss_case_load` with another path/preset) or a
  `reload: true` script replaces the base and **discards** the copy. Calling
  `interpss_case_load` for the already-held case is a no-op and leaves the copy in place.
- Calling `interpss_case_copy` again re-copies the **still-pristine base** into the slot,
  discarding any edits made to the previous copy. This is the refresh path.
- Loading does not solve; `Loadflow converged: false` right after a copy is the normal
  base-case state.
- A default `interpss_run_aclf()` solves the base case but **leaves this copy untouched**; use
  `onCopy: true` to solve the copy.
- To solve the copy without touching the base result files, use
  `interpss_run_aclf({ onCopy: true })`: it writes
  `<case dir>/result/copied/<stem>_copy_DF_*.csv` and `<stem>_copy_network_info.txt`, while the
  base `result/` set stays as it was.
- To edit the copy with Groovy, use `interpss_run_gvy({ script: '…', onCopy: true })`; the
  script's changes stay on the copy and the base model is untouched. `reload` cannot be
  combined with `onCopy` (a reload replaces the base and discards the copy).

## Reading the result

| Field | Meaning |
|---|---|
| `case` | Workspace-relative path of the case that was copied |
| `source` | `argument`, `selection` (the tab) or `bridge` |
| `copyName` | The copy's network name (`<base>_copy`) |
| `usingCopy` | `true` — later tools now use this copy |
| `busCount` / `branchCount` | Active equipment in the copy |
| `error` | Set instead of the above when the copy failed |

A large case takes as long to copy as its model size implies; PSS/E 2K-bus and up can
take seconds.

## Replying after the call

The card carries the case, its `source`, the copy's name and its counts — do not restate
them. Reply with at most a one-line confirmation.

Add prose only when the caller needs something the card cannot carry:

- the copy **failed** — report the message (no case loaded, unrecognized selector,
  memory failure);
- the user must know the **copy is now in effect** — later runs read it until the base is
  replaced or the copy is refreshed;
- a **decision** is required — for example, whether to run ACLF on the copy or to keep
  the base pristine for a comparison.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `no simulation case is loaded in the InterPSS bridge` | Call `interpss_case_load` (or load the case in the tab) first; the copy tool never invents a base |
| `no simulation case is selected` | Nothing is in the tab and the bridge is empty — pass `case` explicitly |
| `unrecognized case selector` | Use a `data/…` (or `wspace/data/…`) path, an absolute path containing `/wspace/data/`, or a preset label |
| The copy's edits vanished | `interpss_case_copy` was called again (it refreshes from the base), or a different case/reload replaced the base |
| Results still show base values | The copy only takes effect after it is made; run ACLF/CA on it, and remember the result CSVs are shared with the base case |
| `the in-process InterPSS bridge is unavailable` | Install `java-bridge` and rebuild the uber JAR (`scripts/setup-java-bridge.sh`), then restart the app |
| Very large case is slow or out of memory | The bridge JVM runs with `-Xmx8g`; see `Setup.md` |

## Related

- `$ipss-case-load` — parse/switch the base case, and the reload + script form
- `$ipss-case-info` — network info of the held model (shows the `_copy` name)
- `$ipss-case-aclf` — solve the model the copy now backs
- `$ipss-case-ca` — contingency screening on the copy
- `$ipss-case-script` — apply a scenario edit (to the copy, once made)
- `$ipss-case-summary` — summarize the copy
- [docs/interpss-tools.md](../../../docs/interpss-tools.md) — the `interpss_case_copy` tool contract
