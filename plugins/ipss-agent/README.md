# InterPSS Agent for Codex Desktop

This package exposes the existing InterPSS MCP simulation tools to Codex
Desktop, adds workspace activation and bounded asynchronous jobs, and renders an
interactive MCP Apps result card with result tables and ACLF/NERC report actions.

## Requirements

- Codex Desktop with local stdio MCP and MCP Apps support
- Node.js 22 or newer
- JDK 21
- An `ipss-agent` workspace containing `wspace/`, `config/`, and a README whose
  first H1 is exactly `# iPSS Agent`

## Activate

Start a new chat and run `$ipss-setup`, then activate the current repository:

```text
interpss_status({ "workspaceRoot": "/absolute/path/to/ipss-agent" })
```

The MCP process locks to that workspace. Use a new chat for another repository.

## Runtime

The packaged plugin carries its Uber JAR and all supported `java-bridge` native
modules. `IPSS_XMX` changes the default 8 GB heap. `IPSS_UBER_JAR` is available
for development builds.

Long operations return a `jobId` after 45 seconds. Poll
`interpss_job_status` until `completed` or `failed`.

The repository-level build and installation guide is
[`docs/codex-desktop-plugin.md`](../../docs/codex-desktop-plugin.md).
