# Release V1.2.1

**Date:** 2027-01-02  
**Range:** `1.2.0` → `1.2.1` (`dsh-dev` branch)  
**Packages:** `@deepseek-ai/dsh-interpss` **1.2.0 → 1.2.1**; Codex plugin `@interpss/codex-ipss-agent` / `plugin.json` **1.2.0 → 1.2.1**

**OptAdj defaults and config-backed results, plus ontology contract v6.** The N-1 and combined
OptAdj scan defaults move to 80 %, the OptAdj result query follows the working-copy result pair and
reads its run settings from the case config, and the Ontology tab gains live-network entity-ID search
with the sensitivity type renamed to `PTDF`.

## Highlights

- **OptAdj scan default 80 %:** N-1 and combined modes use `DEFAULT_SCAN_CA_N1 = 80.0` when
  `scanLoadingThreshold` is unset (basecase stays 50 %) — Java `OptAdjRunConfig`, the Host's
  `OPTADJ_SCAN_DEFAULTS`, both skill copies and the guides agree
- **OptAdj result query:** `ipss_onto_get_optadj_result` prefers the copy pair
  (`result/copied/<stem>_copy_DF_optadj_gen.csv` / `_branch.csv`), falls back to the base pair, and
  reads `optAdjType`, `scanThresholdPct` and `enforceThresholdPct` from the case's
  `config/opt_adj_run.json` when present (otherwise `unknown`)
- **Case config:** `optAdjType` can be recorded in `config/opt_adj_run.json` (the Texas2K sample
  sets `genAdjBoth`); the Host honors it when the tool argument omits the mode
- **Ontology contract v6:** sensitivity type `BRANCH_FLOW` is renamed to `PTDF`; the Ontology tab
  gains a live-network entity-ID picker, backed by a new `ontologyEntityIds` Host RPC with a Groovy
  fallback and a round-robin page across entity types
- **Docs:** instructions for running the DSH plugin with a local LLM added to the README

## Version trail (1.2.0 → 1.2.1)

| Ver | What landed |
| --- | --- |
| **1.2.1** | OptAdj scan default 80 %; copy-first OptAdj result tables and `config/opt_adj_run.json` settings; `optAdjType` in the case config; ontology contract v6 (`PTDF`, entity-ID search); local-LLM docs |

## Docs & setup

- [interpss-tools.md](../interpss-tools.md) — `Current version: **1.2.1**`, changelog row **1.2.1**
- [codex-desktop-plugin.md](../codex/codex-desktop-plugin.md) / [codex_plugin_user_guide.md](../codex/user_guide/codex_plugin_user_guide.md) — artifact **1.2.1**
- `InstallDSHPlugin.md`, root `README.md`, [dsh_plugin_user_guide.md](../user_guide/dsh_plugin_user_guide.md) point at **1.2.1**

## Verified

- Client guard: **481 checks** green (version agreement, OptAdj defaults, copy-first result query, ontology tab)
- MCP guard (`node scripts/test-interpss-mcp.mjs`): all checks passed — 18 tools, contract v6
- DSH package: `deepseek-ai-dsh-interpss-1.2.1.tgz`
- Codex archive: `dist/interpss-agent-codex-1.2.1.tgz` (from `node scripts/build-codex-plugin.mjs`),
  integration tests passed

## Install

```bash
dsh plugin --profile desktop add <abs path>/interpss-persistent/deepseek-ai-dsh-interpss-1.2.1.tgz
```

```bash
node scripts/build-codex-plugin.mjs
codex plugin marketplace add .
codex plugin add interpss-agent@interpss-workspace
```

The Java uber JAR remains `target/ipss-agent-cmd-1.0.0-uber.jar`; restart the app once if the
running JVM predates the latest JAR.
