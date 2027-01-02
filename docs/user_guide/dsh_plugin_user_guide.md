# InterPSS DSH Plugin User Guide

## Overview

The InterPSS DSH Plugin adds an **InterPSS** tab to the DeepSeek Harness GUI. Use it to:

- Load IEEE CDF (`.ieee`), PSS/E RAW (`.raw` / `.RAW`) or BPA Dat (`.dat` / `.DAT`) cases
- Run AC load flow (ACLF) and DC contingency analysis (CA)
- Explore bus / branch / gen / load / contingency result CSVs
- Inspect bus connection relationships (diagram and tables)
- Generate an **AC Loadflow Report** or a **NERC TPL-001-5** report

![InterPSS DSH Plugin](../image/ipss-dsh-plugin.png)

You can also use natural-language runs in the Chat tab to interact with the current in-memory simulation case.

![InterPSS DSH Chat](../image/ipss-dsh-chat.png)

For natural-language runs against the **in-memory** case (Chat tools), see [InterPSS DSH Chat](#interpss-dsh-chat) below. For batch CLI-style runs (`/ipss-sim`), see the [batch chat user guide](batch_chat_user_guide.md).

### Prerequisites

- DeepSeek Harness with the InterPSS plugin installed — see [InstallDSHPlugin.md](../../InstallDSHPlugin.md)
- An **iPSS Agent** workspace with:
  - **Java JDK 21** on `PATH`
  - Built CLI: `target/ipss-agent-cmd-1.0.0-uber.jar` (`./mvnw -q clean package`; see [Setup.md](../../Setup.md))
  - Case files under `wspace/data/**`
  - ACLF options file: `config/aclf_run.json`
  - Plugin **1.2.1+** recommended (`interpss-persistent/deepseek-ai-dsh-interpss-1.2.1.tgz`) — GUI bridge log under `wspace/logs/ipss.agent.log`

### Activation gate

The InterPSS tab only enables its tools when the workspace `README.md` first `#` heading is exactly `iPSS Agent`. Otherwise the tab shows:

> InterPSS is not available in this workspace. Please install iPSS Agent from GitHub first

---

## InterPSS DSH GUI Tab

Open the iPSS Agent folder as a workspace in DSH. Create a new chat session under the workspace, select the Creater mode (recommended), prompt the following ipss-case-aclf command to run a sample AC Loadflow:

```text
/ipss-case-aclf @<ieee14.ieee>
```



![InterPSS DSH Start](../image/ipss-dsh-chat-start.png)

### InterPSS Workspace on the Start page

The Start page (right sidebar) carries an **InterPSS Workspace** card directly under **Workspace files**
(**0.7.18+**). It opens a page tab rooted at the session workspace's `wspace/` folder, so case data,
`result/` tables and `diagram/` files are one click away instead of walking the whole repository tree.
Folders list lazily when expanded (folder glyph, no trailing slash — **0.7.21+**), **Refresh**
re-reads the tree, and clicking a file opens it in the normal file viewer. Dotfiles and helper dirs
named `script` / `template` are hidden (**0.7.20+**); a case folder's own `scripts/` is shown. Nothing outside `wspace/` is shown;
**Workspace files** itself is unchanged.

With plugin **0.8.2+**, the tab also **follows the InterPSS tab's Simu Case**: on open, **Refresh**,
or a live case change it expands the case's ancestors, scrolls the row into view and highlights it
(hover background, brand text). **0.8.4+** resets the tree before revealing a new selection so the
previous expansion does not linger. Clicking another file still opens it; the highlight stays on the
current Simu Case.

With plugin **0.8.20+** (menu through **0.8.14–0.8.20**), right-click a row or the empty tree for
**New Folder**, **Add File**, **Rename**, **Copy**, **Paste**, and **Delete**. **New Folder** and
**Add File** need a folder target — on a file row they stay greyed with “Select a folder first”
(**0.8.19+**). **Add File** opens the browser picker and copies into that folder (16 MB cap, no
overwrite). **Rename** prompts for a new name (**0.8.20+**; a renamed Simu Case keeps its
highlight). **Copy** remembers one workspace-relative item; **Paste** copies it into the target
folder (no overwrite); **Delete** confirms, then removes the item (folders recursively). Every
mutation stays under `wspace/`.

You can then run the power system simulation workflow or chat following the procedures below.

### Open the InterPSS tab

1. After installing or updating the plugin, restart `dsh web` and hard-reload the browser page.
2. In the conversation view, open the **InterPSS** tab (next to Chat).
3. The last **Simu Case** selection is remembered when you switch away and back.

---

### Open the Diagram tab

The tab bar reads **Chat · InterPSS · Diagram · Ontology · Trajectory**. The **Diagram** tab draws the
one-line diagram of whichever case the InterPSS tab has selected (from that case’s `diagram/`
folder). Plugin **1.2.1** is the recommended install (Diagram line through 0.6.37; BPA Dat
0.7.1+; CA solver knobs 0.7.2+ / `woodburyMonitorBatchSize` 0.8.8+; OptAdj chat tool 0.7.4+ /
`onCopy` + `applyAndSolve` 0.8.46–0.8.47 / `genAdjBoth` 0.9.1+; OptAdj Diagram loadings on
**CopiedCase** 0.9.5+; click-to-select 0.7.13+; gen/load symbols 0.7.14+; free-end edge preview
0.7.15+; settings-family dialogs 0.7.16+; InterPSS Workspace 0.7.18+ / Simu Case follow 0.8.2+;
ACLF/CA log toggles 0.7.22–0.7.28; CA **Report** 0.8.11+; Workspace context menu 0.8.14–0.8.20;
bridge log under `wspace/logs/` 0.8.22+ / JVM opts fix 0.8.24; working copy + Diagram
**CopiedCase** 0.8.30–0.8.42; heavy/overlimit branch flags 0.9.7+; CA/ACLF `net` label 0.9.16–0.9.19;
honest ACLF convergence 0.9.24+; copy-screened ACLF/CA → `result/copied` 0.9.26+; Diagram
**Convergence:** 0.9.27+; first stable **1.0.0**; Ontology tab **1.1.1+**; ontology contract v6
entity-ID search **1.2.1+**).

On the tab you can:

- **Zoom / pan** with the toolbar (**− · [level ▾] · +**; **Fit** is the picker’s last entry)
- **Basecase / CopiedCase** result-source select (**0.8.37+**) — annotate from `result/` or
  `result/copied/<stem>_copy_*` (CopiedCase enabled only when this case’s copy network-info exists)
- **Convergence: true|false** beside the flag counts (**0.9.27+**) for the selected result set
- **Search** (🔍) for a bus number, `Bus-N`, part of a name, or a branch as `A->B` / `Bus-A -> Bus-B` — matches paint **green** and **OK** centres the view (not at Fit)
- **Filter** (▼) by area / zone / |V| band / base-case or contingency loading
- **Gear** (⚙) to edit flag colours and thresholds in `config/net_diagram.json` (and the birdseye switch)
- Open the file in the local **draw.io** desktop app (0.6.12+; path from `config/ipss_plugin_env.json`, 0.6.16+)

There is no Rendered / Source toggle on this tab (removed in 0.6.34) — the drawing is always the
rendered scene. Hover buses/branches for tooltips (base-case and contingency loadings when those
CSVs exist). On **CopiedCase** (**0.9.5+**), an OptAdj run adds **`OptAdj Basecase Loading(%)`** /
**`OptAdj N-1 Loading(%)`** from `result/copied/<stem>_copy_DF_optadj_branch.csv` (family from the
row’s `loadingType`, **0.9.10+**). If the case has no diagram yet, generate one with
`$ipss-case-diagram` after ACLF.

Full how-to (generate, edit, troubleshoot): [oneline_diagram_user_guide.md](oneline_diagram_user_guide.md).

---

### Open the Ontology tab (1.1.1+)

The **Ontology** tab sits next to **Diagram**. It browses the shipped vocabulary (27 concepts and
the eleven-process catalogue) and runs the ten read-only `ipss_onto_get_*` queries against the
case selected in the InterPSS tab. On **1.2.1+** the query form can search live-network entity IDs,
and `PTDF` is the sensitivity type for DC power-transfer distribution factors. Vocabulary and
query contract: [VOCABULARY.md](../ontology/VOCABULARY.md) / [QUERY_CONTRACT.md](../ontology/QUERY_CONTRACT.md).

---

### Load a simulation case

InterPSS DSH Plugin uses an In-Memory Computing (IMC) approach. When a simulation case is loaded, the loaded InterPSS simulation model will stay in memory, available for the simulation runs until another simulation case is loaded or the DSH runtime is shutdown. Therefore, ACLF and CA buttons stay disabled until a case is loaded into the simulation model. The same in-memory model is what DSH Chat tools use; a Chat load also updates this tab’s **Simu Case** picker and Loaded indicator (plugin 0.3.19+).

1. Choose a case from **Simu Case**:
   - **IEEE 118-bus** — `data/ieee/Ieee118Bus/ieee118.ieee`
   - **IEEE 14-bus** — `data/ieee/Ieee14Bus/ieee14.ieee`
   - **Texas 2K-bus** — PSS/E RAW under `data/psse/Texas2K/`
   - **Select…** — custom case
2. For a custom case:
   - Set format to **IEEE CDF**, **PSS/E RAW** or **BPA Dat** (0.7.1+; the path placeholder follows the choice).
   - Enter a path relative to the workspace (for example `data/ieee/Ieee118Bus/ieee118.ieee`, or `data/bpa/ieee9/IEEE9.dat` for a BPA case), or click the search icon to open the case picker.
   - The picker lists matching files under `wspace/data`, filtered by the selected format — each row is tagged `IEEE` / `PSSE` / `BPA`, so a BPA Dat selection lists the `.dat` cases (`data/bpa/…`).
3. Click **Load**.
   - Success: `✓ Loaded: N buses, M branches`, plus a **Network info** panel.
   - Failure: `⚠` with an error message.

#### Prior results on case change

When you select a case that already has a converged result (`*_network_info.txt` and result CSVs under the case’s `result/` folder), the tab can show that prior ACLF output without re-running. Use **ACLF** again when you want a fresh solve.

---

### Perform AC Load Flow Analysis

1. Load a case (see above).
2. Optionally open **AC Loadflow options** (gear next to **ACLF**) and save settings.
3. Click **ACLF**.

On success / completion:

- Convergence follows `result.converged` (**0.9.24+**), not merely “run finished”:
  `✓ Load flow converged · working copy|basecase` or
  `✗ Load flow did not converge · working copy|basecase` (**0.9.18+** / `basecase` spelling
  **0.9.19+**). A stored prior-result row stays `Previous results found` (no net suffix)
- `Results written to: …` — base runs under `result/`; when a working copy is active, ACLF (and CA)
  write `<stem>_copy_*` under `result/copied/` (**0.9.26+**) so the base tables stay untouched
- **Explore result files** buttons: Bus, Branch, Gen, Load (no separate `Files:` list — **0.9.25+**)
- **Show ACLF Log** / **Hide ACLF Log** for stdout/stderr (**0.7.22+**; labels since **0.7.28**; not shown for auto-loaded prior results)

On a hard failure (bridge/tool error), the tab shows `✗ Load flow failed` with error and log output.

#### Result files

Base ACLF writes under `wspace/<case-parent>/result/`. A copy-screened run (**0.9.26+**) writes the
same kinds under `result/copied/` with the `<stem>_copy` stem:

| File                      | Contents                              |
| ------------------------- | ------------------------------------- |
| `<stem>_DF_bus.csv`       | Bus voltages and related quantities   |
| `<stem>_DF_branch.csv`    | Branch flows / loadings               |
| `<stem>_DF_gen.csv`       | Generator results                     |
| `<stem>_DF_load.csv`      | Load results                          |
| `<stem>_network_info.txt` | Network summary used for auto-display |

`<stem>` is derived from the case file name (without extension).

---

### AC Loadflow Options

Click the gear button next to **ACLF** (enabled after **Load**). The dialog title is **Run AC Loadflow**. Changes apply to later ACLF runs after you click **Save**.

**Where options are stored:**

- **Save** writes the case-folder file `wspace/<case-parent>/config/aclf_run.json`.
- ACLF runs prefer that case-folder file when it exists; otherwise they use the project default `config/aclf_run.json`.
- Chat ACLF (`interpss_run_aclf`) uses the same two-tier rule.

Three tabs:

#### Main

- **Loadflow Method** — NR, PQ, or GS
- **Coordinate** — Polar or XY
- **Tolerance** and unit (PU / MVA)
- **Max Iterations** and **Non-Divergent**
- **Low Load Volt Adjust**, with **ConstP Vmin** / **ConstI Vmin** when enabled
- Helpers: **Apply PV Gen QLimit In Init**, **Turn Off Island Bus**, **Auto Set Zero-Z Branch**, **Auto Turn Line to Xformer**
- **Include Adjustments/Controls** — master switch for limit / voltage / power adjustment checkboxes on this tab; also enables the **Adj/Ctrl Setting** tab

When Include Adjustments is on, you can toggle:

- Limit control (PV/PQ bus limits, backoff check)
- Voltage adjustment (remote Q, xfr tap, switched shunt, SVC, HVDC tap, discrete adjust)
- Power adjustment (PS-xfr P control)

#### NR Config

- **Non-Divergent Opt Algo** (label since **0.8.21+**; was *Optimize Algorithm* — field and saved key unchanged)
- **Variable Update Limit**, delta voltage angle/magnitude limits
- **Stop No Solution Found**, **Min Scale Factor**

#### Adj/Ctrl Setting

Available only when **Include Adjustments/Controls** is checked. Groups:

- **Limit Ctrl** — start point, error factor, apply type
- **Voltage Adj** — start point, tolerance (PU), apply type, dQ/dV threshold
- **Power Adj** — start point, error factor, apply type
- **Acceleration Factors** — PV/PQ limit, remote Q, SVC, xfr tap, PS-xfr

Use **Close** to dismiss without saving, or **Save** to persist options.

---

### Explore Results

After a successful ACLF (or when prior results are shown), use **Explore result files**.

Tables support sticky headers and infinite scroll (`Showing N of M rows` until all rows are loaded).

#### Bus Results

1. Click **Bus** to open the bus CSV table.
2. Click a row to select a bus (shown as **Selected bus: …**).
3. Right-click a bus row → **Connection info** to open the connection popup.
4. In Gen or Load tables, double-click a bus ID cell to select that bus.

#### Branch / Gen / Load Results

Click **Branch**, **Gen**, or **Load** to view the corresponding CSV. Numeric columns are formatted for readability where applicable.

#### Contingency Results

The **Contingency** explorer button appears after a successful **CA** run in the current session (see below). It opens the contingency result CSV.

#### Bus connection relationships

From the bus table context menu (**Connection info**), or by navigating from Gen/Load bus IDs:

1. A popup titled `<busId> — branch connections` opens.
2. Switch views:
   - **Diagram** — connected buses and branches; hover for tooltips; transformers styled distinctly; double-click a node to select or navigate to that bus
   - **Branch** — connection table
   - **Gen** / **Load** — equipment at the selected bus (or a short empty-state message)
3. A count label shows connections, generators, or loads for the active view.

---

### Perform Contingency Analysis

1. **Load** the case.
2. Click **CA**. This opens the **Run Contingency Analysis** dialog (it does not start the run immediately).

#### Run Contingency Analysis dialog

The dialog shows the **Over Loading Threshold(%)** field at the top, then the two sections. Each
section can use a built-in default or a user-defined `.json` from the case folder:

| Field / Section                 | Default                        | Custom                                                                                                                  |
| ------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| **Over Loading Threshold(%)**   | `90`                           | Any percentage `0 < t <= 1000` — a branch whose post-contingency loading reaches it is reported as an overload (0.4.6+) |
| **Define Contingency Branches** | Consider all N-1 contingencies | User-defined contingency — pick a `.json` with a `contingencies` array                                                  |
| **Define Monitored Branches**   | Monitor all branches           | Monitor selected branches — pick a `.json` with a `monitored_branches` array                                            |

For a custom pick:

- Click the search icon next to the custom radio, then choose a `.json` in the case folder.
- A green line shows the entry count (for example `User-defined contingencies: 2359 (…json)`).
- Invalid or missing shape shows a red error; **OK** stays blocked until custom picks are valid.

**Starting values:** if the case folder already has `config/ca_run.json`, the dialog loads it (including `overloadThreshold`; a file without that key — or no file at all — starts at `90`). Otherwise it suggests companion files by name (filenames containing `contingenc` / `monitor`) when present.

An out-of-range threshold blocks **OK** with `over loading threshold must be a percentage between 0 and 1000`.

**Advanced solver settings (0.7.2+; layout 0.8.6–0.8.10).** The Case line sits under the threshold
(**0.8.7+**). Below the branch sections, a **▸ Advanced solver settings** disclosure (**0.8.9+**
uses a larger glyph) carries the DC contingency solver knobs — fields of the engine's
`DclfContingencyConfig` (plus the worker count), copied onto the solver by the runner. Every one
defaults to the value the runner used before the panel existed, so leaving the panel closed changes
nothing. Dialog padding/type scale match the other run dialogs (**0.8.10+**).

| Field                           | Default                       | Meaning                                                                                                                                                                                                                                         |
| ------------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Include losses (INC_LOSS)       | `true`                        | Whether the DC model includes losses                                                                                                                                                                                                            |
| Solution method                 | `SparseEqnSolve`              | `SparseEqnSolve` or `WoodburyMatrixUpdate`                                                                                                                                                                                                      |
| KLU RHS batch size (0 = off)    | `0`                           | Batch size for the KLU right-hand-side solves                                                                                                                                                                                                   |
| Woodbury monitor batch size (0 = off) | `0`                     | Batch size for Woodbury monitor updates (**0.8.8+**)                                                                                                                                                                                            |
| Cache violation shift factors   | `false`                       | Reuse violated-pair shift factors between contingencies                                                                                                                                                                                         |
| Islanding treatment             | `ANCHORED_COMPENSATE_ONE_BUS` | `SKIP`, `ANCHORED_COMPENSATE_ONE_BUS` or `FULL_DCLF_REPLAY`                                                                                                                                                                                     |
| N-1 islanding replay            | `false`                       | Replay an islanding N-1 case with a full DCLF solve                                                                                                                                                                                             |
| Multi-outage replay             | `EXACT_TOPOLOGY`              | `EXACT_TOPOLOGY` or `HIGH_IMPEDANCE`                                                                                                                                                                                                            |
| High impedance X (pu)           | `10000`                       | The reactance a `HIGH_IMPEDANCE` replay applies                                                                                                                                                                                                 |
| Turn off island buses           | `true`                        | Drop buses that island after an outage                                                                                                                                                                                                          |
| Auto turn line into transformer | `true`                        | Treat a line that cannot island as a transformer                                                                                                                                                                                                |
| Rating provider                 | `default`                     | Which branch rating the overload check uses: `default` keeps the engine's own (`RATING_B`: rating MVA 2, falling back to rating MVA 1 × 1.15 for a line / × 1.35 for a transformer when MVA 2 is zero), `RATING_A` (rating MVA 1) or `RATING_B` |
| Threads (0 = all cores)         | `0`                           | Worker count for the parallel scan                                                                                                                                                                                                              |

An unusable value blocks **OK** with the field's own message (for example `Solution method must be SparseEqnSolve | WoodburyMatrixUpdate`); **OK** writes the active keys to `config/ca_run.json`.
Legacy `dclfScreening` / `dcLoadingCutoff` / `dcFlowChangeCutoff` keys in an older file are still
accepted but are **not applied** and no longer appear in the dialog (**0.8.8+**).

> **Overload detection needs branch ratings.** The check compares each post-contingency flow with a
> branch rating (`LimMvaA`/`LimMvaB`/`LimMvaC`). A case whose branch table carries none — the
> `ieee39.ieee` fixture is one, until its `scripts/ieee39_limit_setup.gvy` rates the branches
> (34 lines at 600 MVA, 12 transformers at 800 MVA) — reports **0 overloads at any threshold**,
> which is the data, not the run. Rate the branches (a `scripts/*.gvy` run through Chat, or a case
> file that carries them) before reading the CA result. The **Rating provider** row then decides
> which number the flow is compared with: `RATING_A` is rating MVA 1 (600 / 800 MW here), while the
> default leaves the engine's `RATING_B` in place — rating MVA 2, and rating MVA 1 × 1.15 (line) /
> × 1.35 (transformer) when that is zero, i.e. 690 / 1080 MW here, which reports fewer overloads.

| Button         | Effect                                                                                                                                                                             |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **OK**         | Saves `wspace/<case-parent>/config/ca_run.json` — the over loading threshold, both section choices (0.4.7+) and the advanced solver knobs (0.7.2+), closes the dialog, and runs CA |
| **Cancel** / ✕ | Closes without writing or running                                                                                                                                                  |

`config/ca_run.json` is the same file the Java CLI reads for CA, so GUI and batch runs stay aligned.

On success:

- `✓ Contingency analysis complete · screened: working copy|basecase` (**0.9.17+** renders the
  suffix; **0.9.19** uses `basecase` to match the ACLF line; **0.8.13+** dropped the old build stamp
  / duplicate log button). CA screens the bridge’s active net (the working copy when one exists).
  OptAdj’s `Before` column is always measured on a fresh copy of the pristine base, so reload before
  comparing CA % with OptAdj Before if a redispatch already sits on the copy
- Contingency result file name — base: `<stem>_DF_contingency.csv` under `result/`; copy-screened:
  `<stem>_copy_DF_contingency.csv` under `result/copied/` (**0.9.26+**)
- Explorer row: **Contingency** to open that CSV, and **Report** (**0.8.11+**) for the NERC TPL-001-5 Markdown under `result/` (`NERC_TPL_001_5_Report.md`). A failed report names this card (`NERC TPL-001-5 report failed: …` — **0.8.12+**). The CSV lists only flagged rows; the runner also writes `<stem>_DF_contingency_summary.json` with the screened-contingency, monitored-branch, threshold and row counts. The NERC report uses that summary, so a successful zero-overload scan is reported as such (not as missing data); older results without the sidecar show their overload rows but mark screening totals inconclusive until CA is rerun.

When both ACLF and CA results are present, the result panel carries **Show ACLF Log** (left) and
**Show CA Log** (right) — each opens its own log block (**0.7.26+**; labels since **0.7.28**). The
embedded bridge’s RollingFile also lands at `wspace/logs/ipss.agent.log` (**0.8.22+**; heap/log
JVM opts reliably applied from **0.8.24+** — restart the app after upgrading so a new JVM boots).

CA requires a loaded case. You can run CA after Load even if you have not clicked **ACLF** in this session; contingency CSV exploration for the new CA run appears once CA succeeds.

---

### Generate Reports

1. Ensure result CSVs exist (run **ACLF**, and **CA** if you need a NERC-style report).
2. Click **Report** when it is enabled:
   - On the **ACLF** card — AC Loadflow Markdown (`AC_Loadflow_Report.md`)
   - On the **CA** card (**0.8.11+**, after **Contingency**) — always NERC TPL-001-5
   (`NERC_TPL_001_5_Report.md`), labelled **NERC TPL-001-5**
   - On the shared / top **Report** control — type is chosen automatically:

| Condition                                 | Report                                                 |
| ----------------------------------------- | ------------------------------------------------------ |
| Contingency CSV present in the result dir | **NERC TPL-001-5 Report** → `NERC_TPL_001_5_Report.md` |
| Otherwise                                 | **AC Loadflow Report** → `AC_Loadflow_Report.md`       |

In the report dialog:

- Wait for **Generating report…** if needed
- Toggle **Rendered** (formatted Markdown) or **Source** (raw Markdown)
- Close with ✕

---

## InterPSS DSH Chat

The Chat tab can drive the same in-memory simulation case as the InterPSS tab. The DSH plugin registers model **tools** so the agent can load a selected InterPSS case, show network info, run ACLF, summarize results, and apply Groovy what-if scripts — without leaving the conversation.

Chat and the InterPSS tab share one embedded bridge: a case loaded (or solved) in either place stays in memory until another case is loaded or the DSH runtime shuts down.

**Tab stays in sync with Chat loads (plugin 0.3.19+).** When a Chat tool loads or switches cases, the InterPSS tab’s **Simu Case** picker follows that case, shows `✓ Loaded: N buses, M branches`, and refills the network-info panel — the same confirmation as the tab’s own **Load** button. Switching between Chat and the tab keeps that indicator (0.3.23+).

For the full tool contract (inputs, cards, version history), see [interpss-tools.md](../interpss-tools.md). For batch runs through the Java CLI (`/ipss-sim`), see the [batch chat user guide](batch_chat_user_guide.md).

### Before you start

1. Open an **iPSS Agent** workspace (same activation gate as the InterPSS tab).
2. Optionally select a case in the **InterPSS** tab — Chat tools use that selection when you do not name a case.
3. Prefer an explicit load first (or ask the agent to load), then ask for info, ACLF, summary, or a script.

### What you can ask

| Goal                              | Example prompt                                                               | Skill / tool                                                        |
| --------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Load the selected (or named) case | `Load the IEEE 118-bus case` / `Load the selected InterPSS case`             | `$ipss-case-load` / `interpss_case_load`                            |
| Network info                      | `Show network info for the current case`                                     | `$ipss-case-info` / `interpss_network_info`                         |
| Run AC load flow                  | `Run ACLF on the selected case`                                              | `$ipss-case-aclf` / `interpss_run_aclf`                             |
| Adjust load Q to a voltage band   | `Adjust Bus14 load Q to bring it into [0.90, 0.91] pu`                       | `$ipss-adj-aclf-loadq` / `interpss_run_gvy` + `interpss_run_aclf` |
| Case summary / top-N              | `Summarize the current case` / `Find the lowest voltage buses`               | `$ipss-case-summary` / `interpss_case_summary`                      |
| What-if scenario script           | `Run ieee14_adjBus14.gvy on IEEE 14-bus, then solve`                         | `$ipss-case-script` / `interpss_run_gvy`                            |
| DC contingency screening          | `Run a contingency analysis on the current case`                             | `$ipss-case-ca` / `interpss_run_ca`                                 |
| Relieve overloads by redispatch   | `Relieve basecase and N-1 overloads by redispatching generation`             | `$ipss-adj-optgenp` / `interpss_case_optadj` (`genAdjBoth` by default in the skill) |
| One-line diagram for the case     | `Draw the one-line diagram for the current case`                             | `$ipss-case-diagram` (script)                                       |

Slash / skill forms: `$ipss-case-load`, `$ipss-case-info`, `$ipss-case-aclf`, `$ipss-adj-aclf-loadq`, `$ipss-case-summary`, `$ipss-case-script`, `$ipss-case-ca`, `$ipss-adj-optgenp`, `$ipss-case-diagram`. Plain natural language works the same when the agent picks those tools.

### Relieve overloads by redispatching generation (OptAdj)

Ask for the overloads to be relieved and the agent calls `interpss_case_optadj`: a DC-sensitivity
scan collects the branches above a scan percentage, a linear program moves the control generators so
the monitored loadings stay under an enforce percentage, and the same set is re-checked. Three modes,
chosen by `optAdjType`:

- `genAdjBaseCase` (tool default) — pre-contingency loading, scan default 50 %;
- `genAdjCA_N-1` — post-contingency loading for single branch outages, scan default 80 %; pass a
  `contingencyFile` to use a listed contingency set instead of all N-1 outages;
- `genAdjBoth` (**0.9.1+**; Chat skill `$ipss-adj-optgenp` default) — one basecase scan + one N-1
  scan at the **same** threshold (default 80 %), optimized together.

**Preferred Chat path (working copy + apply).** OptAdj always runs on the working copy (**1.2.0+**).
`onCopy` is accepted for compatibility and always true; `reload` is refused. The skill still
passes `applyAndSolve: true` after `interpss_case_copy`:

```text
interpss_case_copy()
interpss_case_optadj({ optAdjType: 'genAdjBoth', onCopy: true, applyAndSolve: true })
```

Copy results land under `result/copied/<stem>_copy_DF_optadj_*.csv` (and ACLF tables when
`applyAndSolve` is on). Every OptAdj call needs its own preceding `interpss_case_copy`.

The config keys ride along in `optAdjConfig` / `config/opt_adj_run.json`:
`scanLoadingThreshold`, `optAdjLoadingThreshold`, `contingencyMode` / `contingencyFile`,
`monitorMode` / `monitoredBranchFile` (**0.9.11+**; seeded from `ca_run.json` when unset),
`sparseSenMatrix` (default `true`) and `threads`. **1.2.1+** case files also record
`optAdjType` (the IEEE 39 and Texas2K samples set `genAdjBoth`); the Host honors it when the tool
argument omits the mode. When neither the argument nor the file names one, a `contingencyFile`
means N-1 and otherwise the basecase. The N-1 token was renamed from `genAdjCaN_1` in 0.7.8 — the
older spelling is still accepted wherever the mode is read and normalised.

The card reports the mode, both thresholds, the before → after overload counts, how many control
generators moved, and an **Explore results** row with the *Gen adjustments* (`adjP` per generator, in
MW) and *Branch loading* (before/after `loadingBeforePct` / `loadingAfterPct`) tables. **Every
mode** writes the same pair `<stem>_DF_optadj_gen.csv` / `<stem>_DF_optadj_branch.csv`
(**0.9.4+**; `_N1` / `_both` infixes retired — the last run of a case wins). Combined rows carry
both empty and named `outageBranchId` values; `loadingType` labels the family (**0.9.10+**). Method,
prerequisites and anchors: [gen_opt_adjustment.md](../gen_opt_adjustment.md). Full Chat walkthrough:
[loadflow-adjustment-user-guide.md](loadflow-adjustment-user-guide.md).

Two things to know before you rely on it:

- **The case needs P gen limits and branch ratings.** The run refuses a case whose generators carry
  no `pGenLimit` or whose branches carry no rating MVA 1 (`LimMvaA`) instead of guessing — the IEEE 39
  fixture needs its `scripts/ieee39_limit_setup.gvy` applied first (ask Chat to run it, or use the
  script skill).
- **OptAdj redispatches the working copy, not the stored base.** Prefer `applyAndSolve: true` after
  a fresh `interpss_case_copy` so the stored case stays pristine. Call `interpss_case_copy` again
  (or reload the base) if you need the file's own dispatch back.

After a **CopiedCase** OptAdj run (**0.9.5+**), the **Diagram** tab’s branch hover adds
**`OptAdj Basecase Loading(%)`** / **`OptAdj N-1 Loading(%)`** from
`result/copied/<stem>_copy_DF_optadj_branch.csv` (family from `loadingType`, **0.9.10+**). Basecase
result source no longer shows OptAdj lines. For Diagram generation and draw.io editing, see
[oneline_diagram_user_guide.md](oneline_diagram_user_guide.md).

### Case selection

When you do not name a case, tools resolve in this order:

1. The `case` argument in the tool call (if the agent passed one)
2. The case currently selected in the InterPSS tab
3. The case already held in the embedded bridge

You can name a case as:

| Form                       | Example                                             |
| -------------------------- | --------------------------------------------------- |
| Workspace-relative path    | `data/ieee/Ieee118Bus/ieee118.ieee`                 |
| BPA Dat case (0.7.1+)      | `data/bpa/ieee9/IEEE9.dat` (`.DAT` is accepted too) |
| Path with `wspace/` prefix | `wspace/data/ieee/Ieee14Bus/ieee14.ieee`            |
| Preset label               | `IEEE 118-bus`, `IEEE 14-bus`, `Texas 2K-bus`       |

`interpss_case_load` is a **no-op** (`alreadyLoaded: true`) when the bridge already holds that exact case — it does not re-parse. To force a re-parse of the same case, use the tab’s **Load** button (or `reload: true` on a script run).

### Typical workflows

#### Load → ACLF

```text
/ipss-case-load @wspace/data/ieee/Ieee118Bus/ieee118.ieee
/ipss-case-aclf
```

After a successful ACLF in Chat, the tool card can show **Explore results** (Bus / Branch / Gen / Load) and a **Report** button for the AC Loadflow Markdown report — similar to the InterPSS tab explorers. 

![DSH Chat ACLF](../image/ipss-dsh-chat-aclf.png)

That Chat **Report** always generates the AC Loadflow report (`reportType: aclf`), even if a contingency CSV also exists; use the InterPSS tab **Report** button when you want the contingency-based auto pick (NERC vs ACLF).

#### Summary and rankings

```text
Summarize the current case
Find the 10 lowest voltage buses
Find the largest generation / loads / branch flows
```

Notes:

- Summary reads the **in-memory** model. For solved values, run ACLF first.
- Branch ranking is by flow **magnitude**, not rating loading. For `Loading%`, ask about the branch result CSV (or use the tab explorer).
- Successful summary calls show **no tool card** by design — the agent’s chat reply is the summary.

#### What-if with a Groovy script

Scripts live under the case folder’s `scripts/` directory (for example `data/ieee/Ieee14Bus/scripts/`). The script **edits** the held model in place and does not solve; run ACLF afterward when you need solved results.

```text
/ipss-case-load @wspace/data/ieee/Ieee14Bus/ieee14.ieee @wspace/data/ieee/Ieee14Bus/scripts/ieee14_adjBus14.gvy
/ipss-case-aclf
```

Important:

- Edits are **not** rolled back. To reset, ask to reload the case (`reload: true` on the script tool) or load another case and come back.
- Running the same relative change twice applies it twice unless the script sets absolute values.
- Loading a **different** case replaces the held model — any prior ACLF solution or script edits on the old case are gone.
- Only run scripts you trust.

To size load-Q changes from `dV/dQ` and move bus voltages into a band (IEEE14 Bus14 / Bus13 examples), see [loadflow-adjustment-user-guide.md](loadflow-adjustment-user-guide.md).

### Chat vs InterPSS tab vs batch Chat

|                           | InterPSS tab               | DSH Chat (this section)                                            | Batch Chat (`/ipss-sim`)             |
| ------------------------- | -------------------------- | ------------------------------------------------------------------ | ------------------------------------ |
| Model                     | In-memory bridge           | Same in-memory bridge                                              | Separate Java CLI process            |
| Load                      | **Load** always re-parses  | Tools reuse the held case when possible; picker mirrors the bridge | Fresh process per run                |
| ACLF / explorers / report | Buttons and dialogs        | Tools + ACLF card (ACLF report only)                               | CLI writes files under `result/`     |
| Contingency (CA) / NERC   | **CA** dialog + **Report** | `interpss_run_ca` / `$ipss-case-ca`; NERC via tab **Report**       | Full ACLF + CA + NERC workflow       |
| What-if scripts           | —                          | `interpss_run_gvy` / `$ipss-case-script`                           | Edit case files or use CLI workflows |

### Tips

- Prefer naming the case when the tab selection might be stale (`source` in the tool result tells you: `argument`, `selection`, or `bridge`).
- ACLF options still come from the case-folder `config/aclf_run.json` when present, otherwise `config/aclf_run.json` (same as the tab gear dialog).
- Large PSS/E cases (for example Texas 2K) can take minutes in Chat ACLF — wait for the tool card to settle.
- If a tool says the bridge is unavailable, rebuild the uber JAR and restart `dsh web` (see [Setup.md](../../Setup.md) / `scripts/setup-java-bridge.sh`).
- Very large cases need enough JVM heap; the plugin bridge uses `-Xmx8g` (0.3.20+; reliably applied from **0.8.24+**).
- After a GUI run, check `wspace/logs/ipss.agent.log` for the embedded bridge RollingFile (**0.8.22+**).

## Tips and troubleshooting

| Symptom                                        | What to check                                                                                                            |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| “InterPSS is not available in this workspace…” | Workspace `README.md` first H1 must be exactly `iPSS Agent`.                                                             |
| **ACLF** / **CA** greyed out                   | Click **Load** successfully first.                                                                                       |
| Case picker empty                              | No matching `.ieee`, `.raw`/`.RAW`, or `.dat`/`.DAT` (BPA, 0.7.1+) under `wspace/data` for the selected format.          |
| CA dialog custom pick errors                   | Pick a case-folder `.json` with a `contingencies` or `monitored_branches` array; check the green count / red error line. |
| Tab picker shows a different case than Chat    | Update the plugin to 0.3.19+ (picker mirrors the bridge), or pass `case` explicitly in Chat.                             |
| **Report** greyed out                          | No converged result CSVs yet — run ACLF (and CA for NERC).                                                               |
| Gear disabled                                  | Load a case first.                                                                                                       |
| Adj/Ctrl Setting tab disabled                  | Enable **Include Adjustments/Controls** on the Main options tab.                                                         |
| Chat load did not re-parse the same case       | Expected — use the tab **Load** button to force a re-parse.                                                              |
| No `wspace/logs/ipss.agent.log` after a run    | Needs plugin **0.8.24+** and an app restart so the JVM boots with `-Dipss.log.file=…/wspace/logs/ipss.agent.log`.        |
| Workspace **New Folder** / **Add File** greyed | Right-click a **folder** (or empty tree), not a file row (**0.8.19+**).                                                  |

### Related

- Diagram tab / one-line generation — [oneline_diagram_user_guide.md](oneline_diagram_user_guide.md)
- Ontology tab and query contract — [VOCABULARY.md](../ontology/VOCABULARY.md) / [QUERY_CONTRACT.md](../ontology/QUERY_CONTRACT.md)
- OptAdj method and IEEE39 anchors — [gen_opt_adjustment.md](../gen_opt_adjustment.md)
- Load-Q / OptAdj user workflows — [loadflow-adjustment-user-guide.md](loadflow-adjustment-user-guide.md)
- InterPSS DSH Chat tools (developer reference) — [interpss-tools.md](../interpss-tools.md)
- Current package **1.2.1** (OptAdj scan default 80 % for N-1/combined, copy-first OptAdj result queries with settings read from `config/opt_adj_run.json`, ontology contract v6 with entity-ID search and `PTDF`; 1.2.0 added the ontology expansion, CGSF, copy-consistent results; 1.1.1 added the Ontology tab; 1.1.0 added the Codex Desktop plugin; 1.0.1 added standalone `interpss-mcp`) — [Release-V1.2.1.md](../release_note/Release-V1.2.1.md)
- Codex Desktop — [codex_plugin_user_guide.md](../codex/user_guide/codex_plugin_user_guide.md) / [codex-desktop-plugin.md](../codex/codex-desktop-plugin.md)
- Batch Chat / `/ipss-sim` — [batch_chat_user_guide.md](batch_chat_user_guide.md)
- Interactive HTML dashboards and NERC slide decks — see the README Reference table (nerc-report-html / nerc-report-slides skills)
- Install or update the plugin — [InstallDSHPlugin.md](../../InstallDSHPlugin.md) (install the `1.2.1` tarball)
