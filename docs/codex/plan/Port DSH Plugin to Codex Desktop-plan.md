# Port InterPSS DSH Plugin to Codex Desktop 1.0.1

## Summary

Build a clean, chat-first Codex Desktop plugin in this repository on top of the existing 1.0.1 InterPSS MCP implementation. Preserve the standalone `interpss-mcp` server and DSH plugin, add Codex-specific activation, a serialized JVM runtime, hybrid long-running operations, Codex-tailored skills, and interactive MCP Apps result cards. Do not recreate the DSH InterPSS or Diagram tabs.

## Core and Runtime

- Refactor `interpss-persistent/lib/mcp.js` into a reusable MCP factory plus a thin standalone CLI entry. The factory must own tool definitions, argument validation, result rendering, headless filesystem/JVM context, and serialization; the DSH plugin and standalone MCP continue using the same tool bodies.
- Create `plugins/ipss-agent` as a portable Codex plugin that imports this shared factory. Its simulation adapter must not duplicate ACLF, CA, OptAdj, Groovy, reporting, or bridge logic.
- Add `interpss_status({workspaceRoot})` as the activation operation. Validate `wspace/`, `config/`, and the exact `# iPSS Agent` README heading, then lock the server process to that root. Different roots fail with `WORKSPACE_LOCKED`; tools invoked before activation fail with `WORKSPACE_NOT_ACTIVATED`.
- Start one lazy JVM per plugin process. Use the bundled JAR and checksum from `${PLUGIN_ROOT}/runtime`, with `IPSS_UBER_JAR` retained as a development override. Keep `-Xmx8g` by default and `IPSS_XMX` as the override.
- Serialize JVM operations. Route case load, ACLF, CA, OptAdj, Groovy execution, and report generation through a FIFO job queue. Each call waits up to 45 seconds, returns the completed result when available, or returns `{ok: true, jobId, status, stage}`. Add `interpss_job_status` for polling. Job state remains process-local; diagnostics are written under `wspace/logs/ipss/`.
- Keep CSV reads, status checks, topology queries, and other non-JVM operations immediate. Do not implement request cancellation or cross-process job resumption.

## Public Interfaces and UI

- Preserve the canonical eight input schemas and names: `interpss_case_load`, `interpss_case_copy`, `interpss_network_info`, `interpss_run_aclf`, `interpss_case_summary`, `interpss_run_gvy`, `interpss_run_ca`, and `interpss_case_optadj`.
- Add four Codex tools:
  - `interpss_status({workspaceRoot})`: activation, root, JAR, JDK, bridge, and active-case status.
  - `interpss_job_status({jobId, waitSeconds?})`: bounded polling with a default of 10 and maximum of 45 seconds.
  - `interpss_generate_report({case?, reportType?: "aclf"|"nerc", displayName?})`: generate the standard Markdown report using existing report resolution.
  - `interpss_read_rows({path, start?, limit?, sortColumn?, sortDesc?})`: bounded 100-row pages by default, maximum 500, restricted to recognized `_DF_*` result CSVs beneath `wspace/data`.
- Attach one MCP Apps resource, `ui://interpss/result.html`, to simulation and job results. Provide the same concise text fallback when inline UI is unavailable.
- Make the card interactive via `tools/call`: Bus, Branch, Gen, Load, Contingency, and OptAdj tables; whole-file sorting; 100-row paging; running/completed/failed job state; and ACLF/NERC report actions. A completed report exposes a `Send to Codex` action through `ui/message` so the agent can open the workspace-relative Markdown file in Codex’s native file surface.
- Keep table selection, current sort, and expanded-scope state inside the UI instance. All authoritative result data remains on the MCP server.
- Create Codex-specific skill copies rather than modifying canonical DSH skills. Update setup, case, simulation, diagnosis, report, and diagram skills to use activation, direct-or-job results, native Codex file tools, and no DSH tab-selection assumptions.
- Use these documented platform contracts: [portable plugin structure](https://developers.openai.com/plugins/build/plugins.md) and [MCP Apps UI](https://developers.openai.com/plugins/build/chatgpt-ui.md).

## Build and Release

- Add portable `plugin.json` and `mcp.json`, with the server launched as `node ${PLUGIN_ROOT}/server/index.mjs`; set the plugin and server version to `1.0.1`.
- Build the Maven Uber JAR, copy it and its SHA-256 checksum into the plugin, install pinned Node dependencies, and include `java-bridge` native packages for macOS arm64/x64, Windows x64, and Linux arm64/x64.
- Keep binaries and dependencies out of Git. `scripts/build-codex-plugin.mjs` will produce the ready-to-install plugin folder and `dist/interpss-agent-codex-1.0.1.tgz`.
- Add a repository marketplace entry at `.agents/plugins/marketplace.json` pointing to the built plugin.
- Add CI for macOS arm64/x64, Windows x64, Linux arm64/x64, and generated package validation. Do not claim Windows arm64 or Linux musl support in this release.
- Document Node.js 22+, JDK 21, the first-chat `$ipss-setup` activation step, heap override, bundled-JAR behavior, and the requirement to start a new chat for another workspace.

## Test Plan

- Verify the standalone MCP still advertises exactly the original eight tools with unchanged schemas and passes its packed-install, stdout-cleanliness, load, copy, ACLF, and network-info tests.
- Verify DSH Maven tests and the existing DSH client guard remain unchanged.
- Test activation success, inactive workspace rejection, locked-root rejection, path traversal, symlink escape, missing/invalid JAR checksum, missing Java, unsupported Java, and bridge startup failure.
- Test direct completion and queued completion for case load, ACLF, CA, OptAdj, Groovy, and report operations, including polling and persisted diagnostics.
- Run IEEE 14 load → ACLF → table paging/sorting → report; working-copy ACLF isolation; IEEE 14 CA → contingency table → NERC report; IEEE 39 OptAdj; and IEEE/PSS/E/BPA case smoke tests.
- Test the MCP Apps message flow for table paging, sorting, report generation, and the `Send to Codex` action, with text fallback assertions.
- Pack and install the generated 1.0.1 archive in a clean temporary directory, verify the manifest, resource, tools, bundled JAR, native module, and IEEE 14 ACLF round trip, then repeat the runtime smoke test on every supported CI platform.

## Assumptions

- The DSH plugin and standalone `interpss-mcp` remain supported and behaviorally compatible.
- Codex provides local stdio MCP, plugin marketplace, and MCP Apps support.
- Workspace activation is intentionally process-scoped; changing repositories requires a new chat.
- Reports and diagrams use Codex-native files and tools rather than recreating DSH tabs.
- The bundled runtime is authoritative; development overrides must explicitly set `IPSS_UBER_JAR`.
