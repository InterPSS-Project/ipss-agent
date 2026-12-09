# Release V0.9.17

**Date:** 2026-12-09  
**Range:** `Release-V0.9.16` → `0.9.17` (`master`)  
**Package:** `@deepseek-ai/dsh-interpss` **0.9.16 → 0.9.17**

UAT fix for the **0.9.16** `net` / screened labels: the CA tool `output.schema` rejected the new
`net` field (`additionalProperties: false`), so `screened:` never appeared, and ACLF never carried
`net` at all. Both schemas now declare it; success lines show which net was used.

## Highlights

- **CA / ACLF `net` actually reaches the UI:** tool schemas declare `net`; tab `runCa` passes it
  through; ACLF bridge entries label `runAclfOnBase` → `base` and `runAclfOnCopy` → `copy`
- **Success-line wording:**
  - `✓ Contingency analysis complete · screened: working copy|base case`
  - `InterPSS AC load flow … · solved: working copy|base case`

## Version trail

| Ver | What landed |
| --- | --- |
| 0.9.16 | Bridge replies gain `net`; docs for OptAdj/CA mismatch (label often missing in UI) |
| **0.9.17** | Schema + pass-through so CA `screened:` and ACLF `solved:` render |

## Docs & setup

- [dsh_plugin_user_guide.md](../user_guide/dsh_plugin_user_guide.md) — success-line wording
- [interpss-tools.md](../interpss-tools.md): changelog through **0.9.17**; current version banner
  **0.9.17**
- `InstallDSHPlugin.md` / plugin README / root README pin **0.9.17**

## Verified

- Client guard: **442 checks** (was **441** at 0.9.16)
- Package: `deepseek-ai-dsh-interpss-0.9.17.tgz` (kept alongside `0.9.16`, `0.9.0`, `0.8.41`, `0.8.24`)

## Install

```bash
dsh plugin --profile desktop add <abs path>/interpss-persistent/deepseek-ai-dsh-interpss-0.9.17.tgz
```

Host schema / bridge label changes: **restart the app**. Client success-line text: hard-reload.

## Stats

- **3 commits** since `Release-V0.9.16`
- **10 files** changed, **+49** / **−12** lines
