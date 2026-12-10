# iPSS Agent Chat (Batch) User Guide

Run power-system simulations and reports through **natural-language chat** that drives the Java CLI (`IpssCmd`) — a fresh process per run, separate from the DSH plugin’s in-memory bridge.

Canonical skill: [`.agents/skills/ipss-sim/SKILL.md`](../../.agents/skills/ipss-sim/SKILL.md). CLI details: [IpssCmd.md](../../IpssCmd.md). For the in-memory InterPSS tab / Chat tools, see [dsh_plugin_user_guide.md](dsh_plugin_user_guide.md).

---



## Prerequisites

- **Java JDK 21** on `PATH`
- Built uber JAR: `target/ipss-agent-cmd-1.0.0-uber.jar` (`./mvnw -q clean package`; see [Setup.md](../../Setup.md))
- Case files under `wspace/data/**` (IEEE CDF `.ieee`, PSS/E RAW `.raw`/`.RAW`, or BPA Dat `.dat`/`.DAT`)
- Project ACLF defaults: `config/aclf_run.json`

OpenAI Codex / Claude Code / DeepSeek Harness can use `/ipss-sim` (or `$ipss-sim`) after the agent skills are installed.

---



## When to use batch Chat vs DSH Chat


|                            | Batch Chat (`/ipss-sim`)              | DSH Chat (plugin tools)                    |
| -------------------------- | ------------------------------------- | ------------------------------------------ |
| Process                    | Separate Java CLI per run             | Shared in-memory bridge with the InterPSS tab |
| Typical goal               | Full ACLF → CA → NERC (or ACLF-only)  | Interactive what-ifs, OptAdj, diagrams     |
| Working copy / Groovy edit | Edit case files or use CLI workflows  | `interpss_case_copy` + `onCopy` tools      |
| Result location            | `wspace/<case-parent>/result/`        | Same layout; copy runs use `result/copied/` |


---



## Skill-style simulation

### Directory mode (preferred)

Auto-discovers the case and companion JSON in one folder:

```text
/ipss-sim <simu_case_directory> "<NERC Report Name>"
```

- **Case file:** `*.ieee`, `*.RAW` / `*.raw`, `*.dat` / `*.DAT`
- **Contingency JSON:** filename contains `contingency` or `contingencies` (optional)
- **Monitored branches JSON:** filename contains `monitor` (optional)
- Format is inferred from the case extension

Examples:

```text
/ipss-sim data/ieee/Ieee118Bus/ "IEEE 118-Bus Test Case"
/ipss-sim data/psse/Texas2K/ "Texas 2K-Bus System"
/ipss-sim data/bpa/ieee9/ "IEEE 9-Bus BPA"
```

ACLF-only (skip CA / NERC):

```text
/ipss-sim Aclf only <simu_case_directory> "<Loadflow Report Name>"
```

### Single-file mode

Contingency and monitored JSON are optional; omit both for ACLF-only:

```text
/ipss-sim <input_path> [<contingency_json> <monitored_branches_json>] [in <format>] "<Report Name>"
```

- `format` — `ieee`, `psse`, or `bpa` (inferred from extension when omitted)

Examples:

```text
/ipss-sim data/ieee/Ieee118Bus/ieee118.ieee "IEEE 118-Bus Test Case"
/ipss-sim data/psse/Texas2K/case.RAW data/psse/Texas2K/contingencies.json data/psse/Texas2K/monitored.json "Texas 2K-Bus System"
/ipss-sim data/bpa/ieee9/IEEE9.dat in bpa "IEEE 9-Bus BPA"
```

### Follow-on report artifacts

After a NERC Markdown report exists under the case `result/` folder:

```text
Use $nerc-report-html to generate an interactive HTML dashboard from <result_dir>
Use $nerc-report-slides to convert the NERC TPL report into a slide deck
```

Claude Code: same prompts, or slash commands `/nerc-report-html` and `/nerc-report-slides`.

---



## Direct prompt simulation

Natural-language equivalents of the Java CLI (see [IpssCmd.md](../../IpssCmd.md)):

```text
Run aclf psse <case_file>
Run aclf bpa <case_file>
Run ca psse <case_file> <contingency_file> <monitor_file>
Generate NERC TPL report "<NERC Report Name>" for <result_dir>
```

The agent maps these to `java -jar …/ipss-agent-cmd-1.0.0-uber.jar …` from `wspace/`.

---



## Explore simulation results

Results are written under `wspace/<input_parent>/result/` (the folder that contains your case file, plus a `result` subfolder). Typical files:

| File | Contents |
| ---- | -------- |
| `<stem>_DF_bus.csv` / `_DF_branch.csv` / `_DF_gen.csv` / `_DF_load.csv` | ACLF tables |
| `<stem>_DF_contingency.csv` | CA overloads (when CA ran) |
| `AC_Loadflow_Report.md` | ACLF Markdown report |
| `NERC_TPL_001_5_Report.md` | NERC TPL-001-5 Markdown (when CA + report ran) |

Inspect them in chat, for example:

```text
# Load flow
Find the lowest voltage bus
Find the highest loading branch
# Contingency analysis
Find the top N-1 loaded branches
```

---



## Tips

- Paths in `/ipss-sim` are relative to `wspace/` unless you pass a workspace-rooted `data/…` form the skill already understands.
- Large PSS/E cases (for example Texas 2K) can take several minutes — wait for the CLI to finish before asking for rankings.
- Batch runs do **not** share state with the DSH InterPSS tab; load the same case there if you want explorers, OptAdj, or the Diagram tab.
- First-time install smoke test from the README: `/ipss-sim data/ieee/Ieee118Bus/ "IEEE 118-Bus Test Case"` after `init`.

---



## Related

- [dsh_plugin_user_guide.md](dsh_plugin_user_guide.md) — InterPSS tab and in-memory Chat tools
- [loadflow-adjustment-user-guide.md](loadflow-adjustment-user-guide.md) — load-Q and Gen OptAdj what-ifs
- [oneline_diagram_user_guide.md](oneline_diagram_user_guide.md) — one-line Diagram tab / `$ipss-case-diagram`
- [IpssCmd.md](../../IpssCmd.md) — CLI subcommands
- [Setup.md](../../Setup.md) — build and environment
- Skills: `$ipss-sim`, `$nerc-report-html`, `$nerc-report-slides`
