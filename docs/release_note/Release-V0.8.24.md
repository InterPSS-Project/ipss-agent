# Release V0.8.24

**Date:** 2026-11-30  
**Range:** `Release-V0.8.12` → `0.8.24` (`master`)  
**Package:** `@deepseek-ai/dsh-interpss` **0.8.12 → 0.8.24**

This line builds on **0.8.12** with a full InterPSS Workspace context menu (New Folder / Add File /
Rename / Copy / Paste / Delete), a cleaner CA completion row, the ACLF **Non-Divergent Opt Algo**
label, and Host fixes so the embedded JVM actually boots with **`-Xmx8g`** and writes its RollingFile
under **`wspace/logs/ipss.agent.log`**.

## Highlights

- **Cleaner CA completion (0.8.13):** drop the `· v0.8.x` stamp and duplicate **Show CA Log** from
  the success line; the result panel still has **Show CA Log** beside **Show ACLF Log**
- **Workspace context menu (0.8.14–0.8.20):** right-click under `wspace/` for New Folder, Add File,
  Rename, Copy, Paste, Delete — Host RPCs guard real paths under `wspace` (no symlinks / overwrite /
  root delete); New Folder / Add File need a folder target (**0.8.19+**)
- **NR Config label (0.8.21):** ACLF options row **Optimize Algorithm** → **Non-Divergent Opt Algo**
  (field / saved key unchanged)
- **Bridge log in the workspace (0.8.22–0.8.23):** JVM `-Dipss.log.file=<workspace>/wspace/logs/ipss.agent.log`;
  early `networkInfo` / `summarize` still pass the session root so the first call does not miss it
- **JVM boot-order fix (0.8.24):** `ensureJvm({opts})` **before** `appendClasspath()`, so `-Xmx8g`
  and the log path are no longer silently dropped

## Version trail (0.8.13 → 0.8.24)

| Ver | What landed |
| --- | --- |
| 0.8.13 | CA completion row: no stamp / duplicate log button |
| 0.8.14 | Workspace right-click: Copy, New Folder, Paste Item + Host RPCs |
| 0.8.15 | Host: declare `createWorkspaceFolder` / `copyWorkspaceItem` (fix 404) |
| 0.8.16 | Menu + **Delete** (`deleteWorkspaceItem`) |
| 0.8.17 | Menu order / **Paste** label |
| 0.8.18 | **Add File** (`uploadWorkspaceFile`, 16 MB cap) |
| 0.8.19 | New Folder / Add File greyed on file rows |
| 0.8.20 | **Rename** (`renameWorkspaceItem`) |
| 0.8.21 | ACLF **Non-Divergent Opt Algo** label |
| 0.8.22 | RollingFile → `wspace/logs/ipss.agent.log` |
| 0.8.23 | First bridge call still uses workspace root for log path |
| **0.8.24** | Boot JVM with opts first, then append classpath |

## Host / logging

- Plugin bridge: `-Xmx8g` + `-Dipss.log.file=…/wspace/logs/ipss.agent.log` (directory created first)
- CLI `IpssCmd` keeps the relative `logs/ipss.agent.log` default
- **Restart the app** after installing 0.8.22–0.8.24 so a new JVM is created

## Docs & setup

- [dsh_plugin_user_guide.md](../user_guide/dsh_plugin_user_guide.md) — Workspace menu, log path,
  recommend **0.8.24**
- [Setup.md](../../Setup.md) — `-Dipss.log.file` / RollingFile notes for GUI vs CLI
- [interpss-tools.md](../interpss-tools.md): changelog through **0.8.24**; current version banner
  **0.8.24**
- `InstallDSHPlugin.md` / plugin README / root README pin **0.8.24**

## Verified

- Client guard: **418 checks** (was **416** at 0.8.12)
- Package: `deepseek-ai-dsh-interpss-0.8.24.tgz` (kept alongside `0.8.12`, `0.8.0`, `0.7.15`, `0.7.7`, `0.6.33`)

## Install

```bash
dsh plugin --profile desktop add <abs path>/interpss-persistent/deepseek-ai-dsh-interpss-0.8.24.tgz
```

Host changes (**0.8.15**, **0.8.22–0.8.24**): **restart the app**. Client-only Workspace menu /
CA row / NR label: hard-reload. Confirm `wspace/logs/ipss.agent.log` appears after a GUI bridge call.

## Stats

- **13 commits** since `Release-V0.8.12`
- **17 files** changed, **+1023** / **−142** lines
