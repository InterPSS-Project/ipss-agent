---
name: InterPSS MCP Layer
overview: Wrap the eight InterPSS chat tools in a standalone stdio MCP server (interpss-mcp) that reuses the Host tool definitions and javaBridge provider, with a DSH-free headless context, so Claude Desktop / Cursor / another harness can drive InterPSS with no DSH running. Shipped as plugin 1.0.1.
todos:
  - id: core-refactor
    content: Export createChatToolDefinitions / createJavaBridgeProvider / resolveUberJar from lib/index.js; add IPSS_XMX and log4j console switch
    status: completed
  - id: headless-context
    content: Add lib/headless.js with the fs shim, javaBridge, sandboxPolicy and a serial queue
    status: completed
  - id: mcp-entry
    content: Add lib/mcp.js (stdio MCP server, CLI, argument validation, tool dispatch) and the interpss-mcp bin
    status: completed
  - id: packaging
    content: package.json bin / ./mcp export / files entries / @modelcontextprotocol/server dependency; version 1.0.1
    status: completed
  - id: tests
    content: Add scripts/test-interpss-mcp.mjs (pack + install + handshake + round trip) and extend the client guard pins
    status: completed
  - id: docs-skill
    content: README MCP section, interpss-tools MCP section + changelog row, architecture diagram, Release-V1.0.1, ipss-mcp skill
    status: completed
isProject: false
---

# Standalone MCP server for the InterPSS chat tools

## Status

**Shipped in `@deepseek-ai/dsh-interpss` 1.0.1** (2026-12-14). This document is the
approved plan, kept as the design record; the outcome and the divergences from it are
in [Release-V1.0.1.md](../release_note/Release-V1.0.1.md).

Verification at release: client guard **453 checks**, new MCP guard **21 checks**;
installed tarball smoke-tested from the profile copy and from DSH itself.

## Goal

Ship a second entry point in the existing package — `interpss-mcp` — that speaks MCP
over stdio and exposes the **same 8 tools, verbatim** (`interpss_case_load`,
`interpss_case_copy`, `interpss_network_info`, `interpss_run_aclf`,
`interpss_case_summary`, `interpss_run_gvy`, `interpss_run_ca`,
`interpss_case_optadj`), with its own JVM and its own `aclfNetBase` /
`aclfNetCopy`. It runs with no DSH process.

Success criteria:

- `tools/list` returns 8 tools whose `name`, `description` and `inputSchema` are
  identical to the DSH chat-tool definitions (one source, no re-typed schemas).
- `tools/call` runs the real handler and returns the same canonical value plus the
  same rendered text the DSH card shows.
- Nothing but JSON-RPC frames on stdout; all logging goes to stderr / the diag file.
- The DSH plugin's own behaviour is unchanged: the client guard stays green, the 8
  native tools still register, and no `mcp__interpss__*` duplicates appear in the
  desktop profile.
- The packed tarball actually contains the new files (a `files` bug would otherwise
  ship a server that cannot start).

## Architecture

One package, two front ends, one implementation:

```mermaid
flowchart LR
  MCP["MCP client (stdio)"] --> Entry["lib/mcp.js"]
  DSH["DSH GUI (Cordis)"] --> Host["lib/index.js apply()"]
  Entry --> Headless["lib/headless.js<br/>fs shim · javaBridge · queue"]
  Entry --> Factory["createChatToolDefinitions(ctx)"]
  Host --> Factory
  Headless --> Bridge["javaBridge provider"]
  Host --> Bridge
  Bridge --> JVM["IpssAgentBridge (uber JAR)"]
```

```
lib/index.js      Host plugin (Cordis) — unchanged behaviour, now also exports
                  createJavaBridgeProvider() and createChatToolDefinitions(ctx)
lib/headless.js   NEW: the DSH-free context (fs shim, javaBridge, sandboxPolicy)
lib/mcp.js        NEW: MCP stdio server + CLI (bin: interpss-mcp)
```

`lib/mcp.js` imports `./index.js` only for the two factories; it never touches
Cordis. `@deepseek-ai/dsh-typert-protocol` is already a declared dependency, so the
import resolves in a standalone install.

The MCP process owns a **separate** bridge. That is the accepted cost of choosing
standalone: `interpss_case_copy` / `applyAndSolve` state in the MCP server is
independent of the InterPSS tab, and two JVMs can exist (both heaps are lazy).

## Changes by subsystem

### 1. `lib/index.js` (no behaviour change)

- **JAR discovery.** `resolveUberJar(root)`: `IPSS_UBER_JAR` → highest-versioned
  `<root>/target/ipss-agent-cmd-*-uber.jar` (newest mtime on a version tie) → the
  legacy fixed name. Replaces the hard-coded
  `jb.appendClasspath([root + '/target/ipss-agent-cmd-1.0.0-uber.jar'])`.
- **Heap override.** `-Xmx8g` becomes `-Xmx` + (`IPSS_XMX` || `8g`).
- **Provider factory.** The `ctx.provide('javaBridge', { … })` object literal moved
  unchanged into module-scope `createJavaBridgeProvider()`; `apply` provides its
  result.
- **Tool factory.** `export function createChatToolDefinitions(ctx)` returns the 8
  definitions; `apply` and `lib/mcp.js` both call it, so the MCP list cannot drift.
- **Console switch.** `IPSS_LOG_CONSOLE=off` adds
  `-Dipss.log.console.threshold=off` to the JVM options (see `config/log4j2.xml`).
- `rootFor(absCase)` moved to module scope because the provider (now a factory)
  reaches it.

### 2. `lib/headless.js` (new)

`createHeadlessContext({ root })` returns the ctx-like object the tool factories
expect, providing only what the tools actually touch (`fs`, `javaBridge`,
`sandboxPolicy`; `shell` / `subprocess` / `sessions` / `agents` are absent — the
tools have no shell path):

| ctx name | implementation |
|---|---|
| `fs.resolve(p)` | `path.resolve(p)` |
| `fs.readText(p)` | `readFile(p,'utf8')` |
| `fs.writeText(p,t)` | `mkdir -p` parent, then `writeFile` |
| `fs.stat(p)` | `{ size, mtimeMs, isFile, isDirectory }`, **`undefined` on ENOENT** |
| `fs.listDir(p)` | `[{ name, type:'file'\|'directory', target: <abs> }]`, throws on missing |
| `fs.processPath(p)` | `p` |
| `javaBridge` | `createJavaBridgeProvider()` |
| `sandboxPolicy` | `{ workspaceRoot: root }` — the only root `resolveWorkspaceRoot` reaches |

`createSerialQueue()` is required, not cosmetic: the bridge is single-threaded
state and `captureStdio()` redirects the JVM's global stdout, so two concurrent
tool calls would cross both their state and their output.

### 3. `lib/mcp.js` (new, `#!/usr/bin/env node`)

CLI: `interpss-mcp [--workspace <dir>] [--jar <path>] [--xmx <size>] [--log <file>] [--version] [--help]`,
env fallbacks `IPSS_WORKSPACE`, `IPSS_UBER_JAR`, `IPSS_XMX`.

Fail fast (stderr, exit 2) when the workspace has no `wspace/` or no uber JAR can be
found — an MCP client surfaces a startup failure better than a server whose every
call fails. The JVM is **not** booted at startup: `tools/list` answers instantly and
`ensureBridge` stays lazy.

Protocol (`@modelcontextprotocol/server` pinned to `2.2.0`, the core revision DSH's
own client uses; `serveStdio` + low-level `Server`):

```js
const server = new Server({ name: 'interpss', version: PKG_VERSION }, {
  capabilities: { tools: {} },
  instructions: '…this server owns its own bridge; there is no InterPSS tab here…',
})
server.setRequestHandler('tools/list', …)   // { tools }
server.setRequestHandler('tools/call', …)   // CallToolResult
serveStdio(() => server)
```

- `tools/list`: `{ name, description, inputSchema: definition.parameters,
  annotations: { readOnlyHint } }`. `parameters` is already a raw JSON Schema, which
  is what MCP wants — no zod conversion.
- `tools/call`: unknown tool → `isError`; `checkArguments` (required keys,
  `additionalProperties:false`, top-level type/enum) → `isError`; dispatch through
  the queue with `{ agent: { id: 'mcp' } }`; render with
  `definition.output.render`, attach `structuredContent` for objects, `isError: true`
  when `value.ok === false`.
- stdout purity: `console.log = console.error`, log4j2 Console appender off, JVM
  chatter already intercepted by `captureStdio()`.
- `SIGINT` / `SIGTERM` close the transport; stdin `end` exits.
- Not supported, documented: cancellation, progress notifications, resources,
  prompts.

### 4. `package.json`

- `"version": "1.0.1"`
- `"bin": { "interpss-mcp": "./lib/mcp.js" }`
- `"exports"` += `"./mcp": "./lib/mcp.js"`
- `"dependencies"` += `"@modelcontextprotocol/server": "2.2.0"` (exact; same protocol
  era as DSH's client, no pnpm release-age risk)
- `"files"` += `"lib/mcp.js"`, `"lib/headless.js"` — without this the tarball ships a
  plugin with no server.

### 5. Docs and skills

- `interpss-persistent/README.md`: `## MCP server` section — launch line, client
  `mcpServers` JSON, workspace requirements, own-bridge caveat.
- `docs/interpss-tools.md`: `Current version: 1.0.1`, a `## MCP server (1.0.1)`
  section, changelog row.
- `docs/architecture.md`: the MCP entry point beside the DSH path.
- `.agents/skills/ipss-mcp/SKILL.md`: when to use it, launch, config, troubleshooting;
  synced with `SYNC_DSH_SKILLS=1 scripts/sync_ipss_skills.sh`.

## Edge cases and failure modes

- **Missing/renamed JAR** → exit 2 at startup naming the glob and `--jar`.
- **Workspace without `wspace/`** → exit 2. A workspace whose README first H1 is not
  `iPSS Agent` still starts; every tool returns the existing activation error.
- **Two JVMs** → documented; `IPSS_XMX` / `--xmx` lowers the second.
- **Concurrent calls** → serialized; a slow ACLF blocks later calls.
- **Cancellation** → ignored (Java calls cannot be interrupted).
- **Case state** → constant `agent.id = 'mcp'`, so resolution behaves like one fresh
  DSH session: explicit `case` → last loaded → none.
- **Writes** → no DSH sandbox in the MCP process; it writes where the handlers
  already write (`<root>/wspace/.../result/`).

## Tests and verification

`scripts/test-interpss-mcp.mjs` (self-contained):

1. `npm pack` into a temp dir, `npm install <tgz> --prefix <tmp>`, assert
   `lib/mcp.js` / `lib/headless.js` / the bin are present (validates `files`).
2. Spawn the server over pipes; hand-rolled JSON-RPC client: `initialize`
   (`protocolVersion: '2025-06-18'`), `notifications/initialized`, `tools/list`.
3. Assert the 8 names in order, schemas, `onCopy` / `optAdjType` enum; every stdout
   line parses as JSON-RPC.
4. Round trip on the working copy (never the base `result/`): load IEEE 14 → copy →
   `run_aclf {onCopy:true}` → `result/copied` → `network_info`.
5. Failure paths: unknown tool, unknown argument, server survives; clean exit on
   stdin close.

Client guard additions (`scripts/test-interpss-client.mjs`): the factory reuse, the
stdout policy, the headless services, the package wiring; the jar-classpath pin and
the version-agreement pin move to 1.0.1.

Verification sequence: client guard → MCP guard → `npm pack` → `plugin_manager
install_bundle` → reload the page → GUI smoke test of the native tools → run the
server from the profile install once.

## Assumptions

- The InterPSS workspace is this repo layout (`wspace/` + `target/*-uber.jar`); a
  released server still needs a built uber JAR.
- Node ≥ 20 for the standalone process (java-bridge 2.8.1 ships N-API prebuilds, so
  an ordinary Node works, not just Electron's).
- The MCP server is intentionally **not** registered with DSH's own `dsh-mcp-client`:
  the profile keeps the 8 native tools, no `mcp__interpss__*` duplicates.
- Transport is stdio only.

## Out of scope

- Streamable HTTP transport, authentication, and a remote deployment.
- Request cancellation, progress notifications, MCP resources / prompts.
- Registering the server in the DSH profile, or replacing the native tools with it.
- Shipping the uber JAR with the npm package.
