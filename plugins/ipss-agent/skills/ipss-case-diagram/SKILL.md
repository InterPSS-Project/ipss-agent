---
name: ipss-case-diagram
description: Use when asked to draw, create, regenerate or refresh a one-line diagram for an InterPSS simulation case — "draw the one-line diagram for this case", "make a diagram like the template", "put it in the case's diagram folder" — writing <case>/diagram/<stem>-oneline-generate.drawio plus a PNG preview from the case's ACLF result CSVs, in the style of wspace/template/oneline-diagram.drawio.
metadata:
  short-description: Generate a case one-line diagram
---
## Codex Desktop runtime

- Before the first InterPSS call, run `interpss_status({ workspaceRoot: "/absolute/path/to/ipss-agent" })`. The MCP process locks to that workspace; use a new chat for another repository.
- DSH tabs are not available here. The current case is the case loaded in the bridge, or pass `case` explicitly. Use Codex-native file tools for workspace browsing, Markdown reports, and generated diagrams.
- A JVM-intensive call may return `{ jobId, status }`. Poll `interpss_job_status({ jobId, waitSeconds: 30 })` until `completed` or `failed`, then read `result`.
- Use the interactive result card for Bus/Branch/Gen/Load/Contingency/OptAdj tables and report actions. `interpss_read_rows` is the same bounded paging API for chat-driven exploration.

# InterPSS Case Diagram

Draw the **one-line diagram** for a simulation case — vertical bus bars, undirected branches,
two-ring transformer symbols and `Bus-N` labels — and write it into the case's own `diagram/` folder,
where the **Diagram** tab previews it.

The diagram is **generated, never hand-placed**. `src/main/py/diagram/gen_oneline_diagram.py` lays the
network out from the case's result tables, routes every branch and writes both the `.drawio` and a
raster preview. The hand-laid `wspace/template/oneline-diagram.drawio` (IEEE 14-bus) is the style
contract that generator follows. Hand placement does not scale: the IEEE 118-bus case is 118 buses
and 186 branches.

## Inputs

| Input | Role |
|---|---|
| `<case>/result/<stem>_DF_bus.csv` | buses: id, number, name, type, load, generation |
| `<case>/result/<stem>_DF_branch.csv` | lines and transformers: from–to, `IsXfmr`, `Circuit` |
| `wspace/template/oneline-diagram.drawio` | style reference — read it before changing any style |

Both CSVs are ACLF output, so a case with no `result/*_DF_bus.csv` must be solved first
(`$ipss-case-aclf`). The `<stem>` is auto-detected, so tables named `ieee118_DF_*.csv` need no flag.

## Quick start

```bash
# numpy and Pillow are both required. Take the interpreter from load_workspace_dependencies when it
# is available (its python/bin/python3); a bare system python3 has numpy but no Pillow.
PY="${DSH_PYTHON:-$HOME/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/bin/python3}"

"$PY" src/main/py/diagram/gen_oneline_diagram.py wspace/data/ieee/Ieee118Bus \
    --title "IEEE 118-Bus One-Line Diagram"
```

The run prints the output path, the page size, bus/branch/edge counts and any overlapping
footprints, then reads the file back and prints its self-check. A non-zero exit means the self-check
failed.

Add **`--symbols both`** (or `gen` / `load`) when the user wants the equipment marks: a `○~`
generator circle from the **left** of every bus that has a row in `result/<stem>_DF_gen.csv`, and a
`↓` load arrow at the end of a lead-and-drop from the **right** of every bus in `_DF_load.csv`
(the generator always sits on the left, the load on the right). Each
hangs on a lead **edge anchored to its bus** (source = the bus, target = the symbol), so moving
the bus or the symbol in draw.io keeps the lead connected. Off by default, so an ordinary request
draws topology only.

## Workflow

1. **Resolve the case folder.** The case the chat is working on is the one in the active InterPSS bridge or
   held by the bridge (`$ipss-case-load` prints it, e.g. `data/ieee/Ieee118Bus/ieee118.ieee`), so the
   folder to pass is `wspace/data/ieee/Ieee118Bus` — the folder that holds the case file and
   `result/`. Pass it explicitly rather than guessing.
2. **Check the inputs.** `<case>/result/<stem>_DF_bus.csv` and `_DF_branch.csv` must exist; if they do
   not, solve the case with `$ipss-case-aclf` and re-run. The diagram's subtitle carries the counts
   from those tables.
3. **Generate.** Run the script with `--title`. For a case whose layout you dislike, try another
   `--seed` — same topology, another valid layout.
4. **Report** the `.drawio` path (in the case's `diagram/` folder) and that the **Diagram** tab
   renders the selected case's diagram with bus/branch tooltips (the active InterPSS bridge's old **Diagram**
   button is gone as of 0.6.9). Do not restate the geometry numbers unless asked.

## What gets drawn

| Element | Detail |
|---|---|
| Buses | one vertical bar per bus (4 x 52; the hand-laid template keeps 6) with its `Bus-N` label above |
| Branches | one line per `_DF_branch` row, undirected; parallel circuits bow slightly apart |
| Transformers | `IsXfmr = true` rows as two interlocking rings in one group cell, inline on the branch and clear of every bar and label |
| Loads / generators | **optional**, `--symbols gen|load|both` (default none). A bus gets the generator symbol iff it has **a row** in `result/<stem>_DF_gen.csv`, and the load symbol iff it has one in `_DF_load.csv` — status is row presence only, `InService` and the MW columns are ignored. One symbol per family per bus, on fixed sides of the bar: the generator (`○~` circle) on the **left**, the load (lead-then-drop ending in a `↓` arrow) on the **right**. Each lead is an **edge anchored to the bus** (`sgN` / `slN`, `endArrow=none`, source = the bus, target = the symbol), like a branch stub, so the connection survives moving either end. Both stay inside the bar's own footprint, so the page size does not change |
| Voltage | Not drawn **in the file**: every bar uses the template's single grey. The DSH diagram preview paints a bus whose solved `|V|` is outside **0.9–1.1 pu** red when it renders (0.6.18) — render-time only, so never bake a colour in for it. The subtitle names the levels only when the data supports it: the IEEE `Vn` name suffix, else the bus table's `NomVolt` when that is a real voltage, else nothing |
| Orientation | the case's first bus (**Bus 1**) is the top-left-most bus: the layout is rotated, then eased, until every other bar is right of and below it |
| Header | title and subtitle only (counts and voltage levels) — no legend box |

## Style rules (the template contract)

| Rule | Detail |
|---|---|
| Bus shape | vertical bar **4 x 52** (the hand-laid template keeps 6 x 52), fill `#666666`, stroke `#333333` — the same grey for every bus |
| Labels | `Bus-N` only (no name, no data), **10 px bold**, centred **above** its bar, drawn as a white-filled rect so the paper box masks any wire beneath the text |
| Branches | black `strokeWidth 1.5`, `endArrow=none`, no edge text; staggered taps so parallel lines leave a bar at different heights |
| Transformers | two 16 x 16 ellipses, `fillColor=none`, centres 8 px apart, inside **one** `style=group` cell, sitting inline on the branch |
| Equipment symbols (`--symbols`) | the generator hangs off the bar's **left** edge, the load off its **right** (fixed rule). The body is a `style=group` cell around one vertex (`<i>ggN</i>`/`<i>genN</i>` `ellipse` labelled `~`; `<i>lgN</i>`/`<i>ldN</i>` `shape=triangle;direction=south`), so draw.io moves it as one object; the lead is a real EDGE `<i>sgN</i>`/`<i>slN</i>` (`endArrow=none`, source the bus, target the symbol) with the bar's left edge as the generator's exit and its right edge as the load's, and **no fixed entry** (draw.io maps a pinned entry through the triangle's unrotated box, which lands the wire on the arrow's side — leaving it to draw.io attaches at the actual top-centre) — anchored at both ends like a branch stub, so moving either end keeps the connection. The load lead carries one waypoint for its lead-then-drop shape. Every part stays inside the 52 x 72 footprint |
| Routing | straight by default; one short local hop around a bar only when a straight line would cross one. Explicit waypoints and no `edgeStyle`, so draw.io and the app preview draw the same polyline. With `--symbols` the force path also hops round the symbols (the lattice path draws wires under them, like it does under bars) |
| Annotations | none: no bus data, no branch P/Q, no voltage colours (the `--symbols` equipment marks are the only optional mark) |

## Keeping the app preview working

- Bus bar cell ids must stay `busN` (lowercase) and their labels must read exactly `Bus-N`, or the
  preview loses the bus tooltip (`Bus-118` -> `bus118` -> the table's `Bus118`).
- Each transformer's two rings must stay children of their own `style=group` cell: the preview pairs
  the two stub edges through that group, so hovering any part of a transformer gives one branch
  tooltip.
- Every edge needs `endArrow=none` (a one-line diagram is undirected) and an explicit `strokeColor`.
- Keep the file uncompressed XML under `<mxfile>`, and under **20000 cells** and **4 MiB** — the
  preview's caps since 0.6.19 (the 118-bus diagram uses 465 cells / 137 KB, so the ceiling is only
  relevant for a case like Texas 2K: ~10.7k cells / ~3 MB, which now fits). A 2,000-bus case with
  both symbol families is ~12.3k cells — still inside it.
- **A free-end stub still draws (0.7.15+).** draw.io allows one end of an edge on a cell and the
  other as a bare `sourcePoint`/`targetPoint` — what you get when a stub is dragged off its ring, or
  an edge is relaid by hand. The preview reads each end independently, so both halves of a
  hand-adjusted transformer stay visible; before 0.7.15 that edge was dropped and the symbol looked
  one-sided. The guard's hand-laid checks read `wspace/template/oneline-diagram.drawio`, not the
  case's working diagram, which may carry symbols or hand edits.
- **The equipment symbols are inert in the tab.** `genN` / `ldN` are not `busN` ids and carry no
  branch pair, and their `sgN` / `slN` lead edges resolve to no pair either, so the preview paints
  them but shows no tooltip and no selection for them; that is deliberate. The load arrow is a draw.io `triangle`, which the preview only learned to draw in
  **0.7.14** — on an older plugin it degrades to a black rectangle in the DSH diagram preview (the
  draw.io desktop app is unaffected).
- **The flag colours live in a config, not in the file.** `config/net_diagram.json` (edited from the DSH diagram preview's gear dialog,
  0.6.26) sets the bus band/colour and the two branch flow-flag percents/colours; the tab paints them at render time. The generator
  still writes one grey per bar and no branch colour.
- **Do not bake voltage colour into the file.** The DSH diagram preview reads the case's
  `result/<stem>_DF_bus.csv` and paints out-of-band buses (`|V|` outside 0.9–1.1 pu) red as it
  renders (0.6.18); the `.drawio` itself stays one grey per bar, and the generator has no colour
  flag on purpose. A bar cell id that does not resolve to a table row simply stays grey.
- **The branch tooltip quotes the result tables, "when available".** Besides the base-case loading
  from `result/<stem>_DF_branch.csv` (0.6.30) and the CA table's contingency loading (0.6.31), since
  **0.7.7** an OptAdj run adds an `OptAdj Basecase Loading(%): …` or `OptAdj N-1 Loading(%): …` line
  (the family is the winning row's `loadingType`, 0.9.10) — the **post-redispatch**
  `loadingAfterPct` from `result/copied/<stem>_copy_DF_optadj_branch.csv`. Since **0.9.5** that line is
  **CopiedCase only**: the Basecase source deliberately does not list the OptAdj table, so the plain
  base-case view keeps just the base and contingency loadings (whether a base-folder OptAdj pair exists
  or not). Each line also needs the file to list that branch — the table holds only the run's scan
  candidates (90 % in the combined and N-1 modes, 50 % basecase) — so a missing OptAdj line means
  "no OptAdj row here", never a broken diagram.

## Flags

| Flag | Detail |
|---|---|
| `--out PATH` | write elsewhere (default `<case>/diagram/<stem>-oneline-generate.drawio`) |
| `--title TEXT` | page title and diagram name |
| `--no-png` | skip the PNG preview — the only part that needs Pillow |
| `--png PATH` | write the preview elsewhere |
| `--scale N` | preview scale factor (default 1.0; use 2 for a closer look) |
| `--seed N` | layout seed (default 11) |
| `--layout auto\|force\|lattice` | placement strategy. `auto` (default) = the force pipeline up to 250 buses, the lattice above; `force` = always the original pipeline; `lattice` = always one cell per bus with the branches drawn under the bars. A large case **must** use the lattice path — the force one cannot separate it |
| `--symbols none\|gen\|load\|both` | optional bus equipment symbols, default **none**: `gen` draws a `○~` circle on a short lead from the **left** of every bar with a row in `result/<stem>_DF_gen.csv`, `load` a `↓` arrow at the end of a lead-and-drop from the **right** of every bar with a row in `_DF_load.csv`, `both` draws both. Status is **row presence only** (`InService`/MW ignored), one symbol per family per bus; every part sits inside the bus footprint (page size unchanged) and each symbol is one `style=group` cell (`ggN` / `lgN`) around a single body, with a lead **edge** anchored bus→symbol, so it moves as one object and never detaches — 3 cells each — and the arrow needs plugin 0.7.14+ in the DSH diagram preview. Without the needed table the run exits with the missing path |
| `--check FILE` | validate an existing diagram against the same case, writing nothing. A file with symbols is checked against the equipment tables; a symbol-less file still passes |
| `--open` | after a passing self-check, hand the diagram to the draw.io editor through the draw.io MCP server |
| `--app-export [PNG]` | render it with the local draw.io **desktop app** (authoritative output; default `<stem>-oneline-drawio.png`). `--app PATH` points at another install |

## Self-check

Every run reads the diagram back the way the plugin's preview does and verifies: a `busN` cell and a
`Bus-N` label for every bus, no arrowheads, exactly two rings per transformer with the right parent
group, every equipment symbol in its group with a lead edge anchored `busN` -> the symbol, **no transformer symbol overlapping a bar or a label** (labels paint last, so such a symbol
renders as a clipped ring), **the first bus at the upper-left corner**, every branch resolving to a
bus pair, and a sane cell count and page. It
prints `PASS` or the failing lines and sets the exit code. `--check FILE` re-runs exactly that
against an existing file.

## Hand-off and round-trip with the draw.io MCP

The same diagram can be opened in — and pulled back from — the draw.io editor through the official
draw.io MCP server (`@drawio/mcp` 1.6.1, pinned at `$DSH_HOME/mcp-servers/drawio`):

| Route | When |
|---|---|
| `mcp__drawio__*` tools | Preferred. DSH mounts the server from the profile's `mcp-drawio` row (`@deepseek-ai/dsh-mcp-client`, stdio), which must be written with `insert:` — a bare `- id:` patch targets an existing row and a target that matches no row is **skipped silently**, restart after restart. Profile rows are composed when the app starts, so a session that began before the row was added has none of them |
| `python3 src/main/py/diagram/drawio_mcp.py …` | A host without the MCP tools (Codex, Claude Code, a plain shell). Same server, same tools: `list`, `get`, `set`, `open`, `shapes` |
| `gen_oneline_diagram.py <case> --open` | Generate, self-check and open the editor in one step |

The **desktop app** is a separate route, no MCP involved: `open -a draw.io <file>` to look at it, or
headless `/Applications/draw.io.app/Contents/MacOS/draw.io --no-sandbox --export --format png` — the
`--no-sandbox` is required inside this harness, whose own sandbox otherwise kills the renderer. Its
output is authoritative where the Pillow preview is an approximation, and it is what caught the
legend's collapsed line break and its overlap with the title on narrow pages.

Diagnostics when the tools are missing, both read-only via `cordis_inspect_query`: `Config.listConfigs`
with `{name: "@deepseek-ai/dsh-mcp-client"}` returns one entry when the row is live — note its id is
`include:mcp-drawio`, so querying the bare patch id says "unknown entry id" even on a healthy row —
and `Tool.listTools` lists the seven `mcp__drawio__*` tools. The server exposes tools only, no MCP
resources.

- `open` (`open_drawio_xml`) shows the page in the browser editor. It is the interactive step, never
  a substitute for the layout work.
- `get` / `set` (`get_page` / `set_page`) round-trip **one page of a local `.drawio`**. `get` is a
  pure read; `set` re-serialises the file, so its bytes change while ids, parents and geometry do
  not. **After a `set`, re-run the self-check** (`--check FILE`).
- Never route these diagrams through `open_drawio_csv`, `open_drawio_mermaid` or `postLayout: elk`:
  they auto-place generic shapes, which drops the bus bars, the transformer `group` cells and the
  `busN` / `Bus-N` ids the preview's tooltips resolve against.
- `shapes` searches the draw.io library — it does carry electrical stencils (`mxgraph.electrical.*`)
  if a symbol ever needs replacing.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `no *_DF_bus.csv / *_DF_branch.csv under … -- run ACLF first` | Solve the case (`$ipss-case-aclf`), then re-run |
| `ModuleNotFoundError: No module named 'PIL'` | Use the harness interpreter shown above, or pass `--no-png` |
| `layout did not separate for any attraction setting` | Rare; retry with another `--seed` and report it rather than hand-editing coordinates |
| `note: transformer X-Y: no clear spot on the branch` (many) | On the **force** path this is the earliest sign that a case is past what it handles: expect the self-check to `FAIL` on overlaps. Re-run with `--layout lattice` (or `auto`) instead of burning seeds |
| Self-check `FAIL … overlapping bus footprints` | The layout shipped a collision. On the lattice path this should be impossible (cells are 1.73 x 1.53 footprints apart) — report it as a bug with the case and seed |
| Self-check prints `FAIL …` | Report the failing line: an id/parent convention above was broken, a transformer symbol could not be placed clear of a bar/label, or the first bus is not the top-left-most (the run also prints a `note:` line for the last two) |
| `--check` reports the Bus 1 corner rule on a hand-*laid* file | Expected: the hand-laid IEEE 14-bus template predates the rule. It is a generated-diagram convention |
| `--symbols gen needs …_DF_gen.csv` (or `load`) | The equipment table for the requested family is missing under `result/` — run ACLF, or drop that family from `--symbols` |
| `--symbols would make this diagram N cells; the preview limit is 20000` | The case is too large for symbols on top of its bars/edges (e.g. the 78k-bus OpenEInterconnect): re-run without `--symbols`, or draw the symbols on a smaller equivalent case |
| A bus looks like it should have a symbol but does not | Status is a **row in `_DF_gen.csv` / `_DF_load.csv`** for that bus; check the equipment table (an empty table means no symbols). The `InService` flag is deliberately ignored, and the bus table's `GenP`/`LoadP` columns play no part |
| The diagram is for the wrong case | `case_dir` is what decides — pass it explicitly |
| draw.io shows a line the DSH diagram preview does not (or the two views disagree) | A hand-edited draw.io file: a stray connexion saved into it (often an edge whose end is a group cell, which the tab drops). Regenerate — the run overwrites the file — and note the self-check now fails any edge that is not `eN`/`sgN`/`slN` or connects no bus |
| The preview shows nothing | The `.drawio` must sit in the **selected** case's `diagram/` folder, and the **Diagram** tab lists `.drawio` files only (the PNG is ignored) |

## Limitations

- **Axes are layout, not geography.** Hop distance drives position, so neighbouring buses are a few
  branches apart, not a few miles.
- **Wires still cross.** 186 branches over 118 bars cannot be crossing-free; the geometry (bars,
  labels, transformer symbols) is collision-free, the routes are not.
- **Two placement strategies, chosen by size.** `--layout auto` (the default) uses the **force**
  pipeline up to 250 buses — proven to ~118 buses / 465 cells — and the **lattice** path above it.
  The force path searched for a separation and could fail silently: Texas 2K (2000 buses / 3220
  branches / 861 transformers) produced a **4000 x 4 907 300 px** page with **2193 overlapping
  footprints** and 127 self-check failures, and the crowding announced itself first as
  `note: transformer X-Y: no clear spot on the branch` lines.
- **The lattice path places 2000 buses** (measured on Texas 2K): `placed 2000 buses with the lattice
  strategy in ~17s`, **8000 x 6000** page at 43% fill, **0 overlapping footprints**, 0 transformer
  overlaps, all 861 symbols in reserved gaps, self-check `PASS` in ~18 s, 10 671 cells / 2.95 MiB
  (inside the preview caps). The graph is clustered (≤48 buses each), every cluster is laid out with
  the force pipeline at a size it is proven at, and every bus then owns one lattice cell, so
  separation and the top-left anchor hold by construction. Branch grid distance: median 4 cells,
  p95 71 — the tail is the tie lines between the case's many small islands.
- **Large cases get a schematic look.** On the lattice path the buses sit on a regular grid and the
  branches are drawn *under* the bars (the bars mask the wires, so no hop is needed), which is what
  makes 2000 bars and 3220 branches legible. Small cases keep the force look unchanged.
- **The preview is approximate** — no orthogonal auto-routing, no arrowheads, one font size — and a
  fitted 1900 x 1700 page makes 10 px labels small until you zoom. Open the file in draw.io when
  exact geometry matters.
- **The PNG is not a diagrams.net export**; it is a Pillow re-render of the same geometry, for a
  quick look.
- **Regenerating replaces the file.** Hand edits to a generated `.drawio` are lost on the next run.

## Related

- `$ipss-case-aclf` — writes the `*_DF_*.csv` the diagram is drawn from
- `$ipss-case-load` — load or switch the case the diagram is for
- `$ipss-case-info`, `$ipss-case-summary` — the case's counts and totals, without drawing anything
- [docs/oneline-diagram-process.md](../../../docs/oneline-diagram-process.md) — the full process,
  the template's rules and the generator's layout pipeline
