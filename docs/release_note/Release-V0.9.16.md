# Release V0.9.16

**Date:** 2026-12-09  
**Range:** `Release-V0.9.0` → `0.9.16` (`master`)  
**Package:** `@deepseek-ai/dsh-interpss` **0.9.0 → 0.9.16**

This line adds the combined OptAdj mode (`genAdjBoth`), unifies OptAdj result filenames, moves
Diagram OptAdj annotations to **CopiedCase** only, replaces per-source branch flags with heavy /
overlimit severities, seeds OptAdj monitors from the CA config, and labels whether CA/ACLF screened
the working copy or the base.

## Highlights

- **`genAdjBoth` (0.9.1–0.9.3):** one scan threshold for basecase + N-1, one LP; card labels the
  combined inputs correctly
- **One OptAdj result pair (0.9.4):** every mode writes `<stem>_DF_optadj_gen/branch.csv` (last run
  wins); `_N1` / `_both` infixes retired
- **CopiedCase-only OptAdj on Diagram (0.9.5–0.9.6, 0.9.10):** Basecase tooltips drop OptAdj; copy
  source merges ACLF + OptAdj for flags; tooltip names `OptAdj Basecase` / `OptAdj N-1` from
  `loadingType`
- **Heavy / overlimit branch flags (0.9.7):** `Branch_flow_heavy_*` / `Branch_flow_overlimit_*`
  replace per-source base/CA flag keys
- **Table formatting (0.9.8–0.9.9):** % / MW / MVA (and OptAdj gen MW columns) to two decimals
- **OptAdj monitor pair (0.9.11–0.9.12):** `monitorMode` / `monitoredBranchFile`; seeded from
  `ca_run.json` when absent in `opt_adj_run.json`
- **CA UI / cleanup (0.9.13–0.9.15):** right-justified threshold; CA Method selector added then
  rolled back (Parallel DCLF only)
- **Net label (0.9.16):** ACLF/CA replies carry `net: copy|base`; CA card shows `screened: …`; docs
  note OptAdj `Before` is always on a fresh base copy

## Version trail (0.9.1 → 0.9.16)

| Ver | What landed |
| --- | --- |
| 0.9.1 | `genAdjBoth`; `_both` result files (later unified) |
| 0.9.2 | Diagram combined OptAdj tooltip line (superseded by 0.9.4–0.9.10) |
| 0.9.3 | OptAdj card labels combined runs |
| 0.9.4 | One `_DF_optadj_*` pair for every mode |
| 0.9.5 | OptAdj tables listed for CopiedCase only |
| 0.9.6 | CopiedCase flags use max(base, OptAdj) loading |
| 0.9.7 | Heavy / overlimit branch flag pair |
| 0.9.8–0.9.9 | Explorer %/MW formatting; OptAdj gen MW columns |
| 0.9.10 | `loadingType` → `OptAdj Basecase` / `OptAdj N-1` tooltip |
| 0.9.11–0.9.12 | OptAdj monitor pair; seed from CA config |
| 0.9.13 | CA threshold field 64 px, right-aligned |
| 0.9.14–0.9.15 | CA Method selector shipped then removed |
| **0.9.16** | ACLF/CA `net` + screened label; OptAdj/CA mismatch docs |

## OptAdj / CA

- Modes: `genAdjBaseCase` | `genAdjCA_N-1` | `genAdjBoth`
- Config: `monitorMode` / `monitoredBranchFile` (optional; inherit from CA when unset)
- Sample: `IEEE39_OptBoth_SsaResult_Sparse_Sample`
- CA always screens the bridge’s active net (copy if present)

## Diagram

- OptAdj loading line(s) only on **CopiedCase**
- Branch colour: worst of base / CA / OptAdj vs heavy (90, yellow) and overlimit (100, red)

## Docs & setup

- [loadflow-adjustment-user-guide.md](../user_guide/loadflow-adjustment-user-guide.md) /
  [interpss-tools.md](../interpss-tools.md) — `genAdjBoth`, one result pair, monitors, net label
- [oneline_diagram_user_guide.md](../user_guide/oneline_diagram_user_guide.md) — CopiedCase OptAdj,
  heavy/overlimit flags
- Recommend / install pin **0.9.16**

## Verified

- Client guard: **441 checks** (was **429** at 0.9.0)
- Package: `deepseek-ai-dsh-interpss-0.9.16.tgz` (kept alongside `0.9.0`, `0.8.41`, `0.8.24`)

## Install

```bash
dsh plugin --profile desktop add <abs path>/interpss-persistent/deepseek-ai-dsh-interpss-0.9.16.tgz
```

Host / Java changes (OptAdj modes, monitors, runner CSV, CA net): **restart the app**. Client-only
Diagram / formatting work: hard-reload.

## Stats

- **11 commits** since `Release-V0.9.0`
- **28 files** changed, **+1485** / **−447** lines
