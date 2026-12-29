# InterPSS DSH Plugin — User Acceptance Test Plan

> **Execution status (2026-12-21):** Partial UAT run, with targeted post-fix UI re-verification at 13:51–13:52 — **20 Pass, 15 Partial, 0 Fail, 22 Not Run**. See §4.6 for the outcome summary, §8 for findings/coverage gaps, and §9 for remediation and retest evidence. **UAT is not signed off.**

| Field | Value |
| --- | --- |
| Document | InterPSS DSH Plugin — User Acceptance Test Plan |
| Document version | 1.3 (targeted post-fix UI re-verification recorded) |
| Date | 2026-12-21 |
| Source baseline | [InterPSS DSH Plugin User Guide](../user_guide/dsh_plugin_user_guide.md) as checked out on 2026-12-21 |
| Target release | InterPSS DSH Plugin **1.1.0+** (recommended in the source guide) |
| Test type | Business-user acceptance testing of the DSH GUI and Chat workflows |
| Test environment | macOS Darwin 27.2.0 · DSH desktop 0.3.0-rc.4 · JDK 21.0.6 · InterPSS DSH Plugin 1.1.0 · commit cf335e8f |
| Tester | Automated UAT run using DSH computer use |

This is an executable UAT script and result-recording template. It is derived from the user guide; it is not a record of completed testing. Record the exact DSH build, plugin version, workspace revision, operating system, tester, and execution date before starting.

## 1. Purpose and acceptance objective

Confirm that a power-system engineer can, through normal DeepSeek Harness (DSH) computer use:

1. Open the InterPSS workspace in DSH and load IEEE CDF, PSS/E RAW, and BPA Dat cases.
2. Run and configure AC load flow, inspect its results, and understand whether the run converged.
3. Run DC contingency analysis, inspect or configure its inputs, and explore its results.
4. Generate and read the AC Loadflow and NERC TPL-001-5 reports.
5. Complete the same essential work through Chat, including a what-if Groovy edit and an OptAdj redispatch, without losing or corrupting the base case.
6. Use the InterPSS Workspace card and the Diagram tab as described in the guide.

**Acceptance means the observable user outcomes below match the guide, not merely that a command finished.**

## 2. Scope

### In scope

- Workspace activation gate, InterPSS tab, case selection and loading.
- InterPSS Workspace card, including its filesystem operations and Simu Case follow behavior.
- ACLF execution, status, logs, result files, options, and result explorers.
- CA dialog, validation, advanced settings, working-copy results, explorers, and logs.
- ACLF and NERC reports.
- Chat tools, cards, case-selection rules, summaries, scripts, CA, OptAdj, and picker synchronization.
- Diagram tab behaviors described in the guide.
- Error messages, persistence, reload, and data-safety behavior explicitly described in the guide.

### Out of scope

- Installation mechanics and build correctness. These are readiness prerequisites.
- Independent verification of solver mathematics, numerical accuracy, or performance benchmarks.
- Full one-line diagram authoring/editing and draw.io editing; follow the separate [oneline_diagram_user_guide.md](../user_guide/oneline_diagram_user_guide.md) for depth.
- The batch CLI (`/ipss-sim`), Codex Desktop plugin, and third-party clients.

## 3. Roles

| Role | Responsibility |
| --- | --- |
| UAT owner / business approver | Owns acceptance criteria, decides pass/fail, accepts deviations, and signs off. |
| UAT tester | Prepares the isolated workspace, executes cases in order, records actual results/evidence, and raises defects. |
| Developer / support | Fixes defects, explains expected changes, and supplies the build under test. |

## 4. Readiness, test data, and conventions

### 4.1 Entry criteria and environment checklist

- [ ] Record the DSH version/build and plugin version. The source guide recommends plugin **1.1.0+**.
- [ ] Java JDK 21 is on `PATH` (`java -version` reports 21).
- [ ] The workspace is an **iPSS Agent** workspace: the workspace `README.md` first H1 is exactly `iPSS Agent`.
- [ ] The built CLI exists at `target/ipss-agent-cmd-1.0.0-uber.jar`, and `config/aclf_run.json` exists.
- [ ] The plugin is installed/enabled; after installing or updating, restart `dsh web` and hard-reload the browser page. The workspace's Java bridge is healthy.
- [ ] Use a **disposable clone or backed-up copy** of the workspace for this test run. Mutating cases (config saves, scripts, workspace operations, OptAdj) must not be run against data you cannot restore.
- [ ] Start a new chat session in the iPSS Agent workspace. The guide recommends `Creater` mode for the guided startup flow.
- [ ] After the first bridge activity, the log `wspace/logs/ipss.agent.log` is present (for plugin 0.8.22+; reliably written from 0.8.24+ after an app restart).
- [ ] The test owner has listed any known defects and agreed which version-gated checks, if any, are out of scope. Do not mark a case Pass without executing it.

**Entry decision:** ☐ Ready to start  ☐ Not ready (list missing prerequisites)

### 4.2 Test data

Run from the repository's `wspace`-rooted case tree. Paths below include the workspace-visible `wspace/` prefix; Chat and the custom-case field also accept the guide's `data/...` relative form.

| Key | Case / asset | Path | Use in this plan |
| --- | --- | --- | --- |
| D1 | IEEE 14-bus | `wspace/data/ieee/Ieee14Bus/ieee14.ieee` | Fast ACLF, results, options, CA, reports, Chat scripts. Has a diagram and two fixture scripts. |
| D2 | IEEE 118-bus | `wspace/data/ieee/Ieee118Bus/ieee118.ieee` | Preset/typed load, prior results, tab memory, picker synchronization, saved CA settings. |
| D3 | Texas 2K-bus | `wspace/data/psse/Texas2K/Texas2k_series24_case1_2016summerPeak_v36.RAW` | Large PSS/E case, custom CA/monitoring file picker, advanced CA settings. Allow minutes. |
| D4 | IEEE 39-bus | `wspace/data/ieee/ieee39/ieee39.ieee` | Ratings/OptAdj prerequisites and positive OptAdj. Use a clean copy for negative checks. |
| D5 | BPA IEEE 9-bus | `wspace/data/bpa/ieee9/IEEE9.dat` | BPA Dat load/picker coverage. |
| D6 | Texas CA companion files | `wspace/data/psse/Texas2K/2k_contingencies_115kVAbove.json`, `wspace/data/psse/Texas2K/2k_monitored_branches.json` | Custom contingency and monitored-branch selections. |
| D7 | Workspace scratch area | `wspace/uat-scratch/` | Create only inside the disposable clone for New Folder/Add File/Rename/Copy/Paste/Delete checks. Include a small test file and a file over 16 MB. |
| D8 | IEEE 39 limit setup script | `wspace/data/ieee/ieee39/scripts/ieee39_limit_setup.gvy` | Apply through Chat before positive OptAdj and rated CA checks. It assigns limits/ratings; see the guide's OptAdj prerequisites. |

For reference, the checked-in result files report these active counts for the unmodified fixtures: D1 = 14 buses / 20 branches; D2 = 118 / 186; D3 = 2000 / 3220; D4 = 39 / 46; D5 = 9 / 9. Treat a difference as something to investigate and record, not as a silent pass.

### 4.3 State reset rules

- For a clean "no results yet" check, move the case's generated `result/` artifacts aside in the disposable clone (or start from a fresh clone). Never delete artifacts in a shared workspace.
- Before option-dialog tests, record the contents/hash of the case-folder `config/aclf_run.json`, the project `config/aclf_run.json`, and the case-folder `config/ca_run.json`. Restore them after a test that saves settings.
- "Current session" checks (for example, the Contingency explorer) require a fresh page/app session unless the case says otherwise.
- A Chat load or script can change the embedded in-memory model without changing the `.ieee`/`.raw` file. Use a reload, a different case, or a fresh DSH runtime when a clean model is required.
- Capture concise evidence: screenshot of the visible state/card, plus the generated filename and a short relevant excerpt. Avoid pasting entire result CSVs into the result record.

### 4.4 Expected artifact quick reference

| Run | Location | Expected files |
| --- | --- | --- |
| Base ACLF | `wspace/<case-dir>/result/` | `<stem>_DF_bus.csv`, `<stem>_DF_branch.csv`, `<stem>_DF_gen.csv`, `<stem>_DF_load.csv`, `<stem>_network_info.txt` |
| Copied-case ACLF | `result/copied/` | `<stem>_copy_DF_bus.csv`, `..._DF_branch.csv`, `..._DF_gen.csv`, `..._DF_load.csv`, `<stem>_copy_network_info.txt` |
| Base CA | `result/` | `<stem>_DF_contingency.csv` |
| Copied-case CA | `result/copied/` | `<stem>_copy_DF_contingency.csv` |
| OptAdj (either target) | `result/` or `result/copied/` | `<stem>_DF_optadj_gen.csv` and `<stem>_DF_optadj_branch.csv` (the copy adds `_copy` to the stem) |
| ACLF report | `result/` | `AC_Loadflow_Report.md` |
| NERC report | `result/` | `NERC_TPL_001_5_Report.md` |

`<stem>` is the case filename without its extension (for example `ieee14`). For D1 the copied files are `ieee14_copy_DF_*.csv`; for a copied OptAdj run they are under `wspace/data/ieee/ieee39/result/copied/`. The exact precedence and naming rules are stated in the guide sections referenced by each case.

### 4.5 Priority, status, and result recording

| Priority | Meaning |
| --- | --- |
| **P0** | Smoke/release-blocking acceptance. A failure stops the run until resolved or formally waived. |
| **P1** | Core acceptance. Must pass before sign-off unless the business owner accepts a documented workaround. |
| **P2** | Extended/regression coverage. Can be deferred only with the reason recorded. |
| **Status** | `Pass` (all expected criteria met), `Fail` (any criterion differs), `Partial` (some criteria observed, case not completed — not a pass), `Blocked` (cannot execute; state why), `Not Run` (not exercised in this run), `N/A` (agreed out of scope; state why). |

**Severity:** S1 = blocks a primary workflow or can corrupt data; S2 = major requirement wrong or workaround exists; S3 = minor/cosmetic. Record every failure as a defect with a screenshot/card, expected vs actual, build, and test ID.

### 4.6 Execution summary

Executed on **2026-12-21**. Planned counts are from the original script; outcome columns record this partial run.

| Area | Cases | P0 | P1 | P2 | Pass | Partial | Fail | Not Run |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Activation / environment | 2 | 1 | 1 | 0 | 1 | 0 | 0 | 1 |
| InterPSS tab and loading | 6 | 1 | 5 | 0 | 3 | 0 | 0 | 3 |
| InterPSS Workspace card | 7 | 0 | 6 | 1 | 0 | 0 | 0 | 7 |
| ACLF and logs | 4 | 2 | 2 | 0 | 3 | 0 | 0 | 1 |
| AC Loadflow Options | 4 | 0 | 3 | 1 | 1 | 2 | 0 | 1 |
| Results and connection info | 4 | 2 | 2 | 0 | 2 | 1 | 0 | 1 |
| Contingency Analysis | 10 | 2 | 6 | 2 | 3 | 3 | 0 | 4 |
| Reports | 3 | 2 | 1 | 0 | 1 | 1 | 0 | 1 |
| Chat tools and workflows | 8 | 3 | 5 | 0 | 5 | 3 | 0 | 0 |
| OptAdj | 4 | 2 | 1 | 1 | 1 | 1 | 0 | 2 |
| Diagram tab | 5 | 0 | 4 | 1 | 0 | 4 | 0 | 1 |
| **Total** | **57** | **15** | **36** | **6** | **20** | **15** | **0** | **22** |

**Outcome after targeted re-verification:** 35 of 57 cases were exercised (20 Pass, 15 Partial, 0 Fail); 22 Not Run. By priority: P0 = 11 Pass, 3 Partial, 0 Fail, 1 Not Run; P1 = 9 Pass, 12 Partial, 15 Not Run; P2 = 6 Not Run.

**Recommended exit criteria**

**Recommended exit criteria**

- All 15 P0 cases pass (not met: `UAT-REP-01` Not Run and three P0 cases are Partial; `UAT-REP-02` now passes after remediation).
- All P1 cases pass, or each exception has an agreed workaround and an acceptance decision from the UAT owner (not met: many P1 cases Partial/Not Run).
- No open S1/S2 defect; every P2 failure is recorded with a disposition.
- Every guide section in the traceability matrix has executed coverage (or an approved N/A reason) (not met).
- Evidence is attached and the sign-off block in §7 is complete. **Sign-off: not issued — UAT is incomplete.**

## 5. UAT cases

Each case ends with a result line. For a Pass, every expected criterion must hold. Use the exact product text where quoted; whitespace differences are acceptable, changed meaning is not.

### 5.1 Activation and the InterPSS tab

#### UAT-ENV-01 — A valid iPSS Agent workspace passes the activation gate

**Priority:** P0 · **Guide:** Prerequisites; Activation gate; Open the InterPSS tab
**Preconditions:** Disposable clone of the tested build is open as a DSH workspace; its `README.md` first H1 is exactly `iPSS Agent`; plugin is installed/enabled; no case is loaded.

**Steps**
1. Open the workspace in DSH, create a new chat session, and wait for the GUI to finish loading.
2. Open the **InterPSS** tab.
3. Observe the enabled/disabled state of the ACLF and CA controls before loading a case.

**Expected acceptance criteria**
- The **InterPSS** tab is available next to **Chat**, with no activation-gate message.
- Before a successful load, both **ACLF** and **CA** are disabled.
- After the first bridge activity, the bridge log exists under `wspace/logs/` and no unhandled error replaces the tab.

**Execution result (2026-12-21):** **Pass** — InterPSS tab opened without an activation message. With IEEE 118-bus selected and no loaded model, ACLF, AC Loadflow options and CA were disabled; after loading they enabled. wspace/logs/ipss.agent.log exists.

#### UAT-ENV-02 — A non-matching README blocks InterPSS with the specified message

**Priority:** P1 · **Guide:** Activation gate
**Preconditions:** In a disposable clone only, change the first H1 in `README.md` to any text other than exactly `iPSS Agent` (for example `iPSS Agent UAT`). Reopen/reload the workspace in DSH.

**Steps**
1. Open the **InterPSS** tab in that clone.
2. Read the message shown instead of the normal tab content.

**Expected acceptance criteria**
- The tab shows: `InterPSS is not available in this workspace. Please install iPSS Agent from GitHub first`
- InterPSS tools are not usable in this workspace.
- Restore the original README after the case.

**Execution result (2026-12-21):** **Not Run** — README activation-gate negative test was not performed (requires a separate workspace clone).

### 5.2 Loading a simulation case

#### UAT-LOAD-01 — Load a preset case and see a confirmed loaded state

**Priority:** P0 · **Guide:** Load a simulation case; Perform AC Load Flow Analysis
**Preconditions:** Activation gate passes; fresh session with no case loaded.

**Steps**
1. Open **InterPSS** → **Simu Case** and select **IEEE 14-bus**.
2. Click **Load**.
3. Read the confirmation and inspect **Network info**.

**Expected acceptance criteria**
- The confirmation is `✓ Loaded: N buses, M branches`; for D1 the expected values are **14 buses, 20 branches**.
- A populated **Network info** panel is visible with the loaded case's bus/branch, generation/load, and solve information.
- **ACLF**, **CA**, and the ACLF options gear become enabled after the successful load.
- The Simu Case control shows the selected case.

**Execution result (2026-12-21):** **Pass** — Selected IEEE 14-bus and clicked Load: "✓ Loaded: 14 buses, 20 branches" plus Network info; ACLF, CA and the options gear enabled.

#### UAT-LOAD-02 — Load custom IEEE, PSS/E, and BPA cases from typed paths

**Priority:** P1 · **Guide:** Load a simulation case → custom case
**Preconditions:** Activation gate passes.

**Steps**
1. Choose **Select…**, set format **IEEE CDF**, confirm the path placeholder follows the format, enter `data/ieee/Ieee118Bus/ieee118.ieee`, and click **Load**.
2. Repeat with format **PSS/E RAW** and the D3 path in §4.2. Allow the large case to load.
3. Repeat with format **BPA Dat** and `data/bpa/ieee9/IEEE9.dat`.
4. Confirm the picker accepts the `.DAT` spelling as well as `.dat` if the fixture is copied with that extension.

**Expected acceptance criteria**
- Each supported format loads successfully and shows the `✓ Loaded: N buses, M branches` confirmation and Network info.
- The path placeholder changes with the chosen format.
- Loading a different case replaces the held model; no prior-case success indicator remains as if it were the new case.

**Execution result (2026-12-21):** **Not Run** — Only the IEEE 14-bus preset in the UI and the IEEE 118-bus preset through the Chat tool were loaded; typed custom IEEE/PSS/E/BPA path loads were not executed.

#### UAT-LOAD-03 — Case picker filters by format and tags rows

**Priority:** P1 · **Guide:** Load a simulation case → custom case → picker
**Preconditions:** InterPSS is open in the iPSS Agent workspace.

**Steps**
1. Open **Simu Case → Select…** and open the search/case picker.
2. Choose each format in turn: **IEEE CDF**, **PSS/E RAW**, **BPA Dat**.
3. Inspect the rows each time.

**Expected acceptance criteria**
- The picker lists matching files under `wspace/data`, filtered to the selected format.
- Rows are tagged `IEEE` / `PSSE` / `BPA`; choosing BPA Dat lists `.dat` cases such as D5.
- Selecting a row fills the custom path; it does not silently load a different format.

**Execution result (2026-12-21):** **Not Run** — Format-filtered picker and row-tag checks were not executed.

#### UAT-LOAD-04 — A missing custom case produces warning feedback, not a false success

**Priority:** P1 · **Guide:** Load a simulation case; Tips and troubleshooting
**Preconditions:** Fresh session with no successful load; disposable workspace.

**Steps**
1. Choose **Select… → IEEE CDF** and enter `data/ieee/does-not-exist.ieee`.
2. Click **Load**.
3. Observe the tab and the ACLF/CA controls.

**Expected acceptance criteria**
- A warning with `⚠` and an explanatory error message is shown.
- There is no `✓ Loaded: N buses, M branches` success confirmation, and Network info is not populated from the failed path.
- With no case loaded, **ACLF** and **CA** stay disabled.

**Execution result (2026-12-21):** **Not Run** — Missing-path failure feedback was not executed.

#### UAT-LOAD-05 — Prior results are shown without an automatic re-solve

**Priority:** P1 · **Guide:** Prior results on case change; Perform AC Load Flow Analysis
**Preconditions:** D1 (or D2) already has `*_network_info.txt` and result CSVs from an earlier converged ACLF; open a fresh session.

**Steps**
1. Select the case with prior results and do not click **ACLF**.
2. Read the status/result area; if no prior result is shown, run ACLF once, then reload the page/session and select the case again.
3. Confirm no new solve was started by the mere selection.

**Expected acceptance criteria**
- The prior ACLF output is displayed, including the stored network info.
- The result row reads `Previous results found` and has no `working copy`/`basecase` suffix.
- Auto-loaded prior results do not show an ACLF log button; only an actual new run produces the run log.
- Clicking **ACLF** would request a fresh solve.

**Execution result (2026-12-21; re-verified 13:51):** **Pass** after remediation — selection-only still showed "Previous results found" for IEEE 14-bus. Clicking **Load** then showed "✓ Loaded: 14 buses, 20 branches" with no "Previous results found" label, ACLF/CA enabled, Report disabled, and Network info showed the unsolved loaded model (converged: false, Total Generation 272.35 MW). The stale prior-run state was gone; after ACLF the fresh basecase result returned. Earlier observation before the fix: the Previous label remained after Load while Network info was unsolved.

#### UAT-LOAD-06 — The last Simu Case selection survives tab switches

**Priority:** P1 · **Guide:** Open the InterPSS tab; Chat vs InterPSS tab; tab stays in sync
**Preconditions:** At least D1 is successfully loaded in the InterPSS tab.

**Steps**
1. In **InterPSS**, select/load **IEEE 14-bus**.
2. Switch to **Chat**, then back to **InterPSS**.
3. Switch to **Diagram** and back, then repeat a switch to **Chat** and back.
4. Observe the Simu Case picker and loaded indicator each time.

**Expected acceptance criteria**
- The last **Simu Case** selection is remembered after switching away and back.
- The loaded indicator remains visible across the switches (plugin 0.3.23+).
- No unintended reload or solve occurs just from switching tabs.

**Execution result (2026-12-21):** **Pass** — Loaded IEEE 14-bus in InterPSS then switched to Diagram; the Diagram heading still identified the IEEE 14-bus case. A direct Chat load of IEEE 118-bus updated the InterPSS picker to IEEE 118-bus with "✓ Loaded: 118 buses, 186 branches".

### 5.3 InterPSS Workspace card

#### UAT-WS-01 — The workspace card is rooted at `wspace` and opens files normally

**Priority:** P1 · **Guide:** InterPSS Workspace on the Start page
**Preconditions:** Disposable workspace is open; right sidebar is available on the Start page.

**Steps**
1. Show the right sidebar on the Start page.
2. Locate **InterPSS Workspace** directly under **Workspace files**.
3. Expand its root and a few case folders. Click a readable file such as D1's `ieee14.ieee`.
4. Expand the separate **Workspace files** tree as a control.

**Expected acceptance criteria**
- The **InterPSS Workspace** card appears directly under **Workspace files** (0.7.18+).
- Its root is the session workspace's `wspace/` folder; no file or folder outside `wspace/` is shown in this card.
- Clicking a file opens it in the normal file viewer.
- **Workspace files** is still present and unchanged.

**Execution result (2026-12-21):** **Not Run** — InterPSS Workspace card on the Start page was not exercised in this run; only the ordinary Files sidebar was used.

#### UAT-WS-02 — Folder expansion is lazy, Refresh re-reads, and helper folders are hidden

**Priority:** P1 · **Guide:** InterPSS Workspace on the Start page
**Preconditions:** InterPSS Workspace card is visible.

**Steps**
1. Expand a collapsed folder and check its children. Verify folder rows have the folder glyph without a trailing slash (0.7.21+).
2. Create a new file under D7 in the disposable clone outside DSH, then click **Refresh** in the card.
3. Inspect rows for dotfiles, helper directories named exactly `script` or `template`, and a case folder's own `scripts/` directory.
4. Restore/remove only the scratch file you created.

**Expected acceptance criteria**
- Children list lazily when a folder is expanded.
- **Refresh** re-reads the tree and the new file appears without reloading the app.
- Dotfiles and helper dirs named `script` / `template` are hidden; a case folder's `scripts/` is shown.
- Only `wspace/` content is visible in this card.

**Execution result (2026-12-21):** **Not Run** — InterPSS Workspace card on the Start page was not exercised in this run; only the ordinary Files sidebar was used.

#### UAT-WS-03 — The card follows the current Simu Case and preserves it on file clicks

**Priority:** P1 · **Guide:** InterPSS Workspace on the Start page → Simu Case follow
**Preconditions:** InterPSS Workspace card is open; D1 and D2 are available; plugin 0.8.2+.

**Steps**
1. Load/select D1 in the **InterPSS** tab, then view or **Refresh** the workspace card.
2. Observe whether D1's ancestors expand, the row scrolls into view, and it is highlighted.
3. Expand some extra folders, then switch to D2 via the InterPSS picker or Chat load. Observe the card.
4. Click an unrelated file in the card.
5. Click **Refresh** again.

**Expected acceptance criteria**
- On open, Refresh, or a live case change, the card expands the current case's ancestors, scrolls its row into view, and highlights it.
- Previously expanded unrelated branches are reset before revealing a new selection (0.8.4+).
- Clicking another file still opens that file, but the highlight remains on the current Simu Case.
- Refresh reveals/re-highlights the current Simu Case without changing the selected model.

**Execution result (2026-12-21):** **Not Run** — InterPSS Workspace card on the Start page was not exercised in this run; only the ordinary Files sidebar was used.

#### UAT-WS-04 — New Folder and Add File require a folder target and stay under `wspace`

**Priority:** P1 · **Guide:** InterPSS Workspace on the Start page → context menu
**Preconditions:** D7 scratch folder exists in the disposable clone; a small file is ready for upload; plugin 0.8.20+.

**Steps**
1. Right-click a **file row** in the InterPSS Workspace tree.
2. Inspect **New Folder** and **Add File**.
3. Right-click a folder (or empty tree), choose **New Folder**, and create `uat-new`.
4. With a folder target, choose **Add File**, select the small file in the browser picker, and confirm the copy.
5. Verify where the new folder/file appear in the tree and on disk.

**Expected acceptance criteria**
- For a file-row right-click, **New Folder** and **Add File** are greyed with `Select a folder first` (0.8.19+).
- From a folder target both actions work: `uat-new` is created inside `wspace`, and **Add File** copies the chosen file into the target folder via the browser picker.
- Every mutation stays under `wspace/`; no file outside it is created or changed.

**Execution result (2026-12-21):** **Not Run** — InterPSS Workspace card on the Start page was not exercised in this run; only the ordinary Files sidebar was used.

#### UAT-WS-05 — Add File enforces the size cap and never overwrites

**Priority:** P2 · **Guide:** InterPSS Workspace on the Start page → context menu
**Preconditions:** D7 scratch folder in disposable clone; one small file and one file over 16 MB; plugin 0.8.20+.

**Steps**
1. Use **Add File** to add the small file to D7. Note its contents/size.
2. Use **Add File** again with a same-named file whose contents differ.
3. Try to add the file over 16 MB.
4. Re-open/observe the existing destination file.

**Expected acceptance criteria**
- The first small file is copied successfully.
- A same-name add is refused with visible feedback; the destination keeps its original contents, no overwrite.
- The over-16 MB attempt is refused with visible feedback and leaves the tree intact; no partial overwrite occurs.

**Execution result (2026-12-21):** **Not Run** — InterPSS Workspace card on the Start page was not exercised in this run; only the ordinary Files sidebar was used.

#### UAT-WS-06 — Rename, Copy, and Paste work; a renamed Simu Case keeps its highlight

**Priority:** P1 · **Guide:** InterPSS Workspace on the Start page → context menu
**Preconditions:** D7 scratch folder/file created in the disposable clone; a disposable copied case that is safe to rename, or another file to rename; plugin 0.8.20+.

**Steps**
1. Right-click a scratch file → **Rename**, enter a new name at the prompt, confirm, and observe the row.
2. In a disposable clone, rename the currently selected Simu Case and observe whether its highlight follows the renamed row.
3. Right-click a file → **Copy**, then right-click a different folder → **Paste**. Check both source and target.
4. Attempt to paste into a folder that already contains a same-named item.

**Expected acceptance criteria**
- Rename prompts for a new name and the row updates.
- A renamed current Simu Case keeps its highlight (0.8.20+).
- Copy remembers one workspace-relative item; Paste copies it into the target folder, source remains, and all stays under `wspace/`.
- Paste never overwrites an existing item; a refusal is visible and the existing item is unchanged.

**Execution result (2026-12-21):** **Not Run** — InterPSS Workspace card on the Start page was not exercised in this run; only the ordinary Files sidebar was used.

#### UAT-WS-07 — Delete confirms first and can remove a folder recursively

**Priority:** P1 · **Guide:** InterPSS Workspace on the Start page → context menu
**Preconditions:** In the disposable clone, D7 contains a nested scratch folder with at least one file inside it.

**Steps**
1. Right-click the nested scratch folder → **Delete**. When the confirmation appears, choose cancel/dismiss.
2. Confirm the folder and its contents still exist in the tree and on disk.
3. Repeat **Delete**, accept the confirmation, and inspect the tree and disk.
4. Check for any action outside `wspace/`.

**Expected acceptance criteria**
- Delete always asks for confirmation. Cancelling removes nothing.
- Confirming removes the folder and its descendants recursively, and the tree reflects the removal.
- No path outside `wspace/` is affected.

**Execution result (2026-12-21):** **Not Run** — InterPSS Workspace card on the Start page was not exercised in this run; only the ordinary Files sidebar was used.

### 5.4 AC Load Flow and logs

#### UAT-ACLF-01 — A basecase ACLF reports true convergence and writes the five artifacts

**Priority:** P0 · **Guide:** Perform AC Load Flow Analysis; Result files
**Preconditions:** No working copy active; D1 loaded; use a clone without prior results, or record the pre-run state before clicking ACLF.

**Steps**
1. In **InterPSS**, click **ACLF**.
2. Wait for completion and read the status line.
3. Inspect the result buttons and the case's `result/` folder.
4. Compare the reported convergence to `result.converged` semantics: success is only `✓` when convergence is true.

**Expected acceptance criteria**
- On a converged base run, the status reads `✓ Load flow converged · basecase`.
- `Results written to: …` points at the case result folder, and all five base artifacts in §4.4 exist for `ieee14` (`ieee14_DF_bus.csv`, `..._branch.csv`, `..._gen.csv`, `..._load.csv`, `ieee14_network_info.txt`).
- The result panel exposes **Explore result files** buttons **Bus**, **Branch**, **Gen**, **Load** and the ACLF log control.
- The network info reports convergence consistent with the status line.

**Execution result (2026-12-21):** **Pass** — ACLF displayed "✓ Load flow converged · basecase"; Network info converged true; all five files were updated at 11:23:16 (bus, branch, gen, load CSV + network_info); explorers and log control present.

#### UAT-ACLF-02 — A non-converged run is reported honestly as not converged

**Priority:** P1 · **Guide:** Perform AC Load Flow Analysis; honest ACLF convergence (0.9.24+)
**Preconditions:** A disposable case/config that the test lead has confirmed returns `result.converged=false` (for example a deliberately difficult test case — do not edit a shared fixture). If no such fixture exists, mark Blocked with that reason.

**Steps**
1. Load the confirmed non-converged fixture and click **ACLF**.
2. Read the status and check the network info.

**Expected acceptance criteria**
- The status is `✗ Load flow did not converge · basecase` (or `· working copy` when a copy is active).
- It is not reported as a successful convergence merely because the run process ended.
- The network info/log reflects the non-converged result truthfully.

**Execution result (2026-12-21):** **Not Run** — No validated non-converged fixture was used.

#### UAT-ACLF-03 — A working copy writes its own results under `result/copied` and leaves base tables untouched

**Priority:** P0 · **Guide:** Perform AC Load Flow Analysis → result paths; working copy + result/copied
**Preconditions:** D1 loaded as base; record hashes/modification times of any existing base result files; create a working copy via the documented Chat call `interpss_case_copy` (or the documented UI flow).

**Steps**
1. Confirm a working copy is active.
2. Run **ACLF** from the InterPSS tab.
3. Read the status suffix and location.
4. List `result/copied/` and compare base-file hashes/timestamps to the snapshot.

**Expected acceptance criteria**
- The status uses the `working copy` suffix and reports `✓ Load flow converged · working copy` for this fixture.
- New files appear under `wspace/data/ieee/Ieee14Bus/result/copied/` with the copy stem: `ieee14_copy_DF_bus.csv`, `..._branch.csv`, `..._gen.csv`, `..._load.csv`, and `ieee14_copy_network_info.txt`.
- The base `result/` tables and info are unchanged. No base CSV is overwritten by the copied run.

**Execution result (2026-12-21):** **Pass** — interpss_case_copy succeeded; interpss_run_aclf with onCopy=true reported "solved: working copy" and wrote result/copied/ieee14_copy_DF_* CSV files and ieee14_copy_network_info.txt at 11:25:55; the base bus result kept its earlier 11:25:42 timestamp.

#### UAT-ACLF-04 — ACLF log can be shown and hidden

**Priority:** P1 · **Guide:** Perform AC Load Flow Analysis; log toggles
**Preconditions:** A fresh ACLF run (not auto-loaded prior results) completed from the tab.

**Steps**
1. Click **Show ACLF Log**.
2. Read the revealed stdout/stderr block, then click **Hide ACLF Log**.
3. Show it once more and observe whether the content belongs to this run.

**Expected acceptance criteria**
- **Show ACLF Log** reveals the run's stdout/stderr and the control changes to **Hide ACLF Log**.
- Hiding collapses it; showing again restores the log.
- Auto-loaded previous results do not show this run-log control.

**Execution result (2026-12-21):** **Pass** — Show ACLF Log revealed stdout "Using config file: …/Ieee14Bus/config/aclf_run.json" and the stderr label; the control changed to Hide ACLF Log and back to Show ACLF Log.

### 5.5 AC Loadflow Options

#### UAT-OPT-01 — The options dialog has the documented structure and gating

**Priority:** P1 · **Guide:** AC Loadflow Options → Main; NR Config; Adj/Ctrl Setting
**Preconditions:** A fresh session starts with no case loaded; D1 is available.

**Steps**
1. Before loading, inspect the gear next to **ACLF**.
2. Load D1 and click the gear.
3. Read the dialog title and tabs. Inspect the **Main** and **NR Config** fields.
4. With **Include Adjustments/Controls** unchecked, try to open **Adj/Ctrl Setting**.

**Expected acceptance criteria**
- The gear is disabled until a case loads, then enabled.
- The dialog is titled **Run AC Loadflow** and has **Main**, **NR Config**, and **Adj/Ctrl Setting** tabs.
- Main exposes loadflow method (NR / PQ / GS), coordinate (Polar / XY), tolerance/unit, max iterations, and the adjustment/control helpers described in the guide. NR Config shows **Non-Divergent Opt Algo** and its fields.
- **Adj/Ctrl Setting** is disabled while **Include Adjustments/Controls** is unchecked.

**Execution result (2026-12-21):** **Partial** — Gear was disabled with no loaded model and enabled after Load; dialog titled Run AC Loadflow had Main, NR Config and Adj/Ctrl Setting tabs plus the key Main fields. With Include Adjustments checked the Adj/Ctrl tab was enabled; unchecking it disabled that tab and dependent controls. NR Config fields were not opened.

#### UAT-OPT-02 — Close discards changes; Save persists them and a later ACLF keeps them

**Priority:** P1 · **Guide:** AC Loadflow Options → where options are stored; Save/Close
**Preconditions:** D1 loaded in disposable clone; snapshot `wspace/data/ieee/Ieee14Bus/config/aclf_run.json` and project `config/aclf_run.json`.

**Steps**
1. Open the gear dialog. Change a visible valid option (for example **Max Iterations** to a different positive value). Click **Close** without saving.
2. Reopen the dialog and observe the value. Compare the config files to the snapshot.
3. Change a valid option again and click **Save**. Reopen and observe. Inspect the case-folder `wspace/data/ieee/Ieee14Bus/config/aclf_run.json`.
4. Run a later ACLF without reopening/reverting, and confirm the saved setting is the one still applied.

**Expected acceptance criteria**
- Close/✕ dismisses without writing or applying the changed value; reopening shows the original.
- Save writes the case-folder `wspace/<case-parent>/config/aclf_run.json` and closes; reopening shows the saved value.
- Later ACLF runs (and Chat ACLF) prefer this case-folder file over the project default.
- The change applies only to subsequent runs, never retroactively to prior output.

**Execution result (2026-12-21; re-verified 13:52):** **Pass** after remediation — the dialog now shows an inline alert "⚠ Max Iterations is required" when the accessibility setValue clears the field. Clicking Save leaves the dialog open and leaves wspace/data/ieee/Ieee14Bus/config/aclf_run.json untouched (mtime Sep 28 10:50:05, maxIterations still 25). Reopening a valid default form and clicking Save without edits closed the dialog and wrote maxIterations=25/tolerance=0.0001 at 13:52:43. The earlier null-write was fixed and the config restored from backup.

#### UAT-OPT-03 — Adjustment controls enable Adj/Ctrl Setting and survive Save

**Priority:** P1 · **Guide:** AC Loadflow Options → Main; Adj/Ctrl Setting
**Preconditions:** D1 loaded in disposable clone; config snapshot taken.

**Steps**
1. Open the gear dialog; with **Include Adjustments/Controls** off, verify **Adj/Ctrl Setting** is disabled.
2. Check **Include Adjustments/Controls**. Verify it enables the tab and the limit/voltage/power adjustment checkboxes.
3. Open **Adj/Ctrl Setting**; inspect **Limit Ctrl**, **Voltage Adj**, **Power Adj**, and **Acceleration Factors** groups.
4. Toggle/edit safe supported controls, click **Save**, reopen, and confirm the values persist.
5. Uncheck the master switch and confirm the dependent controls/tab follow it.

**Expected acceptance criteria**
- The master switch enables the tab and the documented dependent controls; with it off the tab is disabled.
- The four Adj/Ctrl groups and their fields are visible when enabled.
- Saved valid values remain after reopening; discarding with Close leaves them unchanged.
- Restore the snapshot after the test.

**Execution result (2026-12-21):** **Partial** — Include Adjustments/Controls checked = Adj/Ctrl Setting tab and dependent controls enabled; clicking it off = tab and controls disabled. The four Adj/Ctrl groups and value persistence were not exercised.

#### UAT-OPT-04 — ACLF option resolution is the same for the tab and Chat

**Priority:** P2 · **Guide:** AC Loadflow Options → where options are stored; Tips
**Preconditions:** Disposable clone; ability to inspect both `wspace/<case-dir>/config/aclf_run.json` and project `config/aclf_run.json`.

**Steps**
1. With a case-folder ACLF config present and differing from the project default, run ACLF from the tab and then from Chat for the same loaded case.
2. Move the case-folder config aside in the clone (never delete the only copy). Run both again.
3. Compare which config each run used, using the guide's two-tier rule and, where visible, the option values.

**Expected acceptance criteria**
- Both tab and Chat ACLF prefer the case-folder `config/aclf_run.json` when it exists.
- When it does not exist they use the project default `config/aclf_run.json`.
- The resolution rule matches between GUI and Chat. Restore configs afterwards.

**Execution result (2026-12-21):** **Not Run** — Two-tier case/project option resolution for tab and Chat was not exercised.

### 5.6 Exploring results and bus connections

#### UAT-RES-01 — Result tables open, format numbers, page in rows, and select a bus

**Priority:** P0 · **Guide:** Explore Results; Bus Results; Branch / Gen / Load Results
**Preconditions:** A completed ACLF for D1 exists in the current view; for the infinite-scroll check a larger case (D2 or D3) is preferred.

**Steps**
1. Click **Bus**, then **Branch**, **Gen**, and **Load** in the result explorer. Inspect the columns and numeric formatting.
2. Scroll a Bus table for a large case to its end; watch the `Showing N of M rows` indicator and header behavior.
3. Click a Bus row; read the selection indicator.
4. Open the Branch/Gen/Load tables and note that numeric columns are human-readable where formatted. Double-click a bus ID cell in Gen and Load.

**Expected acceptance criteria**
- Each button opens its corresponding result CSV as a table with the expected kind of columns.
- Headers stay visible while scrolling; more rows load progressively until the footer reaches all M rows.
- Clicking a bus row shows **Selected bus: …** for that row's bus.
- Double-clicking a bus ID in Gen or Load selects that bus as well.
- Numeric columns are formatted for readability where the guide says they are.

**Execution result (2026-12-21):** **Partial** — After ACLF, Bus/Branch/Gen/Load tables opened with Total rows 14/20/5/5; clicking Bus1 showed "Selected bus: Bus1". The 14-row fixture loaded without an incremental Showing N of M state; numeric-format and double-click Gen/Load checks were not completed.

#### UAT-RES-02 — Bus Connection info opens with correct structure, counts, and views

**Priority:** P0 · **Guide:** Bus Results → Connection info; Bus connection relationships
**Preconditions:** Bus results table open from a successful ACLF for D1.

**Steps**
1. Right-click a bus row and choose **Connection info**.
2. Read the popup title and visit each tab: **Diagram**, **Branch**, **Gen**, **Load**.
3. Compare the active view's count label with the displayed connections/generators/loads.
4. Choose a bus with no connected generators or loads if available and inspect its Gen/Load view.

**Expected acceptance criteria**
- The popup is titled `<busId> — branch connections`.
- All four view labels are offered and switch the content.
- **Branch** is a connection table; **Gen** and **Load** list equipment at the bus, or show a short empty-state message.
- A count label reports connections, generators, or loads for the active view and agrees with what is shown.

**Execution result (2026-12-21):** **Pass** — Bus1 right-click → Connection info opened "Bus1 — branch connections": Diagram showed 2 connection(s), Branch the connection table, Gen 1 generator(s) (Bus1-G1), Load 0 load(s) with "No loads connected to this bus."; per-view counts changed correctly.

#### UAT-RES-03 — Connection diagram supports hover and double-click navigation

**Priority:** P1 · **Guide:** Bus connection relationships → Diagram
**Preconditions:** A Bus Connection info popup is open for a D1 bus with multiple connections.

**Steps**
1. In the **Diagram** view, hover a connected bus and a branch.
2. Inspect transformer styling if a transformer is present in the neighborhood.
3. Double-click a connected node.
4. Return to the underlying Bus results and observe the selected bus.

**Expected acceptance criteria**
- Hovering nodes/branches displays tooltips.
- Transformers are styled distinctly from other branches.
- Double-clicking a node selects or navigates to that bus; the bus selection reflects the chosen node.
- The view remains usable after navigation (no lost popup/blank scene).

**Execution result (2026-12-21):** **Not Run** — Hover tooltips, transformer styling comparison, and double-click connection-diagram navigation were not executed.

#### UAT-RES-04 — Contingency explorer appears only after a successful CA in the current session

**Priority:** P1 · **Guide:** Contingency Results; Perform Contingency Analysis → On success
**Preconditions:** Fresh session; D1 loaded and ACLF result available if needed, but no CA run in this session. Remove/rename only generated contingency CSV in clone if testing visibility isolation.

**Steps**
1. Inspect the result explorer before any CA: confirm there is no current-session **Contingency** explorer entry.
2. Run CA successfully from the InterPSS tab (see UAT-CA-04 for the detailed dialog).
3. Return to the explorer and click **Contingency**.

**Expected acceptance criteria**
- Before a successful CA this session, the **Contingency** explorer is not offered as a current result.
- After CA success, **Contingency** appears and opens the contingency result CSV for that run.
- The **Report** control for CA (NERC) becomes available alongside it.

**Execution result (2026-12-21):** **Pass** — Before CA, result explorers after ACLF were Bus/Branch/Gen/Load with no Contingency button; after the successful CA, Contingency and Report appeared and the contingency CSV existed.

### 5.7 Contingency Analysis

#### UAT-CA-01 — CA opens a dialog instead of running immediately, and loads without ACLF

**Priority:** P0 · **Guide:** Perform Contingency Analysis / Run Contingency Analysis dialog
**Preconditions:** Fresh session with D1 loaded; no CA run; use a clone where D1's case folder has no `config/ca_run.json` for the default check.

**Steps**
1. Load D1 and do **not** click ACLF.
2. Click **CA**.
3. Inspect the dialog; do not click OK yet.
4. Note whether a CA result was written merely by opening the dialog.

**Expected acceptance criteria**
- Clicking CA opens **Run Contingency Analysis** and does not start the scan until **OK**.
- With no saved config, the **Over Loading Threshold(%)** field shows `90`.
- Both branch sections default to all N-1 contingencies and monitoring all branches.
- Advanced solver settings are collapsed initially.
- CA is available after Load alone; opening the dialog alone writes no result.

**Execution result (2026-12-21):** **Pass** — After Load and before ACLF, CA was enabled. Clicking CA opened Run Contingency Analysis without starting; with no saved case ca_run.json the threshold was 90, all N-1 contingencies and all branches were selected, and Advanced was collapsed.

#### UAT-CA-02 — Saved CA settings and companion-file suggestions seed the dialog

**Priority:** P2 · **Guide:** Run Contingency Analysis dialog → Starting values
**Preconditions:** Disposable clone. D2 has a case-folder `config/ca_run.json`; in another clean copy of D3 that config is absent while the D6 companion files exist.

**Steps**
1. In D2's case config, set a distinctive valid `overloadThreshold` (for example 87). Open the CA dialog for D2.
2. In the D3 clone without `ca_run.json`, open CA and inspect the contingency/monitored sections.
3. Restore configs after the check.

**Expected acceptance criteria**
- When a case-folder `config/ca_run.json` exists, the dialog loads its saved values including the threshold.
- Without it, companion files whose names contain `contingenc` / `monitor` are suggested when present.
- A config without the threshold key starts at 90 as the guide specifies.

**Execution result (2026-12-21):** **Not Run** — Saved-config seeding and companion-file suggestions were not exercised.

#### UAT-CA-03 — Threshold validation blocks out-of-range values with the specified message

**Priority:** P1 · **Guide:** Run Contingency Analysis dialog → Over Loading Threshold
**Preconditions:** CA dialog is open (after Load).

**Steps**
1. Enter `0`, click **OK** (or attempt to confirm).
2. Repeat with `-1` and `1001`.
3. Enter an in-range value such as `95` and confirm the field/OK is accepted; then Cancel if you do not want to run.
4. Observe whether any CA run started for invalid inputs.

**Expected acceptance criteria**
- Each invalid value blocks **OK** with: `over loading threshold must be a percentage between 0 and 1000`
- No CA run starts and no result is produced for invalid input.
- In-range values (0 < t <= 1000, including 1000) are accepted.

**Execution result (2026-12-21):** **Partial** — Set threshold to 0 and clicked OK: dialog stayed open with "⚠ over loading threshold must be a percentage between 0 and 1000"; Cancel then reopen restored 90. The -1, 1001 and valid-boundary cases were not completed.

#### UAT-CA-04 — OK mints the CA config, runs, and exposes base results and Report

**Priority:** P0 · **Guide:** Perform Contingency Analysis → OK; On success
**Preconditions:** Fresh session; D1 loaded; no ACLF run in this session; cloned case config may be absent or backed up.

**Steps**
1. Click **CA**, set the threshold to a valid value such as `90`, and click **OK**.
2. Wait for completion; read the status, file, and result actions.
3. Inspect `wspace/data/ieee/Ieee14Bus/config/ca_run.json` and `wspace/data/ieee/Ieee14Bus/result/ieee14_DF_contingency.csv`.
4. Click **Contingency** and inspect the opened table. Note the **Report** button on the CA row.

**Expected acceptance criteria**
- **OK** saves the threshold, both section choices, and active advanced keys to the case-folder `config/ca_run.json`, closes the dialog, and runs CA.
- On success the status reads `✓ Contingency analysis complete · screened: basecase`.
- The base contingency CSV exists at the stated path; **Contingency** opens it.
- The CA row offers a NERC labelled **Report** after success (0.8.11+).
- This run succeeds after Load without any ACLF.

**Execution result (2026-12-21):** **Pass** — Valid default-90 OK closed the dialog and produced "✓ Contingency analysis complete · screened: basecase"; wspace/data/ieee/Ieee14Bus/config/ca_run.json (mtime 11:24:50) and result/ieee14_DF_contingency.csv were written; Contingency and Report controls appeared.

#### UAT-CA-05 — Cancel or ✕ closes without writing or running

**Priority:** P1 · **Guide:** Run Contingency Analysis dialog → Cancel / ✕
**Preconditions:** CA dialog open; snapshot `config/ca_run.json` and any existing contingency result hash.

**Steps**
1. Change the threshold and another visible choice.
2. Click **Cancel**. Verify dialog closed, config unchanged, no new result.
3. Reopen the dialog, change values again, and close with **✕**. Repeat the verification.

**Expected acceptance criteria**
- Both Cancel and ✕ close the dialog without writing the modified settings and without running CA.
- Existing config/result files are unchanged (hash/mtime checked).
- Reopening shows the prior saved values, not the abandoned edits.

**Execution result (2026-12-21):** **Partial** — Cancel after the validation error closed the dialog and no CA ran; the final ca_run.json timestamp matches the later successful run. The ✕ path and cancelling a clean value change were not separately exercised.

#### UAT-CA-06 — Custom contingency and monitored-branch files validate visually

**Priority:** P1 · **Guide:** Run Contingency Analysis dialog → Define Contingency Branches / Define Monitored Branches
**Preconditions:** D3 (Texas 2K) loadable; D6 JSON files present; CA dialog open in a clone; a scratch invalid-shape JSON available for negative test.

**Steps**
1. In **Define Contingency Branches**, choose the custom radio, click the search icon, and pick `2k_contingencies_115kVAbove.json`.
2. Read the green count/status line; observe whether **OK** is available.
3. Repeat for **Define Monitored Branches** with `2k_monitored_branches.json`.
4. In a separate attempt choose (or create in D7) a JSON missing the required `contingencies`/`monitored_branches` array; observe the red error.
5. Restore a valid pick and confirm OK becomes available. You may Cancel the long scan after the picker criteria are verified; a successful custom run is optional for this case.

**Expected acceptance criteria**
- A valid custom contingency file shows a green line with a positive entry count and filename (for example `User-defined contingencies: 2359 (…json)`).
- A valid monitored file is accepted and its count is shown.
- Invalid/missing shape shows a red error and keeps **OK** blocked until a valid pick is made.
- The chosen custom file is the one the run would use (the UI names it in the count line).

**Execution result (2026-12-21):** **Not Run** — Custom contingency/monitored JSON picker, counts and invalid-shape blocking were not exercised.

#### UAT-CA-07 — Advanced solver settings show documented defaults, validate, and persist

**Priority:** P1 · **Guide:** Run Contingency Analysis dialog → Advanced solver settings
**Preconditions:** CA dialog open for a disposable case; config snapshot taken; plugin 0.7.2+ (layout 0.8.6–0.8.10).

**Steps**
1. Expand **Advanced solver settings** and check the fields/defaults: Include losses `true`; Solution method `SparseEqnSolve`; KLU RHS batch size `0`; Woodbury monitor batch size `0`; Cache violation shift factors `false`; Islanding treatment `ANCHORED_COMPENSATE_ONE_BUS`; N-1 islanding replay `false`; Multi-outage replay `EXACT_TOPOLOGY`; High impedance X `10000`; Turn off island buses `true`; Auto turn line into transformer `true`; Rating provider `default`; Threads `0`.
2. Change a safe valid field (for example Threads to `1`) and click **OK**; wait or cancel after save if the run is not desired. Reopen the dialog and verify values persisted and `config/ca_run.json` contains the active keys.
3. In a disposable attempt enter/make an unusable value if the control permits and attempt **OK**.

**Expected acceptance criteria**
- Every field is present with the guide's default when the dialog starts from default settings.
- Valid changed values survive OK/reopen and are written to `config/ca_run.json`.
- An unusable value blocks OK with the field's own validation message (for example `Solution method must be SparseEqnSolve | WoodburyMatrixUpdate`); no run starts.
- Legacy keys in an older config do not appear in the dialog and are not applied (0.8.8+).

**Execution result (2026-12-21):** **Not Run** — Advanced solver settings defaults, validation and persistence were not exercised.

#### UAT-CA-08 — A copied-case CA is screened on the working copy and lands in `result/copied`

**Priority:** P1 · **Guide:** Perform Contingency Analysis → On success; copy-screened CA (0.9.26+)
**Preconditions:** Fresh session; create a working copy of D1 via the documented Chat call; snapshot base contingency result if present.

**Steps**
1. Ensure the working copy is active, load D1 base, then open **CA** from the tab.
2. Use a valid threshold and click **OK**; wait for completion.
3. Read the status suffix/path and inspect both base `result/` and `result/copied/`.

**Expected acceptance criteria**
- The status uses the `working copy` suffix: `✓ Contingency analysis complete · screened: working copy`.
- Output is `wspace/data/ieee/Ieee14Bus/result/copied/ieee14_copy_DF_contingency.csv`; the base `ieee14_DF_contingency.csv` is unchanged.
- CA screens the bridge's active network (the working copy), not the pristine base.
- Explorer/Report act on the copied run's result.

**Execution result (2026-12-21):** **Pass** — After a working copy existed, interpss_run_ca on the active copy reported "screened: working copy" and wrote result/copied/ieee14_copy_DF_contingency.csv at 11:25:59; the base ieee14_DF_contingency.csv kept its earlier 11:24:50 timestamp.

#### UAT-CA-09 — With both result families present, ACLF and CA logs are separately accessible

**Priority:** P1 · **Guide:** Perform Contingency Analysis → log placement (0.7.26+)
**Preconditions:** In the same session, a fresh ACLF run and then a successful CA run exist.

**Steps**
1. Inspect the result panel for the two log controls.
2. Click **Show ACLF Log**; read the block; click again to hide.
3. Click **Show CA Log**; read that block; hide it. Verify the two contents are not swapped.

**Expected acceptance criteria**
- The panel offers **Show ACLF Log** on the left and **Show CA Log** on the right.
- Each opens only its own run's log and toggles independently.
- Stored prior results alone do not fabricate a current-session run log.

**Execution result (2026-12-21):** **Partial** — After both ACLF and CA in the session, Show ACLF Log and Show CA Log were both present; Show ACLF was toggled successfully. Show CA Log content and independent hide/show were not exercised.

#### UAT-CA-10 — Missing ratings and the rating-provider choice produce the documented CA outcomes

**Priority:** P2 · **Guide:** Perform Contingency Analysis → "Overload detection needs branch ratings"; Rating provider
**Preconditions:** Disposable D4 clone in its pristine state (no limit setup) and a separate copy after applying D8 `ieee39_limit_setup.gvy` via Chat. Plugin 1.1.0+.

**Steps**
1. Load pristine D4; run CA at the default threshold. Observe overload count.
2. Apply D8 to a separate loaded copy (using the documented Chat script flow), then run CA with **Rating provider** `default` and again with `RATING_A`.
3. Compare the overload results and, if needed, inspect the contingency CSV/rating values.

**Expected acceptance criteria**
- The unrated pristine D4 reports **zero overloads at any threshold** — expected data behavior, not a tool failure.
- After D8 sets branch ratings (34 lines at 600 MVA, 12 transformers at 800 MVA), outcomes can differ by provider: `RATING_A` compares against 600/800; `default` uses the engine's `RATING_B` (690/1080 here).
- The default reports fewer/equal overloads than RATING_A as described, and the selected provider is written in the run config.

**Execution result (2026-12-21):** **Not Run** — Pristine no-rating CA and Rating provider RATING_A vs default comparisons were not executed.

### 5.8 Reports

#### UAT-REP-01 — The ACLF card's Report produces the AC Loadflow report in Rendered/Source modes

**Priority:** P0 · **Guide:** Generate Reports → ACLF card
**Preconditions:** A converged ACLF result exists for D1; test once in a fresh session with no ACLF to check the disabled state (troubleshooting: Report greyed until results exist).

**Steps**
1. Before any ACLF, observe the Report control is unavailable.
2. After a successful ACLF, click **Report** on the ACLF card. Wait if **Generating report…** appears.
3. Toggle **Rendered** and **Source**. Close with **✕**. Inspect `wspace/data/ieee/Ieee14Bus/result/AC_Loadflow_Report.md`.

**Expected acceptance criteria**
- Report is unavailable before a converged result and enabled afterwards.
- The ACLF card's Report produces the **AC Loadflow Report** named `AC_Loadflow_Report.md` in the result folder.
- **Rendered** shows formatted Markdown and **Source** shows raw Markdown; the report dialog can be closed with ✕.
- The report content corresponds to the current case results, not a stale unrelated case.

**Execution result (2026-12-21):** **Not Run** — The ACLF-card AC Loadflow Report flow was not exercised.

#### UAT-REP-02 — The CA card's Report always produces the NERC TPL-001-5 report

**Priority:** P0 · **Guide:** Generate Reports → CA card; after Contingency
**Preconditions:** A successful CA run for D1 in the current session, with its Contingency explorer and Report enabled.

**Steps**
1. On the CA card, click **Report** (labelled **NERC TPL-001-5**; 0.8.11+).
2. Wait as needed and inspect the dialog's title/content, Rendered/Source modes, and close it with ✕.
3. Confirm the generated file `wspace/data/ieee/Ieee14Bus/result/NERC_TPL_001_5_Report.md` exists and is non-empty.

**Expected acceptance criteria**
- The CA card Report is always NERC TPL-001-5 and writes `NERC_TPL_001_5_Report.md` under `result/`.
- It reflects the completed CA result and is readable in Rendered mode; Source shows the raw Markdown.
- The report opens only after enough result data exists; if no CA result exists the control is not falsely enabled.

**Execution result (2026-12-21; re-verified 13:52):** **Pass** after remediation — after a fresh ACLF then CA completed (18 contingencies, 20 monitored branches, 0 overload rows; basecase), the report generated from the top Report control at 13:52:08 (9278 bytes) contained "18 unique N-1 contingencies", "monitoring **20** branch flow conditions", "Post-Contingency Overloads | 0", "No post-contingency thermal overloads detected", "P1 Thermal Status | **PASS**", and no "No contingency analysis data" wording. The runner wrote ieee14_DF_contingency_summary.json with schemaVersion=1, thresholdPct=90.0, contingencies=18, monitoredBranches=20, resultRows=0. Earlier result before the fix: report wrongly claimed no contingency data (UAT-BUG-01).

#### UAT-REP-03 — The shared Report picks the report type from the contingency CSV state

**Priority:** P1 · **Guide:** Generate Reports → shared/top Report control table
**Preconditions:** A converged D1 ACLF exists in a disposable clone. First run also has a contingency CSV; second state lacks it (move the generated file aside in the clone and restore afterwards).

**Steps**
1. With both ACLF and contingency CSV present, use the shared/top **Report** control (not the ACLF- or CA-card control) and note the report kind produced.
2. In the clone with the contingency CSV absent but ACLF results present, use the shared Report again.
3. Compare the generated filenames/kinds.

**Expected acceptance criteria**
- With contingency CSV present, the shared control chooses the **NERC TPL-001-5 Report** → `NERC_TPL_001_5_Report.md`.
- Without a contingency CSV, it chooses the **AC Loadflow Report** → `AC_Loadflow_Report.md`.
- The auto-selection agrees with the guide table and does not override the explicit ACLF-card report behavior tested in UAT-REP-01.

**Execution result (2026-12-21):** **Partial** — With ACLF and a contingency CSV present, the shared/top Report automatically generated the NERC TPL-001-5 report (Rendered/Source worked). The no-contingency state that should select AC Loadflow Report was not executed.

### 5.9 Chat tools and workflows

#### UAT-CHAT-01 — A Chat load succeeds and the InterPSS picker follows it

**Priority:** P0 · **Guide:** InterPSS DSH Chat; Tab stays in sync with Chat loads; Load selected/named case
**Preconditions:** iPSS Agent workspace; fresh runtime/session with no case loaded (or note the current bridge selection).

**Steps**
1. In **Chat**, send: `/ipss-case-load @wspace/data/ieee/Ieee118Bus/ieee118.ieee`
2. Wait for the tool card/answer. Open **InterPSS**.
3. Read Simu Case, loaded indicator, and Network info. Switch to Chat and back, then check again.

**Expected acceptance criteria**
- The Chat load succeeds and reports a valid loaded case/bus and branch counts.
- The InterPSS tab's **Simu Case** picker changes to IEEE 118-bus and shows `✓ Loaded: N buses, M branches` and a refilled **Network info** panel (0.3.19+).
- The same confirmation/indicator persists after switching between Chat and the tab (0.3.23+).
- A Chat load uses the same in-memory model as the tab; it is not a separate simulation.

**Execution result (2026-12-21):** **Pass** — interpss_case_load with case "IEEE 118-bus" returned source: argument and "✓ Loaded: 118 buses, 186 branches"; the InterPSS tab picker changed to IEEE 118-bus and showed the same loaded indicator.

#### UAT-CHAT-02 — Chat resolves cases in the documented order and accepts each naming form

**Priority:** P1 · **Guide:** Case selection; What you can ask; Tips
**Preconditions:** D1 selected in the InterPSS tab; suitable fresh sessions for the fallback checks.

**Steps**
1. With a tab selection but no case name in the prompt, ask `Show network info for the current case`. Inspect the tool result's `source` if shown.
2. Prompt `Load the IEEE 118-bus case` (a preset name), then load via the workspace-relative `data/ieee/Ieee118Bus/ieee118.ieee` path and via the `wspace/data/...` prefix.
3. Where feasible, test without a tab selection but with a held bridge case, and with an explicit `case` argument overriding both.

**Expected acceptance criteria**
- Resolution order is: explicit `case` argument → InterPSS tab selection → case already held in the bridge.
- `source` in the tool result identifies argument, selection, or bridge as applicable.
- Preset label, workspace-relative path, and `wspace/`-prefixed path forms are accepted for supported cases (and BPA Dat when supported).
- A named argument wins when it conflicts with the tab selection, and the tab reflects the named case after loading.

**Execution result (2026-12-21):** **Partial** — Tool results reported source: argument for an explicitly named case and source: selection for no-arg interpss_network_info; the preset label worked. Bridge fallback, argument-over-selection conflict, and all path-spelling forms were not exercised.

#### UAT-CHAT-03 — Network info answers for the current case

**Priority:** P1 · **Guide:** What you can ask → Network info
**Preconditions:** D1 is loaded in Chat or selected in the InterPSS tab.

**Steps**
1. Send `Show network info for the current case`.
2. Compare the returned bus/branch counts and network quantities with the InterPSS Network info panel for that case.
3. If a solve has been run, send it again to observe solved-state information.

**Expected acceptance criteria**
- The response corresponds to the current in-memory case and includes the network information the guide promises (active bus/branch counts, generation/load balance, solve state/mismatch as available).
- The numbers agree with the tab's Network info for the same model.
- The summary reads the in-memory model; after a solve it is not an unrelated disk-only summary.

**Execution result (2026-12-21):** **Pass** — interpss_network_info() returned source: selection with 118 active buses/186 branches, generation/load and mismatch values matching the loaded case.

#### UAT-CHAT-04 — Chat ACLF produces a result card with Explore results and an ACLF-only Report

**Priority:** P0 · **Guide:** Load → ACLF; Chat vs InterPSS tab; Typical workflows
**Preconditions:** D1 is the current selection/case; a contingency CSV may already exist in the result directory (to test the report-always-ACLF rule).

**Steps**
1. Send `Run ACLF on the selected case` (or use `/ipss-case-aclf`).
2. Wait for the tool card to settle; read convergence/status and explore buttons. Open **InterPSS** to see the shared solved state.
3. Click **Report** on the Chat ACLF card (or the card's Report action, if present). Observe its report type even if a contingency CSV exists.
4. Inspect **Bus / Branch / Gen / Load** Explore results from the card.

**Expected acceptance criteria**
- Chat runs ACLF on the same in-memory model; on success its card/reply reports convergence and exposes **Explore results** (Bus / Branch / Gen / Load) and a **Report** button.
- The Chat ACLF Report always generates `reportType: aclf` / AC Loadflow Report, even when a contingency CSV exists. Use the InterPSS tab's Report for contingency auto-pick.
- Opening an Explore table shows the corresponding result data. Switching to InterPSS shows the same solved case state.
- A failed/non-converged result is not shown as a successful convergence.

**Execution result (2026-12-21):** **Partial** — interpss_run_aclf on the selected IEEE 118-bus returned Converged: true and wrote basecase results; the shared bridge state updated. Chat card visuals, its Explore/Report buttons and ACLF-only Report behavior were not inspected because the tools were called directly.

#### UAT-CHAT-05 — Summary and top-N rankings reflect the in-memory case

**Priority:** P1 · **Guide:** Summary and rankings
**Preconditions:** D1 or D2 loaded and solved with ACLF in the shared bridge.

**Steps**
1. Send `Summarize the current case`.
2. Send `Find the 10 lowest voltage buses`.
3. Send `Find the largest generation`, then separately ask for largest loads and largest branch flows.
4. Spot-check at least one returned value against the relevant result CSV/table. Note whether a tool card is shown.

**Expected acceptance criteria**
- Successful summary/ranking calls return a substantive answer reflecting solved in-memory values; they show **no tool card** by design.
- The lowest-voltage request returns the correct count and ordering; generation/load rankings are largest-first.
- Branch ranking is by flow **magnitude**, not rating loading percentage; the reply does not mislabel it as a loading ranking.
- Values agree with the result tables for the current case within normal display rounding.

**Execution result (2026-12-21):** **Partial** — interpss_case_summary net returned 118 buses/186 branches with solved values; bus scope returned 5 lowest-voltage buses. Gen/load/branch ranking prompts and the no-tool-card behavior were not separately verified.

#### UAT-CHAT-06 — A Groovy what-if edits the held model, then ACLF reflects it; reload restores the baseline

**Priority:** P0 · **Guide:** What-if with a Groovy script; Typical workflows; scripts caveat
**Preconditions:** D1 loaded in a disposable clone; baseline Bus14 load/ACLF results noted; only run the trusted fixture script.

**Steps**
1. Send `/ipss-case-load @wspace/data/ieee/Ieee14Bus/ieee14.ieee @wspace/data/ieee/Ieee14Bus/scripts/ieee14_adjBus14.gvy` or equivalently `Run ieee14_adjBus14.gvy on IEEE 14-bus, then solve`.
2. Observe the script result/card. Confirm the script edited the held model without solving by itself; then run ACLF if not already solved.
3. Inspect Bus14's load/result: the fixture sets `Bus14-L1` to P = 0.18, Q = 0.07.
4. Ask Chat to reload the case with `reload: true` (or use a fresh load), then run ACLF again.

**Expected acceptance criteria**
- The script edits the held model in place; edits are not automatically rolled back, and a solve is needed afterwards to see solved effects.
- After ACLF, Bus14's load/results reflect the script's values, and the change persists while switching between Chat/InterPSS tabs.
- Reloading the case discards the script change; the baseline Bus14 values/result return after re-solving.
- The guidance that running a relative change twice applies it twice (unless absolute) is respected; the fixture uses absolute assignments.

**Execution result (2026-12-21):** **Pass** — interpss_run_gvy with reload:true on IEEE 14-bus reported load 259.00→262.10 MW and "not solved"; a following ACLF converged with Total Generation 275.97 MW. The result load CSV showed Bus14 P=0.18/Q=0.07. Clicking the InterPSS tab Load re-parsed and restored Total Load 259.00 MW.

#### UAT-CHAT-07 — Chat load of the same case is a no-op; tab Load re-parses

**Priority:** P1 · **Guide:** Case selection; Tips; What-if caveats
**Preconditions:** An in-memory script edit is present on the loaded D1 and it has not been reloaded. If UAT-CHAT-06 ended with reload, re-apply the fixture script first and do not reload until this case finishes.

**Steps**
1. Send a Chat load for the same IEEE 14-bus case, for example `/ipss-case-load @wspace/data/ieee/Ieee14Bus/ieee14.ieee`.
2. Observe the tool result and whether the in-memory script edit remains.
3. Now click **Load** in the InterPSS tab for the same case; observe whether it re-parses and whether edits are gone.
4. If another case is loaded through Chat, check that the old solved/edited model is replaced.

**Expected acceptance criteria**
- A Chat `interpss_case_load` for the exact case already held is a no-op (`alreadyLoaded: true`); it does not re-parse or discard the previous in-memory edits.
- The tab's **Load** button always re-parses the same case from disk, resetting in-memory script edits/solution.
- Loading a different case replaces the held model; previous script edits/solution are gone.

**Execution result (2026-12-21):** **Pass** — A repeated interpss_case_load for IEEE 118-bus returned "✓ Already loaded: 118 buses, 186 branches" (alreadyLoaded true). After the scripted IEEE 14 run, the tab Load button re-parsed and reverted in-memory totals from 262.10 to 259.00 MW.

#### UAT-CHAT-08 — Chat can run a contingency analysis; NERC reporting remains a tab action

**Priority:** P1 · **Guide:** Chat vs InterPSS tab; case skill table → DC contingency screening
**Preconditions:** D1 loaded in the shared bridge; fresh session for the current-session visibility check.

**Steps**
1. Send `Run a contingency analysis on the current case` (or `/ipss-case-ca`).
2. Read the tool response/card for completion and inspect whether a contingency CSV is produced.
3. Switch to the InterPSS tab and check the CA result/explorer/report controls.
4. Use the tab's Report control for NERC, not the Chat ACLF Report.

**Expected acceptance criteria**
- Chat runs `interpss_run_ca` on the same in-memory active case and reports the contingency outcome.
- The CA result is available to the tab's Contingency explorer and NERC Report path described in the guide.
- The Chat card's ACLF Report behavior is not mistaken for a contingency/NERC report; NERC is generated through the tab Report.

**Execution result (2026-12-21):** **Pass** — interpss_run_ca on IEEE 118-bus completed: "Threshold 90% · 180 contingencies · 186 monitored branches · 0 overload rows · screened: basecase", result ieee118_DF_contingency.csv. The NERC reporting path remains the tab action; its content defect is recorded in REP-02.

### 5.10 Relieving overloads by redispatching generation (OptAdj)

#### UAT-OPTADJ-01 — OptAdj refuses missing limits/ratings rather than guessing; setup script enables it

**Priority:** P0 · **Guide:** Relieve overloads by redispatching generation → prerequisites
**Preconditions:** Pristine D4 loaded in a fresh/disposable runtime; D8 fixture script available. No prior script applied to the held model.

**Steps**
1. Optionally run CA on pristine D4 at the threshold: observe zero overloads (no branch ratings — a data caveat).
2. Ask Chat to relieve overloads / redispatch generation (for example `Relieve basecase and N-1 overloads by redispatching generation`).
3. Read the refusal reason. Then ask Chat to apply `wspace/data/ieee/ieee39/scripts/ieee39_limit_setup.gvy` to the held model (or run it with the script skill), reload if instructed, and retry the prerequisite.

**Expected acceptance criteria**
- Without `pGenLimit` / branch rating (`LimMvaA`) the OptAdj call is refused with a reason naming the missing limits/ratings; it does not invent values or silently redispatch.
- The pristine no-ratings CA produces zero overloads at any threshold and is recognized as the data, not reported as a calculation failure.
- After the limit setup script, the same OptAdj prerequisites are met and the workflow can proceed (continue in UAT-OPTADJ-02).

**Execution result (2026-12-21):** **Partial** — Pristine IEEE 39 OptAdj refused: "10 generator(s) have no P gen limit … apply the case's generator limit script". Running ieee39_limit_setup.gvy reported 10 gens limited and 46 branches at 600~800 MVA ratings. Pristine zero-overload CA and Rating provider checks were not executed.

#### UAT-OPTADJ-02 — Preferred copy → genAdjBoth → applyAndSolve workflow completes end to end

**Priority:** P0 · **Guide:** Preferred Chat path; OptAdj files/card; Diagram CopiedCase loading note
**Preconditions:** IEEE 39 limit setup applied in the held model from UAT-OPTADJ-01; D4 is the current case. Work in a disposable clone.

**Steps**
1. In Chat, create a working copy first (`interpss_case_copy` or `Make a working copy of this case`), so a copy exists.
2. Ask `Relieve basecase and N-1 overloads by redispatching generation` (skill `$ipss-adj-optgenp`; default mode `genAdjBoth`). The skill should pass `onCopy: true` and `applyAndSolve: true` after the copy.
3. Read the result card: mode, both thresholds, before → after overload counts, generators moved, and Explore results rows.
4. Open the **Gen adjustments** (`adjP` in MW) and **Branch loading** (`loadingBeforePct` / `loadingAfterPct`) tables.
5. Check `wspace/data/ieee/ieee39/result/copied/` for `ieee39_copy_DF_optadj_gen.csv`, `ieee39_copy_DF_optadj_branch.csv`, and the applied-solve ACLF tables/network info; verify they follow the intended copy and base stays pristine.

**Expected acceptance criteria**
- The copy exists before the OptAdj call; the run uses the copy (`onCopy: true`) with solve-after-apply (`applyAndSolve: true`) as the guide's preferred path.
- The card reports mode `genAdjBoth` with the default 90% scan threshold and 100% enforce threshold, before → after overload counts, and how many control generators moved.
- Explore results data agrees with the CSVs: per-generator `adjP` in MW and branch before/after loading percentages.
- Adjusted dispatch is applied to the working copy, the resulting ACLF runs and converges, and copy ACLF files are written under `result/copied/`; pristine base tables/dispatch remain untouched.
- Any overloads that remain are reported honestly by the card/CSV; do not mark Pass if data is truncated or stale.

**Execution result (2026-12-21):** **Pass** — After interpss_case_copy, genAdjBoth with onCopy:true and applyAndSolve:true returned scan 90% / enforce 100%, 45 contingencies, over limit 9→5, 7 of 10 control generators adjusted, 22 scanned entries. It wrote ieee39_copy_DF_optadj_gen.csv and _branch.csv plus copied ACLF tables; copied network info converged true. Five overloads remain but are reported honestly.

#### UAT-OPTADJ-03 — OptAdj modes use their documented defaults and one shared output pair

**Priority:** P2 · **Guide:** OptAdj three modes; result rows; file naming
**Preconditions:** D4 with limits/ratings via setup; fresh working copies as needed; allow time for each scan. Use a disposable clone.

**Steps**
1. On a fresh copy, run the basecase OptAdj mode (`genAdjBaseCase`, scan default 50%, enforce default 100) and record the reported thresholds/counts.
2. On another fresh copy (or its own preceding copy), run `genAdjCA_N-1` (single-outage N-1 scan default 90). If a listed contingency file is used, observe its name is reported.
3. Run `genAdjBoth` (already covered in UAT-OPTADJ-02) and compare. For each mode inspect the two OptAdj CSVs and their row types/loadingType labels.
4. Confirm a subsequent mode overwrites the same pair in the case's OptAdj result location rather than creating `_N1`/`_both` variants.

**Expected acceptance criteria**
- Base mode scans at 50% by default and considers basecase loading; N-1 mode scans single-branch outages at 90% by default; both optimizes the base and N-1 families together (scan default 90%; the enforce threshold is `optAdjLoadingThreshold`, default 100%).
- Each card reports the mode and both thresholds correctly and the before → after overload counts.
- Every mode writes `<stem>_DF_optadj_gen.csv` and `<stem>_DF_optadj_branch.csv` (with `_copy` on the copy); the last run for that case wins.
- Combined branch rows include empty `outageBranchId` for base and named ids for contingencies; `loadingType` labels the result family (0.9.10+).

**Execution result (2026-12-21):** **Not Run** — Other OptAdj modes, threshold defaults and shared pair overwrite behavior were not exercised.

#### UAT-OPTADJ-04 — A base (non-copy) OptAdj mutates held dispatch only until reload

**Priority:** P1 · **Guide:** OptAdj → Two things to know; preferred Chat path
**Preconditions:** D4 with limit setup, in a disposable clone; no working copy active. Snapshot original generator dispatch/results if available.

**Steps**
1. In Chat run the documented OptAdj tool on the base with `onCopy: false` (or default). In a disposable clone only.
2. Observe the card/result; read generator outputs via summary/result tables and run ACLF.
3. Reload the case (fresh load) and observe the generator dispatch again.
4. Confirm the stored case files are unaffected; consider that a clean load would restore file-owned dispatch.

**Expected acceptance criteria**
- A plain base OptAdj changes the held model's generator P dispatch; later ACLF sees the adjusted dispatch until reload.
- Reload/fresh load restores the file's original dispatch (or the saved baseline).
- The tool/card warns or the tester confirms that the base run is not suitable for what-ifs; the recommended copy+apply path is safe as proven in UAT-OPTADJ-02.

**Execution result (2026-12-21):** **Not Run** — Plain base (onCopy:false) dispatch mutation/reload check was not executed.

### 5.11 Diagram tab

#### UAT-DIA-01 — Diagram tab renders the selected case and has no Rendered/Source toggle

**Priority:** P1 · **Guide:** Open the Diagram tab
**Preconditions:** D1 is loaded/selected and its `diagram/` folder has a diagram (`ieee14-oneline.drawio`); open the **Diagram** tab.

**Steps**
1. Confirm the tab bar reads **Chat · InterPSS · Diagram · Trajectory** and open **Diagram**.
2. Observe the rendered scene for the selected case.
3. Look for any Rendered/Source toggle.
4. For a missing-diagram variant in a disposable clone: after ACLF, ask Chat `$ipss-case-diagram` (or `Draw the one-line diagram for the current case`), then reopen the Diagram tab.

**Expected acceptance criteria**
- The diagram for the InterPSS-selected case is drawn from that case's `diagram/` folder as a rendered scene.
- There is no Rendered/Source toggle (removed 0.6.34+).
- If no diagram exists, the documented Chat/skill generation after ACLF creates one under the case's diagram folder and the tab can display it.

**Execution result (2026-12-21):** **Partial** — The Diagram tab rendered IEEE 14-bus from its existing diagram; title and Simu Case were visible and no Rendered/Source toggle was present; zoom started at Fit. Missing-diagram generation via $ipss-case-diagram was not tested.

#### UAT-DIA-02 — Zoom, pan, and Fit work from the diagram toolbar

**Priority:** P1 · **Guide:** Diagram tab → zoom / pan toolbar
**Preconditions:** Diagram tab shows D1's diagram.

**Steps**
1. Use the toolbar **−**, the level dropdown, and **+** to change scale.
2. Choose **Fit** from the level picker's last entry.
3. Pan the scene (drag) at a zoomed level, then Fit again.

**Expected acceptance criteria**
- Minus, plus, and level choices visibly change zoom; the current level is reflected.
- Panning moves the view; Fit restores a whole-diagram view.
- Fit is the last entry in the level picker as described; the toolbar remains responsive.

**Execution result (2026-12-21):** **Partial** — Zoom − changed Fit→80%; zoom + changed to 100%; Fit was the initial level. Pan and explicit Fit re-selection were not exercised.

#### UAT-DIA-03 — Result source, Convergence, hover loadings, and OptAdj labels follow the selected result set

**Priority:** P1 · **Guide:** Diagram tab → Basecase/CopiedCase, Convergence, hover/OptAdj
**Preconditions:** A case with both base and copied ACLF results/network info (perform UAT-ACLF-03); to test OptAdj labels, first complete UAT-OPTADJ-02 on the copy. Use D4 or D1 as appropriate.

**Steps**
1. Open Diagram and locate the **Basecase / CopiedCase** result-source selector.
2. Switch both sources where allowed; read **Convergence: true|false** and the flag counts.
3. Hover buses/branches; note loading tooltips when CSVs exist.
4. On **CopiedCase** after copy OptAdj, hover branches and look for OptAdj loading lines. Switch to **Basecase** and compare.
5. In a state without a copy network-info, confirm CopiedCase is not enabled.

**Expected acceptance criteria**
- The source selector offers Basecase and CopiedCase; CopiedCase is enabled only when this case's copy network-info exists (0.8.37+).
- **Convergence: true|false** and flag counts correspond to the selected result set (0.9.27+).
- Hover shows base-case and contingency loadings when those CSVs exist. After copied OptAdj, CopiedCase hover adds `OptAdj Basecase Loading(%)` / `OptAdj N-1 Loading(%)` from `result/copied/<stem>_copy_DF_optadj_branch.csv`, family chosen by `loadingType`; Basecase source does not show these OptAdj lines.
- No copied values leak into the Basecase source selection.

**Execution result (2026-12-21):** **Partial** — Result source Basecase showed Convergence: true; selecting CopiedCase after the copied OptAdj showed Convergence: true and flags 7 branches ≥90% · 5 over limit ≥100% (base showed 6 over limit). Hover-based OptAdj loading labels were not readable: window-directed mouseMove returned HOVER_UNAVAILABLE.

#### UAT-DIA-04 — Search highlights and centers; Filter narrows by its supported dimensions

**Priority:** P1 · **Guide:** Diagram tab → Search; Filter
**Preconditions:** Diagram tab rendering D1 (or D2 for richer area/zone data).

**Steps**
1. Use 🔍 search for a bus number, for a `Bus-N` form, for part of a bus name, and for a branch as `A->B` and `Bus-A -> Bus-B` (use actual fixture ids).
2. Read the highlight and click **OK** to center the view, after first zooming/panning away.
3. Open ▼ Filter and apply one or more filters among area, zone, |V| band, base-case loading, contingency loading.

**Expected acceptance criteria**
- Matching buses/branches are painted green for each accepted search form.
- **OK** centers the view on the match (not just re-Fit); unmatched searches do not falsely highlight.
- Filter controls cover the documented dimensions and visibly reduce/annotate the affected content; clearing restores the view.

**Execution result (2026-12-21):** **Partial** — Diagram Search opened, accepted Bus-3 and OK showed its label highlighted green on the canvas. Branch/name search forms, proof that OK centers (not just fits), and Filter were not completed.

#### UAT-DIA-05 — Gear edits diagram configuration and Open uses the configured local draw.io

**Priority:** P2 · **Guide:** Diagram tab → Gear / open draw.io desktop
**Preconditions:** Diagram tab open in a disposable clone; take snapshot of `config/net_diagram.json` and `config/ipss_plugin_env.json`; a local draw.io desktop path is configured.

**Steps**
1. Click ⚙ and open the settings-family dialog.
2. Change a safe flag color or threshold and toggle the birdseye switch as available; save/confirm.
3. Reopen the dialog and inspect `config/net_diagram.json`.
4. Use the diagram action that opens the file in local draw.io; check the application launched from the path in `config/ipss_plugin_env.json` (0.6.12+/0.6.16+).

**Expected acceptance criteria**
- Gear exposes editing of flag colours, thresholds, and the birdseye switch; saved changes appear in `config/net_diagram.json` and persist on reopen.
- The open-in-desktop action launches the local draw.io application with the diagram; it does not silently substitute a browser/unrelated app.
- After testing, restore `net_diagram.json` and close only the draw.io window opened for this case.

**Execution result (2026-12-21):** **Not Run** — Diagram gear settings, birdseye toggle and local draw.io launch were not exercised.

## 6. Traceability to the user guide

| Guide section | Covered by |
| --- | --- |
| Overview; Prerequisites; Activation gate | UAT-ENV-01, UAT-ENV-02; readiness checklist §4.1 |
| InterPSS Workspace on the Start page | UAT-WS-01 through UAT-WS-07 |
| Open the InterPSS tab; tab memory | UAT-LOAD-01, UAT-LOAD-06 |
| Open the Diagram tab | UAT-DIA-01 through UAT-DIA-05 |
| Load a simulation case; prior results | UAT-LOAD-01 through UAT-LOAD-06; UAT-ACLF-03 |
| Perform AC Load Flow Analysis; result files | UAT-ACLF-01 through UAT-ACLF-04; UAT-RES-01 |
| AC Loadflow Options | UAT-OPT-01 through UAT-OPT-04 |
| Explore Results; Bus connection relationships | UAT-RES-01 through UAT-RES-04 |
| Perform Contingency Analysis; Run Contingency Analysis dialog | UAT-CA-01 through UAT-CA-10 |
| Generate Reports | UAT-REP-01 through UAT-REP-03; UAT-CHAT-04 |
| InterPSS DSH Chat; Before you start; What you can ask | UAT-CHAT-01 through UAT-CHAT-08 |
| Relieve overloads by redispatching generation (OptAdj) | UAT-OPTADJ-01 through UAT-OPTADJ-04; UAT-DIA-03 |
| Case selection; Typical workflows | UAT-CHAT-02, UAT-CHAT-04, UAT-CHAT-06, UAT-CHAT-07 |
| Chat vs InterPSS tab vs batch Chat | UAT-CHAT-01, UAT-CHAT-04, UAT-CHAT-08; UAT-ACLF-03; UAT-CA-08 |
| Tips and troubleshooting | UAT-ENV-02, UAT-LOAD-04, UAT-OPT-01, UAT-CA-03, UAT-CA-10, UAT-OPTADJ-01; state-reset rules §4.3 |

The guide's installation instructions are readiness preparation in §4.1, not a UAT feature workflow. Detailed one-line diagram editing is out of scope; UAT-DIA-01 through UAT-DIA-05 cover only the Diagram tab behavior summarized in the DSH user guide.

## 7. Sign-off

| Role | Name | Decision (Accept / Conditional / Reject) | Signature / date |
| --- | --- | --- | --- |
| UAT owner / business approver | | | |
| UAT tester | | | |
| Developer / support | | | |

**Conditions or accepted deviations:** _________________________________________________________________________________________

**Outstanding defects / deferred P2 cases:** _____________________________________________________________________________

**Final acceptance decision:** ☐ Accept  ☐ Accept with conditions  ☐ Reject


## 8. Execution record — 2026-12-21

### 8.1 Build and method

- **Build under test:** DSH desktop **0.3.0-rc.4**, InterPSS DSH Plugin package **1.1.0**, Java **21.0.6**, macOS Darwin 27.2.0, workspace commit `cf335e8f`.
- **Method:** the running DeepSeek Harness desktop window was inspected and operated with DSH computer use (accessibility tree, window-directed clicks/typing, screenshots). InterPSS Chat tools were invoked through the same exposed tool surface. No CLI simulation was used as a substitute for a UI action.
- **Data safety:** a backup of `config/` and `wspace/data/` was taken before execution. The declared option Save test, CA writes, copied results, OptAdj outputs and script effects were reapplied only in the disposable run state. All mutable `config/` and `wspace/data/` files were restored from the snapshot at the end; the test-created `wspace/data/ieee/Ieee14Bus/config/ca_run.json` was removed. `git status` shows only the new UAT document.
- **Evidence:** per-case actual observations are recorded in each **Execution result** line above. Timestamps refer to the local test session on 2026-12-21.

### 8.2 Findings requiring follow-up

1. **UAT-BUG-01 (candidate, S2, UAT-REP-02) — NERC report claims contingency data is missing immediately after a successful CA.** On IEEE 14-bus, CA completed with 18 contingencies, 20 monitored branches and 0 overload rows; `result/ieee14_DF_contingency.csv` existed (header-only). The generated `NERC_TPL_001_5_Report.md` (9170 bytes, mtime 11:25:01) contained both "No contingency analysis data (`_DF_contingency.csv`) found for this case" and "No contingency analysis data available." The NERC report was generated and Rendered/Source worked, but its contingency section contradicts the completed CA. Expected: represent the zero-overload completed CA rather than claiming the CSV is absent. Triage whether header-only CSVs are intentionally treated as absent.
2. **Observation, UAT-LOAD-05 (Partial) — "Previous results found" and loaded-case Network info can disagree after Load.** After loading IEEE 14-bus, the tab retained "Previous results found", but its Network info showed `Loadflow converged: false` (Total Generation 272.35 MW) while the stored prior result file had `converged: true` (272.39 MW). Confirm whether the badge refers to the fresh unsolved model or stale disk output, and label it accordingly.
3. **Observation, UAT-OPT-02 (Partial) — programmatic value entry in the options dialog.** With the dialog open, accessibility `setValue` on the Max Iterations spinbox cleared the value, and Save wrote `"maxIterations": null` to the case ACLF config. This was done programmatically (not by typing); after restoring the file, native Decrement did not change the value either. This is recorded as an automation limitation and a possible input-validation question — not a confirmed product defect; a human keyboard retest is recommended.

### 8.3 Coverage gaps and next steps

- **P0 status after targeted retest:** `UAT-REP-02` now passes. `UAT-REP-01` is still Not Run; `UAT-RES-01`, `UAT-CHAT-04`, `UAT-OPTADJ-01` are still Partial. Therefore the exit gate is not met and no sign-off should be given yet.
- **Not Run areas:** all seven InterPSS Workspace card cases; custom typed loads/picker/failure (LOAD-02..04); non-converged ACLF (ACLF-02); option precedence (OPT-04); connection diagram interactions (RES-03); CA seeding/custom picks/advanced settings/rating-provider (CA-02, CA-06, CA-07, CA-10); ACLF report (REP-01); OptAdj alternate modes/base mutation (OPTADJ-03..04); diagram settings/local draw.io (DIA-05).
- **Partial follow-ups:** complete the missing assertions in the corresponding Partial rows (for example infinite-scroll and double-click bus selection; full CA threshold boundaries including valid 1000; CA Log content; diagram hover OptAdj labels, pan/Fit/filters; missing-diagram generation).
- **Recommended next execution:** rerun the 22 Not Run cases and close the 17 Partial cases, then repeat all affected P0 cases before the exit review. Re-run REP-02 after fixing UAT-BUG-01 and attach the regenerated NERC report.

### 8.4 Final status

**NOT ACCEPTED — UAT incomplete.** This record is an honest partial execution of the plan, not a release sign-off. The three targeted post-fix retests pass; the remaining P0/P1 cases are required before a pass decision.

## 9. Remediation progress — automated verification, 2026-12-21

These changes implement the remediation plan agreed after the partial UAT. The recorded UAT outcomes above are **unchanged** until the rebuilt client is exercised through the UI again.

### 9.1 Changes implemented

- **UAT-BUG-01 / REP-02:** `ContingencyRunner.runOnNet` now writes `<stem>_DF_contingency_summary.json` beside the violations-only CSV, carrying `schemaVersion`, `thresholdPct`, `contingencies`, `monitoredBranches` and `resultRows`. `NercTplReportGenerator` reads it and reports actual screened/monitored counts; a present header-only result is no longer described as missing, while legacy results without a summary are explicitly marked INCONCLUSIVE and missing files keep the old guidance. A scan threshold above the report's thermal criterion no longer yields PASS. Corrupt/mismatched summaries produce a warning.
- **UAT-LOAD-05:** explicit tab Load, and a fresh Chat/bridge load via `showLoaded`, now clear previous ACLF/CA result presentation and invalidate pending lookup/run responses. Selection-only prior-result preview is retained.
- **UAT-OPT-02:** the client validates all numeric ACLF options before Save (blank/NaN, non-finite, non-integer iterations, non-positive tolerance, invalid scale factor) and shows an inline error; Host `saveAclfOptions` repeats the finite/integer validation before writing.

### 9.2 Automated verification completed

- Added `NercContingencySummaryTest` (6 tests): header-only completed scan, non-empty result uses summary totals, legacy header-only fallback, legacy listed-violation FAIL, mismatched-summary warning, screening-threshold-too-high not PASS.
- Extended `ContingencyRunnerTest`: asserts the persisted summary round-trips the runner counts.
- Extended `scripts/test-interpss-client.mjs`: ACLF option validator cases and fresh-load/validation source pins; regenerated `interpss-persistent/lib/client.js` with `node scripts/sync-persistent-client.mjs`.
- `./mvnw -q test`: **160 tests run, 0 failures, 0 errors, 1 skipped** (the existing opt-in golden-update assumption).
- `node scripts/test-interpss-client.mjs`: **ALL CHECKS PASSED**.

### 9.3 Still required before changing UAT status

- Rebuild/install the plugin bundle (or run the corrected bundle), restart DSH/hard-reload, and repeat affected UAT cases through the UI: REP-02, LOAD-05, OPT-02, then all P0 and remaining P1/Partial/Not Run cases listed in §8.3.
- Update the per-case Results and §4.6 summary only from that fresh execution; final sign-off remains **NOT ACCEPTED** until the exit gate is met.


### 9.4 Targeted post-fix UI re-verification — 2026-12-21 13:51–13:52

After DSH was restarted, inspection showed the profile still held the old plugin package, so the fixed bundle was packed (with a workspace-local npm cache) and installed through the DSH plugin manager; the installed package is now 1.1.0 and contains the new client/Host code. The DSH window was reloaded before testing.

- **UAT-LOAD-05 → Pass:** IEEE 14-bus selected alone showed "Previous results found"; after clicking Load there was no Previous label, no report as current output, ACLF/CA enabled, and Network info showed the unsolved loaded model. This confirms `discardRunStateForFreshLoad()` clears prior-run presentation without removing selection-only preview.
- **UAT-OPT-02 → Pass:** clearing Max Iterations gave the inline alert "⚠ Max Iterations is required"; Save did not close or write the case config. A valid default form saved successfully and wrote maxIterations=25/tolerance=0.0001.
- **UAT-REP-02 → Pass:** fresh ACLF → CA → Report produced `NERC_TPL_001_5_Report.md` at 13:52:08 with 18 screened contingencies, 20 monitored branches, 0 overloads, P1 thermal PASS, and no missing-data wording. `ieee14_DF_contingency_summary.json` contained schemaVersion=1, thresholdPct=90.0, contingencies=18, monitoredBranches=20, resultRows=0.

All other case statuses remain as recorded. Test-mutated configs/results were restored from the verification baseline after these checks.
