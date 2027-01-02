// InterPSS persistent dual-face plugin — Client half (browser bundle).
//
// This is the browser half of `@deepseek-ai/dsh-interpss`, served at
// /plugins/@deepseek-ai/dsh-interpss/client.js. It registers the InterPSS tab
// in the `conversation.view` slot (between Chat and Trajectory) and calls the
// Host half through the `/api` RPC endpoints `interpss/<method>`.
//
// Built from src/client-body.js (Load button, case/action rows, CA button +
// contingency CSV viewer, network-info panel, report dialog), with the persistent
// transport (connection.rpc.call over the /api Typert gateway) substituted for the
// source body's host.call bridge. It also contributes the Start guide's
// "InterPSS Workspace" card: a sidebar tab rooted at the workspace's wspace/
// folder (0.7.18).

window.__ModuleLoader__.load({
  id: "@deepseek-ai/dsh-interpss",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    var React = require("react");
module.exports = {
  inject: ['slots', 'sidebarRightTabs', 'remote', 'remote.workspaceFiles'],
  apply(ctx) {
    const callRemote = (method, input) => {
      const connection = ctx.get('connection')
      if (connection === undefined) return Promise.reject(new Error('InterPSS: client connection service unavailable'))
      return connection.rpc.call('/api', 'interpss/' + method, { args: { input: input } }).then((result) => {
        if (result && result.ok) return result.value
        const message = (result && result.error && result.error.message) ? result.error.message : 'remote call failed'
        return Promise.reject(new Error(message))
      })
    }
    const PRESETS = [
      { label: 'IEEE 118-bus', format: 'ieee', input: 'data/ieee/Ieee118Bus/ieee118.ieee' },
      { label: 'IEEE 14-bus', format: 'ieee', input: 'data/ieee/Ieee14Bus/ieee14.ieee' },
      { label: 'Texas 2K-bus', format: 'psse', input: 'data/psse/Texas2K/Texas2k_series24_case1_2016summerPeak_v36.RAW' },
    ]

    // The three case-file types the picker offers, in dropdown order. One table so the select,
    // the picker's badge / empty text and the placeholder cannot drift; the values are the ones
    // the Host's CASE_PATH_RE and the bridge's NetworkLoader dispatch on.
    const CASE_FORMATS = [
      { format: 'ieee', label: 'IEEE CDF', badge: 'IEEE', ext: '.ieee', example: 'data/ieee/Ieee118Bus/ieee118.ieee' },
      { format: 'psse', label: 'PSS/E RAW', badge: 'PSSE', ext: '.raw', example: 'data/psse/Texas2K/Texas2k_series24_case1_2016summerPeak_v36.RAW' },
      { format: 'bpa', label: 'BPA Dat', badge: 'BPA', ext: '.dat', example: 'data/bpa/ieee9/IEEE9.dat' },
    ]

    // Which type a case path is: PSS/E for .raw, BPA Dat for .dat, IEEE CDF otherwise.
    function caseFormatOfPath(input) {
      const path = typeof input === 'string' ? input : ''
      if (/\.raw$/i.test(path)) return 'psse'
      if (/\.dat$/i.test(path)) return 'bpa'
      return 'ieee'
    }

    // The table row for a format; an unknown format reads as IEEE CDF rather than blank.
    function caseFormatEntry(format) {
      const found = CASE_FORMATS.find((f) => f.format === format)
      return found === undefined ? CASE_FORMATS[0] : found
    }

    function casePickerEmptyText(format) {
      const f = caseFormatEntry(format)
      return 'No ' + f.label + ' (' + f.ext + ') files found under wspace/data.'
    }

    // `IEEE9.dat` -> `IEEE9`. The Java side strips any extension (ProjectPaths.stem), so the
    // tab must too or the result files it looks for would not be the ones the run wrote.
    function caseStem(name) {
      return String(name).replace(/\.(ieee|raw|dat)$/i, '')
    }

    // The CA dialog's solver fields (0.7.2), in the order the advanced panel lists them. One table
    // drives the form's defaults, its validation, the payload written to ca_run.json, the run and
    // the controls themselves; the keys and every default match the Host's DEFAULT_CA_CONFIG and
    // the Java `CaRunConfig`, so the three cannot disagree about a knob's name or its default.
    const CA_SOLVER_FIELDS = [
      { key: 'dclfInclLoss', label: 'Include losses (INC_LOSS)', kind: 'bool', def: true },
      { key: 'solutionMethod', label: 'Solution method', kind: 'select', options: ['SparseEqnSolve', 'WoodburyMatrixUpdate'], def: 'SparseEqnSolve' },
      { key: 'kluEndpointRhsBatchSize', label: 'KLU RHS batch size (0 = off)', kind: 'number', min: 0, max: 1000000, integer: true, def: 0 },
      { key: 'woodburyMonitorBatchSize', label: 'Woodbury monitor batch size (0 = off)', kind: 'number', min: 0, max: 1000000, integer: true, def: 0 },
      { key: 'cacheViolationCombinedShiftFactors', label: 'Cache violation shift factors', kind: 'bool', def: false },
      { key: 'islandingTreatment', label: 'Islanding treatment', kind: 'select', options: ['SKIP', 'ANCHORED_COMPENSATE_ONE_BUS', 'FULL_DCLF_REPLAY'], def: 'ANCHORED_COMPENSATE_ONE_BUS' },
      { key: 'n1IslandingReplayEnabled', label: 'N-1 islanding replay', kind: 'bool', def: false },
      { key: 'multiOutageReplayMode', label: 'Multi-outage replay', kind: 'select', options: ['EXACT_TOPOLOGY', 'HIGH_IMPEDANCE'], def: 'EXACT_TOPOLOGY' },
      { key: 'highImpedanceReactancePu', label: 'High impedance X (pu)', kind: 'number', min: 0, exclusiveMin: true, max: 100000000, def: 10000 },
      { key: 'turnOffIslandBus', label: 'Turn off island buses', kind: 'bool', def: true },
      { key: 'autoTurnLine2Xfr', label: 'Auto turn line into transformer', kind: 'bool', def: true },
      { key: 'ratingProvider', label: 'Rating provider', kind: 'select', options: ['default', 'RATING_A', 'RATING_B'], def: 'default' },
      { key: 'threads', label: 'Threads (0 = all cores)', kind: 'number', min: 0, max: 1024, integer: true, def: 0 },
    ]

    const caFieldStyle = { padding: '0 8px', borderRadius: '6px', border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)', height: '30px', boxSizing: 'border-box', width: '100%' }

    // The form's value for a solver field, as its control expects it: booleans stay booleans,
    // everything else is a string so a half-typed number is validated rather than coerced.
    function caSolverFieldValue(field, config) {
      const raw = config === null || config === undefined ? undefined : config[field.key]
      if (field.kind === 'bool') return typeof raw === 'boolean' ? raw : field.def
      if (raw === undefined || raw === null || raw === '') return String(field.def)
      return String(raw)
    }

    // The first unusable solver field, or null. Mirrors the Host's `validateCaConfig` (which
    // rejects the same values again) and the Java `CaRunConfig` behind it.
    function caSolverError(form) {
      for (const field of CA_SOLVER_FIELDS) {
        const value = form[field.key]
        if (field.kind === 'bool') continue
        if (field.kind === 'select') {
          if (field.options.indexOf(value) < 0) return field.label + ' must be ' + field.options.join(' | ')
          continue
        }
        const n = Number(value)
        // `exclusiveMin` is for the knobs the runner wants strictly positive (a reactance, for
        // instance): 0 is a value it rejects, so the dialog must not call it usable.
        const belowMin = field.exclusiveMin === true ? !(n > field.min) : n < field.min
        if (value === '' || value === null || value === undefined || !Number.isFinite(n) ||
            belowMin || n > field.max) {
          return field.label + (field.exclusiveMin === true
            ? ' must be a number greater than ' + field.min
            : ' must be a number between ' + field.min + ' and ' + field.max)
        }
        if (field.integer === true && !Number.isInteger(n)) return field.label + ' must be a whole number'
      }
      return null
    }

    // The solver fields as the Host wants them (numbers coerced, booleans real booleans).
    function caSolverPayload(form) {
      const out = {}
      for (const field of CA_SOLVER_FIELDS) {
        if (field.kind === 'bool') out[field.key] = form[field.key] === true
        else if (field.kind === 'select') out[field.key] = form[field.key]
        else out[field.key] = Number(form[field.key])
      }
      return out
    }

    let lastSelection = { mode: '0', customFormat: 'ieee', customInput: '' }
    let checkSeq = 0
    let reportSeq = 0
    let aclfRunSeq = 0
    let caRunSeq = 0
    let diagramSeq = 0
    let diagramLoadSeq = 0
    let resultSeq = 0
    // The diagram the Diagram tab last opened. Kept beside `lastSelection` because it has
    // to outlive the view: switching to another conversation view unmounts this one, and
    // coming back should land on the same diagram rather than the folder's first.
    let diagramChoice = ''
    // The bridge-held case this tab has already mirrored into its picker. A chat tool
    // can load another case while the tab shows one the user picked, so the picker
    // follows the bridge — but only when the bridge case *changes*, which leaves a
    // deliberate, not-yet-loaded picker choice alone.
    let bridgeCaseSeen = ''

    // Which picker state shows a case path: a preset index, or the custom-path row
    // (PSS/E for .raw, BPA Dat for .dat, IEEE CDF otherwise). Pure, so the sync effect
    // stays a one-liner.
    function bridgeCaseSelection(input) {
      const index = PRESETS.findIndex((p) => p.input === input)
      if (index >= 0) {
        return { mode: String(index), customInput: '', customFormat: PRESETS[index].format }
      }
      return {
        mode: 'custom',
        customInput: input,
        customFormat: caseFormatOfPath(input),
      }
    }

    // The case the InterPSS tab has selected, derived from its picker state. The InterPSS
    // tab owns "the current simulation case"; the Diagram tab only follows it, so the
    // selection is shared here rather than being asked of the Host. One conversation view
    // is mounted at a time, so a plain module-level value is enough: the Diagram tab seeds
    // from it when it mounts, and every `onCaseChanged` keeps it current.
    function selectionCaseInput() {
      if (lastSelection.mode === 'custom') return lastSelection.customInput.trim()
      const p = PRESETS[Number(lastSelection.mode)]
      return p ? p.input : ''
    }
    let selectedCaseInput = selectionCaseInput()

    // Listeners for the shared selection. A view that is already mounted (the InterPSS
    // Workspace explorer) follows a case picked in the InterPSS tab immediately, instead
    // of waiting for its next mount.
    const selectionListeners = new Set()
    function publishSelection(input) {
      selectedCaseInput = input
      for (const listener of selectionListeners) {
        try { listener(input) } catch (e) {}
      }
    }

    // Adopt a case the Host holds into the shared selection. The InterPSS picker does this
    // with its own UI bookkeeping (`adoptBridgeCase`); the Diagram tab needs only the
    // picker state to follow, so that opening the InterPSS tab lands on the same case.
    function adoptSelectedCase(input) {
      const selection = bridgeCaseSelection(input)
      lastSelection.mode = selection.mode
      lastSelection.customInput = selection.customInput === '' ? lastSelection.customInput : selection.customInput
      lastSelection.customFormat = selection.customFormat
      publishSelection(input)
    }

    // Which diagram the Diagram tab shows for a case: the one the user last opened
    // (`remembered`) while it is still in the folder, else the first. An empty folder is
    // null, which the tab renders as "no diagram yet" rather than as an empty preview.
    // Pure — the remembered path is passed in — so the guard can exercise it directly.
    function drawioTabChoice(files, remembered) {
      if (!Array.isArray(files) || files.length === 0) return null
      const kept = files.find((f) => f !== null && typeof f === 'object' && f.path === remembered)
      if (kept !== undefined) return kept.path
      const first = files[0]
      return first !== null && typeof first === 'object' && typeof first.path === 'string' && first.path !== ''
        ? first.path
        : null
    }

    // Editable fields of the AC Loadflow Option dialog, keyed by the real
    // config/aclf_run.json property names. The value's JS type drives the form
    // control: boolean -> checkbox, number -> numeric input, string -> select.
    const OPT_DEFAULTS = {
      lfMethod: 'NR',
      polarCoordinate: true,
      tolerance: 1.0e-4,
      tolUnitType: 'PU',
      maxIterations: 20,
      nonDivergent: true,
      busLoadLowVoltAdj: true,
      vConstPMin: 0.7,
      vConstIMin: 0.5,
      checkGenQLimImmediate: false,
      autoSetZeroZBranch: true,
      turnOffIslandBus: true,
      autoTurnLine2Xfr: true,
      includeAdjustments: true,
      applyLimitControl: true,
      pvBusLimitControl: true,
      pqBusLimitControl: true,
      limitBackoffCheck: false,
      applyVoltAdjust: true,
      remoteQBusControl: true,
      switchedShuntAdjust: true,
      svcFactsAdjust: true,
      xfrTapControl: true,
      hvdcTapControl: true,
      applyDiscreteAdjust: true,
      applyPowerAdjust: true,
      psXfrPControl: true,
      optAlgo: 'CUBIC_EQN',
      variableUpdateLimit: false,
      deltaVAngLimit: 0.2,
      deltaVMagLimit: 0.1,
      stopNoSolutionFound: false,
      minScaleFactor: 0.01,
      limitCtrlStartPoint: 10,
      limitCtrlApplyType: 'DURING_ITERATION',
      limitCtrlTolearnceFactor: 10.0,
      voltAdjStartPoint: 10,
      voltAdjApplyType: 'DURING_ITERATION',
      voltAdjTolearnce: 0.005,
      dQ_dVThreshold: 1.0,
      powerAdjStartPoint: 10,
      powerAdjApplyType: 'POST_ITERATION',
      powerAdjTolearnceFactor: 10.0,
      pvLimitAccFactor: 1.0,
      reQBusAccFactor: 1.0,
      xfrTapAccFactor: 1.0,
      pqLimitAccFactor: 1.0,
      svcAccFactor: 1.0,
      psXfrPContrlAccFactor: 1.0,
    }

    const OPT_INT_KEYS = ['maxIterations', 'limitCtrlStartPoint', 'voltAdjStartPoint', 'powerAdjStartPoint']

    function buildOptForm(config) {
      const f = {}
      for (const k in OPT_DEFAULTS) {
        const d = OPT_DEFAULTS[k]
        const v = config ? config[k] : undefined
        if (typeof d === 'boolean') f[k] = v != null ? !!v : d
        else if (typeof d === 'number') f[k] = String(v != null && v !== '' ? v : d)
        else f[k] = (v != null && v !== '') ? v : d
      }
      if (f.tolUnitType === 'mVA') f.tolUnitType = 'MVA'
      // desktop-style scientific notation for the convergence tolerance
      if (f.tolerance !== '') {
        const t = parseFloat(f.tolerance)
        if (!isNaN(t)) f.tolerance = t.toExponential(1).toUpperCase()
      }
      return f
    }

    function configFromForm(form) {
      const next = {}
      for (const k in OPT_DEFAULTS) {
        const d = OPT_DEFAULTS[k]
        if (typeof d === 'boolean') next[k] = !!form[k]
        else if (typeof d === 'number') next[k] = OPT_INT_KEYS.indexOf(k) !== -1 ? Math.round(parseFloat(form[k])) : parseFloat(form[k])
        else next[k] = form[k]
      }
      if (next.tolUnitType === 'MVA') next.tolUnitType = 'mVA'
      return next
    }

    const OPT_NUMBER_LABELS = {
      tolerance: 'Tolerance',
      maxIterations: 'Max Iterations',
      minScaleFactor: 'Min Scale Factor',
      limitCtrlStartPoint: 'Limit Ctrl StartPoint',
      voltAdjStartPoint: 'Voltage Adj StartPoint',
      powerAdjStartPoint: 'Power Adj StartPoint',
    }

    // The options dialog used to pass parseFloat('') === NaN through JSON as null.
    // Keep the valid range in the client for immediate feedback; the Host repeats the
    // finite/integer checks before writing because it is reachable without this form.
    function aclfOptionsError(form) {
      if (form === null || typeof form !== 'object') return 'ACLF options are not available'
      for (const k in OPT_DEFAULTS) {
        if (typeof OPT_DEFAULTS[k] !== 'number') continue
        const label = OPT_NUMBER_LABELS[k] || k
        const raw = form[k]
        if (raw === null || raw === undefined || String(raw).trim() === '') return label + ' is required'
        const n = Number(raw)
        if (!Number.isFinite(n)) return label + ' must be a finite number'
        if (OPT_INT_KEYS.indexOf(k) !== -1 && !Number.isInteger(n)) return label + ' must be a whole number'
        if (k === 'maxIterations' && n < 1) return 'Max Iterations must be at least 1'
        if (k === 'tolerance' && !(n > 0)) return 'Tolerance must be greater than 0'
        if (k === 'minScaleFactor' && !(n > 0 && n <= 1)) return 'Min Scale Factor must be greater than 0 and at most 1'
        if (OPT_INT_KEYS.indexOf(k) !== -1 && n < 0) return label + ' must be zero or greater'
      }
      return null
    }

    const mono = {
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      fontSize: '12px',
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-word',
      margin: 0,
    }
    const panel = {
      border: '1px solid var(--dsw-alias-border-l1)',
      borderRadius: '8px',
      padding: '12px',
      marginTop: '12px',
      background: 'var(--dsw-alias-bg-layer-1)',
      overflowY: 'auto',
    }
    const btn = {
      padding: '0 14px',
      borderRadius: '6px',
      border: '1px solid var(--dsw-alias-border-l1)',
      background: 'var(--dsw-alias-bg-layer-1)',
      color: 'var(--dsw-alias-label-primary)',
      cursor: 'pointer',
      height: '34px',
      boxSizing: 'border-box',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
    }
    const searchIcon = React.createElement('svg',
      { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' },
      React.createElement('circle', { cx: 11, cy: 11, r: 8 }),
      React.createElement('line', { x1: 21, y1: 21, x2: 16.65, y2: 16.65 }),
    )
    const gearIcon = React.createElement('svg',
      { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' },
      React.createElement('circle', { cx: 12, cy: 12, r: 3 }),
      React.createElement('path', { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' }),
    )
    // The draw.io app mark, drawn inline: the toolbar must work offline and the app page CSP
    // cannot be assumed, so there is no remote image here. Orange tile, white two-node flow.
    const drawioAppIcon = React.createElement('svg',
      { width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': 'true', style: { display: 'block' } },
      React.createElement('rect', { x: 0.75, y: 0.75, width: 14.5, height: 14.5, rx: 3.5, fill: '#F08705' }),
      React.createElement('path', { d: 'M4.3 4.3h3v3h-3z M8.7 8.7h3v3h-3z', fill: '#FFFFFF' }),
      React.createElement('path', { d: 'M7.3 5.8h2.9v2.9', fill: 'none', stroke: '#FFFFFF', strokeWidth: 1.2 }),
    )
    const thStyle = { position: 'sticky', top: 0, zIndex: 1, padding: '4px 8px', border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-overlay)', textAlign: 'left', fontWeight: 600, whiteSpace: 'nowrap' }
    const tdStyle = { padding: '3px 8px', border: '1px solid var(--dsw-alias-border-l1)', whiteSpace: 'nowrap' }
    const tableStyle = { borderCollapse: 'collapse', fontSize: '12px', marginTop: '8px', width: '100%' }

    function formatValue(v, decimals) {
      const d = decimals != null ? decimals : 4
      const s = v == null ? '' : String(v)
      const t = s.trim()
      if (t === '') return s
      // only touch plain-decimal or scientific numeric strings (e.g. -0.51, 3.4E-4)
      if (!/^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(t)) return s
      const mantissa = t.split(/[eE]/)[0]
      const dot = mantissa.indexOf('.')
      if (dot === -1) return s
      if (mantissa.length - dot - 1 <= d) return s
      const n = Number(t)
      if (!Number.isFinite(n)) return s
      return String(parseFloat(n.toFixed(d)))
    }

    // The display rule the result tables share (0.9.8): a column that reads as a percentage or a
    // power magnitude shows two digits after the point, so a loading of 103.4056 prints as 103.41
    // and a flow of -827.2444 as -827.24. Every other column keeps `formatValue`'s four-decimal
    // trim -- ids, status flags and per-unit values are untouched, and a non-numeric cell passes
    // through as it arrived.
    const RESULT_MAGNITUDE_COLUMN = /(%|pct|percent|mw|mva)/i
    // Columns whose HEADER carries no unit but whose values are MW: the OptAdj gen table's
    // `genName, genP, adjP, limitMax, limitMin`. Keyed case-SENSITIVELY on purpose — the bus table's
    // `GenP`/`GenQ` are per unit and must keep their decimals (2.324 pu, not 2.32).
    const RESULT_MW_COLUMNS = { adjP: true, genP: true, limitMax: true, limitMin: true }

    function formatCellText(value, column) {
      const text = value === null || value === undefined ? '' : String(value)
      const name = column === null || column === undefined ? '' : String(column)
      const bare = name.trim()
      if (!RESULT_MAGNITUDE_COLUMN.test(name) && !Object.prototype.hasOwnProperty.call(RESULT_MW_COLUMNS, bare)) {
        return formatValue(text)
      }
      if (!/^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(text.trim())) return text
      const n = Number(text)
      return Number.isFinite(n) ? n.toFixed(2) : text
    }

    function fmt(v, d) {
      const n = Number(v)
      if (!Number.isFinite(n)) return v == null ? '' : String(v)
      return n.toFixed(d)
    }

    function busTooltip(rec) {
      if (!rec) return 'Bus info'
      const lines = []
      lines.push('Bus Name: ' + (rec.name || ''))
      lines.push('BaseVolt: ' + fmt(rec.baseKV, 2))
      lines.push('Status: ' + (rec.status || ''))
      lines.push('')
      lines.push('Voltage (pu): ' + fmt(rec.voltMag, 4))
      lines.push('Angle (degrees): ' + fmt(rec.voltAng, 2))
      if (rec.genCount > 0) {
        lines.push('')
        lines.push('Bus GenCode: ' + (rec.genCode || ''))
        lines.push('Number of generators: ' + rec.genCount)
      }
      if (rec.loadCount > 0) {
        lines.push('')
        lines.push('Bus LoadCode: ' + (rec.loadCode || ''))
        lines.push('Number of loads: ' + rec.loadCount)
      }
      const complexPu = (p, q) => {
        const pn = p === null || p === undefined ? 0 : Number(p)
        const qn = q === null || q === undefined ? 0 : Number(q)
        const ps = Number.isFinite(pn) ? pn.toFixed(2) : '0.00'
        const qs = Number.isFinite(qn) ? Math.abs(qn).toFixed(2) : '0.00'
        return ps + (Number.isFinite(qn) && qn < 0 ? ' - j' : ' + j') + qs
      }
      lines.push('')
      lines.push('Gen (pu): ' + complexPu(rec.totalGenP, rec.totalGenQ))
      lines.push('Load (pu): ' + complexPu(rec.totalLoadP, rec.totalLoadQ))
      return lines.join('\n')
    }

    function fmt4(v) {
      const n = Number(v)
      if (!Number.isFinite(n)) return v == null ? '' : String(v)
      return String(parseFloat(n.toFixed(4)))
    }

    function pqText(p, q) {
      const pn = Number(p)
      const qn = Number(q)
      const pf = Number.isFinite(pn) ? String(parseFloat(pn.toFixed(4))) : String(p == null ? '' : p)
      const qf = Number.isFinite(qn) ? String(parseFloat(Math.abs(qn).toFixed(4))) : String(q == null ? '' : q)
      const sign = (Number.isFinite(qn) && qn < 0) ? ' - j' : ' + j'
      return pf + sign + qf
    }

    // A percent as the tooltip says it: one decimal at most, and no pointless `.0` (`59%`, not
    // `59.0%`). Anything that is not a number is "not available", and the line is left out.
    function loadingText(value) {
      const n = parseFloat(String(value === undefined || value === null ? '' : value).trim())
      if (!Number.isFinite(n)) return null
      return (Math.round(n * 10) / 10) + '%'
    }

    // `extra.contingencyLoading` is the worst contingency loading for this branch, which only the
    // Diagram tab has (it reads the CA result table for the flags); the connection diagram passes
    // nothing and simply gets no contingency line. The base-case loading comes from the branch table
    // the row itself came from, so it shows wherever that table is the source -- and neither line
    // appears for a table without those columns.
    // `extra.optAdjLoading` is the same idea for the OptAdj result table. Every mode writes that one
    // pair (0.9.4), so there is a single line and its label names no mode — whichever run wrote the
    // file is the one it reports. Also Diagram-tab-only, also "when available".
    function branchTooltip(r, extra) {
      if (!r) return 'Branch info'
      const isXfmr = r[12] === 'true'
      const lines = []
      lines.push('Branch ID: ' + (r[0] || ''))
      lines.push('Branch Type: ' + (isXfmr ? 'Transformer' : 'Line'))
      lines.push('Circuit: ' + (r[2] || ''))
      lines.push('Status: ' + (r[3] || ''))
      lines.push('')
      lines.push('From Bus: ' + (r[4] || '') + ' (' + (r[6] || '') + ')')
      lines.push('To Bus: ' + (r[7] || '') + ' (' + (r[9] || '') + ')')
      lines.push('')
      lines.push('Power From->To: ' + pqText(r[19], r[20]))
      lines.push('Power To->From: ' + pqText(r[21], r[22]))
      const extras = extra === undefined || extra === null ? {} : extra
      const basecase = loadingText(r[24])
      const contingency = loadingText(extras.contingencyLoading)
      const optAdj = loadingText(extras.optAdjLoading)
      // The family the OptAdj table reported for this branch (0.9.10); absent on an older file.
      const optAdjType = extras.optAdjType === 'Basecase' || extras.optAdjType === 'N-1' ? extras.optAdjType : null
      if (basecase !== null || contingency !== null || optAdj !== null) {
        lines.push('')
        if (basecase !== null) lines.push('Basecase Loading(%): ' + basecase)
        if (contingency !== null) lines.push('Contingency Loading(%): ' + contingency)
        if (optAdj !== null) {
          lines.push('OptAdj ' + (optAdjType === null ? '' : optAdjType + ' ') + 'Loading(%): ' + optAdj)
        }
      }
      return lines.join('\n')
    }

    // A sortable header cell. Clicking hands the column name to the caller, which re-reads
    // the file through `readCsv` with that sort — the Host sorts the whole file before
    // slicing a page, so paging follows the order. The active column carries its direction.
    function csvHeaderCell(h, key, sort) {
      const label = String(h).trim()
      const column = sort !== null && sort !== undefined && typeof sort.column === 'string' ? sort.column : null
      const active = column !== null && column.toLowerCase() === label.toLowerCase()
      const onSort = sort !== null && sort !== undefined && typeof sort.onSort === 'function' ? sort.onSort : null
      return React.createElement('th', {
        key: key,
        onClick: onSort === null ? undefined : () => onSort(label),
        title: onSort === null ? undefined : 'Sort by ' + label,
        style: onSort === null ? thStyle : { ...thStyle, cursor: 'pointer', userSelect: 'none' },
      }, h + (active ? (sort.desc === true ? ' \u25bc' : ' \u25b2') : ''))
    }

    // Clicking a header sorts by it (ascending first); clicking the sorted one flips the
    // direction. Pure, so the panel's state change stays a one-liner. Shared by the tab's
    // result table and the ACLF explorer card, so it lives in the tab body.
    function nextCsvSort(column, desc, clicked) {
      const name = String(clicked === null || clicked === undefined ? '' : clicked).trim()
      if (name === '') return { column: column, desc: desc === true }
      if (column !== null && String(column).toLowerCase() === name.toLowerCase()) {
        return { column: column, desc: !(desc === true) }
      }
      return { column: name, desc: false }
    }

    function renderCsvTable(header, rows, busCols, onBusDoubleClick, formatDecimals, sort) {
      if (!header) return null
      const headerCols = header.split(',')
      const isBusCol = (ci) => busCols && onBusDoubleClick && busCols.indexOf(ci) !== -1
      return React.createElement('table', { style: tableStyle },
        React.createElement('thead', null,
          React.createElement('tr', null, headerCols.map((h, i) => csvHeaderCell(h, i, sort))),
        ),
        React.createElement('tbody', null,
          (rows || []).map((r, ri) => React.createElement('tr', { key: ri }, r.split(',').map((c, ci) => {
            const display = formatDecimals != null
              ? formatValue(c, formatDecimals)
              : formatCellText(c, headerCols[ci])
            if (isBusCol(ci)) {
              return React.createElement('td', {
                key: ci,
                style: { ...tdStyle, cursor: 'pointer', color: 'var(--dsw-alias-brand-primary)', textDecoration: 'underline' },
                title: 'Double-click to select bus',
                onDoubleClick: () => onBusDoubleClick(c),
              }, display)
            }
            return React.createElement('td', { key: ci, style: tdStyle }, display)
          }))),
        ),
      )
    }

    function renderBusTable(header, rows, selectedBus, onSelect, onContextMenu, sort) {
      if (!header) return null
      const headerCols = header.split(',')
      return React.createElement('table', { style: tableStyle },
        React.createElement('thead', null,
          React.createElement('tr', null, headerCols.map((h, i) => csvHeaderCell(h, i, sort))),
        ),
        React.createElement('tbody', null,
          (rows || []).map((r, ri) => {
            const cols = r.split(',')
            const id = cols[0]
            const isSel = selectedBus !== null && selectedBus === id
            return React.createElement('tr', {
              key: ri,
              onContextMenu: onContextMenu ? (e) => onContextMenu(e, id) : undefined,
              style: { cursor: 'context-menu', ...(isSel ? { background: 'color-mix(in srgb, var(--dsw-alias-brand-primary) 18%, transparent)' } : null) },
            },
              cols.map((c, ci) => {
                if (ci === 0) {
                  return React.createElement('td', { key: ci, style: tdStyle },
                    React.createElement('button', {
                      onClick: () => onSelect(id),
                      style: { background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'var(--dsw-alias-brand-primary)', textDecoration: 'underline', font: 'inherit', fontWeight: 600 },
                    }, c),
                  )
                }
                return React.createElement('td', { key: ci, style: tdStyle }, formatCellText(c, headerCols[ci]))
              }),
            )
          }),
        ),
      )
    }

    // `decimals` maps a SOURCE column index (not a position in `idx`) to the decimal
    // places its cell shows — for the columns the CSV carries as full-precision floats
    // (PFrom2To / QFrom2To / QGen), so they read like the bus table instead of 17
    // digits. `formatValue` shortens only a value carrying more decimals than asked,
    // so an already-short column is left exactly as the Host sent it.
    function renderConnTable(header, rows, idx, decimals) {
      const cols = idx || [4, 6, 7, 9, 11, 12, 13, 14, 19, 20, 24]
      const places = decimals || {}
      const hdr = cols.map((i) => (header && header[i] != null ? header[i] : ''))
      return React.createElement('table', { style: tableStyle },
        React.createElement('thead', null,
          React.createElement('tr', null, hdr.map((h, i) => React.createElement('th', { key: i, style: thStyle }, h))),
        ),
        React.createElement('tbody', null,
          (rows || []).map((r, ri) => React.createElement('tr', { key: ri },
            cols.map((i) => {
              const raw = r[i] != null ? r[i] : ''
              const d = places[i]
              return React.createElement('td', { key: i, style: tdStyle }, d != null ? formatValue(raw, d) : raw)
            }),
          )),
        ),
      )
    }

    function renderConnDiagram(busId, rows, busRecords, onBusDoubleClick, showTip, moveTip, hideTip) {
      const rowsArr = rows || []
      const recById = {}
      for (const r of (busRecords || [])) recById[r.id] = r
      const map = new Map()
      for (const r of rowsArr) {
        const from = r[4]
        const to = r[7]
        const other = from === busId ? to : from
        if (!other) continue
        if (!map.has(other)) map.set(other, [])
        map.get(other).push(r)
      }
      const ids = Array.from(map.keys())
      const N = ids.length
      const W = 640
      const H = 440
      const cx = W / 2
      const cy = H / 2
      const R = N <= 1 ? 130 : Math.min(W, H) / 2 - 90
      const nodeR = 14

      function pos(i) {
        const angle = N <= 1 ? 0 : (2 * Math.PI * i) / N - Math.PI / 2
        return { x: cx + R * Math.cos(angle), y: cy + R * Math.sin(angle) }
      }

      const edgeEls = []
      const labelEls = []
      const nodeEls = []

      ids.forEach((id, i) => {
        const p = pos(i)
        const branches = map.get(id)
        const isXfmr = branches.some((b) => b[12] === 'true')
        const tipProps = showTip ? {
          onMouseEnter: (e) => showTip(branchTooltip(branches[0]), e),
          onMouseMove: moveTip,
          onMouseLeave: hideTip,
        } : {}
        const dx = p.x - cx
        const dy = p.y - cy
        const len = Math.sqrt(dx * dx + dy * dy) || 1
        const ux = dx / len
        const uy = dy / len
        const mx = (cx + p.x) / 2
        const my = (cy + p.y) / 2
        // Stop the branch line at the neighbor bus rim so the bus node sits on
        // top (in front) of the line rather than letting the line cross under it.
        const nx = p.x - nodeR * ux
        const ny = p.y - nodeR * uy
        if (isXfmr) {
          // Transformer symbol: two overlapping circles on the branch line.
          const tr = 5
          const co = 3.5
          const c1x = mx - co * ux
          const c1y = my - co * uy
          const c2x = mx + co * ux
          const c2y = my + co * uy
          const gsx = mx - (co + tr) * ux
          const gsy = my - (co + tr) * uy
          const gex = mx + (co + tr) * ux
          const gey = my + (co + tr) * uy
          edgeEls.push(React.createElement('line', { key: 'e' + i, x1: cx, y1: cy, x2: gsx, y2: gsy, stroke: 'var(--dsw-alias-brand-primary)', strokeWidth: 1, ...tipProps }))
          edgeEls.push(React.createElement('line', { key: 'e' + i + 'b', x1: gex, y1: gey, x2: nx, y2: ny, stroke: 'var(--dsw-alias-brand-primary)', strokeWidth: 1, ...tipProps }))
          labelEls.push(React.createElement('circle', { key: 'x1' + i, cx: c1x, cy: c1y, r: tr, fill: 'var(--dsw-alias-bg-layer-1)', stroke: 'var(--dsw-alias-label-primary)', strokeWidth: 1, ...tipProps }))
          labelEls.push(React.createElement('circle', { key: 'x2' + i, cx: c2x, cy: c2y, r: tr, fill: 'var(--dsw-alias-bg-layer-1)', stroke: 'var(--dsw-alias-label-primary)', strokeWidth: 1, ...tipProps }))
        } else {
          edgeEls.push(React.createElement('line', { key: 'e' + i, x1: cx, y1: cy, x2: nx, y2: ny, stroke: 'var(--dsw-alias-brand-primary)', strokeWidth: 1, ...tipProps }))
        }
      })

      const centerTip = showTip ? {
        onMouseEnter: (e) => showTip(busTooltip(recById[busId]), e),
        onMouseMove: moveTip,
        onMouseLeave: hideTip,
      } : {}
      nodeEls.push(React.createElement('g', { key: 'c', ...centerTip },
        React.createElement('circle', { cx: cx, cy: cy, r: nodeR + 4, fill: 'var(--dsw-alias-brand-primary)', stroke: 'var(--dsw-alias-bg-overlay)', strokeWidth: 1 }),
        React.createElement('text', { x: cx, y: cy, fill: 'var(--dsw-alias-bg-base)', fontSize: 7, fontWeight: 700, textAnchor: 'middle', dy: '0.35em' }, busId),
      ))

      ids.forEach((id, i) => {
        const p = pos(i)
        const neighborProps = onBusDoubleClick ? {
          style: { cursor: 'pointer' },
          onDoubleClick: () => onBusDoubleClick(id),
        } : {}
        const tipProps = showTip ? {
          onMouseEnter: (e) => showTip(busTooltip(recById[id]), e),
          onMouseMove: moveTip,
          onMouseLeave: hideTip,
        } : {}
        nodeEls.push(React.createElement('g', { key: 'n' + i, ...neighborProps, ...tipProps },
          React.createElement('circle', { cx: p.x, cy: p.y, r: nodeR, fill: 'var(--dsw-alias-bg-layer-2)', stroke: 'var(--dsw-alias-border-l2)', strokeWidth: 1 }),
          React.createElement('text', { x: p.x, y: p.y, fill: 'var(--dsw-alias-label-primary)', fontSize: 7, textAnchor: 'middle', dy: '0.35em' }, id),
        ))
      })

      return React.createElement('svg', { width: '100%', viewBox: '0 0 ' + W + ' ' + H, style: { border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '8px', background: 'var(--dsw-alias-bg-layer-1)', marginBottom: '8px' } },
        edgeEls,
        labelEls,
        nodeEls,
      )
    }

    const codeStyle = {
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      fontSize: '12px',
      background: 'var(--dsw-alias-bg-layer-2)',
      padding: '1px 5px',
      borderRadius: '4px',
    }

    function renderInline(text) {
      const parts = String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
      return parts.map((part, i) => {
        if (part.indexOf('**') === 0 && part.lastIndexOf('**') === part.length - 2 && part.length > 4) {
          return React.createElement('strong', { key: i }, part.slice(2, -2))
        }
        if (part.indexOf('`') === 0 && part.lastIndexOf('`') === part.length - 1 && part.length > 2) {
          return React.createElement('code', { key: i, style: codeStyle }, part.slice(1, -1))
        }
        return part
      })
    }

    function renderMarkdownTable(rows) {
      const parse = (r) => String(r).replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((s) => s.trim())
      const header = parse(rows[0])
      const body = rows.slice(2)
      return React.createElement('table', { style: tableStyle },
        React.createElement('thead', null,
          React.createElement('tr', null, header.map((h, i) => React.createElement('th', { key: i, style: thStyle }, renderInline(h)))),
        ),
        React.createElement('tbody', null,
          body.map((r, ri) => React.createElement('tr', { key: ri },
            parse(r).map((c, ci) => React.createElement('td', { key: ci, style: tdStyle }, renderInline(c))),
          )),
        ),
      )
    }

    function isBlockStart(line) {
      return /^(#{1,6}\s|```|[-*+]\s|\d+\.\s|\||>\s)/.test(line) || /^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)
    }

    function renderMarkdown(text) {
      const lines = String(text).replace(/\r\n/g, '\n').split('\n')
      const blocks = []
      let i = 0
      while (i < lines.length) {
        const line = lines[i]
        if (line.trim() === '') { i++; continue }

        if (/^```/.test(line)) {
          const buf = []
          i++
          while (i < lines.length && !/^```/.test(lines[i])) { buf.push(lines[i]); i++ }
          if (i < lines.length) i++
          blocks.push(React.createElement('pre', { key: 'b' + blocks.length, style: { ...mono, ...panel, marginTop: 0, maxHeight: 'none', overflowX: 'auto' } },
            React.createElement('code', null, buf.join('\n'))))
          continue
        }

        const h = /^(#{1,6})\s+(.*)$/.exec(line)
        if (h) {
          const level = h[1].length
          const tag = 'h' + level
          blocks.push(React.createElement(tag, { key: 'b' + blocks.length, style: { margin: level <= 2 ? '18px 0 8px' : '14px 0 6px', fontWeight: level <= 2 ? 700 : 600 } }, renderInline(h[2])))
          i++
          continue
        }

        if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
          blocks.push(React.createElement('hr', { key: 'b' + blocks.length, style: { border: 'none', borderTop: '1px solid var(--dsw-alias-border-l1)', margin: '16px 0' } }))
          i++
          continue
        }

        if (line.indexOf('|') === 0) {
          const rows = []
          while (i < lines.length && lines[i].indexOf('|') === 0) { rows.push(lines[i]); i++ }
          blocks.push(React.createElement('div', { key: 'b' + blocks.length, style: { overflowX: 'auto' } }, renderMarkdownTable(rows)))
          continue
        }

        if (line.indexOf('>') === 0) {
          const inner = []
          while (i < lines.length && lines[i].indexOf('>') === 0) {
            inner.push(lines[i].replace(/^>\s?/, ''))
            i++
          }
          blocks.push(React.createElement('blockquote', { key: 'b' + blocks.length, style: { borderLeft: '3px solid var(--dsw-alias-border-l1)', paddingLeft: '12px', margin: '10px 0', color: 'var(--dsw-alias-label-secondary)' } },
            renderMarkdown(inner.join('\n'))))
          continue
        }

        if (/^[-*+]\s+/.test(line)) {
          const items = []
          while (i < lines.length && /^[-*+]\s+/.test(lines[i])) { items.push(lines[i].replace(/^[-*+]\s+/, '')); i++ }
          blocks.push(React.createElement('ul', { key: 'b' + blocks.length, style: { margin: '8px 0', paddingLeft: '22px' } },
            items.map((it, k) => React.createElement('li', { key: k, style: { margin: '3px 0' } }, renderInline(it)))))
          continue
        }

        if (/^\d+\.\s+/.test(line)) {
          const items = []
          while (i < lines.length && /^\d+\.\s+/.test(lines[i])) { items.push(lines[i].replace(/^\d+\.\s+/, '')); i++ }
          blocks.push(React.createElement('ol', { key: 'b' + blocks.length, style: { margin: '8px 0', paddingLeft: '22px' } },
            items.map((it, k) => React.createElement('li', { key: k, style: { margin: '3px 0' } }, renderInline(it)))))
          continue
        }

        const buf = [line]
        i++
        while (i < lines.length && lines[i].trim() !== '' && !isBlockStart(lines[i])) { buf.push(lines[i]); i++ }
        blocks.push(React.createElement('p', { key: 'b' + blocks.length, style: { margin: '8px 0' } }, renderInline(buf.join(' '))))
      }
      return blocks
    }

    // --- draw.io preview -------------------------------------------------------
    // The Diagram tab reads a .drawio file over `interpss/readDrawio` and renders it as
    // inline SVG. The renderer is deliberately self-contained and offline:
    // the harness forbids frames (`frame-src 'none'` in the preview CSP) and the app
    // page CSP cannot be assumed, so an embedded draw.io viewer is not an option. It
    // covers the subset these workspaces' diagrams use — rounded rectangles, ellipses,
    // triangles, text labels, groups and orthogonal edges — and degrades an unknown shape to a
    // rectangle instead of failing.

    // draw.io stores a diagram either as plain XML or as base64(raw-deflate(uri-encoded
    // XML)). Both round-trip here; the compressed form needs DecompressionStream.
    function diagramXmlFrom(raw) {
      const text = String(raw === null || raw === undefined ? '' : raw).trim()
      if (text === '') return Promise.reject(new Error('the diagram file is empty'))
      if (/<mxGraphModel|<mxfile/i.test(text)) return Promise.resolve(text)
      if (typeof DecompressionStream !== 'function') {
        return Promise.reject(new Error('this diagram is stored compressed and DecompressionStream is unavailable — re-save it uncompressed in draw.io'))
      }
      let bytes
      try {
        const bin = atob(text.replace(/\s+/g, ''))
        bytes = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i)
      } catch (e) {
        return Promise.reject(new Error('unrecognized diagram encoding'))
      }
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
      return new Response(stream).text().then(
        (xml) => { try { return decodeURIComponent(xml) } catch (e) { return xml } },
        () => { throw new Error('could not inflate the diagram — re-save it uncompressed in draw.io') },
      )
    }

    function styleMap(style) {
      const out = {}
      const parts = String(style === null || style === undefined ? '' : style).split(';')
      for (const part of parts) {
        if (part === '') continue
        const eq = part.indexOf('=')
        if (eq === -1) out[part] = '1'
        else out[part.slice(0, eq)] = part.slice(eq + 1)
      }
      return out
    }

    function numOr(value, fallback) {
      const n = typeof value === 'number' ? value : parseFloat(value)
      return Number.isFinite(n) ? n : fallback
    }

    // A cell label is plain text or light HTML; keep the line structure, drop the markup.
    function labelLines(value) {
      if (value === null || value === undefined || value === '') return []
      return String(value)
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]*>/g, '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#10;/g, '\n')
        .replace(/&amp;/gi, '&')
        .split('\n')
    }

    // mxGraph's default stroke, for a cell whose style names no strokeColor. It was a
    // slate gray, which painted the 2 edges in this workspace's diagram that omit
    // strokeColor in a different color from the other 25 (docs/oneline-diagram-process.md).
    const DRAWIO_STROKE = '#000000'
    const DRAWIO_TEXT = '#111827'
    const DRAWIO_PAD = 20
    // The preview is O(cells) React elements, so this bounds what it will attempt. A 2000-bus case
    // has to fit — Texas 2K is 2000 bars + 3220 branches + 861 transformer symbols = ~10.7k cells
    // — and 20000 leaves room above that without letting a pathological file lock the tab up.
    const DRAWIO_MAX_CELLS = 20000
    // Tooltip hit areas. A branch is a 1.5px line and a bus bar is 6px wide, so the drawn
    // geometry is impractical to hover; each interactive cell also emits an invisible shape
    // with this stroke width, or a transparent rect padded by this many scene units.
    const DRAWIO_HIT_STROKE = 10
    const DRAWIO_HIT_PAD = 4

    // A draw.io model carries its own palette, and these one-line diagrams are ink on paper:
    // white surfaces, black strokes and text, a few greys. Painting that literally drops a
    // glaring white slab with black lines into the dark theme. The grayscale part of the
    // palette is therefore re-expressed as theme tokens — paper -> the app surface, ink ->
    // the app foreground, mid greys -> the secondary label colour — so the preview follows
    // the active theme in both directions. Tokens rather than a computed colour on purpose:
    // both palettes ship in the stylesheets, so this needs no theme detection, no extra
    // service dependency, and it re-colours instantly when the theme switches.
    //
    // Only near-grayscale values are re-mapped. A saturated colour is left exactly as
    // authored, because a deliberately coloured element (a red bus, a blue tie) must keep
    // its identity in either theme.
    const DRAWIO_PAPER = 'var(--dsw-alias-bg-layer-1)'
    const DRAWIO_INK = 'var(--dsw-alias-label-primary)'
    const DRAWIO_MID = 'var(--dsw-alias-label-secondary)'

    function drawioHexBytes(color) {
      if (typeof color !== 'string') return null
      const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())
      if (m === null) return null
      const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1]
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
    }

    // Grayscale in -> a theme token out; anything else (a colour, 'none', an already-token
    // value) passes through untouched.
    function drawioThemeColor(color) {
      const rgb = drawioHexBytes(color)
      if (rgb === null) return color
      const r = rgb[0] / 255
      const g = rgb[1] / 255
      const b = rgb[2] / 255
      const max = Math.max(r, g, b)
      const min = Math.min(r, g, b)
      const lum = (max + min) / 2
      const sat = max === min ? 0 : (max - min) / (1 - Math.abs(2 * lum - 1))
      // The extremes are decided by lightness ALONE, before the saturation test: HSL
      // saturation is ill-conditioned near black and white, so draw.io's default near-black
      // text colour #111827 computes as 39% "saturated" while reading as plain ink. Testing
      // saturation first left every default label near-black on a dark canvas.
      if (lum >= 0.9) return DRAWIO_PAPER
      if (lum <= 0.18) return DRAWIO_INK
      if (sat > 0.25) return color
      return DRAWIO_MID
    }

    // --- the one-line diagram config (0.6.26) --------------------------------
    // config/net_diagram.json holds three flag families for the PREVIEW: the bus voltage band and
    // its colour, and a flow percent + colour for the base case and for contingencies. The file is
    // the Host's to write (the gear dialog asks it to); this side only needs the same defaults and
    // the same validation, so a missing or broken file still paints the familiar red, and a value
    // the dialog accepts is a value the Host will keep.
    const DRAWIO_NET_DEFAULTS = {
      Bus_flag_upper_limit: 1.1,
      Bus_flag_lower_limit: 0.9,
      Bus_flag_color: 'red',
      Branch_flow_heavy_flag_percent: 90.0,
      Branch_flow_heavy_color: 'yellow',
      Branch_flow_overlimit_flag_percent: 100.0,
      Branch_flow_overlimit_color: 'red',
      Show_birdseye_view: true,
    }
    const DRAWIO_COLOR_RE = /^(#[0-9a-f]{3,8}|[a-z]+|rgba?\([^)]*\)|hsla?\([^)]*\))$/i
    // The seven keys the dialog edits, in the order the file carries them, with the label the
    // dialog shows and the bounds the form checks. One table drives the form, the validation and
    // the sanitizer, so they cannot drift apart.
    const DRAWIO_NET_FIELDS = [
      { key: 'Bus_flag_upper_limit', label: 'Bus flag: upper limit (pu)', kind: 'number', min: 0.05, max: 5.0, step: 0.01 },
      { key: 'Bus_flag_lower_limit', label: 'Bus flag: lower limit (pu)', kind: 'number', min: 0.05, max: 5.0, step: 0.01 },
      { key: 'Bus_flag_color', label: 'Bus flag colour', kind: 'color' },
      { key: 'Branch_flow_heavy_flag_percent', label: 'Branch flow heavy flag (%)', kind: 'number', min: 0, max: 1000, step: 1 },
      { key: 'Branch_flow_heavy_color', label: 'Branch flow heavy colour', kind: 'color' },
      { key: 'Branch_flow_overlimit_flag_percent', label: 'Branch flow overlimit flag (%)', kind: 'number', min: 0, max: 1000, step: 1 },
      { key: 'Branch_flow_overlimit_color', label: 'Branch flow overlimit colour', kind: 'color' },
      { key: 'Show_birdseye_view', label: 'Show the birdseye view', kind: 'boolean' },
    ]

    // Server values pasted over the defaults, with every unknown key kept: the file is hand-editable
    // and a save must not throw away what the dialog does not show.
    // The retired per-family keys (basecase / contingency) map onto the two severity levels, so a
    // file written before 0.9.7 keeps the thresholds its author set. The old keys are dropped after
    // the copy: the dialog and the sanitiser no longer know them.
    const DRAWIO_RETIRED_FIELDS = [
      ['Branch_flow_heavy_flag_percent', 'Basecase_branch_flow_flag_percent'],
      ['Branch_flow_heavy_color', 'Basecase_branch_flow_flag_color'],
      ['Branch_flow_overlimit_flag_percent', 'Contingency_branch_flow_flag_percent'],
      ['Branch_flow_overlimit_color', 'Contingency_branch_flow_flag_color'],
    ]

    function drawioNetConfig(raw) {
      const out = Object.assign({}, DRAWIO_NET_DEFAULTS)
      const src = raw !== null && raw !== undefined && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
      for (const key of Object.keys(src)) out[key] = src[key]
      for (const pair of DRAWIO_RETIRED_FIELDS) {
        if (src[pair[0]] === undefined && src[pair[1]] !== undefined) out[pair[0]] = src[pair[1]]
        delete out[pair[1]]
      }
      for (const field of DRAWIO_NET_FIELDS) {
        const value = out[field.key]
        if (field.kind === 'number') {
          const n = Number(value)
          out[field.key] = Number.isFinite(n) ? Math.min(field.max, Math.max(field.min, n)) : DRAWIO_NET_DEFAULTS[field.key]
        } else if (field.kind === 'boolean') {
          // A switch is on unless it was explicitly turned off: `false`, or the word, from a hand edit.
          const off = value === false || value === 0 || String(value).trim().toLowerCase() === 'false'
          const on = value === true || value === 1 || String(value).trim().toLowerCase() === 'true'
          out[field.key] = off ? false : (on ? true : DRAWIO_NET_DEFAULTS[field.key])
        } else {
          const text = typeof value === 'string' ? value.trim() : ''
          out[field.key] = DRAWIO_COLOR_RE.test(text) ? text : DRAWIO_NET_DEFAULTS[field.key]
        }
      }
      if (!(out.Bus_flag_lower_limit < out.Bus_flag_upper_limit)) {
        out.Bus_flag_lower_limit = DRAWIO_NET_DEFAULTS.Bus_flag_lower_limit
        out.Bus_flag_upper_limit = DRAWIO_NET_DEFAULTS.Bus_flag_upper_limit
      }
      return out
    }

    // The band, spelled the way every surface that mentions it must spell it: the filter dialog's
    // checkbox, its live count, the toolbar's filter label and the bus tooltip all read the config,
    // so a user who changes the band in the gear dialog sees that change everywhere at once (0.6.27).
    function drawioBandText(config) {
      const cfg = drawioNetConfig(config)
      return '|V| outside ' + cfg.Bus_flag_lower_limit + '\u2013' + cfg.Bus_flag_upper_limit + ' pu'
    }

    // The flow thresholds, spelled for the two surfaces that quote them: the Filter dialog's
    // checkboxes and the sentence that reports what the filter kept. `which` is 'basecase' or
    // 'contingency' -- the two families the dialog can filter on (0.6.32).
    function drawioLoadingThresholdText(config, which) {
      const cfg = drawioNetConfig(config)
      // The severity bar each family's filter uses (0.9.7): base-case loading against the heavy
      // threshold, contingency loading against the overlimit one.
      const pct = which === 'contingency'
        ? cfg.Branch_flow_overlimit_flag_percent
        : cfg.Branch_flow_heavy_flag_percent
      return (which === 'contingency' ? 'contingency' : 'base-case') + ' loading \u2265 ' + pct + '%'
    }

    // What stops OK: one message per offending field, or none. Kept separate from the sanitizer
    // above, because a form should say WHY rather than silently clamp behind the user's back.
    function drawioNetConfigErrors(form) {
      const out = {}
      const src = form === null || form === undefined ? {} : form
      for (const field of DRAWIO_NET_FIELDS) {
        const value = src[field.key]
        if (field.kind === 'number') {
          const n = Number(value)
          if (String(value === null || value === undefined ? '' : value).trim() === '' || !Number.isFinite(n)) {
            out[field.key] = 'a number is required'
          } else if (n < field.min || n > field.max) {
            out[field.key] = 'must be between ' + field.min + ' and ' + field.max
          }
        } else if (field.kind === 'boolean') {
          // a switch is never wrong: it is on, or it is off
          continue
        } else {
          const text = typeof value === 'string' ? value.trim() : ''
          if (text === '') out[field.key] = 'a colour is required'
          else if (!DRAWIO_COLOR_RE.test(text)) out[field.key] = 'a CSS colour name, #hex or rgb()'
        }
      }
      const lower = Number(src.Bus_flag_lower_limit)
      const upper = Number(src.Bus_flag_upper_limit)
      if (out.Bus_flag_lower_limit === undefined && out.Bus_flag_upper_limit === undefined
        && Number.isFinite(lower) && Number.isFinite(upper) && !(lower < upper)) {
        out.Bus_flag_upper_limit = 'the upper limit must be above the lower limit'
      }
      return out
    }

    // A tiny CSV header lookup: the column index for `name`, or -1. Every table read here goes
    // through it, because a positional read would silently flag the wrong branches in a reordered
    // table (the same rule the voltage and area/zone columns follow).
    function drawioColIndex(header, name) {
      const cells = String(header === null || header === undefined ? '' : header).split(',')
      for (let i = 0; i < cells.length; i += 1) {
        if (String(cells[i]).trim().toLowerCase() === name) return i
      }
      return -1
    }

    // Loadings keyed the way the branch index keys them (both bus ids lowercased and sorted, joined
    // with `|`), each carrying the highest loading among parallel circuits (or among contingencies).
    // EVERY row is kept, whatever the display thresholds say: the tooltip quotes what the tables hold
    // -- "when available" -- while the paint and the status counts apply the configured thresholds.
    // Filtering here instead (0.6.30) hid a 70% contingency from the tooltip whenever the flag
    // threshold was 100%, which is exactly the case the tables are read for.
    function drawioMaxByPair(rows, percentAt, pairAt) {
      const out = {}
      if (percentAt < 0 || !Array.isArray(rows)) return out
      for (const line of rows) {
        const c = String(line).split(',')
        const loading = parseFloat(String(c[percentAt] === undefined ? '' : c[percentAt]).trim())
        if (!Number.isFinite(loading)) continue
        const pair = pairAt(c)
        if (pair === null) continue
        if (out[pair] === undefined || loading > out[pair]) out[pair] = loading
      }
      return out
    }

    // The base-case flags, from `<stem>_DF_branch.csv`: `FromBusID`/`ToBusID` give the pair, and
    // `Loading%` gives the loading, all by header NAME.
    function drawioBranchLoads(header, rows) {
      const iFrom = drawioColIndex(header, 'frombusid')
      const iTo = drawioColIndex(header, 'tobusid')
      const iLoading = drawioColIndex(header, 'loading%')
      return drawioMaxByPair(rows, iLoading, (c) => {
        const from = String(c[iFrom] === undefined ? '' : c[iFrom]).trim().toLowerCase()
        const to = String(c[iTo] === undefined ? '' : c[iTo]).trim().toLowerCase()
        if (iFrom < 0 || iTo < 0 || !drawioIsBusCell(from) || !drawioIsBusCell(to)) return null
        return [from, to].sort().join('|')
      })
    }

    // Loadings of a table whose `branchId` names the branch (`Bus1001->Bus1064(1)`), keyed by the
    // bus pair and carrying the worst row. `percentName` and the id column are matched by header
    // NAME, like every other read here. Shared by the CA table and the two OptAdj tables.
    function drawioPairLoads(header, rows, percentName) {
      const iId = drawioColIndex(header, 'branchid')
      const iLoading = drawioColIndex(header, percentName)
      return drawioMaxByPair(rows, iLoading, (c) => {
        if (iId < 0) return null
        const m = /^(bus\d+)\s*->\s*(bus\d+)/i.exec(String(c[iId] === undefined ? '' : c[iId]).trim())
        if (m === null) return null
        return [m[1].toLowerCase(), m[2].toLowerCase()].sort().join('|')
      })
    }

    // The contingency flags, from the CA result table `<stem>_DF_contingency.csv`: its `BranchID`
    // is `Bus1001->Bus1064(1)`, so the pair is the head of that string, and `LoadingPercent` is the
    // worst loading any contingency left on the branch.
    function drawioContingencyLoads(header, rows) {
      return drawioPairLoads(header, rows, 'loadingpercent')
    }

    // The OptAdj result tables name the branch the same way, so they key the same way.
    // `loadingAfterPct` is the loading the redispatch achieved — the number the run exists to
    // produce — and the N-1 table holds one row per (monitored branch, outage), so the max is the
    // worst one. Rows exist only for the run's scan candidates, which is what makes the tooltip line
    // "when available".
    //
    // Since 0.9.10 the row also carries its family (`loadingType`: `Basecase` / `N-1`), and the
    // tooltip names it — so the entry object keeps the type of the row that WON the max, not just
    // the number. A file written before that column existed yields `type: null`, and the tooltip
    // falls back to the plain label.
    function drawioOptAdjEntries(header, rows) {
      const iId = drawioColIndex(header, 'branchid')
      const iLoading = drawioColIndex(header, 'loadingafterpct')
      const iType = drawioColIndex(header, 'loadingtype')
      const out = {}
      if (iId < 0 || iLoading < 0 || !Array.isArray(rows)) return out
      for (const line of rows) {
        const c = String(line).split(',')
        const pct = parseFloat(String(c[iLoading] === undefined ? '' : c[iLoading]).trim())
        if (!Number.isFinite(pct)) continue
        const m = /^(bus\d+)\s*->\s*(bus\d+)/i.exec(String(c[iId] === undefined ? '' : c[iId]).trim())
        if (m === null) continue
        const key = [m[1].toLowerCase(), m[2].toLowerCase()].sort().join('|')
        const raw = iType < 0 ? '' : String(c[iType] === undefined ? '' : c[iType]).trim()
        const type = /^basecase$/i.test(raw) ? 'Basecase' : (raw === '' ? null : 'N-1')
        if (out[key] === undefined || pct > out[key].pct) out[key] = { pct: pct, type: type }
      }
      return out
    }

    /** pair -> the worst `loadingAfterPct`; what the flags and the filters consume. */
    function drawioOptAdjLoads(header, rows) {
      const entries = drawioOptAdjEntries(header, rows)
      const out = {}
      for (const key of Object.keys(entries)) out[key] = entries[key].pct
      return out
    }

    /** pair -> the `loadingType` of that worst row (`Basecase` / `N-1`), for the tooltip label. */
    function drawioOptAdjTypes(header, rows) {
      const entries = drawioOptAdjEntries(header, rows)
      const out = {}
      for (const key of Object.keys(entries)) out[key] = entries[key].type
      return out
    }

    // The paint map the renderer takes: cell id -> colour. Bus flags come from the band in the
    // config (via the same `drawioBusAlerts` the 0.6.18 annotation used); a branch is painted from
    // its single worst loading across the base case, the contingency table and the OptAdj table
    // (0.9.7), by two severity levels -- overlimit outranks heavy. Buses and branches cannot
    // collide: a cell is either a bar/label or an edge/ring.
    function drawioFlagPaint(nodes, edges, config, busAlerts, branchLoads) {
      const out = {}
      const cfg = config === null || config === undefined ? DRAWIO_NET_DEFAULTS : config
      if (Array.isArray(nodes) && busAlerts !== null && busAlerts !== undefined) {
        for (const n of nodes) {
          const bus = drawioBusCellId(n)
          if (bus !== null && busAlerts[String(bus).toLowerCase()] === true) out[n.id] = cfg.Bus_flag_color
        }
      }
      if (!Array.isArray(edges)) return out
      const index = drawioRingIndex(nodes || [])
      for (const e of edges) {
        const ends = drawioEdgeBusPair(e, edges, index)
        if (ends === null) continue
        const key = ends.slice().sort().join('|')
        const loading = branchLoads === null || branchLoads === undefined ? undefined : branchLoads[key]
        // The map already holds the worst of the three sources; the two thresholds decide the
        // severity, and overlimit wins where they overlap.
        if (loading === undefined) continue
        if (loading >= cfg.Branch_flow_overlimit_flag_percent) {
          out[e.id] = cfg.Branch_flow_overlimit_color
        } else if (loading >= cfg.Branch_flow_heavy_flag_percent) {
          out[e.id] = cfg.Branch_flow_heavy_color
        }
      }
      return out
    }

    // The loading the drawing annotates a branch with: the larger of its base-case `Loading%` and
    // the OptAdj `loadingAfterPct` the case's OptAdj table reports for the same pair (0.9.6). The
    // OptAdj table only reaches the CopiedCase source (0.9.5), so the Basecase drawing is unchanged.
    // A redispatch can leave a branch *worse* than its base case, and the flags and filters must
    // follow the number the diagram actually describes, not only the pre-redispatch one.
    function drawioMergedLoadings(base, optAdj) {
      const hasBase = base !== null && base !== undefined
      const hasOptAdj = optAdj !== null && optAdj !== undefined
      if (!hasBase && !hasOptAdj) return null
      if (!hasOptAdj) return base
      if (!hasBase) return optAdj
      const out = Object.assign({}, base)
      for (const key of Object.keys(optAdj)) {
        const next = optAdj[key]
        const current = out[key]
        const a = typeof current === 'number' && Number.isFinite(current) ? current : null
        const b = typeof next === 'number' && Number.isFinite(next) ? next : null
        if (b === null) continue
        if (a === null || b > a) out[key] = b
      }
      return out
    }

    // The final paint map: the flags, with the search colour over the top -- a search is the
    // deliberate act, so a bus that is both flagged and searched shows as searched. Pure, so the
    // guard can hold the precedence still.
    function drawioMergedPaint(flagPaint, searchHits, searchColour) {
      const out = flagPaint === null || flagPaint === undefined ? {} : Object.assign({}, flagPaint)
      if (searchHits !== null && searchHits !== undefined) {
        for (const id of Object.keys(searchHits.buses || {})) out[id] = searchColour
        for (const id of Object.keys(searchHits.edges || {})) out[id] = searchColour
      }
      return Object.keys(out).length === 0 ? null : out
    }

    const drawioGearIcon = React.createElement('svg',
      { width: 15, height: 15, viewBox: '0 0 16 16', 'aria-hidden': 'true', style: { display: 'block' } },
      React.createElement('circle', { cx: 8, cy: 8, r: 2.3, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 }),
      React.createElement('path', {
        d: 'M8 1.4 L9.2 3.1 L11.3 2.6 L11.5 4.7 L13.5 5.6 L12.5 7.4 L13.5 9.2 L11.5 10.1 L11.3 12.2 '
          + 'L9.2 11.7 L8 13.4 L6.8 11.7 L4.7 12.2 L4.5 10.1 L2.5 9.2 L3.5 7.4 L2.5 5.6 L4.5 4.7 L4.7 2.6 L6.8 3.1 Z',
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinejoin: 'round',
      }),
    )

    // --- Render-time voltage annotation ---------------------------------------
    // A bus whose solved |V| is outside this band is painted red — bar, outline and `Bus-N` label
    // — by `DrawioDiagram`. The annotation is PAINT-TIME ONLY: it never touches the .drawio file,
    // the parsed scene keeps its authored colours, and the desktop app plus the generator's PNG
    // preview stay as authored. The colours are saturated on purpose: `drawioThemeColor` passes
    // them through unchanged, so a violation reads the same in the light and the dark theme.
    // The band and colour now come from config/net_diagram.json (0.6.26): `DRAWIO_NET_DEFAULTS`
    // below carries the shipped values and `drawioNetConfig` fills in whatever the file omits, so
    // with no config file at all the annotation is the red 0.9-1.1 pu it has always been.
    const DRAWIO_DEFAULT_V_BAND = [DRAWIO_NET_DEFAULTS.Bus_flag_lower_limit, DRAWIO_NET_DEFAULTS.Bus_flag_upper_limit]

    // The bus a node stands for — the bus half of `drawioHoverTarget`, without needing the
    // element->branch pairs: a bar carries `busN`, a `Bus-N` label stands in for its bar.
    function drawioBusCellId(node) {
      if (node === null || node === undefined) return null
      if (drawioIsBusId(node.id)) return node.id
      return drawioLabelBusId(node.lines)
    }

    // Strictly outside the band: the endpoints 0.9 and 1.1 are in band, and a value that is not a
    // finite number (a blank VoltMag, a `-` placeholder) is simply not annotated.
    function drawioVoltOutsideBand(volt, band) {
      const limits = Array.isArray(band) && band.length === 2 ? band : DRAWIO_DEFAULT_V_BAND
      const v = typeof volt === 'number' ? volt : parseFloat(volt)
      if (!Number.isFinite(v)) return false
      return v < limits[0] || v > limits[1]
    }

    // Which of `wantedIds` are out of band, as a plain lookup the renderer can index by bus id.
    // `busRows` are raw CSV lines (`readCsv` hands back the file's own text) and the columns are
    // found by NAME, never by position: `VoltAng` and `NomVolt` sit right beside `VoltMag`, and a
    // positional read would silently colour the wrong buses.
    function drawioVoltColumns(header) {
      const cells = String(header === null || header === undefined ? '' : header).split(',')
      const at = (name) => {
        for (let i = 0; i < cells.length; i += 1) {
          if (String(cells[i]).trim().toLowerCase() === name) return i
        }
        return -1
      }
      return { id: at('id'), volt: at('voltmag') }
    }

    function drawioBusAlerts(header, busRows, wantedIds, band) {
      const out = {}
      const cols = drawioVoltColumns(header)
      if (cols.id < 0 || cols.volt < 0 || !Array.isArray(busRows)) return out
      for (const line of busRows) {
        const c = String(line).split(',')
        const id = String(c[cols.id] || '').trim()
        if (id === '') continue
        if (wantedIds !== null && wantedIds !== undefined && wantedIds[id.toLowerCase()] !== true) continue
        if (drawioVoltOutsideBand(String(c[cols.volt] || '').trim(), band)) out[id.toLowerCase()] = true
      }
      return out
    }

    // --- Search and filter (0.6.23) -------------------------------------------
    // Both are paint-time overrides of the same kind as the voltage alert: a search paints what it
    // found, a filter skips what does not match, and neither touches the .drawio file, the parsed
    // scene or the draw.io desktop app. The rules live here, module-level and pure, because they
    // are the only part of the feature with behaviour worth pinning down in the guard -- the rest
    // is a dialog and a pair of buttons.
    // What a search paints its hits with — the bar, the `Bus-N` label text and the branch line.
    // **Green since 0.6.36** (it was the accent blue `#1F6FEB`): a bus or branch that was *found*
    // should not read as a link, and this mid-luminance green keeps the label legible on the light
    // and the dark canvas alike (`green` itself is too dark there). It is deliberately apart from
    // the flag colours in `config/net_diagram.json`: a search is a deliberate act and outranks
    // them, so the two must be able to differ on screen.
    const DRAWIO_MATCH_FILL = '#2EA043'

    // The birdseye's viewport frame: the tab's other accent, and the one that stayed blue when the
    // search highlight turned green — the frame answers "where am I looking", not "what did I find".
    const DRAWIO_BIRDSEYE_FRAME = '#1F6FEB'

    // What a SELECTED (or hovered) bus/branch is marked with. Selection keeps the frame's blue --
    // the same colour the draw.io app itself uses for its own selection, and deliberately neither
    // the green search nor a config flag colour, because "this is what I picked" is a third thing.
    // The mark is an OUTLINE painted over the cell, never a replacement for its fill: a red bus or
    // a green search hit must stay readable underneath it.
    const DRAWIO_SELECT_STROKE = DRAWIO_BIRDSEYE_FRAME
    const DRAWIO_SELECT_PAD = 3
    const DRAWIO_SELECT_FILL_OPACITY = 0.12
    const DRAWIO_HOVER_FILL_OPACITY = 0.07

    const drawioIsBusCell = (id) => /^bus\d+$/i.test(String(id === null || id === undefined ? '' : id))

    // Which cells are a transformer's two rings, and which group holds them. The generated file
    // puts them in a `style=group` cell, and that is what a branch through a transformer has to be
    // resolved against: its two stub edges each go bus -> ring, so neither is a bus pair on its own.
    function drawioRingIndex(nodes) {
      const groupOf = {}
      const rings = {}
      for (const n of nodes) {
        if (n.parent !== undefined && n.parent !== null && n.parent !== '' && n.parent !== '1') groupOf[n.id] = n.parent
      }
      for (const n of nodes) {
        const g = groupOf[n.id]
        if (g !== undefined) {
          if (rings[g] === undefined) rings[g] = []
          rings[g].push(n.id)
        }
      }
      return { groupOf: groupOf, rings: rings }
    }

    // The bus pair an edge connects, or null when it cannot be resolved. A plain branch is
    // bus -> bus; a transformer branch is two stubs, so the ring's sibling stub supplies the other
    // bus (without this, search and filter would miss every branch through a transformer).
    function drawioEdgeBusPair(edge, edges, index) {
      // The parsed scene names these `source` / `target` (the draw.io cell attributes).
      if (drawioIsBusCell(edge.source) && drawioIsBusCell(edge.target)) {
        return [String(edge.source).toLowerCase(), String(edge.target).toLowerCase()]
      }
      const busEnd = drawioIsBusCell(edge.source) ? edge.source : (drawioIsBusCell(edge.target) ? edge.target : null)
      const ring = drawioIsBusCell(edge.source) ? edge.target : edge.source
      if (busEnd === null || ring === null || ring === undefined) return null
      const group = index.groupOf[ring]
      if (group === undefined) return null
      const siblings = index.rings[group] || []
      for (const e of edges) {
        if (e === edge) continue
        const other = siblings.indexOf(e.source) >= 0 ? e.source : (siblings.indexOf(e.target) >= 0 ? e.target : null)
        if (other === null) continue
        if (drawioIsBusCell(e.source) && e.target === other) return [String(busEnd).toLowerCase(), String(e.source).toLowerCase()]
        if (drawioIsBusCell(e.target) && e.source === other) return [String(busEnd).toLowerCase(), String(e.target).toLowerCase()]
      }
      return null
    }

    // What a search query matches, as cell-id lookups the renderer can paint from. The query is
    // one of: a bus number (`1001`), a bus id (`Bus-1001`, `Bus1001`), part of a bus name
    // (`ODESSA`, from the case's bus table), or a branch written with an arrow (`1001->1002`;
    // `-`, `/` and the unicode arrow are accepted too). A bus and a branch are tried together,
    // because `1001` is a valid bus on its own.
    //
    // Since 0.6.35 a branch may be written with bus ids as well as numbers — `Bus-1 -> Bus-2`,
    // the spelling the diagram itself shows. Either end, or both, may carry the `bus` prefix
    // (its hyphen and the spaces around the arrow are optional), so `Bus-1->Bus-2`,
    // `bus1 -> bus2` and `1 -> Bus-2` all mean the same pair.
    function drawioSearchHits(query, nodes, edges, busNames) {
      const out = { buses: {}, edges: {}, nBus: 0, nBranch: 0, text: '' }
      const q = String(query === null || query === undefined ? '' : query).trim().toLowerCase()
      if (q === '') {
        out.text = 'Type a bus number, a name, or a branch like 1001->1002 or Bus-1 -> Bus-2.'
        return out
      }
      const index = drawioRingIndex(nodes)
      const labels = {}
      for (const n of nodes) {
        const bus = drawioBusCellId(n)
        if (bus !== null && !drawioIsBusCell(n.id)) labels[String(bus).toLowerCase()] = n.id
      }
      const bars = {}
      for (const n of nodes) {
        if (drawioIsBusCell(n.id)) bars[String(n.id).toLowerCase()] = n.id
      }
      const hit = (busKey) => {
        if (out.buses[busKey] === true) return
        out.buses[busKey] = true
        out.nBus += 1
        if (bars[busKey] !== undefined) out.buses[bars[busKey]] = true
        if (labels[busKey] !== undefined) out.buses[labels[busKey]] = true
      }
      // 0.6.35: an id on either end (`Bus-1 -> Bus-2`), with the prefix's hyphen and the spaces
      // around the separator all optional — the id spelling and the number spelling reach the
      // same pair.
      const pair = /^(?:bus\s*-?\s*)?(\d+)\s*(?:->|\u2192|[-\u2013/])\s*(?:bus\s*-?\s*)?(\d+)$/.exec(q)
      if (pair !== null) {
        const a = 'bus' + pair[1]
        const b = 'bus' + pair[2]
        // The reply names the buses the way the drawing does, whichever spelling was typed.
        const from = 'Bus-' + pair[1]
        const to = 'Bus-' + pair[2]
        if (bars[a] === undefined || bars[b] === undefined) {
          out.text = 'No branch between ' + from + ' and ' + to + ' in this diagram.'
          return out
        }
        hit(a)
        hit(b)
        for (const e of edges) {
          const ends = drawioEdgeBusPair(e, edges, index)
          if (ends === null) continue
          if ((ends[0] === a && ends[1] === b) || (ends[0] === b && ends[1] === a)) {
            out.edges[e.id] = true
            out.nBranch += 1
          }
        }
        out.text = out.nBranch === 0
          ? 'No branch drawn between ' + from + ' and ' + to + '.'
          : out.nBranch + (out.nBranch === 1 ? ' branch' : ' branches') + ' between ' + from + ' and ' + to + '.'
        return out
      }
      const num = /^bus-?(\d+)$/.exec(q)
      if (num !== null) {
        if (bars['bus' + num[1]] === undefined) {
          out.text = 'No Bus-' + num[1] + ' in this diagram.'
          return out
        }
        hit('bus' + num[1])
        out.text = 'Bus-' + num[1] + ' found.'
        return out
      }
      for (const key of Object.keys(bars)) {
        if (key === 'bus' + q) hit(key)
      }
      if (out.nBus === 0 && busNames !== null && busNames !== undefined) {
        for (const key of Object.keys(busNames)) {
          if (String(busNames[key]).toLowerCase().indexOf(q) >= 0 && bars[key] !== undefined) hit(key)
        }
      }
      out.text = out.nBus === 0
        ? 'Nothing matches "' + query + '".'
        : out.nBus + (out.nBus === 1 ? ' bus' : ' buses') + ' match "' + query + '".'
      return out
    }

    // What a filter hides: every bus outside the chosen area/zone -- and, when asked, outside the
    // |V| band -- plus the labels, branches and transformer symbols attached to those buses. A
    // branch is hidden when EITHER end is hidden, so nothing is left dangling into nothing.
    // Two KINDS of criterion, and the difference matters when they are combined (0.6.32):
    //
    //   - the bus criteria (area, zone, the voltage band) choose buses;
    //   - the flow criteria (base-case, contingency loading) choose branches.
    //
    // A bus criterion alone leaves the network of the chosen buses standing, exactly as before. A
    // flow criterion is the "only" kind: the branches that do not reach its threshold go, and so do
    // the buses that are not an end of a branch that stays -- otherwise "only branches >= 70%" would
    // still draw every bus. Combined, they narrow together: area 1 + base-case >= 70% is the
    // overloaded branches *inside* area 1.
    function drawioFilterHidden(filter, nodes, edges, meta, alerts, config, branchLoads, contingencyLoads) {
      const out = { ids: {}, nBuses: 0, nBranches: 0, text: '' }
      if (filter === null || filter === undefined) return out
      const index = drawioRingIndex(nodes)
      const cfg = drawioNetConfig(config)
      const bars = []
      for (const n of nodes) {
        if (drawioIsBusCell(n.id)) bars.push(String(n.id).toLowerCase())
      }
      const keep = {}
      const area = String(filter.area === undefined || filter.area === null ? '' : filter.area)
      const zone = String(filter.zone === undefined || filter.zone === null ? '' : filter.zone)
      const band = filter.outOfBand === true
      const flowBase = filter.basecaseLoading === true
      const flowCont = filter.contingencyLoading === true
      const flow = flowBase || flowCont
      for (const key of bars) {
        const info = meta !== null && meta !== undefined && meta.ofBus !== undefined ? meta.ofBus[key] : undefined
        let ok = true
        if (area !== '') ok = info !== undefined && String(info.area) === area
        if (ok && zone !== '') ok = info !== undefined && String(info.zone) === zone
        if (ok && band) ok = alerts !== null && alerts !== undefined && alerts[key] === true
        keep[key] = ok
      }
      // Phase B: the branch criteria, over the pairs the diagram draws (a transformer's two stubs are
      // one pair, the same granularity the flow flags count in).
      const loadOf = (loads, key) => (loads === null || loads === undefined ? undefined : loads[key])
      const flowOk = (key) => {
        if (!flow) return true
        if (flowBase) {
          const v = loadOf(branchLoads, key)
          if (v === undefined || v < cfg.Branch_flow_heavy_flag_percent) return false
        }
        if (flowCont) {
          const v = loadOf(contingencyLoads, key)
          if (v === undefined || v < cfg.Branch_flow_overlimit_flag_percent) return false
        }
        return true
      }
      const pairs = {}
      const edgePair = {}
      for (const e of edges) {
        const ends = drawioEdgeBusPair(e, edges, index)
        if (ends === null) continue
        const key = ends.slice().sort().join('|')
        edgePair[e.id] = key
        pairs[key] = true
      }
      const edgeOk = {}
      const incident = {}
      for (const e of edges) {
        const key = edgePair[e.id]
        if (key === undefined) continue
        const ends = key.split('|')
        const ok = keep[ends[0]] !== false && keep[ends[1]] !== false && flowOk(key)
        edgeOk[e.id] = ok
        if (ok && flow) {
          incident[ends[0]] = true
          incident[ends[1]] = true
        }
      }
      // Phase C: a flow criterion narrows the buses to the ends of what survives (see above).
      const surv = {}
      for (const key of bars) {
        const ok = keep[key] !== false && (!flow || incident[key] === true)
        surv[key] = ok
        if (!ok) {
          out.nBuses += 1
          out.ids[key] = true
        }
      }
      for (const n of nodes) {
        const bus = drawioBusCellId(n)
        if (bus !== null && surv[String(bus).toLowerCase()] === false) out.ids[n.id] = true
      }
      for (const e of edges) {
        const key = edgePair[e.id]
        if (key === undefined) continue
        const ends = key.split('|')
        if (edgeOk[e.id] !== true || surv[ends[0]] === false || surv[ends[1]] === false) out.ids[e.id] = true
      }
      let nPairs = 0
      let nPairsKept = 0
      const counted = {}
      for (const key of Object.keys(edgePair)) {
        const pairKey = edgePair[key]
        if (counted[pairKey] === true) continue
        counted[pairKey] = true
        nPairs += 1
        const ends = pairKey.split('|')
        if (surv[ends[0]] !== false && surv[ends[1]] !== false && flowOk(pairKey)) nPairsKept += 1
      }
      out.totalBranches = nPairs
      out.keptBranches = nPairsKept
      out.nBranches = nPairs - nPairsKept
      // a transformer's rings have no bus of their own: hide them with the stub that was hidden
      for (const e of edges) {
        if (out.ids[e.id] !== true) continue
        const ring = drawioIsBusCell(e.source) ? e.target : e.source
        if (ring === null || ring === undefined) continue
        const group = index.groupOf[ring]
        for (const r of (group === undefined ? [] : index.rings[group] || [])) out.ids[r] = true
        if (group !== undefined) out.ids[group] = true
      }
      // The sentence names the area and zone the way the dialog's selects do; the toolbar's short
      // label stays numeric, because that row has no space for names.
      const nameOf = (list, num) => {
        for (const item of (meta !== null && meta !== undefined && Array.isArray(list) ? list : [])) {
          if (String(item.num) === String(num) && item.name !== '') return ' ' + item.name
        }
        return ''
      }
      const short = []
      const parts = []
      let busCriteria = false
      let branchCriteria = false
      if (area !== '') {
        short.push('area ' + area)
        parts.push('area ' + area + nameOf(meta === null || meta === undefined ? null : meta.areas, area))
        busCriteria = true
      }
      if (zone !== '') {
        short.push('zone ' + zone)
        parts.push('zone ' + zone + nameOf(meta === null || meta === undefined ? null : meta.zones, zone))
        busCriteria = true
      }
      if (band) {
        short.push(drawioBandText(config))
        parts.push(drawioBandText(config))
        busCriteria = true
      }
      if (flowBase) {
        short.push(drawioLoadingThresholdText(config, 'basecase'))
        parts.push(drawioLoadingThresholdText(config, 'basecase'))
        branchCriteria = true
      }
      if (flowCont) {
        short.push(drawioLoadingThresholdText(config, 'contingency'))
        parts.push(drawioLoadingThresholdText(config, 'contingency'))
        branchCriteria = true
      }
      out.label = short.join(', ')
      out.criteria = parts.join(', ')
      out.kept = bars.length - out.nBuses
      out.total = bars.length
      // A branch criterion is answered in branches -- counting buses there would say "all 2000 shown"
      // while the drawing shows a handful of overloaded lines. Both kinds together report both.
      const clause = []
      if (busCriteria || branchCriteria === false || out.nBuses > 0) clause.push(out.kept + ' of ' + out.total + ' buses')
      if (branchCriteria) clause.push(out.keptBranches + ' of ' + out.totalBranches + ' branches')
      out.text = parts.length === 0
        ? 'Nothing is filtered: every bus is shown.'
        : 'Showing ' + clause.join(' and ') + ' (' + out.criteria + ').'
      return out
    }

    // The bus table's area/zone/name columns, folded into the lookups a filter needs: the distinct
    // Area and Zone numbers with their names, and per bus its area, zone and name. Read by header
    // name like the voltage columns -- `AreaNum` sits beside `AreaName`, and a positional read
    // would silently filter on the wrong column. `into` lets the caller merge successive pages.
    function drawioBusMeta(header, rows, into) {
      const out = into || { areas: [], zones: [], ofBus: {} }
      const seenArea = {}
      const seenZone = {}
      for (const a of out.areas) seenArea[a.num] = true
      for (const z of out.zones) seenZone[z.num] = true
      const cells = String(header === null || header === undefined ? '' : header).split(',')
      const at = (name) => {
        for (let i = 0; i < cells.length; i += 1) {
          if (String(cells[i]).trim().toLowerCase() === name) return i
        }
        return -1
      }
      const iId = at('id')
      if (iId < 0 || !Array.isArray(rows)) return out
      const iName = at('name')
      const iArea = at('areanum')
      const iAreaName = at('areaname')
      const iZone = at('zonenum')
      const iZoneName = at('zonename')
      const cell = (c, i) => (i < 0 ? '' : String(c[i] === undefined ? '' : c[i]).trim())
      for (const line of rows) {
        const c = String(line).split(',')
        const key = String(c[iId] === undefined ? '' : c[iId]).trim().toLowerCase()
        if (key === '') continue
        const areaNum = cell(c, iArea)
        const zoneNum = cell(c, iZone)
        out.ofBus[key] = { area: areaNum, zone: zoneNum, name: cell(c, iName) }
        if (areaNum !== '' && seenArea[areaNum] !== true) {
          seenArea[areaNum] = true
          out.areas.push({ num: areaNum, name: cell(c, iAreaName) })
        }
        if (zoneNum !== '' && seenZone[zoneNum] !== true) {
          seenZone[zoneNum] = true
          out.zones.push({ num: zoneNum, name: cell(c, iZoneName), area: areaNum })
        }
      }
      out.areas.sort((x, y) => Number(x.num) - Number(y.num))
      out.zones.sort((x, y) => Number(x.num) - Number(y.num))
      return out
    }

    // What the search dialog tells the user, for THIS case (0.6.25): the bus count and the range
    // the diagram actually draws, a branch example built from two of its own buses (in the id
    // spelling since 0.6.35), and -- when the case's result table carries names -- one of them to
    // search on. Without that table it says so, instead of suggesting a name search that cannot
    // work.
    function drawioSearchHelp(scene, meta) {
      const nums = []
      if (scene !== null && scene !== undefined && Array.isArray(scene.nodes)) {
        for (const n of scene.nodes) {
          const m = /^bus(\d+)$/i.exec(String(n.id === null || n.id === undefined ? '' : n.id))
          if (m !== null) nums.push(Number(m[1]))
        }
      }
      nums.sort((a, b) => a - b)
      const uniq = nums.filter((v, i) => i === 0 || v !== nums[i - 1])
      let word = ''
      if (meta !== null && meta !== undefined && meta.ofBus !== undefined) {
        for (const key of Object.keys(meta.ofBus).sort()) {
          const full = String(meta.ofBus[key].name === undefined ? '' : meta.ofBus[key].name).trim()
          if (full !== '') {
            word = full.split(/\s+/)[0]
            break
          }
        }
      }
      if (uniq.length === 0) {
        return {
          placeholder: '1001, Bus-1001, Bus-1001 -> Bus-1002',
          hint: 'A number or id finds one bus, 1001->1002 or Bus-1001 -> Bus-1002 the branches between two, and part of a name finds every bus whose name contains it.',
        }
      }
      const first = uniq[0]
      const second = uniq.length > 1 ? uniq[1] : uniq[0]
      // 0.6.35: the example is the id spelling (`Bus-1 -> Bus-2`), the one a person copies out of
      // the drawing; the bare pair is named next to it so both forms are on screen.
      const pair = first + '->' + second
      const idPair = 'Bus-' + first + ' -> Bus-' + second
      const range = uniq.length === 1 ? 'Bus-' + first : 'Bus-' + first + ' to Bus-' + uniq[uniq.length - 1]
      const placeholder = [String(first), 'Bus-' + first].concat(word === '' ? [] : [word]).concat([idPair]).join(', ')
      const hint = uniq.length + (uniq.length === 1 ? ' bus here (' : ' buses here (') + range + '). '
        + 'A number or id finds one bus, ' + pair + ' or ' + idPair + ' the branches between two'
        + (word === '' ? '; bus names need this case\u2019s ACLF result table, which is not there.'
          : ', and part of a name like "' + word + '" finds every bus whose name contains it.')
        + ' Matches are highlighted in the drawing.'
      return { placeholder: placeholder, hint: hint }
    }

    // The two toolbar icons, built the way the draw.io mark is: a small inline svg, so the buttons
    // stay crisps at any size and need no icon font or image request.
    const drawioSearchIcon = React.createElement('svg',
      { width: 15, height: 15, viewBox: '0 0 16 16', 'aria-hidden': 'true', style: { display: 'block' } },
      React.createElement('circle', { cx: 6.8, cy: 6.8, r: 4.6, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6 }),
      React.createElement('path', { d: 'M10.4 10.4 L14 14', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
    )
    const drawioFilterIcon = React.createElement('svg',
      { width: 15, height: 15, viewBox: '0 0 16 16', 'aria-hidden': 'true', style: { display: 'block' } },
      React.createElement('path', { d: 'M1.6 2.2 H14.4 L9.4 8.2 V13.4 L6.6 12 V8.2 Z', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round' }),
    )

    // --- the birdseye view (0.6.28) ------------------------------------------
    // A whole-diagram thumbnail in the corner of the canvas, with the visible rectangle drawn on
    // it: at 200% on a 2000-bus drawing there is otherwise nothing to say where you are. It is NOT
    // a second DrawioDiagram -- that would double the DOM for 10k cells -- but two `<path>` strings,
    // one for every branch and one for every bar, which the browser paints as a single shape each.
    // The viewport frame is a real element on top, so the panning stays smooth.
    const DRAWIO_BIRDSEYE_MAX_ITEMS = 30000

    function drawioBirdseyePaths(scene) {
      const out = { bars: '', edges: '' }
      if (scene === null || scene === undefined) return out
      const bars = []
      const step = scene.nodes !== undefined && scene.nodes.length > DRAWIO_BIRDSEYE_MAX_ITEMS
        ? Math.ceil(scene.nodes.length / DRAWIO_BIRDSEYE_MAX_ITEMS) : 1
      for (let i = 0; i < (scene.nodes || []).length; i += step) {
        const n = scene.nodes[i]
        if (!drawioIsBusId(n.id) || n.kind !== 'rect') continue
        // every bar as its own subpath: `M x y h w v h h -w z`
        bars.push('M' + n.x + ' ' + n.y + 'h' + n.w + 'v' + n.h + 'h' + -n.w + 'z')
      }
      const edges = []
      const estep = (scene.edges || []).length > DRAWIO_BIRDSEYE_MAX_ITEMS
        ? Math.ceil(scene.edges.length / DRAWIO_BIRDSEYE_MAX_ITEMS) : 1
      for (let i = 0; i < (scene.edges || []).length; i += estep) {
        const pts = scene.edges[i].points || []
        if (pts.length < 2) continue
        let d = 'M' + pts[0].x + ' ' + pts[0].y
        for (let k = 1; k < pts.length; k += 1) d += 'L' + pts[k].x + ' ' + pts[k].y
        edges.push(d)
      }
      out.bars = bars.join('')
      out.edges = edges.join('')
      return out
    }

    // Where the canvas should look when a point at fractions (fx, fy) of the birdseye is clicked or
    // dragged: the same size window, centred there, and held inside the drawing so a click on the
    // thumbnail always lands on the diagram rather than on empty paper.
    function drawioBirdseyeRect(scene, rect, fx, fy) {
      if (scene === null || scene === undefined || rect === null || rect === undefined) return rect
      const vb = scene.viewBox
      const x = Number.isFinite(fx) ? Math.min(1, Math.max(0, fx)) : 0.5
      const y = Number.isFinite(fy) ? Math.min(1, Math.max(0, fy)) : 0.5
      const w = Math.min(rect.w, vb.w)
      const h = Math.min(rect.h, vb.h)
      const cx = vb.x + vb.w * x
      const cy = vb.y + vb.h * y
      const minX = vb.x
      const maxX = vb.x + vb.w - w
      const minY = vb.y
      const maxY = vb.y + vb.h - h
      return {
        x: maxX <= minX ? minX : Math.min(maxX, Math.max(minX, cx - w / 2)),
        y: maxY <= minY ? minY : Math.min(maxY, Math.max(minY, cy - h / 2)),
        w: w,
        h: h,
      }
    }

    // What a search found, as ONE box in scene coordinates: a matched node from its own rectangle
    // (a bar, or the `Bus-N` label beside it) and a matched branch from its polyline. The box is
    // what the view is centred on rather than a cell, so a pair (`Bus-1 -> Bus-2`) frames between
    // its two bars and a name that found several buses frames all of them.
    function drawioHitBounds(scene, hits) {
      if (scene === null || scene === undefined || hits === null || hits === undefined) return null
      const ids = {}
      for (const id of Object.keys(hits.buses || {})) ids[id] = true
      for (const id of Object.keys(hits.edges || {})) ids[id] = true
      let x0 = Infinity
      let y0 = Infinity
      let x1 = -Infinity
      let y1 = -Infinity
      const grow = (x, y) => {
        if (x < x0) x0 = x
        if (y < y0) y0 = y
        if (x > x1) x1 = x
        if (y > y1) y1 = y
      }
      for (const n of scene.nodes || []) {
        if (ids[n.id] !== true) continue
        grow(n.x, n.y)
        grow(n.x + n.w, n.y + n.h)
      }
      for (const e of scene.edges || []) {
        if (ids[e.id] !== true) continue
        for (const p of e.points || []) grow(p.x, p.y)
      }
      if (x0 === Infinity || y0 === Infinity) return null
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
    }

    // Where the canvas looks after a search (0.6.37): the same-size window, centred on what was
    // found and held inside the drawing by the clamp the birdseye already uses. Only the POSITION
    // moves -- the zoom is the one the user chose, and at Fit the whole drawing is on screen
    // already, so there the window is as centred as it can be. A query that matched nothing (or a
    // hit the scene does not carry) leaves the view exactly where it was.
    function drawioCentreRect(scene, rect, hits) {
      if (scene === null || scene === undefined || rect === null || rect === undefined) return rect
      const box = drawioHitBounds(scene, hits)
      if (box === null) return rect
      const vb = scene.viewBox
      const fx = vb.w === 0 ? 0.5 : (box.x + box.w / 2 - vb.x) / vb.w
      const fy = vb.h === 0 ? 0.5 : (box.y + box.h / 2 - vb.y) / vb.h
      return drawioBirdseyeRect(scene, rect, fx, fy)
    }

    // The thumbnail. Pointer events are captured here and never bubble: they must not also pan the
    // canvas underneath, which is why every handler stops propagation.
    function DrawioBirdseye(props) {
      const scene = props.scene
      const rect = props.rect
      const [grab, setGrab] = React.useState(false)
      const box = { position: 'absolute', right: '10px', bottom: '10px', width: '190px', height: '150px',
        background: DRAWIO_PAPER, border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '6px',
        overflow: 'hidden', boxShadow: '0 2px 10px rgba(0, 0, 0, 0.25)', opacity: 0.94, cursor: 'crosshair' }
      return React.createElement('svg', {
        viewBox: scene.viewBox.x + ' ' + scene.viewBox.y + ' ' + scene.viewBox.w + ' ' + scene.viewBox.h,
        preserveAspectRatio: 'xMidYMid meet',
        role: 'img',
        'aria-label': 'Birdseye view of the whole diagram',
        title: 'Birdseye view — click or drag to move the view',
        style: box,
        onPointerDown: (e) => {
          e.stopPropagation()
          e.preventDefault()
          setGrab(true)
          if (typeof e.currentTarget.setPointerCapture === 'function') {
            try { e.currentTarget.setPointerCapture(e.pointerId) } catch (err) {}
          }
          props.onCentre(e)
        },
        onPointerMove: (e) => {
          e.stopPropagation()
          if (grab) props.onCentre(e)
        },
        onPointerUp: (e) => { e.stopPropagation(); setGrab(false) },
        onPointerCancel: (e) => { e.stopPropagation(); setGrab(false) },
        onPointerLeave: (e) => { e.stopPropagation(); if (grab) setGrab(false) },
        // A click on the thumbnail moves the view; it must not reach the canvas's
        // clear-the-selection click (0.7.13).
        onClick: (e) => e.stopPropagation(),
      },
        React.createElement('path', { key: 'e', d: props.paths.edges, fill: 'none', stroke: DRAWIO_INK, strokeWidth: 1, vectorEffect: 'non-scaling-stroke', opacity: 0.45 }),
        React.createElement('path', { key: 'b', d: props.paths.bars, fill: DRAWIO_INK, opacity: 0.7 }),
        React.createElement('rect', {
          key: 'v',
          x: rect.x, y: rect.y, width: rect.w, height: rect.h,
          fill: DRAWIO_BIRDSEYE_FRAME, fillOpacity: 0.18, stroke: DRAWIO_BIRDSEYE_FRAME,
          strokeWidth: 1.5, vectorEffect: 'non-scaling-stroke',
        }),
      )
    }

    // mxGraphModel -> a flat, React-free scene description: { viewBox, nodes, edges }.
    // Geometry is resolved to absolute coordinates so grouped cells (style=group, whose
    // children carry relative="1" geometry) land in the right place.
    function parseDrawioScene(xml) {
      const doc = new DOMParser().parseFromString(xml, 'text/xml')
      if (doc.getElementsByTagName('parsererror').length > 0) throw new Error('the file is not valid draw.io XML')
      const cells = doc.getElementsByTagName('mxCell')
      if (cells.length === 0) throw new Error('no diagram cells found')
      if (cells.length > DRAWIO_MAX_CELLS) {
        throw new Error('this diagram has ' + cells.length + ' cells (limit ' + DRAWIO_MAX_CELLS + ') and is too large to preview')
      }

      const byId = {}
      for (let i = 0; i < cells.length; i += 1) byId[cells[i].getAttribute('id')] = cells[i]

      // The mxGeometry a cell owns. A descendant search would be wrong here: a `group`
      // cell has no geometry of its own but its children do, so the first descendant
      // would be a child's box and every offset below it would be applied twice.
      function ownGeometry(cell) {
        const kids = cell.children
        for (let i = 0; i < kids.length; i += 1) {
          if (kids[i].tagName === 'mxGeometry') return kids[i]
        }
        return null
      }

      // Absolute offset of a cell: every ancestor's own x/y accumulates down the parent
      // chain. The guard bounds a malformed/cyclic parent graph.
      function originOf(cell) {
        let x = 0
        let y = 0
        let cur = cell
        let guard = 0
        while (cur !== undefined && guard < 64) {
          guard += 1
          const parentId = cur.getAttribute('parent')
          const parent = parentId === null ? undefined : byId[parentId]
          if (parent === undefined || parent === cur) break
          const pg = ownGeometry(parent)
          if (pg === null) break
          x += numOr(pg.getAttribute('x'), 0)
          y += numOr(pg.getAttribute('y'), 0)
          cur = parent
        }
        return { x: x, y: y }
      }

      const rects = {}
      const nodes = []
      for (let i = 0; i < cells.length; i += 1) {
        const cell = cells[i]
        if (cell.getAttribute('vertex') !== '1') continue
        const g = ownGeometry(cell)
        if (g === null) continue
        const st = styleMap(cell.getAttribute('style'))
        // A `group` is a container, not a shape: it draws nothing itself, and its children
        // are positioned relative to it. Skipping it here is what keeps those children
        // (this workspace's transformer symbols, two ellipses each) in place without a
        // spurious box behind them.
        if (st.group !== undefined) continue
        const o = originOf(cell)
        const x = o.x + numOr(g.getAttribute('x'), 0)
        const y = o.y + numOr(g.getAttribute('y'), 0)
        const w = Math.max(1, numOr(g.getAttribute('width'), 0) || 120)
        const h = Math.max(1, numOr(g.getAttribute('height'), 0) || 60)
        const style = st
        // draw.io's `triangle` (0.7.14): the generator's load arrow is one. `direction` picks
        // the apex; mxGraph's default is east, so an absent key must not flip a hand-drawn one.
        const isTriangle = style.shape === 'triangle' || style.triangle !== undefined
        const kind = isTriangle ? 'triangle'
          : (style.ellipse !== undefined || style.shape === 'ellipse' ? 'ellipse'
            : (style.text !== undefined ? 'text' : 'rect'))
        const node = {
          id: cell.getAttribute('id'),
          // The parent cell. A transformer symbol is two ellipses inside a `style=group`
          // cell, so the group id is what pairs them — not the `xfN`/`xfNb` spelling.
          parent: cell.getAttribute('parent'),
          // Document position. The renderer paints in this order — see DrawioDiagram.
          order: i,
          kind: kind,
          // Only a triangle reads it; the other kinds ignore the field.
          direction: style.direction === 'west' || style.direction === 'north'
            || style.direction === 'south' ? style.direction : 'east',
          x: x, y: y, w: w, h: h,
          // `rounded` carries a VALUE, and draw.io's default (and this workspace's every file) is
          // `rounded=0`: the presence of the key used to mean "round", which turned every 6x52 bus
          // bar into a pill where draw.io draws a square (0.6.33).
          rounded: kind === 'rect' && style.rounded !== undefined && style.rounded !== '0',
          // draw.io rounds by `min(w, h) * arcSize`, arcSize defaulting to 15% -- not by a fixed 8.
          arcSize: Math.min(0.5, Math.max(0, numOr(style.arcSize, 15) / 100)),
          fill: style.fillColor !== undefined ? style.fillColor : null,
          stroke: style.strokeColor !== undefined ? style.strokeColor : DRAWIO_STROKE,
          strokeWidth: numOr(style.strokeWidth, 1),
          dashed: style.dashed === '1',
          fontColor: style.fontColor !== undefined ? style.fontColor : DRAWIO_TEXT,
          fontSize: numOr(style.fontSize, 12),
          bold: (numOr(style.fontStyle, 0) & 1) === 1,
          italic: (numOr(style.fontStyle, 0) & 2) === 2,
          lines: labelLines(cell.getAttribute('value')),
          // Where the label sits inside its own box, as draw.io's style says. Absent keys keep
          // draw.io's own defaults (centre / middle), so untagged text cells do not move.
          align: style.align === 'left' || style.align === 'right' ? style.align : 'center',
          vAlign: style.verticalAlign === 'top' || style.verticalAlign === 'bottom' ? style.verticalAlign : 'middle',
          spacing: Math.max(0, numOr(style.spacing, 2)),
          // A `text` cell has no fill of its own; `labelBackgroundColor` is the mask draw.io paints
          // behind the glyphs, and reading it is what keeps wires out of the text (0.6.33).
          labelBg: style.labelBackgroundColor !== undefined && style.labelBackgroundColor !== 'none'
            ? style.labelBackgroundColor : null,
        }
        rects[node.id] = node
        nodes.push(node)
      }

      const edges = []
      for (let i = 0; i < cells.length; i += 1) {
        const cell = cells[i]
        if (cell.getAttribute('edge') !== '1') continue
        const st = styleMap(cell.getAttribute('style'))
        const g = ownGeometry(cell)
        const src = rects[cell.getAttribute('source')]
        const tgt = rects[cell.getAttribute('target')]
        // exit/entry are fractions of the source/target box; absent means the centre, and
        // nodes are painted over the edge ends so the overlap is invisible.
        const sx = numOr(st.exitX, 0.5)
        const sy = numOr(st.exitY, 0.5)
        const tx = numOr(st.entryX, 0.5)
        const ty = numOr(st.entryY, 0.5)
        // `let`, not `const`: an edge that names no source/target CELL falls back to its
        // own sourcePoint/targetPoint mxPoints below, and to its Array points after that.
        // The workspace's diagram resolves every edge through a cell, so this branch is not
        // exercised there — but a draw.io diagram with a free-floating edge would throw
        // "Assignment to constant variable" and render no preview at all.
        let from = src === undefined ? null : { x: src.x + src.w * sx, y: src.y + src.h * sy }
        let to = tgt === undefined ? null : { x: tgt.x + tgt.w * tx, y: tgt.y + tgt.h * ty }
        const pts = []
        if (g !== null) {
          const arrays = g.getElementsByTagName('Array')
          for (let a = 0; a < arrays.length; a += 1) {
            if (arrays[a].getAttribute('as') !== 'points') continue
            const ps = arrays[a].getElementsByTagName('mxPoint')
            for (let p = 0; p < ps.length; p += 1) {
              pts.push({ x: numOr(ps[p].getAttribute('x'), 0), y: numOr(ps[p].getAttribute('y'), 0) })
            }
          }
          // A FREE end is a sourcePoint/targetPoint on its own. Either end can be free while
          // the other is a CELL (draw.io leaves it that way when a stub is dragged off its
          // terminal), so each point must be read independently -- gating both on `from`
          // dropped the edge when only the target was free, and the preview then showed a
          // transformer with one side detached while draw.io drew both stubs.
          if (from === null || to === null) {
            const sp = g.getElementsByTagName('mxPoint')
            for (let p = 0; p < sp.length; p += 1) {
              const kind = sp[p].getAttribute('as')
              if (kind === 'sourcePoint' && from === null) from = { x: numOr(sp[p].getAttribute('x'), 0), y: numOr(sp[p].getAttribute('y'), 0) }
              else if (kind === 'targetPoint' && to === null) to = { x: numOr(sp[p].getAttribute('x'), 0), y: numOr(sp[p].getAttribute('y'), 0) }
            }
          }
        }
        if (from === null && pts.length > 0) from = pts.shift()
        if (to === null && pts.length > 0) to = pts.pop()
        const points = []
        if (from !== null) points.push(from)
        for (const p of pts) points.push(p)
        if (to !== null) points.push(to)
        if (points.length < 2) continue

        let arrow = null
        if (st.endArrow !== 'none' && points.length >= 2) {
          const a = points[points.length - 2]
          const b = points[points.length - 1]
          const dx = b.x - a.x
          const dy = b.y - a.y
          const len = Math.sqrt(dx * dx + dy * dy)
          if (len > 0.001) {
            const ux = dx / len
            const uy = dy / len
            const size = 9
            const wing = 4
            arrow = [
              b.x + ',' + b.y,
              (b.x - ux * size - uy * wing) + ',' + (b.y - uy * size + ux * wing),
              (b.x - ux * size + uy * wing) + ',' + (b.y - uy * size - ux * wing),
            ].join(' ')
          }
        }
        const mid = points[Math.floor(points.length / 2)]
        edges.push({
          id: cell.getAttribute('id'),
          source: cell.getAttribute('source'),
          target: cell.getAttribute('target'),
          order: i,
          points: points,
          stroke: st.strokeColor !== undefined ? st.strokeColor : DRAWIO_STROKE,
          strokeWidth: numOr(st.strokeWidth, 1),
          dashed: st.dashed === '1',
          arrow: arrow,
          label: labelLines(cell.getAttribute('value')).join(' '),
          labelAt: mid,
        })
      }

      if (nodes.length === 0 && edges.length === 0) throw new Error('empty diagram — nothing to draw')

      // Bounding box over every drawn coordinate; the shared modulo root cell has no
      // geometry of its own, so it never contributes.
      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      const extend = (x, y) => {
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
      }
      for (const n of nodes) { extend(n.x, n.y); extend(n.x + n.w, n.y + n.h) }
      for (const e of edges) { for (const p of e.points) extend(p.x, p.y) }
      if (!Number.isFinite(minX)) throw new Error('empty diagram — nothing to draw')
      return {
        viewBox: {
          x: minX - DRAWIO_PAD,
          y: minY - DRAWIO_PAD,
          w: Math.max(1, maxX - minX + DRAWIO_PAD * 2),
          h: Math.max(1, maxY - minY + DRAWIO_PAD * 2),
        },
        nodes: nodes,
        edges: edges,
      }
    }

    // A label sits inside its own box the way draw.io's style says: `align` and `verticalAlign`
    // pick the corner or the centre, `spacing` insets it from that edge (draw.io's default 2).
    // Text is never measured here -- the vertical anchors use the usual font metrics (ascent 0.8em,
    // descent 0.2em, line height 1.2em, the spacing the previous version already used per line) --
    // so a top-aligned line starts a hair inside the box rather than exactly on the glyph grid.
    // `middle` + `center` is byte-for-byte the old behaviour, which is what every bus label uses.
    function drawioLabel(node, key) {
      const lines = node.lines
      if (lines.length === 0) return null
      const spacing = Number.isFinite(node.spacing) ? node.spacing : 2
      const size = node.fontSize
      let x = node.x + node.w / 2
      let anchor = 'middle'
      if (node.align === 'left') {
        x = node.x + spacing
        anchor = 'start'
      } else if (node.align === 'right') {
        x = node.x + node.w - spacing
        anchor = 'end'
      }
      let y = node.y + node.h / 2
      let firstDy = lines.length > 1 ? (-(lines.length - 1) * 0.6) + 'em' : '0.32em'
      if (node.vAlign === 'top') {
        y = node.y + spacing + size * 0.8
        firstDy = '0'
      } else if (node.vAlign === 'bottom') {
        y = node.y + node.h - spacing - size * 0.2 - (lines.length - 1) * size * 1.2
        firstDy = '0'
      }
      const spans = lines.map((line, i) => React.createElement('tspan', {
        key: 't' + i,
        x: x,
        dy: i === 0 ? firstDy : '1.2em',
      }, line))
      return React.createElement('text', {
        key: key,
        x: x, y: y, textAnchor: anchor,
        fontSize: size, fontWeight: node.bold ? 600 : 400,
        fontStyle: node.italic ? 'italic' : 'normal', fill: drawioThemeColor(node.fontColor),
      }, spans)
    }

    // Pan/zoom for the preview. The renderer always draws the whole scene and only the
    // SVG viewBox moves, so a zoom step re-parses nothing and measures nothing. A
    // `rect` below is the visible rectangle in scene coordinates ({x,y,w,h}); null means
    // "fit", and a fit is simply the scene's own viewBox.
    const DRAWIO_MIN_ZOOM = 0.1
    const DRAWIO_MAX_ZOOM = 12
    // The percentages the zoom readout offers. Wheel and button zooming reach values in between
    // (745%, say), so the control shows the current level as an extra entry when it is not one of
    // these -- a readout that rounded to the nearest preset would be lying about the view.
    const DRAWIO_ZOOM_PRESETS = [25, 50, 75, 100, 125, 150, 200, 300, 400]

    function drawioFitRect(vb) {
      return { x: vb.x, y: vb.y, w: vb.w, h: vb.h }
    }

    // Bounds on the visible width, derived from the zoom limits. Expressed as widths
    // because that is what the rect carries; the height follows the width.
    function drawioZoomLimits(vb) {
      const w = Number.isFinite(vb.w) && vb.w > 0 ? vb.w : 1
      return { minW: w / DRAWIO_MAX_ZOOM, maxW: w / DRAWIO_MIN_ZOOM }
    }

    // Zoom by `factor` (>1 zooms in), holding the scene point at the window fractions
    // (fx, fy) -- both in [0,1] -- in place, so one wheel notch zooms about the cursor.
    // The height follows the width so the aspect ratio cannot drift, and an unmeasurable
    // input falls back to a centre anchor rather than throwing mid-gesture.
    function drawioZoomRect(rect, factor, fx, fy, limits) {
      const f = Number.isFinite(factor) && factor > 0 ? factor : 1
      const minW = limits && Number.isFinite(limits.minW) ? limits.minW : 1e-6
      const maxW = limits && Number.isFinite(limits.maxW) ? limits.maxW : 1e9
      let w = rect.w / f
      if (!Number.isFinite(w) || w <= 0) w = rect.w
      w = Math.min(maxW, Math.max(minW, w))
      const h = rect.h * (w / rect.w)
      const ax = Number.isFinite(fx) ? Math.min(1, Math.max(0, fx)) : 0.5
      const ay = Number.isFinite(fy) ? Math.min(1, Math.max(0, fy)) : 0.5
      return { x: rect.x + (rect.w - w) * ax, y: rect.y + (rect.h - h) * ay, w: w, h: h }
    }

    function drawioPanRect(rect, dx, dy) {
      const sx = Number.isFinite(dx) ? dx : 0
      const sy = Number.isFinite(dy) ? dy : 0
      return { x: rect.x + sx, y: rect.y + sy, w: rect.w, h: rect.h }
    }

    // One wheel notch -> one zoom factor, kept apart from the event so the guard test can
    // exercise the direction without a DOM.
    function drawioWheelFactor(deltaY) {
      const d = Number.isFinite(deltaY) ? deltaY : 0
      if (d === 0) return 1
      return d < 0 ? 1.15 : 1 / 1.15
    }

    // A bus bar's cell id is `busN` in the exported diagrams.
    function drawioIsBusId(id) {
      return typeof id === 'string' && /^bus\d+$/i.test(id)
    }

    // Map every interactive diagram element to the branch it belongs to, as a
    // `busa|busb` key of lowercased bus cell ids (so they compare with the table's BusN).
    //
    // A branch is either ONE edge between two bus bars, or a transformer symbol drawn as TWO
    // chained edges (\`bus4 -> xf8\` then \`xf8b -> bus7\`) joined through a group cell. So an
    // edge with a single bus end is paired with its sibling — the other edge whose endpoint
    // shares the same parent group — and both take the union of their bus ends. The
    // transformer NODES take their group's key too, so the symbol itself is hoverable.
    function drawioBranchPairs(scene) {
      const edgePair = {}
      const nodePair = {}
      if (scene === null || scene === undefined) return { edgePair: edgePair, nodePair: nodePair }
      const byId = {}
      for (const n of scene.nodes) byId[n.id] = n
      const busEndsOf = (e) => {
        const out = []
        for (const end of [e.source, e.target]) {
          if (drawioIsBusId(end)) out.push(String(end).toLowerCase())
        }
        return out
      }
      const keyOf = (ends) => (ends.length < 2 ? null : ends.slice().sort().join('|'))
      const groupOf = (cellId) => {
        const n = byId[cellId]
        return n === undefined ? null : n.parent
      }
      const edges = scene.edges
      for (let i = 0; i < edges.length; i += 1) {
        const e = edges[i]
        if (edgePair[e.id] !== undefined) continue
        const ends = busEndsOf(e)
        if (ends.length === 2) {
          edgePair[e.id] = keyOf(ends)
          continue
        }
        if (ends.length !== 1) continue
        const other = drawioIsBusId(e.source) ? e.target : e.source
        const group = groupOf(other)
        if (group === null || group === undefined) continue
        const family = [e]
        for (let j = 0; j < edges.length; j += 1) {
          const c = edges[j]
          if (c.id === e.id) continue
          if (groupOf(c.source) === group || groupOf(c.target) === group) family.push(c)
        }
        const union = []
        for (const f of family) for (const b of busEndsOf(f)) if (union.indexOf(b) === -1) union.push(b)
        const key = keyOf(union)
        if (key === null) continue
        for (const f of family) edgePair[f.id] = key
        for (const n of scene.nodes) if (n.parent === group) nodePair[n.id] = key
      }
      return { edgePair: edgePair, nodePair: nodePair }
    }

    // A bus label is the documented `Bus-N` text, so a label can stand in for its bar.
    function drawioLabelBusId(lines) {
      if (!Array.isArray(lines) || lines.length === 0) return null
      const m = /^Bus-(\d+)$/.exec(String(lines[0]).trim())
      return m === null ? null : 'bus' + m[1]
    }

    // What one diagram cell stands for: a bus (its bar, or the Bus-N label above it) or a
    // branch (an edge, or a transformer symbol sitting on one). null for a cell that carries
    // no data — the page background and the legend.
    function drawioHoverTarget(node, pairs) {
      if (drawioIsBusId(node.id)) return { kind: 'bus', id: node.id }
      const fromLabel = drawioLabelBusId(node.lines)
      if (fromLabel !== null) return { kind: 'bus', id: fromLabel }
      if (pairs !== null && pairs.nodePair[node.id] !== undefined) {
        return { kind: 'branch', key: pairs.nodePair[node.id] }
      }
      return null
    }

    // The Host matches a bus id EXACTLY against the table spelling (Bus1), while a diagram
    // cell is bus1. The branch table names every bus it touches, so it supplies the canonical
    // spelling; an isolated bus, which no branch mentions, falls back to capitalising the cell.
    function drawioCanonicalBusId(canonical, nodeId) {
      const lower = String(nodeId).toLowerCase()
      if (canonical !== null && canonical !== undefined && canonical[lower] !== undefined) return canonical[lower]
      return String(nodeId).replace(/^bus/i, 'Bus')
    }

    // Which cells a click on a bus or a branch should mark. `target` is exactly what the hit
    // areas already report -- `{ kind: 'bus', id }` with a CELL id (`bus112`), from the bar or
    // from its `Bus-N` label, or `{ kind: 'branch', key }` with the resolved pair key.
    //
    // A bus selection marks the bar AND its label, because either one is what the user clicked
    // and the label is a separate draw.io cell. A branch selection marks every cell of the pair:
    // both stub edges of a transformer and the two rings of its symbol, plus every parallel
    // circuit between the same two buses (the tooltip already lists all of them).
    //
    // Pure and defensive: no scene, no target or an unknown target yields empty lists, and the
    // scene/pairs objects are only read. The renderer calls this per repaint; the guard pins the
    // bus/label and transformer behaviours down directly.
    function drawioSelectionMarks(scene, pairs, target) {
      const out = { nodes: [], edges: [] }
      if (scene === null || scene === undefined || target === null || target === undefined) return out
      if (target.kind === 'bus') {
        const cell = String(target.id === undefined || target.id === null ? '' : target.id).toLowerCase()
        if (cell === '') return out
        for (const n of scene.nodes) {
          if (String(n.id).toLowerCase() === cell || drawioLabelBusId(n.lines) === cell) out.nodes.push(n.id)
        }
        return out
      }
      if (target.kind === 'branch') {
        const key = String(target.key === undefined || target.key === null ? '' : target.key)
        if (key === '' || pairs === null || pairs === undefined) return out
        for (const e of scene.edges) {
          if (pairs.edgePair[e.id] === key) out.edges.push(e.id)
        }
        for (const n of scene.nodes) {
          if (pairs.nodePair[n.id] === key) out.nodes.push(n.id)
        }
      }
      return out
    }

    // A bus-pair key back to something a person reads: bus4|bus7 -> Bus 4 to Bus 7.
    function drawioPairLabel(key) {
      const parts = String(key).split('|')
      const num = (id) => String(id).replace(/^bus/i, '')
      return parts.length === 2 ? 'Bus ' + num(parts[0]) + ' to Bus ' + num(parts[1]) : 'Branch'
    }

    // The tooltip when there is nothing to quote: the element still identifies itself, and
    // the second line says why there is no data rather than looking broken.
    function drawioFallbackTip(label, hasData) {
      return label + '\n' + (hasData ? '(not found in the case result tables)' : '(no result data — run ACLF)')
    }

    function drawioZoomPercent(scene, rect) {
      if (scene === null || rect === null || !Number.isFinite(rect.w) || rect.w <= 0) return 100
      const pct = Math.round((scene.viewBox.w / rect.w) * 100)
      return Number.isFinite(pct) && pct > 0 ? pct : 100
    }

    // A draw.io `triangle`'s three corners, its apex on the `direction` side. Kept apart from the
    // renderer so the guard can pin the orientation without building a tree.
    function drawioTrianglePoints(n) {
      const x = n.x, y = n.y, w = n.w, h = n.h
      const p = n.direction === 'west' ? [[x + w, y], [x + w, y + h], [x, y + h / 2]]
        : n.direction === 'north' ? [[x, y + h], [x + w, y + h], [x + w / 2, y]]
          : n.direction === 'south' ? [[x, y], [x + w, y], [x + w / 2, y + h]]
            : [[x, y], [x, y + h], [x + w, y + h / 2]]
      return p.map((q) => q[0] + ',' + q[1]).join(' ')
    }

    function DrawioDiagram(props) {
      const scene = props.scene
      const vb = props.view || scene.viewBox
      // Tooltips are opt-in: with no hover prop the renderer emits exactly what it always
      // did — no hit areas and no handlers — so a diagram still renders on its own.
      const hover = props.hover || null
      // The resolved branch pairs. Normally they ride the hover object (they are what the hit
      // areas need), but a selection mark needs them too, so a caller that only wants the mark
      // can pass `pairs` on its own.
      const pairs = props.pairs || (hover !== null && hover.pairs !== undefined ? hover.pairs : null)
      // `paint` (0.6.26) maps a cell id to the colour it should take -- the bus's flag colour from
      // config/net_diagram.json, a branch's flow-flag colour, or the search blue -- and `hidden`
      // (0.6.23) skips a whole cell. Both are paint-time only: with neither, every colour below is
      // exactly what it always was, and the .drawio on disk never learns any of it.
      const paint = props.paint || null
      const hidden = props.hidden || null
      // The click selection and the transient hover mark (0.7.13). Both are targets in the shape
      // `drawioHoverTarget` already produces; the renderer only outlines what they name, and with
      // neither it emits exactly the tree it always did.
      const selected = props.selected || null
      const hovered = props.hovered || null
      // draw.io paints in the model's own document order, interleaving vertices and edges.
      // That order is load-bearing: this workspace's diagram declares `bg`, an opaque
      // 900x760 white rectangle, BEFORE its branches. Drawing every edge up front and every
      // vertex afterwards therefore put the page fill on top of all 27 branches, and the
      // preview showed a one-line diagram with no lines in it at all.
      const painted = []
      for (let i = 0; i < scene.edges.length; i += 1) {
        const e = scene.edges[i]
        if (hidden !== null && hidden[e.id] === true) continue
        const edgeColour = paint === null ? null : paint[e.id]
        const points = e.points.map((p) => p.x + ',' + p.y).join(' ')
        const parts = []
        // The invisible wide-stroke twin that makes a 1.5px branch hoverable.
        if (hover !== null && pairs !== null && pairs.edgePair[e.id] !== undefined) {
          parts.push(React.createElement('polyline', {
            key: 'h',
            points: points,
            fill: 'none',
            stroke: 'transparent',
            strokeWidth: DRAWIO_HIT_STROKE,
            pointerEvents: 'stroke',
            onMouseEnter: (ev) => hover.onBranch(pairs.edgePair[e.id], ev),
            onMouseMove: hover.onMove,
            onMouseLeave: hover.onLeave,
            // The click selects the pair. `onPick` owns the drag guard, so a pan that began on
            // this line never turns into a selection.
            onClick: (ev) => {
              if (hover.onPick !== undefined) hover.onPick({ kind: 'branch', key: pairs.edgePair[e.id] }, ev)
            },
          }))
        }
        parts.push(React.createElement('polyline', {
          key: 'l',
          points: points,
          fill: 'none',
          stroke: edgeColour === null || edgeColour === undefined ? drawioThemeColor(e.stroke) : edgeColour,
          strokeWidth: edgeColour === null || edgeColour === undefined ? e.strokeWidth : e.strokeWidth + 1.5,
          strokeDasharray: e.dashed ? '6 4' : undefined,
        }))
        if (e.arrow !== null) parts.push(React.createElement('polygon', { key: 'a', points: e.arrow, fill: edgeColour === null || edgeColour === undefined ? drawioThemeColor(e.stroke) : edgeColour }))
        if (e.label !== '') {
          parts.push(React.createElement('text', {
            key: 't',
            x: e.labelAt.x + 4, y: e.labelAt.y - 4,
            fontSize: 10, fill: drawioThemeColor(DRAWIO_TEXT),
          }, e.label))
        }
        painted.push({ order: e.order === undefined ? i : e.order, el: React.createElement('g', { key: 'e' + i }, parts) })
      }
      for (let i = 0; i < scene.nodes.length; i += 1) {
        const n = scene.nodes[i]
        if (hidden !== null && hidden[n.id] === true) continue
        const colour = paint === null ? null : paint[n.id]
        const marked = colour !== null && colour !== undefined
        const parts = []
        // A flagged or matched bus takes its colour on the bar's fill and outline, and on the
        // `Bus-N` text — but NOT on the label's white paper box, which must stay white so it keeps
        // masking the wires under the text. The scene object is never modified; the colour is
        // chosen here.
        const isBar = drawioIsBusId(n.id)
        if (n.kind === 'ellipse') {
          parts.push(React.createElement('ellipse', {
            key: 's',
            cx: n.x + n.w / 2, cy: n.y + n.h / 2, rx: n.w / 2, ry: n.h / 2,
            fill: n.fill === null ? 'none' : drawioThemeColor(n.fill),
            stroke: marked ? colour : drawioThemeColor(n.stroke),
            strokeWidth: marked ? n.strokeWidth + 1 : n.strokeWidth,
            strokeDasharray: n.dashed ? '6 4' : undefined,
          }))
        } else if (n.kind === 'rect') {
          parts.push(React.createElement('rect', {
            key: 's',
            x: n.x, y: n.y, width: n.w, height: n.h,
            rx: n.rounded ? Math.min(n.w, n.h) * (Number.isFinite(n.arcSize) ? n.arcSize : 0.15) : 0,
            fill: marked && isBar ? colour : (n.fill === null ? 'none' : drawioThemeColor(n.fill)),
            stroke: marked && isBar ? colour : drawioThemeColor(n.stroke),
            strokeWidth: n.strokeWidth,
            strokeDasharray: n.dashed ? '6 4' : undefined,
          }))
        } else if (n.kind === 'triangle') {
          // draw.io's `triangle` (the generator's load arrow, 0.7.14). A closed three-point
          // polygon, so the outline and the fill are the author's like any other cell.
          parts.push(React.createElement('polygon', {
            key: 's',
            points: drawioTrianglePoints(n),
            fill: n.fill === null ? 'none' : drawioThemeColor(n.fill),
            stroke: marked ? colour : drawioThemeColor(n.stroke),
            strokeWidth: n.strokeWidth,
            strokeDasharray: n.dashed ? '6 4' : undefined,
          }))
        }
        // A `text` cell draws no box of its own, so draw.io's `labelBackgroundColor` is the only
        // mask behind its glyphs -- and without it the wires run straight through the text. Painted
        // before the label and never tinted: a flag or a search colours the glyphs, not the mask,
        // exactly as the `rect`-kind paper box behaves.
        if (n.kind === 'text' && n.lines.length > 0 && n.labelBg !== null && n.labelBg !== undefined) {
          parts.push(React.createElement('rect', {
            key: 'bg',
            x: n.x, y: n.y, width: n.w, height: n.h,
            fill: drawioThemeColor(n.labelBg), stroke: 'none',
          }))
        }
        const labelNode = marked && !isBar ? Object.assign({}, n, { fontColor: colour }) : n
        const label = drawioLabel(labelNode, 't')
        if (label !== null) parts.push(label)
        // A transparent padded rect, so a 6px bus bar or a 16px transformer ring is comfortable
        // to hover and to click. Added after the drawn geometry so it wins the hit test inside
        // this group.
        const target = hover === null ? null : drawioHoverTarget(n, pairs)
        if (target !== null) {
          parts.push(React.createElement('rect', {
            key: 'h',
            x: n.x - DRAWIO_HIT_PAD, y: n.y - DRAWIO_HIT_PAD,
            width: n.w + DRAWIO_HIT_PAD * 2, height: n.h + DRAWIO_HIT_PAD * 2,
            fill: 'transparent', stroke: 'none', pointerEvents: 'all',
            onMouseEnter: (ev) => (target.kind === 'bus' ? hover.onBus(target.id, ev) : hover.onBranch(target.key, ev)),
            onMouseMove: hover.onMove,
            onMouseLeave: hover.onLeave,
            onClick: (ev) => {
              if (hover.onPick !== undefined) hover.onPick(target, ev)
            },
          }))
        }
        painted.push({ order: n.order === undefined ? i : n.order, el: React.createElement('g', { key: 'n' + i }, parts) })
      }
      // A stable sort, so a model with no order recorded keeps edges before vertices.
      painted.sort((a, b) => a.order - b.order)
      const children = painted.map((p) => p.el)
      // The selection/hover mark (0.7.13): outlines painted LAST, over the finished drawing, so a
      // mark reads on top of a red flag fill or a green search hit without replacing either. The
      // scene is only read; the .drawio on disk never learns any of it. With no target this whole
      // block is skipped and the tree is exactly what it was.
      const sameTarget = hovered !== null && selected !== null && (
        hovered.kind === selected.kind && (hovered.kind === 'bus'
          ? String(hovered.id).toLowerCase() === String(selected.id).toLowerCase()
          : hovered.key === selected.key))
      const markSets = []
      if (hovered !== null && !sameTarget) markSets.push({ target: hovered, selected: false })
      if (selected !== null) markSets.push({ target: selected, selected: true })
      if (markSets.length > 0) {
        const edgeById = {}
        const nodeById = {}
        for (const e of scene.edges) edgeById[e.id] = e
        for (const n of scene.nodes) nodeById[n.id] = n
        for (const set of markSets) {
          const marks = drawioSelectionMarks(scene, pairs, set.target)
          const parts = []
          const pad = DRAWIO_SELECT_PAD
          const fillOpacity = set.selected ? DRAWIO_SELECT_FILL_OPACITY : DRAWIO_HOVER_FILL_OPACITY
          for (const id of marks.edges) {
            // A filtered-out cell is not painted, so it must not be outlined either.
            if (hidden !== null && hidden[id] === true) continue
            const e = edgeById[id]
            if (e === undefined) continue
            const points = e.points.map((p) => p.x + ',' + p.y).join(' ')
            parts.push(React.createElement('polyline', {
              key: 'mh' + id, points: points, fill: 'none', stroke: DRAWIO_SELECT_STROKE,
              strokeWidth: e.strokeWidth + (set.selected ? 5 : 3),
              strokeOpacity: set.selected ? 0.3 : 0.18,
              strokeLinecap: 'round', strokeLinejoin: 'round',
            }))
            // The dashed core is what keeps a selected branch readable at `Fit`, where a 1.5px
            // line is a hair. A hovered branch gets the halo only.
            if (set.selected) {
              parts.push(React.createElement('polyline', {
                key: 'md' + id, points: points, fill: 'none', stroke: DRAWIO_SELECT_STROKE,
                strokeWidth: 2, strokeDasharray: '6 3', strokeLinecap: 'round', strokeLinejoin: 'round',
              }))
            }
          }
          for (const id of marks.nodes) {
            if (hidden !== null && hidden[id] === true) continue
            const n = nodeById[id]
            if (n === undefined) continue
            const base = {
              key: 'mn' + id,
              fill: n.kind === 'text' ? 'none' : DRAWIO_SELECT_STROKE,
              fillOpacity: n.kind === 'text' ? undefined : fillOpacity,
              stroke: DRAWIO_SELECT_STROKE,
              strokeWidth: set.selected ? 2 : 1.5,
              strokeDasharray: set.selected ? '5 3' : (n.kind === 'text' ? '3 3' : undefined),
            }
            if (n.kind === 'ellipse') {
              parts.push(React.createElement('ellipse', Object.assign({}, base, {
                cx: n.x + n.w / 2, cy: n.y + n.h / 2, rx: n.w / 2 + pad, ry: n.h / 2 + pad,
              })))
            } else {
              // A rect bus bar, a paper label box, or a `text` cell — which draws no box of its
              // own, so the outline is drawn around the box its glyphs occupy.
              parts.push(React.createElement('rect', Object.assign({}, base, {
                x: n.x - pad, y: n.y - pad, width: n.w + pad * 2, height: n.h + pad * 2,
                rx: n.kind === 'rect' && n.rounded
                  ? Math.min(n.w, n.h) * (Number.isFinite(n.arcSize) ? n.arcSize : 0.15) : 0,
              })))
            }
          }
          if (parts.length > 0) {
            children.push(React.createElement('g', {
              key: set.selected ? 'sel' : 'hov', pointerEvents: 'none',
            }, parts))
          }
        }
      }
      return React.createElement('svg', {
        viewBox: vb.x + ' ' + vb.y + ' ' + vb.w + ' ' + vb.h,
        preserveAspectRatio: 'xMidYMid meet',
        style: { width: '100%', height: '100%', display: 'block' },
      }, children)
    }

    // --- Ontology tab (1.1.1) ------------------------------------------------
    // The vocabulary and its read-only query tools as a conversation view (order 3,
    // next to Diagram). The vocabulary comes from the plugin's shipped schema asset
    // and the tool list and parameter schemas from the Host's `ontologyManifest` —
    // which builds them from the same `ipss_onto_get_*` definitions the chat agent
    // calls — so the tab cannot drift from the tools. Pure helpers first, so the guard
    // can exercise the view's data rules without a DOM.
    function ontologyConcepts(vocabulary) {
      const defs = vocabulary && vocabulary.$defs && typeof vocabulary.$defs === 'object' ? vocabulary.$defs : null
      if (defs === null) return []
      const out = []
      for (const name of Object.keys(defs)) {
        const def = defs[name]
        if (def === null || typeof def !== 'object' || def.type !== 'object') continue
        if (def.properties === null || typeof def.properties !== 'object') continue
        out.push({
          name: name,
          description: typeof def.description === 'string' ? def.description : '',
          required: Array.isArray(def.required) ? def.required : [],
          properties: def.properties,
        })
      }
      return out
    }

    function ontologyProcesses(catalog) {
      const list = catalog && Array.isArray(catalog.processes) ? catalog.processes : []
      const strings = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [])
      return list.filter((item) => item !== null && typeof item === 'object' && typeof item.id === 'string')
        .map((item) => ({
          id: item.id,
          name: typeof item.name === 'string' ? item.name : item.id,
          goal: typeof item.goal === 'string' ? item.goal : '',
          skill: typeof item.skill === 'string' ? item.skill : '',
          concepts: strings(item.concepts),
          prerequisites: strings(item.prerequisites),
          steps: (Array.isArray(item.steps) ? item.steps : [])
            .filter((step) => step !== null && typeof step === 'object')
            .map((step) => ({
              action: typeof step.action === 'string' ? step.action : '',
              via: typeof step.via === 'string' ? step.via : '',
              changesModel: step.changesModel === true,
            })),
          outputs: strings(item.outputs),
          pitfalls: strings(item.pitfalls),
        }))
    }

    function ontologyFieldType(spec) {
      if (spec === null || typeof spec !== 'object') return ''
      if (Array.isArray(spec.enum)) return 'enum: ' + spec.enum.join(' | ')
      if (typeof spec.$ref === 'string') return 'ref: ' + spec.$ref.slice(spec.$ref.lastIndexOf('/') + 1)
      if (spec.const !== undefined) return 'const: ' + String(spec.const)
      if (typeof spec.type === 'string') return spec.type
      return ''
    }

    // Form labels name the kind only: the enum's values are already in the select's own
    // options, so listing them in the label just wraps the row (1.1.1).
    function ontologyFormType(spec) {
      if (spec === null || typeof spec !== 'object') return ''
      if (Array.isArray(spec.enum)) return 'enum'
      return ontologyFieldType(spec)
    }

    // Turn the form's strings into the tool's typed arguments. `case` is never a form
    // field: the tab always queries the case it shows. Empty fields are omitted so the
    // tool's own defaults apply; a non-numeric value for a number/integer field is a
    // form error, not a query.
    function ontologyQueryArgs(parameters, fields, caseInput) {
      const properties = parameters && parameters.properties && typeof parameters.properties === 'object' ? parameters.properties : {}
      const values = fields && typeof fields === 'object' ? fields : {}
      const args = {}
      for (const key of Object.keys(properties)) {
        if (key === 'case') continue
        const spec = properties[key] && typeof properties[key] === 'object' ? properties[key] : {}
        const raw = values[key]
        if (spec.type === 'boolean') {
          if (raw === true) args[key] = true
          continue
        }
        const text = typeof raw === 'string' ? raw.trim() : ''
        if (text === '') continue
        if (spec.type === 'integer' || spec.type === 'number') {
          const num = Number(text)
          if (!Number.isFinite(num)) return { ok: false, error: key + ' must be a number' }
          args[key] = spec.type === 'integer' ? Math.trunc(num) : num
        } else {
          args[key] = text
        }
      }
      if (typeof caseInput === 'string' && caseInput !== '') args.case = caseInput
      return { ok: true, args: args }
    }

    // Entity types whose IDs are valid for one Ontology form field. The generic
    // entity queries follow their entityType select; branch and bus fields name
    // their type directly, and the sensitivity fields depend on the chosen mode.
    function ontologyIdTypes(toolName, key, fields) {
      const values = fields && typeof fields === 'object' ? fields : {}
      const selected = typeof values.entityType === 'string' ? values.entityType.trim() : ''
      if (toolName === 'ipss_onto_get_network_entity' || toolName === 'ipss_onto_get_neighborhood') {
        if (key === 'id') return selected === '' ? [] : [selected]
        if (toolName === 'ipss_onto_get_neighborhood' && key === 'outageBranchId') return ['Branch']
        return []
      }
      if (toolName === 'ipss_onto_get_voltage_context' || toolName === 'ipss_onto_get_aclf_context') {
        return key === 'id' ? ['Bus'] : []
      }
      if (toolName === 'ipss_onto_get_substation') {
        return key === 'id' ? ['Substation'] : []
      }
      if (toolName === 'ipss_onto_get_contingency_context' || toolName === 'ipss_onto_get_redispatch_context') {
        return key === 'monitoredBranchId' || key === 'outageBranchId' ? ['Branch'] : []
      }
      if (toolName === 'ipss_onto_get_sensitivity') {
        const kind = typeof values.type === 'string' ? values.type.trim().toUpperCase() : ''
        if (kind === '') return []
        if (key === 'injectId') return ['Bus', 'Generator', 'Load']
        if (key === 'monitorId') return kind === 'QVOLTAGE' ? ['Bus'] : ['Branch']
        if (key === 'outageBranchId') return kind === 'CGSF' ? ['Branch'] : []
        if (key === 'withdrawId') {
          if (kind === 'PTDF' || kind === 'CGSF') return ['Bus', 'Generator', 'Load']
        }
        return []
      }
      return []
    }

    function OntologyView(props) {
      const sessionId = props && props.sessionId
      const callRemote = props && props.callRemote
      const [caseInput, setCaseInput] = React.useState(selectedCaseInput)
      const [manifest, setManifest] = React.useState(null)
      const [manifestError, setManifestError] = React.useState(null)
      const [concept, setConcept] = React.useState('')
      const [toolName, setToolName] = React.useState('')
      const [fields, setFields] = React.useState({})
      const [running, setRunning] = React.useState(false)
      const [result, setResult] = React.useState(null)
      const [queryError, setQueryError] = React.useState(null)
      // Hide/show: each panel header carries a toggle; a hidden panel collapses to its
      // header so the other panel gets the full width. Default layout: Query open,
      // Concepts and Processes hidden (the right column shrunk to its headers). Declared
      // after every other state so the guard's index-addressed overrides keep their positions.
      const [queryOpen, setQueryOpen] = React.useState(true)
      const [conceptsOpen, setConceptsOpen] = React.useState(false)
      const [processId, setProcessId] = React.useState('')
      const [processesOpen, setProcessesOpen] = React.useState(false)
      // Searchable entity-ID picker, appended after the panel states so tests that
      // address the earlier useState slots keep their positions. `idPicker` is
      // `{ key, types }` for the one open form field (or null).
      const [idPicker, setIdPicker] = React.useState(null)
      const [idSearch, setIdSearch] = React.useState('')
      const [idResults, setIdResults] = React.useState(null)
      const [idSearching, setIdSearching] = React.useState(false)
      const [idSearchError, setIdSearchError] = React.useState(null)
      const idRequest = React.useRef(0)
      const idTimer = React.useRef(null)
      React.useEffect(() => () => {
        idRequest.current += 1
        if (idTimer.current !== null) clearTimeout(idTimer.current)
      }, [])

      const closeIdPicker = () => {
        idRequest.current += 1
        if (idTimer.current !== null) {
          clearTimeout(idTimer.current)
          idTimer.current = null
        }
        setIdPicker(null)
        setIdSearch('')
        setIdResults(null)
        setIdSearching(false)
        setIdSearchError(null)
      }

      const focusEntityIdField = (key) => {
        if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return
        setTimeout(() => {
          const field = document.getElementById('ontology-id-' + key)
          if (field && typeof field.focus === 'function') field.focus()
        }, 0)
      }

      const runEntityIdSearch = (types, text) => {
        const seq = ++idRequest.current
        setIdSearching(true)
        setIdSearchError(null)
        const input = { entityTypes: types, query: text, sessionId: sessionId }
        if (typeof caseInput === 'string' && caseInput !== '') input.case = caseInput
        callRemote('ontologyEntityIds', input).then(
          (res) => {
            if (seq !== idRequest.current) return
            setIdSearching(false)
            if (res === null || res === undefined || res.ok !== true) {
              setIdResults(null)
              setIdSearchError(String((res && res.error) || 'entity ID search unavailable'))
              return
            }
            setIdResults(res)
          },
          (err) => {
            if (seq !== idRequest.current) return
            setIdSearching(false)
            setIdResults(null)
            setIdSearchError(err && err.message ? err.message : String(err))
          },
        )
      }

      const scheduleEntityIdSearch = (types, text) => {
        idRequest.current += 1
        setIdSearching(true)
        setIdSearchError(null)
        setIdResults(null)
        if (idTimer.current !== null) clearTimeout(idTimer.current)
        idTimer.current = setTimeout(() => {
          idTimer.current = null
          runEntityIdSearch(types, text)
        }, 180)
      }

      const toggleEntityPicker = (key, types) => {
        if (idPicker !== null && idPicker.key === key) {
          closeIdPicker()
          return
        }
        if (idTimer.current !== null) {
          clearTimeout(idTimer.current)
          idTimer.current = null
        }
        const current = fields && typeof fields[key] === 'string' ? fields[key].trim() : ''
        setIdPicker({ key: key, types: types })
        setIdSearch(current)
        setIdResults(null)
        setIdSearchError(null)
        runEntityIdSearch(types, current)
      }

      React.useEffect(() => {
        let alive = true
        callRemote('ontologyManifest', { sessionId }).then(
          (res) => {
            if (!alive) return
            if (res === null || res === undefined || res.ok !== true) {
              setManifestError(String((res && res.error) || 'the ontology manifest is unavailable'))
              return
            }
            setManifest(res)
            const concepts = ontologyConcepts(res.vocabulary)
            setConcept(concepts.length > 0 ? concepts[0].name : '')
            setToolName(Array.isArray(res.tools) && res.tools.length > 0 ? res.tools[0].name : '')
          },
          (err) => { if (alive) setManifestError(err && err.message ? err.message : String(err)) },
        )
        return () => { alive = false }
      }, [])

      // Follow the case selected in the InterPSS tab (the same shared selection the Diagram
      // tab reads), and adopt a case the Host loaded from chat.
      React.useEffect(() => {
        const onSelection = (input) => { setCaseInput(input); closeIdPicker() }
        selectionListeners.add(onSelection)
        let alive = true
        callRemote('getBridgeCase', { sessionId }).then(
          (res) => {
            if (!alive || res === null || res === undefined || res.ok !== true) return
            const input = typeof res.case === 'string' ? res.case : ''
            if (input === '' || input === bridgeCaseSeen) return
            bridgeCaseSeen = input
            if (input === selectedCaseInput) return
            adoptSelectedCase(input)
            setCaseInput(input)
            closeIdPicker()
          },
          () => {},
        )
        return () => { alive = false; selectionListeners.delete(onSelection) }
      }, [])

      const concepts = manifest !== null ? ontologyConcepts(manifest.vocabulary) : []
      const current = concepts.find((item) => item.name === concept) || null
      const tools = manifest !== null && Array.isArray(manifest.tools) ? manifest.tools : []
      const currentTool = tools.find((item) => item.name === toolName) || null
      const parameters = currentTool !== null && currentTool.parameters && typeof currentTool.parameters === 'object' ? currentTool.parameters : {}
      const properties = parameters.properties && typeof parameters.properties === 'object' ? parameters.properties : {}
      const required = Array.isArray(parameters.required) ? parameters.required : []
      const formKeys = Object.keys(properties).filter((key) => key !== 'case')

      const updateField = (key, value) => {
        setFields((prev) => Object.assign({}, prev, { [key]: value }))
        closeIdPicker()
      }
      const pickTool = (name) => {
        setToolName(name)
        setFields({})
        setResult(null)
        setQueryError(null)
        closeIdPicker()
      }
      const run = () => {
        if (currentTool === null) return
        const built = ontologyQueryArgs(currentTool.parameters, fields, caseInput)
        if (built.ok !== true) { setQueryError(built.error); return }
        setRunning(true)
        setQueryError(null)
        setResult(null)
        callRemote('runOntologyQuery', { tool: currentTool.name, args: built.args, sessionId }).then(
          (value) => { setRunning(false); setResult(value) },
          (err) => { setRunning(false); setQueryError(err && err.message ? err.message : String(err)) },
        )
      }

      const caseRow = React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' } },
        React.createElement('span', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: '13px' } }, 'Simu Case'),
        React.createElement('span', { style: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: '12px' } },
          caseInput === '' ? '(none selected)' : caseInput),
        caseInput === ''
          ? React.createElement('span', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: '12px' } },
            'Select a case in the InterPSS tab and this view follows it.')
          : null,
      )

      const sectionStyle = {
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '8px',
        padding: '12px',
        background: 'var(--dsw-alias-bg-layer-1)',
        minWidth: 0,
      }
      const smallBtn = { ...btn, height: '28px', padding: '0 10px', fontSize: '12px' }
      const panelToggleStyle = { ...btn, height: '24px', padding: '0 8px', fontSize: '11px', lineHeight: '1' }
      const panelHeader = (title, open, toggle, label) => React.createElement('div', {
        style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', marginBottom: open ? '8px' : 0 },
      },
        React.createElement('div', { style: { fontSize: '13px', fontWeight: 600 } }, title),
        React.createElement('button', {
          onClick: toggle,
          title: (open ? 'Hide ' : 'Show ') + label + ' panel',
          'aria-label': (open ? 'Hide ' : 'Show ') + label + ' panel',
          style: panelToggleStyle,
        }, open ? '\u25C0' : '\u25B6'))
      const inputStyle = {
        padding: '0 8px',
        borderRadius: '6px',
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        height: '30px',
        boxSizing: 'border-box',
        width: '100%',
        fontSize: '12px',
      }

      const header = manifestError !== null
        ? React.createElement('div', { style: { color: 'var(--dsw-alias-state-error-primary)', fontSize: '12px' } }, manifestError)
        : manifest === null
          ? React.createElement('div', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: '12px' } }, 'Loading ontology…')
          : React.createElement('div', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: '12px' } },
            'InterPSS ontology \u00b7 Vocabulary v' + String(manifest.vocabularyVersion) +
            ' \u00b7 Contract v' + String(manifest.contractVersion))

      // Concepts: the list on the left, the selected concept's fields and units on the right.
      const conceptButtons = React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } },
        concepts.map((item) => React.createElement('button', {
          key: item.name,
          onClick: () => setConcept(item.name),
          style: {
            ...smallBtn,
            borderColor: item.name === concept ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l1)',
            fontWeight: item.name === concept ? 600 : 400,
          },
        }, item.name)))

      const fieldRows = current === null ? [] : Object.keys(current.properties).map((key) => {
        const spec = current.properties[key] && typeof current.properties[key] === 'object' ? current.properties[key] : {}
        return React.createElement('tr', { key: key },
          React.createElement('td', { style: { padding: '4px 8px 4px 0', verticalAlign: 'top', whiteSpace: 'nowrap', fontFamily: 'ui-monospace, Menlo, monospace' } },
            key + (current.required.indexOf(key) >= 0 ? ' *' : '')),
          React.createElement('td', { style: { padding: '4px 8px 4px 0', verticalAlign: 'top', whiteSpace: 'nowrap', color: 'var(--dsw-alias-label-secondary)' } },
            ontologyFieldType(spec)),
          React.createElement('td', { style: { padding: '4px 0', verticalAlign: 'top', color: 'var(--dsw-alias-label-secondary)' } },
            typeof spec.description === 'string' ? spec.description : ''))
      })

      const conceptPanel = React.createElement('div', { style: { ...sectionStyle, flex: '0 0 auto' } },
        panelHeader('Concepts', conceptsOpen, () => setConceptsOpen(!conceptsOpen), 'Concepts'),
        conceptsOpen
          ? React.createElement(React.Fragment, null,
            conceptButtons,
            current !== null
              ? React.createElement('div', { style: { marginTop: '12px' } },
                React.createElement('div', { style: { fontSize: '12px', fontWeight: 600, marginBottom: '4px', fontFamily: 'ui-monospace, Menlo, monospace' } }, current.name),
                current.description !== '' ? React.createElement('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)', marginBottom: '6px' } }, current.description) : null,
                React.createElement('table', { style: { borderCollapse: 'collapse', fontSize: '12px', width: '100%' } },
                  React.createElement('thead', null, React.createElement('tr', null,
                    ['Field', 'Type', 'Meaning'].map((label) => React.createElement('th', {
                      key: label,
                      style: { textAlign: 'left', padding: '4px 8px 4px 0', color: 'var(--dsw-alias-label-secondary)', fontWeight: 500, borderBottom: '1px solid var(--dsw-alias-border-l1)' },
                    }, label)))),
                  React.createElement('tbody', null, fieldRows)))
              : null)
          : null)

      const entityIdPanel = (key, idTypes) => {
        const items = idResults !== null && Array.isArray(idResults.items) ? idResults.items : []
        const matchCount = idResults !== null && typeof idResults.matchCount === 'number'
          ? idResults.matchCount : items.length
        const kind = idTypes.join(' / ')
        const status = idSearching
          ? 'Searching…'
          : idSearchError !== null
            ? ''
            : idResults === null
              ? 'Loading…'
              : items.length === 0
                ? 'No matching ' + kind + ' IDs'
                : 'Showing ' + items.length + (matchCount > items.length ? ' of ' + matchCount : '') +
                  ' ' + kind + (items.length === 1 ? ' match' : ' matches')
        const list = items.length === 0
          ? null
          : React.createElement('div', {
            style: { display: 'flex', flexDirection: 'column', maxHeight: '200px', overflowY: 'auto' },
          }, items.map((item) => React.createElement('button', {
            key: item.entityType + ':' + item.id,
            type: 'button',
            onClick: () => { updateField(key, item.id); focusEntityIdField(key) },
            title: 'Use ' + item.id,
            style: {
              display: 'flex', alignItems: 'baseline', gap: '8px', padding: '5px 6px',
              textAlign: 'left', border: 'none',
              borderBottom: '1px solid var(--dsw-alias-border-l1)',
              background: 'transparent', color: 'var(--dsw-alias-label-primary)',
              cursor: 'pointer', fontSize: '12px',
            },
          },
          React.createElement('span', { style: { ...mono, fontSize: '12px' } }, item.id),
          idTypes.length > 1
            ? React.createElement('span', {
              style: {
                fontSize: '10px', color: 'var(--dsw-alias-label-secondary)',
                border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '4px',
                padding: '0 4px', whiteSpace: 'nowrap',
              },
            }, item.entityType)
            : null,
          item.detail
            ? React.createElement('span', {
              style: {
                minWidth: 0, fontSize: '11px', color: 'var(--dsw-alias-label-secondary)',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              },
            }, item.detail)
            : null)))
        return React.createElement('div', {
          id: 'ontology-id-panel-' + key,
          role: 'region',
          'aria-label': 'Search ' + kind + ' IDs',
          style: {
            display: 'flex', flexDirection: 'column', gap: '6px', padding: '8px',
            border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '6px',
            background: 'var(--dsw-alias-bg-layer-2)', minWidth: 0,
          },
        },
        React.createElement('input', {
          type: 'search',
          value: idSearch,
          placeholder: 'Search ' + kind + ' IDs…',
          'aria-label': 'Search ' + kind + ' IDs',
          autoFocus: true,
          onChange: (e) => { setIdSearch(e.target.value); scheduleEntityIdSearch(idTypes, e.target.value) },
          onKeyDown: (e) => { if (e.key === 'Escape') { e.preventDefault(); closeIdPicker(); focusEntityIdField(key) } },
          style: { ...inputStyle, height: '28px' },
        }),
        status !== ''
          ? React.createElement('div', {
            style: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' },
          }, status)
          : null,
        idSearchError !== null
          ? React.createElement('div', {
            style: { fontSize: '11px', color: 'var(--dsw-alias-state-error-primary)' },
          }, idSearchError)
          : null,
        list)
      }

      const inputFor = (key, spec) => {
        const value = Object.prototype.hasOwnProperty.call(fields, key) ? fields[key] : ''
        if (Array.isArray(spec.enum)) {
          return React.createElement('select', {
            value: typeof value === 'string' ? value : '',
            onChange: (e) => updateField(key, e.target.value),
            'aria-label': key,
            style: inputStyle,
          }, [React.createElement('option', { key: '', value: '' }, required.indexOf(key) >= 0 ? '(select)' : '(default)')].concat(
            spec.enum.map((option) => React.createElement('option', { key: String(option), value: String(option) }, String(option)))))
        }
        if (spec.type === 'boolean') {
          return React.createElement('input', {
            type: 'checkbox',
            checked: value === true,
            onChange: (e) => updateField(key, e.target.checked === true),
            'aria-label': key,
            style: { justifySelf: 'start', alignSelf: 'center', margin: 0, width: 'auto', height: 'auto' },
          })
        }
        const idTypes = ontologyIdTypes(toolName, key, fields)
        const open = idPicker !== null && idPicker.key === key
        const textInput = React.createElement('input', {
          id: 'ontology-id-' + key,
          type: 'text',
          value: typeof value === 'string' ? value : '',
          'aria-label': key,
          placeholder: typeof spec.description === 'string' ? spec.description.slice(0, 70) : '',
          title: typeof spec.description === 'string' ? spec.description : '',
          onChange: (e) => updateField(key, e.target.value),
          style: idTypes.length === 0 ? inputStyle : {
            ...inputStyle, flex: '1 1 auto', minWidth: 0,
            borderTopRightRadius: 0, borderBottomRightRadius: 0, borderRight: 'none',
          },
        })
        if (idTypes.length === 0) return textInput
        const searchLabel = 'Search ' + idTypes.join(' / ') + ' IDs'
        return React.createElement('div', {
          style: { display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0 },
        },
        React.createElement('div', { style: { display: 'flex', alignItems: 'stretch' } },
          textInput,
          React.createElement('button', {
            type: 'button',
            onClick: () => toggleEntityPicker(key, idTypes),
            title: open ? 'Close entity ID search' : searchLabel,
            'aria-label': open ? 'Close entity ID search' : searchLabel,
            'aria-expanded': open,
            'aria-controls': open ? 'ontology-id-panel-' + key : undefined,
            style: {
              ...btn, height: '30px', width: '32px', padding: 0, flex: '0 0 auto',
              borderTopLeftRadius: 0, borderBottomLeftRadius: 0, borderLeft: 'none',
            },
          }, searchIcon)),
        open ? entityIdPanel(key, idTypes) : null)
      }

      const formRows = formKeys.map((key) => {
        const spec = properties[key] && typeof properties[key] === 'object' ? properties[key] : {}
        return React.createElement('div', { key: key, role: 'group', 'aria-label': key, style: { display: 'grid', gridTemplateColumns: '150px 1fr', alignItems: 'start', gap: '8px' } },
          React.createElement('span', { style: { fontSize: '12px', lineHeight: '30px' } },
            key + (required.indexOf(key) >= 0 ? ' *' : '') +
            (ontologyFormType(spec) !== '' ? ' \u00b7 ' + ontologyFormType(spec) : '')),
          inputFor(key, spec))
      })

      const queryPanel = React.createElement('div', { style: { ...sectionStyle, flex: queryOpen ? '1 1 340px' : '0 0 auto' } },
        panelHeader('Query', queryOpen, () => setQueryOpen(!queryOpen), 'Query'),
        !queryOpen
          ? null
          : tools.length === 0
          ? React.createElement('div', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: '12px' } }, 'No read-only ontology query tools are registered.')
          : React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
            React.createElement('select', {
              value: toolName,
              onChange: (e) => pickTool(e.target.value),
              'aria-label': 'Ontology query',
              style: inputStyle,
            }, tools.map((item) => React.createElement('option', { key: item.name, value: item.name }, item.title + '  (' + item.name + ')'))),
            currentTool !== null ? React.createElement('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, currentTool.description) : null,
            ...formRows,
            React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } },
              React.createElement('button', { onClick: run, disabled: running || currentTool === null, style: { ...btn, height: '30px', padding: '0 14px' } },
                running ? 'Running…' : 'Run query'),
              React.createElement('span', { style: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' } },
                'Read-only \u00b7 runs on the case above')),
            queryError !== null
              ? React.createElement('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-state-error-primary)' } }, queryError)
              : null,
            result !== null
              ? React.createElement('pre', { style: { ...mono, fontSize: '11px', padding: '10px', background: 'var(--dsw-alias-bg-layer-2)', borderRadius: '6px', maxHeight: '360px', overflowY: 'auto', margin: 0 } },
                JSON.stringify(result, null, 2))
              : null))

      // Processes: a descriptive catalog. Selecting a concept or a query tool only
      // navigates the panels above; nothing here runs a step.
      const processes = manifest !== null ? ontologyProcesses(manifest.processes) : []
      const currentProcess = processes.find((item) => item.id === processId) || processes[0] || null
      const muted = { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' }
      const processList = (label, items) => items.length === 0 ? null : React.createElement('div', { style: { marginTop: '8px' } },
        React.createElement('div', { style: { fontSize: '12px', fontWeight: 600 } }, label),
        React.createElement('ul', { style: { ...muted, margin: '4px 0 0', paddingLeft: '18px' } },
          items.map((item, index) => React.createElement('li', { key: index }, item))))
      const processPanel = currentProcess === null ? null : React.createElement('div', { style: sectionStyle },
        panelHeader('Processes', processesOpen, () => setProcessesOpen(!processesOpen), 'Processes'),
        !processesOpen ? null : React.createElement(React.Fragment, null,
          React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } },
            processes.map((item) => React.createElement('button', {
              key: item.id,
              onClick: () => setProcessId(item.id),
              style: {
                ...smallBtn,
                borderColor: item.id === currentProcess.id ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l1)',
                fontWeight: item.id === currentProcess.id ? 600 : 400,
              },
            }, item.name))),
          React.createElement('div', { style: { marginTop: '12px' } },
            React.createElement('div', { style: { fontSize: '12px', fontWeight: 600, marginBottom: '4px' } },
              currentProcess.name + (currentProcess.skill !== '' ? ' \u00b7 ' + currentProcess.skill : '')),
            React.createElement('div', { style: muted }, currentProcess.goal),
            processList('Prerequisites', currentProcess.prerequisites),
            React.createElement('div', { style: { fontSize: '12px', fontWeight: 600, marginTop: '8px' } }, 'Steps'),
            React.createElement('ol', { style: { fontSize: '12px', margin: '4px 0 0', paddingLeft: '18px' } },
              currentProcess.steps.map((step, index) => {
                const queryTool = tools.find((item) => item.name === step.via)
                return React.createElement('li', { key: index, style: { marginBottom: '4px' } },
                  step.action + ' ',
                  queryTool !== undefined
                    ? React.createElement('button', {
                      onClick: () => { pickTool(queryTool.name); setQueryOpen(true) },
                      title: 'Open this query',
                      style: { ...panelToggleStyle, fontFamily: 'ui-monospace, Menlo, monospace' },
                    }, step.via)
                    : React.createElement('code', { style: { fontFamily: 'ui-monospace, Menlo, monospace' } }, step.via),
                  React.createElement('span', { style: muted }, step.changesModel ? ' \u00b7 changes the model' : ' \u00b7 leaves the model unchanged'))
              })),
            processList('Outputs', currentProcess.outputs),
            processList('Pitfalls', currentProcess.pitfalls),
            currentProcess.concepts.length === 0 ? null : React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', marginTop: '8px' } },
              React.createElement('span', { style: { fontSize: '12px', fontWeight: 600 } }, 'Concepts'),
              currentProcess.concepts.map((name) => React.createElement('button', {
                key: name,
                onClick: () => { setConcept(name); setConceptsOpen(true) },
                style: panelToggleStyle,
              }, name))))))

      // Two columns: the left column stacks Concepts above Processes and Query sits on the
      // right, so the process catalog stays visible beside a long query result instead of
      // being pushed below the whole row. When both stack panels are hidden the column
      // shrinks to its headers, and Query takes the rest of the width.
      const rightOpen = conceptsOpen || processesOpen
      return React.createElement('div', { style: { padding: '20px', display: 'flex', flexDirection: 'column', gap: '10px', overflowY: 'auto' } },
        caseRow,
        header,
        React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'flex-start' } },
          React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px', flex: rightOpen ? '1 1 340px' : '0 0 auto', minWidth: 0 } },
            conceptPanel,
            processPanel),
          queryPanel))
    }

    function InterPssView(props) {
      const sessionId = props && props.sessionId
      const callRemote = props && props.callRemote
      const [activated, setActivated] = React.useState(null)
      React.useEffect(() => {
        let alive = true
        callRemote('isActivated', { sessionId }).then(
          (res) => { if (alive) setActivated(!!(res && res.activated)) },
          () => { if (alive) setActivated(false) },
        )
        return () => { alive = false }
      }, [])

      React.useEffect(() => {
        const initialMode = lastSelection.mode
        let input = ''
        if (initialMode === 'custom') {
          input = lastSelection.customInput.trim()
        } else {
          const p = PRESETS[Number(initialMode)]
          input = p ? p.input : ''
        }
        onCaseChanged(input)
      }, [])

      // Mirror the case the Host holds into the picker. A chat call to
      // interpss_case_load (or any tool that loads one) switches the model, and the tab
      // must not keep showing another case as "the current simulation case". Polled
      // because the Host cannot push into this view; `getBridgeCase` answers from the
      // Host's mirror, so it never starts the JVM and costs nothing.
      React.useEffect(() => {
        let alive = true
        // Switching between the Chat view and this tab unmounts and remounts the view,
        // which drops `caseLoaded`/`caseLoadedInfo`. The first answer therefore always
        // restores the confirmation when the picker already points at the loaded case —
        // otherwise the "✓ Loaded: …" line would vanish every time the user comes back.
        let first = true
        const sync = () => {
          callRemote('getBridgeCase', { sessionId }).then(
            (res) => {
              if (!alive || res === null || res === undefined || res.ok !== true) return
              const input = typeof res.case === 'string' ? res.case : ''
              if (input === '') return
              if (first) {
                first = false
                if (input === selectionInput()) {
                  bridgeCaseSeen = input
                  showLoaded(input, res)
                  return
                }
                // A different case: follow it only when this view has not already shown
                // it, so a deliberate pick the user has not loaded yet survives a switch.
                if (input === bridgeCaseSeen) return
                bridgeCaseSeen = input
                adoptBridgeCase(input, res)
                return
              }
              if (input === bridgeCaseSeen) return
              bridgeCaseSeen = input
              if (input === selectionInput()) {
                // Same case, but a Host load may still have published fresh counts: show
                // the confirmation rather than leaving the picker silent.
                showLoaded(input, res)
                return
              }
              adoptBridgeCase(input, res)
            },
            () => {},
          )
        }
        sync()
        const timer = setInterval(sync, 4000)
        const onFocus = () => sync()
        window.addEventListener('focus', onFocus)
        return () => {
          alive = false
          clearInterval(timer)
          window.removeEventListener('focus', onFocus)
        }
      }, [])

      // The case the picker currently points at, read from the module-level selection
      // so the effect's closure never sees stale component state.
      function selectionInput() {
        if (lastSelection.mode === 'custom') return lastSelection.customInput.trim()
        const p = PRESETS[Number(lastSelection.mode)]
        return p ? p.input : ''
      }

      // Show a Host-loaded case: select its preset when one matches, otherwise the
      // custom-path row, and let onCaseChanged record the selection Host-side (which is
      // also what makes the next no-argument tool call resolve to this case).
      function adoptBridgeCase(input, info) {
        const selection = bridgeCaseSelection(input)
        lastSelection.mode = selection.mode
        lastSelection.customInput = selection.customInput === '' ? lastSelection.customInput : selection.customInput
        lastSelection.customFormat = selection.customFormat
        setMode(selection.mode)
        setCustomFormat(selection.customFormat)
        if (selection.mode === 'custom') setCustomInput(input)
        onCaseChanged(input)
        showLoaded(input, info)
      }

      // The tab's own Load button prints "✓ Loaded: N buses, M branches" and fills the
      // network-info panel. A load driven from chat must look the same, so mirror both
      // here — after onCaseChanged(), which clears these states.
      function showLoaded(input, info) {
        // A freshly loaded model is unsolved; a stored-result preview selected before
        // the load (or returned by an in-flight lookup) must not stay on screen as if
        // it described this model.
        discardRunStateForFreshLoad()
        const counts = info === null || info === undefined ? {} : info
        setCaseLoading(false)
        setCaseLoadError(null)
        setCaseLoaded(true)
        setCaseLoadedInfo((counts.busCount != null ? counts.busCount : '?') + ' buses, ' +
          (counts.branchCount != null ? counts.branchCount : '?') + ' branches')
        callRemote('getNetworkInfo', { sessionId }).then(
          (res) => { if (res && res.ok && res.networkInfo) setCaseNetworkInfo(res.networkInfo) },
          () => {},
        )
      }

      const [mode, setMode] = React.useState(lastSelection.mode)
      const [customFormat, setCustomFormat] = React.useState(lastSelection.customFormat)
      const [customInput, setCustomInput] = React.useState(lastSelection.customInput)
      const [running, setRunning] = React.useState(false)
      const [result, setResult] = React.useState(null)
      const [showRaw, setShowRaw] = React.useState(false)
      const [cases, setCases] = React.useState(null)
      const [pickerOpen, setPickerOpen] = React.useState(false)
      const [loadingCases, setLoadingCases] = React.useState(false)
      const [csvSel, setCsvSel] = React.useState(null)
      // Sort of the open result table; the Contingency table opens worst-loading-first,
      // the DF tables open in file order. The Host applies it, so it survives paging.
      const [csvSort, setCsvSort] = React.useState({ column: null, desc: false })
      const [csvHeader, setCsvHeader] = React.useState(null)
      const [csvRows, setCsvRows] = React.useState([])
      const [csvTotal, setCsvTotal] = React.useState(0)
      const [csvHasMore, setCsvHasMore] = React.useState(false)
      const [csvLoading, setCsvLoading] = React.useState(false)
      const [csvLoadingMore, setCsvLoadingMore] = React.useState(false)
      const [csvError, setCsvError] = React.useState(null)
      const [selectedBus, setSelectedBus] = React.useState(null)
      const [connOpen, setConnOpen] = React.useState(false)
      const [connResult, setConnResult] = React.useState(null)
      const [connLoading, setConnLoading] = React.useState(false)
      const [connView, setConnView] = React.useState('diagram')
      const [diagramTip, setDiagramTip] = React.useState(null)
      const [ctxMenu, setCtxMenu] = React.useState(null)
      const [optOpen, setOptOpen] = React.useState(false)
      const [optTab, setOptTab] = React.useState('main')
      const [optLoading, setOptLoading] = React.useState(false)
      const [optConfig, setOptConfig] = React.useState(null)
      const [optForm, setOptForm] = React.useState(null)
      const [optSaving, setOptSaving] = React.useState(false)
      const [optError, setOptError] = React.useState(null)
      const [optValidationError, setOptValidationError] = React.useState(null)
      const [optSaved, setOptSaved] = React.useState(false)
      const [reportOpen, setReportOpen] = React.useState(false)
      const [reportLoading, setReportLoading] = React.useState(false)
      const [reportError, setReportError] = React.useState(null)
      const [reportMarkdown, setReportMarkdown] = React.useState(null)
      const [reportName, setReportName] = React.useState(null)
      const [reportType, setReportType] = React.useState('nerc')
      const [reportView, setReportView] = React.useState('rendered')
      const [reportAvailable, setReportAvailable] = React.useState(false)
      const [caseLoaded, setCaseLoaded] = React.useState(false)
      const [caseLoading, setCaseLoading] = React.useState(false)
      const [caseLoadError, setCaseLoadError] = React.useState(null)
      const [caseLoadedInfo, setCaseLoadedInfo] = React.useState(null)
      const [caseNetworkInfo, setCaseNetworkInfo] = React.useState(null)
      const [caRunning, setCaRunning] = React.useState(false)
      const [caError, setCaError] = React.useState(null)
      const [caResult, setCaResult] = React.useState(null)
      // The CA run's captured JVM stdout/stderr, with its own Show/Hide CA Log control.
      const [caShowRaw, setCaShowRaw] = React.useState(false)
      const [caOpen, setCaOpen] = React.useState(false)
      const [caLoading, setCaLoading] = React.useState(false)
      const [caForm, setCaForm] = React.useState(null)
      // The advanced solver panel's open state. Kept across dialog opens (a user who wants the
      // knobs usually wants them again), and it only edits fields already in `caForm`.
      const [caAdvanced, setCaAdvanced] = React.useState(false)
      const [caFiles, setCaFiles] = React.useState(null)
      const [caFilesLoading, setCaFilesLoading] = React.useState(false)
      const [caPicker, setCaPicker] = React.useState(null)
      const [caSaving, setCaSaving] = React.useState(false)
      const [caDialogError, setCaDialogError] = React.useState(null)
      const [caWarning, setCaWarning] = React.useState(null)
      const [caCase, setCaCase] = React.useState(null)
      const [infoTab, setInfoTab] = React.useState('network')

      const isCustom = mode === 'custom'

      function clearResults() {
        setResult(null)
        setShowRaw(false)
        setCsvSel(null)
        setCsvHeader(null)
        setCsvRows([])
        setCsvTotal(0)
        setCsvHasMore(false)
        setCsvLoading(false)
        setCsvLoadingMore(false)
        setCsvError(null)
        setSelectedBus(null)
        setConnOpen(false)
        setConnResult(null)
        reportSeq++
        setReportAvailable(false)
        setReportOpen(false)
        setReportError(null)
        setReportMarkdown(null)
        setReportName(null)
        setReportView('rendered')
      }

      // Explicitly loading a model (tab Load or a Chat/CLI bridge load) starts a fresh,
      // unsolved run. Invalidate pending result lookups/runs and clear their presentation.
      // Selection-only previews still come from onCaseChanged's checkResult lookup.
      function discardRunStateForFreshLoad() {
        ++checkSeq
        ++aclfRunSeq
        ++caRunSeq
        clearResults()
        setCaRunning(false)
        setCaError(null)
        setCaResult(null)
        setCaShowRaw(false)
        setInfoTab('network')
      }

      function onCaseChanged(input) {
        const seq = ++checkSeq
        ++aclfRunSeq
        ++caRunSeq
        // This tab owns the current case; the Diagram tab reads the shared value when it
        // mounts, so selecting a case here is what decides what that tab draws.
        publishSelection(input)
        clearResults()
        setCaseLoaded(false)
        setCaseLoadError(null)
        setCaseLoadedInfo(null)
        setCaseNetworkInfo(null)
        setCaRunning(false)
        setCaError(null)
        setCaResult(null)
        setCaShowRaw(false)
        setInfoTab('network')
        if (input === '') return
        callRemote('checkResult', { input, sessionId }).then(
          (res) => {
            if (seq !== checkSeq) return
            if (res && res.ok && res.exists && res.converged) {
              setResult({
                ok: true,
                loaded: true,
                net: null,
                networkInfo: null,
                input: input,
                resultDir: res.resultDir,
                files: res.files,
              })
            }
          },
          () => {},
        )
        callRemote('checkResultFiles', { input, sessionId }).then(
          (res) => { if (seq !== checkSeq) return; setReportAvailable(!!(res && res.ok && res.available)) },
          () => {},
        )
      }

      function resolveCase() {
        if (isCustom) {
          const input = customInput.trim()
          const slash = input.lastIndexOf('/')
          const base = slash >= 0 ? input.slice(slash + 1) : input
          const displayName = caseStem(base)
          return { format: customFormat, input: input, displayName: displayName }
        }
        const p = PRESETS[Number(mode)]
        if (p === undefined) return null
        return { format: p.format, input: p.input, displayName: p.label }
      }

      function load() {
        const c = resolveCase()
        if (c === null || c.input === '') return
        discardRunStateForFreshLoad()
        setCaseLoading(true)
        setCaseLoaded(false)
        setCaseLoadError(null)
        setCaseLoadedInfo(null)
        setCaseNetworkInfo(null)
        callRemote('loadCase', { format: c.format, input: c.input, sessionId }).then(
          (res) => {
            setCaseLoading(false)
            if (res && res.ok) {
              setCaseLoaded(true)
              setCaseLoadError(null)
              setCaseLoadedInfo((res.busCount != null ? res.busCount : '?') + ' buses, ' + (res.branchCount != null ? res.branchCount : '?') + ' branches')
              callRemote('getNetworkInfo', { sessionId }).then(
                (r2) => { if (r2 && r2.ok && r2.networkInfo) setCaseNetworkInfo(r2.networkInfo) },
                () => {},
              )
            } else {
              setCaseLoaded(false)
              setCaseLoadError(res && res.error ? res.error : 'failed to load case')
            }
          },
          (err) => { setCaseLoading(false); setCaseLoaded(false); setCaseLoadError(String(err && err.message ? err.message : err)) },
        )
      }

      function run() {
        const c = resolveCase()
        if (c === null || c.input === '') return
        const seq = ++aclfRunSeq
        setRunning(true)
        clearResults()
        callRemote('runAclf', { format: c.format, input: c.input, sessionId }).then(
          (res) => {
            if (seq !== aclfRunSeq) return
            setRunning(false)
            setResult(res)
            if (res && res.ok && res.exitCode === 0) {
              if (res.networkInfo) setCaseNetworkInfo(res.networkInfo)
              callRemote('checkResultFiles', { input: c.input, sessionId }).then(
                (r2) => { setReportAvailable(!!(r2 && r2.ok && r2.available)) },
                () => {},
              )
            } else {
              setReportAvailable(false)
            }
          },
          (err) => {
            if (seq !== aclfRunSeq) return
            setRunning(false)
            setResult({ ok: false, error: String(err && err.message ? err.message : err) })
            setReportAvailable(false)
          },
        )
      }

      // Run CA against an explicit case/configuration. `config` is null when the
      // host should use the case ca_run.json (or the discovered defaults).
      function runCaWith(c, config) {
        const seq = ++caRunSeq
        setCaRunning(true)
        setCaError(null)
        setCaResult(null)
        setCaShowRaw(false)
        const payload = { format: c.format, input: c.input, sessionId }
        if (config !== null && config !== undefined) payload.config = config
        callRemote('runCa', payload).then(
          (res) => {
            if (seq !== caRunSeq) return
            setCaRunning(false)
            if (res && res.ok) {
              setCaError(null)
              setCaResult({ resultDir: res.resultDir, contingencyFile: res.contingencyFile, caSummary: res.caSummary || null, net: res.net || null, stdout: res.stdout || '', stderr: res.stderr || '' })
              if (res.caSummary) setInfoTab('ca')
            } else {
              setCaError(res && res.error ? res.error : 'contingency analysis failed')
            }
          },
          (err) => {
            if (seq !== caRunSeq) return
            setCaRunning(false)
            setCaError(String(err && err.message ? err.message : err))
          },
        )
      }

      // --- Run Contingency Analysis dialog -----------------------------------
      // The CA button opens this dialog; OK saves the five-key config/ca_run.json in
      // the case folder and runs CA with it. Cancel writes nothing.

      function caCountFor(file, kind) {
        if (file === null || file === undefined) return null
        return kind === 'contingency' ? file.contingencyCount : file.monitoredCount
      }

      function caFileEntry(form, kind) {
        const rel = kind === 'contingency' ? form.contingencyFile : form.monitoredBranchFile
        const mode = kind === 'contingency' ? form.contingencyMode : form.monitorMode
        if (mode !== 'custom' || rel === null || caFiles === null) return null
        return caFiles.find((f) => f.path === rel) || null
      }

      function caBasename(rel) {
        if (typeof rel !== 'string') return ''
        const slash = rel.lastIndexOf('/')
        return slash >= 0 ? rel.slice(slash + 1) : rel
      }

      // The green line under a radio group, or the red error when the chosen
      // file does not carry that section's shape.
      function caMessage(kind) {
        if (caForm === null) return null
        const mode = kind === 'contingency' ? caForm.contingencyMode : caForm.monitorMode
        if (mode !== 'custom') return null
        const rel = kind === 'contingency' ? caForm.contingencyFile : caForm.monitoredBranchFile
        if (rel === null) {
          return { kind: 'hint', text: 'No file selected — click the search icon' }
        }
        // The folder listing arrives with (or just after) the config; until then
        // neither an error nor a count is known.
        if (caFiles === null) {
          return { kind: 'checking', text: 'Checking the case folder…' }
        }
        const entry = caFileEntry(caForm, kind)
        if (entry === null) {
          return { kind: 'error', text: caBasename(rel) + ' is not in the case folder' }
        }
        if (entry.error) {
          return { kind: 'error', text: caBasename(rel) + ': ' + entry.error }
        }
        const count = caCountFor(entry, kind)
        if (count === null) {
          return {
            kind: 'error',
            text: caBasename(rel) + (kind === 'contingency'
              ? ' is not a contingency file (no "contingencies" array)'
              : ' is not a monitored-branch file (no "monitored_branches" array)'),
          }
        }
        return {
          kind: 'ok',
          text: kind === 'contingency'
            ? 'User-defined contingencies: ' + count + ' (' + caBasename(rel) + ')'
            : 'Monitored branches: ' + count + ' (' + caBasename(rel) + ')',
        }
      }

      // Only the picked custom sections must be valid before OK runs.
      function caFormError() {
        if (caForm === null) return 'the run configuration is still loading'
        const threshold = Number(caForm.overloadThreshold)
        if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 1000) {
          return 'over loading threshold must be a percentage between 0 and 1000'
        }
        const kinds = ['contingency', 'monitored']
        for (const kind of kinds) {
          const mode = kind === 'contingency' ? caForm.contingencyMode : caForm.monitorMode
          if (mode !== 'custom') continue
          const message = caMessage(kind)
          if (message === null) continue
          if (message.kind === 'checking') return message.text
          if (message.kind === 'hint') return 'select a file for the ' + (kind === 'contingency' ? 'user-defined contingency' : 'monitored branches')
          if (message.kind === 'error') return message.text
        }
        // The solver panel is part of the run: an unparsable cutoff or an unknown enum value is
        // reported here rather than being silently defaulted by the Host.
        return caSolverError(caForm)
      }

      function loadCaFiles(c) {
        const target = c === undefined ? caCase : c
        if (target === null || target === undefined) return
        setCaFilesLoading(true)
        callRemote('listCaFiles', { input: target.input, sessionId }).then(
          (res) => { setCaFilesLoading(false); setCaFiles(res && res.ok ? res.files : []) },
          () => { setCaFilesLoading(false); setCaFiles([]) },
        )
      }

      function openCaDialog() {
        if (caOpen) {
          setCaOpen(false)
          return
        }
        const c = resolveCase()
        if (c === null || c.input === '') return
        setCaCase(c)
        setCaOpen(true)
        setCaPicker(null)
        setCaDialogError(null)
        setCaWarning(null)
        setCaForm(null)
        setCaLoading(true)
        setCaFiles(null)
        callRemote('getCaOptions', { input: c.input, sessionId }).then(
          (res) => {
            setCaLoading(false)
            if (res && res.ok && res.config) {
              // The solver knobs come from the same answer as the file selections; a Host that
              // does not know a key (an older plugin) leaves the table's default in place.
              const solver = {}
              for (const field of CA_SOLVER_FIELDS) solver[field.key] = caSolverFieldValue(field, res.config)
              setCaForm({
                ...solver,
                contingencyMode: res.config.contingencyMode === 'custom' ? 'custom' : 'all',
                contingencyFile: res.config.contingencyFile || null,
                monitorMode: res.config.monitorMode === 'custom' ? 'custom' : 'all',
                monitoredBranchFile: res.config.monitoredBranchFile || null,
                // The over loading threshold the dialog shows; kept as typed so the input
                // behaves normally, validated and coerced on OK.
                overloadThreshold: typeof res.config.overloadThreshold === 'number'
                  ? String(res.config.overloadThreshold)
                  : '90',
              })
              setCaWarning(res.warning || null)
            } else {
              setCaDialogError(res && res.error ? res.error : 'failed to load the run configuration')
            }
          },
          (err) => { setCaLoading(false); setCaDialogError(String(err && err.message ? err.message : err)) },
        )
        loadCaFiles(c)
      }

      function setCaThreshold(value) {
        if (caForm === null) return
        setCaDialogError(null)
        setCaForm({ ...caForm, overloadThreshold: value })
      }

      // One advanced solver field, rendered by its kind: a checkbox, a select of the Java enum's
      // constant names, or a text input whose value is validated by `caSolverError` on OK.
      function setCaSolver(key, value) {
        if (caForm === null) return
        setCaDialogError(null)
        setCaForm({ ...caForm, [key]: value })
      }

      function renderCaSolverField(field) {
        if (caForm === null) return null
        const value = caForm[field.key]
        const label = React.createElement('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, field.label)
        if (field.kind === 'bool') {
          return React.createElement('label', { key: field.key, style: { display: 'flex', alignItems: 'center', gap: '8px', minHeight: '30px' } },
            React.createElement('input', {
              type: 'checkbox',
              checked: value === true,
              onChange: (e) => setCaSolver(field.key, e.target.checked),
            }),
            label,
          )
        }
        if (field.kind === 'select') {
          return React.createElement('label', { key: field.key, style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
            label,
            React.createElement('select', {
              value: value,
              onChange: (e) => setCaSolver(field.key, e.target.value),
              style: caFieldStyle,
            }, field.options.map((option) => React.createElement('option', { key: option, value: option }, option))),
          )
        }
        return React.createElement('label', { key: field.key, style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
          label,
          React.createElement('input', {
            type: 'text',
            value: value,
            onChange: (e) => setCaSolver(field.key, e.target.value),
            style: caFieldStyle,
          }),
        )
      }

      function setCaMode(kind, mode) {
        if (caForm === null) return
        setCaDialogError(null)
        if (kind === 'contingency') {
          setCaForm({ ...caForm, contingencyMode: mode })
        } else {
          setCaForm({ ...caForm, monitorMode: mode })
        }
        if (mode === 'all') setCaPicker(null)
      }

      function toggleCaPicker(kind) {
        if (caPicker === kind) {
          setCaPicker(null)
          return
        }
        setCaPicker(kind)
        if (caFiles === null) loadCaFiles()
      }

      function chooseCaFile(kind, entry) {
        if (caForm === null) return
        setCaDialogError(null)
        if (kind === 'contingency') {
          setCaForm({ ...caForm, contingencyMode: 'custom', contingencyFile: entry.path })
        } else {
          setCaForm({ ...caForm, monitorMode: 'custom', monitoredBranchFile: entry.path })
        }
        setCaPicker(null)
      }

      function cancelCaDialog() {
        if (caSaving) return
        setCaOpen(false)
        setCaPicker(null)
        setCaDialogError(null)
        setCaWarning(null)
      }

      function okCaDialog() {
        if (caForm === null || caSaving) return
        const c = caCase
        if (c === null) return
        const invalid = caFormError()
        if (invalid !== null) {
          setCaDialogError(invalid)
          return
        }
        const payload = {
          contingencyMode: caForm.contingencyMode,
          contingencyFile: caForm.contingencyMode === 'custom' ? caForm.contingencyFile : null,
          monitorMode: caForm.monitorMode,
          monitoredBranchFile: caForm.monitorMode === 'custom' ? caForm.monitoredBranchFile : null,
          overloadThreshold: Number(caForm.overloadThreshold),
          // The advanced panel's solver knobs: written to ca_run.json and handed straight to the
          // run, so what the dialog shows is what the solver gets.
          ...caSolverPayload(caForm),
        }
        setCaSaving(true)
        setCaDialogError(null)
        callRemote('saveCaOptions', { input: c.input, config: payload, sessionId }).then(
          (res) => {
            setCaSaving(false)
            if (res && res.ok) {
              setCaOpen(false)
              setCaPicker(null)
              setCaWarning(null)
              runCaWith(c, payload)
            } else {
              setCaDialogError(res && res.error ? res.error : 'failed to save ca_run.json')
            }
          },
          (err) => { setCaSaving(false); setCaDialogError(String(err && err.message ? err.message : err)) },
        )
      }

      function runReport() {
        const c = resolveCase()
        if (c === null || c.input === '' || !reportAvailable) return
        const seq = ++reportSeq
        setReportLoading(true)
        setReportOpen(true)
        setReportError(null)
        setReportMarkdown(null)
        setReportName(c.displayName)
        setReportView('rendered')
        callRemote('runReport', { input: c.input, displayName: c.displayName, sessionId }).then(
          (res) => {
            if (seq !== reportSeq) return
            setReportLoading(false)
            if (res && res.ok) {
              setReportMarkdown(res.markdown || '')
              setReportName(res.displayName || c.displayName)
              setReportType(res.reportType === 'aclf' ? 'aclf' : 'nerc')
              setReportError(null)
            } else {
              setReportError(res && res.error ? res.error : 'failed to generate report')
            }
          },
          (err) => {
            if (seq !== reportSeq) return
            setReportLoading(false)
            setReportError(String(err && err.message ? err.message : err))
          },
        )
      }

      function openPicker() {
        if (pickerOpen) {
          setPickerOpen(false)
          return
        }
        setPickerOpen(true)
        if (cases === null) {
          setLoadingCases(true)
          callRemote('listCases', { sessionId }).then(
            (res) => { setLoadingCases(false); setCases(res && res.ok ? res.cases : []) },
            () => { setLoadingCases(false); setCases([]) },
          )
        }
      }

      function pickCase(c) {
        lastSelection.customFormat = c.format
        lastSelection.customInput = c.path
        setCustomFormat(c.format)
        setCustomInput(c.path)
        setPickerOpen(false)
        onCaseChanged(c.path)
      }

      function filePathForKind(kind) {
        if (kind === 'contingency' && caResult !== null) {
          return caResult.resultDir + '/' + caResult.contingencyFile
        }
        if (result === null) return null
        const fileName = result.files ? result.files.find((f) => f.indexOf('_DF_' + kind + '.csv') !== -1) : undefined
        if (fileName === undefined) return null
        return result.resultDir + '/' + fileName
      }

      function currentCsvPath() {
        if (csvSel === null) return null
        return filePathForKind(csvSel)
      }

      // The Contingency table is only useful worst-first; the DF tables keep file order.
      function defaultCsvSort(kind) {
        return kind === 'contingency' ? { column: 'LoadingPercent', desc: true } : { column: null, desc: false }
      }

      function loadCsvFirstPage(kind, sort) {
        setCsvHeader(null)
        setCsvRows([])
        setCsvTotal(0)
        setCsvHasMore(false)
        setCsvError(null)
        setCsvLoading(true)
        const path = filePathForKind(kind)
        if (path === null) {
          setCsvLoading(false)
          setCsvError('result file not found for ' + kind)
          return
        }
        callRemote('readCsv', {
          path: path,
          sessionId,
          start: 0,
          limit: 200,
          sortColumn: sort === null || sort === undefined ? null : sort.column,
          sortDesc: sort === null || sort === undefined ? false : sort.desc === true,
        }).then(
          (res) => {
            setCsvLoading(false)
            if (res && res.ok) {
              setCsvHeader(res.header)
              setCsvRows(res.rows || [])
              setCsvTotal(res.totalRows || 0)
              setCsvHasMore(!!res.hasMore)
              // Trust the Host's report of the sort it actually applied.
              setCsvSort({
                column: typeof res.sortColumn === 'string' && res.sortColumn !== '' ? res.sortColumn : null,
                desc: res.sortDesc === true,
              })
            } else {
              setCsvError(res && res.error ? res.error : 'failed to read result file')
            }
          },
          (err) => { setCsvLoading(false); setCsvError(String(err && err.message ? err.message : err)) },
        )
      }

      function openCsv(kind) {
        setSelectedBus(null)
        setConnOpen(false)
        setConnResult(null)
        if (csvSel === kind) {
          setCsvSel(null)
          setCsvHeader(null)
          setCsvRows([])
          setCsvError(null)
          setCsvSort({ column: null, desc: false })
          return
        }
        setCsvSel(kind)
        const sort = defaultCsvSort(kind)
        setCsvSort(sort)
        loadCsvFirstPage(kind, sort)
      }

      // A header click: same column flips the direction, a new column starts ascending,
      // and the open table re-reads its first page in the new order.
      function changeCsvSort(clicked) {
        const next = nextCsvSort(csvSort.column, csvSort.desc, clicked)
        setCsvSort(next)
        if (csvSel !== null) loadCsvFirstPage(csvSel, next)
      }

      const csvSortView = { column: csvSort.column, desc: csvSort.desc, onSort: changeCsvSort }

      function loadMoreCsv() {
        if (csvLoadingMore || !csvHasMore) return
        const path = currentCsvPath()
        if (path === null) return
        setCsvLoadingMore(true)
        callRemote('readCsv', {
          path,
          sessionId,
          start: csvRows.length,
          limit: 200,
          sortColumn: csvSort.column,
          sortDesc: csvSort.desc,
        }).then(
          (res) => {
            setCsvLoadingMore(false)
            if (res && res.ok) {
              setCsvHeader(res.header)
              setCsvRows((prev) => prev.concat(res.rows || []))
              setCsvTotal(res.totalRows || 0)
              setCsvHasMore(!!res.hasMore)
            }
          },
          () => { setCsvLoadingMore(false) },
        )
      }

      function handleCsvScroll(e) {
        const el = e.currentTarget
        if (el.scrollTop + el.clientHeight >= el.scrollHeight - 40) {
          loadMoreCsv()
        }
      }

      function selectBus(id) {
        setSelectedBus(id)
      }

      function busRowContextMenu(e, id) {
        e.preventDefault()
        e.stopPropagation()
        setSelectedBus(id)
        setCtxMenu({ x: e.clientX, y: e.clientY, busId: id })
      }

      function showConnections(busId, keepView) {
        const bid = busId !== undefined && busId !== null ? busId : selectedBus
        if (bid === null || bid === undefined) return
        setCtxMenu(null)
        setConnOpen(true)
        setConnResult(null)
        setConnLoading(true)
        if (!keepView) setConnView('diagram')
        const branchFile = result && result.files ? result.files.find((f) => f.indexOf('_DF_branch.csv') !== -1) : undefined
        if (branchFile === undefined) {
          setConnLoading(false)
          setConnResult({ error: 'branch file not found' })
          return
        }
        callRemote('busConnections', { busId: bid, path: result.resultDir + '/' + branchFile, sessionId }).then(
          (res) => { setConnLoading(false); setConnResult(res) },
          (err) => { setConnLoading(false); setConnResult({ error: String(err && err.message ? err.message : err) }) },
        )
      }

      function handleBusDoubleClick(busId) {
        if (busId === null || busId === undefined || busId === '') return
        if (busId === selectedBus) return
        selectBus(busId)
        showConnections(busId, true)
      }

      const LF_METHODS = [['NR', 'NR'], ['PQ', 'PQ'], ['GS', 'GS']]
      const APPLY_TYPES = [['DURING_ITERATION', 'DuringItr'], ['POST_ITERATION', 'PostItr']]
      const OPT_ALGOS = [['CUBIC_EQN', 'CubicEqn'], ['LINEAR_SEARCH', 'Linear Search'], ['BINARY_SEARCH', 'Binary Search']]

      function openOptions() {
        if (optOpen) {
          setOptOpen(false)
          return
        }
        setOptOpen(true)
        setOptTab('main')
        setOptError(null)
        setOptValidationError(null)
        setOptSaved(false)
        setOptConfig(null)
        setOptForm(null)
        setOptLoading(true)
        const c = resolveCase()
        callRemote('getAclfOptions', { input: c && c.input ? c.input : '', sessionId }).then(
          (res) => {
            setOptLoading(false)
            if (res && res.ok && res.config) {
              setOptConfig(res.config)
              setOptForm(buildOptForm(res.config))
            } else {
              setOptError(res && res.error ? res.error : 'failed to load ACLF options')
            }
          },
          (err) => { setOptLoading(false); setOptError(String(err && err.message ? err.message : err)) },
        )
      }

      function saveOptions() {
        if (optConfig === null || optForm === null) return
        const problem = aclfOptionsError(optForm)
        if (problem !== null) {
          setOptValidationError(problem)
          return
        }
        setOptValidationError(null)
        setOptSaving(true)
        setOptError(null)
        const next = Object.assign({}, optConfig, configFromForm(optForm))
        const c = resolveCase()
        callRemote('saveAclfOptions', { config: next, input: c && c.input ? c.input : '', sessionId }).then(
          (res) => {
            setOptSaving(false)
            if (res && res.ok) {
              setOptSaved(true)
              setOptOpen(false)
            } else {
              setOptError(res && res.error ? res.error : 'failed to save ACLF options')
            }
          },
          (err) => { setOptSaving(false); setOptError(String(err && err.message ? err.message : err)) },
        )
      }

      const options = PRESETS.map((p, i) =>
        React.createElement('option', { key: i, value: String(i) }, p.label),
      )
      options.push(React.createElement('option', { key: 'custom', value: 'custom' }, 'Select…'))

      const selectStyle = { padding: '0 10px', borderRadius: '6px', border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)', height: '34px', boxSizing: 'border-box', minWidth: '150px' }
      const caseRow = [
        React.createElement('span', { key: 'case-label', style: { fontSize: '12px', fontWeight: 600, color: 'var(--dsw-alias-label-secondary)' } }, 'Simu Case:'),
        React.createElement('select', { key: 'case', value: mode, onChange: (e) => { const m = e.target.value; lastSelection.mode = m; setMode(m); onCaseChanged(m === 'custom' ? customInput.trim() : (PRESETS[Number(m)] ? PRESETS[Number(m)].input : '')) }, style: selectStyle }, options),
        React.createElement('button', { key: 'load', onClick: load, disabled: caseLoading, title: 'Load the selected case into the simulation model', style: { ...btn, marginLeft: '8px', opacity: caseLoading ? 0.6 : 1 } }, caseLoading ? 'Loading…' : 'Load'),
        caseLoaded ? React.createElement('span', { key: 'caseloaded', style: { fontSize: '12px', color: 'var(--dsw-alias-state-success-primary)' } }, '✓ Loaded: ' + (caseLoadedInfo || '')) : null,
      ]
      const caseInputRow = isCustom ? [
        React.createElement('select', { key: 'fmt', value: customFormat, onChange: (e) => { const f = e.target.value; lastSelection.customFormat = f; setCustomFormat(f); onCaseChanged(customInput.trim()) }, style: selectStyle },
          CASE_FORMATS.map((f) => React.createElement('option', { key: f.format, value: f.format }, f.label)),
        ),
        React.createElement('div', { key: 'pathbox', style: { display: 'flex', alignItems: 'stretch', width: '380px', maxWidth: '100%' } },
          React.createElement('input', {
            type: 'text',
            value: customInput,
            placeholder: caseFormatEntry(customFormat).example,
            onChange: (e) => { const v = e.target.value; lastSelection.customInput = v; setCustomInput(v); onCaseChanged(v.trim()) },
            style: { ...selectStyle, flex: '1 1 auto', minWidth: 0, borderTopRightRadius: 0, borderBottomRightRadius: 0, borderRight: 'none' },
          }),
          React.createElement('button', {
            onClick: openPicker,
            title: pickerOpen ? 'Close case picker' : 'Pick a case file',
            'aria-label': pickerOpen ? 'Close case picker' : 'Pick a case file',
            style: { ...btn, borderTopLeftRadius: 0, borderBottomLeftRadius: 0, borderLeft: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '34px', padding: 0 },
          }, searchIcon),
        ),
      ] : null
      const actionRow = [
        React.createElement('div', { key: 'run-group', style: { display: 'flex', alignItems: 'center' } },
          React.createElement('button', { onClick: run, disabled: running || !caseLoaded, style: { ...btn, borderTopRightRadius: 0, borderBottomRightRadius: 0, borderRight: 'none', opacity: (running || !caseLoaded) ? 0.6 : 1 } }, running ? 'Running…' : 'ACLF'),
          React.createElement('button', {
            onClick: openOptions,
            disabled: !caseLoaded,
            title: 'AC Loadflow options',
            'aria-label': 'AC Loadflow options',
            style: { ...btn, borderTopLeftRadius: 0, borderBottomLeftRadius: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: '7px 10px', opacity: !caseLoaded ? 0.6 : 1 },
          }, gearIcon),
          React.createElement('button', { onClick: openCaDialog, disabled: running || caRunning || !caseLoaded, title: 'Run DC contingency analysis', style: { ...btn, marginLeft: '12px', opacity: (running || caRunning || !caseLoaded) ? 0.6 : 1 } }, caRunning ? 'Running…' : 'CA'),
          React.createElement('button', { onClick: runReport, disabled: running || reportLoading || !reportAvailable, style: { ...btn, marginLeft: '12px', opacity: (running || reportLoading || !reportAvailable) ? 0.6 : 1 } }, reportLoading ? 'Generating…' : 'Report'),
        ),
        caseLoadError ? React.createElement('span', { key: 'caseloaderr', style: { fontSize: '12px', color: 'var(--dsw-alias-state-error-primary)' } }, '⚠ ' + caseLoadError) : null,
        optSaved ? React.createElement('span', { key: 'optsaved', style: { fontSize: '12px', color: 'var(--dsw-alias-state-success-primary)' } }, '✓ Options saved') : null,
      ]

      let picker = null
      if (pickerOpen) {
        let pickerBody
        if (loadingCases) {
          pickerBody = React.createElement('div', { style: { padding: '12px', color: 'var(--dsw-alias-label-secondary)' } }, 'Loading cases…')
        } else if (cases !== null) {
          const filtered = cases.filter((c) => c && c.format === customFormat)
          if (filtered.length === 0) {
            pickerBody = React.createElement('div', { style: { padding: '12px', color: 'var(--dsw-alias-label-secondary)' } }, casePickerEmptyText(customFormat))
          } else {
            pickerBody = filtered.map((c) =>
              React.createElement('button', {
                key: c.path,
                onClick: () => pickCase(c),
                style: { display: 'block', width: '100%', textAlign: 'left', padding: '6px 10px', border: 'none', borderBottom: '1px solid var(--dsw-alias-border-l1)', background: 'transparent', color: 'var(--dsw-alias-label-primary)', cursor: 'pointer', fontFamily: 'ui-monospace, Menlo, monospace', fontSize: '12px' },
              },
                React.createElement('span', { style: { opacity: 0.65, marginRight: '10px' } }, caseFormatEntry(c.format).badge),
                c.path,
              ),
            )
          }
        }
        picker = React.createElement('div', { style: { marginTop: '8px', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '8px', maxHeight: '260px', overflowY: 'auto', background: 'var(--dsw-alias-bg-layer-1)' } }, pickerBody)
      }

      const csvPanel = (csvLoading || csvError !== null || csvHeader !== null) ? React.createElement('div', null,
        csvLoading ? React.createElement('div', { style: { marginTop: '8px', color: 'var(--dsw-alias-label-secondary)' } }, 'Loading…') : null,
        csvError ? React.createElement('pre', { style: { ...mono, ...panel, maxHeight: '200px' } }, csvError) : null,
        csvHeader !== null ? React.createElement('div', null,
          React.createElement('div', { style: { marginTop: '8px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, csvHasMore ? 'Showing ' + csvRows.length + ' of ' + csvTotal + ' rows (scroll for more)' : 'Total rows: ' + csvTotal),
          React.createElement('div', { style: { marginTop: '6px', maxHeight: '320px', overflow: 'auto', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '8px', background: 'var(--dsw-alias-bg-layer-1)' }, onScroll: handleCsvScroll }, csvSel === 'bus' ? renderBusTable(csvHeader, csvRows, selectedBus, selectBus, busRowContextMenu, csvSortView) : (csvSel === 'gen' || csvSel === 'load') ? renderCsvTable(csvHeader, csvRows, [0], handleBusDoubleClick, undefined, csvSortView) : renderCsvTable(csvHeader, csvRows, undefined, undefined, csvSel === 'contingency' ? 2 : 4, csvSortView)),
          csvLoadingMore ? React.createElement('div', { style: { marginTop: '6px', color: 'var(--dsw-alias-label-secondary)', fontSize: '12px' } }, 'Loading more…') : null,
          csvSel === 'bus' && selectedBus !== null ? React.createElement('div', { style: { marginTop: '8px' } },
            React.createElement('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, 'Selected bus: ' + selectedBus),
          ) : null,
        ) : null,
      ) : null

      let body = null
      if (result !== null) {
        if (result.ok) {
          body = React.createElement('div', null,
            // A live run names the net it solved (0.9.18): a working copy can carry a redispatch or
            // a script edit, so "converged" alone does not say which operating point converged. The
            // stored-result row keeps its own label, since it describes a previous run instead.
            // The verdict follows `converged` (0.9.24): `ok: true` only means the run finished, and a
            // divergent load flow used to be reported with a green ✓ above its own "converged: false".
            React.createElement('div', {
              style: {
                color: result.loaded || result.converged === true
                  ? 'var(--dsw-alias-state-success-primary)'
                  : 'var(--dsw-alias-state-error-primary)',
                fontWeight: 600, marginBottom: '8px',
              },
            },
              result.loaded
                ? 'Previous results found'
                : (result.converged === true ? '✓ Load flow converged' : '✗ Load flow did not converge') +
                  (result.net === 'copy' ? ' · working copy'
                    : result.net === 'base' ? ' · basecase' : '')),
            React.createElement('div', { style: { marginTop: '8px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, 'Results written to: ' + result.resultDir),
            React.createElement('div', { style: { marginTop: '12px' } },
              React.createElement('div', { style: { fontSize: '12px', fontWeight: 600, color: 'var(--dsw-alias-label-secondary)', marginBottom: '6px' } }, 'Explore result files:'),
              React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } },
                (caResult !== null ? ['bus', 'branch', 'gen', 'load', 'contingency'] : ['bus', 'branch', 'gen', 'load']).map((kind) =>
                  React.createElement('button', {
                    key: kind,
                    onClick: () => openCsv(kind),
                    style: { ...btn, padding: '5px 10px', borderColor: csvSel === kind ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l1)' },
                  }, kind.charAt(0).toUpperCase() + kind.slice(1)),
                ),
              ),
            ),
            React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '12px' } },
              !result.loaded ? React.createElement('button', { onClick: () => setShowRaw(!showRaw), style: { ...btn } }, showRaw ? 'Hide ACLF Log' : 'Show ACLF Log') : null,
              caResult !== null ? React.createElement('button', { onClick: () => setCaShowRaw(!caShowRaw), style: { ...btn } }, caShowRaw ? 'Hide CA Log' : 'Show CA Log') : null,
            ),
            caResult !== null && caShowRaw ? React.createElement('pre', { style: { ...mono, ...panel, maxHeight: '240px' } }, '--- stdout ---\n' + (caResult.stdout || '') + '\n\n--- stderr ---\n' + (caResult.stderr || '')) : null,
            !result.loaded && showRaw ? React.createElement('pre', { style: { ...mono, ...panel, maxHeight: '240px' } }, '--- stdout ---\n' + result.stdout + '\n\n--- stderr ---\n' + result.stderr) : null,
          )
        } else {
          body = React.createElement('div', null,
            React.createElement('div', { style: { color: 'var(--dsw-alias-state-error-primary)', fontWeight: 600, marginBottom: '8px' } }, '✗ Load flow failed' + (result.exitCode !== null && result.exitCode !== undefined ? ' (exit ' + result.exitCode + ')' : '')),
            result.error ? React.createElement('pre', { style: { ...mono, ...panel } }, result.error) : null,
            result.timedOut ? React.createElement('div', { style: { marginTop: '8px' } }, 'Timed out.') : null,
            result.aborted ? React.createElement('div', { style: { marginTop: '8px' } }, 'Aborted.') : null,
            result.stdout ? React.createElement('pre', { style: { ...mono, ...panel, maxHeight: '240px' } }, result.stdout) : null,
            result.stderr ? React.createElement('pre', { style: { ...mono, ...panel, maxHeight: '240px' } }, result.stderr) : null,
          )
        }
      }

      function showDiagramTip(text, e) {
        setDiagramTip({ text: text, x: e.clientX, y: e.clientY })
      }
      function moveDiagramTip(e) {
        setDiagramTip((t) => (t ? { text: t.text, x: e.clientX, y: e.clientY } : t))
      }
      function hideDiagramTip() {
        setDiagramTip(null)
      }

      function renderConnBody() {
        if (connView === 'diagram') {
          return renderConnDiagram(connResult.busId || selectedBus, connResult.rows, connResult.busRecords, handleBusDoubleClick, showDiagramTip, moveDiagramTip, hideDiagramTip)
        }
        if (connView === 'gen') {
          if (connResult.genRows && connResult.genRows.length > 0) {
            // 12 = QGen, the only gen column the model returns as a full-precision float
            return renderConnTable(connResult.genHeader, connResult.genRows, [3, 4, 6, 9, 10, 11, 12, 13, 14, 15], { 12: 4 })
          }
          return React.createElement('div', { style: { color: 'var(--dsw-alias-label-secondary)' } }, 'No generators connected to this bus.')
        }
        if (connView === 'load') {
          if (connResult.loadRows && connResult.loadRows.length > 0) {
            return renderConnTable(connResult.loadHeader, connResult.loadRows, [3, 4, 5, 6, 7, 8, 9, 10])
          }
          return React.createElement('div', { style: { color: 'var(--dsw-alias-label-secondary)' } }, 'No loads connected to this bus.')
        }
        // 19/20 = PFrom2To / QFrom2To; `idx` keeps its default column list
        return renderConnTable(connResult.header, connResult.rows, null, { 19: 4, 20: 4 })
      }

      function connCountLabel() {
        if (connView === 'gen') return (connResult.genCount || 0) + ' generator(s)'
        if (connView === 'load') return (connResult.loadCount || 0) + ' load(s)'
        return connResult.count + ' connection(s)'
      }

      const connModal = connOpen ? React.createElement('div', {
        style: { position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.55)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px' },
        onClick: () => setConnOpen(false),
      },
        React.createElement('div', {
          onClick: (e) => e.stopPropagation(),
          style: { background: 'var(--dsw-alias-bg-overlay)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '10px', padding: '16px', width: '100%', maxWidth: '960px', height: '70vh', display: 'flex', flexDirection: 'column' },
        },
          React.createElement('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' } },
            React.createElement('div', { style: { fontWeight: 600 } }, (selectedBus ? selectedBus : '') + ' — branch connections'),
            React.createElement('button', { onClick: () => setConnOpen(false), style: { ...btn, padding: '2px 9px', fontSize: '14px' } }, '✕'),
          ),
          connLoading ? React.createElement('div', { style: { color: 'var(--dsw-alias-label-secondary)' } }, 'Loading…') :
          connResult && connResult.error ? React.createElement('pre', { style: { ...mono, maxHeight: '220px', overflow: 'auto' } }, connResult.error) :
          connResult && connResult.ok ? React.createElement('div', { style: { flex: '1 1 auto', overflow: 'auto', minHeight: 0 } },
            React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px', flexWrap: 'wrap' } },
              React.createElement('button', { onClick: () => setConnView('diagram'), style: { ...btn, padding: '4px 10px', borderColor: connView === 'diagram' ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l1)' } }, 'Diagram'),
              React.createElement('button', { onClick: () => setConnView('table'), style: { ...btn, padding: '4px 10px', borderColor: connView === 'table' ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l1)' } }, 'Branch'),
              React.createElement('button', { onClick: () => setConnView('gen'), style: { ...btn, padding: '4px 10px', borderColor: connView === 'gen' ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l1)' } }, 'Gen'),
              React.createElement('button', { onClick: () => setConnView('load'), style: { ...btn, padding: '4px 10px', borderColor: connView === 'load' ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l1)' } }, 'Load'),
              React.createElement('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)', marginLeft: 'auto' } }, connCountLabel()),
            ),
            renderConnBody(),
          ) : null,
        ),
      ) : null

      const ctxMenuEl = ctxMenu ? React.createElement('div', {
        style: { position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 9998 },
        onClick: () => setCtxMenu(null),
        onContextMenu: (e) => { e.preventDefault(); setCtxMenu(null) },
      },
        React.createElement('div', {
          onClick: (e) => e.stopPropagation(),
          style: {
            position: 'fixed', left: ctxMenu.x, top: ctxMenu.y,
            background: 'var(--dsw-alias-bg-overlay)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '6px',
            boxShadow: '0 4px 16px rgba(0,0,0,0.4)', minWidth: '150px', padding: '4px 0', zIndex: 9999,
          },
        },
          React.createElement('button', {
            onClick: () => showConnections(ctxMenu.busId),
            style: { display: 'block', width: '100%', textAlign: 'left', padding: '7px 14px', background: 'transparent', border: 'none', color: 'var(--dsw-alias-label-primary)', cursor: 'pointer', fontSize: '13px' },
          }, 'Connection info'),
        ),
      ) : null

      const optInputStyle = { ...selectStyle, width: '100%' }
      const optRow = (label, control, indent) => React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '9px', marginLeft: indent || 0 } },
        React.createElement('span', { style: { width: '168px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)', flexShrink: 0, lineHeight: '1.3' } }, label),
        React.createElement('div', { style: { flex: '1 1 auto', minWidth: 0, display: 'flex', gap: '8px', alignItems: 'center' } }, control),
      )
      const optCheck = (key, label, disabled, indent) => React.createElement('label', { key: key, style: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: disabled ? 'default' : 'pointer', marginBottom: '6px', lineHeight: '1.3', opacity: disabled ? 0.5 : 1, marginLeft: indent || 0 } },
        React.createElement('input', { type: 'checkbox', checked: !!optForm[key], disabled: !!disabled, onChange: (e) => setOptForm({ ...optForm, [key]: e.target.checked }) }),
        label,
      )
      const optCheckPair = (items, disabled) => React.createElement('div', { key: items[0][0], style: { display: 'flex', alignItems: 'flex-start', gap: '24px', marginLeft: 48 } },
        items.map((it) => optCheck(it[0], it[1], disabled, 0)),
      )
      const optCheckBox = (key) => React.createElement('input', { type: 'checkbox', checked: !!optForm[key], onChange: (e) => setOptForm({ ...optForm, [key]: e.target.checked }) })
      const optCheckInline = (key, label) => React.createElement('label', { key: key, style: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer', marginLeft: '8px', whiteSpace: 'nowrap' } },
        React.createElement('input', { type: 'checkbox', checked: !!optForm[key], onChange: (e) => setOptForm({ ...optForm, [key]: e.target.checked }) }),
        label,
      )
      const optNum = (key, width, disabled) => React.createElement('input', { type: 'number', step: 'any', disabled: !!disabled, value: optForm[key], onChange: (e) => setOptForm({ ...optForm, [key]: e.target.value }), style: { ...optInputStyle, width: width || '120px', flex: '0 0 ' + (width || '120px'), opacity: disabled ? 0.5 : 1 } })
      const optSel = (key, opts, disabled, width) => React.createElement('select', { value: optForm[key], disabled: !!disabled, onChange: (e) => setOptForm({ ...optForm, [key]: e.target.value }), style: { ...optInputStyle, width: width || '100%', flex: width ? '0 0 auto' : undefined, opacity: disabled ? 0.5 : 1 } },
        opts.map((o) => React.createElement('option', { key: o[0], value: o[0] }, o[1])),
      )
      const optConstInline = (label, key, disabled) => React.createElement('div', { key: key, style: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', marginLeft: '8px', whiteSpace: 'nowrap' } },
        React.createElement('span', { style: { color: 'var(--dsw-alias-label-secondary)' } }, label + ':'),
        React.createElement('input', { type: 'number', step: 'any', disabled: !!disabled, value: optForm[key], onChange: (e) => setOptForm({ ...optForm, [key]: e.target.value }), style: { ...selectStyle, width: '70px', padding: '3px 6px', opacity: disabled ? 0.5 : 1 } }),
      )

      const optGroup = (title, fields) => React.createElement('div', { key: title, style: { border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '8px', padding: '12px 14px', marginBottom: '12px' } },
        React.createElement('div', { style: { fontWeight: 600, fontSize: '13px', marginBottom: '10px', color: 'var(--dsw-alias-label-primary)' } }, title),
        React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: '24px', rowGap: '10px' } },
          fields.map((f) => React.createElement('div', { key: f[0], style: { display: 'flex', alignItems: 'center', gap: '10px' } },
            React.createElement('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)', flexShrink: 0 } }, f[0]),
            f[1],
          )),
        ),
      )

      const OPT_TABS = [['main', 'Main'], ['nr', 'NR Config'], ['adj', 'Adj/Ctrl Setting']]

      function renderOptTab() {
        if (optForm === null) return null
        if (optTab === 'nr') {
          return React.createElement('div', null,
            optRow('Non-Divergent Opt Algo', optSel('optAlgo', OPT_ALGOS, undefined, '200px')),
            optCheck('variableUpdateLimit', 'Variable Update Limit'),
            optRow('Delta Voltage Ang Limit', optNum('deltaVAngLimit', '150px'), 44),
            optRow('Delta Voltage Mag Limit', optNum('deltaVMagLimit', '150px'), 44),
            optCheck('stopNoSolutionFound', 'Stop No Solution Found'),
            optRow('Min Scale Factor', optNum('minScaleFactor', '150px')),
          )
        }
        if (optTab === 'adj') {
          return React.createElement('div', null,
            optGroup('Limit Ctrl', [
              ['Limit Ctrl StartPoint', optNum('limitCtrlStartPoint', '150px', !optForm.applyLimitControl)],
              ['Limit Ctrl ErrFactor', optNum('limitCtrlTolearnceFactor', '150px', !optForm.applyLimitControl)],
              ['Limit Ctrl Apply Type', optSel('limitCtrlApplyType', APPLY_TYPES, !optForm.applyLimitControl)],
            ]),
            optGroup('Voltage Adj', [
              ['Voltage Adj StartPoint', optNum('voltAdjStartPoint', '150px', !optForm.applyVoltAdjust)],
              ['Voltage Adj Tolerance (PU)', optNum('voltAdjTolearnce', '150px', !optForm.applyVoltAdjust)],
              ['Voltage Adj Apply Type', optSel('voltAdjApplyType', APPLY_TYPES, !optForm.applyVoltAdjust)],
              ['dQ/dV Threshold', optNum('dQ_dVThreshold', '150px', !optForm.applyVoltAdjust)],
            ]),
            optGroup('Power Adj', [
              ['Power Adj StartPoint', optNum('powerAdjStartPoint', '150px', !optForm.applyPowerAdjust)],
              ['Power Adj ErrFactor', optNum('powerAdjTolearnceFactor', '150px', !optForm.applyPowerAdjust)],
              ['Power Adj Apply Type', optSel('powerAdjApplyType', APPLY_TYPES, !optForm.applyPowerAdjust)],
            ]),
            optGroup('Acceleration Factors', [
              ['PVLimit Ctrl AccFactor', optNum('pvLimitAccFactor', '150px', !optForm.applyPowerAdjust)],
              ['PQLimit Ctrl AccFactor', optNum('pqLimitAccFactor', '150px', !optForm.applyPowerAdjust)],
              ['ReQBus Adj AccFactor', optNum('reQBusAccFactor', '150px', !optForm.applyPowerAdjust)],
              ['SVC Ctrl AccFactor', optNum('svcAccFactor', '150px', !optForm.applyPowerAdjust)],
              ['Xfr Tap Ctrl AccFactor', optNum('xfrTapAccFactor', '150px', !optForm.applyPowerAdjust)],
              ['PSXfr Power Ctrl AccFactor', optNum('psXfrPContrlAccFactor', '150px', !optForm.applyPowerAdjust)],
            ]),
          )
        }
        return React.createElement('div', null,
          React.createElement('div', { style: { display: 'flex', gap: '28px', flexWrap: 'wrap' } },
            React.createElement('div', { style: { flex: '1 1 280px', minWidth: 0 } }, optRow('Loadflow Method', optSel('lfMethod', LF_METHODS))),
            React.createElement('div', { style: { flex: '1 1 280px', minWidth: 0 } }, optRow('Coordinate', React.createElement('select', { value: optForm.polarCoordinate ? 'polar' : 'xy', onChange: (e) => setOptForm({ ...optForm, polarCoordinate: e.target.value === 'polar' }), style: optInputStyle },
              React.createElement('option', { value: 'polar' }, 'Polar'),
              React.createElement('option', { value: 'xy' }, 'XY'),
            ))),
          ),
          optRow('Tolerance', [
            optNum('tolerance', '140px'),
            React.createElement('select', { value: optForm.tolUnitType, onChange: (e) => setOptForm({ ...optForm, tolUnitType: e.target.value }), style: { ...selectStyle, width: '90px', flex: '0 0 90px' } },
              React.createElement('option', { value: 'PU' }, 'PU'),
              React.createElement('option', { value: 'MVA' }, 'MVA'),
            ),
          ]),
          optRow('Max Iterations', [
            optNum('maxIterations', '140px'),
            optCheckInline('nonDivergent', 'Non-Divergent'),
          ]),
          React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '9px', flexWrap: 'wrap' } },
            React.createElement('label', { style: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer', width: '168px', flexShrink: 0 } },
              React.createElement('input', { type: 'checkbox', checked: !!optForm.busLoadLowVoltAdj, onChange: (e) => setOptForm({ ...optForm, busLoadLowVoltAdj: e.target.checked }) }),
              'Low Load Volt Adjust',
            ),
            optConstInline('ConstP Vmin', 'vConstPMin', !optForm.busLoadLowVoltAdj),
            optConstInline('ConstI Vmin', 'vConstIMin', !optForm.busLoadLowVoltAdj),
          ),
          React.createElement('div', { style: { display: 'flex', alignItems: 'flex-start', gap: '28px', marginTop: '8px' } },
            React.createElement('div', { style: { flex: '1 1 0', minWidth: 0 } },
              optCheck('checkGenQLimImmediate', 'Apply PV Gen QLimit In Init'),
              optCheck('turnOffIslandBus', 'Turn Off Island Bus'),
            ),
            React.createElement('div', { style: { flex: '1 1 0', minWidth: 0 } },
              optCheck('autoSetZeroZBranch', 'Auto Set Zero-Z Branch'),
              optCheck('autoTurnLine2Xfr', 'Auto Turn Line to Xformer'),
            ),
          ),
          React.createElement('label', { style: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer', marginBottom: '6px', marginTop: '14px', fontWeight: 600, lineHeight: '1.3' } },
            React.createElement('input', { type: 'checkbox', checked: !!optForm.includeAdjustments, onChange: (e) => { setOptForm({ ...optForm, includeAdjustments: e.target.checked }); if (!e.target.checked) setOptTab('main') } }),
            'Include Adjustments/Controls',
          ),
          optCheck('applyLimitControl', 'Apply Limit Control', !optForm.includeAdjustments, 24),
          optCheckPair([['pvBusLimitControl', 'Apply PVBus Limit Control'], ['pqBusLimitControl', 'Apply PQBus Limit Control']], !optForm.includeAdjustments || !optForm.applyLimitControl),
          optCheck('limitBackoffCheck', 'Apply Limit Backoff Check', !optForm.includeAdjustments || !optForm.applyLimitControl, 48),
          optCheck('applyVoltAdjust', 'Apply Voltage Adjustment', !optForm.includeAdjustments, 24),
          optCheckPair([['remoteQBusControl', 'Apply PVBus RemoteQ Adjustment'], ['xfrTapControl', 'Apply Xformer Tap Control']], !optForm.includeAdjustments || !optForm.applyVoltAdjust),
          optCheckPair([['switchedShuntAdjust', 'Apply SwitchedShunt Adjustment'], ['svcFactsAdjust', 'Apply SVC Facts Adjustment']], !optForm.includeAdjustments || !optForm.applyVoltAdjust),
          optCheckPair([['hvdcTapControl', 'Apply HVDC Tap Control'], ['applyDiscreteAdjust', 'Apply Discrete Adjustments/Controls']], !optForm.includeAdjustments || !optForm.applyVoltAdjust),
          optCheck('applyPowerAdjust', 'Apply Power Adjustment', !optForm.includeAdjustments, 24),
          optCheck('psXfrPControl', 'Apply PSXfr PControl', !optForm.includeAdjustments || !optForm.applyPowerAdjust, 48),
        )
      }

      // --- Run Contingency Analysis dialog (rendering) ------------------------
      const caRadio = (kind, value, label) => {
        const mode = caForm === null ? 'all' : (kind === 'contingency' ? caForm.contingencyMode : caForm.monitorMode)
        return React.createElement('label', {
          key: value,
          style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '5px 0', cursor: 'pointer', fontSize: '12px' },
        },
          React.createElement('input', {
            type: 'radio',
            name: 'ca-' + kind,
            checked: mode === value,
            onChange: () => setCaMode(kind, value),
            style: { width: '16px', height: '16px', margin: 0, accentColor: 'var(--dsw-alias-brand-primary)', cursor: 'pointer' },
          }),
          React.createElement('span', null, label),
        )
      }

      const caSection = (kind, title, allLabel, customLabel) => {
        if (caForm === null) return null
        const mode = kind === 'contingency' ? caForm.contingencyMode : caForm.monitorMode
        const message = caMessage(kind)
        const bodyChildren = [
          caRadio(kind, 'all', allLabel),
          React.createElement('div', { key: 'custom', style: { display: 'flex', alignItems: 'center', gap: '8px' } },
            caRadio(kind, 'custom', customLabel),
            React.createElement('button', {
              onClick: () => toggleCaPicker(kind),
              title: caPicker === kind ? 'Close the file selection' : 'Select a .json file',
              'aria-label': caPicker === kind ? 'Close the file selection' : 'Select a .json file',
              style: { ...btn, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '30px', height: '30px', padding: 0, opacity: mode === 'custom' ? 1 : 0.5 },
            }, searchIcon),
          ),
        ]
        if (caPicker === kind) {
          const rows = caFilesLoading
            ? [React.createElement('div', { key: 'loading', style: { padding: '10px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, 'Loading…')]
            : (caFiles === null || caFiles.length === 0)
              ? [React.createElement('div', { key: 'empty', style: { padding: '10px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, caFiles === null ? 'Loading…' : 'No .json files in this case folder')]
              : caFiles.map((f) => {
                const count = caCountFor(f, kind)
                const note = f.error ? f.error : (count !== null ? String(count) : '')
                return React.createElement('button', {
                  key: f.path,
                  onClick: () => chooseCaFile(kind, f),
                  style: { display: 'flex', justifyContent: 'space-between', gap: '14px', width: '100%', textAlign: 'left', padding: '6px 10px', border: 'none', borderBottom: '1px solid var(--dsw-alias-border-l1)', background: 'transparent', color: 'var(--dsw-alias-label-primary)', cursor: 'pointer', fontFamily: 'ui-monospace, Menlo, monospace', fontSize: '12px' },
                },
                  React.createElement('span', null, f.name),
                  note === '' ? null : React.createElement('span', { style: { opacity: 0.65 } }, note),
                )
              })
          bodyChildren.push(React.createElement('div', {
            key: 'picker',
            style: { marginTop: '6px', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '8px', maxHeight: '200px', overflowY: 'auto', background: 'var(--dsw-alias-bg-layer-1)' },
          }, rows))
        }
        bodyChildren.push(React.createElement('div', {
          key: 'message',
          style: {
            marginTop: '6px',
            fontSize: '11px',
            color: message === null || message.kind === 'hint' || message.kind === 'checking'
              ? 'var(--dsw-alias-label-secondary)'
              : (message.kind === 'ok' ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-state-error-primary)'),
          },
        }, message === null ? '' : message.text))
        return React.createElement('div', { key: kind },
          React.createElement('div', { key: 'title', style: { fontWeight: 600, fontSize: '13px', marginBottom: '8px' } }, title),
          React.createElement('div', {
            key: 'body',
            style: { marginLeft: '2px', paddingLeft: '16px', borderLeft: '1px solid var(--dsw-alias-border-l1)', display: 'flex', flexDirection: 'column', gap: '2px' },
          }, bodyChildren))
      }

      const caModal = caOpen ? React.createElement('div', {
        style: { position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.55)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px' },
        onClick: cancelCaDialog,
      },
        React.createElement('div', {
          onClick: (e) => e.stopPropagation(),
          style: { background: 'var(--dsw-alias-bg-overlay)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '10px', padding: '22px', width: '100%', maxWidth: '620px', maxHeight: '86vh', display: 'flex', flexDirection: 'column' },
        },
          React.createElement('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' } },
            React.createElement('div', { style: { fontWeight: 600, fontSize: '16px' } }, 'Run Contingency Analysis'),
            React.createElement('button', { onClick: cancelCaDialog, style: { ...btn, padding: '2px 9px', fontSize: '14px' } }, '✕'),
          ),
          caForm !== null ? React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px' } },
            React.createElement('span', { style: { fontSize: '12px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, 'Over Loading Threshold(%):'),
            React.createElement('input', {
              type: 'number',
              min: 1,
              max: 1000,
              step: 1,
              value: caForm.overloadThreshold,
              onChange: (e) => setCaThreshold(e.target.value),
              title: 'A monitored branch whose post-contingency loading reaches this percentage is reported',
              // Right-justified and narrow: the value is a short percentage, and a right-aligned
              // number keeps the digits under the label's eye (0.9.13).
              style: { width: '64px', padding: '4px 8px', borderRadius: '6px', border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)', textAlign: 'right' },
            }),
          ) : null,
          caCase !== null ? React.createElement('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)', marginBottom: '14px' } }, 'Case: ' + caCase.displayName) : null,
          caLoading ? React.createElement('div', { style: { color: 'var(--dsw-alias-label-secondary)' } }, 'Loading…') :
          caForm === null ? React.createElement('pre', { style: { ...mono, maxHeight: '180px', overflow: 'auto' } }, caDialogError || 'no run configuration available') :
          React.createElement('div', { style: { flex: '1 1 auto', overflowY: 'auto', minHeight: 0 } },
            caSection('contingency', 'Define Contingency Branches:', 'Consider all N-1 contingencies', 'User-defined contingency'),
            React.createElement('div', { style: { borderTop: '1px solid var(--dsw-alias-border-l1)', margin: '18px 0' } }),
            caSection('monitored', 'Define Monitored Branches:', 'Monitor all branches (default)', 'Monitor selected branches'),
          ),
          // The solver knobs sit after the two case-input sections: the branch definitions are the
          // dialog's main job, and a run that never opens this panel writes the defaults back.
          caForm !== null ? React.createElement('div', { style: { marginTop: '16px' } },
            React.createElement('button', {
              onClick: () => setCaAdvanced(!caAdvanced),
              'aria-expanded': caAdvanced ? 'true' : 'false',
              style: { ...btn, gap: '6px', padding: '4px 10px', fontSize: '12px' },
            },
              React.createElement('span', {
                'aria-hidden': 'true',
                style: { fontSize: '16px', lineHeight: 1 },
              }, caAdvanced ? '▾' : '▸'),
              'Advanced solver settings'),
            caAdvanced ? React.createElement('div', {
              style: { marginTop: '12px', marginLeft: '2px', paddingLeft: '16px', borderLeft: '1px solid var(--dsw-alias-border-l1)', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '10px 14px' },
            }, CA_SOLVER_FIELDS.map((field) => renderCaSolverField(field))) : null,
          ) : null,
          caWarning !== null ? React.createElement('div', { style: { marginTop: '12px', fontSize: '12px', color: 'var(--dsw-alias-state-error-primary)' } }, '⚠ ' + caWarning) : null,
          caDialogError !== null && caForm !== null ? React.createElement('div', { style: { marginTop: '12px', fontSize: '12px', color: 'var(--dsw-alias-state-error-primary)' } }, '⚠ ' + caDialogError) : null,
          React.createElement('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '20px', borderTop: '1px solid var(--dsw-alias-border-l1)', paddingTop: '16px' } },
            React.createElement('button', { onClick: cancelCaDialog, disabled: caSaving, style: { ...btn, padding: '6px 22px', opacity: caSaving ? 0.6 : 1 } }, 'Cancel'),
            React.createElement('button', { onClick: okCaDialog, disabled: caSaving || caLoading || caFilesLoading || caForm === null, style: { ...btn, padding: '6px 26px', borderColor: 'var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-brand-primary)', fontWeight: 600, opacity: (caSaving || caLoading || caFilesLoading || caForm === null) ? 0.6 : 1 } }, caSaving ? 'Saving…' : 'OK'),
          ),
        ),
      ) : null

      const optModal = optOpen ? React.createElement('div', {
        style: { position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.55)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px' },
        onClick: () => { if (!optSaving) setOptOpen(false) },
      },
        React.createElement('div', {
          onClick: (e) => e.stopPropagation(),
          style: { background: 'var(--dsw-alias-bg-overlay)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '10px', padding: '16px', width: '100%', maxWidth: '760px', height: '70vh', display: 'flex', flexDirection: 'column' },
        },
          React.createElement('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' } },
            React.createElement('div', { style: { fontWeight: 600, fontSize: '16px' } }, 'Run AC Loadflow'),
            React.createElement('button', { onClick: () => setOptOpen(false), style: { ...btn, padding: '2px 9px', fontSize: '14px' } }, '✕'),
          ),
          optLoading ? React.createElement('div', { style: { color: 'var(--dsw-alias-label-secondary)' } }, 'Loading…') :
          optError ? React.createElement('pre', { style: { ...mono, maxHeight: '180px', overflow: 'auto' } }, optError) :
          optForm !== null ? React.createElement('div', { style: { display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 } },
            React.createElement('div', { style: { display: 'flex', gap: '2px', borderBottom: '1px solid var(--dsw-alias-border-l1)', marginBottom: '12px' } },
              OPT_TABS.map((t) => {
                const tabDisabled = t[0] === 'adj' && !optForm.includeAdjustments
                return React.createElement('button', {
                  key: t[0],
                  onClick: () => { if (!tabDisabled) setOptTab(t[0]) },
                  disabled: tabDisabled,
                  style: { ...btn, padding: '6px 12px', border: 'none', borderBottom: optTab === t[0] ? '2px solid var(--dsw-alias-brand-primary)' : '2px solid transparent', borderRadius: 0, background: 'transparent', color: optTab === t[0] ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-primary)', fontWeight: optTab === t[0] ? 600 : 400, opacity: tabDisabled ? 0.4 : 1, cursor: tabDisabled ? 'not-allowed' : 'pointer' },
                }, t[1])
              }),
            ),
            React.createElement('div', { style: { flex: '1 1 auto', overflowY: 'auto', minHeight: 0, paddingRight: '4px' } }, renderOptTab()),
            optValidationError !== null ? React.createElement('div', { role: 'alert', style: { marginTop: '10px', fontSize: '12px', color: 'var(--dsw-alias-state-error-primary)' } }, '⚠ ' + optValidationError) : null,
            React.createElement('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '14px', borderTop: '1px solid var(--dsw-alias-border-l1)', paddingTop: '12px' } },
              React.createElement('button', { onClick: () => setOptOpen(false), disabled: optSaving, style: btn }, 'Close'),
              React.createElement('button', { onClick: saveOptions, disabled: optSaving, style: { ...btn, borderColor: 'var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-brand-primary)', opacity: optSaving ? 0.6 : 1 } }, optSaving ? 'Saving…' : 'Save'),
            ),
          ) : null,
        ),
      ) : null

      const reportModal = reportOpen ? React.createElement('div', {
        style: { position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.55)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px' },
        onClick: () => { if (!reportLoading) setReportOpen(false) },
      },
        React.createElement('div', {
          onClick: (e) => e.stopPropagation(),
          style: { background: 'var(--dsw-alias-bg-overlay)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '10px', padding: '16px', width: '100%', maxWidth: '960px', height: '82vh', display: 'flex', flexDirection: 'column' },
        },
          React.createElement('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', marginBottom: '10px' } },
            React.createElement('div', { style: { fontWeight: 600, fontSize: '15px' } }, (reportType === 'aclf' ? 'AC Loadflow Report' : 'NERC TPL-001-5 Report') + (reportName ? ' — ' + reportName : '')),
            React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } },
              React.createElement('button', { onClick: () => setReportView('rendered'), style: { ...btn, padding: '4px 10px', borderColor: reportView === 'rendered' ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l1)' } }, 'Rendered'),
              React.createElement('button', { onClick: () => setReportView('source'), style: { ...btn, padding: '4px 10px', borderColor: reportView === 'source' ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l1)' } }, 'Source'),
              React.createElement('button', { onClick: () => setReportOpen(false), style: { ...btn, padding: '2px 9px', fontSize: '14px' } }, '✕'),
            ),
          ),
          reportLoading ? React.createElement('div', { style: { color: 'var(--dsw-alias-label-secondary)' } }, 'Generating report…') :
          reportError ? React.createElement('pre', { style: { ...mono, flex: '1 1 auto', overflow: 'auto', minHeight: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word', margin: 0 } }, reportError) :
          React.createElement('div', { style: { flex: '1 1 auto', overflowY: 'auto', minHeight: 0, fontSize: '13px', lineHeight: '1.55' } },
            reportView === 'source'
              ? React.createElement('pre', { style: { ...mono, whiteSpace: 'pre-wrap', wordBreak: 'break-word', margin: 0 } }, reportMarkdown || '')
              : React.createElement('div', null, renderMarkdown(reportMarkdown || '')),
          ),
        ),
      ) : null

      if (activated === null) {
        return React.createElement('div', { style: { padding: '20px', color: 'var(--dsw-alias-label-secondary)' } }, 'Checking workspace…')
      }
      if (activated === false) {
        return React.createElement('div', { style: { padding: '20px', color: 'var(--dsw-alias-label-secondary)' } }, 'InterPSS is not available in this workspace. Please install iPSS Agent from GitHub first')
      }

      const diagramTipEl = diagramTip ? React.createElement('div', {
        style: {
          position: 'fixed', left: diagramTip.x + 12, top: diagramTip.y + 12,
          background: 'var(--dsw-alias-bg-overlay)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '6px',
          padding: '8px 10px', fontSize: '11px', lineHeight: '1.5', whiteSpace: 'pre',
          color: 'var(--dsw-alias-label-primary)', zIndex: 10000, pointerEvents: 'none',
          boxShadow: '0 4px 16px rgba(0,0,0,0.4)', maxWidth: '320px',
        },
      }, diagramTip.text) : null

      const caSummary = caResult && typeof caResult.caSummary === 'string' ? caResult.caSummary : null
      const hasNetworkInfo = !!caseNetworkInfo
      const hasCaInfo = !!caSummary
      const showInfoTabs = hasNetworkInfo || hasCaInfo
      const activeInfoTab = (infoTab === 'ca' && hasCaInfo) || !hasNetworkInfo ? 'ca' : 'network'
      const infoTabButton = (key, label) => React.createElement('button', {
        key: key,
        onClick: () => setInfoTab(key),
        style: { ...btn, padding: '5px 12px', border: 'none', borderBottom: activeInfoTab === key ? '2px solid var(--dsw-alias-brand-primary)' : '2px solid transparent', borderRadius: 0, background: 'transparent', color: activeInfoTab === key ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-primary)', fontWeight: activeInfoTab === key ? 600 : 400 },
      }, label)
      const infoTabsPanel = showInfoTabs ? React.createElement('div', { style: { marginTop: '16px' } },
        React.createElement('div', { style: { display: 'flex', gap: '2px', borderBottom: '1px solid var(--dsw-alias-border-l1)', marginBottom: '8px' } },
          hasNetworkInfo ? infoTabButton('network', 'Network info') : null,
          hasCaInfo ? infoTabButton('ca', 'CA info') : null,
        ),
        React.createElement('pre', { style: { ...mono, ...panel, marginTop: 0, maxHeight: '340px' } }, activeInfoTab === 'ca' ? caSummary : caseNetworkInfo),
      ) : null

      const caPanel = (caResult !== null || caError !== null) ? React.createElement('div', { style: { marginTop: '16px' } },
        caResult !== null ? React.createElement('div', null,
          // The success line names the net it screened (0.9.17): a working copy that carries a
          // redispatch or an AC solve is a different operating point from the stored base case.
          React.createElement('div', { style: { color: 'var(--dsw-alias-state-success-primary)', fontWeight: 600, marginBottom: '8px' } },
            '✓ Contingency analysis complete' +
              (caResult.net === 'copy' ? ' · screened: working copy'
                : caResult.net === 'base' ? ' · screened: basecase' : '')),
          caShowRaw ? React.createElement('pre', {
            style: { ...mono, ...panel, maxHeight: '240px' },
          }, '--- stdout ---\n' + (caResult.stdout || '') + '\n\n--- stderr ---\n' + (caResult.stderr || '')) : null,
        ) : null,
        caError !== null ? React.createElement('pre', { style: { ...mono, ...panel, maxHeight: '200px', marginTop: 0 } }, '⚠ ' + caError) : null,
      ) : null

      return React.createElement('div', { style: { padding: '20px', maxWidth: '860px' } },
        React.createElement('h2', { style: { margin: '0 0 4px' } }, 'InterPSS'),
        React.createElement('p', { style: { margin: '0 0 16px', color: 'var(--dsw-alias-label-secondary)' } }, 'Power system simulation in the native AI env and a local sandbox.'),
        React.createElement('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '8px' } },
          React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' } }, caseRow),
          caseInputRow ? React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', width: '100%' } }, caseInputRow) : null,
          React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' } }, actionRow),
        ),
        picker,
        infoTabsPanel,
        caPanel,
        body,
        csvPanel,
        connModal,
        ctxMenuEl,
        caModal,
        optModal,
        reportModal,
        diagramTipEl,
      )
    }

    // --- Diagram tab --------------------------------------------------------
    // The one-line diagram of the case selected in the InterPSS tab, as its own
    // conversation view (order 2, between InterPSS and Trajectory) — one `readDrawio` RPC,
    // the self-contained SVG renderer, pan/zoom and the bus/branch tooltips, laid out
    // full-size. Since 0.6.9 it is the ONLY preview surface: the InterPSS tab's action row
    // no longer carries a **Diagram** button, and the modal that button opened is gone.
    // The case is deliberately NOT chosen here: the view follows the shared selection, so
    // the two tabs cannot disagree about the current case, and it adds no Host endpoint.
    function DiagramView(props) {
      const sessionId = props && props.sessionId
      const callRemote = props && props.callRemote
      const [caseInput, setCaseInput] = React.useState(selectedCaseInput)
      const [files, setFiles] = React.useState(null)
      const [filesLoading, setFilesLoading] = React.useState(false)
      const [filesError, setFilesError] = React.useState(null)
      const [path, setPath] = React.useState('')
      const [xml, setXml] = React.useState('')
      const [scene, setScene] = React.useState(null)
      const [loading, setLoading] = React.useState(false)
      const [error, setError] = React.useState(null)
      const [resultDir, setResultDir] = React.useState(null)
      // Convergence of the result set the drawing is annotated from (0.9.27): `checkResult` parses it
      // out of the network-info text, so the toolbar can state it beside the flag counts.
      const [converged, setConverged] = React.useState(null)
      // Which result set the drawing annotates: the case's own `result/` (base case) or the
      // working copy's `result/copied/<stem>_copy_*` tables. Independent of what is open.
      const [resultSource, setResultSource] = React.useState('base')
      // Whether `<case>/result/copied` exists at all: without it the Copy entry is disabled
      // rather than silently selecting an empty result set.
      const [copyDirAvailable, setCopyDirAvailable] = React.useState(false)
      const [branchFile, setBranchFile] = React.useState(null)
      const [busFile, setBusFile] = React.useState(null)
      // Which buses the renderer paints red: a lowercase `busN` -> true lookup built from the bus
      // result table's `VoltMag` column. Empty (or null) means "nothing to annotate", which is
      // also the state when the case has no results at all.
      const [busAlerts, setBusAlerts] = React.useState(null)
      // Pan/zoom of the rendered pane: the visible rectangle in scene coordinates, or null
      // for "fit the whole diagram". Declared with the other state, above every reader.
      const [rect, setRect] = React.useState(null)
      const [dragging, setDragging] = React.useState(false)
      const [tip, setTip] = React.useState(null)
      // Click selection (0.7.13). `selection` is the bus cell or branch pair the drawing marks,
      // `pinnedTip` is its tooltip held at the click point after the hover tip goes away, and
      // `hoverMark` is the light outline on whatever is under the cursor. All three are
      // paint-time only, like the flags and the search: the .drawio never learns any of it.
      const [selection, setSelection] = React.useState(null)
      const [pinnedTip, setPinnedTip] = React.useState(null)
      const [hoverMark, setHoverMark] = React.useState(null)
      // The "edit in the local draw.io app" button: in flight while the Host launches, and the
      // one-line outcome under the toolbar. Neither belongs to a case, so they are cleared when
      // a different diagram is opened.
      const [editBusy, setEditBusy] = React.useState(false)
      const [editMsg, setEditMsg] = React.useState(null)
      // Search and filter (0.6.23). `dialog` is which modal is open; the dialog's own fields are
      // separate from what is APPLIED, so Cancel really does cancel (the applied value is only
      // written by OK). `busMeta` is the case's bus table (area/zone/name per bus), loaded on
      // demand when a dialog opens -- the drawing path itself never waits for it.
      const [dialog, setDialog] = React.useState(null)
      const [searchText, setSearchText] = React.useState('')
      const [searchQuery, setSearchQuery] = React.useState(null)
      const [filterArea, setFilterArea] = React.useState('')
      const [filterZone, setFilterZone] = React.useState('')
      const [filterOutOfBand, setFilterOutOfBand] = React.useState(false)
      // The two flow criteria (0.6.32): "only branches at or above a configured loading".
      const [filterBasecaseLoading, setFilterBasecaseLoading] = React.useState(false)
      const [filterContingencyLoading, setFilterContingencyLoading] = React.useState(false)
      const [filterApplied, setFilterApplied] = React.useState(null)
      const [busMeta, setBusMeta] = React.useState(null)
      const [busMetaLoading, setBusMetaLoading] = React.useState(false)
      // config/net_diagram.json (0.6.26): the flag thresholds and colours the Host hands back, the
      // dialog's draft copy of them, and the flow tables the branch flags are read from. The config
      // read never blocks the drawing: until it lands, the built-in defaults paint what 0.6.24 did.
      const [netConfig, setNetConfig] = React.useState(DRAWIO_NET_DEFAULTS)
      const [netConfigPath, setNetConfigPath] = React.useState('config/net_diagram.json')
      const [netConfigWarning, setNetConfigWarning] = React.useState(null)
      const [netConfigError, setNetConfigError] = React.useState(null)
      const [netConfigSaving, setNetConfigSaving] = React.useState(false)
      const [cfgForm, setCfgForm] = React.useState(null)
      const [conFile, setConFile] = React.useState(null)
      const [branchLoads, setBranchLoads] = React.useState(null)
      const [conLoads, setConLoads] = React.useState(null)
      // The OptAdj result table (`_DF_optadj_branch.csv`) — one file for every mode since 0.9.4 —
      // as an optional tooltip line: the name the case's result folder declares, and its loading map.
      const [optAdjFile, setOptAdjFile] = React.useState(null)
      const [optAdjLoads, setOptAdjLoads] = React.useState(null)
      const [optAdjTypes, setOptAdjTypes] = React.useState(null)
      const canvasRef = React.useRef(null)
      const dragRef = React.useRef(null)
      // The gesture that is currently on the canvas. A press that travels more than a few pixels
      // is a pan, not a click, so the hit areas' onClick cannot select the element the drag
      // started on: `pickRef` records where the press began and whether it moved.
      const pickRef = React.useRef({ moved: false, x: 0, y: 0 })
      // Tooltip data keyed to the SELECTED case: the branch
      // table indexed by bus pair, the canonical BusN spelling the Host matches on, the bus
      // records `busConnections` hands back (filled lazily, one call per bus hovered), the
      // open scene's resolved branch pairs, and what is under the cursor right now so a
      // late answer can be dropped.
      const dataRef = React.useRef({ branch: null, canonical: null, busCache: {}, pairs: null, hovered: null })

      // Follow a case the Host loaded from chat. One shot rather than a poll: this view is
      // unmounted while the Chat view runs a tool, so a fresh mount is exactly the moment
      // the bridge answer can have changed, and the tab needs no timer of its own.
      React.useEffect(() => {
        let alive = true
        callRemote('getBridgeCase', { sessionId }).then(
          (res) => {
            if (!alive || res === null || res === undefined || res.ok !== true) return
            const input = typeof res.case === 'string' ? res.case : ''
            if (input === '' || input === bridgeCaseSeen) return
            bridgeCaseSeen = input
            if (input === selectedCaseInput) return
            adoptSelectedCase(input)
            setCaseInput(input)
          },
          () => {},
        )
        return () => { alive = false }
      }, [])

      // Everything the tab shows is keyed to the selected case: its `diagram/` folder for
      // the picker, and the result tables the tooltips quote. `diagramSeq` drops an answer
      // that arrives after the user has already moved off the case it belongs to.
      React.useEffect(() => {
        const seq = ++diagramSeq
        dataRef.current = { branch: null, canonical: null, busCache: {}, pairs: null, hovered: null }
        setFiles(null)
        setFilesError(null)
        setResultDir(null)
        setResultSource('base')
        setBranchFile(null)
        setBusFile(null)
        setConFile(null)
        setBusAlerts(null)
        setBranchLoads(null)
        setConLoads(null)
        setTip(null)
        setSelection(null)
        setPinnedTip(null)
        setHoverMark(null)
        setPath('')
        setXml('')
        setScene(null)
        setError(null)
        setRect(null)
        if (typeof caseInput !== 'string' || caseInput === '') {
          setFiles([])
          setFilesLoading(false)
          return undefined
        }
        setFilesLoading(true)
        callRemote('listDrawioFiles', { case: caseInput, sessionId }).then(
          (res) => {
            if (seq !== diagramSeq) return
            setFilesLoading(false)
            if (res === null || res === undefined || res.ok !== true) {
              setFiles([])
              setFilesError(res && res.error ? res.error : 'failed to list the case diagrams')
              return
            }
            const list = res.files || []
            setFiles(list)
            const next = drawioTabChoice(list, diagramChoice)
            if (next !== null) openDiagram(next)
          },
          (err) => {
            if (seq !== diagramSeq) return
            setFilesLoading(false)
            setFiles([])
            setFilesError(String(err && err.message ? err.message : err))
          },
        )
        return undefined
      }, [caseInput])

      // The result tables the drawing paints, from the case's own `result/` or the working
      // copy's `result/copied/` set. Switching the source clears the old tables first, so no
      // flag or tooltip describes the other model while the new listing is in flight.
      React.useEffect(() => {
        const seq = ++resultSeq
        setResultDir(null)
        setBranchFile(null)
        setBusFile(null)
        setConFile(null)
        setOptAdjFile(null)
        setBusAlerts(null)
        setBranchLoads(null)
        setConLoads(null)
        setOptAdjLoads(null)
        setOptAdjTypes(null)
        setTip(null)
        setCopyDirAvailable(false)
        setConverged(null)
        if (typeof caseInput !== 'string' || caseInput === '') return undefined
        callRemote('checkResult', { input: caseInput, sessionId, onCopy: resultSource === 'copy' }).then(
          (res) => {
            if (seq !== resultSeq) return
            if (res === null || res === undefined || res.ok !== true) return
            setCopyDirAvailable(res.copyResultExists === true)
            if (res.copyResultExists !== true && resultSource === 'copy') setResultSource('base')
            if (res.exists !== true) return
            setResultDir(typeof res.resultDir === 'string' ? res.resultDir : null)
            setConverged(res.converged === true)
            const files = res.files || []
            const branch = files.find((f) => String(f).indexOf('_DF_branch.csv') !== -1)
            setBranchFile(branch === undefined ? null : branch)
            const bus = files.find((f) => String(f).indexOf('_DF_bus.csv') !== -1)
            setBusFile(bus === undefined ? null : bus)
            const con = files.find((f) => String(f).indexOf('_DF_contingency.csv') !== -1)
            setConFile(con === undefined ? null : con)
            const opt = files.find((f) => String(f).indexOf('_DF_optadj_branch.csv') !== -1)
            setOptAdjFile(opt === undefined ? null : opt)
          },
          () => {},
        )
        return undefined
      }, [caseInput, resultSource])

      // The tooltips quote `<case>/result/<stem>_DF_branch.csv`; index it by bus pair once
      // per result. Read in pages, and the LINES are split here because `readCsv` hands back
      // raw CSV rows while `branchTooltip` wants columns.
      React.useEffect(() => {
        dataRef.current.busCache = {}
        dataRef.current.hovered = null
        dataRef.current.branch = null
        dataRef.current.canonical = null
        if (branchFile === null || resultDir === null) return undefined
        const pair = new Map()
        const canonical = {}
        const allRows = []
        const page = (start, guard) => {
          if (guard > 20) return
          callRemote('readCsv', { path: resultDir + '/' + branchFile, sessionId: sessionId, start: start, limit: 5000 }).then(
            (res) => {
              if (res === null || res === undefined || res.ok !== true) return
              const rows = res.rows || []
              for (const line of rows) allRows.push(line)
              for (const line of rows) {
                const c = String(line).split(',')
                const from = String(c[4] || '').trim()
                const to = String(c[7] || '').trim()
                if (from === '' || to === '') continue
                canonical[from.toLowerCase()] = from
                canonical[to.toLowerCase()] = to
                const key = [from.toLowerCase(), to.toLowerCase()].sort().join('|')
                if (!pair.has(key)) pair.set(key, [])
                pair.get(key).push(c)
              }
              if (res.hasMore === true) { page(start + rows.length, guard + 1); return }
              dataRef.current.branch = pair
              dataRef.current.canonical = canonical
              // The same page loop feeds the base-case flow flags: the percent column and the two
              // bus columns are located by header NAME, so a reordered table cannot flag the wrong
              // branches.
              setBranchLoads(drawioBranchLoads(res.header, allRows))
            },
            () => {},
          )
        }
        page(0, 0)
        return undefined
      }, [branchFile, resultDir])

      // The render-time voltage annotation: read `<case>/result/<stem>_DF_bus.csv` and keep the
      // buses whose `VoltMag` is outside the band config/net_diagram.json sets (0.9-1.1 by default). The columns come from the file's own
      // header (never by position), the ids are lowercased so they match the diagram's `busN`
      // cells, and the paging stops early — a page that has answered for no bus the open scene
      // draws is the common case, which is what keeps a 2000-bus (or 78k-bus) table cheap.
      // Nothing in this path writes: the .drawio stays read-only for the whole feature.
      React.useEffect(() => {
        if (busFile === null || resultDir === null) { setBusAlerts(null); return undefined }
        let alive = true
        const wanted = {}
        if (scene !== null) {
          for (const n of scene.nodes) {
            const id = drawioBusCellId(n)
            if (id !== null) wanted[String(id).toLowerCase()] = true
          }
        }
        const hits = {}
        const page = (start, guard) => {
          if (guard > 20) return
          callRemote('readCsv', { path: resultDir + '/' + busFile, sessionId: sessionId, start: start, limit: 5000 }).then(
            (res) => {
              if (!alive) return
              if (res === null || res === undefined || res.ok !== true) { setBusAlerts(null); return }
              const rows = res.rows || []
              const found = drawioBusAlerts(res.header, rows, wanted,
                [netConfig.Bus_flag_lower_limit, netConfig.Bus_flag_upper_limit])
              for (const id of Object.keys(found)) hits[id] = true
              if (res.hasMore === true) { page(start + rows.length, guard + 1); return }
              setBusAlerts(hits)
            },
            () => { if (alive) setBusAlerts(null) },
          )
        }
        page(0, 0)
        return () => { alive = false }
      }, [busFile, resultDir, scene, netConfig.Bus_flag_lower_limit, netConfig.Bus_flag_upper_limit])

      // config/net_diagram.json (0.6.26), read once per case. It lives at the workspace root and the
      // Host hands back a sanitized copy, so this side never has to trust the file; a failure keeps
      // the built-in defaults and the diagram still draws.
      React.useEffect(() => {
        let alive = true
        callRemote('getNetDiagramOptions', { sessionId: sessionId }).then(
          (res) => {
            if (!alive) return
            if (res === null || res === undefined || res.ok !== true) {
              setNetConfigWarning(res && res.error ? String(res.error) : null)
              return
            }
            setNetConfig(drawioNetConfig(res.config))
            setNetConfigPath(typeof res.path === 'string' && res.path !== '' ? res.path : 'config/net_diagram.json')
            setNetConfigWarning(res.warning ? String(res.warning) : null)
          },
          (err) => { if (alive) setNetConfigWarning(String(err && err.message ? err.message : err)) },
        )
        return () => { alive = false }
      }, [caseInput])

      // The contingency flow flags: the CA result table, when the case has one. Its BranchID is
      // `Bus1001->Bus1064(1)`, so the pair is the head of the string; the loading column is located
      // by name like every other table read here.
      React.useEffect(() => {
        if (conFile === null || resultDir === null) { setConLoads(null); return undefined }
        let alive = true
        const all = []
        const page = (start, guard) => {
          if (guard > 20) return
          callRemote('readCsv', { path: resultDir + '/' + conFile, sessionId: sessionId, start: start, limit: 5000 }).then(
            (res) => {
              if (!alive) return
              if (res === null || res === undefined || res.ok !== true) { setConLoads(null); return }
              const rows = res.rows || []
              for (const line of rows) all.push(line)
              if (res.hasMore === true) { page(start + rows.length, guard + 1); return }
              setConLoads(drawioContingencyLoads(res.header, all))
            },
            () => { if (alive) setConLoads(null) },
          )
        }
        page(0, 0)
        return () => { alive = false }
      }, [conFile, resultDir])

      // The OptAdj loadings, one effect per mode: the same paged read as the contingency table, with
      // the map keyed by bus pair and carrying the worst post-redispatch loading. An absent file (or
      // a failed read) simply leaves the map null, which is what keeps the tooltip line optional.
      React.useEffect(() => {
        if (optAdjFile === null || resultDir === null) { setOptAdjLoads(null); setOptAdjTypes(null); return undefined }
        let alive = true
        const all = []
        const page = (start, guard) => {
          if (guard > 20) return
          callRemote('readCsv', { path: resultDir + '/' + optAdjFile, sessionId: sessionId, start: start, limit: 5000 }).then(
            (res) => {
              if (!alive) return
              if (res === null || res === undefined || res.ok !== true) { setOptAdjLoads(null); setOptAdjTypes(null); return }
              const rows = res.rows || []
              for (const line of rows) all.push(line)
              if (res.hasMore === true) { page(start + rows.length, guard + 1); return }
              // One pass serves both: the numbers the flags/filters use and the family each
              // branch's worst row came from, which is what the tooltip label reads.
              const entries = drawioOptAdjEntries(res.header, all)
              const loads = {}
              const types = {}
              for (const key of Object.keys(entries)) {
                loads[key] = entries[key].pct
                types[key] = entries[key].type
              }
              setOptAdjLoads(loads)
              setOptAdjTypes(types)
            },
            () => { if (alive) { setOptAdjLoads(null); setOptAdjTypes(null) } },
          )
        }
        page(0, 0)
        return () => { alive = false }
      }, [optAdjFile, resultDir])

      // The preview's read: fetch the .drawio, decode it
      // (plain or compressed) and resolve element -> branch once, not on every repaint.
      // `diagramLoadSeq` drops a diagram the user has already switched away from.
      function openDiagram(next) {
        if (typeof next !== 'string' || next === '') return
        diagramChoice = next
        const seq = ++diagramLoadSeq
        setPath(next)
        setXml('')
        setScene(null)
        setError(null)
        setRect(null)
        setEditMsg(null)
        setLoading(true)
        callRemote('readDrawio', { path: next, sessionId }).then(
          (res) => {
            if (res === null || res === undefined || res.ok !== true) {
              throw new Error(res && res.error ? res.error : 'failed to read the diagram')
            }
            if (seq !== diagramLoadSeq) return null
            setXml(res.xml)
            return diagramXmlFrom(res.xml)
          },
        ).then(
          (text) => {
            if (text === null || seq !== diagramLoadSeq) return
            const parsed = parseDrawioScene(text)
            dataRef.current.pairs = drawioBranchPairs(parsed)
            setScene(parsed)
            setLoading(false)
          },
          (err) => {
            if (seq !== diagramLoadSeq) return
            setLoading(false)
            setError(String(err && err.message ? err.message : err))
          },
        )
      }

      // --- Tooltips and selection (0.7.13) ------------------------------------
      function branchPath() {
        return branchFile === null || resultDir === null ? null : resultDir + '/' + branchFile
      }

      function showTip(text, e) {
        setTip({ text: text, x: e.clientX, y: e.clientY })
      }
      function moveTip(e) {
        setTip((t) => (t ? { text: t.text, x: e.clientX, y: e.clientY } : t))
      }
      // Leaving the hit area ends the HOVER tip and its outline. The pinned tooltip of a
      // selection is a different piece of state and comes back as soon as the hover tip goes.
      function hideTip() {
        setTip(null)
        setHoverMark(null)
      }
      function clearSelection() {
        setSelection(null)
        setPinnedTip(null)
      }

      // Hand the open diagram to the local draw.io app. The browser cannot start a process, so
      // the Host does it — and `open` reports success as soon as the OS has the file, so a
      // success here means "launched", never "saved". A failure prints the Host's own reason
      // (which launcher it tried, and what that launcher said) instead of a bare error.
      function openInDrawio() {
        if (path === '' || editBusy) return
        setEditBusy(true)
        setEditMsg(null)
        const target = path
        callRemote('openDrawio', { path: target, sessionId }).then(
          (res) => {
            setEditBusy(false)
            if (res !== null && res !== undefined && res.ok === true) {
              setEditMsg({ ok: true, text: 'Launched draw.io' + (res.launcher ? ' (' + res.launcher + ')' : '') })
              return
            }
            setEditMsg({ ok: false, text: 'Could not launch draw.io: ' + (res && res.error ? res.error : 'unknown error') })
          },
          (err) => {
            setEditBusy(false)
            setEditMsg({ ok: false, text: 'Could not launch draw.io: ' + String(err && err.message ? err.message : err) })
          },
        )
      }

      // The bus tooltip the connection diagram shows, plus the one line that explains a red bar.
      // A colour alone is not accessible, and this is the surface a reader already opens for a bus.
      function diagramBusText(record) {
        const text = busTooltip(record)
        if (busAlerts === null) return text
        const id = record !== null && record !== undefined && record.id !== undefined ? String(record.id).toLowerCase() : ''
        if (id === '' || busAlerts[id] !== true) return text
        return text + '\n⚠ |V| outside ' + netConfig.Bus_flag_lower_limit + '\u2013' + netConfig.Bus_flag_upper_limit + ' pu'
      }

      // A cache hit answers immediately. Otherwise the bus identifies itself with the fallback
      // text while one call fills the cache for it AND its branch neighbours; `then` is called
      // again with the full record, and the third argument says which call it is so the caller
      // can guard its own identity (what is under the cursor, or what is selected).
      function loadBusText(nodeId, then) {
        const data = dataRef.current
        const busId = drawioCanonicalBusId(data.canonical, nodeId)
        const known = data.busCache[busId]
        if (known !== undefined) {
          then(busId, diagramBusText(known), true)
          return
        }
        then(busId, drawioFallbackTip(String(busId), data.branch !== null), true)
        const target = branchPath()
        if (target === null) return
        callRemote('busConnections', { busId: busId, path: target, sessionId: sessionId }).then(
          (res) => {
            if (res === null || res === undefined || res.ok !== true) return
            for (const rec of (res.busRecords || [])) data.busCache[rec.id] = rec
            const filled = data.busCache[busId]
            if (filled !== undefined) then(busId, diagramBusText(filled), false)
          },
          () => {},
        )
      }

      // The hover tip: rewritten only while that same bus is still the one under the cursor.
      function diagramBusTip(nodeId, event) {
        const data = dataRef.current
        setHoverMark({ kind: 'bus', id: nodeId })
        loadBusText(nodeId, (busId, text, immediate) => {
          if (immediate) {
            data.hovered = { kind: 'bus', id: busId }
            showTip(text, event)
            return
          }
          const now = data.hovered
          if (now === null || now.kind !== 'bus' || now.id !== busId) return
          setTip((t) => (t === null ? t : { text: text, x: t.x, y: t.y }))
        })
      }

      // The branch tooltip: an edge, either half of a transformer chain, or the symbol itself.
      // Parallel circuits between one bus pair all match and are rendered one block each.
      function branchTipText(key) {
        const data = dataRef.current
        const rows = data.branch === null || data.branch === undefined ? undefined : data.branch.get(key)
        const contingency = conLoads === null || conLoads === undefined ? null : conLoads[key]
        const optAdj = optAdjLoads === null || optAdjLoads === undefined ? null : optAdjLoads[key]
        const optAdjType = optAdjTypes === null || optAdjTypes === undefined ? null : optAdjTypes[key]
        return rows === undefined || rows.length === 0
          ? drawioFallbackTip(drawioPairLabel(key), data.branch !== null)
          : rows.map((r) => branchTooltip(r, {
            contingencyLoading: contingency, optAdjLoading: optAdj, optAdjType: optAdjType,
          })).join('\n\n')
      }

      function diagramBranchTip(key, event) {
        dataRef.current.hovered = { kind: 'branch', key: key }
        setHoverMark({ kind: 'branch', key: key })
        showTip(branchTipText(key), event)
      }

      // The click handlers. The pinned tip carries the selection's key, so a late bus answer can
      // only rewrite the tip of the element that is still selected -- never one the user has
      // already moved off. The click point is the anchor: the tip stays there while the hover tip
      // follows the cursor, and comes back when the cursor leaves the drawing's elements.
      function selectBus(nodeId, event) {
        const key = String(nodeId)
        const target = { kind: 'bus', id: nodeId }
        setSelection(target)
        setTip(null)
        setHoverMark(target)
        loadBusText(nodeId, (busId, text, immediate) => {
          if (immediate) {
            setPinnedTip({ key: key, text: text, x: event.clientX, y: event.clientY })
            return
          }
          setPinnedTip((t) => (t === null || t.key !== key ? t : { key: key, text: text, x: t.x, y: t.y }))
        })
      }

      function selectBranch(key, event) {
        const target = { kind: 'branch', key: key }
        setSelection(target)
        setTip(null)
        setHoverMark(target)
        setPinnedTip({ key: key, text: branchTipText(key), x: event.clientX, y: event.clientY })
      }

      // A hit area's click. A press that travelled is a pan, never a selection; a real click
      // selects the element and stops the event before the canvas's clear-on-click sees it.
      function pickTarget(target, event) {
        if (event !== null && event !== undefined && typeof event.stopPropagation === 'function') event.stopPropagation()
        if (pickRef.current.moved) return
        if (target.kind === 'bus') selectBus(target.id, event)
        else if (target.kind === 'branch') selectBranch(target.key, event)
      }

      // --- Pan / zoom ---------------------------------------------------------
      // One SVG with a moving viewBox: the wheel zooms about the
      // cursor, dragging pans, and Fit returns to the scene's own viewBox.
      function currentRect() {
        if (scene === null) return null
        return rect === null ? drawioFitRect(scene.viewBox) : rect
      }

      function metrics(r) {
        const el = canvasRef.current
        if (el === null || typeof el.getBoundingClientRect !== 'function') return null
        const box = el.getBoundingClientRect()
        if (!(box.width > 0) || !(box.height > 0)) return null
        const scale = Math.min(box.width / r.w, box.height / r.h)
        if (!Number.isFinite(scale) || scale <= 0) return null
        return { box: box, scale: scale, offX: (box.width - r.w * scale) / 2, offY: (box.height - r.h * scale) / 2 }
      }

      // `preserveAspectRatio="xMidYMid meet"` letterboxes the scene inside the element, so
      // the anchor is computed through the box actually drawn — the smaller of the two
      // ratios, centred — not the element's own box.
      function applyZoom(factor, clientX, clientY) {
        const r = currentRect()
        if (r === null) return
        const limits = drawioZoomLimits(scene.viewBox)
        const m = metrics(r)
        if (m === null) { setRect(drawioZoomRect(r, factor, 0.5, 0.5, limits)); return }
        const sx = r.x + (clientX - m.box.left - m.offX) / m.scale
        const sy = r.y + (clientY - m.box.top - m.offY) / m.scale
        setRect(drawioZoomRect(r, factor, (sx - r.x) / r.w, (sy - r.y) / r.h, limits))
      }

      function stepZoom(factor) {
        const r = currentRect()
        if (r === null) return
        setRect(drawioZoomRect(r, factor, 0.5, 0.5, drawioZoomLimits(scene.viewBox)))
      }

      // A percentage picked from the readout sets that zoom level about the centre of what is on
      // screen. The height comes from the scene's own aspect (not the rect's), so a sequence of
      // picks cannot drift the view into a letterbox, and the width is clamped by the same limits
      // the wheel uses -- which is why an extreme pick lands on the limit and the readout then
      // shows that limit rather than the number that was asked for.
      function setZoomPercent(pct) {
        if (scene === null || !Number.isFinite(pct) || pct <= 0) return
        const r = currentRect()
        if (r === null) return
        const vb = scene.viewBox
        const limits = drawioZoomLimits(vb)
        const w = Math.min(limits.maxW, Math.max(limits.minW, vb.w * 100 / pct))
        const h = w * (vb.h / vb.w)
        const cx = r.x + r.w / 2
        const cy = r.y + r.h / 2
        setRect({ x: cx - w / 2, y: cy - h / 2, w: w, h: h })
      }

      function fit() {
        setRect(null)
        dragRef.current = null
        setDragging(false)
      }

      // Registered natively rather than as onWheel so preventDefault is permitted: React
      // delegates wheel passively, which would scroll the panel while zooming.
      React.useEffect(() => {
        if (scene === null) return undefined
        const el = canvasRef.current
        if (el === null || typeof el.addEventListener !== 'function') return undefined
        const onWheel = (e) => {
          if (e.preventDefault) e.preventDefault()
          applyZoom(drawioWheelFactor(e.deltaY), e.clientX, e.clientY)
        }
        el.addEventListener('wheel', onWheel, { passive: false })
        return () => el.removeEventListener('wheel', onWheel)
      }, [scene, rect])

      // A tip must not outlive the diagram it describes, and neither may a selection: both are
      // coordinates and cells of the file that is going away.
      React.useEffect(() => {
        setTip(null)
        setSelection(null)
        setPinnedTip(null)
        setHoverMark(null)
        dataRef.current.hovered = null
        return undefined
      }, [path])

      function pointerDown(e) {
        pickRef.current = { moved: false, x: e.clientX, y: e.clientY }
        const r = currentRect()
        if (r === null) return
        const m = metrics(r)
        if (m === null) return
        dragRef.current = { x: e.clientX, y: e.clientY, scale: m.scale }
        setDragging(true)
        if (e.preventDefault) e.preventDefault()
      }

      function pointerMove(e) {
        // A press that travels more than a few pixels is a pan: the click that ends it must not
        // select whatever the drag happened to start on.
        const pick = pickRef.current
        if (pick !== null && (Math.abs(e.clientX - pick.x) > 4 || Math.abs(e.clientY - pick.y) > 4)) pick.moved = true
        const r = currentRect()
        const drag = dragRef.current
        if (r === null || drag === null) return
        const dx = (e.clientX - drag.x) / drag.scale
        const dy = (e.clientY - drag.y) / drag.scale
        dragRef.current = { x: e.clientX, y: e.clientY, scale: drag.scale }
        setRect(drawioPanRect(r, -dx, -dy))
      }

      function pointerUp() {
        dragRef.current = null
        setDragging(false)
      }

      // A click on the paper (not on a hit area, which stops the event) clears the selection.
      // Pressing Escape does the same, and both leave the diagram itself untouched.
      function canvasClick() {
        if (pickRef.current.moved) return
        clearSelection()
      }
      function canvasKeyDown(e) {
        if (e.key === 'Escape') clearSelection()
      }

      const fileCount = files === null ? 0 : files.length
      const selectStyle = { padding: '0 10px', borderRadius: '6px', border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)', height: '30px', boxSizing: 'border-box', maxWidth: '420px' }

      // The tab's top row: the case it follows on the left, and the one control that leaves the
      // app — the draw.io edit button — in the upper-right corner. The button is deliberately
      // NOT in the toolbar below (that row is view/zoom only) and deliberately not on a row of
      // its own at the bottom: the drawing is taller than the panel, so a bottom row lands below
      // the fold and the button looks like it vanished (0.6.13) or has to be pinned with sticky
      // (0.6.14). The header keeps it in view, beside the drawing's own controls.
      const editControls = path !== ''
        ? React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
          editMsg !== null ? React.createElement('span', {
            style: { fontSize: '12px', maxWidth: '360px', textAlign: 'right', color: editMsg.ok ? 'var(--dsw-alias-label-secondary)' : 'var(--dsw-alias-state-error-primary)' },
          }, editMsg.text) : null,
          React.createElement('button', {
            onClick: openInDrawio,
            disabled: editBusy,
            title: 'Edit this diagram in the local draw.io app',
            'aria-label': 'Edit this diagram in the local draw.io app',
            style: { ...btn, padding: '4px 7px', display: 'inline-flex', alignItems: 'center', opacity: editBusy ? 0.6 : 1, cursor: editBusy ? 'progress' : 'pointer' },
          }, drawioAppIcon),
          // The gear (0.6.26): config/net_diagram.json, the flag thresholds and colours the
          // drawing below is painted with. It sits in this row, not the toolbar, so the toolbar's
          // controls stay the ones the mock specifies.
          React.createElement('button', {
            onClick: openConfig,
            title: 'One-line diagram config options',
            'aria-label': 'One-line diagram config options',
            style: { ...btn, padding: '4px 7px', display: 'inline-flex', alignItems: 'center' },
          }, drawioGearIcon),
        )
        : null

      // --- search and filter (0.6.23) -----------------------------------------
      // Both dialogs need the case's bus table (area, zone, and a name to search on), so it is
      // fetched once, on demand: opening either dialog starts the read and OK stays disabled until
      // it lands. The drawing path itself never waits for it, so a 78k-bus case still opens fast.
      function ensureBusMeta() {
        if (busMeta !== null || busMetaLoading || busFile === null || resultDir === null) return
        setBusMetaLoading(true)
        let acc = { areas: [], zones: [], ofBus: {} }
        const page = (start, guard) => {
          if (guard > 20) {
            setBusMeta(acc)
            setBusMetaLoading(false)
            return
          }
          callRemote('readCsv', { path: resultDir + '/' + busFile, sessionId: sessionId, start: start, limit: 5000 }).then(
            (res) => {
              if (res === null || res === undefined || res.ok !== true) { setBusMetaLoading(false); return }
              const rows = res.rows || []
              acc = drawioBusMeta(res.header, rows, acc)
              if (res.hasMore === true) { page(start + rows.length, guard + 1); return }
              setBusMeta(acc)
              setBusMetaLoading(false)
            },
            () => setBusMetaLoading(false),
          )
        }
        page(0, 0)
      }

      function openSearch() {
        setSearchText(searchQuery === null ? '' : searchQuery)
        setDialog('search')
        ensureBusMeta()
      }

      function openFilter() {
        const f = filterApplied === null
          ? { area: '', zone: '', outOfBand: false, basecaseLoading: false, contingencyLoading: false }
          : filterApplied
        setFilterArea(f.area === undefined || f.area === null ? '' : String(f.area))
        setFilterZone(f.zone === undefined || f.zone === null ? '' : String(f.zone))
        setFilterOutOfBand(f.outOfBand === true)
        setFilterBasecaseLoading(f.basecaseLoading === true)
        setFilterContingencyLoading(f.contingencyLoading === true)
        setDialog('filter')
        ensureBusMeta()
      }

      function closeDialog() {
        setDialog(null)
      }

      // OK is what applies: the dialog's fields are the draft, so closing with Cancel leaves the
      // drawing exactly as it was.
      function applySearch() {
        const q = String(searchText).trim()
        const next = q === '' ? null : q
        setSearchQuery(next)
        // 0.6.37: what the search selects comes to the middle of the view. Read here, on the
        // deliberate act, and not in an effect keyed on the query -- an effect would re-centre on
        // every later render and undo the pan the moment the user looked somewhere else. A FITTED
        // view (`rect === null`) is left alone: the whole drawing is on screen, so there is nothing
        // to move, and a window equal to the whole page would only cost the picker its `Fit` entry.
        if (next !== null && scene !== null && rect !== null) {
          const hits = drawioSearchHits(next, scene.nodes, scene.edges, busNames)
          if (hits.nBus + hits.nBranch > 0) setRect(drawioCentreRect(scene, rect, hits))
        }
        setDialog(null)
      }

      function applyFilter() {
        const next = { area: filterArea, zone: filterZone, outOfBand: filterOutOfBand,
          basecaseLoading: filterBasecaseLoading, contingencyLoading: filterContingencyLoading }
        setFilterApplied(next.area === '' && next.zone === '' && next.outOfBand !== true
          && next.basecaseLoading !== true && next.contingencyLoading !== true ? null : next)
        setDialog(null)
      }

      // The gear dialog (0.6.26). The form is a draft, like the filter's: only OK sanitizes and
      // saves, and the drawing's flags follow the saved values when the Host answers.
      function openConfig() {
        setCfgForm(drawioNetConfig(netConfig))
        setNetConfigError(null)
        setDialog('config')
      }

      function applyConfig() {
        const errors = drawioNetConfigErrors(cfgForm)
        const keys = Object.keys(errors)
        if (keys.length > 0) {
          setNetConfigError('check ' + keys.length + (keys.length === 1 ? ' field: ' : ' fields: ') + keys.join(', '))
          return
        }
        setNetConfigSaving(true)
        setNetConfigError(null)
        callRemote('saveNetDiagramOptions', { config: cfgForm, sessionId: sessionId }).then(
          (res) => {
            setNetConfigSaving(false)
            if (res !== null && res !== undefined && res.ok === true) {
              setNetConfig(drawioNetConfig(res.config === undefined ? cfgForm : res.config))
              setNetConfigWarning(null)
              setDialog(null)
              return
            }
            setNetConfigError(res && res.error ? String(res.error) : 'failed to save ' + netConfigPath)
          },
          (err) => { setNetConfigSaving(false); setNetConfigError(String(err && err.message ? err.message : err)) },
        )
      }

      function clearSearchFilter() {
        setSearchQuery(null)
        setSearchText('')
        setFilterApplied(null)
      }

      // Both are pure functions of the scene plus the bus table, recomputed per render. Nothing
      // here writes: the highlight and the hiding are paint-time, like the voltage alert.
      const busNames = busMeta === null ? null : (function () {
        const names = {}
        for (const key of Object.keys(busMeta.ofBus)) names[key] = busMeta.ofBus[key].name
        return names
      })()
      // What the flow filters measure a branch by: its base-case loading, raised to the OptAdj
      // loading when the copy's table reports a worse one (0.9.6). The flags go one step further and
      // also fold in the contingency table (0.9.7) -- one worst loading per branch, two severities.
      // The toolbar's "no branch table yet" gating still reads `branchLoads`, which is about the ACLF
      // table itself.
      const effectiveBranchLoads = drawioMergedLoadings(branchLoads, optAdjLoads)
      const flagLoads = drawioMergedLoadings(effectiveBranchLoads, conLoads)
      const searchHits = searchQuery === null || scene === null
        ? null : drawioSearchHits(searchQuery, scene.nodes, scene.edges, busNames)
      const filterHits = filterApplied === null || scene === null
        ? null : drawioFilterHidden(filterApplied, scene.nodes, scene.edges, busMeta, busAlerts, netConfig,
          effectiveBranchLoads, conLoads)
      // Everything that colours a cell, merged here rather than in the renderer, so precedence is
      // one readable rule: the flags first (bus, then base case, then contingency -- the last wins
      // inside drawioFlagPaint), and the search blue over the top, because a search is the
      // deliberate act. The renderer only sees cell id -> colour.
      const flagPaint = scene === null
        ? null : drawioFlagPaint(scene.nodes, scene.edges, netConfig, busAlerts, flagLoads)
      const paintMap = drawioMergedPaint(flagPaint, searchHits, DRAWIO_MATCH_FILL)
      // The status line's counts, per family, with the thresholds the config set.
      // Built once per scene (not per zoom): two path strings for the whole drawing, or null when
      // there is nothing to show.
      const birdseyePaths = scene === null ? null : drawioBirdseyePaths(scene)
      // A click or drag on the thumbnail puts the same-size window where it landed, held inside the
      // drawing.
      function centreFromBirdseye(e) {
        if (scene === null || birdseyePaths === null) return
        const el = e && e.currentTarget !== undefined && e.currentTarget !== null ? e.currentTarget : null
        if (el === null || typeof el.getBoundingClientRect !== 'function') return
        const box = el.getBoundingClientRect()
        if (box.width <= 0 || box.height <= 0) return
        const vb = scene.viewBox
        // The svg meets the scene into its box, so the drawn area is inset when the aspects differ:
        // measure the scene's own edges by where the viewBox corners land.
        const scale = Math.min(box.width / vb.w, box.height / vb.h)
        const drawW = vb.w * scale
        const drawH = vb.h * scale
        const left = box.left + (box.width - drawW) / 2
        const top = box.top + (box.height - drawH) / 2
        const fx = (e.clientX - left) / (drawW || 1)
        const fy = (e.clientY - top) / (drawH || 1)
        setRect(drawioBirdseyeRect(scene, currentRect(), fx, fy))
      }

      const flagCounts = (function () {
        const buses = busAlerts === null ? 0 : Object.keys(busAlerts).length
        const above = (loads, threshold) => (loads === null || loads === undefined ? 0
          : Object.keys(loads).filter((k) => loads[k] >= threshold).length)
        const heavy = above(flagLoads, netConfig.Branch_flow_heavy_flag_percent)
        const over = above(flagLoads, netConfig.Branch_flow_overlimit_flag_percent)
        if (buses + heavy + over === 0) return null
        const parts = []
        if (buses > 0) parts.push(buses + (buses === 1 ? ' bus ' : ' buses ') + netConfig.Bus_flag_lower_limit + '\u2013' + netConfig.Bus_flag_upper_limit + ' pu')
        if (heavy > 0) parts.push(heavy + (heavy === 1 ? ' branch ' : ' branches ') + '\u2265' + netConfig.Branch_flow_heavy_flag_percent + '%')
        if (over > 0) parts.push(over + ' over limit \u2265' + netConfig.Branch_flow_overlimit_flag_percent + '%')
        return 'flags: ' + parts.join(' \u00b7 ')
      })()
      // The dialog's own message previews the DRAFT, so changing Area or Zone updates it immediately
      // (0.6.24). The drawing still waits for OK: only the sentence is live.
      const draftHits = scene === null
        ? null : drawioFilterHidden({ area: filterArea, zone: filterZone, outOfBand: filterOutOfBand,
          basecaseLoading: filterBasecaseLoading, contingencyLoading: filterContingencyLoading },
        scene.nodes, scene.edges, busMeta, busAlerts, netConfig, effectiveBranchLoads, conLoads)
      const statusText = searchHits !== null
        ? (searchHits.nBus + searchHits.nBranch === 0
          ? 'no match'
          : searchHits.nBus + (searchHits.nBus === 1 ? ' bus' : ' buses')
            + (searchHits.nBranch > 0
              ? ', ' + searchHits.nBranch + (searchHits.nBranch === 1 ? ' branch' : ' branches') : ''))
        : (filterHits !== null && filterHits.label !== '' ? 'filter: ' + filterHits.label : null)
      // A filter that names an area or a zone cannot be applied before the bus table arrives.
      const filterNeedsMeta = filterArea !== '' || filterZone !== ''

      const dialogShell = (title, bodyEl, onOk, okDisabled) => React.createElement('div', {
        style: { position: 'fixed', inset: 0, background: 'rgba(0, 0, 0, 0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50 },
      }, React.createElement('div', {
        role: 'dialog',
        'aria-label': title,
        style: { background: 'var(--dsw-alias-bg-overlay)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '10px', padding: '18px', width: '100%', maxWidth: '440px', display: 'flex', flexDirection: 'column', gap: '12px', boxShadow: '0 8px 30px rgba(0, 0, 0, 0.35)' },
      },
        React.createElement('div', { style: { fontSize: '14px', fontWeight: 600 } }, title),
        bodyEl,
        React.createElement('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px' } },
          React.createElement('button', { key: 'cancel', onClick: closeDialog, style: { ...btn, padding: '5px 14px' } }, 'Cancel'),
          React.createElement('button', {
            key: 'ok', onClick: onOk, disabled: okDisabled === true,
            style: { ...btn, padding: '5px 14px', borderColor: 'var(--dsw-alias-brand-primary)', opacity: okDisabled === true ? 0.5 : 1 },
          }, 'OK'),
        ),
      ))

      // The diagram-config dialog wears the Run Contingency Analysis dialog's type scale and
      // button weight (title 16/600, section titles 15/600, 14 px primary labels, brand-text OK)
      // while keeping its narrower 440 px column: the user asked for one settings family, not a
      // second look. Search/Filter keep the compact shell above.
      const cfgDialogShell = (title, bodyEl, onOk, okDisabled) => React.createElement('div', {
        style: { position: 'fixed', inset: 0, background: 'rgba(0, 0, 0, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999, padding: '24px' },
        onClick: () => { if (okDisabled !== true) closeDialog() },
      }, React.createElement('div', {
        role: 'dialog',
        'aria-label': title,
        onClick: (e) => e.stopPropagation(),
        style: { background: 'var(--dsw-alias-bg-overlay)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '10px', padding: '22px', width: '100%', maxWidth: '440px', maxHeight: '86vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '16px', boxShadow: '0 8px 30px rgba(0, 0, 0, 0.35)' },
      },
        React.createElement('div', { style: { fontSize: '16px', fontWeight: 600 } }, title),
        bodyEl,
        React.createElement('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px', borderTop: '1px solid var(--dsw-alias-border-l1)', paddingTop: '16px' } },
          React.createElement('button', { key: 'cancel', onClick: closeDialog, disabled: okDisabled === true, style: { ...btn, padding: '6px 22px', opacity: okDisabled === true ? 0.6 : 1 } }, 'Cancel'),
          React.createElement('button', {
            key: 'ok', onClick: onOk, disabled: okDisabled === true,
            style: { ...btn, padding: '6px 26px', borderColor: 'var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-brand-primary)', fontWeight: 600, opacity: okDisabled === true ? 0.6 : 1 },
          }, 'OK'),
        ),
      ))

      const fieldRow = (label, control) => React.createElement('label', {
        style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', fontSize: '12px' },
      }, React.createElement('span', { style: { color: 'var(--dsw-alias-label-secondary)' } }, label), control)

      const hintStyle = { fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' }
      // The search dialog's help is about THIS case: how many buses it draws, the range, a branch
      // example from its own bus ids, and a name to try when its result table carries names.
      const searchHelp = drawioSearchHelp(scene, busMeta)
      const cfgErrors = dialog === 'config' ? drawioNetConfigErrors(cfgForm) : {}
      const cfgField = (field) => {
        const raw = cfgForm === null || cfgForm === undefined ? '' : cfgForm[field.key]
        const value = raw === null || raw === undefined ? '' : String(raw)
        const bad = cfgErrors[field.key] !== undefined
        const input = React.createElement('input', {
          value: value,
          'aria-label': field.label,
          onChange: (e) => setCfgForm(Object.assign({}, cfgForm, { [field.key]: e.target.value })),
          style: Object.assign({}, selectStyle, {
            width: '150px', minWidth: '150px', maxWidth: '150px', height: '28px',
            borderColor: bad ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-border-l1)',
          }),
        })
        const control = field.kind === 'color'
          ? React.createElement('span', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, input,
            React.createElement('span', {
              title: value,
              style: { width: '14px', height: '14px', borderRadius: '3px', background: value === '' ? 'transparent' : value, border: '1px solid var(--dsw-alias-border-l1)' },
            }))
          : field.kind === 'boolean'
            // A switch is a checkbox, not a text box: `true`/`false` typed by hand is a config-file
            // job, and the sanitizer accepts both spellings for anyone who does it there.
            ? React.createElement('input', {
              type: 'checkbox',
              checked: raw === true || String(raw).trim().toLowerCase() === 'true',
              'aria-label': field.label,
              onChange: (e) => setCfgForm(Object.assign({}, cfgForm, { [field.key]: e.target.checked })),
              style: { width: '16px', height: '16px', margin: 0, cursor: 'pointer' },
            })
            : input
        return React.createElement('div', { key: field.key, style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
          cfgRow(field.label, control),
          bad ? React.createElement('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-state-error-primary)', textAlign: 'right' } }, cfgErrors[field.key]) : null)
      }
      const cfgRow = (label, control) => React.createElement('label', {
        style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', padding: '2px 0', fontSize: '12px', color: 'var(--dsw-alias-label-primary)' },
      }, React.createElement('span', null, label), control)
      const cfgHintStyle = { fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' }
      const cfgSection = (title, fields) => React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
        React.createElement('div', { style: { fontSize: '13px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, title),
        React.createElement('div', {
          style: { display: 'flex', flexDirection: 'column', gap: '10px', marginLeft: '2px', paddingLeft: '16px', borderLeft: '1px solid var(--dsw-alias-border-l1)' },
        }, fields.map(cfgField)))
      const dialogEl = dialog === 'config'
        ? cfgDialogShell('One-line diagram config options', React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } },
          cfgSection('Bus flags', DRAWIO_NET_FIELDS.slice(0, 3)),
          cfgSection('Branch flow flags', DRAWIO_NET_FIELDS.slice(3, 7)),
          cfgSection('View', DRAWIO_NET_FIELDS.slice(7)),
          React.createElement('div', { style: cfgHintStyle },
            'Writes ' + netConfigPath + ' \u2014 one flag style for every case. Flags are a preview: the .drawio keeps no colour.'),
          netConfigWarning !== null ? React.createElement('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-state-error-primary)' } }, netConfigWarning) : null,
          netConfigError !== null ? React.createElement('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-state-error-primary)' } }, netConfigError) : null,
        ), applyConfig, netConfigSaving)
        : dialog === 'search'
        ? dialogShell('Search the diagram', React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
          React.createElement('input', {
            value: searchText,
            onChange: (e) => setSearchText(e.target.value),
            onKeyDown: (e) => { if (e.key === 'Enter') applySearch() },
            placeholder: searchHelp.placeholder,
            'aria-label': 'Search the diagram',
            style: { ...selectStyle, width: '100%', maxWidth: 'none', height: '30px' },
          }),
          React.createElement('div', { style: hintStyle },
            busMetaLoading ? 'Loading the case\u2019s bus table\u2026 ' + searchHelp.hint : searchHelp.hint),
        ), applySearch, false)
        : dialog === 'filter'
          ? dialogShell('Filter the diagram', React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
            fieldRow('Area', React.createElement('select', {
              value: filterArea,
              'aria-label': 'Area',
              onChange: (e) => { setFilterArea(e.target.value); setFilterZone('') },
              style: { ...selectStyle, minWidth: '200px', maxWidth: '240px', height: '28px' },
            }, [React.createElement('option', { key: 'all', value: '' }, 'All areas')].concat(
              (busMeta === null ? [] : busMeta.areas).map((a) => React.createElement('option', { key: a.num, value: a.num }, a.num + '  ' + a.name))))),
            fieldRow('Zone', React.createElement('select', {
              value: filterZone,
              'aria-label': 'Zone',
              onChange: (e) => setFilterZone(e.target.value),
              style: { ...selectStyle, minWidth: '200px', maxWidth: '240px', height: '28px' },
            }, [React.createElement('option', { key: 'all', value: '' }, 'All zones')].concat(
              (busMeta === null ? [] : busMeta.zones)
                .filter((z) => filterArea === '' || String(z.area) === filterArea)
                .map((z) => React.createElement('option', { key: z.num, value: z.num }, z.num + '  ' + z.name))))),
            React.createElement('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' } },
              React.createElement('input', {
                type: 'checkbox',
                checked: filterOutOfBand,
                'aria-label': 'Only buses outside the voltage band',
                onChange: (e) => setFilterOutOfBand(e.target.checked),
              }),
              'Only buses with ' + drawioBandText(netConfig)),
            React.createElement('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px',
              opacity: branchLoads === null ? 0.5 : 1 } },
              React.createElement('input', {
                type: 'checkbox',
                checked: filterBasecaseLoading,
                // No branch table in the result folder means no loading to compare: the criterion is
                // offered but not tappable, rather than silently emptying the drawing (0.6.32).
                disabled: branchLoads === null,
                'aria-label': 'Only branches at or above the base-case flow flag',
                onChange: (e) => setFilterBasecaseLoading(e.target.checked),
              }),
              'Only branches with ' + drawioLoadingThresholdText(netConfig, 'basecase')
                + (branchLoads === null ? ' (no branch table yet)' : '')),
            React.createElement('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px',
              opacity: conLoads === null ? 0.5 : 1 } },
              React.createElement('input', {
                type: 'checkbox',
                checked: filterContingencyLoading,
                disabled: conLoads === null,
                'aria-label': 'Only branches at or above the contingency flow flag',
                onChange: (e) => setFilterContingencyLoading(e.target.checked),
              }),
              'Only branches with ' + drawioLoadingThresholdText(netConfig, 'contingency')
                + (conLoads === null ? ' (no CA table yet)' : '')),
            React.createElement('div', { style: hintStyle },
              busMetaLoading || (filterNeedsMeta && busMeta === null)
                ? 'Loading the case\u2019s bus table\u2026'
                : (draftHits !== null && draftHits.label !== ''
                  ? draftHits.text
                  : 'Anything that does not match is hidden, along with its branches and transformer symbols; a branch loading filter also hides the buses that are not an end of a branch that stays. All areas and All zones bring the whole diagram back.')),
          ), applyFilter, busMetaLoading || (filterNeedsMeta && busMeta === null))
          : null

      const caseRow = React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } },
        React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' } },
          React.createElement('span', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: '13px' } }, 'Simu Case'),
          React.createElement('span', { style: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: '12px' } },
            caseInput === '' ? '(none selected)' : caseInput),
          caseInput === ''
            ? React.createElement('span', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: '12px' } },
              'Select a case in the InterPSS tab and this view follows it.')
            : null,
        ),
        editControls,
      )

      // The picker only exists when there is something to pick: one diagram is already
      // open, and none is a state the body explains.
      const picker = fileCount > 1
        ? React.createElement('select', {
          value: path,
          onChange: (e) => openDiagram(e.target.value),
          style: selectStyle,
        }, files.map((f) => React.createElement('option', { key: f.path, value: f.path },
          f.path.slice(f.path.lastIndexOf('/') + 1) + (typeof f.size === 'number' ? '  (' + Math.max(1, Math.round(f.size / 1024)) + ' KB)' : ''))))
        : null

      const toolbar = (path !== '' || picker !== null)
        ? React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' } },
          picker,
          // The row is the drawing's controls. The `R` / `S` view toggle that used to lead it is
          // gone (0.6.34): the tab always draws the rendered scene, so the zoom pair starts here.
          path !== '' && scene !== null ? React.createElement('button', { onClick: () => stepZoom(1 / 1.25), title: 'Zoom out', style: { ...btn, padding: '4px 10px' } }, '\u2212') : null,
          // The readout is the zoom picker (0.6.21): it shows the current level and sets it, and
          // since 0.6.22 it carries **Fit** as its last entry, so the row is `−`, the picker, `+`
          // and nothing else. A level reached with the wheel or a pinch is listed alongside the
          // presets, so going to 100% and back to the old 745% is one click either way.
          path !== '' && scene !== null
            ? (function () {
              const pctNow = drawioZoomPercent(scene, rect)
              const fitted = rect === null
              const pcts = DRAWIO_ZOOM_PRESETS.indexOf(pctNow) >= 0 || fitted
                ? DRAWIO_ZOOM_PRESETS
                : DRAWIO_ZOOM_PRESETS.concat([pctNow]).sort((a, b) => a - b)
              const options = pcts.map((p) => React.createElement('option', { key: p, value: String(p) }, p + '%'))
              // `Fit` shows the whole page from its origin; picking 100% only rescales about the
              // current centre, which is a different view. While the view IS fitted (`rect === null`)
              // this is the selected entry, and the readout says so instead of claiming 100%.
              options.push(React.createElement('option', { key: 'fit', value: 'fit' }, 'Fit'))
              return React.createElement('select', {
                value: fitted ? 'fit' : String(pctNow),
                onChange: (e) => (e.target.value === 'fit' ? fit() : setZoomPercent(Number(e.target.value))),
                title: 'Zoom level',
                'aria-label': 'Zoom level',
                style: { ...selectStyle, height: '28px', minWidth: '78px', maxWidth: '96px', padding: '0 4px', textAlign: 'center', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' },
              }, options)
            })()
            : null,
          path !== '' && scene !== null ? React.createElement('button', { onClick: () => stepZoom(1.25), title: 'Zoom in', style: { ...btn, padding: '4px 10px' } }, '+') : null,
          path !== '' && scene !== null
            ? React.createElement('select', {
              value: resultSource,
              onChange: (e) => setResultSource(e.target.value),
              title: 'Result source: base case or working copy',
              'aria-label': 'Result source',
              style: { ...selectStyle, height: '28px', minWidth: '96px', maxWidth: '120px', padding: '0 4px', textAlign: 'center', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' },
            }, [
              React.createElement('option', { key: 'base', value: 'base' }, 'Basecase'),
              React.createElement('option', { key: 'copy', value: 'copy', disabled: !copyDirAvailable }, 'CopiedCase'),
            ])
            : null,

          // Search and filter (0.6.23): two icon buttons after the zoom controls. Each opens a
          // dialog whose OK applies and whose Cancel throws the draft away. The filter button stays
          // lit while a filter is applied, and the status text clears both (a span, not a button --
          // the row's controls are the ones the mock specifies).
          path !== '' && scene !== null
            ? React.createElement('button', {
              onClick: openSearch, title: 'Search the diagram', 'aria-label': 'Search the diagram',
              style: { ...btn, padding: '4px 8px', display: 'flex', alignItems: 'center' },
            }, drawioSearchIcon)
            : null,
          path !== '' && scene !== null
            ? React.createElement('button', {
              onClick: openFilter, title: 'Filter the diagram', 'aria-label': 'Filter the diagram',
              style: { ...btn, padding: '4px 8px', display: 'flex', alignItems: 'center', borderColor: filterApplied === null ? 'var(--dsw-alias-border-l1)' : 'var(--dsw-alias-brand-primary)' },
            }, drawioFilterIcon)
            : null,
          path !== '' && scene !== null && statusText !== null
            ? React.createElement('span', {
              onClick: clearSearchFilter,
              title: 'Clear the search and the filter',
              style: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer', whiteSpace: 'nowrap' },
            }, statusText + ' \u2715')
            : null,
          // The flag counts, tinted by the config's own colours and clickable to open the gear --
          // so what the thresholds are doing is visible without opening the dialog.
          path !== '' && scene !== null && converged !== null
            ? React.createElement('span', {
              title: 'Load-flow convergence of the result set this drawing is annotated from',
              style: {
                fontSize: '11px',
                color: converged
                  ? 'var(--dsw-alias-state-success-primary)'
                  : 'var(--dsw-alias-state-error-primary)',
                whiteSpace: 'nowrap',
              },
            }, 'Convergence: ' + (converged ? 'true' : 'false'))
            : null,
          path !== '' && scene !== null && flagCounts !== null
            ? React.createElement('span', {
              onClick: openConfig,
              title: 'Flagged by config/net_diagram.json \u2014 click to change the thresholds',
              style: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer', whiteSpace: 'nowrap' },
            }, flagCounts)
            : null,
        )
        : null

      const body = caseInput === ''
        ? React.createElement('div', { style: { color: 'var(--dsw-alias-label-secondary)' } },
          'No simulation case selected. Pick one in the InterPSS tab — its diagram folder is listed here automatically.')
        : filesError !== null
          ? React.createElement('pre', { style: { ...mono, margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, filesError)
          // `files === null` is "the listing has not answered yet", so the first paint of a
          // selected case reads as a lookup rather than as a blank tab.
          : (filesLoading || files === null)
            ? React.createElement('div', { style: { color: 'var(--dsw-alias-label-secondary)' } }, 'Looking for .drawio files…')
            : files.length === 0
              ? React.createElement('div', { style: { color: 'var(--dsw-alias-label-secondary)' } },
                'No .drawio file in this case\'s diagram folder yet.')
              : loading
                ? React.createElement('div', { style: { color: 'var(--dsw-alias-label-secondary)' } }, 'Loading diagram…')
                : error !== null
                  ? React.createElement('pre', { style: { ...mono, margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, error)
                    : scene !== null
                      ? React.createElement('div', {
                        ref: canvasRef,
                        onPointerDown: pointerDown,
                        onPointerMove: pointerMove,
                        onPointerUp: pointerUp,
                        onPointerCancel: pointerUp,
                        onPointerLeave: pointerUp,
                        // A click on the paper clears the selection; a hit area stops the event
                        // before it gets here. `tabIndex` lets Escape reach this element, and the
                        // title says so without adding a toolbar control.
                        onClick: canvasClick,
                        onKeyDown: canvasKeyDown,
                        tabIndex: 0,
                        title: 'Wheel zooms, drag pans, click a bus or branch to select it, Esc clears',
                        // `position: relative` so the birdseye can sit in the corner of the canvas.
                        style: { position: 'relative', height: '70vh', minHeight: '320px', overflow: 'hidden', background: DRAWIO_PAPER, borderRadius: '6px', cursor: dragging ? 'grabbing' : 'grab', touchAction: 'none', outline: 'none' },
                      }, React.createElement(DrawioDiagram, {
                        scene: scene,
                        view: rect,
                        // Render-time only: neither the alert nor the search/filter overrides ever
                        // reach the file.
                        paint: paintMap,
                        hidden: filterHits === null ? null : filterHits.ids,
                        // The click selection (strong mark + pinned tip) and the element under
                        // the cursor (light mark). Both are paint-time, and both need the
                        // resolved pairs to turn a branch key into the cells to outline.
                        selected: selection,
                        hovered: hoverMark,
                        pairs: dataRef.current.pairs,
                        hover: {
                          pairs: dataRef.current.pairs,
                          onBus: diagramBusTip,
                          onBranch: diagramBranchTip,
                          onMove: moveTip,
                          onLeave: hideTip,
                          onPick: pickTarget,
                        },
                      }), netConfig.Show_birdseye_view !== false ? React.createElement(DrawioBirdseye, {
                        // The whole drawing, with the visible rectangle on it. Its pointer events
                        // are stopped inside, so dragging the thumbnail never pans the canvas too.
                        scene: scene,
                        rect: currentRect(),
                        paths: birdseyePaths,
                        onCentre: centreFromBirdseye,
                      }) : null)
                      : null

      // The hover tip wins while the cursor is on an element; the pinned tip of the selection
      // shows whenever the cursor is not, so a click's information is not lost on mouse-out.
      const shownTip = tip || pinnedTip
      const tipEl = shownTip ? React.createElement('div', {
        style: {
          position: 'fixed', left: shownTip.x + 12, top: shownTip.y + 12,
          background: 'var(--dsw-alias-bg-overlay)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '6px',
          padding: '8px 10px', fontSize: '11px', lineHeight: '1.5', whiteSpace: 'pre',
          color: 'var(--dsw-alias-label-primary)', zIndex: 10000, pointerEvents: 'none',
          boxShadow: '0 4px 16px rgba(0,0,0,0.4)', maxWidth: '320px',
        },
      }, shownTip.text) : null

      // No title and no subtitle: the tab bar already names this view, and the first row
      // ("Simu Case <path>") says what is drawn. A heading here only pushed the diagram down.
      return React.createElement('div', { style: { padding: '20px', display: 'flex', flexDirection: 'column', gap: '10px' } },
        caseRow,
        toolbar,
        body,
        tipEl,
        dialogEl,
      )
    }

    // --- ACLF tool-card result explorer ---------------------------------------
    // Owns the whole card for the `interpss_run_aclf` Tool through the
    // session-scoped `tool.call.toolview` slot (keyed by the wire Tool name).
    // A registered key REPLACES the generic tool row, so this renders in every
    // state — running, error, or a replayed log with no usable metadata — and
    // adds the Bus / Branch / Gen / Load explorer when that metadata allows.
    // Rows come from the same `interpss/readCsv` RPC the tab's explorer uses.
    const EXPLORER_KINDS = [
      { kind: 'bus', label: 'Bus' },
      { kind: 'branch', label: 'Branch' },
      { kind: 'gen', label: 'Gen' },
      { kind: 'load', label: 'Load' },
    ]
    const EXPLORER_PAGE = 100

    // Narrow the persisted metadata. Anything unexpected simply means "no
    // explorer" rather than a throw: replay may carry an older shape, and a
    // running call has no metadata yet.
    function aclfCardMeta(block) {
      if (block === null || block === undefined) return null
      if (!('kind' in block)) return null // still running
      if (block.isError === true) return null
      const meta = block.meta
      if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) return null
      if (meta.ok !== true) return null
      if (typeof meta.resultDir !== 'string' || meta.resultDir === '') return null
      if (!Array.isArray(meta.files)) return null
      const files = meta.files.filter((name) => typeof name === 'string')
      if (files.length === 0) return null
      return {
        case: typeof meta.case === 'string' ? meta.case : '',
        resultDir: meta.resultDir,
        files: files,
        onCopy: meta.onCopy === true,
        converged: meta.converged === true,
      }
    }

    // The explorer resolves a kind to one of the files the tool reported, by suffix. OptAdj writes a
    // single pair for every mode since 0.9.4 (`_DF_optadj_gen.csv` / `_DF_optadj_branch.csv`), so the
    // `_DF_<kind>.csv` suffix is the whole rule again — no mode infix to account for, and a run of
    // any mode refreshes the same two tables (guard §22 pins it against `OptAdjRunner` and the Host's
    // `optAdjResultNames`).
    function kindFileSuffixes(kind) {
      return ['_DF_' + kind + '.csv']
    }

    function explorerPathForKind(meta, kind) {
      const suffixes = kindFileSuffixes(kind)
      const name = meta.files.filter((f) => suffixes.some((s) => f.indexOf(s) !== -1))[0]
      return name === undefined ? null : meta.resultDir + '/' + name
    }

    // The call head sits on the block itself while running and on `block.call`
    // once settled. Arguments are model-produced JSON: parse defensively and
    // fall back to an empty object.
    function aclfCallArgs(block) {
      if (block === null || block === undefined) return {}
      const call = 'kind' in block ? block.call : block
      if (call === null || call === undefined || typeof call.argsRaw !== 'string') return {}
      try {
        const parsed = JSON.parse(call.argsRaw)
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
      } catch (e) {}
      return {}
    }

    // The settled result's text, joined across every text block so a card never
    // silently loses its summary when the content layout is not exactly one block.
    function toolResultText(block) {
      if (block === null || block === undefined || !('kind' in block)) return null
      if (!Array.isArray(block.content)) return null
      const parts = []
      for (const part of block.content) {
        if (part !== null && typeof part === 'object' && part.type === 'text' && typeof part.text === 'string') parts.push(part.text)
      }
      return parts.length === 0 ? null : parts.join('\n')
    }

    // Gate (deliberately hook-free so the panel's hook order never depends on
    // the running -> settled transition).
    function AclfResultCard(props) {
      const block = props === null || props === undefined ? null : props.block
      const settled = block !== null && block !== undefined && ('kind' in block)
      return React.createElement(AclfResultPanel, {
        settled: settled,
        isError: settled && block.isError === true,
        meta: aclfCardMeta(block),
        args: aclfCallArgs(block),
        text: toolResultText(block),
        sessionId: props === null || props === undefined ? undefined : props.sessionId,
        callRemote: props === null || props === undefined ? undefined : props.callRemote,
        openFile: props === null || props === undefined ? undefined : props.openFile,
      })
    }

    // The CA card reuses the ACLF explorer for its single Contingency result: the
    // contingency CSV is what the tab's own Contingency tab pages through, so the same
    // `interpss/readCsv` endpoint serves both.
    function caCardMeta(block) {
      if (block === null || block === undefined) return null
      if (!('kind' in block)) return null
      if (block.isError === true) return null
      const meta = block.meta
      if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) return null
      if (meta.ok !== true) return null
      if (typeof meta.resultDir !== 'string' || meta.resultDir === '') return null
      if (typeof meta.contingencyCsv !== 'string' || meta.contingencyCsv === '') return null
      return {
        case: typeof meta.case === 'string' ? meta.case : '',
        resultDir: meta.resultDir,
        files: [meta.contingencyCsv],
      }
    }

    const CA_EXPLORER_KINDS = [{ kind: 'contingency', label: 'Contingency' }]

    function CaResultCard(props) {
      const block = props === null || props === undefined ? null : props.block
      const settled = block !== null && block !== undefined && ('kind' in block)
      return React.createElement(AclfResultPanel, {
        settled: settled,
        isError: settled && block.isError === true,
        meta: caCardMeta(block),
        args: aclfCallArgs(block),
        text: toolResultText(block),
        kinds: CA_EXPLORER_KINDS,
        rowLabel: 'Explore result',
        label: 'InterPSS contingency analysis',
        showReport: true,
        reportType: 'nerc',
        // Overload rows are only useful worst-first; the header stays clickable to flip it.
        defaultSort: 'LoadingPercent',
        defaultSortDesc: true,
        sessionId: props === null || props === undefined ? undefined : props.sessionId,
        callRemote: props === null || props === undefined ? undefined : props.callRemote,
        openFile: props === null || props === undefined ? undefined : props.openFile,
      })
    }

    // The OptAdj card reuses the same explorer for its two result files: the per-generator
    // adjustments and the per-branch before/after loadings. Both kinds are matched by the
    // `_DF_<kind>.csv` suffix, so the file names are the client-side contract with
    // `OptAdjRunner` (guard §22 pins the three places).
    function optAdjCardMeta(block) {
      if (block === null || block === undefined) return null
      if (!('kind' in block)) return null
      if (block.isError === true) return null
      const meta = block.meta
      if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) return null
      if (meta.ok !== true) return null
      if (typeof meta.resultDir !== 'string' || meta.resultDir === '') return null
      const gen = typeof meta.optadjGenCsv === 'string' ? meta.optadjGenCsv : ''
      const branch = typeof meta.optadjBranchCsv === 'string' ? meta.optadjBranchCsv : ''
      if (gen === '' || branch === '') return null
      return {
        case: typeof meta.case === 'string' ? meta.case : '',
        resultDir: meta.resultDir,
        files: [gen, branch],
      }
    }

    const OPTADJ_EXPLORER_KINDS = [
      { kind: 'optadj_gen', label: 'Gen adjustments' },
      { kind: 'optadj_branch', label: 'Branch loading' },
    ]

    function OptAdjResultCard(props) {
      const block = props === null || props === undefined ? null : props.block
      const settled = block !== null && block !== undefined && ('kind' in block)
      return React.createElement(AclfResultPanel, {
        settled: settled,
        isError: settled && block.isError === true,
        meta: optAdjCardMeta(block),
        args: aclfCallArgs(block),
        text: toolResultText(block),
        kinds: OPTADJ_EXPLORER_KINDS,
        rowLabel: 'Explore results',
        label: 'InterPSS generator redispatch',
        showReport: false,
        // The post-opt loading is the number the run is judged by; worst first.
        defaultSort: 'loadingAfterPct',
        defaultSortDesc: true,
        sessionId: props === null || props === undefined ? undefined : props.sessionId,
        callRemote: props === null || props === undefined ? undefined : props.callRemote,
        openFile: props === null || props === undefined ? undefined : props.openFile,
      })
    }

    // --- Simple text tool-card views ------------------------------------------
    // Owns the cards for the InterPSS tools whose whole result is a short text
    // block (`interpss_case_load`, `interpss_network_info`). The shipped generic
    // row hides a tool's output behind an expand toggle, which left these
    // summaries invisible in the conversation. Hook-free, and it always renders
    // (a registered key replaces the generic row, so returning null would leave
    // an empty cell).
    function simpleCardMeta(block) {
      if (block === null || block === undefined) return null
      if (!('kind' in block)) return null
      if (block.isError === true) return null
      const meta = block.meta
      if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) return null
      if (meta.ok !== true) return null
      return {
        case: typeof meta.case === 'string' ? meta.case : '',
        source: typeof meta.source === 'string' ? meta.source : '',
      }
    }

    function toolTextCard(label) {
      return function ToolTextCard(props) {
        const block = props === null || props === undefined ? null : props.block
        const settled = block !== null && block !== undefined && ('kind' in block)
        const failed = settled && block.isError === true
        const meta = simpleCardMeta(block)
        const text = toolResultText(block)
        const children = []
        if (typeof text === 'string' && text !== '') {
          // The rendered result already names the case and its source.
          children.push(React.createElement('pre', {
            key: 'text',
            style: {
              ...mono,
              ...panel,
              marginTop: 0,
              maxHeight: '340px',
              color: failed ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-primary)',
            },
          }, text))
        } else {
          const caseLabel = meta !== null && meta.case !== '' ? meta.case : ''
          children.push(React.createElement('div', {
            key: 'title',
            style: {
              fontSize: '12px',
              fontWeight: 600,
              color: failed ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-secondary)',
            },
          }, (failed ? label + ' failed' : label) +
            (caseLabel === '' ? '' : ' — ' + caseLabel) +
            (settled ? '' : ' · running…')))
        }
        return React.createElement('div', { style: { display: 'flex', flexDirection: 'column', margin: '4px 0 4px 4px' } }, children)
      }
    }

    const NetworkInfoCard = toolTextCard('InterPSS network info')
    const CaseLoadCard = toolTextCard('InterPSS case load')
    const CaseCopyCard = toolTextCard('InterPSS case copy')
    const CaseSummaryCard = toolTextCard('InterPSS case summary')
    // The script result is short: the applied script, the model digest with its load/gen
    // deltas, the script's return value or its stdout, and the failure with its line.
    const RunGvyCard = toolTextCard('InterPSS run script')
    // CA result is a short text block too: threshold, counts, inputs, result file.

    // The chat report *is* the summary, so no `interpss_case_summary` card is shown:
    // every settled, successful block renders nothing at all, whichever scope it is.
    // A keyed toolview replaces the whole tool row, so returning null removes the row
    // with it; a failed call always renders its error, and an unsettled call or a
    // replayed block without metadata falls back to the text card.
    function CaseSummaryRow(props) {
      const block = props === null || props === undefined ? null : props.block
      if (block !== null && block !== undefined && ('kind' in block) && block.isError !== true) {
        const meta = block.meta
        if (meta !== null && typeof meta === 'object' && !Array.isArray(meta) && meta.ok === true) return null
      }
      return React.createElement(CaseSummaryCard, { block: block })
    }

    // Report heading text for a case path: its file stem.
    function aclfReportName(casePath) {
      const slash = String(casePath).lastIndexOf('/')
      return String(casePath).slice(slash + 1).replace(/\.(ieee|raw|RAW)$/, '')
    }

    // Shared by the ACLF card and the CA card: the CA card passes a single Contingency
    // scope and no Report button, everything else (paging, scroll, error handling) is
    // the same machinery.
    function AclfResultPanel(props) {
      const meta = props.meta
      const callRemote = props.callRemote
      const sessionId = props.sessionId
      const kinds = Array.isArray(props.kinds) && props.kinds.length > 0 ? props.kinds : EXPLORER_KINDS
      const rowLabel = typeof props.rowLabel === 'string' && props.rowLabel !== '' ? props.rowLabel : 'Explore results'
      const cardLabel = typeof props.label === 'string' && props.label !== '' ? props.label : 'InterPSS AC load flow'
      const showReport = props.showReport !== false && (meta === null || meta.onCopy !== true)
      // The ACLF card asks for the load-flow report even when a contingency CSV is
      // present; the CA card asks for the NERC TPL-001-5 report, whose sections need
      // the contingency CSV this run just wrote.
      const reportType = props.reportType === 'nerc' ? 'nerc' : 'aclf'
      const reportLabel = reportType === 'nerc' ? 'NERC TPL-001-5' : 'AC Loadflow'
      const reportFile = reportType === 'nerc' ? 'NERC_TPL_001_5_Report.md' : 'AC_Loadflow_Report.md'
      // The Host sorts before slicing the page, so an opened scope can start sorted (the
      // CA card opens worst-loading-first) and a header click re-reads page 0 sorted.
      const [sortColumn, setSortColumn] = React.useState(
        typeof props.defaultSort === 'string' && props.defaultSort !== '' ? props.defaultSort : null,
      )
      const [sortDesc, setSortDesc] = React.useState(props.defaultSortDesc === true)
      const [kind, setKind] = React.useState(null)
      const [header, setHeader] = React.useState(null)
      const [rows, setRows] = React.useState([])
      const [total, setTotal] = React.useState(0)
      const [hasMore, setHasMore] = React.useState(false)
      const [loading, setLoading] = React.useState(false)
      const [loadingMore, setLoadingMore] = React.useState(false)
      const [error, setError] = React.useState(null)
      const [reportRunning, setReportRunning] = React.useState(false)
      const [reportError, setReportError] = React.useState(null)
      // Scroll fires repeatedly while a page is in flight; the state guard alone
      // re-renders a frame later, so a ref also gates the fetch to avoid
      // appending the same page twice.
      const loadingMoreRef = React.useRef(false)

      // Generate this card's Markdown report from the run's CSVs, then open it in the file
      // surface. The requested type is explicit so a case that also has a contingency CSV
      // still yields the load-flow report from the ACLF card, and vice versa from the CA card.
      function generateReport() {
        if (reportRunning || meta === null) return
        setReportRunning(true)
        setReportError(null)
        callRemote('runReport', {
          input: meta.case,
          displayName: aclfReportName(meta.case),
          reportType: reportType,
          sessionId: sessionId,
        }).then(
          (res) => {
            setReportRunning(false)
            if (res && res.ok) {
              if (typeof props.openFile === 'function') {
                const file = res.reportType === 'nerc' ? 'NERC_TPL_001_5_Report.md' : reportFile
                props.openFile('wspace/' + (res.resultDir || meta.resultDir) + '/' + file)
              }
              return
            }
            setReportError(res && res.error ? res.error : 'failed to generate the ' + reportLabel + ' report')
          },
          (err) => { setReportRunning(false); setReportError(String(err && err.message ? err.message : err)) },
        )
      }

      // Read page 0 of one scope with the given sort. The response reports the sort the
      // Host actually applied, so a column it could not find leaves the UI honest.
      function loadScope(scopeKind, sort) {
        setHeader(null)
        setRows([])
        setTotal(0)
        setHasMore(false)
        setError(null)
        if (meta === null) { setError('result metadata is unavailable for this card'); return }
        const path = explorerPathForKind(meta, scopeKind)
        if (path === null) { setError('result file not found for ' + scopeKind); return }
        setLoading(true)
        callRemote('readCsv', {
          path: path,
          sessionId: sessionId,
          start: 0,
          limit: EXPLORER_PAGE,
          sortColumn: sort === null || sort === undefined ? null : sort.column,
          sortDesc: sort === null || sort === undefined ? false : sort.desc === true,
        }).then(
          (res) => {
            setLoading(false)
            if (res && res.ok) {
              setHeader(res.header || null)
              setRows(res.rows || [])
              setTotal(res.totalRows || 0)
              setHasMore(!!res.hasMore)
              setSortColumn(typeof res.sortColumn === 'string' && res.sortColumn !== '' ? res.sortColumn : null)
              setSortDesc(res.sortDesc === true)
            } else {
              setError(res && res.error ? res.error : 'failed to read the ' + scopeKind + ' results')
            }
          },
          (err) => { setLoading(false); setError(String(err && err.message ? err.message : err)) },
        )
      }

      function openKind(next) {
        if (kind === next) {
          setKind(null)
          setHeader(null)
          setRows([])
          setTotal(0)
          setHasMore(false)
          setError(null)
          return
        }
        setKind(next)
        loadScope(next, { column: sortColumn, desc: sortDesc })
      }

      // Sort by a header cell: same column flips the direction, a new column starts
      // ascending, and an open table re-reads its first page in the new order.
      function changeSort(clicked) {
        const next = nextCsvSort(sortColumn, sortDesc, clicked)
        setSortColumn(next.column)
        setSortDesc(next.desc)
        if (kind !== null) loadScope(kind, next)
      }

      function loadMore() {
        if (loadingMoreRef.current || !hasMore || meta === null) return
        const path = explorerPathForKind(meta, kind)
        if (path === null) return
        loadingMoreRef.current = true
        setLoadingMore(true)
        callRemote('readCsv', {
          path: path,
          sessionId: sessionId,
          start: rows.length,
          limit: EXPLORER_PAGE,
          sortColumn: sortColumn,
          sortDesc: sortDesc,
        }).then(
          (res) => {
            loadingMoreRef.current = false
            setLoadingMore(false)
            if (res && res.ok) {
              setRows((prev) => prev.concat(res.rows || []))
              setTotal(res.totalRows || 0)
              setHasMore(!!res.hasMore)
            }
          },
          () => { loadingMoreRef.current = false; setLoadingMore(false) },
        )
      }

      // Auto-load the next page when the table is scrolled to the bottom,
      // matching the InterPSS tab's explorer (no explicit Load more control).
      function handleTableScroll(e) {
        const el = e.currentTarget
        if (el.scrollTop + el.clientHeight >= el.scrollHeight - 40) loadMore()
      }

      const args = props.args === null || props.args === undefined ? {} : props.args
      const caseArg = typeof args.case === 'string' ? args.case : ''
      const caseLabel = meta !== null && meta.case !== '' ? meta.case : caseArg
      const failed = props.isError === true
      const smallBtn = { ...btn, height: '26px', padding: '0 10px', fontSize: '12px' }

      const children = []
      if (typeof props.text === 'string' && props.text !== '') {
        // The rendered result already names the case and the convergence state.
        children.push(React.createElement('pre', {
          key: 'text',
          style: {
            ...mono,
            ...panel,
            marginTop: 0,
            maxHeight: '260px',
            color: failed ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-primary)',
          },
        }, props.text))
      } else {
        children.push(React.createElement('div', {
          key: 'title',
          style: {
            fontSize: '12px',
            fontWeight: 600,
            color: failed ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-secondary)',
          },
        }, (failed ? cardLabel + ' failed' : cardLabel) +
          (caseLabel === '' ? '' : ' — ' + caseLabel) +
          (props.settled === true ? '' : ' · running…')))
      }
      if (meta !== null) {
        const head = [
          React.createElement('span', { key: 'explore', style: { fontSize: '12px', fontWeight: 600, color: 'var(--dsw-alias-label-secondary)' } }, rowLabel),
          ...kinds.map((entry) => React.createElement('button', {
            key: entry.kind,
            onClick: () => openKind(entry.kind),
            style: { ...smallBtn, borderColor: kind === entry.kind ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l1)' },
          }, entry.label)),
        ]
        if (showReport) {
          head.push(
            React.createElement('span', {
              key: 'sep',
              style: { width: '1px', alignSelf: 'stretch', margin: '2px 4px', background: 'var(--dsw-alias-border-l1)' },
            }),
            React.createElement('button', {
              key: 'report',
              onClick: generateReport,
              disabled: reportRunning,
              title: 'Generate the ' + reportLabel + ' report from this run',
              style: { ...smallBtn, opacity: reportRunning ? 0.6 : 1 },
            }, reportRunning ? 'Generating…' : 'Report'),
          )
        }
        children.push(React.createElement('div', {
          key: 'head',
          style: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px', marginTop: '8px' },
        }, head))
      }
      if (kind !== null) {
        const status = error !== null
          ? String(error)
          : (loading || loadingMore ? 'loading…' : (total > 0 ? rows.length + ' of ' + total + ' rows' : 'no rows'))
        children.push(React.createElement('div', {
          key: 'status',
          style: { ...mono, fontSize: '11px', marginTop: '6px', color: error !== null ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-tertiary)' },
        }, status))
      }
      if (header && rows.length > 0) {
        const headerCols = String(header).split(',')
        children.push(React.createElement('div', {
          key: 'table',
          style: { marginTop: '6px', maxHeight: '320px', overflow: 'auto', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '8px', background: 'var(--dsw-alias-bg-layer-1)' },
          onScroll: handleTableScroll,
        }, React.createElement('table', { style: { ...tableStyle, marginTop: 0 } },
          React.createElement('thead', null,
            React.createElement('tr', null, headerCols.map((h, i) => {
              const label = String(h).trim()
              const active = sortColumn !== null && String(sortColumn).toLowerCase() === label.toLowerCase()
              return React.createElement('th', {
                key: i,
                onClick: () => changeSort(label),
                title: 'Sort by ' + label,
                style: { ...thStyle, cursor: 'pointer', userSelect: 'none' },
              }, h + (active ? (sortDesc ? ' \u25bc' : ' \u25b2') : ''))
            }))),
          React.createElement('tbody', null,
            rows.map((line, ri) => React.createElement('tr', { key: ri },
              String(line).split(',').map((cell, ci) => React.createElement('td', { key: ci, style: tdStyle },
                formatCellText(cell, headerCols[ci])))))),
        )))
      }
      if (reportError !== null) {
        children.push(React.createElement('div', {
          key: 'report-error',
          style: { ...mono, fontSize: '11px', marginTop: '6px', color: 'var(--dsw-alias-state-error-primary)' },
        }, reportLabel + ' report failed: ' + String(reportError)))
      }
      return React.createElement('div', { style: { display: 'flex', flexDirection: 'column', margin: '4px 0 4px 4px' } }, children)
    }

    // Jump controls for the file preview header: a long log is a scrollport inside
    // the document preview, so the action walks from its own button to that preview
    // and scrolls the deepest overflowing element (the code body on a log, or the
    // plain-text body itself). No state, no writes to the file.
    function PreviewJumpButtons() {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
      // ToEnd means the file's end, not the end of the pages already read. The
      // preview loads text in pages and renders a Load more button while it is
      // not EOF, so click that (waiting for each page) until it disappears, then
      // scroll to the real end. ToTop stays a single jump.
      const loadToEnd = async (root, target) => {
        const deadline = Date.now() + 120000
        while (Date.now() < deadline) {
          const more = root.querySelector('[data-textpreview-more]')
          if (more === null) return
          if (more.disabled) { await wait(120); continue }
          const before = target.scrollHeight
          more.click()
          let waited = 0
          while (waited < 20000) {
            await wait(120)
            waited += 120
            const now = root.querySelector('[data-textpreview-more]')
            if (now === null || target.scrollHeight > before) break
          }
        }
      }
      const jump = async (event, toEnd) => {
        const root = event.currentTarget.closest('[data-textpreview-url]')
        if (root === null) return
        const body = root.querySelector('[data-textpreview-body]')
        if (body === null) return
        let target = null
        const all = [body].concat(Array.prototype.slice.call(body.querySelectorAll('*')))
        for (const el of all) {
          if (el.scrollHeight <= el.clientHeight + 1) continue
          const overflowY = getComputedStyle(el).overflowY
          if (overflowY !== 'auto' && overflowY !== 'scroll') continue
          if (target === null || el.scrollHeight > target.scrollHeight) target = el
        }
        if (target === null) return
        if (!toEnd) { target.scrollTop = 0; return }
        await loadToEnd(root, target)
        target.scrollTop = target.scrollHeight
      }
      // The glyphs are the two assets in assets/: an arrow into the top rule
      // (ToTop) and into the bottom rule (ToEnd), drawn inline so the bundle
      // needs no asset URL.
      const icon = (toEnd) => React.createElement('svg', {
        width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      },
        React.createElement('path', { d: toEnd ? 'M3 14h10' : 'M3 2h10' }),
        React.createElement('path', { d: toEnd ? 'M8 2v9' : 'M8 14V5' }),
        React.createElement('path', { d: toEnd ? 'M4.5 7.5 8 11l3.5-3.5' : 'M4.5 8.5 8 5l3.5 3.5' }))
      const buttonStyle = {
        width: '26px', height: '24px', padding: '0', display: 'inline-flex',
        alignItems: 'center', justifyContent: 'center',
        borderRadius: '6px', border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-secondary)',
        cursor: 'pointer', lineHeight: 0,
      }
      const button = (label, toEnd) => React.createElement('button', {
        key: label, type: 'button', title: label, 'aria-label': label,
        onClick: (event) => jump(event, toEnd), style: buttonStyle,
      }, icon(toEnd))
      return React.createElement('div', { style: { display: 'flex', gap: '4px', marginLeft: '4px' } },
        button('ToTop', false), button('ToEnd', true))
    }

    const slots = ctx.get('slots')
    if (slots === undefined) return
    slots.inject('sidebar.right.tab.document.actions', () => slots.register(
      { name: 'sidebar.right.tab.document.actions', id: 'interpss-preview-jump', order: 10 },
      () => React.createElement(PreviewJumpButtons),
    ))
    slots.inject('conversation.view', () => slots.register(
      { name: 'conversation.view', id: 'interpss', order: 1, label: 'InterPSS' },
      (props) => React.createElement(InterPssView, { sessionId: props && props.sessionId, callRemote: callRemote }),
    ))
    // Order 2 puts the Diagram tab between InterPSS (1) and Trajectory (10).
    slots.inject('conversation.view', () => slots.register(
      { name: 'conversation.view', id: 'diagram', order: 2, label: 'Diagram' },
      (props) => React.createElement(DiagramView, { sessionId: props && props.sessionId, callRemote: callRemote }),
    ))
    // Order 3 puts the Ontology tab next to Diagram, before Trajectory (10).
    slots.inject('conversation.view', () => slots.register(
      { name: 'conversation.view', id: 'ontology', order: 3, label: 'Ontology' },
      (props) => React.createElement(OntologyView, { sessionId: props && props.sessionId, callRemote: callRemote }),
    ))
    slots.inject('tool.call.toolview', () => slots.register(
      { name: 'tool.call.toolview', key: 'interpss_run_aclf' },
      (props) => React.createElement(AclfResultCard, {
        block: props && props.block,
        sessionId: props && props.sessionId,
        callRemote: callRemote,
        openFile: props && props.openFile,
      }),
    ))
    slots.inject('tool.call.toolview', () => slots.register(
      { name: 'tool.call.toolview', key: 'interpss_network_info' },
      (props) => React.createElement(NetworkInfoCard, { block: props && props.block }),
    ))
    slots.inject('tool.call.toolview', () => slots.register(
      { name: 'tool.call.toolview', key: 'interpss_case_load' },
      (props) => React.createElement(CaseLoadCard, { block: props && props.block }),
    ))
    slots.inject('tool.call.toolview', () => slots.register(
      { name: 'tool.call.toolview', key: 'interpss_case_copy' },
      (props) => React.createElement(CaseCopyCard, { block: props && props.block }),
    ))
    slots.inject('tool.call.toolview', () => slots.register(
      { name: 'tool.call.toolview', key: 'interpss_case_summary' },
      (props) => React.createElement(CaseSummaryRow, { block: props && props.block }),
    ))
    slots.inject('tool.call.toolview', () => slots.register(
      { name: 'tool.call.toolview', key: 'interpss_run_gvy' },
      (props) => React.createElement(RunGvyCard, { block: props && props.block }),
    ))
    slots.inject('tool.call.toolview', () => slots.register(
      { name: 'tool.call.toolview', key: 'interpss_run_ca' },
      (props) => React.createElement(CaResultCard, {
        block: props && props.block,
        sessionId: props && props.sessionId,
        callRemote: callRemote,
        openFile: props && props.openFile,
      }),
    ))
    slots.inject('tool.call.toolview', () => slots.register(
      { name: 'tool.call.toolview', key: 'interpss_case_optadj' },
      (props) => React.createElement(OptAdjResultCard, {
        block: props && props.block,
        sessionId: props && props.sessionId,
        callRemote: callRemote,
        openFile: props && props.openFile,
      }),
    ))

    // --- InterPSS Workspace: the Start guide's wspace-rooted file tab ---------
    // "Workspace files" lists the whole Session workspace; this card is the same reader
    // rooted at `wspace`, so cases, results and diagrams are one click away. It is a
    // page-type tab (no address globs): the guide card opens the kind, and the body
    // lazily lists one directory at a time through the workspaceFiles Remote, opening a
    // file in the normal viewer through its dsh-resource address.
    const INTERPSS_WORKSPACE_ID = '@deepseek-ai/dsh-interpss/workspace'
    const INTERPSS_WORKSPACE_KIND = 'interpss-workspace'
    const WORKSPACE_ROOT = 'wspace'
    const workspaceButtonStyle = {
      border: '1px solid var(--dsw-alias-border-l1)',
      borderRadius: '6px',
      background: 'var(--dsw-alias-bg-layer-1)',
      color: 'var(--dsw-alias-label-primary)',
      cursor: 'pointer',
    }

    function workspacePathOf(rel) {
      return rel === '' ? WORKSPACE_ROOT : WORKSPACE_ROOT + '/' + rel
    }
    // The dsh-resource grammar from @deepseek-ai/dsh-util-workspace-path, inlined: this
    // bundle must not require a non-client util package. Segments are component-encoded,
    // with ':' left literal for Windows drive letters.
    function workspaceEncodeSegment(segment) {
      return encodeURIComponent(segment).replace(/%3A/gi, ':')
    }
    // A Session file address carries an absolute path when the session root is known:
    // the file provider's read now rejects a relative path ("path must be an absolute
    // path"), so the address uses <cwd>/wspace/<rel> and appends ?host= for an exec host.
    function workspaceFileAddressOf(sessionId, rel, rootPath, hostId) {
      const absolute = typeof rootPath === 'string' && rootPath !== ''
        ? rootPath + (rel === '' ? '' : '/' + rel)
        : workspacePathOf(rel)
      const path = absolute.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
      const query = typeof hostId === 'string' && hostId !== ''
        ? '?host=' + workspaceEncodeSegment(hostId)
        : ''
      return 'dsh-resource://file/session/' + workspaceEncodeSegment(sessionId) + '/'
        + path.split('/').map(workspaceEncodeSegment).join('/') + query
    }
    const WORKSPACE_UPLOAD_LIMIT = 16 * 1024 * 1024
    function fileToBase64(file) {
      return file.arrayBuffer().then((buffer) => {
        const bytes = new Uint8Array(buffer)
        const chunk = 0x8000
        let binary = ''
        for (let i = 0; i < bytes.length; i += chunk) {
          binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk))
        }
        return btoa(binary)
      })
    }

    function WorkspaceFolderIcon(props) {
      const size = (props && props.size) || 20
      return React.createElement('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
        React.createElement('path', { d: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' }),
      )
    }
    // The card is a workspace browser, not a repository browser: dot entries (`.DS_Store`,
    // `.git`, …) never appear, and the generator's top-level `script`/`template` helper
    // folders are hidden. A case folder's own `scripts/` directory stays visible: those
    // are the case's scenario scripts, not generator internals.
    const WORKSPACE_HIDDEN_DIRS = { script: true, template: true }
    function workspaceVisible(entry) {
      const name = String(entry.name)
      if (name.charAt(0) === '.') return false
      if (entry.type === 'directory' && WORKSPACE_HIDDEN_DIRS[name.toLowerCase()] === true) return false
      return true
    }
    function workspaceSort(entries) {
      return entries.slice().sort((a, b) => {
        const da = a.type === 'directory' ? 0 : 1
        const db = b.type === 'directory' ? 0 : 1
        return da - db || String(a.name).localeCompare(String(b.name))
      })
    }

    // A failed workspaceFiles reply carries a message (or a code); never leave the pane on
    // "loading…" by throwing from inside a fulfillment handler.
    function workspaceErrorText(error) {
      if (error === null || error === undefined) return 'workspace listing failed'
      if (typeof error === 'string') return error
      if (typeof error.message === 'string' && error.message !== '') return error.message
      if (typeof error.code === 'string' && error.code !== '') return error.code
      return String(error)
    }

    function InterPssWorkspaceTab(props) {
      const sessionId = props && props.sessionId
      const remote = props && props.remote
      const tab = props.useTabInfo().tab
      // The workspaceFiles Remote takes a WorkspaceLocation ({ path, hostId? }) and
      // requires an absolute path. Read the session cwd from the current `useSession`
      // snapshot, falling back to the older `useSessions` store.
      const cwdFromSession = typeof props.useSession === 'function'
        ? props.useSession((session) => (session && typeof session.cwd === 'string' ? session.cwd : ''))
        : ''
      const cwdFromSessions = props.useSessions((sessions) => {
        const session = sessions && sessions.byId ? sessions.byId[sessionId] : undefined
        return session && typeof session.cwd === 'string' ? session.cwd : ''
      })
      const cwd = cwdFromSession !== '' ? cwdFromSession : cwdFromSessions
      const hostId = typeof props.useProjection === 'function' ? props.useProjection('workingDirectoryHost') : undefined
      const rootPath = typeof cwd === 'string' && cwd !== ''
        ? cwd.replace(/[/\\]+$/, '') + '/' + WORKSPACE_ROOT
        : ''
      const [levels, setLevels] = React.useState({})
      const [expanded, setExpanded] = React.useState({ '': true })
      const [refreshToken, setRefreshToken] = React.useState(0)
      const controllers = React.useRef({})
      // The currently selected simulation case, highlighted in the tree (0.8.1).
      const [selectedRel, setSelectedRel] = React.useState(null)
      const selectedRowRef = React.useRef(null)
      const scrolledRelRef = React.useRef(null)
      const revealSeq = React.useRef(0)
      // Right-click actions (0.8.14): Copy remembers one path in this tab, New Folder asks
      // for a name, Paste Item copies the remembered path into the target folder.
      const [menu, setMenu] = React.useState(null)
      const [clipboard, setClipboard] = React.useState(null)
      const [newFolder, setNewFolder] = React.useState(null)
      const [folderError, setFolderError] = React.useState(null)
      const [folderSaving, setFolderSaving] = React.useState(false)
      const [deleteItem, setDeleteItem] = React.useState(null)
      const [deleteError, setDeleteError] = React.useState(null)
      const [deleteSaving, setDeleteSaving] = React.useState(false)
      const [renameItem, setRenameItem] = React.useState(null)
      const [renameError, setRenameError] = React.useState(null)
      const [renameSaving, setRenameSaving] = React.useState(false)
      const fileInputRef = React.useRef(null)
      const [uploadDir, setUploadDir] = React.useState(null)
      const [uploadError, setUploadError] = React.useState(null)

      const load = React.useCallback((rel) => {
        if (remote === undefined) return Promise.resolve()
        if (rootPath === '') {
          setLevels((cur) => Object.assign({}, cur, {
            [rel]: { entries: [], loading: false, error: 'could not resolve the workspace root for this session' },
          }))
          return Promise.resolve()
        }
        const previous = controllers.current[rel]
        if (previous !== undefined) previous.abort()
        const controller = new AbortController()
        controllers.current[rel] = controller
        setLevels((cur) => Object.assign({}, cur, {
          [rel]: Object.assign({}, cur[rel], { loading: true, error: null }),
        }))
        const location = { path: rel === '' ? rootPath : rootPath + '/' + rel }
        if (typeof hostId === 'string' && hostId !== '') location.hostId = hostId
        return remote.workspaceFiles.list(sessionId, location, controller.signal).then(
          (result) => {
            if (controller.signal.aborted) return
            // The generated Remote returns a RemoteResult: {ok:true,value} or {ok:false,error}.
            if (result && result.ok === false) {
              setLevels((cur) => Object.assign({}, cur, {
                [rel]: { entries: [], loading: false, error: workspaceErrorText(result.error) },
              }))
              return
            }
            const listing = result && result.value !== undefined ? result.value : result
            setLevels((cur) => Object.assign({}, cur, {
              [rel]: {
                entries: workspaceSort(((listing && listing.entries) || []).filter(workspaceVisible)),
                truncated: !!(listing && listing.truncated),
                loading: false,
                error: null,
              },
            }))
          },
          (error) => {
            if (controller.signal.aborted) return
            setLevels((cur) => Object.assign({}, cur, {
              [rel]: { entries: [], loading: false, error: workspaceErrorText(error) },
            }))
          },
        )
      }, [sessionId, remote, rootPath, hostId])

      // Expand the tree down to the selected case and remember its row. `selectedCaseInput`
      // is the same module-level value the InterPSS tab writes, so a tab reopened after a
      // selection change reveals the new case.
      const revealSelectedCase = React.useCallback(async () => {
        const seq = ++revealSeq.current
        const raw = typeof selectedCaseInput === 'string' ? selectedCaseInput : ''
        let rel = raw.replace(/\\/g, '/')
        const marker = '/wspace/'
        const at = rel.indexOf(marker)
        if (at !== -1) rel = rel.slice(at + marker.length)
        else if (rel.indexOf('wspace/') === 0) rel = rel.slice('wspace/'.length)
        rel = rel.replace(/^\.?\/+/, '')
        if (seq !== revealSeq.current) return
        if (rel === '' || rel.indexOf('..') !== -1) {
          setSelectedRel(null)
          return
        }
        setSelectedRel(rel)
        const parts = rel.split('/').filter(Boolean)
        let acc = ''
        for (let i = 0; i < parts.length - 1; i += 1) {
          if (seq !== revealSeq.current) return
          acc = acc === '' ? parts[i] : acc + '/' + parts[i]
          setExpanded((cur) => Object.assign({}, cur, { [acc]: true }))
          await load(acc)
        }
      }, [load])

      // Collapse back to the root: a case switch starts a fresh explorer, so folders
      // expanded for the previous case do not linger beside the new one.
      const resetTree = React.useCallback(() => {
        revealSeq.current += 1
        for (const controller of Object.values(controllers.current)) controller.abort()
        controllers.current = {}
        scrolledRelRef.current = null
        setLevels({})
        setExpanded({ '': true })
        setSelectedRel(null)
      }, [])

      const closeMenu = () => setMenu(null)
      const folderFor = (rel, entry) => {
        if (entry !== null && entry !== undefined && entry.type === 'directory') return rel
        return rel === '' ? '' : rel.slice(0, rel.lastIndexOf('/'))
      }
      const openMenu = (e, rel, entry) => {
        e.preventDefault()
        e.stopPropagation()
        setMenu({
          x: e.clientX, y: e.clientY, rel: rel, entry: entry,
          dir: folderFor(rel, entry), isDir: entry !== null && entry !== undefined && entry.type === 'directory',
          error: null,
        })
      }
      const copyItem = () => {
        if (menu === null || menu.rel === '' || menu.entry === null) return
        setClipboard({ rel: menu.rel, name: menu.entry.name, isDir: menu.entry.type === 'directory' })
        closeMenu()
      }
      const pasteItem = () => {
        if (menu === null || clipboard === null) return
        const dir = menu.dir
        callRemote('copyWorkspaceItem', { sessionId: sessionId, from: clipboard.rel, toDir: dir }).then(
          (res) => {
            if (res && res.ok) {
              closeMenu()
              setExpanded((cur) => Object.assign({}, cur, { [dir]: true }))
              load(dir)
            } else {
              setMenu((cur) => cur === null ? cur : Object.assign({}, cur, {
                error: res && res.error ? res.error : 'could not paste the item',
              }))
            }
          },
          (err) => setMenu((cur) => cur === null ? cur : Object.assign({}, cur, {
            error: String(err && err.message ? err.message : err),
          })),
        )
      }
      const beginNewFolder = () => {
        if (menu === null || menu.isDir !== true) return
        setFolderError(null)
        setNewFolder({ dir: menu.dir, name: 'New Folder' })
        closeMenu()
      }
      const createFolder = () => {
        if (newFolder === null || folderSaving) return
        setFolderSaving(true)
        setFolderError(null)
        callRemote('createWorkspaceFolder', { sessionId: sessionId, dir: newFolder.dir, name: newFolder.name }).then(
          (res) => {
            setFolderSaving(false)
            if (res && res.ok) {
              const dir = newFolder.dir
              setNewFolder(null)
              setExpanded((cur) => Object.assign({}, cur, { [dir]: true }))
              load(dir)
            } else {
              setFolderError(res && res.error ? res.error : 'could not create the folder')
            }
          },
          (err) => { setFolderSaving(false); setFolderError(String(err && err.message ? err.message : err)) },
        )
      }

      const parentOf = (rel) => (rel === '' ? '' : (rel.indexOf('/') === -1 ? '' : rel.slice(0, rel.lastIndexOf('/'))))
      const beginDelete = () => {
        if (menu === null || menu.rel === '') return
        setDeleteError(null)
        setDeleteItem({
          rel: menu.rel,
          name: menu.entry.name,
          isDir: menu.entry.type === 'directory',
          dir: parentOf(menu.rel),
        })
        closeMenu()
      }
      const deleteItemNow = () => {
        if (deleteItem === null || deleteSaving) return
        setDeleteSaving(true)
        setDeleteError(null)
        callRemote('deleteWorkspaceItem', { sessionId: sessionId, path: deleteItem.rel }).then(
          (res) => {
            setDeleteSaving(false)
            if (res && res.ok) {
              const dir = deleteItem.dir
              if (selectedRel === deleteItem.rel) setSelectedRel(null)
              setDeleteItem(null)
              load(dir)
            } else {
              setDeleteError(res && res.error ? res.error : 'could not delete the item')
            }
          },
          (err) => { setDeleteSaving(false); setDeleteError(String(err && err.message ? err.message : err)) },
        )
      }

      const beginAddFile = () => {
        if (menu === null || menu.isDir !== true) return
        setUploadDir(menu.dir)
        setUploadError(null)
        closeMenu()
        if (fileInputRef.current !== null && fileInputRef.current !== undefined) {
          fileInputRef.current.value = ''
          fileInputRef.current.click()
        }
      }
      const handleFilePicked = (e) => {
        const file = e.target && e.target.files && e.target.files[0]
        if (e.target) e.target.value = ''
        if (!file) return
        if (file.size > WORKSPACE_UPLOAD_LIMIT) {
          setUploadError('File is larger than 16 MB')
          return
        }
        const dir = uploadDir === null ? '' : uploadDir
        setUploadError(null)
        fileToBase64(file).then((data) =>
          callRemote('uploadWorkspaceFile', { sessionId: sessionId, dir: dir, name: file.name, data: data }),
        ).then(
          (res) => {
            if (res && res.ok) {
              setExpanded((cur) => Object.assign({}, cur, { [dir]: true }))
              load(dir)
            } else {
              setUploadError(res && res.error ? res.error : 'could not add the file')
            }
          },
          (err) => setUploadError(String(err && err.message ? err.message : err)),
        )
      }

      const beginRename = () => {
        if (menu === null || menu.rel === '') return
        setRenameError(null)
        setRenameItem({ rel: menu.rel, name: menu.entry.name, dir: parentOf(menu.rel) })
        closeMenu()
      }
      const renameItemNow = () => {
        if (renameItem === null || renameSaving) return
        const name = renameItem.name.trim()
        if (name === '') { setRenameError('Enter a name'); return }
        setRenameSaving(true)
        setRenameError(null)
        callRemote('renameWorkspaceItem', { sessionId: sessionId, path: renameItem.rel, name: name }).then(
          (res) => {
            setRenameSaving(false)
            if (res && res.ok) {
              const dir = renameItem.dir
              const newRel = dir === '' ? name : dir + '/' + name
              if (selectedRel === renameItem.rel) setSelectedRel(newRel)
              setRenameItem(null)
              load(dir)
            } else {
              setRenameError(res && res.error ? res.error : 'could not rename the item')
            }
          },
          (err) => { setRenameSaving(false); setRenameError(String(err && err.message ? err.message : err)) },
        )
      }

      React.useEffect(() => {
        if (menu === null) return undefined
        const onKey = (e) => { if (e.key === 'Escape') closeMenu() }
        const onDown = (e) => {
          const node = e.target
          if (node !== null && node !== undefined && typeof node.closest === 'function'
              && node.closest('[data-interpss-workspace-menu]') !== null) return
          closeMenu()
        }
        window.addEventListener('keydown', onKey)
        window.addEventListener('mousedown', onDown)
        return () => {
          window.removeEventListener('keydown', onKey)
          window.removeEventListener('mousedown', onDown)
        }
      }, [menu])

      React.useEffect(() => {
        if (!sessionId) return undefined
        let cancelled = false
        load('').then(() => {
          if (!cancelled) revealSelectedCase()
        })
        return () => {
          cancelled = true
          for (const controller of Object.values(controllers.current)) controller.abort()
        }
      }, [load, refreshToken, sessionId, revealSelectedCase])

      // Follow a case picked while the explorer is already open: the InterPSS tab publishes
      // every selection change, so the tree re-reveals and re-highlights immediately.
      React.useEffect(() => {
        const onSelection = () => {
          resetTree()
          setRefreshToken((n) => n + 1)
        }
        selectionListeners.add(onSelection)
        return () => { selectionListeners.delete(onSelection) }
      }, [resetTree])

      // Bring the highlighted row into view once its level has rendered.
      React.useEffect(() => {
        if (selectedRel === null || scrolledRelRef.current === selectedRel) return
        const node = selectedRowRef.current
        if (node === null || node === undefined) return
        if (typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'center' })
        scrolledRelRef.current = selectedRel
      }, [selectedRel, levels])

      if (!sessionId) {
        return React.createElement('div', {
          style: { padding: '12px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' },
        }, 'No workspace is available for this session.')
      }

      const toggle = (rel) => {
        if (expanded[rel] === true) {
          setExpanded((cur) => {
            const next = Object.assign({}, cur)
            delete next[rel]
            return next
          })
          return
        }
        setExpanded((cur) => Object.assign({}, cur, { [rel]: true }))
        if (levels[rel] === undefined) load(rel)
      }

      const open = (rel, entry) => {
        if (entry.type === 'directory') {
          toggle(rel)
          return
        }
        if (entry.type === 'file' && tab !== undefined) {
          tab.actions.openResource(workspaceFileAddressOf(sessionId, rel, rootPath, hostId))
        }
      }

      const refresh = () => {
        resetTree()
        setRefreshToken((n) => n + 1)
      }

      const rows = []
      const renderLevel = (rel, depth) => {
        const level = levels[rel]
        if (level === undefined) return
        if (level.error !== null && level.error !== undefined) {
          rows.push(React.createElement('div', {
            key: rel + ':error',
            style: { padding: '6px 10px', fontSize: '12px', color: 'var(--dsw-alias-state-error-primary)' },
          }, level.error))
          return
        }
        if (level.loading === true && level.entries === undefined) {
          rows.push(React.createElement('div', {
            key: rel + ':loading',
            style: { padding: '6px 10px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' },
          }, 'loading…'))
          return
        }
        if (level.entries.length === 0) {
          rows.push(React.createElement('div', {
            key: rel + ':empty',
            style: { padding: '6px 10px', fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)' },
          }, 'empty'))
          return
        }
        for (const entry of level.entries) {
          const childRel = rel === '' ? entry.name : rel + '/' + entry.name
          const isDir = entry.type === 'directory'
          const isOpen = isDir && expanded[childRel] === true
          const isSelected = selectedRel !== null && childRel === selectedRel
          rows.push(React.createElement('div', {
            key: childRel,
            ref: isSelected ? (node) => { selectedRowRef.current = node } : undefined,
            onContextMenu: (e) => openMenu(e, childRel, entry),
            style: {
              display: 'flex', alignItems: 'center', minHeight: '22px',
              paddingLeft: (8 + depth * 14) + 'px', paddingRight: '8px',
              background: isSelected ? 'var(--dsw-alias-interactive-bg-hover)' : 'transparent',
              borderRadius: '4px',
            },
          },
            React.createElement('button', {
              type: 'button',
              onClick: () => open(childRel, entry),
              title: workspacePathOf(childRel),
              style: {
                display: 'flex', alignItems: 'center', gap: '6px', flex: '1 1 auto', minWidth: 0,
                padding: '1px 0', border: 'none', background: 'transparent', textAlign: 'left',
                cursor: 'pointer', font: 'inherit', fontSize: '12px',
                color: isSelected
                  ? 'var(--dsw-alias-brand-primary)'
                  : (isDir ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)'),
                fontWeight: isSelected ? 600 : 400,
              },
            },
              isDir
                ? React.createElement(WorkspaceFolderIcon, { size: 15 })
                : React.createElement('span', { style: { width: '15px', flex: 'none' } }),
              React.createElement('span', {
                style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
              }, entry.name),
            ),
          ))
          if (isOpen) renderLevel(childRel, depth + 1)
        }
      }
      renderLevel('', 0)

      const menuItem = (label, enabled, run, title) => React.createElement('button', {
        type: 'button',
        onClick: run,
        disabled: !enabled,
        title: title,
        style: {
          textAlign: 'left', padding: '6px 10px', border: 'none', borderRadius: '5px',
          background: 'transparent', color: 'var(--dsw-alias-label-primary)', font: 'inherit',
          fontSize: '12px', cursor: enabled ? 'pointer' : 'not-allowed', opacity: enabled ? 1 : 0.45,
        },
      }, label)

      const menuWidth = 190
      const menuHeight = menu !== null && menu.error !== null ? 150 : 110
      const menuEl = menu === null ? null : React.createElement('div', {
        'data-interpss-workspace-menu': true,
        onMouseDown: (e) => e.stopPropagation(),
        style: {
          position: 'fixed',
          left: Math.max(8, Math.min(menu.x, (window.innerWidth || 1200) - menuWidth - 8)),
          top: Math.max(8, Math.min(menu.y, (window.innerHeight || 800) - menuHeight - 8)),
          zIndex: 10000, minWidth: menuWidth + 'px', padding: '4px',
          background: 'var(--dsw-alias-bg-overlay)', border: '1px solid var(--dsw-alias-border-l1)',
          borderRadius: '8px', boxShadow: '0 8px 24px rgba(0, 0, 0, 0.35)',
          display: 'flex', flexDirection: 'column', gap: '2px',
        },
      },
        menuItem('New Folder', menu.isDir, beginNewFolder,
          menu.isDir ? 'Create a folder here' : 'Select a folder first'),
        menuItem('Add File', menu.isDir, beginAddFile,
          menu.isDir ? 'Copy a file from your computer into this folder' : 'Select a folder first'),
        menuItem('Rename', menu.rel !== '', beginRename,
          menu.rel === '' ? 'Select an item first' : 'Rename this item'),
        React.createElement('div', {
          style: { height: '1px', margin: '4px 6px', background: 'var(--dsw-alias-border-l1)' },
        }),
        menuItem('Copy', menu.rel !== '', copyItem, 'Copy this item'),
        menuItem('Paste', clipboard !== null, pasteItem,
          clipboard === null ? 'Copy an item first' : 'Paste ' + clipboard.name),
        menuItem('Delete', menu.rel !== '', beginDelete, 'Delete this item'),
        menu.error !== null && menu.error !== undefined ? React.createElement('div', {
          style: { padding: '4px 8px', fontSize: '11px', color: 'var(--dsw-alias-state-error-primary)' },
        }, menu.error) : null,
      )

      const newFolderEl = newFolder === null ? null : React.createElement('div', {
        style: {
          position: 'fixed', inset: 0, zIndex: 10001, background: 'rgba(0, 0, 0, 0.35)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px',
        },
        onClick: () => { if (!folderSaving) setNewFolder(null) },
      },
        React.createElement('div', {
          onClick: (e) => e.stopPropagation(),
          style: {
            width: '100%', maxWidth: '320px', background: 'var(--dsw-alias-bg-overlay)',
            border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '10px', padding: '16px',
            display: 'flex', flexDirection: 'column', gap: '10px', boxShadow: '0 8px 30px rgba(0, 0, 0, 0.35)',
          },
        },
          React.createElement('div', { style: { fontWeight: 600, fontSize: '14px' } }, 'New Folder'),
          React.createElement('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } },
            'In ' + (newFolder.dir === '' ? 'InterPSS Workspace' : 'InterPSS Workspace/' + newFolder.dir)),
          React.createElement('input', {
            autoFocus: true,
            value: newFolder.name,
            onChange: (e) => setNewFolder({ dir: newFolder.dir, name: e.target.value }),
            onKeyDown: (e) => {
              if (e.key === 'Enter') createFolder()
              if (e.key === 'Escape' && !folderSaving) setNewFolder(null)
            },
            style: {
              width: '100%', boxSizing: 'border-box', padding: '5px 8px', borderRadius: '6px',
              border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-1)',
              color: 'var(--dsw-alias-label-primary)', fontSize: '12px',
            },
          }),
          folderError !== null ? React.createElement('div', {
            style: { fontSize: '11px', color: 'var(--dsw-alias-state-error-primary)' },
          }, folderError) : null,
          React.createElement('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px' } },
            React.createElement('button', {
              type: 'button', onClick: () => setNewFolder(null), disabled: folderSaving,
              style: Object.assign({}, workspaceButtonStyle, { padding: '4px 10px', fontSize: '12px' }),
            }, 'Cancel'),
            React.createElement('button', {
              type: 'button', onClick: createFolder, disabled: folderSaving,
              style: Object.assign({}, workspaceButtonStyle, {
                padding: '4px 10px', fontSize: '12px',
                borderColor: 'var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-brand-primary)',
                opacity: folderSaving ? 0.6 : 1,
              }),
            }, folderSaving ? 'Creating…' : 'Create'),
          ),
        ),
      )

      const renameEl = renameItem === null ? null : React.createElement('div', {
        style: {
          position: 'fixed', inset: 0, zIndex: 10001, background: 'rgba(0, 0, 0, 0.35)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px',
        },
        onClick: () => { if (!renameSaving) setRenameItem(null) },
      },
        React.createElement('div', {
          onClick: (e) => e.stopPropagation(),
          style: {
            width: '100%', maxWidth: '340px', background: 'var(--dsw-alias-bg-overlay)',
            border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '10px', padding: '16px',
            display: 'flex', flexDirection: 'column', gap: '10px', boxShadow: '0 8px 30px rgba(0, 0, 0, 0.35)',
          },
        },
          React.createElement('div', { style: { fontWeight: 600, fontSize: '14px' } }, 'Rename'),
          React.createElement('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } },
            'Rename “' + renameItem.name + '”'),
          React.createElement('input', {
            autoFocus: true,
            value: renameItem.name,
            onChange: (e) => setRenameItem({ rel: renameItem.rel, name: e.target.value, dir: renameItem.dir }),
            onKeyDown: (e) => {
              if (e.key === 'Enter') renameItemNow()
              if (e.key === 'Escape' && !renameSaving) setRenameItem(null)
            },
            style: {
              width: '100%', boxSizing: 'border-box', padding: '5px 8px', borderRadius: '6px',
              border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-1)',
              color: 'var(--dsw-alias-label-primary)', fontSize: '12px',
            },
          }),
          renameError !== null ? React.createElement('div', {
            style: { fontSize: '11px', color: 'var(--dsw-alias-state-error-primary)' },
          }, renameError) : null,
          React.createElement('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px' } },
            React.createElement('button', {
              type: 'button', onClick: () => setRenameItem(null), disabled: renameSaving,
              style: Object.assign({}, workspaceButtonStyle, { padding: '4px 10px', fontSize: '12px' }),
            }, 'Cancel'),
            React.createElement('button', {
              type: 'button', onClick: renameItemNow, disabled: renameSaving,
              style: Object.assign({}, workspaceButtonStyle, {
                padding: '4px 10px', fontSize: '12px',
                borderColor: 'var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-brand-primary)',
                opacity: renameSaving ? 0.6 : 1,
              }),
            }, renameSaving ? 'Renaming…' : 'Rename'),
          ),
        ),
      )

      const deleteEl = deleteItem === null ? null : React.createElement('div', {
        style: {
          position: 'fixed', inset: 0, zIndex: 10001, background: 'rgba(0, 0, 0, 0.35)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px',
        },
        onClick: () => { if (!deleteSaving) setDeleteItem(null) },
      },
        React.createElement('div', {
          onClick: (e) => e.stopPropagation(),
          style: {
            width: '100%', maxWidth: '340px', background: 'var(--dsw-alias-bg-overlay)',
            border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '10px', padding: '16px',
            display: 'flex', flexDirection: 'column', gap: '10px', boxShadow: '0 8px 30px rgba(0, 0, 0, 0.35)',
          },
        },
          React.createElement('div', { style: { fontWeight: 600, fontSize: '14px' } }, 'Delete'),
          React.createElement('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } },
            'Delete “' + deleteItem.name + '”' + (deleteItem.isDir ? ' and its contents?' : '?') + ' This cannot be undone.'),
          deleteError !== null ? React.createElement('div', {
            style: { fontSize: '11px', color: 'var(--dsw-alias-state-error-primary)' },
          }, deleteError) : null,
          React.createElement('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px' } },
            React.createElement('button', {
              type: 'button', onClick: () => setDeleteItem(null), disabled: deleteSaving,
              style: Object.assign({}, workspaceButtonStyle, { padding: '4px 10px', fontSize: '12px' }),
            }, 'Cancel'),
            React.createElement('button', {
              type: 'button', onClick: deleteItemNow, disabled: deleteSaving,
              style: Object.assign({}, workspaceButtonStyle, {
                padding: '4px 10px', fontSize: '12px',
                borderColor: 'var(--dsw-alias-state-error-primary)', color: 'var(--dsw-alias-state-error-primary)',
                opacity: deleteSaving ? 0.6 : 1,
              }),
            }, deleteSaving ? 'Deleting…' : 'Delete'),
          ),
        ),
      )

      return React.createElement('div', {
        style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 },
      },
        React.createElement('div', {
          style: {
            display: 'flex', alignItems: 'center', gap: '8px', padding: '8px',
            borderBottom: '1px solid var(--dsw-alias-border-l1)', flex: 'none',
          },
        },
          React.createElement('span', {
            style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' },
          }, 'InterPSS Workspace/'),
          React.createElement('span', { style: { flex: '1 1 auto' } }),
          React.createElement('button', {
            type: 'button',
            onClick: refresh,
            title: 'Refresh the wspace tree',
            style: Object.assign({}, workspaceButtonStyle, { padding: '3px 8px', fontSize: '11px' }),
          }, 'Refresh'),
        ),
        React.createElement('input', {
          type: 'file',
          ref: fileInputRef,
          style: { display: 'none' },
          onChange: handleFilePicked,
        }),
        uploadError !== null ? React.createElement('div', {
          style: {
            padding: '6px 10px', fontSize: '11px', color: 'var(--dsw-alias-state-error-primary)',
            borderBottom: '1px solid var(--dsw-alias-border-l1)',
          },
        }, uploadError) : null,
        React.createElement('div', {
          style: { flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '4px 0' },
          onContextMenu: (e) => {
            if (e.target === e.currentTarget) openMenu(e, '', { type: 'directory', name: '' })
          },
        }, rows),
        menuEl,
        newFolderEl,
        renameEl,
        deleteEl,
      )
    }

    const sidebarRightTabs = ctx.get('sidebarRightTabs')
    const remote = ctx.get('remote')
    if (sidebarRightTabs !== undefined && remote !== undefined) {
      slots.inject('sidebar.right.pane.tab', () => slots.register(
        { name: 'sidebar.right.pane.tab', key: INTERPSS_WORKSPACE_ID },
        (props) => React.createElement(InterPssWorkspaceTab, Object.assign({}, props, { remote: remote, callRemote: callRemote })),
      ))
      slots.inject('sidebar.right.pane.tab.title', () => slots.register(
        { name: 'sidebar.right.pane.tab.title', key: INTERPSS_WORKSPACE_ID },
        () => React.createElement('span', null, 'InterPSS Workspace'),
      ))
      ctx.effect(() => sidebarRightTabs.register({
        id: INTERPSS_WORKSPACE_ID,
        kind: INTERPSS_WORKSPACE_KIND,
        priority: 'builtin',
        title: () => 'InterPSS Workspace',
        guide: [{
          id: 'wspace',
          order: 20,
          title: () => 'InterPSS Workspace',
          description: () => 'Browse files in InterPSS workspace',
          icon: WorkspaceFolderIcon,
        }],
      }), 'interpss: workspace tab type')
    }
  },
}

    return module.exports;
  }
});
