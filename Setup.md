# InterPSS Agent — Setup Guide

This document describes how to build and run the InterPSS simulation CLI and its
report generators for power system simulations.

## Project Overview

InterPSS is an open-source, Java-based power system simulation platform. This
workspace runs simulations through a native Java CLI (`IpssCmd`) and generates
Markdown reports through the same CLI (`IpssCmd report ...`). There is no JPype
bridge and no JVM-path configuration.

**Project layout** — the runtime is spread across a parent directory where
`wspace/` is the working directory for data and results, while `src/`, `lib/`,
and `config/` are shared infrastructure at the parent level. The tree below uses
`ipss-agent/` as the **project root** (this repository).

```
ipss-agent/
├── .agents/
│   └── skills/
│       ├── ipss-sim/              # Canonical simulation skill (DSH, Codex)
│       ├── nerc-report-html/      # Interactive HTML dashboard skill
│       └── nerc-report-slides/    # NERC TPL slide-deck skill
├── interpss-persistent/           # DeepSeek Harness DSH plugin package
├── scripts/
│   └── sync_ipss_skills.sh        # Install canonical skills into the DSH / Codex roots
├── pom.xml                        # Maven build for the Java CLI (Uber JAR)
├── config/
│   ├── aclf_run.json              # ACLF NR / limit-control settings (used by IpssCmd)
│   ├── log4j2.xml                 # Runtime logging config (level/file, sys-property overridable)
│   └── gen_report.json            # Report band thresholds (used by org.interpss.agent.report)
├── lib/
│   ├── ipss_runnable.jar          # Main InterPSS runnable JAR (ipss.plugin.core 1.4.7)
│   ├── m2-repo/                   # Local Maven POMs + jar symlinks for InterPSS artifacts
│   └── deps/                      # Runtime JARs (core + third-party resolved by Maven)
│       ├── ipss.core.lib-1.4.9.jar
│       ├── slf4j-api-1.7.36.jar
│       ├── log4j-api-2.25.4.jar / log4j-core-2.25.4.jar / log4j-slf4j-impl-2.25.4.jar
│       ├── org.eclipse.emf.common-2.45.0.jar / .ecore-2.42.0.jar
│       ├── hazelcast-5.3.6.jar
│       ├── jaxb-api-2.3.1.jar / jaxb-impl-2.3.1.jar
│       ├── javax.activation-api-1.2.0.jar
│       ├── commons-math3-3.6.1.jar
│       ├── JKLU-2.0.2.jar
│       ├── csparsej-1.1.1.jar
│       ├── dflib-2.0.0-M7.jar / dflib-csv-2.0.0-M7.jar / dflib-json-2.0.0-M7.jar
│       ├── commons-csv-1.10.0.jar
│       └── gson-2.13.1.jar
├── src/
│   ├── main/java/org/interpss/agent/   # IpssCmd Java sources
│   │   ├── IpssCmd.java
│   │   ├── cli/ (CliArgs, ReportCliArgs)
│   │   ├── report/ (Markdown report generators)
│   │   ├── input/ (IeeeFileAdapter, PsseFileAdapter, BpaFileAdapter, NetworkLoader)
│   │   ├── runner/ (AclfRunner, ContingencyRunner)
│   │   └── util/ (IpssNetworkInfo, ProjectPaths)
├── target/
│   └── ipss-agent-cmd-1.0.0-uber.jar   # Built by `./mvnw clean package`
├── InstallDSHPlugin.md            # DeepSeek Harness plugin install guide
└── wspace/                             # <-- working directory
    ├── data/
    │   └── ieee/
    │       └── Ieee118Bus/
    │           └── ieee118.ieee        # IEEE 118-bus test case
```

JAR file names and versions under `lib/deps/` follow [`pom.xml`](pom.xml) and
whatever Maven resolves; the `lib/deps` fragment in the tree above is illustrative.
`./mvnw package` (and any lifecycle through `process-resources`) wipes `lib/deps/*.jar`
and recopies the current runtime tree so only one version of each artifact remains.

## Prerequisites

- **Java JDK 21** (or compatible version)
- **Maven** (the repo includes the `mvnw` wrapper, which downloads a pinned
  Maven distribution on first use)
- **macOS / Linux / Windows**

Check your Java version:

```bash
java -version
```

## Step 1: Build the CLI

From the **project root**, build the self-contained Uber JAR:

macOS / Linux:

```bash
./mvnw -q clean package
```

Windows PowerShell:

```powershell
.\mvnw.cmd -q clean package
```

This compiles `src/main/java` and assembles `target/ipss-agent-cmd-1.0.0-uber.jar`,
which bundles the InterPSS runtime, all dependency JARs, and the CLI classes. The
manifest declares `org.interpss.agent.IpssCmd` as the main class.

After replacing `lib/ipss_runnable.jar` or `lib/deps/ipss.core.lib-*.jar`, refresh the
local Maven cache so `~/.m2` does not keep a stale `ipss-runnable:1.0`:

```bash
./mvnw -q install:install-file \
  -Dfile=lib/ipss_runnable.jar \
  -DpomFile=lib/m2-repo/com/interpss/ipss-runnable/1.0/ipss-runnable-1.0.pom
./mvnw -q install:install-file \
  -Dfile=lib/deps/ipss.core.lib-1.4.9.jar \
  -DpomFile=lib/m2-repo/com/interpss/ipss.core.lib/1.4.9/ipss.core.lib-1.4.9.pom
```

The compiled `target/` output and downloaded Maven distribution are local build
artifacts and are not committed.

## Step 1b: Run Tests

From the **project root**, run the JUnit 5 test suite and generate a JaCoCo coverage
report:

```bash
./mvnw test
open target/site/jacoco/index.html   # macOS — view coverage report
```

Windows PowerShell:

```powershell
.\mvnw.cmd test
Start-Process target/site/jacoco/index.html
```

Tests use self-contained fixtures under `src/test/resources/` (IEEE-14 CDF, IEEE-9
PSS/E RAW, minimal contingency JSON). JaCoCo reports coverage but does not enforce
a minimum threshold.

## Step 2: JAR Dependencies

The runtime dependency JARs are resolved by Maven during the build and bundled
into the Uber JAR. `lib/ipss_runnable.jar` and `lib/deps/*.jar` are the InterPSS
runtime and its third-party dependencies; the `pom.xml` pulls them from the local
`lib/m2-repo` (for the InterPSS/ODM artifacts) and Maven Central (for third-party
artifacts).

### InterPSS Core JARs

| JAR                          | Source         | Purpose                                        |
| ---------------------------- | -------------- | ---------------------------------------------- |
| `ipss_runnable.jar`          | InterPSS build | Plugin core 1.4.7 (adapters, ACLF, contingency) |
| `ipss.core.lib-1.4.9.jar`    | InterPSS build | ACLF engine, algorithms, EMF model             |

IEEE CDF / PSS/E / BPA import no longer requires separate IEEE ODM JARs; parsers live in
`ipss_runnable.jar` (`org.interpss.fadapter`).

### Sparse Solver JARs

| JAR                  | Purpose                                  |
| -------------------- | ---------------------------------------- |
| `JKLU-2.0.2.jar`     | KLU sparse LU solver                     |
| `csparsej-1.1.1.jar` | CSPARSEJ — CSparse sparse matrix library |

### DataFrame Export JARs (for CSV output)

| JAR                       | Maven Central Coordinates               | Purpose           |
| ------------------------- | --------------------------------------- | ----------------- |
| `dflib-2.0.0-M7.jar`      | `org.dflib:dflib:2.0.0-M7`              | DataFrame library |
| `dflib-csv-2.0.0-M7.jar`  | `org.dflib:dflib-csv:2.0.0-M7`          | CSV save support  |
| `dflib-json-2.0.0-M7.jar` | `org.dflib:dflib-json:2.0.0-M7`         | JSON support      |
| `commons-csv-1.10.0.jar`  | `org.apache.commons:commons-csv:1.10.0` | CSV parsing       |

### Third-Party Support JARs

| JAR                                                       | Purpose                    |
| --------------------------------------------------------- | -------------------------- |
| `slf4j-api-1.7.36.jar`                                    | Logging facade             |
| `log4j-api-2.25.4.jar` / `log4j-core-2.25.4.jar` / `log4j-slf4j-impl-2.25.4.jar` | Logging backend (see [Logging](#logging)) |
| `org.eclipse.emf.common-2.45.0.jar` / `.ecore-2.42.0.jar` | Eclipse Modeling Framework |
| `hazelcast-5.3.6.jar`                                     | Distributed computing      |
| `jaxb-api-2.3.1.jar` / `jaxb-impl-2.3.1.jar`              | XML binding                |
| `javax.activation-api-1.2.0.jar`                          | Java Activation Framework  |
| `commons-math3-3.6.1.jar`                                 | Math utilities             |
| `gson-2.13.1.jar`                                         | JSON (bridge / config)     |

## Step 3: ACLF run configuration

`aclf_run.json` defines Newton–Raphson and related options (`maxIterations`,
`tolerance`, `lfMethod`, PV/PQ limits, tap/shunt adjustments, and so on). For
ACLF, `IpssCmd` resolves the file with a **two-tier lookup**:

1. **Case-specific (preferred):** `<input_parent>/config/aclf_run.json` relative to `wspace/` (e.g. `data/psse/OpenEInterconnect/config/aclf_run.json` for input under that folder).
2. **Project default (fallback):** `config/aclf_run.json` at the project root.

The chosen path is loaded via `AclfRunConfigRec.loadAclfRunConfig` and applied
with `configAclfRun(algo, polarCoordinate, includeAdjustments, False)`. The CLI
prints `Using config file: <path>` to stderr so you can confirm which file ran.
Edit the JSON to tune convergence or solver behavior.

## Step 3b: CA run configuration

`ca_run.json` (also written by the InterPSS tab's **CA** dialog) selects the
contingency and monitored-branch inputs for DC contingency analysis. It lives
under the case folder — `wspace/<input_parent>/config/ca_run.json` — next to that
case's `aclf_run.json`. There is no project-level default, because contingency lists are
case-specific; `IpssCmd` resolves each section independently:

1. **Explicit CLI argument** — `cont_file` / `monitor_file`.
2. **Case `ca_run.json`** — the `custom` entry for that section.
3. **Built-in defaults** — all N-1 branch outages, every branch monitored.

The CLI prints `Using ca_run.json: <path>` to stderr when it reads the file. Its optional
`overloadThreshold` key (a percentage, `0 < t <= 1000`) is the loading at which a monitored branch is
reported as an overload; the tab's **CA** dialog edits it as **Over Loading Threshold(%)**, and both
fall back to `90`.

```json
{
  "contingencyMode": "custom",
  "contingencyFile": "data/psse/Texas2K/2k_contingencies_115kVAbove.json",
  "monitorMode": "custom",
  "monitoredBranchFile": "data/psse/Texas2K/2k_monitored_branches.json"
}
```

Both file values are paths relative to `wspace/`; `all` (the default) means N-1
contingencies for the first section and every branch for the second.

## Step 4: Running simulations

The CLI entry point is `IpssCmd`, packaged in the Uber JAR. Run it from the
`wspace/` directory (paths below are relative to `wspace/`):

macOS / Linux:

```bash
cd wspace
java -jar ../target/ipss-agent-cmd-1.0.0-uber.jar aclf ieee data/ieee/Ieee118Bus/ieee118.ieee
```

Windows PowerShell:

```powershell
cd wspace
java -jar ..\target\ipss-agent-cmd-1.0.0-uber.jar aclf ieee data\ieee\Ieee118Bus\ieee118.ieee
```

### Command Syntax

```
java -jar ../target/ipss-agent-cmd-1.0.0-uber.jar <simutype> <format> <input> [<cont_file> <monitor_file>]
```

| Argument   | Values         | Description                                        |
| ---------- | -------------- | -------------------------------------------------- |
| `simutype` | `aclf`, `ca`   | Simulation type: load flow or contingency analysis |
| `format`   | `ieee`, `psse`, `bpa` | Input file format                            |
| `input`    | path           | Input file path (relative to `wspace/`)            |
| `cont_file` / `monitor_file` | path | Contingency / monitored-branches JSON (required for `ca`) |

Contingency analysis example:

```bash
cd wspace
java -jar ../target/ipss-agent-cmd-1.0.0-uber.jar ca psse \
  data/psse/Texas2K/Texas2k_series24_case1_2016summerPeak_v36.RAW \
  data/psse/Texas2K/2k_contingencies_115kVAbove.json \
  data/psse/Texas2K/2k_monitored_branches.json
```

See [IpssCmd.md](IpssCmd.md) for full usage.

## Step 5: Generating reports

Markdown reports are generated by the Java CLI `report` subcommand.

### NERC TPL-001-5 report

```bash
java -jar ../target/ipss-agent-cmd-1.0.0-uber.jar report nerc "IEEE 118-Bus Test Case" data/ieee/Ieee118Bus/result
java -jar ../target/ipss-agent-cmd-1.0.0-uber.jar report nerc "Texas 2K-Bus System" data/psse/Texas2K/result
```

Writes `NERC_TPL_001_5_Report.md` into the same result directory.

### AC Load Flow report

```bash
java -jar ../target/ipss-agent-cmd-1.0.0-uber.jar aclf ieee data/ieee/Ieee118Bus/ieee118.ieee
java -jar ../target/ipss-agent-cmd-1.0.0-uber.jar report aclf "IEEE 118-Bus Test Case" data/ieee/Ieee118Bus/result
```

Writes `AC_Loadflow_Report.md` into the same result directory.

Thresholds come from `config/gen_report.json`. See [GenReport.md](GenReport.md).

For system design, see [docs/architecture.md](docs/architecture.md).

## Step 6: Verifying the `ipss-sim` Agent Skill

This repository already includes agent-facing skill files so Codex and Claude can
run the full simulation workflow from a natural-language prompt. No copy step is
required when the repository is opened as a project; setup means verifying the
files are present and then invoking the skill from the supported agent.

### OpenAI Codex Desktop

The Codex project skill is stored at:

```text
.agents/skills/ipss-sim/SKILL.md
```

UI metadata for the skill is stored at:

```text
.agents/skills/ipss-sim/agents/openai.yaml
```

To use it:

1. Add or open this repository folder as a Codex Desktop project.
2. Make sure Step 1 (build) has been completed.
3. Verify the files below are present.
4. Invoke the skill by name in a prompt:

```text
Use $ipss-sim to run data/ieee/Ieee118Bus/ieee118.ieee "IEEE 118-Bus Test Case"
```

For a directory that contains a case file plus contingency and monitored-branch JSON files:

```text
Use $ipss-sim to run data/psse/Texas2K "Texas 2K-Bus System"
```

Codex should load the project skill from `.agents/skills/ipss-sim/` and then run
the workflow from `wspace/`:

1. ACLF with `java -jar ../target/ipss-agent-cmd-1.0.0-uber.jar aclf ...`
2. CA with `java -jar ../target/ipss-agent-cmd-1.0.0-uber.jar ca ...` when contingency and monitored files are provided or auto-discovered
3. Report generation with `java -jar ../target/ipss-agent-cmd-1.0.0-uber.jar report nerc ...`

### Version-Control Notes

- `.agents/skills/**` and `plugins/ipss-agent/skills/**` should be committed,
  including each skill's `agents/openai.yaml`, scripts and references.
- `target/`, generated `lib/deps/*.jar`, `.mvn/wrapper/dists/`, and `wspace/**/result/` are local build or output artifacts and should remain uncommitted.
- DSH skills use `.agents/skills/<name>/SKILL.md` as the canonical source.
- Codex plugin skills use `plugins/ipss-agent/skills/<name>/SKILL.md` as the
  canonical source.
- Reinstall the targets you use:
  `SYNC_DSH_SKILLS=1 ./scripts/sync_ipss_skills.sh` (DSH `/<name>` in every session),
  `SYNC_CODEX_SKILLS=1 ./scripts/sync_ipss_skills.sh` (full plugin skill bundles under
  `~/.agents/skills`), and
  `SYNC_CODEX_PROMPTS=1 ./scripts/sync_ipss_skills.sh` (legacy Codex custom prompts generated
  from the plugin skill tree). `SYNC_CODEX=1` remains an alias for `SYNC_CODEX_SKILLS=1`.
  A bare run does nothing and prints that usage.

### DeepSeek Harness (DSH Plugin)

For the browser **InterPSS** tab in DeepSeek Harness, build the CLI (Step 1) and
follow [InstallDSHPlugin.md](InstallDSHPlugin.md). The plugin package lives in
`interpss-persistent/`; activation requires this workspace's `README.md` H1 to be
exactly `# iPSS Agent`.

Follow-on report artifacts use the skills `$nerc-report-html` and
`$nerc-report-slides` (canonical files under `.agents/skills/`), reachable as the
`/nerc-report-html` and `/nerc-report-slides` commands in DSH and Codex.

**Bridge heap.** The plugin starts the embedded JVM with `-Xmx8g` (plugin 0.3.20+;
`-Xmx4g` before that), which is what the largest case here needs — the Eastern
Interconnect RAW is 78 478 buses / 126 015 branches. The JVM reads the flag only when
it starts, so changing it takes a `dsh web` restart, and any case held in memory is lost
with that restart. The CLI (`java -jar target/ipss-agent-cmd-1.0.0-uber.jar …`) is a
separate JVM: give it its own `-Xmx` flag when running a very large case by hand.

### Quick Verification

From the project root, these commands should show the canonical skill files and, once installed, the DSH user-level copies:

macOS / Linux:

```bash
find .agents/skills -maxdepth 2 -type f | sort
ls ~/.dsh/skills 2>/dev/null        # DSH user-level install, SYNC_DSH_SKILLS=1
ls ~/.agents/skills 2>/dev/null     # Codex skills, SYNC_CODEX_SKILLS=1
ls ~/.codex/prompts 2>/dev/null     # legacy Codex prompts, SYNC_CODEX_PROMPTS=1
```

Windows PowerShell:

```powershell
Get-ChildItem .agents\skills -Recurse -File |
  ForEach-Object { Resolve-Path -Relative $_.FullName }
```

Expected entries include:

```text
.agents/skills/ipss-sim/SKILL.md
.agents/skills/ipss-sim/agents/openai.yaml
.agents/skills/ipss-case-load/SKILL.md
.agents/skills/nerc-report-html/SKILL.md
```

## Logging

The CLI and the embedded bridge log through **SLF4J → log4j2**, configured by
[`config/log4j2.xml`](config/log4j2.xml). The build puts that file on the classpath
(`config/` → `target/classes` → the Uber JAR), where it overrides the `log4j2.xml`
bundled inside `lib/ipss_runnable.jar` (whose `RollingFile` points at
`logs/ipss.plugin.core.log`).

Default behaviour: root level `info`, a `Console` appender on `System.out`, and a
`RollingFile` at **`logs/ipss.agent.log`**. For `IpssCmd` that path is relative to the JVM's
working directory (run it from `wspace/`). The **embedded bridge** overrides it to the
absolute **`<workspace>/wspace/logs/ipss.agent.log`** when the plugin creates the JVM, so
the app's log lives beside the case data instead of in the `dsh` process's cwd.

| System property | Default | Meaning |
| --- | --- | --- |
| `-Dipss.log.level` | `info` | Root level (`trace`/`debug`/`info`/`warn`/`error`/`off`); `org.interpss*` follows it |
| `-Dipss.log.level.interpss` | root level | Level for the `org.interpss*` loggers only |
| `-Dipss.log.file` | `logs/ipss.agent.log` | RollingFile target; absolute path advised |
| `-Dipss.log.roll.size` / `-Dipss.log.roll.max` | `100MB` / `10` | Rollover trigger and retained-file count |
| `-Dipss.log.console.threshold` | `trace` | Raise it (or `off`) to quiet the console appender |
| `-Dipss.log.status` | `WARN` | log4j2 internal status output |
| `-Dlog4j2.configurationFile` | — | Point at a different config file entirely |

### CLI runs

Pass the properties on the command line; they need no rebuild:

```bash
cd wspace
java -Dipss.log.level=debug -Dipss.log.file=/tmp/ipss-cli.log \
     -jar ../target/ipss-agent-cmd-1.0.0-uber.jar aclf ieee data/ieee/ieee39/ieee39.ieee
```

### The embedded bridge

The bridge JVM is created inside the `dsh web` host by `java-bridge`
(`ensureJvm({ opts: ['-Xmx8g'] })` in `interpss-persistent/lib/index.js`), so its options
must reach that JVM:

* **No code change** — export `JAVA_TOOL_OPTIONS` before starting the host; the JVM reads
  it at creation (the harness prints `Picked up JAVA_TOOL_OPTIONS: …` at startup):

  ```bash
  export JAVA_TOOL_OPTIONS="-Dipss.log.level=debug -Dipss.log.file=/tmp/ipss-bridge.log"
  dsh web
  ```

  For a GUI-launched app, `launchctl setenv JAVA_TOOL_OPTIONS "…"` first. `JDK_JAVA_OPTIONS`
  will **not** work here — the `java` launcher consumes it, an embedded JVM never sees it.

* **Hardcode** the `-D` flags into the `opts` array in `interpss-persistent/lib/index.js`,
  then repack/reinstall the persistent plugin (`scripts/setup-java-bridge.sh`). The plugin
  already hardcodes `-Dipss.log.file=<workspace>/wspace/logs/ipss.agent.log`; a command-line
  `-D` passed there wins over `JAVA_TOOL_OPTIONS`, and the first workspace that boots the
  JVM owns the file.

Either way the host must be **restarted**: the JVM reads options once, at creation, and one
JVM is created per host process on the first bridge call. While a bridge call is running its
stdout/stderr are intercepted (`captureStdio`) and attached to the tool reply; the
`wspace/logs/ipss.agent.log` RollingFile is the durable record.
