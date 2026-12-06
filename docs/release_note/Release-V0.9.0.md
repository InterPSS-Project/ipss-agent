# Release V0.9.0

**Date:** 2026-12-06  
**Range:** `Release-V0.8.24` → `0.9.0` (`master`)  
**Package:** `@deepseek-ai/dsh-interpss` **0.8.24 → 0.9.0**

This milestone names the **working-copy + OptAdj apply-and-solve** line that landed through
**0.8.47**. Chat what-ifs can deep-copy the held case (`interpss_case_copy`), run ACLF / Groovy /
OptAdj with `onCopy: true` into `result/copied/`, optionally apply `adjP` and re-solve, and the
Diagram tab can annotate either **Basecase** or **CopiedCase** results. **0.9.0** itself is a
version bump over **0.8.47** (no further Host/client/Java change).

## Highlights

- **Working copy (0.8.30–0.8.36):** `interpss_case_copy` deep-copies the held base; ACLF / Groovy
  gain `onCopy` — copy results under `result/copied/<stem>_copy_*`; default ACLF stays on the base
  and leaves the copy intact
- **Diagram result source (0.8.37–0.8.42):** **Basecase** / **CopiedCase** dropdown; CopiedCase
  enabled only when this case’s `<stem>_copy_network_info.txt` exists under `result/copied`
- **Bus tooltip polish (0.8.27–0.8.29):** `Gen (pu)` / `Load (pu)` as complex; GenCode/LoadCode +
  counts; no Gen/Load ID lines
- **Workspace / preview:** show case `scripts/` (**0.8.25**); mkdir parent when saving options into
  a case without `config/` (**0.8.26**); file-preview **ToTop** / **ToEnd** (**0.8.43–0.8.45**)
- **OptAdj on copy + apply (0.8.46–0.8.47):** `onCopy` redispatches the copy into `result/copied`;
  `applyAndSolve` writes `genP + adjP` and solves ACLF on that net; every `onCopy` OptAdj needs a
  fresh preceding `interpss_case_copy`
- **0.9.0:** milestone bump; skill texts (`$ipss-adj-optgenp`, load-Q adjust) re-synced

## Version trail (0.8.25 → 0.9.0)

| Ver | What landed |
| --- | --- |
| 0.8.25 | Workspace lists case `scripts/` (still hides `script` / `template`) |
| 0.8.26 | Creating `config/` when saving options into a bare case folder |
| 0.8.27–0.8.29 | Bus tooltip Gen/Load (pu) + detail balance |
| 0.8.30 | `interpss_case_copy` working-copy slot |
| 0.8.31 | Network info / `_network_info.txt` shows case name |
| 0.8.32–0.8.36 | `interpss_run_aclf` / `interpss_run_gvy` `onCopy`; base default; copy kept after base ACLF |
| 0.8.37–0.8.42 | Diagram Basecase / CopiedCase; path `result/copied`; per-case copy gate |
| 0.8.43–0.8.45 | File-preview ToTop / ToEnd (icons; ToEnd loads all pages) |
| 0.8.46 | OptAdj `onCopy` → `result/copied` |
| 0.8.47 | OptAdj `applyAndSolve` (apply `adjP` + ACLF) |
| **0.9.0** | Milestone bump over 0.8.47; skill/doc sync |

## Chat / bridge

| Tool | Notes |
| --- | --- |
| `interpss_case_copy` | Deep-copy held base; call again to refresh; cleared by load / `reload` |
| `interpss_run_aclf` | Default base; `{ onCopy: true }` → `result/copied/<stem>_copy_*` |
| `interpss_run_gvy` | `{ onCopy: true }`; refuse `reload` + `onCopy` |
| `interpss_case_optadj` | Default base; `{ onCopy, applyAndSolve }`; copy OptAdj needs prior `case_copy` |

## Diagram

- Result-source select beside zoom: **Basecase** (`result/`) vs **CopiedCase** (`result/copied/`)
- CopiedCase disabled without this case’s copy network-info file
- Bus tooltips: complex Gen/Load pu; GenCode / LoadCode + counts

## Docs & setup

- [loadflow-adjustment-user-guide.md](../user_guide/loadflow-adjustment-user-guide.md) — copy-first
  load-Q / OptAdj workflows
- Skills: `$ipss-case-copy`, `$ipss-adj-aclf-loadq`, `$ipss-adj-optgenp`
- [dsh_plugin_user_guide.md](../user_guide/dsh_plugin_user_guide.md) /
  [oneline_diagram_user_guide.md](../user_guide/oneline_diagram_user_guide.md) — recommend **0.9.0**
- [interpss-tools.md](../interpss-tools.md): changelog through **0.9.0**; current version banner
  **0.9.0**
- `InstallDSHPlugin.md` / plugin README / root README pin **0.9.0**

## Verified

- Client guard: **429 checks** (was **418** at 0.8.24)
- Package: `deepseek-ai-dsh-interpss-0.9.0.tgz` (kept alongside `0.8.41`, `0.8.24`)

## Install

```bash
dsh plugin --profile desktop add <abs path>/interpss-persistent/deepseek-ai-dsh-interpss-0.9.0.tgz
```

Host / Java changes through **0.8.47**: **restart the app**. Client-only Diagram / preview work:
hard-reload. Prefer Chat what-ifs via `interpss_case_copy` + `onCopy: true`.

## Stats

- **21 commits** since `Release-V0.8.24`
- **54 files** changed, **+4938** / **−1101** lines
