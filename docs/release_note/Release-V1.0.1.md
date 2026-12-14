# Release V1.0.1

**Date:** 2026-12-14  
**Range:** `1.0.0` → `1.0.1` (`master`)  
**Package:** `@deepseek-ai/dsh-interpss` **1.0.0 → 1.0.1**

**The eight chat tools are now also served over MCP.** A new entry point,
`interpss-mcp` (`lib/mcp.js`), speaks the Model Context Protocol on stdio from a
standalone process with its own JVM, so Claude Desktop, Cursor, another harness or
a bare pipe can drive InterPSS with no DSH running. It serves the *same* tool
definitions the DSH agent gets — the array is built by one exported factory — so
names, descriptions and JSON Schemas cannot drift. Nothing in the DSH path
changes.

## Highlights

- **`interpss-mcp` (new):** stdio MCP server, `bin` + `./mcp` export. Same 8 tools
  (`interpss_case_load`, `interpss_case_copy`, `interpss_network_info`,
  `interpss_run_aclf`, `interpss_case_summary`, `interpss_run_gvy`,
  `interpss_run_ca`, `interpss_case_optadj`), same argument schemas, same card text
  in `content` plus the canonical value in `structuredContent`
- **One definition, two surfaces:** `createChatToolDefinitions(ctx)` and
  `createJavaBridgeProvider()` are now exported from the Host half; `apply()` and
  `lib/mcp.js` both call them
- **Headless context (`lib/headless.js`):** a node:fs `fs` shim, the
  `javaBridge` provider and `sandboxPolicy.workspaceRoot` — exactly the three
  services the tool bodies read — plus a serial queue, because the bridge is
  single-threaded and `captureStdio()` touches the JVM's global stdout
- **Protocol-safe stdout:** `console.log` is redirected and the JVM boots with
  `-Dipss.log.console.threshold=off` (`IPSS_LOG_CONSOLE=off`), so log4j2 cannot
  write a frame; the file appender under `wspace/logs/` keeps every line
- **Uber-JAR discovery:** `IPSS_UBER_JAR` → highest
  `target/ipss-agent-cmd-*-uber.jar` (newest on a tie) → the old fixed name. The
  DSH plugin and the MCP server share it, so a rebuilt JAR no longer needs a
  source edit
- **`IPSS_XMX`:** sets the bridge heap (default still `8g`) — the MCP server is a
  second JVM when DSH is also running
- **Independent state, by design:** the MCP process owns its own base case and
  working copy; `onCopy` runs there leave the tab alone and vice versa. The
  workspace gate is unchanged (README first H1 `iPSS Agent`)

```json
{ "mcpServers": { "interpss": { "command": "interpss-mcp", "args": ["--workspace", "/path/to/ipss-agent"] } } }
```

## Version trail (1.0.0 → 1.0.1)

| Ver | What landed |
| --- | --- |
| **1.0.1** | Standalone stdio MCP server over the same eight tools; headless context; JAR discovery; `IPSS_XMX`; protocol-safe stdout |

## Docs & setup

- [interpss-tools.md](../interpss-tools.md) — `Current version: **1.0.1**`, a new
  *MCP server (1.0.1)* section, changelog row **1.0.1**
- [architecture.md](../architecture.md) — the MCP entry point beside the DSH path
- plugin `README.md` — *MCP server* section (launch, options, client config,
  differences, guard)
- [.agents/skills/ipss-mcp/SKILL.md](../../.agents/skills/ipss-mcp/SKILL.md) — new skill
- `InstallDSHPlugin.md` / root `README.md` pin **1.0.1**

## Verified

- Client guard: **453 checks** (was **449** at 1.0.0) — version agreement, factory
  reuse, stdout policy, headless services, package wiring
- MCP guard (`node scripts/test-interpss-mcp.mjs`): **21 checks** against a packed
  and installed tarball — handshake, 8 schemas, load → copy → ACLF on the copy,
  error results, JSON-only stdout, clean exit
- Package: `deepseek-ai-dsh-interpss-1.0.1.tgz` (kept alongside `1.0.0`, `0.9.17`,
  `0.9.16`, `0.9.0`, `0.8.41`, `0.8.24`)

## Install

```bash
dsh plugin --profile desktop add <abs path>/interpss-persistent/deepseek-ai-dsh-interpss-1.0.1.tgz
```

Host-only change: the install restarts the Host and reloads the page; the Java
JAR is untouched, so a rebuild is not required. The MCP server needs only
`node <profile>/node_modules/@deepseek-ai/dsh-interpss/lib/mcp.js --workspace <dir>`.

## Stats

- `interpss-persistent/lib/index.js` — provider and tool factories exported, JAR
  discovery, heap override
- New: `interpss-persistent/lib/mcp.js`, `interpss-persistent/lib/headless.js`,
  `scripts/test-interpss-mcp.mjs`, `.agents/skills/ipss-mcp/SKILL.md`
