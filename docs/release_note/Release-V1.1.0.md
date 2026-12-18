# Release V1.1.0

**Date:** 2026-12-16  
**Range:** `1.0.1` → `1.1.0` (`master`)  
**Packages:** `@deepseek-ai/dsh-interpss` **1.0.1 → 1.1.0**; Codex `@interpss/codex-ipss-agent` / `plugin.json` **1.0.1 → 1.1.0**

**Codex Desktop plugin on the same MCP surface.** The eight chat tools remain
served by the standalone `interpss-mcp` entry (and by the DSH Host). This release
adds an installable Codex Desktop plugin that reuses that MCP runtime, ships
interactive MCP Apps result cards, and keeps DSH and Codex skill trees separate.

## Highlights

- **Codex Desktop plugin (`plugins/ipss-agent`):** marketplace install, workspace
  activation (`$ipss-setup`), shared MCP runtime, sortable result tables, and
  report actions through an MCP Apps card
- **Separate skill trees:** canonical DSH skills under `.agents/skills/` and
  Codex plugin skills under `plugins/ipss-agent/skills/`, kept in sync by the
  skill synchronization script
- **Result UX:** formatted numeric columns in result tables; auto-open for
  generated reports in Codex
- **Docs:** Codex Desktop plugin guide and user guide; install and version pins
  updated for **1.1.0**

## Version trail (1.0.1 → 1.1.0)

| Ver | What landed |
| --- | --- |
| **1.1.0** | Codex Desktop plugin + shared MCP runtime; separate DSH/Codex skill trees; result-table formatting; docs and install pins |

## Docs & setup

- [interpss-tools.md](../interpss-tools.md) — `Current version: **1.1.0**`, changelog row **1.1.0**
- [codex-desktop-plugin.md](../codex/codex-desktop-plugin.md) / [codex_plugin_user_guide.md](../codex/user_guide/codex_plugin_user_guide.md)
- `InstallDSHPlugin.md` / root `README.md` pin **1.1.0**

## Verified

- Client guard: version agreement check expects **1.1.0**
- MCP guard (`node scripts/test-interpss-mcp.mjs`): installed package version **1.1.0**
- Codex plugin tests: `plugins/ipss-agent/tests/plugin.test.mjs` expects manifest **1.1.0**
- Package: `deepseek-ai-dsh-interpss-1.1.0.tgz` (kept alongside `1.0.0`, `0.9.17`, …; `1.0.1` MCP line has a release note but no retained DSH tarball)
- Codex archive: `dist/interpss-agent-codex-1.1.0.tgz` (from `node scripts/build-codex-plugin.mjs`)

## Install

```bash
dsh plugin --profile desktop add <abs path>/interpss-persistent/deepseek-ai-dsh-interpss-1.1.0.tgz
```

```bash
node scripts/build-codex-plugin.mjs
codex plugin marketplace add .
codex plugin add interpss-agent@interpss-workspace
```

The Java uber JAR remains `ipss-agent-cmd-1.0.0-uber.jar` (discovered by highest
versioned `target/ipss-agent-cmd-*-uber.jar`); a rebuild is not required for the
plugin version bump alone.
