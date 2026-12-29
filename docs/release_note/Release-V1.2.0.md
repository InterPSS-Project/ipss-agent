# Release V1.2.0

**Date:** 2026-12-29  
**Range:** `1.1.1` → `1.2.0` (`ontology` branch)  
**Packages:** `@deepseek-ai/dsh-interpss` **1.1.1 → 1.2.0**; Codex plugin `@interpss/codex-ipss-agent` / `plugin.json` **1.1.1 → 1.2.0**

**Ontology expansion and copy-consistent results.** The Open Ontology work reached Phase 4:
vocabulary v2 (27 concepts), the eleven-process catalogue, and three process queries joined the
seven network/result queries; the ten read-only tools use the `ipss_onto_get_*` prefix. OptAdj now
always runs on the working copy, and the context queries read the copy's CA table first.

## Highlights

- **Vocabulary v2 + process catalogue:** 27 concepts (10 network/result + 17 process) and the
  11-process catalogue served by `lib/ontology-vocabulary.js` / `lib/ontology-processes.js`
  (generated from `docs/ontology/` by `scripts/sync-ontology-assets.mjs`)
- **Ten read-only ontology queries** under `ipss_onto_get_*`:
  `network_entity`, `neighborhood`, `contingency_context`, `voltage_context`, `sensitivity`,
  `redispatch_context`, `substation`, `study_context`, `aclf_context`, `optadj_result`
  - `network_entity` and `neighborhood` require `entityType`
  - contract version pinned at **5**: `cgsfThreshold` on contingency context,
    `highCgsfGenerators` + CGSF sensitivity on redispatch context, `studyContext`/`aclFContext`/
    `optAdjResult` evidence queries
- **OptAdj always on the working copy:** `ipss_onto_get_*`/tool calls write
  `<stem>_copy_DF_optadj_*.csv` under `result/copied`; `onCopy` stays accepted for compatibility
  (always true) and `reload` is refused
- **OptAdj scan default:** N-1 and combined modes scan at **80 %** when
  `scanLoadingThreshold` is unset (basecase stays 50 %); the `OptAdjRunConfig` and Host defaults,
  skill, guides and ontology schema agree
- **Contingency context consistency:** contingency/redispatch context prefer
  `result/copied/<stem>_copy_DF_contingency.csv`, falling back to the base `result/` CA table when
  the copy has none; `resultDir`/`stem` name the table read, `mayBeStale` comes from the sidecar
  fingerprint
- **Ontology tab:** vocabulary browser, query console and Processes catalogue; Concepts/Processes
  on the left, Query on the right; the right-hand panels hidden by default and collapsible; query
  labels shorten enums to `enum`
- **InterPSS Workspace fixes:** the sidebar lists `wspace` through the new `WorkspaceLocation`
  list API and opens files with absolute resource addresses (no more `loading…` or relative-path
  read failures)
- **Docs:** [interpss-tools.md](../interpss-tools.md), [QUERY_CONTRACT.md](../ontology/QUERY_CONTRACT.md),
  [VOCABULARY.md](../ontology/VOCABULARY.md), [ontology_impl_plan.md](../ontology/ontology_impl_plan.md),
  plugin READMEs, install and user guides pinned to **1.2.0**

## Version trail (1.1.1 → 1.2.0)

| Ver | What landed |
| --- | --- |
| **1.2.0** | Phase 4 vocabulary v2 + process catalogue; ten `ipss_onto_get_*` queries; entityType lookups; contract v5 CGSF; OptAdj always on the copy; copy-first CA context; Ontology tab panels; Workspace listing/absolute file addresses |

## Docs & setup

- [interpss-tools.md](../interpss-tools.md) — `Current version: **1.2.0**`, changelog row **1.2.0**
- [codex-desktop-plugin.md](../codex/codex-desktop-plugin.md) / [codex_plugin_user_guide.md](../codex/user_guide/codex_plugin_user_guide.md) — artifact **1.2.0**
- `InstallDSHPlugin.md`, root `README.md`, [dsh_plugin_user_guide.md](../user_guide/dsh_plugin_user_guide.md) point at **1.2.0**

## Verified

- Client guard: **475 checks** green (version agreement, ontology tab/copy/OptAdj/CA fallback pins)
- MCP guard (`node scripts/test-interpss-mcp.mjs`): all checks passed — 18 tools, contract v5,
  CGSF queries, copy-first CA fallback
- DSH package: `deepseek-ai-dsh-interpss-1.2.0.tgz`, installed in the desktop profile
- Codex archive: `dist/interpss-agent-codex-1.2.0.tgz` (from `node scripts/build-codex-plugin.mjs`),
  integration tests passed

## Install

```bash
dsh plugin --profile desktop add <abs path>/interpss-persistent/deepseek-ai-dsh-interpss-1.2.0.tgz
```

```bash
node scripts/build-codex-plugin.mjs
codex plugin marketplace add .
codex plugin add interpss-agent@interpss-workspace
```

The Java uber JAR remains `target/ipss-agent-cmd-1.0.0-uber.jar` (rebuilt with the CGSF/query
changes); restart the app once if the running JVM predates the latest JAR.
