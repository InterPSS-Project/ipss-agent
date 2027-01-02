# ipss-agent Architecture

This document describes the system design of **ipss-agent**: an agent-facing power-system simulation workspace built around a native Java CLI, Markdown report generators, LLM skills, and an optional DeepSeek Harness (DSH) browser plugin.

For build and run instructions, see [Setup.md](../Setup.md). For CLI syntax, see [IpssCmd.md](../IpssCmd.md). For in-process Node↔Java integration details, see [js-java-integration.md](js-java-integration.md).

---

## Overview

ipss-agent wraps InterPSS (Java) to provide three invocation surfaces over a **single simulation core**:

| Surface | Audience | Mechanism |
|---------|----------|-----------|
| **CLI** (`IpssCmd`) | Developers, scripts, CI | `java -jar target/ipss-agent-cmd-1.0.0-uber.jar …` from `wspace/` |
| **Agent skills** | Codex Desktop, Claude Code | Natural-language orchestration that shells out to the CLI |
| **DSH plugin** | DeepSeek Harness web GUI | Cordis Host RPC → `java-bridge` → `IpssAgentBridge` (with CLI fallback) |

All surfaces share the same path conventions, configuration files, CSV output layout, and report generators.

```mermaid
flowchart TB
  subgraph agents [Agent Layer]
    Codex[Codex Desktop<br/>$ipss-sim]
    Claude[Claude Code<br/>/ipss-sim]
    HTML[nerc-report-html<br/>Python script]
    Slides[nerc-report-slides<br/>Presentations skill]
  end

  subgraph dsh [DeepSeek Harness]
    Client[interpss-persistent<br/>client.js]
    Host[interpss-persistent<br/>Host RPC]
    JB[java-bridge JVM]
  end

  subgraph java [Java Core — org.interpss.agent]
    CLI[IpssCmd]
    Bridge[IpssAgentBridge]
    Runners[AclfRunner / ContingencyRunner]
    Reports[ReportRunner + generators]
    InterPSS[(InterPSS / ipss-plugin)]
  end

  subgraph io [Filesystem]
    Cases[wspace/data/**]
    Results[wspace/**/result/*]
    Config[config/*.json]
  end

  Codex --> CLI
  Claude --> CLI
  Client --> Host --> JB --> Bridge
  Host -.->|fallback| CLI
  CLI --> Runners --> InterPSS
  Bridge --> Runners
  Bridge --> Reports
  CLI --> Reports
  Runners --> Results
  Reports --> Results
  HTML --> Results
  Slides --> Results
  Cases --> Runners
  Config --> Runners
  Config --> Reports
```

---

## Repository Layout

```
ipss-agent/
├── src/main/java/org/interpss/agent/   # CLI, bridge, runners, reports
├── src/test/java/                       # JUnit 5 tests + golden reports
├── src/assembly/uber.xml                # Uber JAR assembly descriptor
├── config/                              # aclf_run.json, gen_report.json
├── lib/                                 # ipss_runnable.jar, deps/, m2-repo/
├── wspace/                              # Working directory (cases + results)
├── target/                              # ipss-agent-cmd-1.0.0-uber.jar
├── .agents/skills/                      # Canonical agent skills (DSH, Codex)
├── interpss-persistent/                 # DSH persistent Cordis plugin
├── scripts/                             # sync_ipss_skills.sh, bridge setup
└── docs/                                # Architecture and integration notes
```

| Path | Role |
|------|------|
| `wspace/` | All simulation paths are relative to this directory. Case files live under `wspace/data/`; outputs under `<case_parent>/result/`. |
| `config/` | Project-wide defaults for ACLF solver settings and report thresholds. |
| `lib/` | Prebuilt InterPSS runtime JARs; Maven also resolves from `lib/m2-repo/`. |
| `.agents/skills/` | Source-of-truth skill definitions consumed by Codex and referenced by Claude commands. |

---

## Java Core

### Entry point: `IpssCmd`

`org.interpss.agent.IpssCmd` is the CLI main class packaged in the uber JAR. It dispatches two command families:

```
java -jar …/ipss-agent-cmd-1.0.0-uber.jar <aclf|ca> <ieee|psse|bpa> <input> [cont_file monitor_file]
java -jar …/ipss-agent-cmd-1.0.0-uber.jar report <nerc|aclf> "<display_name>" <result_dir> [csv_prefix]
```

| Component | Package | Responsibility |
|-----------|---------|----------------|
| `IpssCmd` | root | Parse args, discover project root, delegate to runners or `ReportRunner` |
| `CliArgs`, `ReportCliArgs` | `cli` | Argument parsing and usage text |
| `ProjectPaths` | `util` | Resolve `wspace/`, result dirs, ACLF config lookup |
| `NetworkLoader` | `input` | Route to format-specific adapters |
| `IeeeFileAdapter`, `PsseFileAdapter`, `BpaFileAdapter` | `input` | Import `.ieee` / `.raw` / BPA `.dat` via `IpssAdapter` |
| `AclfRunner` | `runner` | Newton–Raphson AC load flow → CSV + network info |
| `GvyScriptRunner` | `runner` | Evaluate a Groovy `.gvy` script against a live `AclfNetwork` (`aclfnet` binding) → mutation digest |
| `ContingencyRunner` | `runner` | DC N-1 contingency → contingency CSV |
| `OptAdjRunner` | `runner` | Generator redispatch for thermal limits (SSA scan → LP → re-scan) → gen + branch CSVs |
| `CaRunConfig`, `OptAdjRunConfig` | `runner/config` | Per-case run configuration records: CA (`config/ca_run.json`) and OptAdj (`config/opt_adj_run.json`, **8** keys: both thresholds, contingency pair, monitor pair, sparse flag, worker count; mode is a runner/bridge argument) |
| `ReportRunner` | `report` | Orchestrate Markdown report generation |
| `IpssAgentBridge` | `bridge` | In-process JSON facade for DSH `java-bridge` |
| `SimuModelRepository` | `model` | Cache one base-case `AclfNetwork` in memory |

### Package dependency direction

```
IpssCmd / IpssAgentBridge
    → runner (AclfRunner, ContingencyRunner)
    → runner/config (CaRunConfig, OptAdjRunConfig)
    → report (ReportRunner, *Generator, *Analyzer)
    → input (NetworkLoader, *Adapter)
    → util (ProjectPaths, IpssNetworkInfo)
    → org.interpss.plugin.* / com.interpss.core.*  (InterPSS engine)
```

Agent code does **not** reimplement power-flow math. It orchestrates InterPSS plugin classes (`IpssAdapter`, `LoadflowAlgorithm`, `ParallelDclfContingencyAnalyzer`, `AclfNetDFrameAdapter`, etc.) and formats outputs.

---

## Simulation Data Flow

### Step 1 — Load case

```
.ieee / .raw  →  NetworkLoader.loadNetwork(format, path)
              →  IeeeFileAdapter | PsseFileAdapter | BpaFileAdapter
              →  IpssAdapter.importAclfNet()
              →  AclfNetwork
```

Supported formats: `ieee` (IEEE Common Format / CDF), `psse` (PSS/E RAW), and `bpa` (BPA IPF).

### Step 2 — AC load flow (ACLF)

```
AclfRunner.runOnNet(net, configPath, resultsDir, stem)
  1. AclfRunConfigRec.loadAclfRunConfig(configPath)
  2. LoadflowAlgorithm.loadflow()
  3. settle(): re-solve while net.maxMismatch(NR) > 1e-4 pu (≤3 passes)
  4. Write stem_network_info.txt
  5. AclfNetDFrameAdapter → stem_DF_{bus,branch,gen,load}.csv

Optional scenario edits (before or between solves):

GvyScriptRunner.runOnNet(net, <case dir>/scripts/<name>.gvy)
  1. AclfNetDshGvyScriptProcessor(net).evaluate(<file>)  // bindings: aclfnet, senAlgo
  2. digest before/after: buses, branches, load, generation, lfConverged
```

**ACLF config resolution** (two-tier, printed as `Using config file: …`):

1. Case-specific: `wspace/<input_parent>/config/aclf_run.json`
2. Project default: `config/aclf_run.json`

### Step 3 — Contingency analysis (CA, optional)

```
ContingencyRunner.run(paths, cli, net, resultsDir, stem)
  1. resolveInputs(): explicit CLI args → case ca_run.json → built-in defaults
  2. Load contingency + monitored-branch JSON (ContingencyFileUtil)
  3. dclfConfig(CaRunConfig) → DclfContingencyConfig (ipss.core.lib 1.4.9)
  4. ParallelDclfContingencyAnalyzer.executeContingencyAnalysis(net, conts, monitored, config, threads)
  5. DclfContingencyDFrameAdapter → stem_DF_contingency.csv
```

The analyzer and its config live in `com.interpss.core.algo.dclf` (the
`org.interpss.plugin.contingency` copies are thin shims now), and the runner hands the
analyzer a **complete** config: `CaRunConfig` carries `overloadThreshold` plus the thirteen
solver knobs — `dclfInclLoss`, `solutionMethod`, `kluEndpointRhsBatchSize`,
`woodburyMonitorBatchSize`, `cacheViolationCombinedShiftFactors`,
`islandingTreatment`, `n1IslandingReplayEnabled`, `multiOutageReplayMode`,
`highImpedanceReactancePu`, `turnOffIslandBus`, `autoTurnLine2Xfr`, `ratingProvider` and
`threads` (0 = one per available processor). Each defaults to the value the runner used
before the knobs were selectable, so a `ca_run.json` that names none of them reproduces the
old behaviour exactly; an unusable value is rejected with the key and its allowed values
rather than silently defaulted. The tab's CA dialog edits them (its **Advanced solver
settings** panel), `interpss_run_ca` takes them as `caConfig`, and the in-process bridge
passes the whole payload to `runContingencyWithConfig(...)`.

**Overload detection is a rating comparison** (`BranchRatingProvider`): `RATING_A` is the
branch's rating MVA 1 (`getRatingMvaA()`), and `RATING_B` — the library's own default, which
`ratingProvider: 'default'` leaves in place — is rating MVA 2 (`getRatingMvaB()`), falling back
per branch type to rating MVA 1 × 1.15 for a line and × 1.35 for a transformer when MVA 2 is
zero. A case whose branch tables carry no ratings reports no overloads at any threshold.

Both JSON companion files are optional: omitting them means N-1 outages for every
branch and every branch monitored.

**CA config resolution** (`ContingencyRunner.resolveInputs`, printed as
`Using ca_run.json: …`), per section and most specific first:

1. Explicit CLI argument: `cont_file` / `monitor_file`
2. Case-specific: `wspace/<input_parent>/config/ca_run.json` (the `custom` entry)
3. Built-in default: N-1 contingencies / monitor every branch

There is no project-level default — contingency lists are case-specific. The
InterPSS tab's CA dialog writes the same `ca_run.json`, so the GUI and the CLI
agree. The agent skill auto-discovers the files in directory mode by filename
patterns (`*contingency*`, `*monitor*`).

### Step 4 — Generator redispatch (OptAdj, optional)

```
IpssCmd optadj <format> <input> [<cont_file>]
  1. resolveInputs(): explicit CLI cont file → case config/opt_adj_run.json → defaults
     (monitor pair seeded from ca_run.json when unset, 0.9.12+)
  2. createContingencyAnalysisAlgorithm(net, SenNotCached, true) + calculateDclf(INC_LOSS)
  3. AclfNetSsaHelper(threads).baseCaseScan | contingencyScan | both merged (genAdjBoth)
  4. AclfNetLoadFlowOptimizer(true) | AclfNetContigencyOptimizer(true).optimize(algo, result, optAdj %)
  5. calculateDclf + re-scan the SAME monitored set
  6. two DataFrames → stem_DF_optadj_gen.csv, stem_DF_optadj_branch.csv
     (every mode — genAdjBaseCase | genAdjCA_N-1 | genAdjBoth — writes that one pair since 0.9.4)
```

`OptAdjRunner` serves the CLI, the bridge (`IpssAgentBridge.runOptAdjWithConfig`) and the chat tool
`interpss_case_optadj`, and it **mutates the network it is given**: the optimizer overwrites the
DCLF model's generator P (the bridge's `reload` argument re-parses the case first, exactly like the
Groovy adapter's). Loading is measured against each branch's `ratingMva1`, so `ratingProvider` — a
CA knob — does not apply here. Two preconditions are refused before the LP rather than surfacing as
a null dereference or an infinite loading: every active generator needs a P gen limit and every
branch a rating MVA 1. An empty scan (nothing above the scan threshold) skips the optimizer and
still writes both CSVs. Method, prerequisites and anchors:
[gen_opt_adjustment.md](gen_opt_adjustment.md).

**OptAdj config resolution** (`OptAdjRunner.resolveInputs`, printed as `Using opt_adj_run.json: …`):
an explicit CLI contingency file pins the `custom` contingency mode to it; else the case-specific
`wspace/<input_parent>/config/opt_adj_run.json`; else the built-in defaults (50 % scan / 100 %
enforcement for basecase, 80 % scan for N-1 / combined, all N-1 outages, sparse sensitivities, one SSA worker per processor). The
OptAdj **mode** is not a file key: the CLI infers `genAdjCA_N-1` when a contingency path is present
and otherwise runs `genAdjBaseCase`; the bridge / chat tool pass `optAdjType` as a separate argument
(`genAdjBaseCase` | `genAdjCA_N-1` | `genAdjBoth`). Only N-1 / combined modes read a contingency
file — a basecase run rejects one. The chat tool layers its scalar file-key arguments and its
`optAdjConfig` object over the same file, and resolves the mode as the tool argument → an
`optAdjType` named in that object or the file → the CLI's inference (a contingency path means N-1) →
basecase; the retired `genAdjCaN_1` spelling is folded onto `genAdjCA_N-1` wherever the mode is
read, before the bridge sees it.

### Step 5 — Report generation

Reports are **CSV-driven** — generators analyze exported DataFrame CSVs; they do not re-run load flow.

```
ReportRunner.run(type, displayName, resultDir, csvPrefix)
  ├─ AclfReportGenerator   → AC_Loadflow_Report.md
  └─ NercTplReportGenerator → NERC_TPL_001_5_Report.md
```

Analyzers (`VoltageAnalyzer`, `BranchLoadingAnalyzer`, `GeneratorQAnalyzer`, `ContingencyAnalyzer`) apply thresholds from `config/gen_report.json`.

### Step 5 — Follow-on artifacts (optional)

| Skill | Input | Output |
|-------|-------|--------|
| `nerc-report-html` | `NERC_TPL_001_5_Report.md` + CSVs | Interactive Plotly HTML dashboard |
| `nerc-report-slides` | NERC Markdown report | PowerPoint slide deck |

---

## Path and Output Conventions

`ProjectPaths` discovers the project root by locating co-located `wspace/` and `config/` directories (from project root or from inside `wspace/`).

| Concept | Example |
|---------|---------|
| Case input (relative to `wspace/`) | `data/ieee/Ieee118Bus/ieee118.ieee` |
| Input parent | `data/ieee/Ieee118Bus` |
| Result directory | `wspace/data/ieee/Ieee118Bus/result/` |
| Output stem | `ieee118` (basename without extension) |

**Standard result files** (under `<input_parent>/result/`):

| File | Produced by |
|------|-------------|
| `<stem>_network_info.txt` | ACLF |
| `<stem>_DF_bus.csv` | ACLF |
| `<stem>_DF_branch.csv` | ACLF |
| `<stem>_DF_gen.csv` | ACLF |
| `<stem>_DF_load.csv` | ACLF |
| `<stem>_DF_contingency.csv` | CA |
| `<stem>_DF_optadj_gen.csv` / `<stem>_DF_optadj_branch.csv` | OptAdj, any mode (`genAdjBaseCase`, `genAdjCA_N-1`, `genAdjBoth` — one pair since 0.9.4; the rows carry the mode) |
| `AC_Loadflow_Report.md` | `report aclf` |
| `NERC_TPL_001_5_Report.md` | `report nerc` |

The Diagram tab reads the OptAdj **branch** table on **CopiedCase** only (**0.9.5+**), labelling
`OptAdj Basecase` / `OptAdj N-1` from `loadingType` (**0.9.10+**); Host `readCsv` must allow the
OptAdj families or the lines stay empty — see [oneline-diagram-process.md](oneline-diagram-process.md).

Legacy layout `wspace/result/<subdir>/` is still supported by `ReportCaseResolver` for older workflows.

---

## In-Process Bridge

`IpssAgentBridge` exposes a JSON API for the DSH Host so Node.js never touches EMF/`AclfNetwork` objects directly.

| Method | Purpose |
|--------|---------|
| `loadCase(format, absCasePath)` | Load network into `SimuModelRepository` |
| `runAclf(format, absCasePath, absConfigPath, absResultsDir, stem)` | Reuse cached net when path matches; call `AclfRunner.runOnNet()` |
| `runGvy(format, absCasePath, absScriptPath, reload)` | `.gvy` under `<case dir>/scripts/` only; reuse the cached net unless `reload`; evaluate via `GvyScriptRunner` (mutates in place) |
| `runContingencyWithConfig(format, absCasePath, absContPath, absMonitorPath, absResultsDir, stem, caConfigJson)` | Whole `ca_run.json` payload → `ContingencyRunner.runOnNet` |
| `runOptAdjWithConfig(format, absCasePath, absContPath, absResultsDir, stem, reload, optAdjType, optAdjConfigJson)` | Mode + `opt_adj_run.json` payload → `OptAdjRunner.runOnNet`; **mutates the cached net's generator P**, so `reload` re-parses first |
| `summarize(scope, sortRule, numRec)` | In-memory result summary via `AclfResultAdapter` |
| `getNetworkInfo()` | Text network summary |
| `runReport(reportType, displayName, projectRoot, resultDirRelative, csvPrefix)` | Delegate to `ReportRunner` |
| `clear()` | Release cached network |

Design principles:

- **Single simulation core** — `AclfRunner.runOnNet()` is shared by CLI and bridge.
- **JSON boundary** — all bridge returns are JSON strings (or plain text for network info).
- **Synchronized** — one `SimuModelRepository` per bridge instance; concurrent RPCs serialize.

See [js-java-integration.md](js-java-integration.md) for the planned migration from shell-out to full in-process CA/report coverage in the DSH Host.

---

## Agent Skills Layer

Skills are thin orchestration documents. They instruct LLM agents which CLI commands to run; simulation logic remains in Java.

### Canonical skill: `ipss-sim`

Location: `.agents/skills/ipss-sim/SKILL.md` (canonical; DSH sessions opened in this repo discover it directly)

Four-step workflow:

1. **ACLF** — `… aclf <format> <input>`
2. **CA** — `… ca <format> <input> <cont> <monitor>` (when JSON files exist)
3. **ACLF report** — `… report aclf "<name>" <result_dir>`
4. **NERC report** — `… report nerc "<name>" <result_dir>`

Invocation modes:

- **Directory mode** — auto-discover case + JSON companions
- **Single-file mode** — explicit paths; optional `[in ieee|psse|bpa]`
- **ACLF-only shortcut** — skip CA and NERC sections

### Post-report skills

| Skill | Mechanism |
|-------|-----------|
| `nerc-report-html` | Bundled Python script: `.agents/skills/nerc-report-html/scripts/generate_nerc_html.py` |
| `nerc-report-slides` | Presentations skill workflow; converts Markdown to PPTX |

### Installing the skills

`scripts/sync_ipss_skills.sh` distinguishes the two agent-specific skill trees:

- `.agents/skills/` is the canonical DSH tree.
- `plugins/ipss-agent/skills/` is the canonical Codex tree bundled by the plugin.

It installs them into the roots each client scans:

| Target | Command | Effect |
|--------|---------|--------|
| `~/.dsh/skills/<name>/SKILL.md` | `SYNC_DSH_SKILLS=1` | `/<name>` in the DSH composer of **every** session, whatever the workspace |
| `~/.agents/skills/<name>/` | `SYNC_CODEX_SKILLS=1` | Complete Codex plugin skill bundle, including scripts and references |
| `~/.codex/prompts/<name>.md` | `SYNC_CODEX_PROMPTS=1` | Legacy Codex custom prompt generated from the plugin skill |
| `~/.codex/skills/<existing-name>/SKILL.md` | `SYNC_CODEX_SKILLS=1` | Updates an older Codex skill copy when the directory already exists |

`SYNC_CODEX=1` remains a backward-compatible alias for `SYNC_CODEX_SKILLS=1`.
A bare run does nothing and prints that usage. Installed copies are snapshots outside the
repository, so re-run the relevant flag after editing a canonical skill.

---

## DSH Plugin (`interpss-persistent/`)

A persistent Cordis plugin (`@deepseek-ai/dsh-interpss`) adds an **InterPSS** tab to the DeepSeek Harness web GUI.

### Host / client split

```
Browser (lib/client.js)
  └─ RPC: /api → interpss/<method>
        └─ Host (lib/index.js → InterpssService)
              ├─ preferred: java-bridge → IpssAgentBridge (uber JAR)
              └─ fallback: shell → org.interpss.agent.IpssCmd
```

### Host RPC methods

`isActivated`, `checkResult`, `checkResultFiles`, `listCases`, `readCsv`, `busConnections`, `runAclf`, `runCa`, `runReport`, `getAclfOptions`, `saveAclfOptions`, `listCaFiles`, `getCaOptions`, `saveCaOptions`, `loadCase`, `summarizeResult`

### MCP server entry point (1.0.1)

The package has a second, optional face: `lib/mcp.js` (bin `interpss-mcp`) serves
the same chat tools (eight study tools plus the ten ontology queries since **1.2.0**) over the Model Context Protocol on stdio, in its own
process with its own JVM. Nothing about the DSH path changes — `apply()` and the
MCP entry both call `createChatToolDefinitions(ctx)` and
`createJavaBridgeProvider()`, which are exported from `lib/index.js`.

```
MCP client (stdio)                          DSH GUI (Cordis)
  └─ lib/mcp.js                                └─ lib/index.js apply()
        ├─ lib/headless.js (fs shim,                 ├─ InterpssService (Typert RPC)
        │   sandboxPolicy, serial queue)             └─ javaBridge provider
        └─ createChatToolDefinitions(ctx)                    │
              └─ javaBridge provider → IpssAgentBridge (uber JAR)
```

The two bridges are independent: the MCP process has its own base case and
working copy. `lib/headless.js` implements only the context services the tool
bodies read (`fs`, `javaBridge`, `sandboxPolicy.workspaceRoot`) and serializes
tool calls, because the bridge is single-threaded and `captureStdio()` touches
the JVM's global stdout. The JAR is located by `resolveUberJar(root)` for both
faces: `IPSS_UBER_JAR`, else the highest `target/ipss-agent-cmd-*-uber.jar`.

### Activation gate

The plugin activates only when the workspace `README.md` first H1 is exactly `# iPSS Agent`.

### Runtime requirements

- Java JDK 21
- Built uber JAR: `target/ipss-agent-cmd-*-uber.jar` (the highest versioned one is loaded; `IPSS_UBER_JAR` overrides)
- Case data under `wspace/data/**`
- `config/aclf_run.json`

Install instructions: [InstallDSHPlugin.md](../InstallDSHPlugin.md).

`interpss-persistent/` is the single distribution path: its `src/client-body.js` is the tab UI source and `lib/` the packaged Host and Client.

---

## Configuration

### `config/aclf_run.json`

Loaded by `AclfRunConfigRec` in `AclfRunner.runOnNet()`. Controls:

- Load-flow method (NR / PQ / GS), polar vs rectangular coordinates
- Convergence tolerance, max iterations
- PV/PQ limit control, tap/shunt adjustments
- NR tuning parameters

Editable from the DSH GUI via `getAclfOptions` / `saveAclfOptions`.

### `wspace/<input_parent>/config/ca_run.json`

Per-case contingency-analysis run settings, persisting what the tab's **CA**
dialog collects and what `ContingencyRunner.resolveInputs` reads for the CLI.
Deliberately **not** a project-level default: contingency lists are case-specific.

| Key | Values | Meaning |
| --- | --- | --- |
| `contingencyMode` | `all` (default) \| `custom` | N-1 outages for every branch, or the listed contingencies |
| `contingencyFile` | path under `wspace/` | `{"contingencies": [...]}` JSON; required when `contingencyMode` is `custom` |
| `monitorMode` | `all` (default) \| `custom` | Monitor every branch, or only the listed ones |
| `monitoredBranchFile` | path under `wspace/` | `{"monitored_branches": [...]}` JSON; required when `monitorMode` is `custom` |
| `overloadThreshold` | `0 < t <= 1000` (default `90`) | Loading percentage at or above which a monitored branch is reported as an overload |

Written and read from the GUI via `getCaOptions` / `saveCaOptions`; the candidate
files in the case folder (and their entry counts) come from `listCaFiles`. The tab's
**Run Contingency Analysis** dialog edits all four input keys plus `overloadThreshold`
(rendered as **Over Loading Threshold(%)**), and `interpss_run_ca` accepts the same
threshold as its `overloadThreshold` argument; both reach the runner through
`IpssAgentBridge.runContingency(…, double overloadThreshold)`, which validates it and
defaults it to 90. `ContingencyRunner` applies it as the DC contingency analyser's
overload threshold rather than a constant. When
the file is absent the dialog and `runCa` fall back to per-case filename discovery
(first `*contingenc*.json` / `*monitor*.json`) and then to `all`/`all`, so a case
that never opened the dialog behaves as before.

### `config/gen_report.json`

Loaded by `ReportConfig` for Markdown report analyzers:

- Voltage bands (P0 vs P1–P7; severe / violation / marginal thresholds)
- Thermal loading bands (overload, heavy, moderate, severe %)
- Generator Q-limit margins
- Table row display limits

---

## Build System

| Property | Value |
|----------|-------|
| Artifact | `org.interpss:ipss-agent-cmd:1.0.0` |
| Java release | 21 |
| Main class | `org.interpss.agent.IpssCmd` |
| Output | `target/ipss-agent-cmd-1.0.0-uber.jar` |

Build pipeline (`pom.xml`):

1. `maven-antrun-plugin` (`clean-deps-dir`) — wipe `lib/deps/*.jar` so stale versions do not accumulate
2. `maven-dependency-plugin` — copy the current runtime tree to `lib/deps/` (excludes `ipss-runnable`, which lives at `lib/ipss_runnable.jar`)
3. `maven-antrun-plugin` (`unpack-runtime-libs`) — unzip `ipss_runnable.jar`, deps, and compiled classes into `target/uber-classes/`
4. `maven-assembly-plugin` + `src/assembly/uber.xml` — produce self-contained uber JAR
5. `jacoco-maven-plugin` — coverage on `./mvnw test`

```bash
./mvnw -q clean package    # build uber JAR
./mvnw test                # run tests + JaCoCo report
```

---

## Testing

JUnit 5 + AssertJ; fixtures under `src/test/resources/`.

| Test area | Key classes |
|-----------|-------------|
| End-to-end CLI | `IpssCmdTest`, `ReportCliTest` |
| Runners | `AclfRunnerTest`, `ContingencyRunnerTest`, `OptAdjRunnerTest`, `OptAdjRunConfigTest` |
| Bridge | `IpssAgentBridgeTest`, `SimuModelRepositoryTest` |
| Input adapters | `IeeeFileAdapterTest`, `PsseFileAdapterTest`, `BpaFileAdapterTest`, `NetworkLoaderTest` |
| Report analyzers | `AnalyzerTest` |
| Golden Markdown | `ReportGoldenTest` (compares against `report-golden/*.md`) |
| Utilities | `ProjectPathsTest`, `CliArgsTest` |

`AgentTestSupport` builds ephemeral project layouts with IEEE-14 fixtures for isolated tests.

---

## External Dependencies

### InterPSS (from `lib/m2-repo`)

| Artifact | Version | Role |
|----------|---------|------|
| `com.interpss:ipss-runnable` | 1.0 | Runnable bundle (`ipss.plugin.core` 1.4.7) |
| `com.interpss:ipss.core.lib` | 1.4.9 | Core engine: `AclfNetwork`, algorithms |

### ipss-plugin classes (inside `ipss_runnable.jar`)

Used at runtime by agent code:

- `org.interpss.plugin.pssl.plugin.IpssAdapter` — case import
- `org.interpss.plugin.aclf.config.AclfRunConfigRec` — ACLF configuration
- `org.interpss.plugin.result.dframe.AclfNetDFrameAdapter` — ACLF → CSV
- `org.interpss.plugin.contingency.*` — DC contingency analysis
- `org.interpss.plugin.result.AclfResultAdapter` — in-memory summaries

### Third-party (bundled in uber JAR)

| Library | Use |
|---------|-----|
| `org.dflib:dflib-csv` | CSV export in runners |
| `com.google.code.gson` | JSON in bridge and config |
| `org.apache.groovy:groovy` (4.0.x) | Runtime for `org.interpss.script.gvy` — the Groovy scenario-script adapter `GvyScriptRunner` drives |
| `org.eclipse.emf.*` | EMF model (ipss-core transitive) |
| Sparse solvers (JKLU, CSPARSEJ, etc.) | Linear algebra |
| `org.slf4j:slf4j-api` + `org.apache.logging.log4j:*` | Logging — SLF4J facade with the log4j2 backend (binding `log4j-slf4j-impl`), configured by `config/log4j2.xml` |

---

## Design Principles

1. **One simulation core** — `AclfRunner` and `ContingencyRunner` serve CLI, bridge, and DSH plugin (direct or shell fallback).
2. **Workspace-centric paths** — all case and result paths are relative to `wspace/`; project root is auto-discovered.
3. **CSV-driven reports** — Markdown generators analyze exported DataFrames; they never re-run load flow.
4. **Agent skills as orchestration** — LLM skills shell out to the CLI; they do not embed simulation logic.
5. **JSON bridge boundary** — Node/DSH code never traverses Java EMF objects; only paths and JSON cross the boundary.
6. **Case-specific overrides** — per-case `aclf_run.json` and `ca_run.json` under `<input_parent>/config/` override project and built-in defaults.
7. **Settled results** — a load flow that converges before its last adjustment is re-solved
   (`AclfRunner.settle()`), and every artifact reports `net.maxMismatch(NR)`, so the returned CSVs,
   the network info and the tools can never describe a state the model does not satisfy.

---

## Related Documents

| Document | Topic |
|----------|-------|
| [Setup.md](../Setup.md) | Build, layout, skill verification |
| [IpssCmd.md](../IpssCmd.md) | CLI syntax and outputs |
| [GenReport.md](../GenReport.md) | Report subcommand details |
| [InstallDSHPlugin.md](../InstallDSHPlugin.md) | DSH plugin installation |
| [interpss-persistent/README.md](../interpss-persistent/README.md) | DSH plugin package |
| [js-java-integration.md](js-java-integration.md) | In-process bridge design notes |
| [README.md](../README.md) | Quick start for agents |
