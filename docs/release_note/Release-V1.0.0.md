# Release V1.0.0

**Date:** 2026-12-14  
**Range:** `0.9.17` → `1.0.0` (`master`)  
**Package:** `@deepseek-ai/dsh-interpss` **0.9.17 → 1.0.0**

**First stable release.** The 0.9 line closes with clearer CA/ACLF net labels, honest ACLF
convergence reporting, copy-screened ACLF/CA results under `result/copied/`, and a Diagram
**Convergence:** indicator. **1.0.0** itself is a version bump over **0.9.27** — same tool surface,
config schemas, CSV columns and skills, now declared stable.

## Highlights

- **Net wording (0.9.18–0.9.19):** ACLF success `✓ Load flow converged · working copy|basecase`;
  CA uses `screened: … basecase` (one spelling)
- **Local OS paste into Workspace (0.9.20–0.9.22 → removed 0.9.23):** attempted Finder paste paths
  never delivered a usable browser payload; menu is back to in-tree Copy/Paste only
- **Honest ACLF convergence (0.9.24):** line follows `result.converged` —
  `✓ … converged` / `✗ … did not converge` (not merely `result.ok`)
- **ACLF card (0.9.25):** drop redundant `Files:` row; keep `Results written to:` + explorers
- **Copy-screened ACLF/CA → `result/copied` (0.9.26):** tab runs on the active net write
  `<stem>_copy_*` under `result/copied/` (same rule as OptAdj copy), not over the base `result/`
- **Diagram Convergence (0.9.27):** toolbar shows `Convergence: true|false` for the selected
  Basecase / CopiedCase result set
- **1.0.0:** stable milestone bump (behaviour = 0.9.27)

## Version trail (0.9.18 → 1.0.0)

| Ver | What landed |
| --- | --- |
| 0.9.18 | ACLF success line names the net (`· working copy` / `· basecase`) |
| 0.9.19 | CA `screened: basecase` matches ACLF spelling |
| 0.9.20–0.9.22 | Host/OS Workspace paste experiments (reverted) |
| 0.9.23 | Roll back paste; in-tree Copy/Paste only |
| 0.9.24 | ACLF line uses `converged` (✓ / ✗) |
| 0.9.25 | ACLF card drops `Files:` list |
| 0.9.26 | Copy-screened ACLF/CA write under `result/copied` |
| 0.9.27 | Diagram toolbar `Convergence: true\|false` |
| **1.0.0** | First stable release (bump only) |

## Docs & setup

- [dsh_plugin_user_guide.md](../user_guide/dsh_plugin_user_guide.md) — converged/did-not-converge,
  copy result dirs, recommend **1.0.0**
- [oneline_diagram_user_guide.md](../user_guide/oneline_diagram_user_guide.md) — Convergence indicator
- [interpss-tools.md](../interpss-tools.md): changelog through **1.0.0**; current version banner
  **1.0.0**
- `InstallDSHPlugin.md` / plugin README / root README pin **1.0.0**

## Verified

- Client guard: **448 checks** (was **442** at 0.9.17)
- Package: `deepseek-ai-dsh-interpss-1.0.0.tgz` (kept alongside `0.9.17`, `0.9.16`, `0.9.0`, `0.8.41`, `0.8.24`)

## Install

```bash
dsh plugin --profile desktop add <abs path>/interpss-persistent/deepseek-ai-dsh-interpss-1.0.0.tgz
```

Host / Java changes through **0.9.26**: **restart the app**. Client-only work (labels, Convergence,
card layout): hard-reload.

## Stats

- **9 commits** since the 0.9.17 line
- **24 files** changed, **+676** / **−212** lines
