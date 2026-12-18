# InterPSS Agent for Codex Desktop

The Codex Desktop plugin is a chat-first port of the DSH InterPSS plugin. It
reuses the existing `@deepseek-ai/dsh-interpss` MCP tool bodies, Java bridge, and
simulation engine. It does not recreate the DSH InterPSS or Diagram tabs.

For installation, configuration and chat workflows, see the
[Codex Desktop plugin user guide](user_guide/codex_plugin_user_guide.md).

## Requirements

| Component | Requirement |
| --- | --- |
| Codex Desktop | Local stdio MCP plugins, local marketplaces, and MCP Apps |
| Node.js | 22 or newer |
| Java | JDK 21 through `JAVA_HOME` or `PATH` |
| Workspace | Contains `wspace/` and `config/`; first README H1 is exactly `# iPSS Agent` |

The plugin bundles its own Uber JAR and `java-bridge` native packages. It does
not require a workspace `target/` build.

## Build

```bash
node scripts/build-codex-plugin.mjs
```

The build:

1. Copies the shared MCP runtime into the installable plugin.
2. Installs pinned Node dependencies.
3. Builds the Java Uber JAR and records its SHA-256 checksum.
4. Fetches native modules for macOS arm64/x64, Windows x64, and Linux
   arm64/x64.
5. Runs the plugin integration test.
6. Creates `dist/interpss-agent-codex-1.1.0.tgz` and its checksum.

Runtime binaries and `node_modules` are generated artifacts and are not tracked
in Git.

## Install and activate

Build first, then add the repository marketplace:

```bash
codex plugin marketplace add .
codex plugin add interpss-agent@interpss-workspace
```

Start a new Codex chat and run `$ipss-setup`. The setup skill activates one
workspace:

```text
interpss_status({ "workspaceRoot": "/absolute/path/to/ipss-agent" })
```

The MCP process locks to that root. Start another chat before working in another
workspace.

## Tools

The canonical eight DSH/MCP tools keep their names and input schemas:

- `interpss_case_load`
- `interpss_case_copy`
- `interpss_network_info`
- `interpss_run_aclf`
- `interpss_case_summary`
- `interpss_run_gvy`
- `interpss_run_ca`
- `interpss_case_optadj`

The Codex adapter adds:

- `interpss_status`
- `interpss_job_status`
- `interpss_generate_report`
- `interpss_read_rows`

Case discovery, workspace file editing, diagram generation, and draw.io editing
use Codex-native file and shell tools.

## Long operations

Case load, ACLF, CA, OptAdj, Groovy execution, and report generation are queued.
The initial call waits up to 45 seconds. A completed operation returns its normal
result; a longer operation returns a job:

```json
{
  "jobId": "ipss-...",
  "status": "running",
  "stage": "Running"
}
```

Poll `interpss_job_status({ "jobId": "...", "waitSeconds": 30 })` until
`completed` or `failed`. Job state is process-local. Diagnostic snapshots are
written under `wspace/logs/ipss/jobs/`.

## Interactive result card

The MCP Apps resource `ui://interpss/result.html` provides:

- convergence, counts, overloads, and file summaries;
- sortable and paged Bus, Branch, Gen, Load, Contingency, and OptAdj tables;
- ACLF and NERC report actions;
- automatic job polling while a simulation is running;
- automatic opening of a generated report in the Codex file viewer after the
  report action completes.

Clients without MCP Apps rendering still receive concise MCP text and
`structuredContent`.

Successful tool results include the absolute `workspaceRoot` they belong to.
The result card sends that root back with table paging and report requests, so a
persisted card can still read its result CSVs after the MCP process restarts.
Read-only table calls use an ephemeral filesystem context when the process is
dormant; report calls reactivate only the card's bound workspace. An active
process still rejects a root different from the workspace it is locked to.

## Runtime overrides

| Variable | Default | Meaning |
| --- | --- | --- |
| `IPSS_XMX` | `8g` | JVM heap |
| `IPSS_UBER_JAR` | bundled JAR | Development override |
| `IPSS_WORKSPACE_ROOT` | none | Development activation fallback |
| `IPSS_CODEX_LOG` | stderr only | Additional diagnostic log |

## Supported platforms

- macOS arm64 and x64
- Windows x64
- Linux arm64 and x64 (glibc)

Windows arm64 and Linux musl are not advertised as supported release targets.

## Verification

```bash
node plugins/ipss-agent/tests/plugin.test.mjs
node scripts/test-interpss-mcp.mjs
node scripts/test-interpss-client.mjs
```

The Codex workflow also runs under `.github/workflows/codex-plugin.yml` for the
full supported platform matrix.
