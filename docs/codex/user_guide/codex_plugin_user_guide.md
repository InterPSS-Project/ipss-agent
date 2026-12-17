# InterPSS Agent for Codex Desktop User Guide

## Overview

The **InterPSS Agent** Codex Desktop plugin brings the existing InterPSS MCP
simulation tools and workflows into a Codex chat. It supports:

- IEEE CDF (`.ieee`), PSS/E RAW (`.raw` / `.RAW`) and BPA Dat
  (`.dat` / `.DAT`) cases.
- AC load flow and DC N-1 contingency analysis.
- In-memory working-copy studies and Groovy scenario edits.
- Generator redispatch and load-Q voltage adjustment.
- Sortable, paged Bus / Branch / Gen / Load / Contingency / OptAdj tables.
- AC Loadflow and NERC TPL-001-5 Markdown reports.
- One-line diagram generation and draw.io editing through Codex-native tools.

The Codex plugin is **chat-first**. It does not recreate the DSH InterPSS or
Diagram tabs. It reuses the same simulation engine and MCP tool bodies as the
DSH plugin and standalone `interpss-mcp` server.

Technical reference: [Codex Desktop plugin](../codex-desktop-plugin.md).

---

## Prerequisites

| Component | Requirement |
| --- | --- |
| Codex Desktop | Supports local marketplace plugins, stdio MCP servers, skills, and MCP Apps |
| Node.js | 22 or newer |
| Java | JDK 21 available through `JAVA_HOME` or `PATH` |
| Workspace | An `ipss-agent` repository containing `wspace/`, `config/`, and `wspace/data/` |
| Workspace gate | The first Markdown H1 in `README.md` must be exactly `# iPSS Agent` |

The installed plugin bundles its own InterPSS Uber JAR and `java-bridge`
native runtime packages. A workspace `target/` build is not required after the
plugin has been packaged.

Check the local tools:

```bash
node --version
java -version
```

Expected major versions are Node.js **22+** and Java **21**.

---

## 1. Initial Setup

### Step 1 — open the iPSS Agent workspace

Open this repository as the active project in Codex Desktop. Trust the project
so Codex can read its `.codex/config.toml` and local marketplace metadata.

The required workspace structure is:

```text
ipss-agent/
├── README.md                  # first H1: # iPSS Agent
├── config/
├── wspace/
│   ├── data/
│   ├── template/
│   └── logs/
└── plugins/ipss-agent/
```

### Step 2 — build the plugin

From the repository root:

```bash
node scripts/build-codex-plugin.mjs
```

The build:

1. Copies the shared InterPSS MCP runtime into the plugin.
2. Installs pinned Node dependencies.
3. Builds the Java Uber JAR.
4. Copies the JAR and SHA-256 checksum into `plugins/ipss-agent/runtime/`.
5. Adds supported `java-bridge` native modules.
6. Runs the Codex plugin integration tests.
7. Creates `dist/interpss-agent-codex-1.1.0.tgz`.

For a local iteration where the Java source has not changed:

```bash
IPSS_CODEX_SKIP_JAVA_BUILD=1 node scripts/build-codex-plugin.mjs
```

Generated dependencies, runtime binaries and release archives are intentionally
ignored by Git.

### Step 3 — add the repository marketplace

Add the current repository as a Codex plugin marketplace:

```bash
codex plugin marketplace add .
```

The marketplace catalog is:

```text
.agents/plugins/marketplace.json
```

Its marketplace name is `interpss-workspace`.

If this marketplace is already registered from the same repository, skip this
command.

### Step 4 — install the plugin

Install from the command line:

```bash
codex plugin add interpss-agent@interpss-workspace
```

You can also use the Codex Desktop **Plugins Directory**:

1. Open the plugin directory.
2. Select the repository marketplace.
3. Choose **InterPSS Agent**.
4. Install or enable it.

The plugin manifest is
[`plugins/ipss-agent/plugin.json`](../../../plugins/ipss-agent/plugin.json).

### Step 5 — restart and start a new chat

Restart the Codex/ChatGPT desktop application if the plugin was newly installed
or updated. Then start a **new Codex chat** in this trusted repository.

Each MCP server process locks to one workspace. Start another chat before
working in a different `ipss-agent` checkout.

### Step 6 — activate the workspace

Run the onboarding skill:

```text
$ipss-setup
```

The setup skill calls:

```text
interpss_status({ "workspaceRoot": "/absolute/path/to/ipss-agent" })
```

The path must be absolute. On Windows, escape backslashes in tool JSON or use a
path spelling accepted by your Codex client.

Successful activation reports:

- the active workspace;
- the bundled runtime JAR;
- the discovered JDK;
- whether the embedded JVM has started;
- the currently loaded case, if any.

The process remains locked to that workspace even after all simulation calls
finish.

### Step 7 — run the smoke test

Load IEEE 14:

```text
$ipss-case-load @wspace/data/ieee/Ieee14Bus/ieee14.ieee
```

Then run:

```text
$ipss-case-aclf
```

Expected result:

- 14 active buses;
- 20 active branches;
- `Converged: true`;
- result files under `wspace/data/ieee/Ieee14Bus/result/`.

The ACLF result card provides Bus, Branch, Gen and Load result buttons.

### Updating the plugin

After changing plugin source:

```bash
node scripts/build-codex-plugin.mjs
codex plugin remove interpss-agent@interpss-workspace
codex plugin add interpss-agent@interpss-workspace
```

Restart the desktop app and start a new chat. A page reload is not sufficient
for host-side server changes.

### Removing the plugin

```bash
codex plugin remove interpss-agent@interpss-workspace
codex plugin marketplace remove interpss-workspace
```

Removing the plugin does not delete case files, configuration or generated
results in `wspace/`.

### Activation errors

| Error | Meaning and recovery |
| --- | --- |
| `WORKSPACE_NOT_ACTIVATED` | Call `$ipss-setup` or `interpss_status` with the absolute workspace root |
| `WORKSPACE_LOCKED` | The MCP process is active for another workspace; start a new chat |
| `WORKSPACE_INACTIVE` | Make the first README H1 exactly `# iPSS Agent` |
| `WORKSPACE_INVALID` | Confirm both `wspace/` and `config/` exist |
| `JAVA_NOT_FOUND` | Install JDK 21 or correct `JAVA_HOME` |
| `JAVA_VERSION_UNSUPPORTED` | Select JDK 21 and start a new chat |
| `RUNTIME_JAR_MISSING` | Rebuild or reinstall the plugin |
| `RUNTIME_JAR_CHECKSUM` | Rebuild; the bundled JAR was modified |
| `JAVA_BRIDGE_UNAVAILABLE` | Reinstall a package matching the current OS and CPU |

---

## 2. Configuration

### Project-level Codex configuration

The repository enables MCP Apps and the local plugin in
[`.codex/config.toml`](../../../.codex/config.toml):

```toml
[features]
apps = true
enable_mcp_apps = true

[plugins."interpss-agent@interpss-workspace"]
enabled = true
```

Disable the plugin for this project without uninstalling it:

```toml
[plugins."interpss-agent@interpss-workspace"]
enabled = false
```

Start a new chat after changing plugin enablement.

### Global Codex skill copies

The installed plugin already supplies its skills to Codex chats. For workflows
that need standalone copies under the standard personal skills root, install
the complete plugin skill bundles:

```bash
SYNC_CODEX_SKILLS=1 scripts/sync_ipss_skills.sh
```

This copies each skill, including bundled scripts and reference files, to:

```text
~/.agents/skills/<skill-name>/
```

For compatibility with older setups that still invoke custom prompts under
`~/.codex/prompts`, regenerate those from the same plugin skill tree:

```bash
SYNC_CODEX_PROMPTS=1 scripts/sync_ipss_skills.sh
```

Legacy custom prompts are snapshots only. The authoritative Codex instructions
are under `plugins/ipss-agent/skills/`; DSH continues to use
`.agents/skills/`.

### Runtime environment variables

Set these in the environment that launches Codex Desktop.

| Variable | Default | Purpose |
| --- | --- | --- |
| `IPSS_XMX` | `8g` | Max heap for the plugin-owned JVM |
| `IPSS_UBER_JAR` | Bundled JAR | Use a development or workspace-built JAR |
| `IPSS_WORKSPACE_ROOT` | None | Development fallback when activation omits the root |
| `IPSS_CODEX_LOG` | stderr only | Append MCP server diagnostics to a file |

Examples:

```bash
export IPSS_XMX=12g
export IPSS_UBER_JAR=/absolute/path/to/target/ipss-agent-cmd-1.0.0-uber.jar
```

The bundle is authoritative for normal installation. Use
`IPSS_UBER_JAR` only when intentionally testing another build.

### Case and solver configuration

ACLF options use this precedence:

1. `<case folder>/config/aclf_run.json`;
2. repository `config/aclf_run.json`.

Typical ACLF settings include:

- load-flow method;
- coordinate mode;
- tolerance and tolerance unit;
- maximum iterations;
- non-divergent and limit-control options;
- voltage, tap, shunt and power-adjustment controls.

Contingency analysis can use:

```text
wspace/data/<case folder>/config/ca_run.json
```

Without that file, the CA skill uses explicit contingency and monitored-branch
files, then recognized companion JSON files, then Java N-1 defaults.

Case-specific solver configuration is preferred because it travels with the
case.

### Working-copy configuration

The active simulation state consists of:

- one in-memory base case;
- zero or one in-memory working copy;
- the currently loaded case path.

Use a working copy for experiments:

```text
$ipss-case-copy
```

The copy is named `<base>_copy`. Copy-based ACLF and OptAdj results are written
under:

```text
wspace/<case folder>/result/copied/
```

Calling `interpss_case_copy` again refreshes the copy from the base. Loading
another case replaces the base and discards the copy.

### Diagram configuration

One-line diagram styling defaults live in:

```text
config/net_diagram.json
```

Local draw.io launchers live in:

```text
config/ipss_plugin_env.json
```

Generated diagrams are written to the case's `diagram/` directory. Use Codex
file tools or the diagram skills to inspect and edit them.

### Logs and jobs

The embedded JVM writes:

```text
wspace/logs/ipss.agent.log
```

Asynchronous job snapshots are written under:

```text
wspace/logs/ipss/jobs/
```

Jobs and solved model state are process-local. They do not survive a Codex
restart or a new MCP server process.

### Interactive result card

The MCP Apps card follows the active Codex Desktop light or dark theme. It
provides:

- case, convergence, counts, elapsed time and errors;
- generated result files;
- Bus, Branch, Gen, Load, Contingency and OptAdj tables;
- click-to-sort columns and incremental row loading;
- ACLF and NERC report actions.

After report generation completes, the report opens automatically in the Codex
file viewer.

If MCP Apps rendering is disabled or unavailable, the same calls still return a
concise text result and structured content.

Captured result cards remain usable for table paging and report actions after
the MCP server restarts: each card carries the workspace root that produced it,
and an already-active process still rejects calls bound to a different root.

### Runtime resource guidance

Each active chat can own an embedded JVM. If memory is constrained:

```bash
export IPSS_XMX=4g
```

Very large cases may require more:

```bash
export IPSS_XMX=12g
```

Use one active simulation chat per workspace when memory is limited.

---

## 3. Skill Usage in a Chat Session

### Invocation basics

Skills can be invoked explicitly:

```text
$ipss-case-load @wspace/data/ieee/Ieee118Bus/ieee118.ieee
```

or by asking for the same workflow naturally:

```text
Load the IEEE 118-bus case and run AC load flow.
```

Use `@` to attach or mention a workspace file. Explicit `$skill` invocation is
recommended when you need a particular workflow.

Every new chat should begin with:

```text
$ipss-setup
```

This activates the MCP process for the current repository. Later tool calls may
reuse the loaded case until another case replaces it.

### Skill map

#### Setup and case workflows

| Skill | Use it for | Example |
| --- | --- | --- |
| `$ipss-setup` | Install diagnosis, activation, JDK/runtime checks, smoke test | `$ipss-setup` |
| `$ipss-case-load` | Parse or switch the active case | `$ipss-case-load @wspace/data/psse/Texas2K/case.RAW` |
| `$ipss-case-copy` | Create or refresh an in-memory working copy | `$ipss-case-copy` |
| `$ipss-case-info` | Show network counts, totals, convergence and mismatch | `$ipss-case-info` |
| `$ipss-case-summary` | Show totals or ranked bus/gen/load/branch results | `$ipss-case-summary lowest 10 bus voltages` |

#### Simulation workflows

| Skill | Use it for | Example |
| --- | --- | --- |
| `$ipss-case-aclf` | Solve AC load flow | `$ipss-case-aclf @wspace/data/ieee/Ieee118Bus/ieee118.ieee` |
| `$ipss-case-ca` | Run DC contingency analysis | `$ipss-case-ca threshold 90 percent` |
| `$ipss-case-script` | Apply Groovy edits to the held model | `$ipss-case-script @wspace/data/.../scripts/edit.gvy` |
| `$ipss-adj-optgenp` | Redispatch generators to relieve overloads | `$ipss-adj-optgenp relieve N-1 overloads` |

#### Adjustment and diagnosis

| Skill | Use it for |
| --- | --- |
| `$ipss-adj-aclf-loadq` | Adjust bus load Q to reach a voltage band |
| `$ipss-adj-optgenp` | Generator OptAdj for basecase, N-1 or combined overloads |
| `$ipss-diag-aclf-nonverge` | Diagnose a non-converged or implausible AC solution |
| `$ipss-diag-aclf-low-volt` | Diagnose converged but low-voltage areas |

#### Reports and diagrams

| Skill | Use it for |
| --- | --- |
| `$ipss-case-diagram` | Generate `<stem>-oneline-generate.drawio` and PNG preview |
| `$ipss-drawio-adjust` | Adjust diagram anchors, routes or layout |
| `$nerc-report-html` | Generate an interactive HTML NERC dashboard |
| `$nerc-report-slides` | Convert a NERC report into a PowerPoint deck |

#### Batch CLI workflow

`$ipss-sim` runs the Java CLI as a fresh process per run. Use it when you want a
batch-style workflow rather than the persistent in-memory bridge.

```text
$ipss-sim Aclf only data/ieee/Ieee118Bus/ "IEEE 118 Bus"
```

See the [batch chat user guide](../../user_guide/batch_chat_user_guide.md).

### Common chat workflows

#### Load, solve and inspect a case

```text
$ipss-setup
$ipss-case-load @wspace/data/ieee/Ieee118Bus/ieee118.ieee
$ipss-case-aclf
$ipss-case-summary @wspace/data/ieee/Ieee118Bus/ieee118.ieee lowest 10 bus voltages
```

The ACLF card is the main result. Use its Bus, Branch, Gen or Load buttons
instead of asking Codex to paste large CSV pages into chat.

#### Contingency analysis and NERC report

```text
$ipss-case-ca @wspace/data/psse/Texas2K/Texas2k_series24_case1_2016summerPeak_v36.RAW
```

After CA completes, open the **Contingency** table or click **NERC Report**.
The generated report opens automatically in the Codex file viewer.

#### Working-copy what-if

```text
$ipss-case-load @wspace/data/ieee/Ieee14Bus_LargeLoadQ/ieee14.ieee
$ipss-case-copy
$ipss-case-script @wspace/data/ieee/Ieee14Bus_LargeLoadQ/scripts/edit.gvy
Ask Codex to run ACLF on the working copy.
```

The base case and base `result/` files remain unchanged. Copy results are under
`result/copied/`.

#### Load-Q voltage adjustment

```text
$ipss-case-load @wspace/data/ieee/Ieee14Bus_LargeLoadQ/ieee14.ieee
$ipss-adj-aclf-loadq adjust Bus14 load Q into [0.90, 0.91] pu
```

The skill measures sensitivity on the working copy, applies the edit and
confirms the final voltage with AC load flow.

#### Generator redispatch

```text
$ipss-case-load @wspace/data/ieee/ieee39/ieee39.ieee
$ipss-adj-optgenp relieve basecase and N-1 overloads
```

The case must carry generator P limits and branch rating MVA values. The skill
reports generators adjusted and before/after overload counts.

#### One-line diagram

After a successful ACLF:

```text
$ipss-case-diagram draw the one-line diagram for the active case
```

The generated `.drawio` and PNG preview are written under the case's
`diagram/` folder.

### Long-running jobs

These operations can return a job ID:

- case loading;
- ACLF;
- contingency analysis;
- OptAdj;
- Groovy execution;
- report generation.

The skill polls `interpss_job_status` until completion. A typical job response
is:

```json
{
  "jobId": "ipss-...",
  "status": "running",
  "stage": "Running"
}
```

Do not start a duplicate simulation while the job is running. Ask Codex to
check the existing job or wait for the result card to update.

### Prompting tips

- Include the case path when the active case could be ambiguous.
- State whether a run should use the **base case** or **working copy**.
- Include numerical thresholds when running CA, OptAdj or voltage adjustment.
- Ask for ranked summaries instead of full CSV dumps.
- Use one state-changing workflow at a time in a chat.
- Do not edit result CSVs while a simulation is writing them.
- Start a new chat when moving to another repository/workspace.

---

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Plugin tools are missing | Confirm the plugin is enabled, restart the desktop app and start a new chat |
| Skills are missing | Reinstall the plugin and verify `plugins/ipss-agent/skills/` |
| `WORKSPACE_NOT_ACTIVATED` | Run `$ipss-setup` with an absolute workspace root |
| `WORKSPACE_LOCKED` | Start a new chat for the other checkout |
| ACLF cannot switch from the old case | Load the intended case first with `$ipss-case-load` |
| Result card is plain text | Enable MCP Apps and start a new chat |
| Report does not open | Confirm the report path exists; update the plugin and start a new chat |
| Java/native errors | Run `java -version` and reinstall the packaged plugin |
| Out-of-memory on large cases | Increase `IPSS_XMX` or close another simulation chat |
| CA reports zero overloads | Verify branch ratings (`LimMvaA` / `LimMvaB`) are present |
| Generated report is stale | Re-run ACLF/CA and regenerate the report |

For installation diagnostics, see
[Codex Desktop plugin setup](../codex-desktop-plugin.md). For DSH-specific
GUI features, see the
[DSH plugin user guide](../../user_guide/dsh_plugin_user_guide.md).

---

## Related Guides

- [Codex Desktop technical reference](../codex-desktop-plugin.md)
- [DSH plugin user guide](../../user_guide/dsh_plugin_user_guide.md)
- [Batch chat user guide](../../user_guide/batch_chat_user_guide.md)
- [Load-flow adjustment user guide](../../user_guide/loadflow-adjustment-user-guide.md)
- [One-line diagram user guide](../../user_guide/oneline_diagram_user_guide.md)
- [Main setup guide](../../../Setup.md)
- [InterPSS tool contracts](../../interpss-tools.md)
