# InterPSS — persistent Cordis plugin for DeepSeek Harness

A persistent, installable dual-face Cordis plugin for the DeepSeek Harness web
GUI (**1.2.1**). It adds an **InterPSS** tab (next to Chat) for running power-system AC load
flow on IEEE CDF / PSS/E RAW / BPA Dat cases, exploring the bus/branch/gen/load results,
and generating a **NERC TPL-001-5** contingency report — plus a **Diagram** tab
(0.6.8; search / filter / gear / green centre-on-OK through 0.6.37, packaged as **1.0.0**) that draws the selected case's draw.io one-line diagram full-size. The Start page also gains an **InterPSS Workspace** card that browses only the workspace's `wspace/` folder (0.7.18).

The same package ships a standalone **MCP server** (`interpss-mcp`, package **1.2.1**) that
serves the eight study tools and the ten read-only ontology queries over stdio to any MCP
client, with no Harness running.

Unlike a dynamic per-session injection, this is a real persistent composition
row: a Host half plus a browser Client half, mounted through the profile's
`cordis.patch.yml` (via the bundle's own `dsh.bundle.patch`), so it survives
restarts.

## Layout

| File | Role |
| --- | --- |
| `package.json` | Package manifest + `dsh.bundle` (patch) + `dsh.client` declaration (`platform: web`). |
| `cordis.patch.yml` | Bundle patch: inserts the `interpss` composition row. |
| `lib/index.js` | Host half: provides the `interpss` service and exports its methods through the Typert Remote gateway (`interpss/<method>`). |
| `lib/client.js` | Client half: the InterPSS and Diagram tabs, registered in `conversation.view`; calls the Host via `/api` RPC. |
| `LICENSE` | Distribution license (WattByte Nexus LLC, non-commercial). |

The Host↔Client boundary uses the Typert Remote **SRC mode** — plain-JSON
parameters and results, no build-time Typert compiler required.

## Features

- AC load flow runner (`ACLF` button) for IEEE CDF (`.ieee`), PSS/E RAW (`.raw`/`.RAW`) and BPA Dat (`.dat`/`.DAT`) cases — BPA since 0.7.1.
- Case selection: presets (IEEE 118 / IEEE 14 / Texas 2K) plus a custom path with a file-type choice (IEEE CDF / PSS/E RAW / BPA Dat since 0.7.1) and a picker filtered by it.
- **Auto-display** of an existing converged result on case selection (and on first open), read from `*_network_info.txt`.
- Bus / Branch / Gen / Load CSV explorer with infinite scroll and sticky headers.
- Selectable bus IDs with a branch-connection popup: **Diagram** (bus info tooltips on hover, transformer styling, double-click a node to navigate), **Branch**, **Gen**, and **Load** tabs.
- AC Loadflow Options dialog (3 tabs — Main / NR Config / Adj-Ctrl Setting), backed by `config/aclf_run.json`.
- **CA dialog** — the CA button opens a *Run Contingency Analysis* dialog that picks
  the contingency and monitored-branch inputs (all N-1 / every branch, or a `.json`
  from the case folder, with the entry count shown after the pick), sets the
  **Over Loading Threshold(%)** the screening reports against (default 90, 0.4.6+; written with the
  other four keys since 0.4.7), and — since 0.7.2 — carries a **▸ Advanced solver settings**
  disclosure for the fifteen DC contingency solver knobs (loss inclusion, screening and its
  cutoffs, solution method, KLU batch size, shift-factor caching, islanding/replay handling,
  rating provider, thread count), each defaulting to the value the runner used before the panel
  existed; the same knobs are the `caConfig` argument of `interpss_run_ca`.
  It saves them as
  `config/ca_run.json` beside that case's `config/aclf_run.json`, and runs CA — the same file the
  CLI reads (OK = save + run, Cancel = write nothing). The overload check compares
  post-contingency flow against a branch rating — `RATING_A` is rating MVA 1, and the default
  `RATING_B` is rating MVA 2 (rating MVA 1 × 1.15 for a line / × 1.35 for a transformer when
  MVA 2 is zero) — so a case whose branch tables carry no ratings reports no overloads at any
  threshold.
- **Generator redispatch (OptAdj)** — `interpss_case_optadj` (0.7.4) relieves basecase or N-1
  branch overloads by redispatching control generators (SSA scan → linear program → re-scan). It
  **always runs on the working copy** created by `interpss_case_copy` and writes
  `<stem>_copy_DF_optadj_gen.csv` + `<stem>_copy_DF_optadj_branch.csv` under `result/copied`
  (the base `result/` is untouched); its card pages both from an **Explore results** row. It
  mutates the working copy's generator P and needs a P gen limit per generator plus a rating MVA 1
  per branch — see [docs/gen_opt_adjustment.md](../docs/gen_opt_adjustment.md).
- **NERC TPL-001-5 Report** button (enabled once a converged result's CSV files are present) with a rendered/source viewer.
- "Show log info" toggle for the raw run output (hidden for auto-loaded results).
- **Diagram tab** (0.6.8; the only preview surface since 0.6.9) — a second conversation view
  (Chat · InterPSS · **Diagram** · Trajectory) that draws the **selected case's**
  `diagram/*.drawio` full-size. It follows the InterPSS tab's *Simu Case* selection (and a case
  loaded from chat), offers a picker when the folder holds several files — reopening the one
  last viewed — and gives the diagram pan / zoom / fit, a **zoom picker** (25–400 %, plus **Fit** as its last entry — 0.6.21, Fit 0.6.22 — and
  whatever level the wheel reached, selected), **search** (by number, id, name or a branch between
  two buses — `A-B`, or `Bus-A -> Bus-B` since 0.6.35 — highlighted in **green** since 0.6.36 and
  brought to the middle of the view on OK since 0.6.37)
  and **filter** (by area/zone from the case table, or by the |V| band — 0.6.23) dialogs with OK / Cancel, one view only (the **R** / **S** toggle and its raw-XML Source view were removed in 0.6.34), a **birdseye** thumbnail with click-to-move
  (0.6.28), a **gear** dialog for the flag
  thresholds and colours in `config/net_diagram.json` (0.6.26) and
  bus/branch tooltips (a branch quotes its base-case and contingency loadings, and — since 0.7.7 —
  the post-redispatch `Basecase OptAdj Loading(%)` / `Contingency OptAdj Loading(%)` from the case's
  two OptAdj branch tables, each line only when its table exists and lists that branch), a
  **click selection** with a blue outline and a pinned tooltip (0.7.13; a hovered element gets a
  lighter outline, a bus marks its bar and `Bus-N` label, a branch marks its stubs, transformer
  rings and parallel circuits, and empty-paper/Esc clears it — the `.drawio` stays untouched), and
  (0.6.12; at the right end of the top row since 0.6.15) a
  draw.io button that opens the file in the **local draw.io
  desktop app** to edit it. A bus whose solved `|V|` is outside **0.9–1.1 pu** is painted **red**
  (bar and `Bus-N` text, with the violation spelled out in its tooltip; the band and colour come from the gear dialog's
  `config/net_diagram.json` since 0.6.26, which also paints branch flow flags) — at render time only,
  since 0.6.18: the `.drawio` file, the desktop app and the generator's PNG preview stay exactly as
  authored. The generator can also add optional **generator / load symbols** per bus (`--symbols`,
  from the case's `_DF_gen.csv` / `_DF_load.csv`); the tab paints their load arrows as draw.io
  `triangle` cells since **0.7.14** (before that the arrow degraded to a black box). It reuses
  `listDrawioFiles`, `readDrawio`, `readCsv` (bus / branch / contingency / OptAdj
  branch tables — OptAdj families since 0.7.7), `checkResult` and
  `busConnections`, and the launcher is the one new endpoint (`openDrawio`, over the sandbox-aware
  `subprocess` service — no `node:child_process`, since the dynamic half has no imports). Which
  desktop executable that endpoint runs is configuration, not code (0.6.16): the project's
  `config/ipss_plugin_env.json` carries an ordered `drawio.launchers` list with an optional
  per-entry `platform` tag (`darwin` / `win32` / `linux`), so macOS, Windows and Linux each name
  their own path — and the built-in defaults are exactly that shipped file's list. 0.6.9
  removed the **Diagram** button (and the modal it
  opened) from the InterPSS tab's action row: the tab is the preview now, so the two surfaces
  cannot drift apart.
- Remembers the last selected case across tab switches.
- **Chat tools** — `interpss_network_info` and `interpss_run_aclf` expose the selected case's network info and AC load flow to the chat agent (see *Chat tools*).
- **ACLF result explorer in chat** — the `interpss_run_aclf` card offers Bus / Branch / Gen / Load tables, paged through the same `readCsv` RPC as the tab, plus a **Report** button that generates the AC Loadflow report.
- **Network-info card in chat** — the `interpss_network_info` card shows the network summary directly, instead of behind the generic row's expand toggle.

- **Ontology tab (1.1.1)** — a conversation view next to Diagram showing the InterPSS vocabulary (27 network and process concepts with their fields and units), a descriptive catalog of eleven business processes, and a read-only query console for the ten `ipss_onto_get_*` tools: pick a tool, fill its form (generated from the tool's own JSON Schema), run it against the case selected in the InterPSS tab and read the JSON result. Entity-ID fields carry a magnifier that opens a live-network ID/name search limited to the types relevant to that field — the selected `entityType` for entity and neighborhood queries, branches for monitored/outage IDs, buses for voltage queries, and mode-appropriate Bus/Generator/Load choices for sensitivity. Each panel header has a `▶` / `◀` hide/show toggle. Backed by the Host RPCs `ontologyManifest`, `runOntologyQuery`, and `ontologyEntityIds`; the vocabulary and catalog are the static modules `lib/ontology-vocabulary.js` and `lib/ontology-processes.js` (generated from `docs/ontology/` by `node scripts/sync-ontology-assets.mjs`).

## Host RPC methods

`isActivated`, `checkResult`, `checkResultFiles`, `listCases`, `readCsv`,
`busConnections`, `runAclf`, `runCa`, `runReport`, `getAclfOptions`,
`saveAclfOptions`, `listCaFiles`, `getCaOptions`, `saveCaOptions`, `loadCase`,
`summarizeResult`, `getNetworkInfo`, `getBridgeCase`, `listDrawioFiles`,
`readDrawio`, `openDrawio`, `ontologyManifest`, `runOntologyQuery`, `ontologyEntityIds`.

## Chat tools

The Host half also registers model Tools, so the same capability is reachable
from the chat agent instead of only from the tab. Registration is global to the
host process (this row applies at the host level) and each call is gated on the
iPSS Agent workspace activation check.

| Tool | Purpose |
| --- | --- |
| `interpss_case_load` | Load the selected simulation case into the embedded bridge. No-op (`alreadyLoaded: true`) when the bridge already holds it; call it before the other tools. Result tables in the **InterPSS tab** sort by any column (0.4.4+), with the Contingency table opening worst-loading-first. A load also moves the session's current case, the tab's Simu Case picker and its `✓ Loaded: N buses, M branches` indicator mirror it (0.3.19/0.3.22), and its card prints the same line (0.3.21). |
| `interpss_network_info` | Show the InterPSS network information (active buses and branches, total generation and load, load-flow convergence, max mismatch) of a simulation case. |
| `interpss_run_aclf` | Run an AC load flow (ACLF) on a simulation case and report convergence plus the resulting network information. |
| `interpss_case_summary` | Summarize the bridge-held case: net totals (convergence, counts, generation, load, max mismatch), or a top-N ranking by `bus` / `gen` / `load` / `branch`. |
| `interpss_run_ca` | Run a DC contingency analysis (N-1 screening) on the held case without the CA dialog: inputs come from `contingencyFile`/`monitorFile`, else the case-folder `config/ca_run.json`, else case-folder discovery, else the Java N-1 defaults; `overloadThreshold` (0.4.6+) sets the over loading threshold the run reports against (argument → `ca_run.json` → 90) and `caConfig` (0.7.2+) the solver knobs (partial object, merged per key over `ca_run.json`; the defaults are the values every earlier run used). Writes `<stem>_DF_contingency.csv`, browsable from the card's **Explore result → Contingency** row (0.4.2+), which opens sorted by `LoadingPercent` with clickable headers (0.4.3+). |
| `interpss_case_optadj` | Redispatch generation to relieve thermal overloads (OptAdj) on the working copy: `optAdjType` selects `genAdjBaseCase` (pre-contingency, scan default 50 %), `genAdjCA_N-1` (post-contingency for single branch outages, scan default 80 %) or `genAdjBoth` (both scans, optimized together). The mode is not a file key and travels as its own bridge argument: the Host takes it from this argument, else from an `optAdjType` in `optAdjConfig` or the case's `config/opt_adj_run.json`, else infers it (a contingency file means N-1). `scanLoadingThreshold`/`optAdjLoadingThreshold` override the thresholds, `contingencyFile` names the N-1 input (N-1 only), `optAdjConfig` carries the file keys as an object — including `sparseSenMatrix` (default `true`) and `threads` (the monitor pair too). **The run always uses the working copy created by `interpss_case_copy`** (call it first; `onCopy` is accepted but always true, `reload` is refused) and mutates that copy's generator P; it refuses a case whose generators carry no P limit or whose branches carry no rating MVA 1. Writes `<stem>_copy_DF_optadj_gen.csv` + `<stem>_copy_DF_optadj_branch.csv` under `result/copied`, both browsable from the card's **Explore results** row. |
| `interpss_run_gvy` | Apply Groovy to the bridge-held case (binding `aclfnet`), reporting the script's return value and a before/after model digest. `script` takes a `.gvy` file from the case folder's `scripts/` directory, the source itself (0.4.9+), or an array of those applied in order (0.4.11+ — stops at the first failure, `steps` reports each one). Whitespace or statement punctuation marks source, a single bare word is a file name. |

The first three tools resolve the target case through one shared helper, in this order:

1. the optional `case` argument — a workspace-relative `data/…` path (its
   `wspace/data/…` spelling is accepted too since 0.3.18), an
   absolute path containing `/wspace/data/`, or a preset label (`IEEE 118-bus`,
   `IEEE 14-bus`, `Texas 2K-bus`);
2. the case currently selected in the InterPSS tab — the tab reports every
   selection change (preset, custom path, file picker, remount) through the
   `checkResult` RPC, which the Host records per session;
3. the case the embedded bridge already holds.

The result names the case and which of those sources produced it.

`interpss_case_load` is the explicit load step and the recommended first call when
the selected case has not been loaded yet. It goes through the same
`javaBridge.caseInfo` path, so it reuses a case the bridge already holds — reporting
`alreadyLoaded: true` without re-parsing — and otherwise loads it and reports the
active bus/branch counts. It deliberately does not return the network-info text;
that is `interpss_network_info`'s job. Nothing enforces the order: the other tools
still load on demand.

`interpss_network_info` loads the case into the embedded bridge as part of the
call. A case the bridge already holds is reused instead of reloaded, so a
converged AC load flow is preserved rather than replaced by base-case values.

`interpss_case_summary` reads the cached model — the case only has to be loaded, not solved — and
returns the case-wide totals with `scope: net`, or a bounded ranked row list (`numRec`, default 10,
capped at 100) for the other scopes. Only `converged` is reported by every scope — the remaining
totals stay on the `net` call so a ranked card does not repeat them. It is a port of `IpssAgentBridge.summarize()`, with two tool-level changes: the
Java result container *always* carries every section in full (only the requested one is ranked),
so the Host slices it instead of forwarding it; and an unknown `scope` is rejected where the RPC
would silently fall back to `net`. Branch ranking is by flow magnitude, not rating loading.

`interpss_run_gvy` edits the held model through InterPSS's Groovy script adapter
(`org.interpss.agent.script.gvy.AclfNetDshGvyScriptProcessor`, bindings `aclfnet` + `senAlgo`). The script
file is resolved inside the **case folder's `scripts/` directory** (a bare file
name, or a `data/…/scripts/x.gvy` path); the Host and the Java bridge both refuse
anything else. Scripts mutate the model in place with no rollback, so `reload: true`
re-parses the case first, and solving stays a separate `interpss_run_aclf` call.
The tool reports the script's scalar return value, captured `println` output, and
`loadMw` / `generationMw` before and after, so a mutation-only script still shows
what it changed. Groovy 4.0.x is a Maven dependency merged into the uber JAR.

`interpss_run_aclf` solves the case and writes
`<stem>_DF_{bus,branch,gen,load}.csv` plus `<stem>_network_info.txt` under
`wspace/<case dir>/result/`, so the report tools can consume them. Solver options
come from the case-folder `config/aclf_run.json` when present, otherwise
`config/aclf_run.json` — the same two-tier rule as `ProjectPaths`. A run that
does not converge is still a successful call (`converged: false`); large cases
can take minutes.

## MCP server

Since **1.0.1** the chat tools are also served over the Model Context
Protocol by a standalone process, `interpss-mcp` (eighteen tools since
**1.2.0**: the eight study tools plus the ten `ipss_onto_get_*` queries). It runs
without DeepSeek Harness: point any MCP client (Claude Desktop, Cursor, another
harness, a pipe) at it and it drives its own InterPSS JVM.

```sh
interpss-mcp --workspace /path/to/ipss-agent
# from an installed copy, with no bin on PATH:
node <profile>/node_modules/@deepseek-ai/dsh-interpss/lib/mcp.js --workspace /path/to/ipss-agent
```

| Option | Default | Meaning |
| --- | --- | --- |
| `-w, --workspace <dir>` | `cwd` | InterPSS workspace root: it must contain `wspace/` |
| `--jar <path>` | `target/ipss-agent-cmd-*-uber.jar` | uber JAR to load; the highest versioned one found wins |
| `--xmx <size>` | `8g` | JVM max heap (`IPSS_XMX`) |
| `--log <file>` | — | also append diagnostics to this file (stderr always gets them) |

Environment fallbacks: `IPSS_WORKSPACE`, `IPSS_UBER_JAR`, `IPSS_XMX`.

An `mcpServers` entry (Claude Desktop / Cursor) for a checkout at
`/path/to/ipss-agent`:

```json
{
  "mcpServers": {
    "interpss": {
      "command": "interpss-mcp",
      "args": ["--workspace", "/path/to/ipss-agent"]
    }
  }
}
```

What it keeps and what it changes:

- **Same tools, same schemas.** `lib/mcp.js` serves `createChatToolDefinitions(ctx)`
  from the Host half, so the names, descriptions and JSON Schemas cannot drift from
  the chat tools. Results carry the tool's own card text plus `structuredContent`.
- **Its own bridge.** The MCP process owns a separate JVM and its own base/copy
  pair: `interpss_case_copy` and `onCopy` runs there act on that process's state,
  independent of anything the InterPSS tab or the chat agent is doing.
- **No tab, no session selection.** A call resolves its case from the `case`
  argument, then the last case this server loaded, then nothing. `interpss_case_load`
  is the explicit first step, and every tool still loads on demand.
- **Same workspace gate.** The workspace README's first H1 must be `iPSS Agent`;
  otherwise every tool returns the same activation error the chat tools return.
- **stdio only**, one connection per process. Not implemented: request
  cancellation, progress notifications, MCP resources and prompts.
- **stdout is the protocol.** Diagnostics go to stderr, the JVM's log4j2 console
  output is switched off for this process (`-Dipss.log.console.threshold=off`; the
  file appender under `wspace/logs/` keeps everything), and `console.log` is
  redirected, so a stray print cannot corrupt a frame.

Run `node scripts/test-interpss-mcp.mjs` after changing the entry: it packs and
installs the plugin in a temp directory, completes an MCP handshake, checks the
eight schemas, and runs a load → copy → ACLF round trip over the real transport.

### Result explorer on the ACLF card

`runAclfTool` projects a small `presentationMeta` (`case`, `source`, `resultDir`,
`converged`, `files`) that the harness persists to the tool card's `block.meta`.
The Client half registers `tool.call.toolview` under the `interpss_run_aclf` key
and renders Bus / Branch / Gen / Load tables from that metadata, fetching rows in
100-row pages through the existing `interpss/readCsv` RPC — the same endpoint the
tab's explorer uses, so both stay consistent. The next page is appended
automatically when the table is scrolled to the bottom (the same 40 px threshold
the tab uses), with no explicit *Load more* control. The card declines to the generic
tool row when it is still running, errored, or carries no usable metadata (a
replayed log from an older version), instead of rendering an empty explorer.

A **Report** button sits next to those scopes. It generates the AC Loadflow
Markdown report from the run's CSVs and opens the file in the harness file
surface. It passes `reportType: 'aclf'` explicitly, so a case that also has a
`*_DF_contingency.csv` still gets the load-flow report rather than the NERC one;
the tab's own Report button keeps its contingency-based auto-selection.

Adding a tool needs no new Typert endpoint: host-side definitions live in
`lib/index.js` (`caseLoadTool`, `networkInfoTool`, `runAclfTool`, `caseSummaryTool`)
and are registered together at the end of `apply()`. A tool that wants a custom card adds
one `tool.call.toolview` registration in `lib/client.js`, keyed by its wire name.

### Short-result cards

`interpss_case_load`, `interpss_network_info` and `interpss_case_summary` share one
card implementation: `toolTextCard(label)` in `lib/client.js` returns a hook-free
component that renders the settled result text directly. The shipped generic tool row hides a tool's
output behind an expand toggle, which left both summaries invisible in the
conversation. Every card renders in every state (running, error, replayed log)
because a registered key *replaces* the generic row rather than falling back to it.

Their `presentationMeta` carries `{ ok, case, source, … }` for the title line —
`lfConverged` for the info tool, `alreadyLoaded` / `format` for the load tool.

## Prerequisites

The tab activates only inside an **iPSS Agent** workspace (see *Activation
gate* below). That workspace must contain the runtime the Host half calls:

- **Java JDK 21** on `PATH`
- `target/ipss-agent-cmd-*-uber.jar` built from the project root (`./mvnw -q clean package`; see [Setup.md](../Setup.md)) — the Host loads the highest versioned one it finds, or `IPSS_UBER_JAR` when set (1.0.1+)
- `wspace/data/**` case files
- `config/aclf_run.json`

The Host prefers in-process calls via `java-bridge` and the uber JAR. If the
bridge is unavailable, it falls back to shelling out with a classpath of
`target/classes`, `lib/ipss_runnable.jar`, and `lib/deps/*`.

### Bridge JVM options

One JVM is created per Host process, lazily on the first bridge call, with the
options in `ensureBridge()` (`lib/index.js`) — currently just `-Xmx8g`.

* **Heap** — edit that `opts` array and reinstall the plugin.
* **Logging** — the JVM logs through SLF4J → log4j2 using the `log4j2.xml` the
  uber JAR carries ([Setup.md](../Setup.md#logging) lists every knob). Raise the
  level or move the log file without touching this package by setting the
  properties in the host environment:

  ```bash
  export JAVA_TOOL_OPTIONS="-Dipss.log.level=debug -Dipss.log.file=/tmp/ipss-bridge.log"
  ```

  The embedded JVM honours `JAVA_TOOL_OPTIONS`/`_JAVA_OPTIONS` at creation (not
  `JDK_JAVA_OPTIONS`, which the `java` launcher consumes), so a Host restart
  applies them. With the defaults no log file is written: the JVM's
  stdout/stderr are captured per bridge call and attached to the tool reply.

## Install

See `InstallDSHPlugin.md` in the repository root. Three methods:

1. **DSH Desktop (plugin manager)** — the app owns the `desktop` profile and the
   `dsh` CLI refuses it (`profile "desktop" is managed exclusively by the
   Electron application`), so install the bundle through the app's plugin
   manager and reopen the app:

   ```text
   install the bundle at /path/to/deepseek-ai-dsh-interpss-<version>.tgz
   ```

2. **Automatic (`dsh plugin`, web profile)** — from the unzipped directory or the npm
   tarball:

   ```sh
   dsh plugin --profile web add /path/to/dsh-interpss
   # or
   dsh plugin --profile web add /path/to/deepseek-ai-dsh-interpss-<version>.tgz
   ```

   This pnpm-installs the package into the profile and reconciles it into
   `dsh.profile.bundles`; the bundle's `cordis.patch.yml` inserts the
   `interpss` row automatically. No manual patch editing needed.

3. **Manual copy** — copy the package under the profile and add the row by
   hand:

   ```sh
   mkdir -p "$DSH_HOME/profiles/web/node_modules/@deepseek-ai"
   cp -R dsh-interpss "$DSH_HOME/profiles/web/node_modules/@deepseek-ai/"
   ```

   Then append to `$DSH_HOME/profiles/web/cordis.patch.yml`:

   ```yaml
   - insert:
       - id: interpss
         name: '@deepseek-ai/dsh-interpss'
   ```

For the web profile, restart the web server (`dsh web`), then hard-reload the page; for
DSH Desktop, quit and reopen the app.

## Activation gate

The tab only shows the tool when the workspace `README.md`'s first `# H1` is
exactly `iPSS Agent`; otherwise it prints "InterPSS is not available in this
workspace. Please install iPSS Agent from GitHub first".

## Packaging

The distributable is the npm tarball; no zip is produced:

```sh
cd interpss-persistent
npm pack    # -> deepseek-ai-dsh-interpss-<version>.tgz
```
