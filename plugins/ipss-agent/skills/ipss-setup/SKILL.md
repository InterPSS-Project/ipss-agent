---
name: ipss-setup
description: Use when installing, configuring, activating, or troubleshooting the InterPSS Agent Codex Desktop plugin, its embedded JVM, bundled Uber JAR, Java runtime, java-bridge native module, MCP connection, workspace lock, or result card.
metadata:
  short-description: Set up and verify InterPSS Agent in Codex
---

# InterPSS Agent Setup

Activate the plugin before running any simulation.

1. Confirm the `interpss` MCP server exposes `interpss_status`,
   `interpss_case_load`, `interpss_run_aclf`, `interpss_job_status`,
   `interpss_read_rows`, and `interpss_generate_report`.
2. Call:

   ```text
   interpss_status({ "workspaceRoot": "/absolute/path/to/ipss-agent" })
   ```

   The root must contain `wspace/` and `config/`; its README first H1 must be
   exactly `# iPSS Agent`. The process locks to this root after activation.
   Start a new chat before working in another repository.
3. Confirm Node.js 22 or newer and JDK 21:

   ```bash
   node --version
   java -version
   ```

4. Load and solve the IEEE 14 smoke test:

   ```text
   interpss_case_load({ "case": "data/ieee/Ieee14Bus/ieee14.ieee" })
   interpss_run_aclf()
   ```

   A long call may return a `jobId`. Poll
   `interpss_job_status({ "jobId": "...", "waitSeconds": 30 })`.

Troubleshooting:

| Error | Recovery |
| --- | --- |
| `WORKSPACE_NOT_ACTIVATED` | Call `interpss_status` with the absolute repository root. |
| `WORKSPACE_LOCKED` | Start a new Codex chat for the other workspace. |
| `WORKSPACE_INACTIVE` | Correct the first `# ` heading in the workspace README. |
| `RUNTIME_JAR_MISSING` | Reinstall the packaged plugin or run `scripts/build-codex-plugin.mjs`. |
| `RUNTIME_JAR_CHECKSUM` | Rebuild the plugin; the bundled JAR was modified. |
| `JAVA_BRIDGE_UNAVAILABLE` | Reinstall a package containing the current OS/CPU native module. |
| `JAVA_NOT_FOUND` | Install JDK 21 or set `JAVA_HOME`. |
| `JAVA_VERSION_UNSUPPORTED` | Select JDK 21 and start a new chat. |

The default heap is 8 GB. Set `IPSS_XMX=12g` or lower it for constrained hosts.
The bundled JAR is authoritative; developers may set `IPSS_UBER_JAR` to test a
new workspace build.
