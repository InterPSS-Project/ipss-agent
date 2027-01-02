---
name: ipss-mcp
description: Use when asked to expose InterPSS to another MCP client — Claude Desktop, Cursor, another harness, or a bare pipe — "connect InterPSS to Claude", "add the InterPSS MCP server", "run interpss-mcp", "why does the MCP server not start", "give my agent the InterPSS tools" — launching the standalone stdio server, writing the client config, and explaining that it owns its own bridge and working copy.
metadata:
  short-description: Run the standalone InterPSS MCP server
---

# InterPSS MCP Server

`@deepseek-ai/dsh-interpss` ships a second entry point, `interpss-mcp`
(`lib/mcp.js`), which serves the **same chat tools** over the Model Context
Protocol on stdio. It is a plain Node process with its own JVM: no DeepSeek
Harness has to be running, and the tools are the ones in
[interpss-tools.md](../../../docs/interpss-tools.md):

`interpss_case_load`, `interpss_case_copy`, `interpss_network_info`,
`interpss_run_aclf`, `interpss_case_summary`, `interpss_run_gvy`,
`interpss_run_ca`, `interpss_case_optadj`, plus the ten read-only
`ipss_onto_get_*` queries (**18 tools**, **1.2.0+**).

Do not add an `mcp__interpss__*` row to the DSH profile when the goal is the DSH
agent: it already has these tools natively. This skill is for driving InterPSS
from *another* client.

## Launch

From an installed copy (the profile install is the usual one):

```sh
node <profile>/node_modules/@deepseek-ai/dsh-interpss/lib/mcp.js \
  --workspace /path/to/ipss-agent
```

Or install the tarball and use the bin, which also puts it on `PATH`:

```sh
cd interpss-persistent && npm pack
npm install -g ./deepseek-ai-dsh-interpss-1.2.1.tgz
interpss-mcp --workspace /path/to/ipss-agent
```

| Option | Default | Meaning |
| --- | --- | --- |
| `-w, --workspace <dir>` | `cwd` | workspace root; it must contain `wspace/` (`IPSS_WORKSPACE`) |
| `--jar <path>` | highest `target/ipss-agent-cmd-*-uber.jar` | uber JAR to load (`IPSS_UBER_JAR`) |
| `--xmx <size>` | `8g` | JVM heap (`IPSS_XMX`) — lower it when DSH already has a JVM |
| `--log <file>` | — | also append diagnostics there (stderr always gets them) |
| `--version`, `--help` | — | print and exit |

## Client config

Claude Desktop (`claude_desktop_config.json`) or Cursor (`mcp.json`):

```json
{
  "mcpServers": {
    "interpss": {
      "command": "node",
      "args": [
        "/ABSOLUTE/PATH/to/node_modules/@deepseek-ai/dsh-interpss/lib/mcp.js",
        "--workspace", "/ABSOLUTE/PATH/to/ipss-agent"
      ]
    }
  }
}
```

Use absolute paths: MCP clients launch stdio servers with their own cwd and a
scrubbed environment, so neither `cwd` nor `IPSS_WORKSPACE` can be assumed.

## Requirements

1. An InterPSS workspace: `wspace/` with `data/`, and a built uber JAR
   (`./mvnw -q clean package` → `target/ipss-agent-cmd-*-uber.jar`).
2. A JDK on `JAVA_HOME` (or discoverable) — the server boots its own JVM on the
   first tool call, not at startup.
3. The workspace `README.md` first H1 is exactly `# iPSS Agent`. The server still
   starts without it, but every tool returns the activation error, exactly like
   the DSH tools.

## What differs from the DSH path

- **Its own bridge.** The process owns a separate JVM, base case and working copy.
  `interpss_case_copy` there does not affect the InterPSS tab, and vice versa.
- **No tab, no session selection.** A call resolves its case from the `case`
  argument, then the last case this server loaded, then nothing. `interpss_case_load`
  is the explicit first step; every tool still loads on demand.
- **stdout is the protocol.** Diagnostics go to stderr; the JVM's log4j2 Console
  appender is off for this process (`-Dipss.log.console.threshold=off`) and its
  file appender under `wspace/logs/` keeps every line.
- **Not implemented:** request cancellation, progress notifications, resources,
  prompts, and more than one connection per process.

## Codex Desktop adapter

The installable Codex plugin under `plugins/ipss-agent` imports the same
`createChatToolDefinitions` and `createHeadlessContext` implementation through
`lib/mcp-runtime.js`. It adds workspace activation, bounded asynchronous jobs,
report/CSV tools, and an MCP Apps result card; the standalone server above keeps
its DSH/MCP tool surface (eighteen tools since **1.2.0**). Build and install the Codex package with
`scripts/build-codex-plugin.mjs`.

## Verify

```
initialize → tools/list            # 8 tools, same names and schemas as DSH
interpss_case_load {case:"data/ieee/Ieee14Bus/ieee14.ieee"}   # 14 buses, 20 branches
interpss_case_copy
interpss_run_aclf {onCopy:true}    # converged, writes result/copied
```

The repository guard does all of that over the real transport, after packing and
installing the plugin in a temp directory:

```sh
node scripts/test-interpss-mcp.mjs
```

## Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| Client reports the server failed to start, stderr says `has no wspace/ directory` | `--workspace` points at the wrong directory; pass the repo root that contains `wspace/` |
| `no InterPSS uber JAR at "…"` | Build it (`./mvnw -q clean package`) or pass `--jar` |
| Server starts, every call returns the activation error | The workspace README's first H1 is not `# iPSS Agent` |
| First call takes seconds and the client times out | The JVM boots on the first tool call; raise the client's tool timeout or call `interpss_case_load` first |
| Tools appear but the client drops the connection | stdout was polluted; check `--log` / stderr and that no wrapper script prints to stdout |
| Out of memory with DSH also running | Two JVMs; start the MCP server with `--xmx 4g` |
