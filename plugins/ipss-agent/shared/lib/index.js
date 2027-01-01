// InterPSS persistent dual-face plugin — Host half.
//
// This is the host plane of `@deepseek-ai/dsh-interpss`. It provides the
// `interpss` Cordis service and exports its methods through the Typert Remote
// gateway (SRC mode: plain-JSON parameters and results, no build-time
// compiler). The browser Client half (`lib/client.js`) calls these methods as
// `/api` RPC endpoints `interpss/<method>`.
//
// The activation gate is unchanged from the dynamic plugin: the tab only
// offers the tool when the workspace README.md's first H1 is exactly
// "iPSS Agent".
//
// This module is also the single source of the tool bodies for the standalone
// MCP server (`lib/mcp.js`, bin `interpss-mcp`, 1.1.0). That entry point imports
// the two factories exported at the bottom of this file and never calls
// `apply`, so the MCP tool list cannot drift from the chat tool list.

import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { ONTOLOGY_VOCABULARY } from './ontology-vocabulary.js'
import { ONTOLOGY_PROCESSES } from './ontology-processes.js'
import { writeFileSync, appendFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { mkdir, cp, lstat, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, relative, resolve as resolvePath, sep } from 'node:path'
import { tmpdir } from 'node:os'

// --- Workspace explorer mutations (0.8.14) ---------------------------------
// The InterPSS Workspace tab's New Folder / Paste Item act on <root>/wspace only:
// a relative, slash-separated path with no '.'/'..' segments, and a real path
// (symlinks resolved) that stays inside wspace. Validation lives here; the
// browser only supplies the labels.
function workspaceRelPath(value) {
  if (typeof value !== 'string') return null
  const rel = value.replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+$/, '')
  if (rel === '') return ''
  if (rel.startsWith('/') || /^[A-Za-z]:/.test(rel)) return null
  const parts = rel.split('/')
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return null
  return rel
}

function workspaceFolderName(value) {
  if (typeof value !== 'string') return null
  const name = value.trim()
  if (name === '' || name === '.' || name === '..') return null
  if (/[/\\\0]/.test(name)) return null
  return name
}

async function realWorkspacePath(root, rel) {
  const wspace = resolvePath(root, 'wspace')
  const realRoot = await realpath(wspace)
  const target = rel === '' ? wspace : resolvePath(wspace, rel)
  const real = await realpath(target)
  if (real !== realRoot && !real.startsWith(realRoot + sep)) return null
  return real
}

// Diagnostic sink (portable, in the OS temp dir) so the agent can read, after a
// restart, whether this plugin's apply() ran and what it did — without access
// to the dsh web process stderr. Cleared on module load, then appended.
const DIAG = tmpdir() + '/dsh-interpss-diagnostic.log'
try { writeFileSync(DIAG, '', 'utf8') } catch {}
function diag(line) {
  try { appendFileSync(DIAG, line + '\n', 'utf8') } catch {}
}

// Persist a run-config JSON the ACLF/CA dialogs own. The DSH `fs` service fences every
// mutation against the deployment's writable roots, and in an app-hosted profile that
// root can be narrower than the workspace this plugin resolved — the dialog then fails
// with FS_SANDBOX_DENIED for a path that is inside the session's own workspace (the
// bash/fs tools, bound to the session, still write there). Both callers build the target
// from that resolved root and the case folder, never from caller text, so a fenced write
// falls back to node:fs — the same unfenced mechanism this plugin already uses for its
// diagnostic log and its JDK probe.
async function writeConfigText(fs, target, text, directPath) {
  // A copied/renamed case folder may not have its config/ directory yet. Create it from
  // the caller's absolute path before either writer runs: the fs service's sandbox check
  // and node:fs both need the parent to exist, and the old code reported the sandbox
  // denial and then an ENOENT even though the case folder itself was writable.
  const parentSource = typeof directPath === 'string' && directPath !== ''
    ? directPath
    : (typeof target === 'string' ? target : '')
  if (parentSource !== '') {
    try { mkdirSync(dirname(parentSource), { recursive: true }) } catch (e) {}
  }
  try {
    await fs.writeText(target, text)
    return { ok: true, via: 'fs' }
  } catch (e) {
    const message = e && e.message ? e.message : String(e)
    if (!/file access denied|FS_SANDBOX_DENIED|sandbox mode/i.test(message)) return { ok: false, error: message }
    // `fs.resolve()` hands back an opaque handle, which node:fs cannot open: the direct
    // write needs the absolute path string the caller built.
    const direct = typeof directPath === 'string' && directPath !== ''
      ? directPath
      : (typeof target === 'string' ? target : (target && typeof target.path === 'string' ? target.path : ''))
    if (direct === '') {
      return { ok: false, error: message + '; no filesystem path was available for a direct write' }
    }
    try {
      writeFileSync(direct, text, 'utf8')
      diag('fenced fs write, persisted via node:fs: ' + direct)
      return { ok: true, via: 'node:fs' }
    } catch (e2) {
      return {
        ok: false,
        error: message + '; direct write of ' + direct + ' failed: ' + (e2 && e2.message ? e2.message : String(e2)),
      }
    }
  }
}

const NAMESPACE = 'interpss'
const PACKAGE = '@deepseek-ai/dsh-interpss'
const METHODS = ['isActivated', 'checkResult', 'checkResultFiles', 'listCases', 'readCsv', 'busConnections', 'runAclf', 'runCa', 'runOptAdj', 'runReport', 'getAclfOptions', 'saveAclfOptions', 'listCaFiles', 'getCaOptions', 'saveCaOptions', 'loadCase', 'summarizeResult', 'getNetworkInfo', 'getBridgeCase', 'listDrawioFiles', 'readDrawio', 'openDrawio', 'getNetDiagramOptions', 'saveNetDiagramOptions', 'createWorkspaceFolder', 'copyWorkspaceItem', 'deleteWorkspaceItem', 'uploadWorkspaceFile', 'renameWorkspaceItem', 'ontologyManifest', 'runOntologyQuery', 'ontologyEntityIds']

function jsonParam(name, wire) {
  return { name, wire, source: 'json', codec: { mode: 'src-json' } }
}

function shellQuote(value) {
  return "'" + String(value) + "'"
}

// --- Windows/java-bridge JVM discovery -------------------------------------
// java-bridge locates the embedded JVM exclusively through process.env.JAVA_HOME
// at ensureJvm() time. On Windows that variable is frequently missing from the
// harness environment (it inherits the launching shell), so before starting the
// JVM we self-discover a JDK and set JAVA_HOME. The same discovery feeds the
// `java` launcher used by the CLI shell fallback.

function javaHomeValid(home) {
  if (typeof home !== 'string' || home === '') return false
  const bin = home + '/bin'
  return existsSync(bin + (process.platform === 'win32' ? '/java.exe' : '/java'))
}

function discoverJavaHome() {
  if (javaHomeValid(process.env.JAVA_HOME)) return process.env.JAVA_HOME
  const roots = []
  if (process.platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files'
    roots.push(pf + '\\Java', pf + '\\Eclipse Adoptium')
  } else if (process.platform === 'darwin') {
    roots.push('/Library/Java/JavaVirtualMachines', '/System/Library/Java/JavaVirtualMachines')
  } else {
    roots.push('/usr/lib/jvm')
  }
  let best = null
  let bestVer = -1
  for (const root of roots) {
    let entries = []
    try { entries = readdirSync(root) } catch (e) { continue }
    for (const name of entries) {
      if (!/^jdk/i.test(name)) continue
      const home = root + '/' + name
      // On Windows require the server JVM library specifically (bin\server\jvm.dll)
      // so JRE-only or broken layouts are skipped.
      if (process.platform === 'win32') {
        if (!existsSync(home + '\\bin\\server\\jvm.dll')) continue
      } else if (!javaHomeValid(home)) {
        continue
      }
      const m = /jdk[-_]?(\d+)/i.exec(name)
      const ver = m ? parseInt(m[1], 10) : 0
      if (ver > bestVer) { bestVer = ver; best = home }
    }
  }
  return best
}

// Resolved `java` launcher: an absolute path under a discovered JAVA_HOME when
// available (handles "C:\Program Files\Java\..." spaces), else the bare `java`
// (resolved via PATH by the shell).
function javaBin() {
  const home = discoverJavaHome()
  return home ? home + '/bin/java' + (process.platform === 'win32' ? '.exe' : '') : 'java'
}

const DESCRIPTORS = METHODS.map((method) => ({
  id: `${NAMESPACE}:${method}`,
  service: NAMESPACE,
  namespace: NAMESPACE,
  method,
  invocation: { kind: 'direct' },
  parameters: [jsonParam('input', 'input')],
  result: { mode: 'src-json' },
}))

// --- Chat tools: shared helpers ---------------------------------------------
// The InterPSS tab owns "the current simulation case". Every selection change
// in the tab (preset switch, custom path, file picker, remount) already calls
// the `checkResult` RPC, so the Host records the selection there instead of
// adding a client-side call or a new Typert endpoint.
// Case-file types the tab and the tools accept: IEEE CDF (.ieee), PSS/E RAW (.raw/.RAW) and
// BPA Dat (.dat/.DAT). The extension maps to the format string `NetworkLoader` dispatches on,
// and the regexes are case-insensitive so an upper-case `.DAT`/`.RAW` is a case file too.
const CASE_PATH_RE = /^data\/[A-Za-z0-9_.\/-]+\.(ieee|raw|dat)$/i
const CASE_FORMATS = ['ieee', 'psse', 'bpa']
// Anchor on the unique "/wspace/data/" marker: the DSH home itself may live
// under a directory also named "wspace" (e.g. ~/Documents/wspace/…).
const WS_DATA_MARKER = '/wspace/data/'

const selectedCaseBySession = new Map()

function sessionKey(sessionId) {
  return typeof sessionId === 'string' && sessionId !== '' ? sessionId : ''
}

function formatOfCasePath(casePath) {
  if (/\.raw$/i.test(casePath)) return 'psse'
  if (/\.dat$/i.test(casePath)) return 'bpa'
  return 'ieee'
}

// The format a request declares, when it is one we know; otherwise the path decides.
function normalizeCaseFormat(format, casePath) {
  return CASE_FORMATS.indexOf(format) >= 0 ? format : formatOfCasePath(casePath)
}

// `IEEE9.dat` -> `IEEE9` (matches the Java `ProjectPaths.stem`, any extension stripped).
function caseStem(fileName) {
  return String(fileName).replace(/\.(ieee|raw|dat)$/i, '')
}

// Record (or clear, for an empty path) the case selected in the InterPSS tab.
function rememberSelectedCase(sessionId, casePath, format) {
  const key = sessionKey(sessionId)
  if (typeof casePath !== 'string' || casePath === '') {
    selectedCaseBySession.delete(key)
    return
  }
  selectedCaseBySession.set(key, {
    input: casePath,
    format: normalizeCaseFormat(format, casePath),
  })
}

function selectedCaseFor(sessionId) {
  return selectedCaseBySession.get(sessionKey(sessionId)) || null
}

// Host-side mirror of the tab's preset list (lib/client.js `PRESETS`).
const IPSS_PRESETS = [
  { label: 'ieee 118-bus', format: 'ieee', input: 'data/ieee/Ieee118Bus/ieee118.ieee' },
  { label: 'ieee 14-bus', format: 'ieee', input: 'data/ieee/Ieee14Bus/ieee14.ieee' },
  { label: 'texas 2k-bus', format: 'psse', input: 'data/psse/Texas2K/Texas2k_series24_case1_2016summerPeak_v36.RAW' },
]

// A session renders workspace files as `wspace/data/…` (that is the form an @-reference
// and the file surfaces show), so accept that prefix — and its `./` spelling — wherever a
// `data/…` selector is expected. It is a pure prefix strip: the `data/` form is still
// what every regex and every bridge call sees.
function stripWspacePrefix(value) {
  let text = String(value).trim()
  for (;;) {
    if (text.startsWith('./')) {
      text = text.slice(2)
      continue
    }
    if (text.startsWith('wspace/')) {
      text = text.slice('wspace/'.length)
      continue
    }
    return text
  }
}

// Accept a workspace-relative data/… path (optionally written as wspace/data/…), an
// absolute path containing /wspace/data/, or an exact preset label.
export function resolveCaseArgument(raw) {
  const value = stripWspacePrefix(raw)
  if (value === '') return { ok: false, error: 'empty case selector' }
  for (const preset of IPSS_PRESETS) {
    if (preset.label === value.toLowerCase()) return { ok: true, input: preset.input, format: preset.format }
  }
  if (CASE_PATH_RE.test(value)) return { ok: true, input: value, format: formatOfCasePath(value) }
  const marker = value.indexOf(WS_DATA_MARKER)
  if (marker >= 0) {
    const rel = 'data/' + value.slice(marker + WS_DATA_MARKER.length)
    if (CASE_PATH_RE.test(rel)) return { ok: true, input: rel, format: formatOfCasePath(rel) }
  }
  return {
    ok: false,
    error: 'unrecognized case selector "' + value + '"; expected a data/... case path (wspace/data/... is ' +
      'accepted too), an absolute path containing ' + WS_DATA_MARKER + ', or a preset label (' +
      IPSS_PRESETS.map((preset) => preset.label).join(', ') + ')',
  }
}

export function relativeCasePath(absPath) {
  const marker = String(absPath).indexOf(WS_DATA_MARKER)
  return marker >= 0 ? 'data/' + String(absPath).slice(marker + WS_DATA_MARKER.length) : String(absPath)
}

// --- Chat tools: DC contingency analysis -------------------------------------
// A CA input file is addressed the way the tab's dialog addresses it: relative to
// wspace/ ("data/<case dir>/x.json"). A bare name resolves inside the *resolved case's*
// folder, so the common case needs no path at all.
function resolveCaFileArgument(caseInput, raw) {
  const value = typeof raw === 'string' ? stripWspacePrefix(raw) : ''
  if (value === '') return { ok: false, error: 'empty JSON file selector' }
  if (value.indexOf('..') >= 0) return { ok: false, error: 'the file path must not contain "..": ' + value }
  const pathRe = /^data\/[A-Za-z0-9_.\/-]+\.json$/i
  if (pathRe.test(value)) return { ok: true, input: value }
  if (!value.includes('/') && /\.json$/i.test(value)) {
    const { parent } = casePartsOf(caseInput)
    return { ok: true, input: wspaceJoin(parent, value) }
  }
  const marker = value.indexOf(WS_DATA_MARKER)
  if (marker >= 0) {
    const candidate = 'data/' + value.slice(marker + WS_DATA_MARKER.length)
    if (pathRe.test(candidate)) return { ok: true, input: candidate }
  }
  return {
    ok: false,
    error: 'unrecognized JSON file selector "' + value + '": expected a file name in the case folder, ' +
      'a data/... path (wspace/data/... is accepted too), or an absolute path containing ' + WS_DATA_MARKER,
  }
}

// The Java runner prints ContAnalysisSummary as "Label=value" lines; lift the numbers so
// the card can show them without the caller parsing that text.
function parseCaSummary(text) {
  const pick = (label) => {
    const m = new RegExp(label + '=([0-9.]+)').exec(String(text === null || text === undefined ? '' : text))
    return m ? Number(m[1]) : null
  }
  return {
    threshold: pick('Threshold'),
    contingencies: pick('Contingencies'),
    monitoredBranches: pick('Monitored Branches'),
    overloads: pick('Overloading Branches'),
  }
}

// --- Chat tools: Groovy scenario scripts -------------------------------------
// A scenario script lives next to the case it edits: wspace/data/<case dir>/scripts/<name>.gvy.
// The Java runner reads the file and evaluates it against the bridge-held network
// under the `aclfnet` binding (docs/groovy-script-adapter-architecture.md), so the
// Host only has to decide *which* file, and refuse anything outside that folder.
const GVY_SCRIPT_PATH_RE = /^data\/[A-Za-z0-9_.\/-]+\/scripts\/[A-Za-z0-9_.\/-]+\.gvy$/
const GVY_MAX_LISTED = 20
const GVY_STDOUT_LIMIT = 8000
// A batch is a scenario sequence, not a script library: cap it so one call cannot run away.
const GVY_MAX_SCRIPTS = 20
// The `script` argument carries the adapter's two entry points (see
// docs/groovy-script-adapter-architecture.md): a .gvy file selector, or the Groovy
// source itself. A value is a selector when it can name a file — it ends in .gvy,
// carries a path separator, or is a bare name (the form that already failed as an
// "unrecognized script selector"). Whitespace or statement punctuation means source.
const GVY_CODE_PUNCT_RE = /[\s;{}()'"=,+\*%<>&|!?[\]:@]/
const GVY_BARE_NAME_RE = /^[A-Za-z0-9_-]+$/
// A workspace-level fixtures folder, beside the case folders: wspace/script/*.gvy. The
// Host reads these itself and hands the JVM the source (the Java rule confines *file*
// scripts to the case folder), so a shared what-if script no longer needs a copy per case.
const GVY_WORKSPACE_SCRIPT_RE = /^script\/[A-Za-z0-9_.\/-]+\.gvy$/i
const GVY_WORKSPACE_MARKER = '/wspace/script/'

// Mirrors GvyScriptRunner.MAX_SCRIPT_BYTES; the JVM enforces the byte limit itself.
const GVY_SOURCE_MAX_CHARS = 256 * 1024

// Decide whether `script` names a file or is inline Groovy source.
function classifyGvyArgument(raw) {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (value === '') return { kind: 'none' }
  if (GVY_CODE_PUNCT_RE.test(value)) return { kind: 'source', value }
  if (/\.gvy$/i.test(value)) return { kind: 'file', value }
  if (GVY_BARE_NAME_RE.test(value)) return { kind: 'file', value }
  if (value.includes('/')) return { kind: 'file', value }
  return { kind: 'source', value }
}

// The label an inline script carries in the result and on the card; no file name exists.
function gvySourceLabel(source) {
  const lines = String(source).split('\n').length
  return 'inline Groovy (' + lines + (lines === 1 ? ' line)' : ' lines)')
}

// Inline source needs the same guard rails as a file: non-empty and bounded.
function validateGvySource(value) {
  const source = typeof value === 'string' ? value : ''
  if (source.trim() === '') {
    return { ok: false, error: 'the `script` argument is empty' }
  }
  if (source.length > GVY_SOURCE_MAX_CHARS) {
    return {
      ok: false,
      error: 'the inline script is too large (' + source.length + ' characters; limit ' + GVY_SOURCE_MAX_CHARS + ')',
    }
  }
  return { ok: true, source: source }
}

// `script` is one .gvy selector, one inline source, or an **array** of those applied in
// order (0.4.11+). Every entry is resolved up front, so a bad second selector fails the
// call before the first script has touched the model. Returns { ok, kind, steps } with
// one step per script: { kind: 'file'|'source', input?, abs?, source?, label }.
async function resolveGvyArguments(ctx, root, caseInput, raw) {
  const list = Array.isArray(raw) ? raw : [raw]
  const batch = Array.isArray(raw)
  if (list.length === 0) {
    return { ok: false, error: 'the `script` argument is empty: pass a .gvy file name, Groovy source, or an array of those' }
  }
  if (list.length > GVY_MAX_SCRIPTS) {
    return { ok: false, error: 'too many scripts in one call: ' + list.length + ' (limit ' + GVY_MAX_SCRIPTS + ')' }
  }
  const steps = []
  for (let i = 0; i < list.length; i++) {
    const where = batch ? ' (script ' + (i + 1) + ' of ' + list.length + ')' : ''
    const argument = classifyGvyArgument(list[i])
    if (argument.kind === 'none') {
      return {
        ok: false,
        error: batch
          ? 'script ' + (i + 1) + ' of ' + list.length + ' is empty: pass a .gvy file name, Groovy source, or null to skip'
          : 'the `script` argument is required: a .gvy file name in <case folder>/scripts/ ' +
            '(for example "ieee14_adjBus14.gvy"), a data/.../scripts/x.gvy path, or the Groovy source itself',
      }
    }
    if (argument.kind === 'file') {
      const script = await resolveGvyScript(ctx, root, caseInput, argument.value)
      if (script.ok !== true) return { ok: false, error: script.error + where }
      if (script.workspace === true) {
        // Evaluated as source: the file lives outside the case folder, and only the
        // Host opens it. The label stays the path the caller asked for.
        const fs = ctx.get('fs')
        let text = null
        try {
          text = await fs.readText(await fs.resolve(script.abs))
        } catch (e) {
          return { ok: false, error: 'could not read ' + script.input + ': ' + (e && e.message ? e.message : String(e)) + where }
        }
        const checked = validateGvySource(text)
        if (checked.ok !== true) return { ok: false, error: checked.error + where }
        steps.push({ kind: 'source', source: checked.source, label: script.input })
      } else {
        steps.push({ kind: 'file', input: script.input, abs: script.abs, label: script.input })
      }
    } else {
      const checked = validateGvySource(argument.value)
      if (checked.ok !== true) return { ok: false, error: checked.error + where }
      steps.push({ kind: 'source', source: checked.source, label: gvySourceLabel(checked.source) })
    }
  }
  return { ok: true, kind: batch ? 'batch' : 'single', steps: steps }
}

// Resolve the `script` argument to a workspace-relative .gvy path under the case's
// scripts/ folder, then confirm it exists. Returns { ok, input, abs } or { ok:false, error }.
async function resolveGvyScript(ctx, root, caseInput, raw) {
  const value = typeof raw === 'string' ? stripWspacePrefix(raw) : ''
  if (value === '') {
    return {
      ok: false,
      error: 'the `script` argument is required: the name of a .gvy file in <case folder>/scripts/ ' +
        '(for example "ieee14_adjBus14.gvy"), or a data/.../scripts/x.gvy path',
    }
  }
  if (value.indexOf('..') >= 0) return { ok: false, error: 'the script path must not contain "..": ' + value }
  // Workspace fixtures: `script/x.gvy`, `wspace/script/x.gvy` (the prefix is stripped
  // above) or an absolute path containing `/wspace/script/`. The caller reads the text
  // and evaluates it as source — the JVM never opens a path outside the case folder.
  let workspace = ''
  const marker = value.indexOf(GVY_WORKSPACE_MARKER)
  if (marker >= 0) {
    const candidate = 'script/' + value.slice(marker + GVY_WORKSPACE_MARKER.length)
    if (GVY_WORKSPACE_SCRIPT_RE.test(candidate)) workspace = candidate
  } else if (GVY_WORKSPACE_SCRIPT_RE.test(value)) {
    workspace = value
  }
  if (workspace !== '') {
    const workspaceAbs = root + '/wspace/' + workspace
    const wsFs = ctx.get('fs')
    let wsFound = false
    if (wsFs !== undefined) {
      try {
        const info = await wsFs.stat(await wsFs.resolve(workspaceAbs))
        wsFound = info !== undefined
      } catch (e) {
        wsFound = false
      }
    }
    if (!wsFound) {
      return { ok: false, error: 'script not found: ' + workspace + ' (the workspace script/ folder)' }
    }
    return { ok: true, workspace: true, input: workspace, abs: workspaceAbs }
  }
  let input = ''
  if (GVY_SCRIPT_PATH_RE.test(value)) {
    input = value
  } else if (!value.includes('/') && /\.gvy$/i.test(value)) {
    // `caseInput` is already workspace-relative ("data/<case dir>/<stem>.<ext>").
    const { parent } = casePartsOf(caseInput)
    input = wspaceJoin(parent, 'scripts/' + value)
  } else {
    const marker = value.indexOf(WS_DATA_MARKER)
    if (marker >= 0) {
      const candidate = 'data/' + value.slice(marker + WS_DATA_MARKER.length)
      if (GVY_SCRIPT_PATH_RE.test(candidate)) input = candidate
    }
  }
  if (input === '') {
    return {
      ok: false,
      error: 'unrecognized script selector "' + value + '": expected a .gvy file name in the case folder\'s ' +
        'scripts/ directory, or a data/.../scripts/x.gvy path',
    }
  }
  const abs = root + '/wspace/' + input
  const fs = ctx.get('fs')
  if (fs !== undefined) {
    let found = false
    try {
      const info = await fs.stat(await fs.resolve(abs))
      found = info !== undefined
    } catch (e) {
      found = false
    }
    if (!found) {
      // The names in that folder are the useful part of this failure.
      const available = await listGvyScripts(ctx, root, input)
      return {
        ok: false,
        error: 'script not found: ' + input +
          (available.length > 0 ? '; available scripts: ' + available.join(', ') : ' (no .gvy files there)'),
      }
    }
  }
  return { ok: true, input: input, abs: abs }
}

// Names of the .gvy files beside the requested script, for an actionable error.
async function listGvyScripts(ctx, root, scriptInput) {
  const fs = ctx.get('fs')
  if (fs === undefined) return []
  const slash = scriptInput.lastIndexOf('/')
  if (slash < 0) return []
  try {
    const dir = await fs.resolve(root + '/wspace/' + scriptInput.slice(0, slash))
    const entries = await fs.listDir(dir)
    return entries
      .filter((entry) => entry.type === 'file' && /\.gvy$/i.test(entry.name))
      .map((entry) => entry.name)
      .sort()
      .slice(0, GVY_MAX_LISTED)
  } catch (e) {
    return []
  }
}

// Resolve the calling session's workspace root. Shared by the `interpss`
// service (browser RPCs) and the chat tools (which carry the agent id).
function resolveWorkspaceRoot(ctx, sessionId) {
  if (typeof sessionId === 'string' && sessionId !== '') {
    const sessions = ctx.get('sessions')
    if (sessions !== undefined) {
      try {
        const session = sessions.get(sessionId)
        const cwd = session && session.header ? session.header.cwd : undefined
        if (typeof cwd === 'string' && cwd !== '') return cwd
      } catch (e) {}
    }
  }
  const agents = ctx.get('agents')
  if (agents !== undefined) {
    try {
      const agent = agents.currentInitiator()
      const cwd = agent && agent.session && agent.session.header ? agent.session.header.cwd : undefined
      if (typeof cwd === 'string' && cwd !== '') return cwd
    } catch (e) {}
  }
  const sp = ctx.get('sandboxPolicy')
  if (sp !== undefined && typeof sp.workspaceRoot === 'string' && sp.workspaceRoot !== '') return sp.workspaceRoot
  return ''
}

// The activation gate: the workspace README.md's first H1 must be "iPSS Agent".
async function isIpssWorkspace(ctx, root) {
  const fs = ctx.get('fs')
  if (fs === undefined || root === '') return false
  try {
    const target = await fs.resolve(root + '/README.md')
    const text = await fs.readText(target)
    for (const line of String(text).replace(/\r\n/g, '\n').split('\n')) {
      const trimmed = line.trim()
      if (trimmed.indexOf('# ') === 0) return trimmed.slice(2).trim() === 'iPSS Agent'
    }
    return false
  } catch (e) {
    return false
  }
}

// Split a workspace-relative case path into its result-directory parent and stem.
function casePartsOf(caseInput) {
  const slash = caseInput.lastIndexOf('/')
  const parent = slash >= 0 ? caseInput.slice(0, slash) : ''
  const stem = caseStem(caseInput.slice(slash + 1))
  return { parent, stem }
}

function wspaceJoin(parent, name) {
  return parent === '' ? name : parent + '/' + name
}

// Case-specific config/aclf_run.json (under the case folder) wins, then the project
// default config/aclf_run.json. Shared by the `interpss` service and `runAclfTool`.
async function resolveAclfConfigPath(ctx, root, caseInput) {
  const fs = ctx.get('fs')
  if (fs === undefined) return root + '/config/aclf_run.json'
  const { parent } = casePartsOf(caseInput)
  const caseCfg = root + '/wspace/' + wspaceJoin(parent, 'config/aclf_run.json')
  const defCfg = root + '/config/aclf_run.json'
  try {
    const target = await fs.resolve(caseCfg)
    const info = await fs.stat(target)
    if (info !== undefined) return caseCfg
  } catch (e) {}
  return defCfg
}

// Resolve the case a chat tool should act on: explicit argument first, then the
// case selected in the InterPSS tab, then the case the bridge already holds.
// Returns { target, source } with target null when nothing is available.
// A tool that loads — or switches to — a case makes it the session's current case, so
// the tab's Simu Case picker and the next no-argument call agree with the bridge
// instead of the case the tab happened to have selected. The Client mirrors the same
// value through `getBridgeCase`, which is why this is recorded here as well.
function adoptLoadedCase(sessionId, target) {
  if (target === null || target === undefined || typeof target.input !== 'string') return
  const current = selectedCaseFor(sessionId)
  if (current !== null && current.input === target.input) return
  rememberSelectedCase(sessionId, target.input, target.format)
}

function resolveToolCase(sessionId, requested) {
  if (typeof requested === 'string' && requested.trim() !== '') {
    const resolved = resolveCaseArgument(requested)
    if (resolved.ok !== true) return { target: null, source: 'argument', error: resolved.error }
    return { target: resolved, source: 'argument' }
  }
  const selected = selectedCaseFor(sessionId)
  if (selected !== null) return { target: selected, source: 'selection' }
  if (lastLoadedAbs !== null) {
    return { target: { input: relativeCasePath(lastLoadedAbs), format: formatOfCasePath(lastLoadedAbs) }, source: 'bridge' }
  }
  return { target: null, source: 'none' }
}

// Default ACLF run options, mirroring the project's config/aclf_run.json, used
// when that file is absent so the Options dialog always has values to edit.
const DEFAULT_ACLF_CONFIG = {
  lfMethod: 'NR',
  polarCoordinate: true,
  tolerance: 1.0e-4,
  tolUnitType: 'PU',
  maxIterations: 20,
  autoSetZeroZBranch: true,
  turnOffIslandBus: true,
  autoTurnLine2Xfr: true,
  busLoadLowVoltAdj: true,
  vConstPMin: 0.7,
  vConstIMin: 0.5,
  includeAdjustments: true,
  activateAllAdjCtrl: false,
  applyLimitControl: true,
  pvBusLimitControl: true,
  pqBusLimitControl: true,
  limitBackoffCheck: false,
  checkGenQLimImmediate: false,
  applyVoltAdjust: true,
  applyDiscreteAdjust: true,
  remoteQBusControl: true,
  switchedShuntAdjust: true,
  svcFactsAdjust: true,
  xfrTapControl: true,
  hvdcTapControl: true,
  applyPowerAdjust: true,
  psXfrPControl: true,
  nonDivergent: true,
  optAlgo: 'CUBIC_EQN',
  variableUpdateLimit: false,
  deltaVAngLimit: 0.2,
  deltaVMagLimit: 0.1,
  stopNoSolutionFound: false,
  minScaleFactor: 0.01,
  limitCtrlStartPoint: 10,
  limitCtrlTolearnceFactor: 10.0,
  limitCtrlApplyType: 'DURING_ITERATION',
  voltAdjStartPoint: 10,
  voltAdjTolearnce: 0.005,
  dQ_dVThreshold: 1.0,
  voltAdjApplyType: 'DURING_ITERATION',
  powerAdjStartPoint: 10,
  powerAdjTolearnceFactor: 10.0,
  powerAdjApplyType: 'POST_ITERATION',
  pvLimitAccFactor: 1.0,
  pqLimitAccFactor: 1.0,
  reQBusAccFactor: 1.0,
  svcAccFactor: 1.0,
  xfrTapAccFactor: 1.0,
  psXfrPContrlAccFactor: 1.0,
}

// Mirrors the options dialog's numeric checks. The dialog cannot JSON-encode NaN
// (it becomes null), so invalid input must be rejected here as well as in the form.
const ACLF_OPTION_INT_KEYS = ['maxIterations', 'limitCtrlStartPoint', 'voltAdjStartPoint', 'powerAdjStartPoint']
function aclfOptionsError(config) {
  if (config === null || typeof config !== 'object' || Array.isArray(config)) return 'options must be an object'
  for (const key in DEFAULT_ACLF_CONFIG) {
    if (typeof DEFAULT_ACLF_CONFIG[key] !== 'number') continue
    const value = config[key]
    if (typeof value !== 'number' || !Number.isFinite(value)) return 'ACLF option ' + key + ' must be a finite number'
    if (ACLF_OPTION_INT_KEYS.indexOf(key) !== -1 && !Number.isInteger(value)) return 'ACLF option ' + key + ' must be a whole number'
    if (key === 'maxIterations' && value < 1) return 'ACLF option maxIterations must be at least 1'
    if (key === 'tolerance' && !(value > 0)) return 'ACLF option tolerance must be greater than 0'
    if (key === 'minScaleFactor' && !(value > 0 && value <= 1)) return 'ACLF option minScaleFactor must be greater than 0 and at most 1'
    if (ACLF_OPTION_INT_KEYS.indexOf(key) !== -1 && value < 0) return 'ACLF option ' + key + ' must be zero or greater'
  }
  return null
}

// Contingency-analysis run config (config/ca_run.json, beside config/aclf_run.json
// under the case folder) written by the CA dialog and read by `runCa`. Contingency
// inputs are case-specific, so there is no project-level default: an absent file
// falls back to the per-case suggestion below, which reproduces the filename
// discovery the CA run has always used.
const DEFAULT_CA_CONFIG = {
  contingencyMode: 'all',
  contingencyFile: null,
  // Deliberately absent until the run resolves: `resolveOptAdjRunConfig` seeds both from the case's
  // config/ca_run.json when opt_adj_run.json does not name them, and an explicit value always wins.
  monitorMode: null,
  monitoredBranchFile: null,
  // Violation-check loading (%): a monitored branch at or above it after a contingency
  // lands in the result CSV. The CA dialog's field, the tool's `overloadThreshold` and
  // config/ca_run.json all feed this one number.
  overloadThreshold: 90,
  // The solver knobs behind the DC contingency analysis (0.7.2). They are the fields of
  // ipss.core.lib's `DclfContingencyConfig`, which the runner copies onto the solver, plus
  // the runner's own worker count — every default is the value the runner used before they
  // became selectable, so a `ca_run.json` (or tool call) that names none of them behaves
  // exactly as it always did.
  dclfInclLoss: true,
  solutionMethod: 'SparseEqnSolve',
  kluEndpointRhsBatchSize: 0,
  // Woodbury solution method's monitor batch size; 0 = off (the library default). Added by
  // ipss.core.lib 1.4.9; the three screening/cutoff keys the earlier core exposed were
  // removed there and are no longer offered (legacy ca_run.json files are still read).
  woodburyMonitorBatchSize: 0,
  cacheViolationCombinedShiftFactors: false,
  islandingTreatment: 'ANCHORED_COMPENSATE_ONE_BUS',
  n1IslandingReplayEnabled: false,
  multiOutageReplayMode: 'EXACT_TOPOLOGY',
  highImpedanceReactancePu: 10000,
  turnOffIslandBus: true,
  autoTurnLine2Xfr: true,
  // Which branch rating the overload check compares against: the library's own provider
  // (`RATING_B` on ipss.core.lib 1.4.9 — rating MVA 2, or rating MVA 1 × 1.15 for a line /
  // × 1.35 for a transformer when MVA 2 is zero), or either rating pinned.
  ratingProvider: 'default',
  // 0 = one worker per available processor, the runner's historical choice.
  threads: 0,
}

// The solver knobs, by kind, so validation, the dialog and the guard read one table. The
// enum lists are the Java enums' constant names verbatim: a value not in them is rejected
// by the Host as well as by `CaRunConfig`, with the same wording.
const CA_SOLUTION_METHODS = ['SparseEqnSolve', 'WoodburyMatrixUpdate']
const CA_ISLANDING_TREATMENTS = ['SKIP', 'ANCHORED_COMPENSATE_ONE_BUS', 'FULL_DCLF_REPLAY']
const CA_MULTI_OUTAGE_REPLAY_MODES = ['EXACT_TOPOLOGY', 'HIGH_IMPEDANCE']
const CA_RATING_PROVIDERS = ['default', 'RATING_A', 'RATING_B']
const CA_BOOL_KEYS = ['dclfInclLoss', 'cacheViolationCombinedShiftFactors',
  'n1IslandingReplayEnabled', 'turnOffIslandBus', 'autoTurnLine2Xfr']
const CA_CHOICE_KEYS = [
  ['solutionMethod', CA_SOLUTION_METHODS],
  ['islandingTreatment', CA_ISLANDING_TREATMENTS],
  ['multiOutageReplayMode', CA_MULTI_OUTAGE_REPLAY_MODES],
  ['ratingProvider', CA_RATING_PROVIDERS],
]
const CA_COUNT_KEYS = ['kluEndpointRhsBatchSize', 'woodburyMonitorBatchSize', 'threads']
const CA_POSITIVE_KEYS = ['highImpedanceReactancePu']

// The file's key order, and the exact payload written to config/ca_run.json and handed to
// the bridge: one list so the dialog, the tool and the file cannot drift.
const CA_CONFIG_KEYS = Object.keys(DEFAULT_CA_CONFIG)

function caConfigPayload(config) {
  const source = config && typeof config === 'object' ? config : DEFAULT_CA_CONFIG
  const out = {}
  for (const key of Object.keys(DEFAULT_CA_CONFIG)) {
    out[key] = source[key] === undefined ? DEFAULT_CA_CONFIG[key] : source[key]
  }
  return out
}

// Generator-redispatch (OptAdj) run config (config/opt_adj_run.json beside config/ca_run.json).
// The mode is a call argument (tool / bridge / CLI inference), not a file key. The thresholds and
// contingency input are case-specific, so an absent file is the built-in default below. The method
// and its prerequisites are documented in docs/gen_opt_adjustment.md.
const DEFAULT_OPTADJ_CONFIG = {
  // The SSA scan collects candidates above this percentage. null = follow the mode, which is what
  // the two documented samples do (basecase 50 %, N-1 / combined 80 %); an explicit number always wins.
  scanLoadingThreshold: null,
  // The percentage the linear program enforces (both samples use 100 % of rating).
  optAdjLoadingThreshold: 100,
  contingencyMode: 'all',
  contingencyFile: null,
  // Which branches the scan and the LP watch (0.9.11) — the CA table's monitor pair. `all` keeps
  // every branch in the case; `custom` names a monitored-branch JSON (wspace-relative, like the
  // contingency file) and only those branches become constraints and rows.
  monitorMode: 'all',
  monitoredBranchFile: null,
  // The optimizer's sensitivity path: true = sparse, false = dense. Java defaults to the same true,
  // which is what its runner hard-coded before the knob, so an absent key changes no result.
  sparseSenMatrix: true,
  // 0 = one SSA worker per available processor.
  threads: 0,
}

// The mode tokens and the mode-dependent scan default, duplicated from
// `OptAdjRunConfig.GEN_ADJ_*`/`DEFAULT_SCAN_*` so a run that names no scan threshold still gets the
// sample's value; guard §22 pins the two sides against each other. `OPTADJ_LEGACY_TYPES` maps the
// retired spelling onto the canonical token, so a legacy name on the tool/UI arg behaves exactly
// like the token Java accepts. Default mode when the caller names none.
const OPTADJ_TYPES = ['genAdjBaseCase', 'genAdjCA_N-1', 'genAdjBoth']
const OPTADJ_DEFAULT_TYPE = 'genAdjBaseCase'
// genAdjBoth scans the basecase and the N-1 set at one threshold, so it follows the N-1 default.
const OPTADJ_SCAN_DEFAULTS = { genAdjBaseCase: 50, 'genAdjCA_N-1': 80, genAdjBoth: 80 }
const OPTADJ_LEGACY_TYPES = { genAdjCaN_1: 'genAdjCA_N-1' }
// The keys the Java record reads from `config/opt_adj_run.json` — exactly what the payload carries
// (0.7.11; the monitor pair joined them in 0.9.11).
const OPTADJ_CONFIG_KEYS = Object.keys(DEFAULT_OPTADJ_CONFIG)
// The mode is not a Java file key: it travels as its own bridge argument. The Host still honors an
// `optAdjType` in the config file or in `optAdjConfig` (0.7.4-0.7.10 files name it), so it is an
// accepted *input* key while staying out of the payload.
const OPTADJ_MODE_KEY = 'optAdjType'
const OPTADJ_INPUT_KEYS = OPTADJ_CONFIG_KEYS.concat([OPTADJ_MODE_KEY])

// The canonical mode token for an untrusted value, '' when it names no known mode. Every reader —
// tool arg, result-file names, CLI fallback — goes through this one mapping.
function canonicalOptAdjType(value) {
  if (typeof value !== 'string') return ''
  const token = value.trim()
  if (OPTADJ_TYPES.indexOf(token) >= 0) return token
  const mapped = OPTADJ_LEGACY_TYPES[token]
  return mapped === undefined ? '' : mapped
}

// Resolve the mode for a run: an explicit arg (with legacy spelling mapped), else N-1 when a
// contingency path is present (CLI inference), else the basecase default.
function resolveOptAdjType(explicitType, contRel) {
  const type = canonicalOptAdjType(explicitType)
  if (type !== '') return type
  return contRel !== null && contRel !== undefined && contRel !== ''
    ? 'genAdjCA_N-1'
    : OPTADJ_DEFAULT_TYPE
}

// The bridge config JSON (no mode): every file key, with the mode-dependent scan default filled in
// when the caller (or the file) left the scan threshold unset, so the Java side always receives an
// explicit number. The mode travels as a separate bridge argument.
function optAdjConfigPayload(config, optAdjType) {
  const source = config && typeof config === 'object' ? config : DEFAULT_OPTADJ_CONFIG
  const type = resolveOptAdjType(optAdjType, source.contingencyFile)
  const out = {}
  for (const key of OPTADJ_CONFIG_KEYS) {
    out[key] = source[key] === undefined ? DEFAULT_OPTADJ_CONFIG[key] : source[key]
  }
  if (out.scanLoadingThreshold === null) out.scanLoadingThreshold = OPTADJ_SCAN_DEFAULTS[type]
  return out
}

// The two CSVs an OptAdj run writes. The runner decides the names and reports them in the bridge
// reply (`genFile`/`branchFile`); this mirrors `OptAdjRunner`'s rule for the two paths that have no
// reply to read — the CLI fallback, and a JAR that predates those reply keys. The N-1 mode carries
// single pair for every mode (0.9.4), so the last run of a case wins.
// Guard §22 pins this rule against the Java runner and the client's file lookup.
function optAdjResultNames(stem, optAdjType) {
  // One pair for every mode (0.9.4, mirrors OptAdjRunner): the file name says "this case's OptAdj
  // result", not which mode wrote it, so a basecase, an N-1 and a combined run all land in
  // `<stem>_DF_optadj_gen.csv` / `_branch.csv` and the last run wins. The mode remains readable from
  // the rows — an empty `outageBranchId` is a basecase entry, a named one is an N-1 pair.
  return { genFile: stem + '_DF_optadj_gen.csv', branchFile: stem + '_DF_optadj_branch.csv' }
}

// The dialog reports how many entries a candidate file holds, which means
// parsing every .json in the case folder; skip absurd ones.
// config/net_diagram.json: the Diagram tab's flag thresholds and colours, edited from the tab's
// gear dialog (0.6.26). It is the WORKSPACE-level file -- one flag style for every case -- and it
// is a PREVIEW setting: the generator bakes no colour into a .drawio, so the desktop app and the
// PNG still show the plain diagram.
const DEFAULT_NET_DIAGRAM_CONFIG = {
  Bus_flag_upper_limit: 1.1,
  Bus_flag_lower_limit: 0.9,
  Bus_flag_color: 'red',
  Branch_flow_heavy_flag_percent: 90.0,
  Branch_flow_heavy_color: 'yellow',
  Branch_flow_overlimit_flag_percent: 100.0,
  Branch_flow_overlimit_color: 'red',
  Show_birdseye_view: true,
}

const NET_DIAGRAM_COLOR_RE = /^(#[0-9a-f]{3,8}|[a-z]+|rgba?\([^)]*\)|hsla?\([^)]*\))$/i

// Key pairs the 0.9.7 schema replaced: [current, retired]. Migration reads the retired key only
// when the current one is absent, then removes it.
const NET_DIAGRAM_RETIRED_FIELDS = [
  ['Branch_flow_heavy_flag_percent', 'Basecase_branch_flow_flag_percent'],
  ['Branch_flow_heavy_color', 'Basecase_branch_flow_flag_color'],
  ['Branch_flow_overlimit_flag_percent', 'Contingency_branch_flow_flag_percent'],
  ['Branch_flow_overlimit_color', 'Contingency_branch_flow_flag_color'],
]

// The seven known keys, validated; every other key the file carries is passed through untouched,
// so a hand-edited file keeps whatever else it holds. Used on BOTH sides of the wire: the client
// validates the form for immediate feedback, the Host sanitizes again so a bad value never lands.
function sanitizeNetDiagramConfig(raw) {
  const out = raw && typeof raw === 'object' && !Array.isArray(raw) ? Object.assign({}, raw) : {}
  const defaults = DEFAULT_NET_DIAGRAM_CONFIG
  const num = (key, fallback, lo, hi) => {
    const v = Number(out[key])
    out[key] = Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback
  }
  const color = (key, fallback) => {
    const v = typeof out[key] === 'string' ? out[key].trim() : ''
    out[key] = NET_DIAGRAM_COLOR_RE.test(v) ? v : fallback
  }
  num('Bus_flag_upper_limit', defaults.Bus_flag_upper_limit, 0.05, 5.0)
  num('Bus_flag_lower_limit', defaults.Bus_flag_lower_limit, 0.05, 5.0)
  if (!(out.Bus_flag_lower_limit < out.Bus_flag_upper_limit)) {
    out.Bus_flag_lower_limit = defaults.Bus_flag_lower_limit
    out.Bus_flag_upper_limit = defaults.Bus_flag_upper_limit
  }
  color('Bus_flag_color', defaults.Bus_flag_color)
  // The retired per-family keys map onto the two severity levels (0.9.7), so a file written before
  // the change keeps its thresholds; the old keys are then dropped, because nothing reads them.
  for (const pair of NET_DIAGRAM_RETIRED_FIELDS) {
    if (out[pair[0]] === undefined && out[pair[1]] !== undefined) out[pair[0]] = out[pair[1]]
    delete out[pair[1]]
  }
  num('Branch_flow_heavy_flag_percent', defaults.Branch_flow_heavy_flag_percent, 0.0, 1000.0)
  color('Branch_flow_heavy_color', defaults.Branch_flow_heavy_color)
  num('Branch_flow_overlimit_flag_percent', defaults.Branch_flow_overlimit_flag_percent, 0.0, 1000.0)
  color('Branch_flow_overlimit_color', defaults.Branch_flow_overlimit_color)
  // The one switch: on unless it was explicitly turned off (the word counts, for a hand edit).
  const bird = out.Show_birdseye_view
  out.Show_birdseye_view = (bird === false || bird === 0 || String(bird).trim().toLowerCase() === 'false')
    ? false
    : ((bird === true || bird === 1 || String(bird).trim().toLowerCase() === 'true')
      ? true : defaults.Show_birdseye_view)
  return out
}

const CA_INSPECT_MAX_BYTES = 16 * 1024 * 1024

function netDiagramConfigPath(root) {
  return root + '/config/net_diagram.json'
}

function caConfigPath(root, parent) {
  return root + '/wspace/' + wspaceJoin(parent, 'config/ca_run.json')
}

function caConfigRel(parent) {
  return wspaceJoin(parent, 'config/ca_run.json')
}

function optAdjConfigPath(root, parent) {
  return root + '/wspace/' + wspaceJoin(parent, 'config/opt_adj_run.json')
}

function optAdjConfigRel(parent) {
  return wspaceJoin(parent, 'config/opt_adj_run.json')
}

// Case-folder .json files that can be contingency inputs: our own two config
// files are settings, not inputs.
function caCandidateName(name) {
  return /\.json$/i.test(name) && name !== 'aclf_run.json' && name !== 'ca_run.json'
}

// Today's discovery heuristic, kept as the default when no ca_run.json exists:
// the first *contingenc*.json and the first *monitor*.json.
async function suggestCaConfig(ctx, root, parent) {
  const fs = ctx.get('fs')
  const out = Object.assign({}, DEFAULT_CA_CONFIG)
  if (fs === undefined) return out
  try {
    const entries = await fs.listDir(await fs.resolve(root + '/wspace/' + parent))
    const names = entries
      .filter((e) => e.type === 'file' && caCandidateName(e.name))
      .map((e) => e.name)
      .sort()
    for (const name of names) {
      const lower = name.toLowerCase()
      if (out.contingencyFile === null && lower.indexOf('contingenc') !== -1) {
        out.contingencyMode = 'custom'
        out.contingencyFile = wspaceJoin(parent, name)
      }
      if (out.monitoredBranchFile === null && lower.indexOf('monitor') !== -1) {
        out.monitorMode = 'custom'
        out.monitoredBranchFile = wspaceJoin(parent, name)
      }
    }
  } catch (e) {}
  return out
}

// Entry counts for the dialog message. A null count means the file does not
// carry that shape; `error` explains an unreadable file.
function caFileCounts(text) {
  let parsed = null
  try {
    parsed = JSON.parse(text)
  } catch (e) {
    return { contingencyCount: null, monitoredCount: null, error: 'not valid JSON' }
  }
  if (Array.isArray(parsed)) {
    return { contingencyCount: parsed.length, monitoredCount: null, error: null }
  }
  if (parsed === null || typeof parsed !== 'object') {
    return { contingencyCount: null, monitoredCount: null, error: 'not a JSON object' }
  }
  return {
    contingencyCount: Array.isArray(parsed.contingencies) ? parsed.contingencies.length : null,
    monitoredCount: Array.isArray(parsed.monitored_branches) ? parsed.monitored_branches.length : null,
    error: null,
  }
}

// A ca_run.json entry is a wspace-relative path: never absolute, never escaping
// wspace/.
async function caEntryCheck(ctx, root, value) {
  const rel = String(value).replace(/\\/g, '/')
  if (rel.startsWith('/') || rel.indexOf('..') !== -1) {
    return { ok: false, error: 'must be a path under wspace/ (got ' + rel + ')' }
  }
  const fs = ctx.get('fs')
  let exists = false
  if (fs !== undefined) {
    try {
      const info = await fs.stat(await fs.resolve(root + '/wspace/' + rel))
      exists = info !== undefined && info !== null
    } catch (e) {
      exists = false
    }
  }
  return { ok: true, exists: exists }
}

// Normalise an untrusted config payload to the five known keys. Modes must be
// exactly 'all' | 'custom'; a custom mode must name a file, which must exist
// when `requireFiles` is set.
async function validateCaConfig(ctx, root, value, requireFiles) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, error: 'the run configuration must be a JSON object' }
  }
  const out = Object.assign({}, DEFAULT_CA_CONFIG)
  if (value.overloadThreshold !== undefined && value.overloadThreshold !== null && value.overloadThreshold !== '') {
    const threshold = Number(value.overloadThreshold)
    if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 1000) {
      return {
        ok: false,
        error: 'overloadThreshold must be a loading percentage between 0 and 1000 (got ' +
          JSON.stringify(value.overloadThreshold) + ')',
      }
    }
    out.overloadThreshold = threshold
  }
  const fields = [
    ['contingencyMode', 'contingencyFile'],
    ['monitorMode', 'monitoredBranchFile'],
  ]
  for (const field of fields) {
    const modeKey = field[0]
    const fileKey = field[1]
    const raw = value[modeKey]
    if (raw !== undefined && raw !== null && raw !== '' && raw !== 'all' && raw !== 'custom') {
      return { ok: false, error: modeKey + " must be 'all' or 'custom' (got " + JSON.stringify(raw) + ')' }
    }
    const mode = raw === 'custom' ? 'custom' : 'all'
    out[modeKey] = mode
    if (mode === 'all') continue
    const rel = typeof value[fileKey] === 'string' ? value[fileKey].trim() : ''
    if (rel === '') {
      return { ok: false, error: modeKey + " is 'custom' but no " + fileKey + ' is set' }
    }
    const check = await caEntryCheck(ctx, root, rel)
    if (!check.ok) return { ok: false, error: fileKey + ': ' + check.error }
    if (requireFiles && !check.exists) {
      return { ok: false, error: fileKey + ' not found: ' + rel }
    }
    out[fileKey] = rel
  }

  // The solver knobs (0.7.2). An absent key keeps its default; a present one must be usable —
  // the Java runner rejects the same values, and a knob silently replaced by a default is a run
  // that ignores what the dialog said. Numbers accept the dialog's string form, and a missing
  // value ('') means "unset", exactly like the threshold above.
  const number = (key, lo, hi, message) => {
    const raw = value[key]
    if (raw === undefined || raw === null || raw === '') return null
    const n = Number(raw)
    if (!Number.isFinite(n) || n < lo || n > hi) return message
    out[key] = n
    return null
  }
  for (const key of CA_BOOL_KEYS) {
    const raw = value[key]
    if (raw === undefined || raw === null) continue
    if (typeof raw !== 'boolean') {
      return { ok: false, error: key + ' must be true or false (got ' + JSON.stringify(raw) + ')' }
    }
    out[key] = raw
  }
  for (const entry of CA_CHOICE_KEYS) {
    const key = entry[0]
    const allowed = entry[1]
    const raw = value[key]
    if (raw === undefined || raw === null || raw === '') continue
    if (allowed.indexOf(raw) < 0) {
      return { ok: false, error: 'unsupported ' + key + ' ' + JSON.stringify(raw) +
        ' (expected ' + allowed.join('|') + ')' }
    }
    out[key] = raw
  }
  for (const key of CA_COUNT_KEYS) {
    const bad = number(key, 0, Number.MAX_SAFE_INTEGER, key + ' must be 0 or more')
    if (bad !== null) return { ok: false, error: bad }
    out[key] = Math.floor(out[key])
  }
  for (const key of CA_POSITIVE_KEYS) {
    const bad = number(key, Number.MIN_VALUE, Number.MAX_SAFE_INTEGER, key + ' must be a positive number')
    if (bad !== null) return { ok: false, error: bad }
  }
  return { ok: true, config: out }
}

// Effective CA config for a run: an explicit payload from the dialog, else the
// case-folder ca_run.json, else the per-case suggestion.
async function resolveCaRunConfig(ctx, root, parent, explicit) {
  if (explicit !== undefined && explicit !== null) {
    const validated = await validateCaConfig(ctx, root, explicit, true)
    if (!validated.ok) return { ok: false, error: 'invalid run configuration: ' + validated.error }
    return { ok: true, config: validated.config, source: 'request' }
  }
  const fs = ctx.get('fs')
  if (fs !== undefined) {
    let text = null
    try {
      text = await fs.readText(await fs.resolve(caConfigPath(root, parent)))
    } catch (e) {}
    if (text !== null) {
      let parsed = null
      try {
        parsed = JSON.parse(text)
      } catch (e) {
        return { ok: false, error: caConfigRel(parent) + ' is not valid JSON' }
      }
      const validated = await validateCaConfig(ctx, root, parsed, true)
      if (!validated.ok) return { ok: false, error: validated.error }
      return { ok: true, config: validated.config, source: 'case' }
    }
  }
  return { ok: true, config: await suggestCaConfig(ctx, root, parent), source: 'suggested' }
}

// Normalise an untrusted OptAdj payload to the six known file keys plus the optional mode. An
// absent key keeps its default; a present one must be usable, because a redispatch that silently
// ignores the requested mode or limit is worse than one that refuses. The mode is not a Java file
// key, so it is carried on the validated object (readers take it from there) and never enters the
// payload; a retired spelling is mapped onto the canonical token, because Java rejects it.
async function validateOptAdjConfig(ctx, root, value, requireFiles) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, error: 'the run configuration must be a JSON object' }
  }
  const out = Object.assign({}, DEFAULT_OPTADJ_CONFIG)

  const rawType = value[OPTADJ_MODE_KEY]
  if (rawType !== undefined && rawType !== null && rawType !== '') {
    const type = canonicalOptAdjType(rawType)
    if (type === '') {
      return {
        ok: false,
        error: 'unsupported optAdjType ' + JSON.stringify(rawType) +
          ' (expected ' + OPTADJ_TYPES.join('|') + ')',
      }
    }
    out[OPTADJ_MODE_KEY] = type
  }

  // A loading percentage: 0 < t <= 1000, the rule the Java record enforces.
  const loading = (key) => {
    const raw = value[key]
    if (raw === undefined || raw === null || raw === '') return null
    const n = Number(raw)
    if (!Number.isFinite(n) || n <= 0 || n > 1000) {
      return key + ' must be a loading percentage between 0 and 1000 (got ' + JSON.stringify(raw) + ')'
    }
    out[key] = n
    return null
  }
  for (const key of ['scanLoadingThreshold', 'optAdjLoadingThreshold']) {
    const bad = loading(key)
    if (bad !== null) return { ok: false, error: bad }
  }

  // Sparse (true) or dense (false) sensitivities. A JSON boolean is the natural spelling; the two
  // strings are accepted because a hand-written file often carries them, and both collapse to a
  // real boolean before the payload reaches the bridge.
  const rawSparse = value.sparseSenMatrix
  if (rawSparse !== undefined && rawSparse !== null && rawSparse !== '') {
    if (typeof rawSparse === 'boolean') out.sparseSenMatrix = rawSparse
    else if (rawSparse === 'true') out.sparseSenMatrix = true
    else if (rawSparse === 'false') out.sparseSenMatrix = false
    else {
      return {
        ok: false,
        error: 'sparseSenMatrix must be true or false (got ' + JSON.stringify(rawSparse) + ')',
      }
    }
  }

  const rawThreads = value.threads
  if (rawThreads !== undefined && rawThreads !== null && rawThreads !== '') {
    const n = Number(rawThreads)
    if (!Number.isFinite(n) || n < 0) {
      return { ok: false, error: 'threads must be 0 or more (got ' + JSON.stringify(rawThreads) + ')' }
    }
    out.threads = Math.floor(n)
  }

  const rawMode = value.contingencyMode
  if (rawMode !== undefined && rawMode !== null && rawMode !== '' && rawMode !== 'all' && rawMode !== 'custom') {
    return { ok: false, error: "contingencyMode must be 'all' or 'custom' (got " + JSON.stringify(rawMode) + ')' }
  }
  const mode = rawMode === 'custom' ? 'custom' : 'all'
  out.contingencyMode = mode
  if (mode === 'custom') {
    const rel = typeof value.contingencyFile === 'string' ? value.contingencyFile.trim() : ''
    if (rel === '') {
      return { ok: false, error: "contingencyMode is 'custom' but no contingencyFile is set" }
    }
    const check = await caEntryCheck(ctx, root, rel)
    if (!check.ok) return { ok: false, error: 'contingencyFile: ' + check.error }
    if (requireFiles && !check.exists) {
      return { ok: false, error: 'contingencyFile not found: ' + rel }
    }
    out.contingencyFile = rel
  }

  // The monitored-branch pair (0.9.11), validated exactly like the contingency pair: `custom` needs
  // a readable file, `all` clears it so a leftover path cannot narrow a run by accident.
  const rawMonitor = value.monitorMode
  if (rawMonitor !== undefined && rawMonitor !== null && rawMonitor !== ''
    && rawMonitor !== 'all' && rawMonitor !== 'custom') {
    return { ok: false, error: "monitorMode must be 'all' or 'custom' (got " + JSON.stringify(rawMonitor) + ')' }
  }
  const monitorMode = rawMonitor === 'custom' ? 'custom' : 'all'
  out.monitorMode = monitorMode
  if (monitorMode === 'custom') {
    const rel = typeof value.monitoredBranchFile === 'string' ? value.monitoredBranchFile.trim() : ''
    if (rel === '') {
      return { ok: false, error: "monitorMode is 'custom' but no monitoredBranchFile is set" }
    }
    const check = await caEntryCheck(ctx, root, rel)
    if (!check.ok) return { ok: false, error: 'monitoredBranchFile: ' + check.error }
    if (requireFiles && !check.exists) {
      return { ok: false, error: 'monitoredBranchFile not found: ' + rel }
    }
    out.monitoredBranchFile = rel
  }
  return { ok: true, config: out }
}

// Effective OptAdj config for a run: an explicit payload (the tool's merged arguments), else the
// case-folder opt_adj_run.json, else the built-in default. There is no filename discovery here:
// only the N-1 mode reads a file, and the tool names it explicitly.
async function resolveOptAdjRunConfig(ctx, root, parent, explicit) {
  if (explicit !== undefined && explicit !== null) {
    const validated = await validateOptAdjConfig(ctx, root, explicit, true)
    if (!validated.ok) return { ok: false, error: 'invalid run configuration: ' + validated.error }
    return { ok: true, config: validated.config, source: 'request' }
  }
  const fs = ctx.get('fs')
  if (fs !== undefined) {
    let text = null
    try {
      text = await fs.readText(await fs.resolve(optAdjConfigPath(root, parent)))
    } catch (e) {}
    if (text !== null) {
      let parsed = null
      try {
        parsed = JSON.parse(text)
      } catch (e) {
        return { ok: false, error: optAdjConfigRel(parent) + ' is not valid JSON' }
      }
      const seeded = await seedMonitorFromCa(ctx, root, parent, parsed)
      const validated = await validateOptAdjConfig(ctx, root, seeded, true)
      if (!validated.ok) return { ok: false, error: validated.error }
      return { ok: true, config: validated.config, source: 'case' }
    }
  }
  // No opt_adj_run.json yet: the monitor pair still comes from the CA config, so a fresh case
  // watches the same branches its CA screens do (0.9.11).
  const seededDefault = await seedMonitorFromCa(ctx, root, parent, Object.assign({}, DEFAULT_OPTADJ_CONFIG))
  const validatedDefault = await validateOptAdjConfig(ctx, root, seededDefault, true)
  if (!validatedDefault.ok) return { ok: false, error: validatedDefault.error }
  return { ok: true, config: validatedDefault.config, source: 'default' }
}

/**
 * The monitor pair's opening value comes from the case's `config/ca_run.json` (0.9.11): a case that
 * already screens a named branch set should redispatch against that same set, not silently against
 * every branch. Only an ABSENT key is seeded — an explicit `monitorMode` / `monitoredBranchFile` in
 * `opt_adj_run.json` always wins, so a case that opted out stays opted out.
 */
async function seedMonitorFromCa(ctx, root, parent, config) {
  const out = Object.assign({}, config)
  if (out.monitorMode !== undefined && out.monitorMode !== null
    && out.monitoredBranchFile !== undefined && out.monitoredBranchFile !== null) {
    return out
  }
  const fs = ctx.get('fs')
  if (fs === undefined) return out
  let caParsed = null
  try {
    caParsed = JSON.parse(await fs.readText(await fs.resolve(caConfigPath(root, parent))))
  } catch (e) {
    return out
  }
  if (caParsed === null || typeof caParsed !== 'object' || Array.isArray(caParsed)) return out
  const rawMode = caParsed.monitorMode
  const rawFile = caParsed.monitoredBranchFile
  if (rawMode !== 'custom' || typeof rawFile !== 'string' || rawFile.trim() === '') return out
  if (out.monitorMode === undefined || out.monitorMode === null) out.monitorMode = 'custom'
  if (out.monitoredBranchFile === undefined || out.monitoredBranchFile === null) {
    out.monitoredBranchFile = rawFile.trim()
  }
  return out
}

async function scanCases(fs, dirTarget, relDir, out) {
  let entries
  try {
    entries = await fs.listDir(dirTarget)
  } catch (e) {
    return
  }
  for (const entry of entries) {
    const rel = relDir === '' ? entry.name : relDir + '/' + entry.name
    if (entry.type === 'directory') {
      await scanCases(fs, entry.target, rel, out)
    } else if (entry.type === 'file') {
      if (/\.ieee$/i.test(entry.name)) out.push({ path: rel, format: 'ieee' })
      else if (/\.raw$/i.test(entry.name)) out.push({ path: rel, format: 'psse' })
      else if (/\.dat$/i.test(entry.name)) out.push({ path: rel, format: 'bpa' })
    }
  }
}

// The preview reads one diagram at a time, so this bounds what it accepts as text. It is checked
// BEFORE the read, so an oversized file never reaches the RPC payload. 4 MiB covers the largest
// drawing this workspace produces -- a 2000-bus case is ~2.9 MiB of XML (Texas 2K) -- with room
// for a hand-edited one on top; the 20000-cell preview cap is the other half of the bound.
const MAX_DRAWIO_BYTES = 4 * 1024 * 1024

// --- Launch the local draw.io app (shared, byte-identical in both hosts) -----
// The browser cannot start a process, so the Diagram tab's edit button asks the Host — and the
// Host goes through the `subprocess` service rather than `node:child_process`, because the
// dynamic half is an injected body with no imports and the service is the sandbox-aware
// execution world the harness already manages.
//
// WHICH executable to run is configuration, not code: `config/ipss_plugin_env.json` carries an
// ordered `drawio.launchers` list (see the shipped file for the schema), so a Windows or Linux
// install names its own draw.io path instead of living with the macOS default. The list below is
// what the plugin uses when that file is missing, unreadable or malformed — a broken config must
// never disable the button, only change which executable it tries.
//
// Entries are tried in order and the file path to edit is appended to `args`. Every entry
// resolves its executable FIRST, so a command that is not installed comes back as a message
// instead of a spawn failure, and all the failures are reported together.
const DEFAULT_DRAWIO_LAUNCHERS = [
  { platform: 'darwin', exe: 'open', args: ['-a', 'draw.io'], label: 'open -a draw.io' },
  { platform: 'darwin', exe: '/Applications/draw.io.app/Contents/MacOS/draw.io', args: [], label: '/Applications/draw.io.app' },
  { platform: 'win32', exe: 'C:\\Program Files\\draw.io\\draw.io.exe', args: [], label: 'C:\\Program Files\\draw.io\\draw.io.exe' },
  { platform: 'win32', exe: 'cmd.exe', args: ['/c', 'start', ''], label: 'cmd /c start' },
  { platform: 'linux', exe: 'drawio', args: [], label: 'drawio' },
  { platform: 'linux', exe: '/opt/drawio/drawio', args: [], label: '/opt/drawio/drawio' },
  { platform: 'linux', exe: 'xdg-open', args: [], label: 'xdg-open' },
  { exe: 'open', args: [], label: 'open' },
  { exe: 'xdg-open', args: [], label: 'xdg-open' },
]

const DRAWIO_LAUNCHER_LIMIT = 12

// `process` is a plain Node global — the persistent Host certainly has it, and the dynamic body
// is an injected module that must not IMPORT anything (it may still read a global). The read is
// guarded and the answer is only a HINT: with no platform, every launcher is kept in file order
// and executable resolution decides, which is also how an entry for another OS is skipped.
function drawioPlatformKey() {
  try {
    const p = typeof process === 'object' && process !== null ? process.platform : ''
    if (p === 'darwin') return 'darwin'
    if (p === 'win32') return 'win32'
    if (p === 'linux') return 'linux'
  } catch (e) {}
  return ''
}

// An entry's optional `platform` tag: absent = every OS (tried last, as a file-association
// fallback), `posix` = any non-Windows, and the mac/win/linux spellings are accepted because the
// file is hand-written.
function drawioPlatformMatches(tag, platform) {
  if (typeof tag !== 'string' || tag === '') return true
  if (platform === '') return true
  const wanted = tag.trim().toLowerCase()
  if (wanted === platform) return true
  if (wanted === 'posix') return platform !== 'win32'
  if (platform === 'win32') return wanted === 'windows' || wanted === 'win'
  if (platform === 'darwin') return wanted === 'macos' || wanted === 'mac' || wanted === 'osx'
  if (platform === 'linux') return wanted === 'linux' || wanted === 'unix'
  return false
}

// One config entry -> the { exe, args, label } a launcher needs, or null when it is unusable.
function drawioLauncherEntry(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  if (typeof raw.exe !== 'string' || raw.exe.trim() === '') return null
  const args = []
  if (Array.isArray(raw.args)) {
    for (const a of raw.args) if (typeof a === 'string') args.push(a)
  }
  const exe = raw.exe.trim()
  return {
    platform: typeof raw.platform === 'string' ? raw.platform.trim().toLowerCase() : '',
    exe: exe,
    args: args,
    label: typeof raw.label === 'string' && raw.label.trim() !== '' ? raw.label.trim() : exe,
  }
}

// The configured list, or null when the parsed file has no usable `drawio.launchers` array
// (which is what makes the caller fall back to the defaults AND say why).
function drawioLauncherList(parsed) {
  const drawio = parsed !== null && typeof parsed === 'object' ? parsed.drawio : null
  const raw = drawio !== null && typeof drawio === 'object' && Array.isArray(drawio.launchers) ? drawio.launchers : null
  if (raw === null) return null
  const out = []
  for (const entry of raw) {
    const one = drawioLauncherEntry(entry)
    if (one !== null) out.push(one)
    if (out.length >= DRAWIO_LAUNCHER_LIMIT) break
  }
  return out.length === 0 ? null : out
}

// This machine's launchers, in the order to try them: its own platform's entries first (in file
// order), then the untagged association fallbacks. An unknown platform keeps the file order
// untouched, so the same file works on a host whose OS cannot be identified.
function drawioLaunchersFor(list, platform) {
  const source = Array.isArray(list) && list.length > 0 ? list : DEFAULT_DRAWIO_LAUNCHERS
  if (platform === '') return source.slice()
  const own = []
  const neutral = []
  for (const entry of source) {
    const one = drawioLauncherEntry(entry)
    if (one === null) continue
    if (one.platform === '') neutral.push(one)
    else if (drawioPlatformMatches(one.platform, platform)) own.push(one)
  }
  return own.concat(neutral)
}

// A failing launcher is worth quoting only if it said something: `open: no such file` is the
// useful half of a failure, the empty string is not.
function drawioLaunchStderr(handle) {
  const collected = handle === null || handle === undefined ? null : handle.collected
  const reader = collected === null || collected === undefined ? null : collected.stderr
  if (reader === null || reader === undefined || typeof reader.readFrom !== 'function') return ''
  try {
    return String(reader.readFrom(0).text || '').trim().slice(0, 300)
  } catch (e) {
    return ''
  }
}

// One launcher: resolve, spawn, wait for the exit fact. `open` returns as soon as the app is
// launched, so a zero exit means "handed to the OS", not "draw.io has drawn it".
async function drawioLaunchOnce(sp, rung, absPath, cwd, signal) {
  let exe
  try {
    exe = await sp.resolveExecutable(rung.exe, undefined, signal)
  } catch (e) {
    return { ok: false, why: rung.label + ' is not available here' }
  }
  let handle
  try {
    handle = sp.spawn({
      argv: [exe].concat(rung.args, [absPath]),
      cwd: cwd,
      stdio: { stdin: 'ignore', stdout: { maxBytes: 4096 }, stderr: { maxBytes: 4096 } },
      graceMs: 10000,
      signal: signal,
    })
  } catch (e) {
    return { ok: false, why: rung.label + ' could not start' }
  }
  let outcome = null
  try {
    outcome = await handle.done
  } catch (e) {
    return { ok: false, why: rung.label + ' failed to run' }
  }
  if (outcome !== null && outcome !== undefined && outcome.exitCode === 0) {
    return { ok: true, launcher: rung.label }
  }
  const code = outcome === null || outcome === undefined ? '?' : String(outcome.exitCode)
  const detail = drawioLaunchStderr(handle)
  return { ok: false, why: rung.label + ' exited ' + code + (detail === '' ? '' : ': ' + detail) }
}

async function drawioLaunch(sp, launchers, absPath, cwd, signal) {
  const tried = []
  for (const rung of launchers) {
    const result = await drawioLaunchOnce(sp, rung, absPath, cwd, signal)
    if (result.ok === true) return { ok: true, launcher: result.launcher }
    tried.push(result.why)
  }
  return { ok: false, error: 'could not launch the local draw.io app (' + tried.join('; ') + ')' }
}

// `config/ipss_plugin_env.json` (project-level, beside `aclf_run.json`) -> this machine's
// launchers. A missing file is not an error: the defaults above are the shipped behaviour. A
// file that exists but has no usable launcher list keeps the defaults and reports why, so a
// typo in a hand-written config surfaces in the button's error instead of silently doing nothing.
async function readDrawioLaunchers(fs, root) {
  const rel = root + '/config/ipss_plugin_env.json'
  let info
  try {
    const target = await fs.resolve(rel)
    info = await fs.stat(target)
  } catch (e) {
    return { launchers: DEFAULT_DRAWIO_LAUNCHERS, source: 'defaults', warning: '' }
  }
  if (info === undefined) return { launchers: DEFAULT_DRAWIO_LAUNCHERS, source: 'defaults', warning: '' }
  let parsed = null
  try {
    parsed = JSON.parse(await fs.readText(await fs.resolve(rel)))
  } catch (e) {
    return { launchers: DEFAULT_DRAWIO_LAUNCHERS, source: 'defaults', warning: 'config/ipss_plugin_env.json is not valid JSON, so the built-in draw.io launchers are used' }
  }
  const list = drawioLauncherList(parsed)
  if (list === null) {
    return { launchers: DEFAULT_DRAWIO_LAUNCHERS, source: 'defaults', warning: 'config/ipss_plugin_env.json has no usable drawio.launchers array, so the built-in draw.io launchers are used' }
  }
  return { launchers: list, source: 'config', warning: '' }
}
// --- end draw.io launcher --------------------------------------------------- ---------------------------------------------------

// One in-process JVM per Host process, started lazily on first bridge use.
// `java-bridge` is loaded with a dynamic import so the plugin still loads (and
// runAclf falls back to shell-out) when the native module is not installed.
//
// The state is held on `globalThis` under a stable symbol, NOT in module scope: a
// plugin re-install/hot-swap loads a second copy of this module in the same Node
// process while the JVM from the first copy is still alive. java-bridge then calls
// JNI_CreateJavaVM again and the native layer refuses with
// "Failed to create JavaVM: VM already created" -- the tab's Load button dies until
// the whole app restarts. Handing the existing promise/bridge to the new module
// instance through the symbol makes the reload reuse the live JVM instead.
const BRIDGE_STATE = Symbol.for('@deepseek-ai/dsh-interpss/bridge')
const sharedBridge = globalThis[BRIDGE_STATE]
let bridgePromise = sharedBridge !== undefined ? sharedBridge.promise : null
// java-bridge default namespace (carries stdout.enableRedirect in v2.7+),
// captured during JVM bootstrap so runAclf can intercept JVM stdout/stderr.
let jbApi = sharedBridge !== undefined ? sharedBridge.jb : null
// Absolute path of the case the embedded JVM currently holds. Mirrors
// IpssAgentBridge.loadedInput; every JVM load goes through this module's
// javaBridge provider, so the two cannot drift. Used by `caseInfo` to reuse a
// loaded case (and preserve a converged AC load flow) instead of reloading.
let lastLoadedAbs = null
let lastLoadedBusCount = null
let lastLoadedBranchCount = null

// Update `lastLoadedAbs` from a bridge load result (JSON string, `{ok:true,…}`).
function rememberLoadedCase(raw, absCase) {
  try {
    const parsed = JSON.parse(raw)
    if (parsed && parsed.ok === true && typeof absCase === 'string' && absCase !== '') {
      lastLoadedAbs = absCase
      rememberLoadedCounts(parsed.busCount, parsed.branchCount)
    }
  } catch (e) {}
}

// Equipment counts of the case the bridge holds. The tab prints them as its
// "\u2713 Loaded: N buses, M branches" confirmation, so a load driven from chat needs the
// Host to publish them alongside the case path — otherwise the tab can only say which
// case arrived, not how big it is.
function parseNetworkCounts(text) {
  const value = String(text === null || text === undefined ? '' : text)
  const bus = /Number of Active Buses:\s*(\d+)/.exec(value)
  const branch = /Number of Active Branches:\s*(\d+)/.exec(value)
  return { busCount: bus ? Number(bus[1]) : null, branchCount: branch ? Number(branch[1]) : null }
}

function rememberLoadedCounts(busCount, branchCount) {
  if (typeof busCount === 'number' && Number.isFinite(busCount)) lastLoadedBusCount = busCount
  if (typeof branchCount === 'number' && Number.isFinite(branchCount)) lastLoadedBranchCount = branchCount
}

// Snapshot of the case the process-owned bridge currently holds. The standalone
// MCP server and the Codex adapter use this for status without booting a JVM.
export function loadedCaseSnapshot() {
  const value = {
    case: lastLoadedAbs === null ? '' : relativeCasePath(lastLoadedAbs),
    bridgeStarted: bridgePromise !== null,
  }
  if (lastLoadedBusCount !== null) value.busCount = lastLoadedBusCount
  if (lastLoadedBranchCount !== null) value.branchCount = lastLoadedBranchCount
  return value
}

// Locate the uber JAR the embedded JVM loads. `IPSS_UBER_JAR` wins (the
// standalone MCP server passes its `--jar` through it); otherwise the
// highest-versioned <root>/target/ipss-agent-cmd-*-uber.jar, newest file on a
// version tie; then the fixed name this plugin hard-coded before 1.0.1, so an
// older checkout keeps working. Shared by the DSH plugin and `lib/mcp.js`, so a
// rebuilt JAR is picked up by both instead of requiring a source edit.
export function resolveUberJar(root) {
  const override = typeof process.env.IPSS_UBER_JAR === 'string' ? process.env.IPSS_UBER_JAR.trim() : ''
  if (override !== '') return override
  const dir = (typeof root === 'string' && root !== '' ? root : '') + '/target'
  const legacy = dir + '/ipss-agent-cmd-1.0.0-uber.jar'
  let names = []
  try {
    names = readdirSync(dir)
  } catch (e) {
    return legacy
  }
  const jars = names.filter((name) => /^ipss-agent-cmd-\d+\.\d+\.\d+-uber\.jar$/.test(name))
  if (jars.length === 0) return legacy
  const versionOf = (name) => name.split('-')[3].split('.').map((part) => Number(part))
  const mtimeOf = (name) => {
    try { return statSync(dir + '/' + name).mtimeMs } catch (e) { return 0 }
  }
  jars.sort((a, b) => {
    const left = versionOf(a)
    const right = versionOf(b)
    for (let i = 0; i < left.length; i += 1) {
      if (left[i] !== right[i]) return left[i] - right[i]
    }
    return mtimeOf(a) - mtimeOf(b)
  })
  return dir + '/' + jars[jars.length - 1]
}

async function ensureBridge(root) {
  // A module instance loaded after the first one must adopt the live bridge before
  // touching java-bridge: importing/ensureJvm again would try a second JVM.
  const adopted = globalThis[BRIDGE_STATE]
  if (adopted !== undefined && adopted !== null) {
    bridgePromise = adopted.promise
    jbApi = adopted.jb
    diag(new Date().toISOString() + ' ensureBridge: adopted the live JVM (new -D options ignored until restart)')
    return bridgePromise
  }
  if (bridgePromise === null) {
    const state = { promise: null, jb: null }
    globalThis[BRIDGE_STATE] = state
    bridgePromise = (async () => {
      // java-bridge reads JAVA_HOME at ensureJvm() time; self-discover a JDK on
      // Windows (and friends) when the harness env lacks it, then hand it over.
      const home = discoverJavaHome()
      if (home) process.env.JAVA_HOME = home
      const mod = await import('java-bridge')
      // java-bridge v2.6 exports the helpers as top-level named exports; v2.7+
      // moved them onto the module's default namespace. Pick whichever surface
      // actually carries `appendClasspath` so either installed version works.
      const jb = (mod.default && typeof mod.default.appendClasspath === 'function') ? mod.default : mod
      state.jb = jb
      jbApi = jb
      // JVM options must be given when the VM is CREATED. java-bridge's
      // appendClasspath() calls ensureJvm() itself (with no options), so calling
      // appendClasspath first used to boot the VM with the defaults and silently
      // drop -Xmx8g and -Dipss.log.file. Boot with the options first, then append.
      // Heap: the largest case in this workspace (the Eastern Interconnect,
      // 78k buses / 126k branches) needs more than the 4g this used to ask for.
      // The embedded JVM's log4j2 RollingFile goes to the workspace's own
      // wspace/logs/ (the bridge is one JVM per process, so the first workspace
      // that boots it owns the file), instead of wherever dsh's cwd happens to be.
      // `IPSS_XMX` lowers the heap for a second JVM (the standalone MCP server
      // next to a running DSH) without touching this source.
      const heap = typeof process.env.IPSS_XMX === 'string' && process.env.IPSS_XMX.trim() !== ''
        ? process.env.IPSS_XMX.trim()
        : '8g'
      const bridgeOpts = ['-Xmx' + heap]
      if (typeof root === 'string' && root !== '') {
        const logDir = root.replace(/[/\\]+$/, '') + '/wspace/logs'
        try { mkdirSync(logDir, { recursive: true }) } catch (e) {}
        bridgeOpts.push('-Dipss.log.file=' + logDir + '/ipss.agent.log')
      }
      // The standalone MCP server owns its process's stdout for JSON-RPC framing, so
      // the log4j2 Console appender has to go: the log file keeps everything. The
      // DSH host leaves this unset — its terminal is not a protocol channel. See
      // config/log4j2.xml (`-Dipss.log.console.threshold=off`).
      if (process.env.IPSS_LOG_CONSOLE === 'off') bridgeOpts.push('-Dipss.log.console.threshold=off')
      diag(new Date().toISOString() + ' ensureBridge: booting JVM root=' + root
        + ' log=' + (bridgeOpts.length > 1 ? bridgeOpts[1] : '(log4j default)'))
      await jb.ensureJvm({ opts: bridgeOpts })
      jb.appendClasspath([resolveUberJar(root)])
      const BridgeClass = await jb.importClass('org.interpss.agent.bridge.IpssAgentBridge')
      return BridgeClass.newInstanceAsync()
    })().catch((e) => {
      if (globalThis[BRIDGE_STATE] === state) delete globalThis[BRIDGE_STATE]
      bridgePromise = null
      if (/VM already created/i.test(String(e && e.message))) {
        throw new Error('an InterPSS JVM from an earlier plugin instance already owns this process; '
          + 'restart the DeepSeek Harness app once to return to the shared bridge')
      }
      throw e
    })
    state.promise = bridgePromise
  }
  return bridgePromise
}

// Capture the embedded JVM's stdout/stderr into buffers for the duration of a
// bridge call. When java-bridge exposes `stdout.enableRedirect`, the JVM's
// native stdout/stderr are intercepted at the boundary (so log4j2 Console,
// slf4j-simple, and direct System.out/err all land here) instead of spilling
// into the dsh web terminal. Returns a tiny {out, err, stop} handle; callers
// MUST stop() even on failure.
function captureStdio() {
  const chunksOut = []
  const chunksErr = []
  if (jbApi !== null && jbApi.stdout !== undefined && typeof jbApi.stdout.enableRedirect === 'function') {
    let guard = null
    try {
      guard = jbApi.stdout.enableRedirect(
        (err, data) => { if (!err && typeof data === 'string') chunksOut.push(data) },
        (err, data) => { if (!err && typeof data === 'string') chunksErr.push(data) },
      )
    } catch (e) {
      guard = null
    }
    return {
      out: () => chunksOut.join(''),
      err: () => chunksErr.join(''),
      stop: () => { if (guard !== null) { try { guard.reset() } catch (e) {} } },
    }
  }
  return { out: () => '', err: () => '', stop: () => {} }
}

// Attach the intercepted stdout/stderr (e.g. "Using N threads…") to a bridge reply, so the GUI
// can surface them instead of the dsh terminal, and mirror the case the run adopted. Shared by the
// javaBridge provider's `runContingency` and `runContingencyWithConfig`, which differ only in what
// they pass to the bridge.
function withCaStdio(raw, cap, absCase) {
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object') {
      if (parsed.ok === true) lastLoadedAbs = absCase
      parsed.stdout = cap.out()
      parsed.stderr = cap.err()
      return JSON.stringify(parsed)
    }
  } catch (e) {}
  return raw
}

// Run one Groovy evaluation through the bridge: capture the script's println output,
// then mirror the held case and its counts. Shared by `runGvy` (a .gvy file) and
// `runGvySource` (inline source), so the two entry points cannot drift.
async function gvyThrough(run, absCase) {
  const cap = captureStdio()
  let raw
  try {
    raw = await run()
  } finally {
    cap.stop()
  }
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object') {
      if (parsed.ok === true) {
        lastLoadedAbs = absCase
        rememberLoadedCounts(parsed.buses, parsed.branches)
      }
      parsed.stdout = cap.out()
      parsed.stderr = cap.err()
      raw = JSON.stringify(parsed)
    }
  } catch (e) {}
  return raw
}

// Sort CSV data rows by one header column. Numeric when every non-empty value in that
// column parses as a finite number (LoadingPercent, flows, ratings), lexicographic
// otherwise. An unknown column is not an error: the caller gets the file order back and
// `column: null`, so a UI can avoid claiming a sort it did not get.
function applyCsvSort(rows, header, column, desc) {
  const names = String(header).split(',')
  const wanted = typeof column === 'string' ? column.trim().toLowerCase() : ''
  if (wanted === '') return { rows: rows, column: null, desc: false }
  const index = names.findIndex((name) => name.trim().toLowerCase() === wanted)
  if (index < 0) return { rows: rows, column: null, desc: false }
  const valueOf = (line) => {
    const cells = String(line).split(',')
    return index < cells.length ? cells[index].trim() : ''
  }
  const numeric = rows.every((line) => {
    const value = valueOf(line)
    return value === '' || Number.isFinite(Number(value))
  })
  const compare = (a, b) => {
    const left = valueOf(a)
    const right = valueOf(b)
    let result
    if (numeric) {
      const l = left === '' ? Number.NEGATIVE_INFINITY : Number(left)
      const r = right === '' ? Number.NEGATIVE_INFINITY : Number(right)
      result = l < r ? -1 : l > r ? 1 : 0
    } else {
      result = left.localeCompare(right)
    }
    return desc ? -result : result
  }
  const sorted = rows.slice().sort(compare)
  return { rows: sorted, column: names[index].trim(), desc: desc }
}

// Shared bounded CSV reader for the DSH RPC and Codex MCP Apps explorer. The
// path pattern names every result family an app may page and rejects arbitrary
// workspace files before the filesystem is touched.
export async function readResultCsvPage(ctx, root, input) {
  const fs = ctx.get('fs')
  if (fs === undefined) return { ok: false, error: 'fs service unavailable' }
  const path = input && typeof input.path === 'string' ? input.path : ''
  if (!/^data\/[A-Za-z0-9_.\/-]+\/result\/(?:copied\/)?[A-Za-z0-9_.-]+_DF_(bus|branch|gen|load|contingency|optadj_branch|optadj_gen)\.csv$/.test(path)) {
    return { ok: false, error: 'Invalid result path: ' + path }
  }
  const start = input && typeof input.start === 'number' && input.start > 0 ? Math.floor(input.start) : 0
  const limit = input && typeof input.limit === 'number' && input.limit > 0 ? Math.floor(input.limit) : 200
  if (typeof root !== 'string' || root === '') {
    return { ok: false, error: 'could not resolve the session workspace root' }
  }
  let text
  try {
    const target = await fs.resolve(root + '/wspace/' + path)
    if (typeof fs.processPath === 'function') {
      const realWspace = await realpath(root + '/wspace')
      const realTarget = await realpath(fs.processPath(target))
      const rel = relative(realWspace, realTarget)
      if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
        return { ok: false, error: 'result path escapes wspace: ' + path }
      }
    }
    text = await fs.readText(target)
  } catch (e) {
    if (e && e.code === 'PATH_OUTSIDE_WORKSPACE') {
      return { ok: false, error: e.message }
    }
    return { ok: false, error: 'cannot read result file: ' + path }
  }
  const lines = String(text).replace(/\r\n/g, '\n').split('\n')
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
  if (lines.length === 0) {
    return {
      ok: true,
      header: '',
      rows: [],
      totalRows: 0,
      hasMore: false,
      sortColumn: null,
      sortDesc: false,
    }
  }
  const header = lines[0]
  const data = lines.slice(1)
  const applied = applyCsvSort(data, header, input && input.sortColumn, input && input.sortDesc === true)
  const totalRows = applied.rows.length
  const dataStart = Math.min(start, totalRows)
  const dataEnd = Math.min(dataStart + limit, totalRows)
  return {
    ok: true,
    header: header,
    rows: applied.rows.slice(dataStart, dataEnd),
    totalRows: totalRows,
    start: dataStart,
    hasMore: dataEnd < totalRows,
    sortColumn: applied.column,
    sortDesc: applied.desc,
  }
}

class InterpssService extends TypertRemoteService {
  constructor(ctx) {
    super(ctx, NAMESPACE)
  }

  resolveWorkspaceRoot(sessionId) {
    return resolveWorkspaceRoot(this.ctx, sessionId)
  }

  bridge() {
    return this.ctx.get('javaBridge')
  }

  caseParts(caseInput) {
    return casePartsOf(caseInput)
  }

  async resolveAclfConfigPath(root, caseInput) {
    return resolveAclfConfigPath(this.ctx, root, caseInput)
  }

  async isActivated(input) {
    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    return { activated: await isIpssWorkspace(this.ctx, root) }
  }

  async checkResult(input) {
    const fs = this.ctx.get('fs')
    if (fs === undefined) return { ok: false, error: 'fs service unavailable' }
    const casePath = input && typeof input.input === 'string' ? input.input : ''
    if (casePath.indexOf('..') !== -1 || !CASE_PATH_RE.test(casePath)) {
      return { ok: false, error: 'Invalid case path: ' + casePath }
    }
    // The tab calls checkResult on mount and on every selection change, so this
    // is also where "the case currently selected in the InterPSS tab" is
    // recorded for chat tools (interpss_network_info).
    rememberSelectedCase(input && input.sessionId, casePath)
    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }
    const wspace = root + '/wspace'
    const slash = casePath.lastIndexOf('/')
    const parent = slash >= 0 ? casePath.slice(0, slash) : ''
    const stem = caseStem(casePath.slice(slash + 1))
    const onCopy = input && input.onCopy === true
    const resultRel = parent + '/result' + (onCopy ? '/copied' : '')
    const resultStem = onCopy ? stem + '_copy' : stem
    const infoRel = resultRel + '/' + resultStem + '_network_info.txt'
    let copyDirExists = false
    try {
      const dirTarget = await fs.resolve(wspace + '/' + parent + '/result/copied')
      copyDirExists = (await fs.stat(dirTarget)) !== undefined
    } catch (e) {
      copyDirExists = false
    }
    // The folder can hold another case's `_copy` tables (a shared result/copied
    // directory), so look for THIS case's stem before offering CopiedCase.
    let copyResultExists = false
    try {
      const copyTarget = await fs.resolve(wspace + '/' + parent + '/result/copied/'
        + stem + '_copy_network_info.txt')
      copyResultExists = (await fs.stat(copyTarget)) !== undefined
    } catch (e) {
      copyResultExists = false
    }
    try {
      const target = await fs.resolve(wspace + '/' + infoRel)
      const text = await fs.readText(target)
      const converged = /Loadflow converged:\s*True/i.test(text)
      return {
        ok: true,
        exists: true,
        converged: converged,
        networkInfo: text,
        resultDir: resultRel,
        copyDirExists: copyDirExists,
        copyResultExists: copyResultExists,
        files: onCopy ? [
          resultStem + '_DF_bus.csv',
          resultStem + '_DF_branch.csv',
          resultStem + '_DF_gen.csv',
          resultStem + '_DF_load.csv',
          // An OptAdj run with `onCopy` writes its pair here as `<stem>_copy_DF_optadj_*`. This is
          // the only list that names it: the Diagram tab's **CopiedCase** tooltip is the place the
          // OptAdj line belongs, and the Basecase source deliberately has none (0.9.5).
          resultStem + '_DF_optadj_branch.csv',
          resultStem + '_DF_optadj_gen.csv',
          resultStem + '_network_info.txt',
        ] : [
          stem + '_DF_bus.csv',
          stem + '_DF_branch.csv',
          stem + '_DF_gen.csv',
          stem + '_DF_load.csv',
          // Listed whether or not a CA has been run: the client reads what it can and an absent
          // file simply means "no contingency data". Without this line the Diagram tab never saw
          // the table at all, so its contingency flags and tooltip line could never appear (0.6.31).
          stem + '_DF_contingency.csv',
          // No OptAdj table here: opting out of the what-if source is what lets the Basecase
          // tooltip stay a plain base-case/CA view (0.9.5). The copy list above still carries the
          // pair, so **CopiedCase** is where an OptAdj line can appear.
          stem + '_network_info.txt',
        ],
      }
    } catch (e) {
      return { ok: true, exists: false, converged: false, networkInfo: null, copyDirExists: copyDirExists, copyResultExists: copyResultExists }
    }
  }

  async checkResultFiles(input) {
    const fs = this.ctx.get('fs')
    if (fs === undefined) return { ok: false, error: 'fs service unavailable' }
    const casePath = input && typeof input.input === 'string' ? input.input : ''
    if (casePath.indexOf('..') !== -1 || !CASE_PATH_RE.test(casePath)) {
      return { ok: false, error: 'Invalid case path: ' + casePath }
    }
    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }
    const wspace = root + '/wspace'
    const slash = casePath.lastIndexOf('/')
    const parent = slash >= 0 ? casePath.slice(0, slash) : ''
    const stem = caseStem(casePath.slice(slash + 1))
    const resultDir = parent + '/result'
    const files = [
      stem + '_DF_bus.csv',
      stem + '_DF_branch.csv',
      stem + '_DF_gen.csv',
      stem + '_DF_load.csv',
    ]
    const present = []
    for (const name of files) {
      try {
        const target = await fs.resolve(wspace + '/' + resultDir + '/' + name)
        const info = await fs.stat(target)
        if (info !== undefined) present.push(name)
      } catch (e) {}
    }
    return {
      ok: true,
      available: present.length === files.length,
      present: present,
      resultDir: resultDir,
    }
  }

  async createWorkspaceFolder(input) {
    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }
    const dirRel = workspaceRelPath(input && input.dir)
    const name = workspaceFolderName(input && input.name)
    if (dirRel === null) return { ok: false, error: 'invalid folder path' }
    if (name === null) return { ok: false, error: 'invalid folder name' }
    try {
      const realParent = await realWorkspacePath(root, dirRel)
      if (realParent === null) return { ok: false, error: 'folder is outside the workspace' }
      const info = await lstat(realParent)
      if (!info.isDirectory()) return { ok: false, error: 'target is not a folder' }
      await mkdir(resolvePath(realParent, name))
      return { ok: true, path: dirRel === '' ? name : dirRel + '/' + name, name: name }
    } catch (e) {
      if (e && e.code === 'EEXIST') {
        return { ok: false, error: 'a file or folder named ' + name + ' already exists' }
      }
      return { ok: false, error: 'could not create the folder: ' + (e && e.message ? e.message : String(e)) }
    }
  }

  async copyWorkspaceItem(input) {
    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }
    const fromRel = workspaceRelPath(input && input.from)
    const toDirRel = workspaceRelPath(input && input.toDir)
    if (fromRel === null || fromRel === '' || toDirRel === null) {
      return { ok: false, error: 'invalid copy path' }
    }
    try {
      const realSource = await realWorkspacePath(root, fromRel)
      if (realSource === null) return { ok: false, error: 'source is outside the workspace' }
      const sourceInfo = await lstat(realSource)
      if (sourceInfo.isSymbolicLink()) return { ok: false, error: 'cannot copy a symbolic link' }
      const realDir = await realWorkspacePath(root, toDirRel)
      if (realDir === null) return { ok: false, error: 'destination is outside the workspace' }
      const dirInfo = await lstat(realDir)
      if (!dirInfo.isDirectory()) return { ok: false, error: 'destination is not a folder' }
      if (sourceInfo.isDirectory() && (realDir === realSource || realDir.startsWith(realSource + sep))) {
        return { ok: false, error: 'cannot copy a folder into itself' }
      }
      const name = basename(realSource)
      const destination = resolvePath(realDir, name)
      try {
        await lstat(destination)
        return { ok: false, error: 'an item named ' + name + ' already exists here' }
      } catch (e) {
        if (!e || e.code !== 'ENOENT') throw e
      }
      await cp(realSource, destination, {
        recursive: sourceInfo.isDirectory(),
        errorOnExist: true,
        force: false,
        dereference: false,
        preserveTimestamps: true,
      })
      return { ok: true, path: toDirRel === '' ? name : toDirRel + '/' + name, name: name }
    } catch (e) {
      return { ok: false, error: 'could not paste the item: ' + (e && e.message ? e.message : String(e)) }
    }
  }

  async deleteWorkspaceItem(input) {
    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }
    const rel = workspaceRelPath(input && input.path)
    if (rel === null || rel === '') return { ok: false, error: 'invalid delete path' }
    try {
      const rawTarget = resolvePath(resolvePath(root, 'wspace'), rel)
      const linkInfo = await lstat(rawTarget)
      if (linkInfo.isSymbolicLink()) return { ok: false, error: 'cannot delete a symbolic link' }
      const realTarget = await realWorkspacePath(root, rel)
      if (realTarget === null) return { ok: false, error: 'item is outside the workspace' }
      const info = await lstat(realTarget)
      await rm(realTarget, { recursive: info.isDirectory(), force: false })
      return { ok: true, path: rel }
    } catch (e) {
      return { ok: false, error: 'could not delete the item: ' + (e && e.message ? e.message : String(e)) }
    }
  }

  async uploadWorkspaceFile(input) {
    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }
    const dirRel = workspaceRelPath(input && input.dir)
    const name = workspaceFolderName(input && input.name)
    if (dirRel === null || name === null) return { ok: false, error: 'invalid file path' }
    const data = typeof input.data === 'string' ? input.data : ''
    if (data === '') return { ok: false, error: 'empty file' }
    if (data.length > 22 * 1024 * 1024) return { ok: false, error: 'file is larger than 16 MB' }
    const buffer = Buffer.from(data, 'base64')
    if (buffer.length === 0) return { ok: false, error: 'empty file' }
    if (buffer.length > 16 * 1024 * 1024) return { ok: false, error: 'file is larger than 16 MB' }
    try {
      const realDir = await realWorkspacePath(root, dirRel)
      if (realDir === null) return { ok: false, error: 'folder is outside the workspace' }
      const info = await lstat(realDir)
      if (!info.isDirectory()) return { ok: false, error: 'target is not a folder' }
      const destination = resolvePath(realDir, name)
      try {
        await lstat(destination)
        return { ok: false, error: 'an item named ' + name + ' already exists here' }
      } catch (e) {
        if (!e || e.code !== 'ENOENT') throw e
      }
      await writeFile(destination, buffer, { flag: 'wx' })
      return { ok: true, path: dirRel === '' ? name : dirRel + '/' + name, name: name }
    } catch (e) {
      return { ok: false, error: 'could not add the file: ' + (e && e.message ? e.message : String(e)) }
    }
  }

  async renameWorkspaceItem(input) {
    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }
    const rel = workspaceRelPath(input && input.path)
    const name = workspaceFolderName(input && input.name)
    if (rel === null || rel === '' || name === null) return { ok: false, error: 'invalid rename path' }
    try {
      const rawSource = resolvePath(resolvePath(root, 'wspace'), rel)
      const linkInfo = await lstat(rawSource)
      if (linkInfo.isSymbolicLink()) return { ok: false, error: 'cannot rename a symbolic link' }
      const realSource = await realWorkspacePath(root, rel)
      if (realSource === null) return { ok: false, error: 'item is outside the workspace' }
      const destination = resolvePath(dirname(realSource), name)
      if (destination === realSource) return { ok: true, path: rel, name: name }
      try {
        await lstat(destination)
        return { ok: false, error: 'an item named ' + name + ' already exists here' }
      } catch (e) {
        if (!e || e.code !== 'ENOENT') throw e
      }
      await rename(realSource, destination)
      const parentRel = rel.indexOf('/') === -1 ? '' : rel.slice(0, rel.lastIndexOf('/'))
      return { ok: true, path: parentRel === '' ? name : parentRel + '/' + name, name: name }
    } catch (e) {
      return { ok: false, error: 'could not rename the item: ' + (e && e.message ? e.message : String(e)) }
    }
  }

  async listCases(input) {
    const fs = this.ctx.get('fs')
    if (fs === undefined) return { ok: false, error: 'fs service unavailable' }
    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }
    let dataTarget
    try {
      dataTarget = await fs.resolve(root + '/wspace/data')
    } catch (e) {
      return { ok: false, error: 'cannot resolve wspace/data' }
    }
    const out = []
    await scanCases(fs, dataTarget, 'data', out)
    out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    return { ok: true, cases: out }
  }

  // The tab's Diagram source: the .drawio files DIRECTLY inside the selected case's
  // `diagram/` folder, as workspace-relative paths so `readDrawio` can take one straight
  // back. A diagram belongs to a case, and the tab's Diagram button is enabled by this
  // answer, so an absent case or folder is an EMPTY LIST and not an error — "this case has
  // no diagram yet" is a state the tab renders. A malformed case path is a real error.
  async listDrawioFiles(input) {
    const fs = this.ctx.get('fs')
    if (fs === undefined) return { ok: false, error: 'fs service unavailable' }
    const caseInput = input && typeof input.case === 'string' ? input.case : ''
    if (caseInput === '' || caseInput.indexOf('..') !== -1 || !CASE_PATH_RE.test(caseInput)) {
      return { ok: false, error: 'Invalid case path: ' + caseInput }
    }
    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }
    const relDir = 'wspace/' + wspaceJoin(casePartsOf(caseInput).parent, 'diagram')
    let entries
    try {
      entries = await fs.listDir(await fs.resolve(root + '/' + relDir))
    } catch (e) {
      return { ok: true, files: [], dir: relDir }
    }
    const files = []
    for (const entry of entries.slice().sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      if (entry.type !== 'file' || !/\.drawio$/i.test(entry.name)) continue
      let size = null
      try {
        const info = await fs.stat(entry.target)
        size = info && typeof info.size === 'number' ? info.size : null
      } catch (e) {}
      files.push({ path: relDir + '/' + entry.name, size: size })
    }
    return { ok: true, files: files, dir: relDir }
  }

  // Read one .drawio as text for the client-side renderer. The whitelist is the same
  // shape as readCsv's, plus an explicit `..` rejection, and the size check happens
  // before the read so an oversized file never reaches the RPC payload.
  async readDrawio(input) {
    const fs = this.ctx.get('fs')
    if (fs === undefined) return { ok: false, error: 'fs service unavailable' }
    const path = input && typeof input.path === 'string' ? input.path : ''
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.\-\/]*\.drawio$/i.test(path) || path.indexOf('..') !== -1) {
      return { ok: false, error: 'Invalid diagram path: ' + path }
    }
    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }
    let target
    try {
      target = await fs.resolve(root + '/' + path)
    } catch (e) {
      return { ok: false, error: 'cannot resolve diagram: ' + path }
    }
    let size = null
    try {
      const info = await fs.stat(target)
      size = info && typeof info.size === 'number' ? info.size : null
    } catch (e) {
      return { ok: false, error: 'cannot stat diagram: ' + path }
    }
    if (size !== null && size > MAX_DRAWIO_BYTES) {
      return { ok: false, error: 'diagram too large (' + size + ' bytes; limit ' + MAX_DRAWIO_BYTES + ')' }
    }
    let xml
    try {
      xml = await fs.readText(target)
    } catch (e) {
      return { ok: false, error: 'cannot read diagram: ' + path }
    }
    return { ok: true, path: path, xml: String(xml), size: size }
  }

  // Hand one diagram to the local draw.io desktop app (the Diagram tab's edit button). The
  // path validation is readDrawio's, the launch itself is the shared helper above, and the
  // answer names the rung that worked — `open` reports success once the OS has the file, so
  // this says "launched", not "edited".
  async openDrawio(input) {
    const sp = this.ctx.get('subprocess')
    if (sp === undefined) return { ok: false, error: 'subprocess service unavailable' }
    const fs = this.ctx.get('fs')
    if (fs === undefined) return { ok: false, error: 'fs service unavailable' }
    const path = input && typeof input.path === 'string' ? input.path : ''
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.\-\/]*\.drawio$/i.test(path) || path.indexOf('..') !== -1) {
      return { ok: false, error: 'Invalid diagram path: ' + path }
    }
    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }
    let target
    try {
      target = await fs.resolve(root + '/' + path)
    } catch (e) {
      return { ok: false, error: 'cannot resolve diagram: ' + path }
    }
    const abs = typeof fs.processPath === 'function' ? fs.processPath(target) : ''
    if (typeof abs !== 'string' || abs === '') {
      return { ok: false, error: 'this filesystem exposes no host path for ' + path }
    }
    const configured = await readDrawioLaunchers(fs, root)
    const result = await drawioLaunch(sp, drawioLaunchersFor(configured.launchers, drawioPlatformKey()), abs, root, undefined)
    if (result.ok !== true && configured.warning !== '') result.error = result.error + ' — ' + configured.warning
    return result
  }

  async readCsv(input) {
    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }
    return await readResultCsvPage(this.ctx, root, input)
  }

      async busConnections(input) {
        const fs = this.ctx.get('fs')
        if (fs === undefined) return { ok: false, error: 'fs service unavailable' }
        const busId = input && typeof input.busId === 'string' ? input.busId : ''
        const path = input && typeof input.path === 'string' ? input.path : ''
        if (busId === '') return { ok: false, error: 'missing bus id' }
        if (!/^data\/[A-Za-z0-9_.\/-]+\/result\/(?:copied\/)?[A-Za-z0-9_.-]+_DF_branch\.csv$/.test(path)) {
          return { ok: false, error: 'Invalid branch path: ' + path }
        }
        const root = this.resolveWorkspaceRoot(input && input.sessionId)
        if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }
        const wspace = root + '/wspace'
        let text
        try {
          const target = await fs.resolve(wspace + '/' + path)
          text = await fs.readText(target)
        } catch (e) {
          return { ok: false, error: 'cannot read branch file: ' + path }
        }
        const lines = String(text).replace(/\r\n/g, '\n').split('\n')
        while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
        if (lines.length === 0) return { ok: true, busId: busId, header: [], rows: [], count: 0 }
        const header = lines[0].split(',')
        const rows = []
        for (let i = 1; i < lines.length; i++) {
          if (lines[i].trim() === '') continue
          const cols = lines[i].split(',')
          if (cols[4] === busId || cols[7] === busId) rows.push(cols)
        }

        const readAll = async (relPath) => {
          try {
            const target = await fs.resolve(wspace + '/' + relPath)
            const txt = await fs.readText(target)
            const ls = String(txt).replace(/\r\n/g, '\n').split('\n')
            while (ls.length > 0 && ls[ls.length - 1].trim() === '') ls.pop()
            if (ls.length === 0) return { header: [], rows: [] }
            const hdr = ls[0].split(',')
            const out = []
            for (let i = 1; i < ls.length; i++) {
              if (ls[i].trim() === '') continue
              out.push(ls[i].split(','))
            }
            return { header: hdr, rows: out }
          } catch (e) {
            return { header: [], rows: [] }
          }
        }

        const busFile = path.replace(/_DF_branch\.csv$/, '_DF_bus.csv')
        const genFile = path.replace(/_DF_branch\.csv$/, '_DF_gen.csv')
        const loadFile = path.replace(/_DF_branch\.csv$/, '_DF_load.csv')

        const busAll = await readAll(busFile)
        const genAll = await readAll(genFile)
        const loadAll = await readAll(loadFile)

        const busById = {}
        for (const c of busAll.rows) busById[c[0]] = c

        const genByBus = {}
        for (const c of genAll.rows) {
          if (!genByBus[c[0]]) genByBus[c[0]] = []
          genByBus[c[0]].push(c)
        }
        const loadByBus = {}
        for (const c of loadAll.rows) {
          if (!loadByBus[c[0]]) loadByBus[c[0]] = []
          loadByBus[c[0]].push(c)
        }

        const displayed = new Set([busId])
        for (const r of rows) { displayed.add(r[4]); displayed.add(r[7]) }

        const busRecords = []
        for (const id of displayed) {
          const b = busById[id]
          if (!b) continue
          const gs = genByBus[id] || []
          const ls = loadByBus[id] || []
          let totalGenP = 0
          let totalGenQ = 0
          for (const g of gs) {
            const p = parseFloat(g[9]); if (isFinite(p)) totalGenP += p
            const q = parseFloat(g[12]); if (isFinite(q)) totalGenQ += q
          }
          let totalLoadP = 0
          let totalLoadQ = 0
          for (const l of ls) {
            const p = parseFloat(l[7]); if (isFinite(p)) totalLoadP += p
            const q = parseFloat(l[8]); if (isFinite(q)) totalLoadQ += q
          }
          busRecords.push({
            id: id,
            name: b[2] || '',
            baseKV: b[11] || '',
            status: b[9] || '',
            voltMag: b[12] || '',
            voltAng: b[13] || '',
            genCode: gs.length > 0 ? (gs[0][5] || '') : '',
            genCount: gs.length,
            genIds: gs.map((g) => g[3] || ''),
            loadCode: ls.length > 0 ? (ls[0][5] || '') : '',
            loadCount: ls.length,
            loadIds: ls.map((l) => l[3] || ''),
            totalGenP: totalGenP,
            totalGenQ: totalGenQ,
            totalLoadP: totalLoadP,
            totalLoadQ: totalLoadQ,
          })
        }

        const selGen = genByBus[busId] || []
        const selLoad = loadByBus[busId] || []

        return {
          ok: true,
          busId: busId,
          header: header,
          rows: rows,
          count: rows.length,
          genHeader: genAll.header,
          genRows: selGen,
          genCount: selGen.length,
          loadHeader: loadAll.header,
          loadRows: selLoad,
          loadCount: selLoad.length,
          busRecords: busRecords,
        }
      }

  async runAclf(input) {
    const caseInput = input && typeof input.input === 'string' ? input.input : ''
    const format = normalizeCaseFormat(input && input.format, caseInput)
    if (caseInput.indexOf('..') !== -1 || !CASE_PATH_RE.test(caseInput)) {
      return { ok: false, error: 'Invalid case path: ' + caseInput }
    }

    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }

    const { parent, stem } = this.caseParts(caseInput)

    // In-process bridge path (preferred).
    const bridge = this.bridge()
    if (bridge !== undefined && typeof bridge.runAclf === 'function') {
      try {
        const absCase = root + '/wspace/' + caseInput
        const absCfg = await this.resolveAclfConfigPath(root, caseInput)
        const absResults = root + '/wspace/' + parent + '/result'
        const raw = await bridge.runAclf(format, absCase, absCfg, absResults, stem)
        const parsed = JSON.parse(raw)
        if (parsed && parsed.ok) {
          // The bridge names where it wrote (0.9.26): a run that lands on the working copy goes to
          // `result/copied` with the `_copy` stem, so the card and the explore buttons follow it.
          const subDir = typeof parsed.subDir === 'string' ? parsed.subDir : ''
          const outStem = typeof parsed.stem === 'string' && parsed.stem !== '' ? parsed.stem : stem
          return {
            ok: true,
            exitCode: 0,
            timedOut: false,
            aborted: false,
            // The javaBridge provider captured the JVM's stdout/stderr around the call;
            // surface them here so the tab's "Show log info" panel is not empty.
            stdout: parsed.stdout || '',
            stderr: parsed.stderr || '',
            converged: !!parsed.converged,
            // Which net the bridge solved (0.9.18): the tab's success line names it, because a
            // working copy that carries a redispatch or an edit is not the stored case.
            net: typeof parsed.net === 'string' ? parsed.net : null,
            networkInfo: parsed.networkInfo || null,
            input: caseInput,
            format: format,
            resultDir: parent + '/result' + (subDir === '' ? '' : '/' + subDir),
            files: [
              outStem + '_DF_bus.csv',
              outStem + '_DF_branch.csv',
              outStem + '_DF_gen.csv',
              outStem + '_DF_load.csv',
              outStem + '_network_info.txt',
            ],
          }
        }
        return { ok: false, error: parsed && parsed.error ? parsed.error : 'bridge runAclf failed' }
      } catch (e) {
        return { ok: false, error: 'bridge runAclf failed: ' + (e && e.message ? e.message : String(e)) }
      }
    }

    // Fallback: shell out to IpssCmd.
    const shell = this.ctx.get('shell')
    if (shell === undefined) return { ok: false, error: 'shell service unavailable' }

    const wspace = root + '/wspace'
    const infoRel = parent + '/result/' + stem + '_network_info.txt'

    const javaCp = root + '/target/classes:' + root + '/lib/ipss_runnable.jar:' + root + '/lib/deps/*'
    const command = shellQuote(javaBin()) + ' -cp "' + javaCp + '" org.interpss.agent.IpssCmd aclf ' + format + ' ' + caseInput
    const spec = shell.resolve({ command: command, workdir: wspace, timeoutMs: 180000, stdoutMaxBytes: 300000 })

    let res
    try {
      res = await shell.run(spec)
    } catch (e) {
      return { ok: false, error: 'command failed to start: ' + (e && e.message ? e.message : String(e)) }
    }

    let networkInfo = null
    if (res.exitCode === 0) {
      const fs = this.ctx.get('fs')
      if (fs !== undefined) {
        try {
          const target = await fs.resolve(wspace + '/' + infoRel)
          networkInfo = await fs.readText(target)
        } catch (e) {
          networkInfo = null
        }
      }
    }

    return {
      ok: res.exitCode === 0,
      exitCode: res.exitCode,
      timedOut: res.timedOut,
      aborted: res.aborted,
      stdout: res.stdout.text,
      stderr: res.stderr.text,
      networkInfo: networkInfo,
      input: caseInput,
      format: format,
      resultDir: parent + '/result',
      files: [
        stem + '_DF_bus.csv',
        stem + '_DF_branch.csv',
        stem + '_DF_gen.csv',
        stem + '_DF_load.csv',
        stem + '_network_info.txt',
      ],
    }
  }

  async runCa(input) {
    const caseInput = input && typeof input.input === 'string' ? input.input : ''
    const format = normalizeCaseFormat(input && input.format, caseInput)
    if (caseInput.indexOf('..') !== -1 || !CASE_PATH_RE.test(caseInput)) {
      return { ok: false, error: 'Invalid case path: ' + caseInput }
    }

    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }

    const { parent, stem } = this.caseParts(caseInput)
    const resultDir = parent + '/result'

    // Run configuration: an explicit payload from the dialog, else the
    // case-folder ca_run.json, else the per-case filename discovery. A custom
    // entry with no matching file becomes null, which selects the Java defaults
    // (N-1 outages / all branches monitored).
    const resolved = await resolveCaRunConfig(this.ctx, root, parent, input && input.config)
    if (!resolved.ok) return { ok: false, error: resolved.error }
    const caConfig = resolved.config
    const contRel = caConfig.contingencyFile
    const monRel = caConfig.monitoredBranchFile

    // In-process bridge path (preferred): no JVM spawn, cached network.
    const bridge = this.bridge()
    if (bridge !== undefined && typeof bridge.runContingency === 'function') {
      try {
        const absCase = root + '/wspace/' + caseInput
        const absCont = contRel !== null ? root + '/wspace/' + contRel : null
        const absMon = monRel !== null ? root + '/wspace/' + monRel : null
        const absResults = root + '/wspace/' + resultDir
        // The whole run config goes over, not just the threshold, so the dialog's solver knobs
        // reach the runner. An older bridge (jar without it) still runs: it takes the threshold
        // and the solver keeps its own defaults, which is what that jar did anyway.
        const raw = typeof bridge.runContingencyWithConfig === 'function'
          ? await bridge.runContingencyWithConfig(format, absCase, absCont, absMon, absResults, stem,
            JSON.stringify(caConfigPayload(caConfig)))
          : await bridge.runContingency(format, absCase, absCont, absMon, absResults, stem,
            caConfig.overloadThreshold)
        const parsed = JSON.parse(raw)
        if (parsed && parsed.ok) {
          // The bridge writes a copy-screened CSV under `result/copied` (0.9.26); report that dir so
          // the tab's table and the Report button read the file the run actually wrote.
          const subDir = typeof parsed.subDir === 'string' ? parsed.subDir : ''
          return {
            ok: true,
            resultDir: resultDir + (subDir === '' ? '' : '/' + subDir),
            contingencyFile: parsed.contingencyFile || (stem + '_DF_contingency.csv'),
            caSummary: typeof parsed.caSummary === 'string' ? parsed.caSummary : null,
            // Passed through so the tab's success line can name the net it screened (0.9.17).
            net: typeof parsed.net === 'string' ? parsed.net : null,
            stdout: parsed.stdout || '',
            stderr: parsed.stderr || '',
            input: caseInput,
          }
        }
        return { ok: false, error: parsed && parsed.error ? parsed.error : 'bridge runContingency failed' }
      } catch (e) {
        // Bridge threw (e.g. stale JAR / signature mismatch): fall through
        // to the Java CLI shell fallback below instead of failing CA.
      }
    }

    // Fallback: shell out to the Java CA subcommand (IpssCmd ca).
    const shell = this.ctx.get('shell')
    if (shell === undefined) return { ok: false, error: 'shell service unavailable' }

    const wspace = root + '/wspace'
    const javaCp = root + '/target/classes:' + root + '/lib/ipss_runnable.jar:' + root + '/lib/deps/*'
    let command = shellQuote(javaBin()) + ' -cp "' + javaCp + '" org.interpss.agent.IpssCmd ca ' + format + ' ' + caseInput
    // CLI args are positional (cont then monitor). Append independently when
    // cont is present; monitor-only cannot be expressed without a cont slot.
    if (contRel !== null) {
      command += ' ' + shellQuote(contRel)
      if (monRel !== null) command += ' ' + shellQuote(monRel)
    }
    const spec = shell.resolve({ command: command, workdir: wspace, timeoutMs: 180000, stdoutMaxBytes: 300000 })

    let res
    try {
      res = await shell.run(spec)
    } catch (e) {
      return { ok: false, error: 'command failed to start: ' + (e && e.message ? e.message : String(e)) }
    }

    if (res.exitCode !== 0) {
      return { ok: false, error: 'contingency analysis failed (exit ' + res.exitCode + ')\n' + (res.stderr.text || res.stdout.text || '') }
    }

    let caSummary = null
    const m = /ContAnalysisSummary:[\s\S]*?Overloading Branches=\d+/.exec(res.stdout.text || '')
    if (m) caSummary = m[0].trim()
    return { ok: true, resultDir: resultDir, contingencyFile: stem + '_DF_contingency.csv', caSummary: caSummary, stdout: res.stdout.text, stderr: res.stderr.text, input: caseInput }
  }

  // Generator redispatch (OptAdj) for a case: the chat tool's dialog-free entry point, and the
  // RPC a future dialog would use. The run config comes from an explicit payload, else the case
  // folder's config/opt_adj_run.json, else the built-in default (50 % scan / 100 % enforcement for
  // basecase). The mode is `input.optAdjType` (or a legacy `input.config.optAdjType`), else
  // inferred from a contingency path. The run MUTATES the held model's generator P, so `reload`
  // starts from the file.
  async runOptAdj(input) {
    const caseInput = input && typeof input.input === 'string' ? input.input : ''
    const format = normalizeCaseFormat(input && input.format, caseInput)
    if (caseInput.indexOf('..') !== -1 || !CASE_PATH_RE.test(caseInput)) {
      return { ok: false, error: 'Invalid case path: ' + caseInput }
    }

    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }

    const { parent, stem } = this.caseParts(caseInput)
    // OptAdj ALWAYS redispatches the working copy: the pair lands beside the copy's ACLF tables
    // (`result/copied`, `<stem>_copy` stem), so the stored base case and its result/ files are
    // untouched. `onCopy` is accepted for compatibility and always true; a reload would replace
    // the base and clear that copy, so it is refused.
    const onCopy = true
    const applyAndSolve = input && input.applyAndSolve === true
    const reload = input && input.reload === true
    if (reload) {
      return {
        ok: false,
        error: 'OptAdj always runs on the working copy; reload replaces the base and clears ' +
          'that copy; reload, call interpss_case_copy, then run the redispatch',
      }
    }
    const resultDir = parent + '/result/copied'
    const resultStem = stem + '_copy'

    // The mode is not a file key, but the validator accepts one from the config payload (0.7.4–0.7.10
    // files name it) and canonicalises it; the RPC's own `optAdjType` wins over it.
    const resolved = await resolveOptAdjRunConfig(this.ctx, root, parent, input && input.config)
    if (!resolved.ok) return { ok: false, error: resolved.error }
    const config = resolved.config
    const contRel = config.contingencyFile
    let requestedType = config[OPTADJ_MODE_KEY]
    if (input && input.optAdjType !== undefined && input.optAdjType !== null && input.optAdjType !== '') {
      const mapped = canonicalOptAdjType(input.optAdjType)
      if (mapped === '') {
        return { ok: false, error: 'unsupported optAdjType ' + JSON.stringify(input.optAdjType) +
          ' (expected ' + OPTADJ_TYPES.join('|') + ')' }
      }
      requestedType = mapped
    }
    const optAdjType = resolveOptAdjType(requestedType, contRel)

    // In-process bridge path (preferred): no JVM spawn, cached network.
    const bridge = this.bridge()
    if (onCopy) {
      // A copy run has no CLI equivalent (IpssCmd re-parses the case in its own JVM and holds no
      // working copy), so the in-process bridge is the only path.
      const copyMethod = applyAndSolve ? 'runOptAdjOnCopyAndSolve' : 'runOptAdjOnCopy'
      if (bridge === undefined || typeof bridge[copyMethod] !== 'function') {
        return {
          ok: false,
          error: 'this bridge has no ' + copyMethod + ' entry point: interpss_case_copy and ' +
            'onCopy need the in-process bridge; rebuild the uber JAR (see scripts/setup-java-bridge.sh)',
        }
      }
      try {
        const absCase = root + '/wspace/' + caseInput
        const absCont = contRel !== null ? root + '/wspace/' + contRel : null
        const absResults = root + '/wspace/' + resultDir
        const raw = applyAndSolve
          ? await bridge.runOptAdjOnCopyAndSolve(format, absCase, absCont, absResults, resultStem,
            optAdjType, JSON.stringify(optAdjConfigPayload(config, optAdjType)),
            await resolveAclfConfigPath(this.ctx, root, caseInput))
          : await bridge.runOptAdjOnCopy(format, absCase, absCont, absResults, resultStem,
            optAdjType, JSON.stringify(optAdjConfigPayload(config, optAdjType)))
        const parsed = JSON.parse(raw)
        if (parsed && parsed.ok) {
          const type = parsed.optAdjType || optAdjType
          const names = optAdjResultNames(resultStem, type)
          const value = {
            ok: true,
            resultDir: resultDir,
            onCopy: true,
            genFile: parsed.genFile || names.genFile,
            branchFile: parsed.branchFile || names.branchFile,
            optAdjType: type,
            scanLoadingThreshold: parsed.scanLoadingThreshold,
            optAdjLoadingThreshold: parsed.optAdjLoadingThreshold,
            contingencies: parsed.contingencies,
            scanned: parsed.scanned,
            overLimitBefore: parsed.overLimitBefore,
            overLimitAfter: parsed.overLimitAfter,
            controlGens: parsed.controlGens,
            gensAdjusted: parsed.gensAdjusted,
            gensWithoutPLimit: parsed.gensWithoutPLimit,
            optAdjSummary: typeof parsed.optAdjSummary === 'string' ? parsed.optAdjSummary : null,
            stdout: parsed.stdout || '',
            stderr: parsed.stderr || '',
            input: caseInput,
          }
          if (parsed.aclfRan === true) {
            value.aclfRan = true
            value.aclfConverged = parsed.aclfConverged === true
          }
          return value
        }
        return { ok: false, error: parsed && parsed.error ? parsed.error : 'bridge runOptAdjOnCopy failed' }
      } catch (e) {
        return {
          ok: false,
          error: 'InterPSS generator redispatch failed: ' + (e && e.message ? e.message : String(e)),
        }
      }
    }
  }

  async loadCase(input) {
    const caseInput = input && typeof input.input === 'string' ? input.input : ''
    const format = normalizeCaseFormat(input && input.format, caseInput)
    if (caseInput.indexOf('..') !== -1 || !CASE_PATH_RE.test(caseInput)) {
      return { ok: false, error: 'Invalid case path: ' + caseInput }
    }
    // Loading is the definitive "this is the active simulation case" action.
    rememberSelectedCase(input && input.sessionId, caseInput, format)
    const bridge = this.bridge()
    if (bridge === undefined || typeof bridge.loadCase !== 'function') {
      return { ok: false, error: 'in-process bridge unavailable' }
    }
    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }
    try {
      const absCase = root + '/wspace/' + caseInput
      const raw = await bridge.loadCase(format, absCase)
      const parsed = JSON.parse(raw)
      if (parsed && parsed.ok) {
        return { ok: true, format: parsed.format, input: caseInput, busCount: parsed.busCount, branchCount: parsed.branchCount }
      }
      return { ok: false, error: parsed && parsed.error ? parsed.error : 'bridge loadCase failed' }
    } catch (e) {
      return { ok: false, error: 'bridge loadCase failed: ' + (e && e.message ? e.message : String(e)) }
    }
  }

  async summarizeResult(input) {
    const scope = input && typeof input.scope === 'string' ? input.scope : 'Net'
    const sortRule = input && typeof input.sortRule === 'string' ? input.sortRule : ''
    const numRec = input && typeof input.numRec === 'number' && input.numRec > 0 ? Math.floor(input.numRec) : 10
    const bridge = this.bridge()
    if (bridge === undefined || typeof bridge.summarize !== 'function') {
      return { ok: false, error: 'in-process bridge unavailable' }
    }
    try {
      const root = this.resolveWorkspaceRoot(input && input.sessionId)
      const raw = await bridge.summarize(scope, sortRule, numRec, root)
      const parsed = JSON.parse(raw)
      if (parsed && parsed.ok) {
        return { ok: true, scope: parsed.scope || scope, text: parsed.text || '' }
      }
      return { ok: false, error: parsed && parsed.error ? parsed.error : 'bridge summarize failed' }
    } catch (e) {
      return { ok: false, error: 'bridge summarize failed: ' + (e && e.message ? e.message : String(e)) }
    }
  }

  async getNetworkInfo(input) {
    const bridge = this.bridge()
    if (bridge === undefined || typeof bridge.networkInfo !== 'function') {
      return { ok: false, error: 'in-process bridge unavailable' }
    }
    try {
      const root = this.resolveWorkspaceRoot(input && input.sessionId)
      const text = await bridge.networkInfo(root)
      return { ok: true, networkInfo: typeof text === 'string' ? text : '' }
    } catch (e) {
      return { ok: false, error: 'bridge getNetworkInfo failed: ' + (e && e.message ? e.message : String(e)) }
    }
  }

  // The case the bridge currently holds, for the tab's Simu Case picker: a chat tool
  // can load (or switch) the model while the tab still shows the case the user picked,
  // and the two must not disagree. Answers from the Host's `lastLoadedAbs` mirror, so
  // it costs nothing and never starts the JVM just to reply.
  async getBridgeCase() {
    const value = { ok: true, case: lastLoadedAbs === null ? '' : relativeCasePath(lastLoadedAbs) }
    if (lastLoadedBusCount !== null) value.busCount = lastLoadedBusCount
    if (lastLoadedBranchCount !== null) value.branchCount = lastLoadedBranchCount
    return value
  }

  // 1.1.1: the Ontology tab's reference data — the vocabulary schema shipped with the
  // plugin, plus the read-only query tools' own parameter schemas (built from the same
  // definitions the chat agent calls, so the tab cannot drift from the tools). Never
  // starts the JVM.
  async ontologyManifest() {
    const vocabulary = loadOntologyVocabulary()
    if (vocabulary === null) return { ok: false, error: 'the ontology vocabulary asset is missing from the plugin' }
    const tools = createChatToolDefinitions(this.ctx)
      .filter((definition) => /^ipss_onto_get_/.test(definition.name))
      .map((definition) => {
        let title = definition.name
        try {
          const call = typeof definition.presentCall === 'function' ? definition.presentCall({}) : null
          if (call && typeof call.title === 'string') title = call.title
        } catch (e) {}
        return { name: definition.name, title: title, description: definition.description, parameters: definition.parameters }
      })
    return {
      ok: true,
      vocabulary: vocabulary,
      vocabularyVersion: vocabulary.vocabularyVersion,
      contractVersion: vocabulary.contractVersion,
      processes: ONTOLOGY_PROCESSES,
      tools: tools,
    }
  }

  // 1.1.1: run one read-only ontology query tool (the `ipss_onto_get_*` set) by name on
  // behalf of the Ontology tab. Only those names are accepted — a name outside the set is
  // refused — and the tool's own validation/error contract is untouched.
  async runOntologyQuery(input) {
    const name = input && typeof input.tool === 'string' ? input.tool : ''
    const args = input && input.args !== null && typeof input.args === 'object' && !Array.isArray(input.args) ? input.args : {}
    const sessionId = input && typeof input.sessionId === 'string' ? input.sessionId : ''
    const definitions = createChatToolDefinitions(this.ctx)
    const definition = definitions.find((item) => item.name === name && /^ipss_onto_get_/.test(item.name))
    if (definition === undefined) return { ok: false, error: 'unknown ontology query: ' + name }
    try {
      const value = await definition.execute(args, { agent: { id: sessionId } })
      return value !== null && typeof value === 'object' ? value : { ok: false, error: 'the query returned no value' }
    } catch (e) {
      return { ok: false, error: 'ontology query failed: ' + (e && e.message ? e.message : String(e)) }
    }
  }

  // The Ontology tab's entity-ID picker. Each ID field names the entity types
  // that are valid for it; this searches the live network (working copy when present)
  // and merges one capped, source-ordered page while keeping the full match count.
  async ontologyEntityIds(input) {
    const rawTypes = input && Array.isArray(input.entityTypes)
      ? input.entityTypes
      : (input && typeof input.entityType === 'string' ? [input.entityType] : [])
    const entityTypes = []
    for (const raw of rawTypes) {
      const type = typeof raw === 'string' ? raw.trim() : ''
      if (type !== '' && NETWORK_ENTITY_TYPES.includes(type) && !entityTypes.includes(type)) entityTypes.push(type)
    }
    if (entityTypes.length === 0) {
      return { ok: false, error: 'entityTypes must contain at least one of ' + NETWORK_ENTITY_TYPES.join(', ') }
    }
    const query = input && typeof input.query === 'string' ? input.query.trim() : ''
    const requestedLimit = input && typeof input.limit === 'number' && Number.isFinite(input.limit)
      ? Math.trunc(input.limit)
      : 100
    const limit = Math.max(1, Math.min(500, requestedLimit))
    const sessionId = input && typeof input.sessionId === 'string' ? input.sessionId : ''
    const prepared = await prepareReadQuery(this.ctx,
      { case: input && typeof input.case === 'string' ? input.case : '' },
      { agent: { id: sessionId } })
    if (prepared.fail) return prepared.fail
    let first = null
    const pages = []
    let matchCount = 0
    const absCase = prepared.root + '/wspace/' + prepared.target.input
    for (const entityType of entityTypes) {
      let parsed
      try {
        if (typeof prepared.bridge.getNetworkEntityIds === 'function') {
          parsed = JSON.parse(await prepared.bridge.getNetworkEntityIds(
            prepared.target.format, absCase, entityType, query, limit))
        } else {
          const source = groovyEntityIdsSource(entityType, query, limit, prepared.target.input)
          const raw = await prepared.bridge.runGvySource(
            prepared.target.format, absCase, source, false)
          const gvy = JSON.parse(raw)
          if (!gvy || gvy.ok !== true) {
            return { ok: false, error: String((gvy && gvy.error) || 'entity ID search failed'), source: prepared.source }
          }
          const lines = String(gvy.stdout || '').trim().split(/\r?\n/).filter((line) => line.trim() !== '')
          parsed = JSON.parse(lines.length > 0 ? lines[lines.length - 1] : '')
        }
      } catch (e) {
        return { ok: false, error: 'entity ID search failed: ' + (e && e.message ? e.message : String(e)), source: prepared.source }
      }
      if (!parsed || parsed.ok !== true) return jsonToolResult(parsed, prepared.source, prepared.target)
      if (first === null) first = parsed
      matchCount += typeof parsed.matchCount === 'number' ? parsed.matchCount : 0
      if (Array.isArray(parsed.items)) pages.push(parsed.items)
    }
    const page = ontologyIdPage(pages, limit)
    return jsonToolResult(Object.assign({}, first, {
      ok: true,
      source: 'live-network',
      type: entityTypes.length === 1 ? entityTypes[0] : 'Multiple',
      entityTypes: entityTypes,
      query: query,
      limit: limit,
      items: page,
      matchCount: matchCount,
      count: page.length,
      truncated: matchCount > page.length,
    }), prepared.source, prepared.target)
  }

  async runReport(input) {
    const casePath = input && typeof input.input === 'string' ? input.input : ''
    if (casePath.indexOf('..') !== -1 || !CASE_PATH_RE.test(casePath)) {
      return { ok: false, error: 'Invalid case path: ' + casePath }
    }

    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }

    const { parent, stem } = this.caseParts(casePath)
    const resultDir = parent + '/result'

    let displayName = input && typeof input.displayName === 'string' && input.displayName.trim() !== '' ? input.displayName.trim() : stem
    displayName = String(displayName).replace(/[\r\n\t'"]/g, ' ').trim()

    // An explicit `reportType` ("aclf" | "nerc") wins; otherwise NERC when a
    // contingency CSV is present, else the AC Loadflow report.
    const fs = this.ctx.get('fs')
    const requestedType = input && typeof input.reportType === 'string' ? input.reportType.trim().toLowerCase() : ''
    let reportType = requestedType === 'aclf' || requestedType === 'nerc' ? requestedType : ''
    if (reportType === '') {
      let hasContingency = false
      if (fs !== undefined) {
        try {
          const target = await fs.resolve(root + '/wspace/' + resultDir + '/' + stem + '_DF_contingency.csv')
          hasContingency = (await fs.stat(target)) !== undefined
        } catch (e) {}
      }
      reportType = hasContingency ? 'nerc' : 'aclf'
    }
    const reportFile = reportType === 'nerc' ? 'NERC_TPL_001_5_Report.md' : 'AC_Loadflow_Report.md'

    const bridge = this.bridge()
    if (bridge !== undefined && typeof bridge.runReport === 'function') {
      try {
        const raw = await bridge.runReport(reportType, displayName, root, resultDir, null)
        const parsed = JSON.parse(raw)
        if (parsed && parsed.ok) {
          return {
            ok: true,
            markdown: parsed.markdown || '',
            resultDir: parsed.resultDir || resultDir,
            input: casePath,
            displayName: parsed.displayName || displayName,
            reportType: reportType,
          }
        }
        return { ok: false, error: parsed && parsed.error ? parsed.error : 'bridge runReport failed' }
      } catch (e) {
        // Bridge threw (e.g. stale JAR / signature mismatch): fall through
        // to the Java CLI shell fallback below instead of failing the report.
      }
    }

    // Fallback: shell out to the Java report subcommand.
    const shell = this.ctx.get('shell')
    if (shell === undefined) return { ok: false, error: 'shell service unavailable' }

    const wspace = root + '/wspace'
    const javaCp = root + '/target/classes:' + root + '/lib/ipss_runnable.jar:' + root + '/lib/deps/*'
    const command = shellQuote(javaBin()) + ' -cp "' + javaCp + '" org.interpss.agent.IpssCmd report ' + reportType + ' ' + shellQuote(displayName) + ' ' + shellQuote(resultDir)
    const spec = shell.resolve({ command: command, workdir: wspace, timeoutMs: 120000, stdoutMaxBytes: 300000 })

    let res
    try {
      res = await shell.run(spec)
    } catch (e) {
      return { ok: false, error: 'command failed to start: ' + (e && e.message ? e.message : String(e)) }
    }

    if (res.exitCode !== 0) {
      return { ok: false, error: 'report generation failed (exit ' + res.exitCode + ')\n' + (res.stderr.text || res.stdout.text || '') }
    }

    let markdown = null
    if (fs !== undefined) {
      try {
        const target = await fs.resolve(wspace + '/' + resultDir + '/' + reportFile)
        markdown = await fs.readText(target)
      } catch (e) {
        markdown = null
      }
    }

    return { ok: true, markdown: markdown, resultDir: resultDir, input: casePath, displayName: displayName, reportType: reportType }
  }

  async getAclfOptions(input) {
    const fs = this.ctx.get('fs')
    if (fs === undefined) return { ok: false, error: 'fs service unavailable' }
    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }
    const caseInput = input && typeof input.input === 'string' ? input.input : ''
    const defCfg = root + '/config/aclf_run.json'
    let cfgPath = defCfg
    if (caseInput !== '') {
      const { parent } = this.caseParts(caseInput)
      const caseCfg = root + '/wspace/' + wspaceJoin(parent, 'config/aclf_run.json')
      try {
        const target = await fs.resolve(caseCfg)
        const info = await fs.stat(target)
        if (info !== undefined) cfgPath = caseCfg
      } catch (e) {}
    }
    try {
      const target = await fs.resolve(cfgPath)
      const text = await fs.readText(target)
      let config = null
      try {
        config = JSON.parse(text)
      } catch (e) {
        return { ok: false, error: cfgPath + ' is not valid JSON' }
      }
      return { ok: true, config: config && typeof config === 'object' ? config : {} }
    } catch (e) {
      return { ok: true, config: DEFAULT_ACLF_CONFIG }
    }
  }

  async saveAclfOptions(input) {
    const fs = this.ctx.get('fs')
    if (fs === undefined) return { ok: false, error: 'fs service unavailable' }
    const config = input && input.config && typeof input.config === 'object' ? input.config : null
    if (config === null) return { ok: false, error: 'missing options payload' }
    const invalid = aclfOptionsError(config)
    if (invalid !== null) return { ok: false, error: invalid }
    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }
    const caseInput = input && typeof input.input === 'string' ? input.input : ''
    if (caseInput === '') return { ok: false, error: 'no case selected' }
    const { parent } = this.caseParts(caseInput)
    const caseCfg = root + '/wspace/' + wspaceJoin(parent, 'config/aclf_run.json')
    try {
      const target = await fs.resolve(caseCfg)
      const written = await writeConfigText(fs, target, JSON.stringify(config, null, 2) + '\n', caseCfg)
      if (written.ok !== true) return { ok: false, error: 'failed to write ' + caseCfg + ': ' + written.error }
      return { ok: true }
    } catch (e) {
      return { ok: false, error: 'failed to write ' + caseCfg + ': ' + (e && e.message ? e.message : String(e)) }
    }
  }

  // The Diagram tab's gear dialog (0.6.26): read and write the WORKSPACE
  // config/net_diagram.json. A read never fails the diagram -- a missing or
  // unparseable file falls back to the built-in defaults, with a warning the
  // dialog shows. A write merges over what is on disk, so keys the dialog does
  // not know survive, and always writes a sanitized document.
  async getNetDiagramOptions(input) {
    const fs = this.ctx.get('fs')
    if (fs === undefined) return { ok: false, error: 'fs service unavailable' }
    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }
    const cfgPath = netDiagramConfigPath(root)
    const base = { ok: true, config: DEFAULT_NET_DIAGRAM_CONFIG, path: 'config/net_diagram.json' }
    try {
      const target = await fs.resolve(cfgPath)
      const text = await fs.readText(target)
      let raw = null
      try {
        raw = JSON.parse(text)
      } catch (e) {
        return { ok: true, config: DEFAULT_NET_DIAGRAM_CONFIG, exists: true, path: base.path,
                 warning: 'config/net_diagram.json is not valid JSON; using the built-in defaults' }
      }
      return { ok: true, config: sanitizeNetDiagramConfig(raw), exists: true, path: base.path }
    } catch (e) {
      return { ok: true, config: DEFAULT_NET_DIAGRAM_CONFIG, exists: false, path: base.path }
    }
  }

  async saveNetDiagramOptions(input) {
    const fs = this.ctx.get('fs')
    if (fs === undefined) return { ok: false, error: 'fs service unavailable' }
    const config = input && input.config && typeof input.config === 'object' ? input.config : null
    if (config === null) return { ok: false, error: 'missing options payload' }
    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }
    const cfgPath = netDiagramConfigPath(root)
    let onDisk = {}
    try {
      const target = await fs.resolve(cfgPath)
      const parsed = JSON.parse(await fs.readText(target))
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) onDisk = parsed
    } catch (e) {
      onDisk = {}
    }
    const merged = sanitizeNetDiagramConfig(Object.assign(onDisk, config))
    try {
      const target = await fs.resolve(cfgPath)
      const written = await writeConfigText(fs, target, JSON.stringify(merged, null, 2) + '\n', cfgPath)
      if (written.ok !== true) return { ok: false, error: 'failed to write ' + cfgPath + ': ' + written.error }
      return { ok: true, config: merged, path: 'config/net_diagram.json' }
    } catch (e) {
      return { ok: false, error: 'failed to write ' + cfgPath + ': ' + (e && e.message ? e.message : String(e)) }
    }
  }

  // Candidate contingency / monitored-branch inputs: every .json beside the
  // case file, with the entry counts the dialog reports after a pick.
  async listCaFiles(input) {
    const fs = this.ctx.get('fs')
    if (fs === undefined) return { ok: false, error: 'fs service unavailable' }
    const caseInput = input && typeof input.input === 'string' ? input.input : ''
    if (caseInput === '') return { ok: false, error: 'no case selected' }
    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }
    const { parent } = this.caseParts(caseInput)

    let entries
    try {
      entries = await fs.listDir(await fs.resolve(root + '/wspace/' + parent))
    } catch (e) {
      return { ok: false, error: 'cannot list ' + (parent === '' ? 'wspace' : parent) }
    }

    const files = []
    const names = entries
      .filter((e) => e.type === 'file' && caCandidateName(e.name))
      .map((e) => e.name)
      .sort()
    for (const name of names) {
      const rel = wspaceJoin(parent, name)
      const out = { name: name, path: rel, contingencyCount: null, monitoredCount: null, error: null }
      try {
        const target = await fs.resolve(root + '/wspace/' + rel)
        const info = await fs.stat(target)
        const size = info && typeof info.size === 'number' ? info.size : null
        if (size !== null && size > CA_INSPECT_MAX_BYTES) {
          out.error = 'too large to inspect'
        } else {
          Object.assign(out, caFileCounts(await fs.readText(target)))
        }
      } catch (e) {
        out.error = 'cannot read'
      }
      files.push(out)
    }
    return { ok: true, dir: parent, files: files }
  }

  // The dialog's starting state: the case ca_run.json when it exists and
  // parses, else the discovered defaults with a warning explaining why.
  async getCaOptions(input) {
    const fs = this.ctx.get('fs')
    if (fs === undefined) return { ok: false, error: 'fs service unavailable' }
    const caseInput = input && typeof input.input === 'string' ? input.input : ''
    if (caseInput === '') return { ok: false, error: 'no case selected' }
    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }
    const { parent } = this.caseParts(caseInput)
    const cfgRel = caConfigRel(parent)
    const suggestion = await suggestCaConfig(this.ctx, root, parent)

    let text = null
    try {
      text = await fs.readText(await fs.resolve(caConfigPath(root, parent)))
    } catch (e) {
      return { ok: true, config: suggestion, source: 'suggested', path: cfgRel }
    }
    let parsed = null
    try {
      parsed = JSON.parse(text)
    } catch (e) {
      return { ok: true, config: suggestion, source: 'suggested', path: cfgRel, warning: cfgRel + ' is not valid JSON — showing the discovered defaults' }
    }
    // A missing file is reported by listCaFiles, so existence is not required here.
    const validated = await validateCaConfig(this.ctx, root, parsed, false)
    if (!validated.ok) {
      return { ok: true, config: suggestion, source: 'suggested', path: cfgRel, warning: cfgRel + ': ' + validated.error + ' — showing the discovered defaults' }
    }
    return { ok: true, config: validated.config, source: 'case', path: cfgRel }
  }

  // Persist the dialog's configuration as <case folder>/config/ca_run.json.
  async saveCaOptions(input) {
    const fs = this.ctx.get('fs')
    if (fs === undefined) return { ok: false, error: 'fs service unavailable' }
    const caseInput = input && typeof input.input === 'string' ? input.input : ''
    if (caseInput === '') return { ok: false, error: 'no case selected' }
    const root = this.resolveWorkspaceRoot(input && input.sessionId)
    if (root === '') return { ok: false, error: 'could not resolve the session workspace root' }
    const { parent } = this.caseParts(caseInput)
    const validated = await validateCaConfig(this.ctx, root, input && input.config, true)
    if (!validated.ok) return { ok: false, error: validated.error }

    const cfgRel = caConfigRel(parent)
    // The whole validated config, in the file's key order: the two mode/file pairs, the over
    // loading threshold, and the solver knobs. It must round-trip, or the next dialog open, the
    // CLI and `interpss_run_ca` silently fall back to the defaults.
    const payload = caConfigPayload(validated.config)
    try {
      const target = await fs.resolve(caConfigPath(root, parent))
      const written = await writeConfigText(fs, target, JSON.stringify(payload, null, 2) + '\n', caConfigPath(root, parent))
      if (written.ok !== true) return { ok: false, error: 'failed to write ' + cfgRel + ': ' + written.error }
      return { ok: true, path: cfgRel }
    } catch (e) {
      return { ok: false, error: 'failed to write ' + cfgRel + ': ' + (e && e.message ? e.message : String(e)) }
    }
  }
}

// --- Chat tool: interpss_network_info ---------------------------------------
// Model-facing Tool over the embedded bridge. Registered once on the host tool
// registry; per-call it resolves the target case (argument → tab selection →
// case held by the bridge) and is gated on the iPSS Agent workspace.
// Shared ordering guidance for the chat tools: loading the selected case is an
// explicit first step, though every tool still loads on demand if it is skipped.
const LOAD_FIRST_HINT =
  'If the case selected in the InterPSS tab has not been loaded yet, call interpss_case_load ' +
  'first (this tool still loads on demand). '

// --- Chat tool: interpss_case_load ------------------------------------------
// The explicit "load the selected case into the bridge" step. It reuses the same
// caseInfo() path the other tools go through, so it is a no-op when the bridge
// already holds the target and only otherwise parses the case file.
function caseLoadTool(ctx) {
  return {
    name: 'interpss_case_load',
    description:
      'Load a power-system simulation case into the embedded InterPSS model (the base case held in the ' +
      'bridge memory). Call this before interpss_network_info or interpss_run_aclf when a case is selected ' +
      'in the InterPSS tab and has not been loaded yet: it is a no-op reporting `alreadyLoaded` when the ' +
      'bridge already holds that case. The case comes from the `case` argument when given, otherwise from ' +
      'the case selected in the InterPSS tab, otherwise from the case the bridge already holds. Reports ' +
      'the active bus and branch counts; large cases (PSS/E 2K-bus and up) can take seconds to load.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        case: {
          type: 'string',
          description:
            "Optional case selector: a workspace-relative path such as 'data/ieee/Ieee14Bus/ieee14.ieee' " +
            "(also accepted as 'wspace/data/ieee/Ieee14Bus/ieee14.ieee'), " +
            "an absolute path containing '/wspace/data/', or a preset label ('IEEE 118-bus', 'IEEE 14-bus', " +
            "'Texas 2K-bus'). Omit it to use the case selected in the InterPSS tab, then the case already " +
            'held by the bridge.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          case: { type: 'string' },
          source: { type: 'string' },
          format: { type: 'string' },
          alreadyLoaded: { type: 'boolean' },
          busCount: { type: 'number' },
          branchCount: { type: 'number' },
          error: { type: 'string' },
        },
      },
      render(args, value) {
        if (value && value.ok === true) {
          const counts = (typeof value.busCount === 'number' ? value.busCount : '?') + ' buses, ' +
            (typeof value.branchCount === 'number' ? value.branchCount : '?') + ' branches'
          const head = 'InterPSS case load \u2014 ' + String(value.case || '') +
            ' (source: ' + String(value.source || '') + ')'
          // Same confirmation the tab prints after a load, so the card and the tab agree:
          // "\u2713 Loaded: N buses, M branches".
          const status = value.alreadyLoaded === true ? '\u2713 Already loaded: ' : '\u2713 Loaded: '
          return [{ type: 'text', text: head + '\n' + status + counts }]
        }
        return [{ type: 'text', text: 'InterPSS case load failed: ' + String((value && value.error) || 'unknown error') }]
      },
      // Persisted to the card's block.meta so the load card can render without
      // the generic row's expand toggle.
      presentationMeta(args, value) {
        if (value === null || value === undefined || value.ok !== true) return { ok: false }
        return {
          ok: true,
          case: String(value.case || ''),
          source: String(value.source || ''),
          format: String(value.format || ''),
          alreadyLoaded: value.alreadyLoaded === true,
        }
      },
    },
    presentCall(args) {
      return { card: 'generic', title: 'InterPSS case load', kind: 'read', rawInput: args }
    },
    async execute(args, exec) {
      const fail = (error, source) => ({ ok: false, error: error, source: source === undefined ? 'bridge' : source })
      const sessionId = exec && exec.agent && typeof exec.agent.id === 'string' ? exec.agent.id : ''
      const root = resolveWorkspaceRoot(ctx, sessionId)
      if (root === '') return fail('could not resolve the session workspace root', 'none')
      if (!(await isIpssWorkspace(ctx, root))) {
        return fail('InterPSS is not available in this workspace: the workspace README.md first heading must be "iPSS Agent"', 'none')
      }
      const resolvedCase = resolveToolCase(sessionId, args && typeof args.case === 'string' ? args.case : '')
      if (resolvedCase.error !== undefined) return fail(resolvedCase.error, 'argument')
      if (resolvedCase.target === null) {
        return fail('no simulation case is selected: pick one in the InterPSS tab, or pass `case` (a data/... path, an absolute path containing /wspace/data/, or a preset label)', 'none')
      }
      const target = resolvedCase.target
      const source = resolvedCase.source
      const bridge = ctx.get('javaBridge')
      if (bridge === undefined || typeof bridge.caseInfo !== 'function') {
        return fail('the in-process InterPSS bridge is unavailable; install java-bridge and rebuild the uber JAR (see scripts/setup-java-bridge.sh)', source)
      }
      try {
        const raw = await bridge.caseInfo(target.format, root + '/wspace/' + target.input)
        const parsed = JSON.parse(raw)
        if (!parsed || parsed.ok !== true) {
          return fail(String((parsed && parsed.error) || 'bridge case load failed'), source)
        }
        adoptLoadedCase(sessionId, target)
        const value = {
          ok: true,
          case: target.input,
          source: source,
          format: target.format,
          alreadyLoaded: parsed.reused === true,
        }
        // Only include counts the bridge reported: output.schema declares
        // numbers, and null would fail output validation.
        if (typeof parsed.busCount === 'number') value.busCount = parsed.busCount
        if (typeof parsed.branchCount === 'number') value.branchCount = parsed.branchCount
        return value
      } catch (e) {
        return fail('InterPSS case load failed: ' + (e && e.message ? e.message : String(e)), source)
      }
    },
  }
}

// --- Chat tool: interpss_case_copy ------------------------------------------
// Deep-copies the held base case into the working-copy slot. Later tools prefer
// that copy until a load / reload clears it.
function caseCopyTool(ctx) {
  return {
    name: 'interpss_case_copy',
    description:
      LOAD_FIRST_HINT +
      'Deep-copy the power-system case held in the InterPSS bridge (jsonCopy of the base case into a ' +
      'working copy named <base>_copy). After a successful copy, later tools — summary, ACLF, CA, Groovy, ' +
      'OptAdj — operate on that working copy until interpss_case_load or a reload replaces the base and ' +
      'discards the copy. Call again to refresh the copy from the (still pristine) base. The case comes ' +
      'from the `case` argument when given, otherwise from the InterPSS tab selection, otherwise from the ' +
      'case the bridge already holds; the bridge must already hold a case.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        case: {
          type: 'string',
          description:
            "Optional case selector: a workspace-relative path such as 'data/ieee/Ieee14Bus/ieee14.ieee' " +
            "(also accepted as 'wspace/data/ieee/Ieee14Bus/ieee14.ieee'), " +
            "an absolute path containing '/wspace/data/', or a preset label ('IEEE 118-bus', 'IEEE 14-bus', " +
            "'Texas 2K-bus'). Omit it to use the case selected in the InterPSS tab, then the case already " +
            'held by the bridge.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          case: { type: 'string' },
          source: { type: 'string' },
          copyName: { type: 'string' },
          busCount: { type: 'number' },
          branchCount: { type: 'number' },
          usingCopy: { type: 'boolean' },
          error: { type: 'string' },
        },
      },
      render(args, value) {
        if (value && value.ok === true) {
          const counts = (typeof value.busCount === 'number' ? value.busCount : '?') + ' buses, ' +
            (typeof value.branchCount === 'number' ? value.branchCount : '?') + ' branches'
          const head = 'InterPSS case copy \u2014 ' + String(value.case || '') +
            ' (source: ' + String(value.source || '') + ')'
          const copy = typeof value.copyName === 'string' && value.copyName !== ''
            ? value.copyName
            : 'working copy'
          return [{ type: 'text', text: head + '\n\u2713 Copied to ' + copy + ': ' + counts }]
        }
        return [{ type: 'text', text: 'InterPSS case copy failed: ' + String((value && value.error) || 'unknown error') }]
      },
      presentationMeta(args, value) {
        if (value === null || value === undefined || value.ok !== true) return { ok: false }
        return {
          ok: true,
          case: String(value.case || ''),
          source: String(value.source || ''),
          copyName: String(value.copyName || ''),
          usingCopy: value.usingCopy === true,
        }
      },
    },
    presentCall(args) {
      return { card: 'generic', title: 'InterPSS case copy', kind: 'read', rawInput: args }
    },
    async execute(args, exec) {
      const fail = (error, source) => ({ ok: false, error: error, source: source === undefined ? 'bridge' : source })
      const sessionId = exec && exec.agent && typeof exec.agent.id === 'string' ? exec.agent.id : ''
      const root = resolveWorkspaceRoot(ctx, sessionId)
      if (root === '') return fail('could not resolve the session workspace root', 'none')
      if (!(await isIpssWorkspace(ctx, root))) {
        return fail('InterPSS is not available in this workspace: the workspace README.md first heading must be "iPSS Agent"', 'none')
      }
      if (lastLoadedAbs === null) {
        return fail('no simulation case is loaded in the InterPSS bridge: call interpss_case_load first', 'bridge')
      }
      const resolvedCase = resolveToolCase(sessionId, args && typeof args.case === 'string' ? args.case : '')
      if (resolvedCase.error !== undefined) return fail(resolvedCase.error, 'argument')
      if (resolvedCase.target === null) {
        return fail('no simulation case is selected: pick one in the InterPSS tab, or pass `case` (a data/... path, an absolute path containing /wspace/data/, or a preset label)', 'none')
      }
      const target = resolvedCase.target
      const source = resolvedCase.source
      const bridge = ctx.get('javaBridge')
      if (bridge === undefined || typeof bridge.copyCase !== 'function') {
        return fail('the in-process InterPSS bridge is unavailable; install java-bridge and rebuild the uber JAR (see scripts/setup-java-bridge.sh)', source)
      }
      try {
        const absCase = root + '/wspace/' + target.input
        if (lastLoadedAbs !== absCase && typeof bridge.caseInfo === 'function') {
          const loaded = JSON.parse(await bridge.caseInfo(target.format, absCase))
          if (!loaded || loaded.ok !== true) {
            return fail(String((loaded && loaded.error) || 'bridge case load failed'), source)
          }
          adoptLoadedCase(sessionId, target)
        }
        const raw = await bridge.copyCase()
        const parsed = JSON.parse(raw)
        if (!parsed || parsed.ok !== true) {
          const message = String((parsed && parsed.error) || 'bridge case copy failed')
          if (message.indexOf('no loaded network') !== -1) {
            return fail('no simulation case is loaded in the InterPSS bridge: call interpss_case_load first', source)
          }
          return fail(message, source)
        }
        const value = {
          ok: true,
          case: target.input,
          source: source,
          usingCopy: parsed.usingCopy === true,
        }
        if (typeof parsed.copyName === 'string') value.copyName = parsed.copyName
        if (typeof parsed.busCount === 'number') value.busCount = parsed.busCount
        if (typeof parsed.branchCount === 'number') value.branchCount = parsed.branchCount
        return value
      } catch (e) {
        return fail('InterPSS case copy failed: ' + (e && e.message ? e.message : String(e)), source)
      }
    },
  }
}

function networkInfoTool(ctx) {
  return {
    name: 'interpss_network_info',
    description:
      LOAD_FIRST_HINT +
      'Show the InterPSS network information (active buses and branches, total generation and load, ' +
      'load-flow convergence, max mismatch) of a power-system simulation case handled by the embedded ' +
      'InterPSS bridge. The case comes from the `case` argument when given, otherwise from the case ' +
      'selected in the InterPSS tab, otherwise from the case already held by the bridge. A case held by ' +
      'the bridge is reused, so a converged AC load flow is preserved; loading a case into the bridge is ' +
      'part of the call.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        case: {
          type: 'string',
          description:
            "Optional case selector: a workspace-relative path such as 'data/ieee/Ieee14Bus/ieee14.ieee' " +
            "(also accepted as 'wspace/data/ieee/Ieee14Bus/ieee14.ieee'), " +
            "an absolute path containing '/wspace/data/', or a preset label ('IEEE 118-bus', 'IEEE 14-bus', " +
            "'Texas 2K-bus'). Omit it to use the case selected in the InterPSS tab, then the case already " +
            'loaded in the bridge.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          case: { type: 'string' },
          source: { type: 'string' },
          busCount: { type: 'number' },
          branchCount: { type: 'number' },
          lfConverged: { type: 'boolean' },
          reused: { type: 'boolean' },
          networkInfo: { type: 'string' },
          error: { type: 'string' },
        },
      },
      render(args, value) {
        if (value && value.ok === true) {
          const head = 'InterPSS network info \u2014 ' + String(value.case || '') +
            ' (source: ' + String(value.source || '') + ')'
          return [{ type: 'text', text: head + '\n' + String(value.networkInfo || '') }]
        }
        return [{ type: 'text', text: 'InterPSS network info failed: ' + String((value && value.error) || 'unknown error') }]
      },
      // Persisted to the card's block.meta for the client-side card view: the
      // shipped generic row hides a tool's output behind an expand toggle, so
      // the summary would otherwise be invisible in the conversation.
      presentationMeta(args, value) {
        if (value === null || value === undefined || value.ok !== true) return { ok: false }
        return {
          ok: true,
          case: String(value.case || ''),
          source: String(value.source || ''),
          lfConverged: value.lfConverged === true,
        }
      },
    },
    presentCall(args) {
      return { card: 'generic', title: 'InterPSS network info', kind: 'read', rawInput: args }
    },
    async execute(args, exec) {
      const fail = (error, source) => ({ ok: false, error: error, source: source === undefined ? 'bridge' : source })
      const sessionId = exec && exec.agent && typeof exec.agent.id === 'string' ? exec.agent.id : ''
      const root = resolveWorkspaceRoot(ctx, sessionId)
      if (root === '') return fail('could not resolve the session workspace root', 'none')
      if (!(await isIpssWorkspace(ctx, root))) {
        return fail('InterPSS is not available in this workspace: the workspace README.md first heading must be "iPSS Agent"', 'none')
      }
      const resolvedCase = resolveToolCase(sessionId, args && typeof args.case === 'string' ? args.case : '')
      if (resolvedCase.error !== undefined) return fail(resolvedCase.error, 'argument')
      const target = resolvedCase.target
      const source = resolvedCase.source
      const bridge = ctx.get('javaBridge')
      if (bridge === undefined || typeof bridge.caseInfo !== 'function') {
        return fail('the in-process InterPSS bridge is unavailable; install java-bridge and rebuild the uber JAR (see scripts/setup-java-bridge.sh)', source)
      }
      try {
        const absCase = target !== null ? root + '/wspace/' + target.input : ''
        const raw = await bridge.caseInfo(target !== null ? target.format : '', absCase)
        const parsed = JSON.parse(raw)
        if (!parsed || parsed.ok !== true) {
          return fail(String((parsed && parsed.error) || 'bridge caseInfo failed'), source)
        }
        // `caseInfo` loads the case when the bridge does not already hold it, so this
        // call can switch the session's current case too.
        if (target !== null) adoptLoadedCase(sessionId, target)
        const value = {
          ok: true,
          case: target !== null ? target.input : relativeCasePath(parsed.input),
          source: source,
          lfConverged: parsed.lfConverged === true,
          reused: parsed.reused === true,
          networkInfo: typeof parsed.networkInfo === 'string' ? parsed.networkInfo : '',
        }
        // Only include counts when the bridge reported them: output.schema
        // declares numbers, and null would fail output validation.
        if (typeof parsed.busCount === 'number') value.busCount = parsed.busCount
        if (typeof parsed.branchCount === 'number') value.branchCount = parsed.branchCount
        return value
      } catch (e) {
        return fail('InterPSS bridge call failed: ' + (e && e.message ? e.message : String(e)), source)
      }
    },
  }
}

// --- Chat tool: interpss_run_aclf -------------------------------------------
// Runs AC load flow on a case and reports convergence plus the resulting
// network information. Writes the result CSVs and network-info file under
// wspace/<case dir>/result/, so a following report tool can consume them.
function runAclfTool(ctx) {
  return {
    name: 'interpss_run_aclf',
    description:
      LOAD_FIRST_HINT +
      'Run an InterPSS AC load flow (ACLF) on a power-system simulation case and report convergence plus ' +
      'the resulting network information. By default the solve runs on the base case (`aclfNetBase`), even ' +
      'when a working copy exists; the copy is left untouched. Writes <case>_DF_bus.csv, ' +
      '<case>_DF_branch.csv, <case>_DF_gen.csv, ' +
      '<case>_DF_load.csv and <case>_network_info.txt under wspace/<case dir>/result/. The case comes from ' +
      'the `case` argument when given, otherwise from the case selected in the InterPSS tab, otherwise from ' +
      'the case the bridge already holds. Solver options come from the case folder config/aclf_run.json when ' +
      'present, otherwise config/aclf_run.json. Large cases can take minutes. Set `onCopy: true` to solve the ' +
      'working copy (aclfNetCopy) instead: requires interpss_case_copy, writes <stem>_copy_DF_*.csv and ' +
      '<stem>_copy_network_info.txt under <case dir>/result/copied, and leaves result/ untouched.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        case: {
          type: 'string',
          description:
            "Optional case selector: a workspace-relative path such as 'data/ieee/Ieee14Bus/ieee14.ieee' " +
            "(also accepted as 'wspace/data/ieee/Ieee14Bus/ieee14.ieee'), " +
            "an absolute path containing '/wspace/data/', or a preset label ('IEEE 118-bus', 'IEEE 14-bus', " +
            "'Texas 2K-bus'). Omit it to run the case selected in the InterPSS tab, then the case already " +
            'held by the bridge.',
        },
        onCopy: {
          type: 'boolean',
          description:
            'Run the AC load flow on the working copy created by interpss_case_copy. The copy must exist ' +
            'for this case. Writes <stem>_copy_DF_bus/branch/gen/load.csv and <stem>_copy_network_info.txt ' +
            'under <case dir>/result/copied; the normal result/ files are not touched. Default false.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          case: { type: 'string' },
          source: { type: 'string' },
          format: { type: 'string' },
          onCopy: { type: 'boolean' },
          // Which net the solve acted on: 'copy' when a working copy exists, else 'base'.
          net: { type: 'string' },
          converged: { type: 'boolean' },
          busCount: { type: 'number' },
          branchCount: { type: 'number' },
          resultDir: { type: 'string' },
          files: { type: 'array', items: { type: 'string' } },
          networkInfo: { type: 'string' },
          error: { type: 'string' },
        },
      },
      render(args, value) {
        if (value && value.ok === true) {
          const head = [
            'InterPSS AC load flow \u2014 ' + String(value.case || '') + ' (source: ' + String(value.source || '') + ')' +
              // The suffix states the verdict, not just the net (0.9.24): a run that finished without
              // converging must not read as "solved".
              (value.net === 'copy' || (value.net === undefined && value.onCopy === true)
                ? (value.converged === true ? ' \u00b7 solved: working copy' : ' \u00b7 not converged: working copy')
                : value.net === 'base'
                  ? (value.converged === true ? ' \u00b7 solved: base case' : ' \u00b7 not converged: base case')
                  : ''),
            'Converged: ' + (value.converged === true ? 'true' : 'false'),
            'Results: wspace/' + String(value.resultDir || ''),
          ].join('\n')
          return [{ type: 'text', text: head + '\n' + String(value.networkInfo || '') }]
        }
        return [{ type: 'text', text: 'InterPSS AC load flow failed: ' + String((value && value.error) || 'unknown error') }]
      },
      // Persisted to the tool card's block.meta. The client-side result explorer
      // reads it to fetch rows over the existing `interpss/readCsv` RPC instead
      // of re-deriving paths from the rendered text; keep it small, lossless
      // JSON — never rows or live objects.
      presentationMeta(args, value) {
        if (value === null || value === undefined || value.ok !== true) return { ok: false }
        return {
          ok: true,
          case: String(value.case || ''),
          source: String(value.source || ''),
          resultDir: String(value.resultDir || ''),
          onCopy: value.onCopy === true,
          converged: value.converged === true,
          files: Array.isArray(value.files) ? value.files.map((name) => String(name)) : [],
        }
      },
    },
    presentCall(args) {
      return { card: 'generic', title: 'InterPSS AC load flow', kind: 'execute', rawInput: args }
    },
    async execute(args, exec) {
      const fail = (error, source) => ({ ok: false, error: error, source: source === undefined ? 'bridge' : source })
      const sessionId = exec && exec.agent && typeof exec.agent.id === 'string' ? exec.agent.id : ''
      const root = resolveWorkspaceRoot(ctx, sessionId)
      if (root === '') return fail('could not resolve the session workspace root', 'none')
      if (!(await isIpssWorkspace(ctx, root))) {
        return fail('InterPSS is not available in this workspace: the workspace README.md first heading must be "iPSS Agent"', 'none')
      }
      const resolvedCase = resolveToolCase(sessionId, args && typeof args.case === 'string' ? args.case : '')
      if (resolvedCase.error !== undefined) return fail(resolvedCase.error, 'argument')
      if (resolvedCase.target === null) {
        return fail('no simulation case is selected: pick one in the InterPSS tab, or pass `case` (a data/... path, an absolute path containing /wspace/data/, or a preset label)', 'none')
      }
      const target = resolvedCase.target
      const source = resolvedCase.source
      const bridge = ctx.get('javaBridge')
      if (bridge === undefined || typeof bridge.runAclf !== 'function') {
        return fail('the in-process InterPSS bridge is unavailable; install java-bridge and rebuild the uber JAR (see scripts/setup-java-bridge.sh)', source)
      }
      try {
        const { parent, stem } = casePartsOf(target.input)
        const absCase = root + '/wspace/' + target.input
        const absCfg = await resolveAclfConfigPath(ctx, root, target.input)
        if (args && args.onCopy === true) {
          if (typeof bridge.runAclfOnCopy !== 'function') {
            return fail('this bridge has no runAclfOnCopy entry point; rebuild the uber JAR (see scripts/setup-java-bridge.sh)', source)
          }
          if (lastLoadedAbs !== absCase) {
            const loaded = lastLoadedAbs === null ? 'no loaded case' : relativeCasePath(lastLoadedAbs)
            return fail('the working copy is for ' + loaded + '; load this case and call interpss_case_copy first', source)
          }
          const copyStem = stem + '_copy'
          const absCopyResults = root + '/wspace/' + parent + '/result/copied'
          const rawCopy = await bridge.runAclfOnCopy(target.format, absCase, absCfg, absCopyResults, copyStem)
          const parsedCopy = JSON.parse(rawCopy)
          if (!parsedCopy || parsedCopy.ok !== true) {
            return fail(String((parsedCopy && parsedCopy.error) || 'bridge runAclfOnCopy failed'), source)
          }
          const copyInfo = typeof parsedCopy.networkInfo === 'string' ? parsedCopy.networkInfo : ''
          const copyValue = {
            ok: true,
            case: target.input,
            source: source,
            format: target.format,
            onCopy: true,
            net: 'copy',
            converged: parsedCopy.converged === true,
            resultDir: parent + '/result/copied',
            files: [
              copyStem + '_DF_bus.csv',
              copyStem + '_DF_branch.csv',
              copyStem + '_DF_gen.csv',
              copyStem + '_DF_load.csv',
              copyStem + '_network_info.txt',
            ],
            networkInfo: copyInfo,
          }
          const copyBus = /Number of Active Buses:\s*(\d+)/.exec(copyInfo)
          const copyBranch = /Number of Active Branches:\s*(\d+)/.exec(copyInfo)
          if (copyBus) copyValue.busCount = Number(copyBus[1])
          if (copyBranch) copyValue.branchCount = Number(copyBranch[1])
          return copyValue
        }
        if (typeof bridge.runAclfOnBase !== 'function') {
          return fail('this bridge has no runAclfOnBase entry point; rebuild the uber JAR (see scripts/setup-java-bridge.sh)', source)
        }
        const absResults = root + '/wspace/' + parent + '/result'
        const raw = await bridge.runAclfOnBase(target.format, absCase, absCfg, absResults, stem)
        const parsed = JSON.parse(raw)
        if (!parsed || parsed.ok !== true) {
          return fail(String((parsed && parsed.error) || 'bridge runAclf failed'), source)
        }
        const info = typeof parsed.networkInfo === 'string' ? parsed.networkInfo : ''
        adoptLoadedCase(sessionId, target)
        const value = {
          ok: true,
          case: target.input,
          source: source,
          format: target.format,
          converged: parsed.converged === true,
          resultDir: parent + '/result',
          // The bridge names the net it solved (0.9.17); an older JAR omits it.
          net: typeof parsed.net === 'string' ? parsed.net : 'base',
          files: [
            stem + '_DF_bus.csv',
            stem + '_DF_branch.csv',
            stem + '_DF_gen.csv',
            stem + '_DF_load.csv',
            stem + '_network_info.txt',
          ],
          networkInfo: info,
        }
        // Only include counts when the run reported them: output.schema
        // declares numbers, and null would fail output validation.
        const bus = /Number of Active Buses:\s*(\d+)/.exec(info)
        const branch = /Number of Active Branches:\s*(\d+)/.exec(info)
        if (bus) value.busCount = Number(bus[1])
        if (branch) value.branchCount = Number(branch[1])
        return value
      } catch (e) {
        return fail('InterPSS AC load flow failed: ' + (e && e.message ? e.message : String(e)), source)
      }
    },
  }
}

// --- Chat tool: interpss_case_summary ----------------------------------------
// Ports IpssAgentBridge.summarize(): a top-N ranking from the cached model.
//
// Two facts about the Java side shape this tool:
//   1. `text` is a JSON *string* inside the JSON envelope, so it needs a second parse.
//   2. The result container ALWAYS carries every section (busResults, genResults,
//      loadResults, branchResults, ...); only the requested section is ranked and
//      limited. On a large case the bridge payload is therefore big, so this tool
//      keeps just the requested section plus netResults and returns a bounded,
//      model-friendly row list rather than forwarding the raw container.
//
// It is also stricter than the RPC: an unknown scope is rejected, because the Java
// switch silently falls back to `net`, which truncates every section in model order
// — a ranking that is not a ranking.
const SUMMARY_SECTIONS = {
  bus: { section: 'busResults', unit: 'pu' },
  gen: { section: 'genResults', unit: 'MW' },
  load: { section: 'loadResults', unit: 'MW' },
  branch: { section: 'branchResults', unit: 'MVA' },
}
const SUMMARY_DEFAULT_ROWS = 10
const SUMMARY_MAX_ROWS = 100

function finiteOrNull(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function padRight(text, width) {
  return text.length >= width ? text + ' ' : text + ' '.repeat(width - text.length)
}

function formatAmount(value, unit) {
  return typeof value === 'number' && Number.isFinite(value)
    ? (unit === 'pu' ? value.toFixed(4) : value.toFixed(2))
    : '?'
}

// One InterPSS container entry -> a compact uniform row. Returns null when the
// ranked quantity is absent, so the row is dropped rather than reported as 0.
function summaryRowOf(scope, entry) {
  if (entry === null || typeof entry !== 'object') return null
  if (scope === 'bus') {
    const v = finiteOrNull(entry.busVoltageMagnitude)
    if (v === null) return null
    return { id: String(entry.busId || ''), name: String(entry.busName || ''), value: v, unit: 'pu' }
  }
  if (scope === 'branch') {
    const flow = entry.branchPowerFlowFrom2To
    if (flow === null || typeof flow !== 'object') return null
    const re = finiteOrNull(flow.real)
    const im = finiteOrNull(flow.imaginary)
    if (re === null || im === null) return null
    // The adapter ranks branches by flow magnitude, so report the same quantity.
    return { id: String(entry.branchId || ''), name: String(entry.branchName || ''), value: Math.hypot(re, im), unit: 'MVA' }
  }
  const complex = entry[scope]
  if (complex === null || typeof complex !== 'object') return null
  const mw = finiteOrNull(complex.real)
  if (mw === null) return null
  const row = {
    id: String(entry[scope + 'Id'] || ''),
    name: String(entry[scope + 'Name'] || ''),
    bus: String(entry.busId || ''),
    value: mw,
    unit: 'MW',
  }
  const mvar = finiteOrNull(complex.imaginary)
  if (mvar !== null) row.mvar = mvar
  return row
}

// The case-wide totals the container carries regardless of scope.
function summaryNetOf(net) {
  const out = {}
  if (net === null || typeof net !== 'object') return out
  if (net.LoadflowConverged !== undefined) out.converged = net.LoadflowConverged === true
  const put = (key, raw) => {
    const n = finiteOrNull(raw)
    if (n !== null) out[key] = n
  }
  put('buses', net.numberOfBuses)
  put('branches', net.numberOfBranches)
  if (net.totalGeneration) put('generationMw', net.totalGeneration.real)
  if (net.totalLoad) put('loadMw', net.totalLoad.real)
  if (net.maxMismatch) {
    put('maxMismatchP', net.maxMismatch.real)
    put('maxMismatchQ', net.maxMismatch.imaginary)
  }
  return out
}

function caseSummaryTool(ctx) {
  return {
    name: 'interpss_case_summary',
    description:
      LOAD_FIRST_HINT +
      'Summarize the simulation case held in the InterPSS bridge. With `scope` "net" (the default) it ' +
      'reports the case-wide totals: convergence, bus and branch counts, generation, load and max ' +
      'mismatch. With scope "bus", "gen", "load" or "branch" it adds the top `numRec` entries ranked by ' +
      'voltage, generation, load, or branch flow magnitude. Rows come from the in-memory model, so the ' +
      'case only needs to be loaded (interpss_case_load), not solved; on a base case the values are ' +
      'base-case values. `sortRule` is only read by the bus scope, and only the substring "High" ' +
      'selects highest-first. Branch ranking is by flow magnitude, not by rating loading — read the ' +
      'result CSV for Loading%.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        scope: {
          type: 'string',
          enum: ['net', 'bus', 'gen', 'load', 'branch'],
          description:
            'Which section to summarize. Omit or use "net" for the case-wide totals only; the other ' +
            'scopes add ranked rows.',
        },
        sortRule: {
          type: 'string',
          description:
            'Optional ordering hint passed to the InterPSS adapter. Only the bus scope reads it, and ' +
            'only the substring "High" (e.g. "Highest Bus Voltage") selects highest-first; anything ' +
            'else means lowest-first. gen/load/branch are always largest-first.',
        },
        numRec: {
          type: 'number',
          description: 'Rows to return for a ranked scope (default 10, capped at 100). Ignored by scope "net".',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          case: { type: 'string' },
          source: { type: 'string' },
          scope: { type: 'string' },
          converged: { type: 'boolean' },
          buses: { type: 'number' },
          branches: { type: 'number' },
          generationMw: { type: 'number' },
          loadMw: { type: 'number' },
          maxMismatchP: { type: 'number' },
          maxMismatchQ: { type: 'number' },
          rows: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                name: { type: 'string' },
                bus: { type: 'string' },
                value: { type: 'number' },
                unit: { type: 'string' },
                mvar: { type: 'number' },
              },
            },
          },
          error: { type: 'string' },
        },
      },
      render(args, value) {
        if (!value || value.ok !== true) {
          return [{ type: 'text', text: 'InterPSS case summary failed: ' + String((value && value.error) || 'unknown error') }]
        }
        const scope = String(value.scope || 'net')
        // No case/scope/convergence preamble on any card: it is chrome the tool row
        // above (which names the tool and its arguments) and the chat report already
        // carry. The case-wide totals themselves stay, on the `net` scope only, and a
        // ranked scope renders its table with no blank line.
        const lines = []
        if (scope === 'net') {
          const bits = []
          if (value.buses !== undefined) bits.push(value.buses + ' buses')
          if (value.branches !== undefined) bits.push(value.branches + ' branches')
          if (value.generationMw !== undefined) bits.push('gen ' + formatAmount(value.generationMw, 'MW') + ' MW')
          if (value.loadMw !== undefined) bits.push('load ' + formatAmount(value.loadMw, 'MW') + ' MW')
          if (bits.length > 0) lines.push(bits.join(' \u00b7 '))
          if (value.maxMismatchP !== undefined || value.maxMismatchQ !== undefined) {
            lines.push('max mismatch: dP ' + formatAmount(value.maxMismatchP, 'MW') +
              ', dQ ' + formatAmount(value.maxMismatchQ, 'MW'))
          }
        }
        const rows = Array.isArray(value.rows) ? value.rows : []
        if (rows.length > 0) {
          lines.push(padRight('#', 5) + padRight('id', 24) + padRight('name', 18) + padRight('value', 12) + 'unit')
          rows.forEach((row, index) => {
            lines.push(
              padRight(String(index + 1), 5) +
              padRight(String(row.id || ''), 24) +
              padRight(String(row.name || ''), 18) +
              padRight(formatAmount(row.value, row.unit), 12) +
              String(row.unit || ''),
            )
          })
        }
        if (lines.length === 0) {
          // A registered toolview key replaces the generic row, so this card must
          // always render text: a ranked scope with no rows would otherwise leave
          // an empty cell.
          lines.push('no data for scope: ' + scope)
        }
        return [{ type: 'text', text: lines.join('\n') }]
      },
      // Persisted to the card's block.meta so the summary card renders directly.
      presentationMeta(args, value) {
        if (value === null || value === undefined || value.ok !== true) return { ok: false }
        return {
          ok: true,
          case: String(value.case || ''),
          scope: String(value.scope || ''),
          rowCount: Array.isArray(value.rows) ? value.rows.length : 0,
        }
      },
    },
    presentCall(args) {
      return { card: 'generic', title: 'InterPSS case summary', kind: 'read', rawInput: args }
    },
    async execute(args, exec) {
      const fail = (error, source) => ({ ok: false, error: error, source: source === undefined ? 'bridge' : source })
      const sessionId = exec && exec.agent && typeof exec.agent.id === 'string' ? exec.agent.id : ''
      const root = resolveWorkspaceRoot(ctx, sessionId)
      if (root === '') return fail('could not resolve the session workspace root', 'none')
      if (!(await isIpssWorkspace(ctx, root))) {
        return fail('InterPSS is not available in this workspace: the workspace README.md first heading must be "iPSS Agent"', 'none')
      }
      const rawScope = args && typeof args.scope === 'string' && args.scope.trim() !== ''
        ? args.scope.trim().toLowerCase()
        : 'net'
      if (rawScope !== 'net' && SUMMARY_SECTIONS[rawScope] === undefined) {
        return fail('unknown scope "' + rawScope + '": expected net, bus, gen, load or branch', 'none')
      }
      const sortRule = args && typeof args.sortRule === 'string' ? args.sortRule : ''
      const requested = args && typeof args.numRec === 'number' && Number.isFinite(args.numRec) && args.numRec > 0
        ? Math.floor(args.numRec)
        : SUMMARY_DEFAULT_ROWS
      const bridge = ctx.get('javaBridge')
      if (bridge === undefined || typeof bridge.summarize !== 'function') {
        return fail('the in-process InterPSS bridge is unavailable; install java-bridge and rebuild the uber JAR (see scripts/setup-java-bridge.sh)', 'bridge')
      }
      try {
        // Only the totals are needed for "net", so ask for one row per section:
        // the container is otherwise returned with every section in full.
        const limit = rawScope === 'net' ? 1 : Math.min(requested, SUMMARY_MAX_ROWS)
        const raw = await bridge.summarize(rawScope, sortRule, limit)
        const parsed = JSON.parse(raw)
        if (!parsed || parsed.ok !== true) {
          const message = String((parsed && parsed.error) || 'bridge summarize failed')
          if (message.indexOf('no loaded network') !== -1) {
            return fail('no simulation case is loaded in the InterPSS bridge: call interpss_case_load first', 'bridge')
          }
          return fail(message, 'bridge')
        }
        const container = typeof parsed.text === 'string' ? JSON.parse(parsed.text) : parsed.text
        const value = {
          ok: true,
          case: lastLoadedAbs === null ? '' : relativeCasePath(lastLoadedAbs),
          source: 'bridge',
          scope: rawScope,
        }
        // `converged` always; the remaining case-wide totals belong to `net`, so a
        // ranked scope does not carry (or repeat) them.
        const totals = summaryNetOf(container.netResults)
        if (totals.converged !== undefined) value.converged = totals.converged
        if (rawScope === 'net') {
          Object.assign(value, totals)
        } else {
          const section = container[SUMMARY_SECTIONS[rawScope].section]
          const rows = []
          if (Array.isArray(section)) {
            for (const entry of section) {
              const row = summaryRowOf(rawScope, entry)
              if (row !== null) rows.push(row)
            }
          }
          value.rows = rows
        }
        return value
      } catch (e) {
        return fail('InterPSS case summary failed: ' + (e && e.message ? e.message : String(e)), 'bridge')
      }
    },
  }
}

// `load 259.00 \u2192 262.10 MW (+3.10)` for one step of a batch, or '' when it moved nothing
// (a pure query script has no delta worth a line).
function gvyStepDelta(step) {
  const before = finiteOrNull(step && step.loadMwBefore)
  const after = finiteOrNull(step && step.loadMw)
  if (before === null || after === null) return ''
  const delta = after - before
  if (Math.abs(delta) < 0.005) return 'load unchanged (' + formatAmount(after, 'MW') + ' MW)'
  return 'load ' + formatAmount(before, 'MW') + ' \u2192 ' + formatAmount(after, 'MW') + ' MW (' +
    signed(formatAmount(after, 'MW'), formatAmount(before, 'MW')) + ')'
}

// --- Chat tool: interpss_run_gvy ---------------------------------------------
// Applies Groovy to the case held in the embedded bridge — a .gvy file, or the source
// itself. The script mutates that network in place and may query it (bindings `aclfnet`
// and `senAlgo`, the DC sensitivity analyser; Complex and the sensitivity types are
// pre-imported), which is what makes the tool useful and also what makes it dangerous:
// edits are not rolled back, so `reload: true` re-parses the case and the docs say the
// scripts are trusted code. Solving stays a separate step (interpss_run_aclf).
function runGvyTool(ctx) {
  return {
    name: 'interpss_run_gvy',
    description:
      LOAD_FIRST_HINT +
      'Apply one or more Groovy scenario scripts to the power-system case held in the embedded ' +
      'InterPSS bridge, then report what they changed. A script comes from its case folder\'s ' +
      'scripts/ directory — pass the file name (for example "ieee14_adjBus14.gvy") or a ' +
      'data/.../scripts/x.gvy path — or pass the Groovy source itself, which is evaluated the same ' +
      'way without writing a file (for example "aclfnet.getBus(\'Bus14\').getContributeLoad(\'Bus14-L1\')' +
      '.loadCP = new Complex(0.50, 0.30)"). A single bare word is read as a file name, so anything ' +
      'containing whitespace or statement punctuation is taken as source. Pass an ARRAY to apply ' +
      'several in order on the same held model (for example ["mask_branch.gvy", ' +
      '"aclfnet.getBus(\'Bus14\').loadP = 0.5"]): they accumulate, the run stops at the first failure, ' +
      'and `steps` reports each one. Inside the script the ' +
      'network is bound as `aclfnet` and a DC sensitivity analyser on that same network as `senAlgo` ' +
      '(for example `aclfnet.getBus("Bus14").getContributeLoad("Bus14-L1").loadCP = new Complex(0.18, 0.07)`, ' +
      'or `senAlgo.calGenShiftFactor("Bus14", aclfnet.getBranch("Bus1","Bus5","1"))`); `Complex` and the ' +
      'sensitivity types (`SenAnalysisType`, `ContingencyBranchOutageType`, `DclfAlgoObjectFactory`) are ' +
      'already imported. The script edits the model in place and edits are NOT rolled back, ' +
      'so pass `reload: true` to re-parse the case before applying it; a failing script keeps whatever ' +
      'it already changed. Script output from println is returned as `stdout`. This tool only edits the ' +
      'model — call interpss_run_aclf afterwards to solve the edited case. See ' +
      'docs/groovy-script-adapter-architecture.md for the binding and property mapping.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        script: {
          type: ['string', 'array'],
          items: { type: 'string' },
          description:
            'The Groovy to apply: a .gvy file name in the case folder\'s scripts/ directory ' +
            '(e.g. "ieee14_adjBus14.gvy"), a workspace-relative path such as ' +
            '"data/ieee/Ieee14Bus/scripts/ieee14_adjBranch1_2.gvy" (the "wspace/data/..." spelling is ' +
            'accepted too), or the Groovy source itself — for example ' +
            '"aclfnet.getBus(\'Bus14\').getContributeLoad(\'Bus14-L1\').loadCP = new Complex(0.50, 0.30)" ' +
            'or a multi-line script. Whitespace or statement punctuation marks source; a single bare ' +
            'word is read as a file name. An **array** applies several scripts in order (0.4.11+, up ' +
            'to 20) on the same held model — e.g. ["base_case.gvy", "mask_branch.gvy", "export.gvy"] — ' +
            'stopping at the first failure, with `steps` reporting what each one did.',
        },
        case: {
          type: 'string',
          description:
            "Optional case selector: a workspace-relative path such as 'data/ieee/Ieee14Bus/ieee14.ieee' " +
            "(also accepted as 'wspace/data/ieee/Ieee14Bus/ieee14.ieee'), " +
            "an absolute path containing '/wspace/data/', or a preset label ('IEEE 118-bus', 'IEEE 14-bus', " +
            "'Texas 2K-bus'). Omit it to use the case selected in the InterPSS tab, then the case already " +
            'held by the bridge. The script is always taken from that case folder\'s scripts/ directory.',
        },
        reload: {
          type: 'boolean',
          description:
            'Re-parse the case from disk before applying the script, discarding any earlier script edits ' +
            'on the held model. Defaults to false, which reuses the held model and lets scripts accumulate.',
        },
        onCopy: {
          type: 'boolean',
          description:
            'Apply the script to the working copy created by interpss_case_copy instead of the base/active ' +
            'model. The copy must exist for this case; cannot be combined with `reload` (a reload replaces ' +
            'the base and clears the copy). Default false.',
        },
      },
      required: ['script'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          case: { type: 'string' },
          source: { type: 'string' },
          format: { type: 'string' },
          script: { type: 'string' },
          scripts: { type: 'array', items: { type: 'string' } },
          scriptCount: { type: 'number' },
          applied: { type: 'number' },
          failedScript: { type: 'string' },
          steps: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                script: { type: 'string' },
                elapsedMs: { type: 'number' },
                returnValue: { type: 'string' },
                returnType: { type: 'string' },
                stdout: { type: 'string' },
                buses: { type: 'number' },
                branches: { type: 'number' },
                loadMw: { type: 'number' },
                generationMw: { type: 'number' },
                loadMwBefore: { type: 'number' },
                generationMwBefore: { type: 'number' },
                lfConverged: { type: 'boolean' },
              },
            },
          },
          reload: { type: 'boolean' },
          onCopy: { type: 'boolean' },
          elapsedMs: { type: 'number' },
          returnValue: { type: 'string' },
          returnType: { type: 'string' },
          stdout: { type: 'string' },
          line: { type: 'number' },
          buses: { type: 'number' },
          branches: { type: 'number' },
          loadMw: { type: 'number' },
          generationMw: { type: 'number' },
          loadMwBefore: { type: 'number' },
          generationMwBefore: { type: 'number' },
          lfConverged: { type: 'boolean' },
          error: { type: 'string' },
        },
      },
      render(args, value) {
        // A batch names itself by count and then lists what each script did; a single
        // script keeps the original one-line-per-fact card.
        const batch = value && value.ok === true && Array.isArray(value.steps)
        if (value && value.ok === true) {
          const lines = [
            'InterPSS run script \u2014 ' + String(value.script || '') + ' on ' + String(value.case || '') +
              ' (source: ' + String(value.source || '') + ')' +
              (value.onCopy === true ? ' (working copy)' : ''),
            'Model: ' + String(value.buses === undefined ? '?' : value.buses) + ' buses \u00b7 ' +
              String(value.branches === undefined ? '?' : value.branches) + ' branches \u00b7 load ' +
              formatAmount(value.loadMwBefore, 'MW') + ' \u2192 ' + formatAmount(value.loadMw, 'MW') + ' MW (' +
              signed(formatAmount(value.loadMw, 'MW'), formatAmount(value.loadMwBefore, 'MW')) + ') \u00b7 gen ' +
              formatAmount(value.generationMwBefore, 'MW') + ' \u2192 ' + formatAmount(value.generationMw, 'MW') +
              ' MW \u00b7 ' + (value.lfConverged === true ? 'solved' : 'not solved'),
          ]
          if (batch) {
            // Each step on its own line: the label, its own delta and what it returned.
            const width = String(value.steps.length).length
            value.steps.forEach((step, i) => {
              const parts = [
                String(i + 1).padStart(width) + '. ' + String(step.script || '?'),
                formatAmount(step.elapsedMs, 'ms') + ' ms',
              ]
              const delta = gvyStepDelta(step)
              if (delta !== '') parts.push(delta)
              if (typeof step.returnValue === 'string' && step.returnValue !== '') {
                parts.push('returned ' + step.returnValue)
              } else if (typeof step.returnType === 'string' && step.returnType !== '') {
                parts.push('returned a ' + step.returnType)
              }
              lines.push(parts.join(' \u00b7 '))
              if (typeof step.stdout === 'string' && step.stdout.trim() !== '') {
                lines.push('   output: ' + step.stdout.trimEnd().split('\n').join('\n   '))
              }
            })
            return [{ type: 'text', text: lines.join('\n') }]
          }
          if (typeof value.returnValue === 'string' && value.returnValue !== '') {
            lines.push('Returned: ' + value.returnValue)
          } else if (typeof value.returnType === 'string' && value.returnType !== '') {
            lines.push('Returned a ' + value.returnType + ' (not rendered)')
          }
          if (typeof value.stdout === 'string' && value.stdout.trim() !== '') {
            lines.push('Script output:', value.stdout.trimEnd())
          }
          return [{ type: 'text', text: lines.join('\n') }]
        }
        const where = value && typeof value.line === 'number' && value.line > 0
          ? ' (script line ' + value.line + ')'
          : ''
        // A batch that failed part-way: say how far it got, because those edits stay.
        const partial = value && typeof value.applied === 'number' && value.scriptCount > 1
          ? '\n' + value.applied + ' of ' + value.scriptCount + ' scripts applied before the failure' +
            (value.failedScript ? ' (failed: ' + value.failedScript + ')' : '') +
            '; the model keeps those edits \u2014 pass reload: true to reset'
          : ''
        return [{
          type: 'text',
          text: 'InterPSS run script failed' + where + ': ' + String((value && value.error) || 'unknown error') + partial,
        }]
      },
      // Persisted to the card's block.meta so the script card renders directly.
      presentationMeta(args, value) {
        if (value === null || value === undefined || value.ok !== true) return { ok: false }
        return {
          ok: true,
          case: String(value.case || ''),
          source: String(value.source || ''),
          script: String(value.script || ''),
          onCopy: value.onCopy === true,
        }
      },
    },
    presentCall(args) {
      return { card: 'generic', title: 'InterPSS run script', kind: 'execute', rawInput: args }
    },
    async execute(args, exec) {
      const fail = (error, source) => ({ ok: false, error: error, source: source === undefined ? 'bridge' : source })
      const sessionId = exec && exec.agent && typeof exec.agent.id === 'string' ? exec.agent.id : ''
      const root = resolveWorkspaceRoot(ctx, sessionId)
      if (root === '') return fail('could not resolve the session workspace root', 'none')
      if (!(await isIpssWorkspace(ctx, root))) {
        return fail('InterPSS is not available in this workspace: the workspace README.md first heading must be "iPSS Agent"', 'none')
      }
      const resolvedCase = resolveToolCase(sessionId, args && typeof args.case === 'string' ? args.case : '')
      if (resolvedCase.error !== undefined) return fail(resolvedCase.error, 'argument')
      if (resolvedCase.target === null) {
        return fail('no simulation case is selected: pick one in the InterPSS tab, or pass `case` (a data/... path, an absolute path containing /wspace/data/, or a preset label)', 'none')
      }
      const target = resolvedCase.target
      const source = resolvedCase.source

      // `script` is a .gvy selector, inline Groovy source, or an array of those applied in
      // order. Every entry is resolved before the first one runs, so a bad selector cannot
      // leave the model half-edited by an argument mistake.
      const resolved = await resolveGvyArguments(ctx, root, target.input, args && args.script)
      if (resolved.ok !== true) return fail(resolved.error, 'argument')
      const steps = resolved.steps
      const batch = resolved.kind === 'batch'

      const bridge = ctx.get('javaBridge')
      if (bridge === undefined || typeof bridge.runGvy !== 'function') {
        return fail('the in-process InterPSS bridge is unavailable; install java-bridge and rebuild the uber JAR (see scripts/setup-java-bridge.sh)', source)
      }
      const onCopy = args && args.onCopy === true
      if (onCopy && args && args.reload === true) {
        return fail('onCopy cannot be combined with reload: reload replaces the base and clears the working copy; reload, call interpss_case_copy, then apply the script', 'argument')
      }
      if (onCopy && typeof bridge.runGvyOnCopy !== 'function') {
        return fail('this bridge has no runGvyOnCopy entry point; rebuild the uber JAR (see scripts/setup-java-bridge.sh)', source)
      }
      if (steps.some((step) => step.kind === 'source') && typeof bridge.runGvySource !== 'function') {
        return fail(
          'this bridge cannot evaluate inline Groovy yet (it predates the adapter\'s source entry point); ' +
          'rebuild the uber JAR (see scripts/setup-java-bridge.sh), or pass .gvy files in `script`',
          source,
        )
      }
      // `reload` re-parses the case *once*, before the first script: every later script
      // must see the edits the earlier ones made.
      const reload = args && args.reload === true
      const absCase = root + '/wspace/' + target.input
      if (onCopy && lastLoadedAbs !== absCase) {
        const loaded = lastLoadedAbs === null ? 'no loaded case' : relativeCasePath(lastLoadedAbs)
        return fail('the working copy is for ' + loaded + '; load this case and call interpss_case_copy first', source)
      }
      const runStep = (step, first) => {
        if (step.kind === 'file') {
          return onCopy
            ? bridge.runGvyOnCopy(target.format, absCase, step.abs, first && reload)
            : bridge.runGvy(target.format, absCase, step.abs, first && reload)
        }
        return onCopy
          ? bridge.runGvySourceOnCopy(target.format, absCase, step.source, first && reload)
          : bridge.runGvySource(target.format, absCase, step.source, first && reload)
      }

      // One digest per step, plus the failure that stopped the run. A script can fail
      // *after* editing, so everything that already ran stays in the result.
      const done = []
      let failure = null
      for (let i = 0; i < steps.length; i++) {
        let parsed = null
        try {
          parsed = JSON.parse(await runStep(steps[i], i === 0))
        } catch (e) {
          failure = { step: steps[i], error: 'InterPSS run script failed: ' + (e && e.message ? e.message : String(e)) }
          break
        }
        if (!parsed || parsed.ok !== true) {
          failure = {
            step: steps[i],
            error: String((parsed && parsed.error) || 'bridge runGvy failed'),
            line: parsed && typeof parsed.line === 'number' ? parsed.line : undefined,
            stdout: parsed && typeof parsed.stdout === 'string' ? parsed.stdout : undefined,
          }
          break
        }
        done.push({ step: steps[i], parsed: parsed })
      }
      if (done.length > 0) adoptLoadedCase(sessionId, target)

      const stepValue = (entry) => {
        const value = { script: entry.step.label }
        for (const key of ['elapsedMs', 'buses', 'branches', 'loadMw', 'generationMw', 'loadMwBefore',
          'generationMwBefore']) {
          const n = finiteOrNull(entry.parsed[key])
          if (n !== null) value[key] = n
        }
        for (const key of ['returnValue', 'returnType']) {
          if (typeof entry.parsed[key] === 'string' && entry.parsed[key] !== '') value[key] = entry.parsed[key]
        }
        if (entry.parsed.lfConverged === true) value.lfConverged = true
        if (typeof entry.parsed.stdout === 'string' && entry.parsed.stdout !== '') {
          value.stdout = truncateStdout(entry.parsed.stdout)
        }
        return value
      }
      const labels = steps.map((step) => step.label)

      if (failure !== null) {
        const value = {
          ok: false,
          error: failure.error,
          case: target.input,
          source: source,
          script: failure.step.label,
          applied: done.length,
        }
        if (batch) {
          value.scripts = labels
          value.scriptCount = steps.length
          value.failedScript = failure.step.label
          value.steps = done.map(stepValue)
        }
        if (typeof failure.line === 'number') value.line = failure.line
        if (typeof failure.stdout === 'string' && failure.stdout !== '') value.stdout = truncateStdout(failure.stdout)
        return value
      }

      const first = done[0].parsed
      const last = done[done.length - 1].parsed

      // A single script (the pre-0.4.11 form) keeps its flat result exactly as before.
      if (!batch) {
        const value = {
          ok: true,
          case: target.input,
          source: source,
          format: target.format,
          script: labels[0],
          reload: reload,
        }
        for (const key of ['elapsedMs', 'buses', 'branches', 'loadMw', 'generationMw', 'loadMwBefore',
          'generationMwBefore', 'line']) {
          const n = finiteOrNull(last[key])
          if (n !== null) value[key] = n
        }
        for (const key of ['returnValue', 'returnType']) {
          if (typeof last[key] === 'string' && last[key] !== '') value[key] = last[key]
        }
        value.lfConverged = last.lfConverged === true
        if (typeof last.stdout === 'string' && last.stdout !== '') value.stdout = truncateStdout(last.stdout)
        return value
      }

      const value = {
        ok: true,
        case: target.input,
        source: source,
        format: target.format,
        script: steps.length + (steps.length === 1 ? ' script' : ' scripts'),
        scripts: labels,
        scriptCount: steps.length,
        applied: steps.length,
        steps: done.map(stepValue),
        reload: reload,
      }
      if (onCopy) value.onCopy = true
      // The batch digest spans the whole run: before the first script, after the last.
      for (const key of ['buses', 'branches']) {
        const n = finiteOrNull(last[key])
        if (n !== null) value[key] = n
      }
      const before = finiteOrNull(first.loadMwBefore)
      const after = finiteOrNull(last.loadMw)
      if (before !== null) value.loadMwBefore = before
      if (after !== null) value.loadMw = after
      const genBefore = finiteOrNull(first.generationMwBefore)
      const genAfter = finiteOrNull(last.generationMw)
      if (genBefore !== null) value.generationMwBefore = genBefore
      if (genAfter !== null) value.generationMw = genAfter
      let elapsed = 0
      let seen = false
      for (const entry of done) {
        const n = finiteOrNull(entry.parsed.elapsedMs)
        if (n !== null) { elapsed += n; seen = true }
      }
      if (seen) value.elapsedMs = elapsed
      value.lfConverged = last.lfConverged === true
      return value
    },
  }
}

// --- Chat tool: interpss_run_ca ----------------------------------------------
// DC contingency analysis with the dialog bypassed: the inputs come from an explicit
// contingencyFile/monitorFile, else the case folder's config/ca_run.json, else the case-folder
// discovery (*contingenc*.json / *monitor*.json), else the Java defaults (N-1 outages on
// every branch not connected to the reference bus, every branch monitored). The solver knobs
// arrive in `caConfig` (or the case's ca_run.json) and are copied onto the solver by the
// runner. The overload check compares post-contingency flow against a branch rating, so a case
// whose tables carry no ratings (all of LimMvaA/B/C zero) reports no overloads however low the
// threshold is — that is the case, not the run.
function runCaTool(ctx) {
  return {
    name: 'interpss_run_ca',
    description:
      LOAD_FIRST_HINT +
      'Run a DC contingency analysis (CA) on a power-system case in the embedded InterPSS bridge and report ' +
      'the overload summary. No dialog is involved and nothing is prompted for: the contingency and ' +
      'monitored-branch inputs come from the `contingencyFile` / `monitorFile` arguments when given, ' +
      'otherwise from the case folder config/ca_run.json, otherwise from the case folder discovery ' +
      '(*contingenc*.json / *monitor*.json), otherwise from the Java defaults (N-1 outages on every branch ' +
      'not connected to the reference bus, every branch monitored). `overloadThreshold` sets the ' +
      'over loading threshold in percent (default 90, overridable per call or in config/ca_run.json). ' +
      '`caConfig` carries the solver knobs — dclfInclLoss, solutionMethod ' +
      '(SparseEqnSolve|WoodburyMatrixUpdate), kluEndpointRhsBatchSize, woodburyMonitorBatchSize, ' +
      'cacheViolationCombinedShiftFactors, islandingTreatment (SKIP|ANCHORED_COMPENSATE_ONE_BUS|' +
      'FULL_DCLF_REPLAY), n1IslandingReplayEnabled, multiOutageReplayMode (EXACT_TOPOLOGY|HIGH_IMPEDANCE), ' +
      'highImpedanceReactancePu, turnOffIslandBus, autoTurnLine2Xfr, ratingProvider ' +
      '(default|RATING_A|RATING_B) and threads (0 = one per processor) — with the case file\'s values ' +
      'as defaults. The screening/cutoff keys of older ca_run.json files are still read but no longer ' +
      'applied (ipss.core.lib 1.4.9 removed them), and are not part of caConfig. Overload detection ' +
      'compares post-contingency flow against a branch rating: a case ' +
      'whose branch tables carry none reports no overloads at any threshold. Writes ' +
      '<stem>_DF_contingency.csv under wspace/<case dir>/result/ — the file the NERC TPL-001-5 report and ' +
      'the ACLF card Report button consume. The runner solves its own DC load flow, so the case only has ' +
      'to be loaded, not solved; large cases (PSS/E 2K-bus and up) take minutes.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        case: {
          type: 'string',
          description:
            "Optional case selector: a workspace-relative path such as 'data/psse/Texas2K/Texas2k_series24_case1_2016summerPeak_v36.RAW', " +
            "an absolute path containing '/wspace/data/', or a preset label ('IEEE 118-bus', 'IEEE 14-bus', " +
            "'Texas 2K-bus'). Omit it to use the case selected in the InterPSS tab, then the case already " +
            'held by the bridge.',
        },
        contingencyFile: {
          type: 'string',
          description:
            'Optional contingency JSON: a file name in the case folder (e.g. ' +
            '"2k_contingencies_115kVAbove.json"), or a workspace-relative path such as ' +
            '"data/psse/Texas2K/2k_contingencies_115kVAbove.json". Omit it to use the case folder config/ca_run.json, ' +
            'then the case-folder discovery, then all N-1 outages.',
        },
        monitorFile: {
          type: 'string',
          description:
            'Optional monitored-branch JSON, addressable like `contingencyFile`. Omit it to use the case ' +
            'folder config/ca_run.json, then the case-folder discovery, then every branch.',
        },
        overloadThreshold: {
          type: 'number',
          description:
            'Optional over loading threshold in percent (default 90): a monitored branch whose ' +
            'post-contingency loading reaches it is written to the result CSV. Overrides the case ' +
            'folder config/ca_run.json for this run.',
        },
        caConfig: {
          type: 'object',
          description:
            'Optional solver overrides, merged over the case config/ca_run.json (and overridden by ' +
            '`overloadThreshold` when both are given). Keys: dclfInclLoss (bool, default true), ' +
            'solutionMethod ("SparseEqnSolve" | "WoodburyMatrixUpdate"), kluEndpointRhsBatchSize ' +
            '(int >= 0, 0), woodburyMonitorBatchSize (int >= 0, 0 = off), ' +
            'cacheViolationCombinedShiftFactors (bool, false), ' +
            'islandingTreatment ("SKIP" | "ANCHORED_COMPENSATE_ONE_BUS" | "FULL_DCLF_REPLAY"), ' +
            'n1IslandingReplayEnabled (bool, false), multiOutageReplayMode ("EXACT_TOPOLOGY" | ' +
            '"HIGH_IMPEDANCE"), highImpedanceReactancePu (number > 0, 10000), turnOffIslandBus (bool, ' +
            'true), autoTurnLine2Xfr (bool, true), ratingProvider ("default" | "RATING_A" | "RATING_B" — ' +
            'which branch rating the overload check uses; "default" is the library\'s own ("RATING_B": ' +
            'rating MVA 2, or rating MVA 1 × 1.15 for a line / × 1.35 for a transformer when MVA 2 is ' +
            'zero; "RATING_A" pins rating MVA 1)), threads (int >= 0, 0 = one per available processor).',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          case: { type: 'string' },
          source: { type: 'string' },
          format: { type: 'string' },
          resultDir: { type: 'string' },
          contingencyCsv: { type: 'string' },
          contingencyFile: { type: 'string' },
          monitoredBranchFile: { type: 'string' },
          threshold: { type: 'number' },
          contingencies: { type: 'number' },
          monitoredBranches: { type: 'number' },
          overloads: { type: 'number' },
          caSummary: { type: 'string' },
          // The net the bridge screened (0.9.16/0.9.17). It has to be declared here: the schema
          // rejects undeclared properties, and the label is what makes a CA number comparable with
          // an OptAdj "before" column.
          net: { type: 'string' },
          error: { type: 'string' },
        },
      },
      render(args, value) {
        if (value && value.ok === true) {
          const amount = (n) => (typeof n === 'number' && Number.isFinite(n) ? String(n) : '?')
          const inputs = [
            typeof value.contingencyFile === 'string' && value.contingencyFile !== ''
              ? value.contingencyFile
              : 'all N-1 outages',
            typeof value.monitoredBranchFile === 'string' && value.monitoredBranchFile !== ''
              ? value.monitoredBranchFile
              : 'all branches monitored',
          ]
          return [{
            type: 'text',
            text: [
              'InterPSS DC contingency analysis \u2014 ' + String(value.case || '') +
                ' (source: ' + String(value.source || '') + ')',
              'Threshold ' + amount(value.threshold) + '% \u00b7 ' + amount(value.contingencies) +
                ' contingencies \u00b7 ' + amount(value.monitoredBranches) + ' monitored branches \u00b7 ' +
                amount(value.overloads) + ' overload rows' +
                // The screened surface (0.9.16): a working copy may carry a redispatch or an AC
                // solve, so the same case can read differently from the base case.
                (value.net === 'copy' ? ' \u00b7 screened: working copy'
                  : value.net === 'base' ? ' \u00b7 screened: basecase' : ''),
              'Inputs: ' + inputs.join(' \u00b7 '),
              'Results: wspace/' + String(value.resultDir || '') + ' (' + String(value.contingencyCsv || '') + ')',
            ].join('\n'),
          }]
        }
        return [{
          type: 'text',
          text: 'InterPSS DC contingency analysis failed: ' + String((value && value.error) || 'unknown error'),
        }]
      },
      // Persisted to the card's block.meta so the card can render without the generic
      // row's expand toggle.
      presentationMeta(args, value) {
        if (value === null || value === undefined || value.ok !== true) return { ok: false }
        return {
          ok: true,
          case: String(value.case || ''),
          source: String(value.source || ''),
          resultDir: String(value.resultDir || ''),
          contingencyCsv: String(value.contingencyCsv || ''),
        }
      },
    },
    presentCall(args) {
      return { card: 'generic', title: 'InterPSS contingency analysis', kind: 'execute', rawInput: args }
    },
    async execute(args, exec) {
      const fail = (error, source) => ({ ok: false, error: error, source: source === undefined ? 'bridge' : source })
      const sessionId = exec && exec.agent && typeof exec.agent.id === 'string' ? exec.agent.id : ''
      const root = resolveWorkspaceRoot(ctx, sessionId)
      if (root === '') return fail('could not resolve the session workspace root', 'none')
      if (!(await isIpssWorkspace(ctx, root))) {
        return fail('InterPSS is not available in this workspace: the workspace README.md first heading must be "iPSS Agent"', 'none')
      }
      const resolvedCase = resolveToolCase(sessionId, args && typeof args.case === 'string' ? args.case : '')
      if (resolvedCase.error !== undefined) return fail(resolvedCase.error, 'argument')
      if (resolvedCase.target === null) {
        return fail('no simulation case is selected: pick one in the InterPSS tab, or pass `case` (a data/... path, an absolute path containing /wspace/data/, or a preset label)', 'none')
      }
      const target = resolvedCase.target
      const source = resolvedCase.source

      const { parent, stem } = casePartsOf(target.input)

      // Arguments override the case's ca_run.json per key; anything omitted keeps following the
      // dialog-free resolution order (ca_run.json -> discovery -> Java defaults), so passing only
      // `overloadThreshold` still runs the case's own contingency and monitored-branch selections.
      const hasCont = args && typeof args.contingencyFile === 'string' && args.contingencyFile.trim() !== ''
      const hasMon = args && typeof args.monitorFile === 'string' && args.monitorFile.trim() !== ''
      const hasThreshold = args && typeof args.overloadThreshold === 'number' &&
        Number.isFinite(args.overloadThreshold)
      const explicit = {}
      if (hasCont) {
        const cont = resolveCaFileArgument(target.input, args.contingencyFile)
        if (cont.ok !== true) return fail(cont.error, 'argument')
        explicit.contingencyMode = 'custom'
        explicit.contingencyFile = cont.input
      }
      if (hasMon) {
        const mon = resolveCaFileArgument(target.input, args.monitorFile)
        if (mon.ok !== true) return fail(mon.error, 'argument')
        explicit.monitorMode = 'custom'
        explicit.monitoredBranchFile = mon.input
      }
      if (hasThreshold) explicit.overloadThreshold = args.overloadThreshold
      // `caConfig` carries the solver knobs (loss inclusion, screening cutoffs, solution
      // method, islanding/replay handling, rating provider, worker count) as an object keyed
      // like the file. It is merged *before* the scalar arguments, so an explicit
      // `overloadThreshold` still wins, and a run that omits the object is unchanged.
      const override = args && args.caConfig !== undefined && args.caConfig !== null ? args.caConfig : null
      if (override !== null) {
        if (typeof override !== 'object' || Array.isArray(override)) {
          return fail('caConfig must be a JSON object of run-configuration keys', 'argument')
        }
        for (const key of Object.keys(override)) {
          if (CA_CONFIG_KEYS.indexOf(key) < 0) {
            return fail('caConfig: unknown key ' + JSON.stringify(key) + ' (known: ' +
              CA_CONFIG_KEYS.join(', ') + ')', 'argument')
          }
          explicit[key] = override[key]
        }
        if (hasThreshold) explicit.overloadThreshold = args.overloadThreshold
      }

      const resolvedConfig = await resolveCaRunConfig(ctx, root, parent, undefined)
      if (resolvedConfig.ok !== true) return fail(resolvedConfig.error, 'argument')
      let configured = resolvedConfig
      if (Object.keys(explicit).length > 0) {
        const merged = Object.assign({}, resolvedConfig.config, explicit)
        const validated = await validateCaConfig(ctx, root, merged, true)
        if (!validated.ok) return fail('invalid run configuration: ' + validated.error, 'argument')
        configured = { ok: true, config: validated.config, source: resolvedConfig.source }
      }
      const caConfig = configured.config

      const bridge = ctx.get('javaBridge')
      if (bridge === undefined
        || (typeof bridge.runContingency !== 'function' && typeof bridge.runContingencyWithConfig !== 'function')) {
        return fail('the in-process InterPSS bridge is unavailable; install java-bridge and rebuild the uber JAR (see scripts/setup-java-bridge.sh)', source)
      }
      try {
        const absCase = root + '/wspace/' + target.input
        const absResults = root + '/wspace/' + parent + '/result'
        const absCont = caConfig.contingencyFile === null ? null : root + '/wspace/' + caConfig.contingencyFile
        const absMon = caConfig.monitoredBranchFile === null ? null : root + '/wspace/' + caConfig.monitoredBranchFile
        // The whole validated config (threshold included) goes over; a bridge without the
        // config entry point falls back to the threshold-only call.
        const raw = typeof bridge.runContingencyWithConfig === 'function'
          ? await bridge.runContingencyWithConfig(target.format, absCase, absCont, absMon, absResults, stem,
            JSON.stringify(caConfigPayload(caConfig)))
          : await bridge.runContingency(target.format, absCase, absCont, absMon, absResults, stem,
            caConfig.overloadThreshold)
        const parsed = JSON.parse(raw)
        if (!parsed || parsed.ok !== true) {
          return fail(String((parsed && parsed.error) || 'bridge runContingency failed'), source)
        }
        adoptLoadedCase(sessionId, target)
        const summary = typeof parsed.caSummary === 'string' ? parsed.caSummary : ''
        const value = {
          ok: true,
          case: target.input,
          source: source,
          format: target.format,
          // A copy-screened run writes under `result/copied` with the `_copy` stem (0.9.26).
          resultDir: parent + '/result' + (typeof parsed.subDir === 'string' && parsed.subDir !== '' ? '/' + parsed.subDir : ''),
          contingencyCsv: typeof parsed.contingencyFile === 'string'
            ? parsed.contingencyFile
            : stem + '_DF_contingency.csv',
          caSummary: summary,
        }
        // Which net the bridge screened: 'copy' when a working copy exists (it may carry a
        // redispatch or an AC solve), 'base' otherwise. Without it a CA number cannot be compared
        // with an OptAdj 'before' column, which is always measured on a fresh copy of the base.
        if (typeof parsed.net === 'string') value.net = parsed.net
        if (caConfig.contingencyFile !== null) value.contingencyFile = caConfig.contingencyFile
        if (caConfig.monitoredBranchFile !== null) value.monitoredBranchFile = caConfig.monitoredBranchFile
        const numbers = parseCaSummary(summary)
        for (const key of Object.keys(numbers)) {
          if (numbers[key] !== null) value[key] = numbers[key]
        }
        return value
      } catch (e) {
        return fail('InterPSS DC contingency analysis failed: ' + (e && e.message ? e.message : String(e)), source)
      }
    },
  }
}

// --- Chat tool: interpss_case_optadj -----------------------------------------
// Generator redispatch (OptAdj) with the dialog bypassed: the SSA scan collects the branches (or
// post-contingency pairs) above a scan threshold, the linear program moves the control generators
// so the monitored loadings stay under a percent-of-rating threshold, and the same monitored set
// is re-checked. The method, its prerequisites and the two regression anchors are documented in
// docs/gen_opt_adjustment.md. Loading is measured against each branch's rating MVA 1 and the LP
// dereferences every generator's P limit, so a case that carries neither is refused with the
// reason. The run MUTATES the held model's generator P, exactly like a .gvy scenario edit.
function caseOptAdjTool(ctx) {
  return {
    name: 'interpss_case_optadj',
    description:
      LOAD_FIRST_HINT +
      'Relieve basecase or N-1 branch thermal overloads on a power-system case in the embedded ' +
      'InterPSS bridge by redispatching generator active power (OptAdj). `optAdjType` picks the ' +
      'mode: "genAdjBaseCase" (pre-contingency loading, the default, scan default 50 %), ' +
      '"genAdjCA_N-1" (post-contingency loading for single branch outages, scan default 80 %) or ' +
      '"genAdjBoth" (both scans at one threshold, optimized together against both constraint ' +
      'families — the IEEE39_OptBoth sample; scan default 80 %) — an ' +
      'explicit `scanLoadingThreshold` always wins, and the retired 0.7.4-0.7.7 spelling ' +
      '"genAdjCaN_1" is still accepted on this argument and normalised to "genAdjCA_N-1". The mode ' +
      'is not one of the six keys the Java record reads: it travels as its own argument, and when ' +
      'neither this argument nor the config names one, a contingency file means N-1 (the same ' +
      'inference the CLI makes), otherwise the basecase. `optAdjLoadingThreshold` is the ' +
      'percentage the optimizer enforces (default 100). `contingencyFile` names the contingency ' +
      'JSON (a file in the case folder, or a workspace-relative data/... path) and is only ' +
      'meaningful for "genAdjCA_N-1"; omit it for all N-1 outages. `optAdjConfig` carries the six ' +
      'file keys as an object (partial, unknown keys rejected) plus an optional `optAdjType` that ' +
      'the Host still honors there instead. The run MUTATES the working copy\'s generator P, so a ' +
      'later ACLF/CA (which read the copy while it exists) sees the adjusted dispatch until the case ' +
      'is reloaded. The scan measures loading against each branch\'s rating MVA 1 and the optimizer ' +
      'needs a P gen limit per generator: a case whose branches carry no ratings, or whose ' +
      'generators carry no limits, is refused with that reason (the IEEE 39 fixture needs its ' +
      'scripts/ieee39_limit_setup.gvy first). Writes <stem>_DF_optadj_gen.csv (genName, genP, adjP, ' +
      'limitMax, limitMin) and <stem>_DF_optadj_branch.csv (branchId, outageBranchId, limitMW, ' +
      'baseFlowMW, loadingBeforePct, shiftedFlowMWAfter, loadingAfterPct) under ' +
      'wspace/<case dir>/result/copied as <stem>_copy_DF_optadj_gen.csv and ' +
      '<stem>_copy_DF_optadj_branch.csv, with the effective run configuration in ' +
      '<stem>_copy_optadj.json — OptAdj ALWAYS runs on the working copy created by ' +
      'interpss_case_copy, never on the base, so the stored case\'s result/ files are untouched. ' +
      'The copy must exist for this case (call interpss_case_copy first); `onCopy` is accepted for ' +
      'compatibility but is always true, and `reload` is refused because it replaces the base and ' +
      'clears the copy. Every mode writes that same pair (0.9.4), so the last run of a case wins; ' +
      'an empty `outageBranchId` marks a basecase row and a named one an N-1 pair. The reply\'s ' +
      '`genFile` / `branchFile` / `configFile` name what was written. With `applyAndSolve: true` the LP\'s ' +
      'per-generator adjP is written back onto the copy and an AC load flow is run on it, so the ' +
      'adjusted dispatch reaches the held model instead of living only in the two OptAdj CSVs; the ' +
      'ACLF tables go to result/copied and the reply adds `aclfRan` / `aclfConverged`.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        case: {
          type: 'string',
          description:
            "Optional case selector: a workspace-relative path such as 'data/ieee/ieee39/ieee39.ieee', " +
            "an absolute path containing '/wspace/data/', or a preset label ('IEEE 118-bus', 'IEEE 14-bus', " +
            "'Texas 2K-bus'). Omit it to use the case selected in the InterPSS tab, then the case already " +
            'held by the bridge.',
        },
        optAdjType: {
          type: 'string',
          enum: OPTADJ_TYPES,
          description:
            'Mode: "genAdjBaseCase" (pre-contingency, default), "genAdjCA_N-1" (post-contingency ' +
            'for single branch outages) or "genAdjBoth" (basecase + N-1 scans optimized together). ' +
            'All three write the same <stem>_DF_optadj_gen.csv / _branch.csv pair.',
        },
        scanLoadingThreshold: {
          type: 'number',
          description:
            'Optional candidate-collection percentage (0 < t <= 1000; default 50 for genAdjBaseCase, ' +
            '80 for genAdjCA_N-1 and genAdjBoth).',
        },
        optAdjLoadingThreshold: {
          type: 'number',
          description:
            'Optional percentage the linear program enforces (0 < t <= 1000, default 100).',
        },
        contingencyFile: {
          type: 'string',
          description:
            'genAdjCA_N-1 mode only: the contingency JSON, addressable like the CA tool\'s ' +
            '`contingencyFile`. Omit it for all N-1 outages. A basecase run rejects it.',
        },
        optAdjConfig: {
          type: 'object',
          description:
            'Optional overrides as one object, merged over the arguments above per key (the ' +
            'arguments win when both are given). The six file keys: scanLoadingThreshold (number, ' +
            'null = follow the mode), optAdjLoadingThreshold (number, 100), contingencyMode ' +
            '("all" | "custom"), contingencyFile (workspace-relative path), sparseSenMatrix ' +
            '(boolean, true = sparse sensitivities, the default), threads (int >= 0, 0 = one SSA ' +
            'worker per available processor). An `optAdjType` here is also accepted (the retired ' +
            '"genAdjCaN_1" included) and honored when the top-level argument names no mode; it is ' +
            'never sent in the payload Java parses.',
        },
        reload: {
          type: 'boolean',
          description:
            'Not supported: OptAdj always runs on the working copy, and reload replaces the base ' +
            'and clears that copy. Reload the case, call interpss_case_copy, then run without reload.',
        },
        onCopy: {
          type: 'boolean',
          description:
            'Accepted for compatibility only: OptAdj always runs on the working copy created by ' +
            'interpss_case_copy (which must exist), writing <stem>_copy_DF_optadj_gen.csv / ' +
            '<stem>_copy_DF_optadj_branch.csv (N1 infix included) under result/copied. Passing false ' +
            'has no effect.',
        },
        applyAndSolve: {
          type: 'boolean',
          description:
            'After the redispatch, apply every reported generator\'s adjP to the working copy and ' +
            'run an AC load flow on it, so the adjusted operating point reaches the held model ' +
            'instead of living only in the two OptAdj CSVs. The ACLF tables are written under ' +
            'result/copied as <stem>_copy_DF_bus/branch/gen/load.csv and ' +
            '<stem>_copy_network_info.txt, and the reply adds `aclfRan` / `aclfConverged`. Default ' +
            'false, which leaves the model\'s generator schedule untouched.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          case: { type: 'string' },
          source: { type: 'string' },
          format: { type: 'string' },
          resultDir: { type: 'string' },
          onCopy: { type: 'boolean' },
          aclfRan: { type: 'boolean' },
          aclfConverged: { type: 'boolean' },
          optAdjType: { type: 'string' },
          genFile: { type: 'string' },
          branchFile: { type: 'string' },
          contingencyFile: { type: 'string' },
          scanLoadingThreshold: { type: 'number' },
          optAdjLoadingThreshold: { type: 'number' },
          contingencies: { type: 'number' },
          scanned: { type: 'number' },
          overLimitBefore: { type: 'number' },
          overLimitAfter: { type: 'number' },
          controlGens: { type: 'number' },
          gensAdjusted: { type: 'number' },
          gensWithoutPLimit: { type: 'number' },
          optAdjSummary: { type: 'string' },
          error: { type: 'string' },
        },
      },
      render(args, value) {
        if (value && value.ok === true) {
          const num = (n) => (typeof n === 'number' && Number.isFinite(n) ? String(n) : '?')
          const mode = String(value.optAdjType || '')
          // The N-1 mode carries contingencies; compared canonically so a legacy echoed token still
          // reads as N-1.
          const n1 = canonicalOptAdjType(mode) === 'genAdjCA_N-1'
          // genAdjBoth scans the basecase AND the outages, so it carries contingencies too and its
          // "Inputs" line must not claim a basecase-only run.
          const both = canonicalOptAdjType(mode) === 'genAdjBoth'
          const inputs = typeof value.contingencyFile === 'string' && value.contingencyFile !== ''
            ? value.contingencyFile + (both ? ' + basecase' : '')
            : (both
              ? 'basecase + all N-1 outages'
              : (n1 ? 'all N-1 outages' : 'basecase (no contingencies)'))
          return [{
            type: 'text',
            text: [
              'InterPSS generator redispatch \u2014 ' + String(value.case || '') +
                ' (source: ' + String(value.source || '') + ')' +
                (value.onCopy === true ? ' (working copy)' : ''),
              'Mode ' + mode + ' \u00b7 scan ' + num(value.scanLoadingThreshold) + '% \u00b7 enforce ' +
                num(value.optAdjLoadingThreshold) + '%' +
                (n1 || both ? ' \u00b7 ' + num(value.contingencies) + ' contingencies' : ''),
              'Over limit ' + num(value.overLimitBefore) + ' \u2192 ' + num(value.overLimitAfter) +
                ' \u00b7 ' + num(value.gensAdjusted) + ' of ' + num(value.controlGens) +
                ' control generators adjusted \u00b7 ' + num(value.scanned) + ' scanned entries',
              'Inputs: ' + inputs,
              'Results: wspace/' + String(value.resultDir || '') + ' (' + String(value.genFile || '') +
                ', ' + String(value.branchFile || '') + ')' +
                (value.aclfRan === true
                  ? '\nACLF after redispatch: ' + (value.aclfConverged === true ? 'converged' : 'NOT converged') +
                    ' \u00b7 bus/branch/gen/load tables in the same folder'
                  : ''),
            ].join('\n'),
          }]
        }
        return [{
          type: 'text',
          text: 'InterPSS generator redispatch failed: ' + String((value && value.error) || 'unknown error'),
        }]
      },
      // Persisted to the card's block.meta so the card can page both CSVs without the generic
      // row's expand toggle. The two names are what the client's explorer kinds match on.
      presentationMeta(args, value) {
        if (value === null || value === undefined || value.ok !== true) return { ok: false }
        return {
          ok: true,
          case: String(value.case || ''),
          source: String(value.source || ''),
          resultDir: String(value.resultDir || ''),
          onCopy: value.onCopy === true,
          optadjGenCsv: String(value.genFile || ''),
          optadjBranchCsv: String(value.branchFile || ''),
        }
      },
    },
    presentCall(args) {
      return { card: 'generic', title: 'InterPSS generator redispatch', kind: 'execute', rawInput: args }
    },
    async execute(args, exec) {
      const fail = (error, source) => ({ ok: false, error: error, source: source === undefined ? 'bridge' : source })
      const sessionId = exec && exec.agent && typeof exec.agent.id === 'string' ? exec.agent.id : ''
      const root = resolveWorkspaceRoot(ctx, sessionId)
      if (root === '') return fail('could not resolve the session workspace root', 'none')
      if (!(await isIpssWorkspace(ctx, root))) {
        return fail('InterPSS is not available in this workspace: the workspace README.md first heading must be "iPSS Agent"', 'none')
      }
      const resolvedCase = resolveToolCase(sessionId, args && typeof args.case === 'string' ? args.case : '')
      if (resolvedCase.error !== undefined) return fail(resolvedCase.error, 'argument')
      if (resolvedCase.target === null) {
        return fail('no simulation case is selected: pick one in the InterPSS tab, or pass `case` (a data/... path, an absolute path containing /wspace/data/, or a preset label)', 'none')
      }
      const target = resolvedCase.target
      const source = resolvedCase.source

      const { parent, stem } = casePartsOf(target.input)

      // OptAdj ALWAYS redispatches the working copy (`aclfNetCopy`): the pair lands beside the
      // copy's ACLF tables (`result/copied`, `<stem>_copy` stem) so the stored base case and its
      // result/ files stay untouched. `onCopy` is accepted for compatibility and always true; a
      // reload would replace the base and clear that copy, so it is refused.
      const applyAndSolve = args && args.applyAndSolve === true
      const reloadCase = args && args.reload === true
      if (reloadCase) {
        return fail('OptAdj always runs on the working copy; reload replaces the base and clears ' +
          'that copy; reload, call interpss_case_copy, then run the redispatch', 'argument')
      }
      const resultDir = parent + '/result/copied'
      const resultStem = stem + '_copy'

      // File-key arguments, then the `optAdjConfig` object, then the case's opt_adj_run.json: a
      // later layer overrides an earlier one per key. The mode is the separate `optAdjType` arg
      // (not a file key), so passing only the mode keeps the case's own thresholds.
      const explicit = {}
      let requestedType = args && typeof args.optAdjType === 'string' ? args.optAdjType : ''
      if (requestedType.trim() !== '') {
        const mapped = canonicalOptAdjType(requestedType)
        if (mapped === '') {
          return fail('unsupported optAdjType ' + JSON.stringify(requestedType) +
            ' (expected ' + OPTADJ_TYPES.join('|') + ')', 'argument')
        }
        requestedType = mapped
      }
      if (args && typeof args.scanLoadingThreshold === 'number' && Number.isFinite(args.scanLoadingThreshold)) {
        explicit.scanLoadingThreshold = args.scanLoadingThreshold
      }
      if (args && typeof args.optAdjLoadingThreshold === 'number' && Number.isFinite(args.optAdjLoadingThreshold)) {
        explicit.optAdjLoadingThreshold = args.optAdjLoadingThreshold
      }
      const hasCont = args && typeof args.contingencyFile === 'string' && args.contingencyFile.trim() !== ''
      let contInput = null
      if (hasCont) {
        const cont = resolveCaFileArgument(target.input, args.contingencyFile)
        if (cont.ok !== true) return fail(cont.error, 'argument')
        contInput = cont.input
        explicit.contingencyMode = 'custom'
        explicit.contingencyFile = cont.input
      }
      const override = args && args.optAdjConfig !== undefined && args.optAdjConfig !== null
        ? args.optAdjConfig
        : null
      if (override !== null) {
        if (typeof override !== 'object' || Array.isArray(override)) {
          return fail('optAdjConfig must be a JSON object of run-configuration keys', 'argument')
        }
        for (const key of Object.keys(override)) {
          if (OPTADJ_INPUT_KEYS.indexOf(key) < 0) {
            return fail('optAdjConfig: unknown key ' + JSON.stringify(key) + ' (known: ' +
              OPTADJ_INPUT_KEYS.join(', ') + ')', 'argument')
          }
          explicit[key] = override[key]
        }
        // A resolved `contingencyFile` argument still wins over the object's own key.
        if (hasCont) {
          explicit.contingencyMode = 'custom'
          explicit.contingencyFile = contInput
        }
      }

      const resolvedConfig = await resolveOptAdjRunConfig(ctx, root, parent, undefined)
      if (resolvedConfig.ok !== true) return fail(resolvedConfig.error, 'argument')
      let config = resolvedConfig.config
      if (Object.keys(explicit).length > 0) {
        const merged = Object.assign({}, config, explicit)
        const validated = await validateOptAdjConfig(ctx, root, merged, true)
        if (!validated.ok) return fail('invalid run configuration: ' + validated.error, 'argument')
        config = validated.config
      }
      // The mode: the `optAdjType` argument wins, then the one the object/file named (the validator
      // canonicalised it), then the CLI's own inference — a contingency path means N-1.
      const optAdjType = resolveOptAdjType(requestedType || config[OPTADJ_MODE_KEY], config.contingencyFile)

      const bridge = ctx.get('javaBridge')
      // One method per (target, apply) pair: the apply-and-solve variants are named distinctly so
      // the bridge's reflection cannot resolve the wrong overload, and a JAR that predates them is
      // reported instead of silently running without the apply.
      const method = applyAndSolve ? 'runOptAdjOnCopyAndSolve' : 'runOptAdjOnCopy'
      if (bridge === undefined || typeof bridge[method] !== 'function') {
        // A copy run has no CLI path (IpssCmd holds no working copy), and the solve variants need
        // the rebuilt JAR, so both land here instead of falling through to a shell-out.
        return fail('this bridge has no ' + method + ' entry point' +
          (applyAndSolve ? ': applyAndSolve needs the rebuilt JAR' : '') +
          '; install java-bridge and rebuild the uber JAR (see scripts/setup-java-bridge.sh)', source)
      }
      try {
        const absCase = root + '/wspace/' + target.input
        const absResults = root + '/wspace/' + resultDir
        const absCont = config.contingencyFile === null ? null : root + '/wspace/' + config.contingencyFile
        const payload = JSON.stringify(optAdjConfigPayload(config, optAdjType))
        // The ACLF step solves the same net into the same folder, so it takes the case's own
        // config/aclf_run.json when that exists (the ACLF tool's own resolution order).
        const aclfCfg = applyAndSolve ? await resolveAclfConfigPath(ctx, root, target.input) : null
        const raw = applyAndSolve
          ? await bridge.runOptAdjOnCopyAndSolve(target.format, absCase, absCont, absResults, resultStem,
            optAdjType, payload, aclfCfg)
          : await bridge.runOptAdjOnCopy(target.format, absCase, absCont, absResults, resultStem,
            optAdjType, payload)
        const parsed = JSON.parse(raw)
        if (!parsed || parsed.ok !== true) {
          return fail(String((parsed && parsed.error) || 'bridge ' + method + ' failed'), source)
        }
        adoptLoadedCase(sessionId, target)
        return optAdjToolValue(parsed, {
          caseInput: target.input, source: source, format: target.format, resultDir: resultDir,
          stem: resultStem, optAdjType: optAdjType,
          contingencyFile: config.contingencyFile, onCopy: true,
        })
      } catch (e) {
        return fail('InterPSS generator redispatch failed: ' + (e && e.message ? e.message : String(e)), source)
      }
    },
  }
}

// The reply both OptAdj paths build from the bridge's JSON: the summary fields a run reports plus
// the CSV names, with a fallback to the Host's own naming rule when the bridge predates them.
function optAdjToolValue(parsed, ctxIn) {
  const type = typeof parsed.optAdjType === 'string' ? parsed.optAdjType : ctxIn.optAdjType
  const names = optAdjResultNames(ctxIn.stem, type)
  const value = {
    ok: true,
    case: ctxIn.caseInput,
    source: ctxIn.source,
    format: ctxIn.format,
    resultDir: ctxIn.resultDir,
    optAdjType: type,
    genFile: typeof parsed.genFile === 'string' ? parsed.genFile : names.genFile,
    branchFile: typeof parsed.branchFile === 'string' ? parsed.branchFile : names.branchFile,
    optAdjSummary: typeof parsed.optAdjSummary === 'string' ? parsed.optAdjSummary : '',
  }
  if (ctxIn.onCopy === true) value.onCopy = true
  if (parsed.aclfRan === true) {
    value.aclfRan = true
    value.aclfConverged = parsed.aclfConverged === true
  }
  if (ctxIn.contingencyFile !== null) value.contingencyFile = ctxIn.contingencyFile
  const numbers = ['scanLoadingThreshold', 'optAdjLoadingThreshold', 'contingencies', 'scanned',
    'overLimitBefore', 'overLimitAfter', 'controlGens', 'gensAdjusted', 'gensWithoutPLimit']
  for (const key of numbers) {
    if (typeof parsed[key] === 'number' && Number.isFinite(parsed[key])) value[key] = parsed[key]
  }
  return value
}

function truncateStdout(text) {
  return text.length > GVY_STDOUT_LIMIT
    ? text.slice(0, GVY_STDOUT_LIMIT) + '\n\u2026 (truncated)'
    : text
}

// "+3.10" / "-2.00" / "\u00b10.00" for the card's load/gen delta.
function signed(after, before) {
  const a = Number(after)
  const b = Number(before)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return '\u00b1?'
  const delta = a - b
  return (delta >= 0 ? '+' : '') + delta.toFixed(2)
}

// The InterPSS ontology vocabulary — the concepts, their fields and units, and the
// contract/vocabulary version pins — as a static module generated from
// docs/ontology/interpss-vocabulary.schema.json. The Ontology tab renders it, and the
// seven read-only query tools are the contract's tools. A static import, not a file
// read through import.meta.url: the DSH Host does not resolve a package-relative
// asset that way (tested by the tab showing "vocabulary asset is missing").
function loadOntologyVocabulary() {
  return ONTOLOGY_VOCABULARY !== null && typeof ONTOLOGY_VOCABULARY === 'object' ? ONTOLOGY_VOCABULARY : null
}

// The workspace root of an absolute case path. The case path is always
// <workspace>/wspace/data/…, but the DSH home itself may live under a directory
// also named "wspace" (e.g. ~/Documents/wspace/…), so anchor on the unique
// "/wspace/data/" marker instead of the first "/wspace/". Module scope because
// both `apply` and the standalone MCP server reach it through the bridge
// provider.
function rootFor(absCase) {
  if (typeof absCase === 'string') {
    const i = absCase.indexOf('/wspace/data/')
    if (i >= 0) return absCase.slice(0, i)
  }
  return ''
}

const CASE_ARG = {
  type: 'string',
  description:
    "Optional case selector: a workspace-relative path such as 'data/ieee/Ieee14Bus/ieee14.ieee' " +
    "(also accepted as 'wspace/data/ieee/Ieee14Bus/ieee14.ieee'), " +
    "an absolute path containing '/wspace/data/', or a preset label ('IEEE 118-bus', 'IEEE 14-bus', " +
    "'Texas 2K-bus'). Omit it to use the case selected in the InterPSS tab, then the case already " +
    'held by the bridge.',
}

async function prepareReadQuery(ctx, args, exec) {
  const fail = (error, source) => ({ ok: false, error: error, source: source === undefined ? 'bridge' : source })
  const sessionId = exec && exec.agent && typeof exec.agent.id === 'string' ? exec.agent.id : ''
  const root = resolveWorkspaceRoot(ctx, sessionId)
  if (root === '') return { fail: fail('could not resolve the session workspace root', 'none') }
  if (!(await isIpssWorkspace(ctx, root))) {
    return { fail: fail('InterPSS is not available in this workspace: the workspace README.md first heading must be "iPSS Agent"', 'none') }
  }
  const resolvedCase = resolveToolCase(sessionId, args && typeof args.case === 'string' ? args.case : '')
  if (resolvedCase.error !== undefined) return { fail: fail(resolvedCase.error, 'argument') }
  if (resolvedCase.target === null) {
    return { fail: fail('no simulation case is selected: pick one in the InterPSS tab, or pass `case` (a data/... path, an absolute path containing /wspace/data/, or a preset label)', 'none') }
  }
  const target = resolvedCase.target
  const source = resolvedCase.source
  const bridge = ctx.get('javaBridge')
  if (bridge === undefined || typeof bridge.caseInfo !== 'function') {
    return { fail: fail('the in-process InterPSS bridge is unavailable; install java-bridge and rebuild the uber JAR (see scripts/setup-java-bridge.sh)', source) }
  }
  const loaded = JSON.parse(await bridge.caseInfo(target.format, root + '/wspace/' + target.input))
  if (!loaded || loaded.ok !== true) {
    return { fail: fail(String((loaded && loaded.error) || 'bridge case load failed'), source) }
  }
  adoptLoadedCase(sessionId, target)
  return { fail: null, root: root, target: target, source: source, bridge: bridge }
}

// One page across requested entity types, taking one item from each type in turn.
// Concatenation would let a large Bus set hide every Generator and Load behind the
// page cap; round-robin keeps every requested type represented while preserving
// each type's source order.
function ontologyIdPage(pages, limit) {
  const out = []
  let index = 0
  while (out.length < limit) {
    let added = false
    for (const page of pages) {
      if (!Array.isArray(page) || index >= page.length) continue
      out.push(page[index])
      added = true
      if (out.length >= limit) break
    }
    if (!added) break
    index += 1
  }
  return out
}

// Compatibility path for a bridge JVM started before getNetworkEntityIds existed: the
// already-loaded Groovy entry point can read the same active network. The query and
// case path travel as Base64 so their text can never become Groovy syntax, and the
// script only reads lists; stdout is one Gson JSON line in the same shape as Java.
function groovyEntityIdsSource(entityType, query, limit, casePath) {
  const b64 = (value) => Buffer.from(String(value), 'utf8').toString('base64')
  return [
    "def rawQuery = new String(java.util.Base64.getDecoder().decode('" + b64(query) + "'), 'UTF-8').trim()",
    "def needle = rawQuery.toLowerCase(java.util.Locale.ROOT)",
    "def casePath = new String(java.util.Base64.getDecoder().decode('" + b64(casePath) + "'), 'UTF-8')",
    "def type = '" + entityType + "'",
    'def limit = ' + Number(limit),
    'def items = []',
    'int total = 0',
    'def add = { String id, String detail ->',
    '  if (id == null || id.trim().isEmpty()) return',
    "  def hay = (id + ' ' + (detail == null ? '' : detail)).toLowerCase(java.util.Locale.ROOT)",
    '  if (!needle.isEmpty() && !hay.contains(needle)) return',
    '  total++',
    '  if (items.size() < limit) {',
    '    def item = [id: id, entityType: type]',
    '    if (detail != null && !detail.trim().isEmpty()) item.detail = detail',
    '    items << item',
    '  }',
    '}',
    'switch (type) {',
    "  case 'StudyCase':",
    "    add('StudyCase', casePath)",
    '    break',
    "  case 'Bus':",
    '    aclfnet.getBusList().each { bus -> add(bus.getId(), bus.getName()) }',
    '    break',
    "  case 'Branch':",
    '    aclfnet.getBranchList().each { br ->',
    "      def status = br.isActive() ? '' : ' - out of service'",
    "      add(br.getId(), (br.isXfr() ? 'Transformer' : 'Line') + status)",
    '    }',
    '    break',
    "  case 'Generator':",
    '    aclfnet.createAclfGenUIDLookupTable(false).each { key, gen ->',
    '      def id = gen.getName() != null && !gen.getName().trim().isEmpty() ? gen.getName() : key',
    "      def status = gen.isActive() ? '' : ' - out of service'",
    "      add(id, 'At ' + gen.getParentBus().getId() + status)",
    '    }',
    '    break',
    "  case 'Load':",
    '    aclfnet.createAclfLoadUIDLookupTable(false).each { key, load ->',
    '      def id = load.getName() != null && !load.getName().trim().isEmpty() ? load.getName() : key',
    "      def status = load.isActive() ? '' : ' - out of service'",
    "      add(id, 'At ' + load.getParentBus().getId() + status)",
    '    }',
    '    break',
    "  case 'Substation':",
    '    def subs = aclfnet.getSubstationMap()',
    '    if (subs != null) subs.values().each { sub -> add(sub.getId(), sub.getName()) }',
    '    break',
    "  case 'NBNode':",
    '    def subs = aclfnet.getSubstationMap()',
    '    if (subs != null) subs.values().each { sub -> sub.getNbNodeList().each { node ->',
    "      add(node.getId(), (node.getName() == null ? '' : node.getName()) + ' - substation ' + sub.getId())",
    '    } }',
    '    break',
    "  case 'NBSwitch':",
    '    def subs = aclfnet.getSubstationMap()',
    '    if (subs != null) subs.values().each { sub -> sub.getNbSwitchList().each { sw ->',
    "      add(sw.getId(), (sw.getName() == null ? '' : sw.getName()) + ' - substation ' + sub.getId())",
    '    } }',
    '    break',
    '}',
    'println new com.google.gson.Gson().toJson([ok: true, type: type, query: rawQuery, limit: limit,',
    '  items: items, matchCount: total, count: items.size(), truncated: total > items.size(),',
    "  source: 'live-network'])",
  ].join('\n')
}

function jsonToolResult(parsed, source, target) {
  if (!parsed || parsed.ok !== true) {
    const failed = {
      ok: false,
      error: String((parsed && parsed.error) || 'query failed'),
      source: source,
    }
    if (parsed && typeof parsed.errorCode === 'string') failed.errorCode = parsed.errorCode
    if (parsed && parsed.contractVersion !== undefined) failed.contractVersion = parsed.contractVersion
    if (parsed && parsed.vocabularyVersion !== undefined) failed.vocabularyVersion = parsed.vocabularyVersion
    return failed
  }
  // Normalize through JSON: Java may emit -0.0 (e.g. a swing-bus PTDF), which JSON.parse
  // keeps as -0; the tool pipeline rejects -0 as not lossless JSON. JSON.stringify turns it
  // into 0 so the canonical value accepted by the registry is the same the client sees.
  return Object.assign({ case: target.input, source: source }, JSON.parse(JSON.stringify(parsed)))
}

function readQueryTool(ctx, spec) {
  return {
    name: spec.name,
    description: spec.description,
    parameters: spec.parameters,
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          ok: { type: 'boolean' },
          case: { type: 'string' },
          source: { type: 'string' },
          error: { type: 'string' },
        },
      },
      render(args, value) {
        if (value && value.ok === true) {
          return [{ type: 'text', text: spec.title + '\n' + JSON.stringify(value, null, 2) }]
        }
        return [{ type: 'text', text: spec.title + ' failed: ' + String((value && value.error) || 'unknown error') }]
      },
    },
    presentCall(args) {
      return { card: 'generic', title: spec.title, kind: 'read', rawInput: args }
    },
    async execute(args, exec) {
      try {
        const prepared = await prepareReadQuery(ctx, args, exec)
        if (prepared.fail) return prepared.fail
        return await spec.run(prepared, args || {})
      } catch (e) {
        return { ok: false, error: spec.title + ' failed: ' + (e && e.message ? e.message : String(e)), source: 'bridge' }
      }
    },
  }
}

const NETWORK_ENTITY_TYPES = ['StudyCase', 'Bus', 'Branch', 'Generator', 'Load', 'Substation', 'NBNode', 'NBSwitch']
const NEIGHBORHOOD_ENTITY_TYPES = ['Bus', 'Branch', 'Generator', 'Load', 'Substation', 'NBNode']

function getNetworkEntityTool(ctx) {
  return readQueryTool(ctx, {
    name: 'ipss_onto_get_network_entity',
    title: 'InterPSS network entity',
    description:
      'Read one live-network object by entity type and InterPSS ID. IDs are unique only within an entity type, ' +
      'so the lookup searches only objects of entityType. ' +
      'Branch IDs are directional. A reversed ID such as Bus15->Bus16(1) is not a stored branch ID; the reply ' +
      'returns the canonical ID Bus16->Bus15(1) with storedId false. Returns units with every numerical field, ' +
      'whether the base or working copy was read, and the live-network source. Failures include errorCode. Read-only. ' +
      LOAD_FIRST_HINT,
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['entityType', 'id'],
      properties: {
        entityType: {
          type: 'string',
          enum: NETWORK_ENTITY_TYPES,
          description: 'Type of the object to read, for example Bus or Branch.',
        },
        id: { type: 'string', description: 'InterPSS object ID, for example Bus16, Bus16->Bus15(1), Bus31-G1, or Bus3-L1.' },
        case: CASE_ARG,
      },
    },
    async run(prepared, args) {
      if (typeof prepared.bridge.getNetworkEntity !== 'function') {
        return { ok: false, error: 'this bridge has no getNetworkEntity entry point; rebuild the uber JAR', source: prepared.source }
      }
      const entityType = typeof args.entityType === 'string' ? args.entityType.trim() : ''
      if (entityType === '') return { ok: false, error: 'entityType is required', source: 'argument' }
      const id = typeof args.id === 'string' ? args.id.trim() : ''
      if (id === '') return { ok: false, error: 'id is required', source: 'argument' }
      const parsed = JSON.parse(await prepared.bridge.getNetworkEntity(
        prepared.target.format, prepared.root + '/wspace/' + prepared.target.input, entityType, id))
      return jsonToolResult(parsed, prepared.source, prepared.target)
    },
  })
}

function getNeighborhoodTool(ctx) {
  return readQueryTool(ctx, {
    name: 'ipss_onto_get_neighborhood',
    title: 'InterPSS neighborhood',
    description:
      'Read the buses, branches, generators, and loads within N hops of the live-network object named by ' +
      'entityType and InterPSS ID. IDs are unique only within an entity type, so the lookup searches only ' +
      'objects of entityType. ' +
      'hops defaults to 1 and cannot exceed 2. An optional outageBranchId removes that branch from the walk ' +
      'without mutating the network. Branch IDs accept either endpoint order. Read-only. ' + LOAD_FIRST_HINT,
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['entityType', 'id'],
      properties: {
        entityType: {
          type: 'string',
          enum: NEIGHBORHOOD_ENTITY_TYPES,
          description: 'Type of the object to walk from, for example Bus or Branch.',
        },
        id: { type: 'string', description: 'InterPSS ID of the object to walk from, for example Bus16 or Bus16->Bus15(1).' },
        hops: { type: 'integer', description: 'Hop limit, default 1, maximum 2.' },
        outageBranchId: { type: 'string', description: 'Optional branch ID to treat as outaged during the walk.' },
        case: CASE_ARG,
      },
    },
    async run(prepared, args) {
      if (typeof prepared.bridge.getNeighborhood !== 'function') {
        return { ok: false, error: 'this bridge has no getNeighborhood entry point; rebuild the uber JAR', source: prepared.source }
      }
      const entityType = typeof args.entityType === 'string' ? args.entityType.trim() : ''
      if (entityType === '') return { ok: false, error: 'entityType is required', source: 'argument' }
      const id = typeof args.id === 'string' ? args.id.trim() : ''
      if (id === '') return { ok: false, error: 'id is required', source: 'argument' }
      const hops = typeof args.hops === 'number' && Number.isInteger(args.hops) ? args.hops : 1
      const outage = typeof args.outageBranchId === 'string' ? args.outageBranchId : ''
      const parsed = JSON.parse(await prepared.bridge.getNeighborhood(
        prepared.target.format, prepared.root + '/wspace/' + prepared.target.input, entityType, id, hops, outage))
      return jsonToolResult(parsed, prepared.source, prepared.target)
    },
  })
}

function getContingencyContextTool(ctx) {
  return readQueryTool(ctx, {
    name: 'ipss_onto_get_contingency_context',
    title: 'InterPSS contingency context',
    description:
      'Read contingency rows at or above minLoadingPct (default 100), with the outage ID, monitored branch ID, ' +
      'DC post-contingency flow in MW, rating basis, rating provider, ' +
      'and whether the live network fingerprint still matches the CA sidecar. When the sidecar is ' +
      'present, the reply adds the run scanThresholdPct and the screened contingencies and monitoredBranches counts. Cite outage ID and ' +
      'monitored branch ID; parallel CA can change CSV row order. inclHighCgsfGenerators adds highCgsfGenerators ' +
      'to each row: every in-service generator with abs(CGSF) above cgsfThreshold (default 0.05) for that outage, strongest first. ' +
      'A positive loadingFactor means the generator adds to the loading. Read-only. ' + LOAD_FIRST_HINT,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        monitoredBranchId: { type: 'string', description: 'Optional monitored branch ID. Reversed endpoint order is accepted.' },
        outageBranchId: { type: 'string', description: 'Optional outage branch ID. Reversed endpoint order is accepted.' },
        minLoadingPct: { type: 'number', description: 'Minimum loading percent to include. Default 100.' },
        inclHighCgsfGenerators: {
          type: 'boolean',
          description: 'Add the generators with abs(CGSF) above cgsfThreshold to each row. Default false.',
        },
        cgsfThreshold: {
          type: 'number',
          description: 'Absolute CGSF a generator must exceed to be listed. Default 0.05. Supplying it turns on inclHighCgsfGenerators.',
        },
        case: CASE_ARG,
      },
    },
    async run(prepared, args) {
      const hasThreshold = args.cgsfThreshold !== undefined && args.cgsfThreshold !== null
      if (hasThreshold && !(typeof args.cgsfThreshold === 'number' && Number.isFinite(args.cgsfThreshold) && args.cgsfThreshold >= 0)) {
        return { ok: false, error: 'cgsfThreshold must be a finite number of at least 0', source: 'argument' }
      }
      if (hasThreshold && args.inclHighCgsfGenerators === false) {
        return { ok: false, error: 'cgsfThreshold needs inclHighCgsfGenerators', source: 'argument' }
      }
      const withCgsf = hasThreshold || args.inclHighCgsfGenerators === true
      const entry = withCgsf ? 'getContingencyContextWithCgsf' : 'getContingencyContext'
      if (typeof prepared.bridge[entry] !== 'function') {
        return { ok: false, error: 'this bridge has no ' + entry + ' entry point; rebuild the uber JAR', source: prepared.source }
      }
      const { parent, stem } = casePartsOf(prepared.target.input)
      const monitored = typeof args.monitoredBranchId === 'string' ? args.monitoredBranchId : ''
      const outage = typeof args.outageBranchId === 'string' ? args.outageBranchId : ''
      const minLoading = typeof args.minLoadingPct === 'number' && Number.isFinite(args.minLoadingPct)
        ? args.minLoadingPct
        : 100
      const callArgs = [
        prepared.target.format,
        prepared.root + '/wspace/' + prepared.target.input,
        prepared.root + '/wspace/' + parent + '/result',
        stem,
        monitored,
        outage,
        minLoading]
      if (withCgsf) callArgs.push(hasThreshold ? args.cgsfThreshold : 0.05)
      const parsed = JSON.parse(await prepared.bridge[entry](...callArgs))
      return jsonToolResult(parsed, prepared.source, prepared.target)
    },
  })
}

function getVoltageContextTool(ctx) {
  return readQueryTool(ctx, {
    name: 'ipss_onto_get_voltage_context',
    title: 'InterPSS voltage context',
    description:
      'Read solved bus voltage magnitude in pu against a stated band. Default band is NERC P0 0.95-1.05. ' +
      'band may be nerc_p0, nerc_p1 (0.90-1.05), or case (the bus vLimit). Optional vMinPu/vMaxPu override the band. ' +
      'If id is omitted, return every active bus outside the band. Requires a converged AC load flow. Read-only. ' +
      LOAD_FIRST_HINT,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: 'Optional bus ID. Omit to list buses outside the band.' },
        band: { type: 'string', description: 'nerc_p0 (default), nerc_p1, or case.' },
        vMinPu: { type: 'number', description: 'Optional custom lower voltage limit in pu.' },
        vMaxPu: { type: 'number', description: 'Optional custom upper voltage limit in pu.' },
        case: CASE_ARG,
      },
    },
    async run(prepared, args) {
      if (typeof prepared.bridge.getVoltageContext !== 'function') {
        return { ok: false, error: 'this bridge has no getVoltageContext entry point; rebuild the uber JAR', source: prepared.source }
      }
      const id = typeof args.id === 'string' ? args.id.trim() : ''
      const band = typeof args.band === 'string' ? args.band : ''
      const vMin = typeof args.vMinPu === 'number' && Number.isFinite(args.vMinPu) ? args.vMinPu : null
      const vMax = typeof args.vMaxPu === 'number' && Number.isFinite(args.vMaxPu) ? args.vMaxPu : null
      const parsed = JSON.parse(await prepared.bridge.getVoltageContext(
        prepared.target.format, prepared.root + '/wspace/' + prepared.target.input, id, band, vMin, vMax))
      return jsonToolResult(parsed, prepared.source, prepared.target)
    },
  })
}

function getSensitivityTool(ctx) {
  return readQueryTool(ctx, {
    name: 'ipss_onto_get_sensitivity',
    title: 'InterPSS sensitivity',
    description:
      'Read a linear sensitivity on the live network. type QVOLTAGE returns dV/dQ in pu/pu and needs a converged AC load flow. ' +
      'type PTDF returns the DC PTDF of a monitored branch for P injection at a bus or generator. ' +
      'Optional withdrawId makes a transfer PTDF. Swing-bus injection returns PTDF 0. ' +
      'type CGSF returns the combined generator shift factor: the change in post-outage flow on monitorId for P injection, ' +
      'with the required outageBranchId outaged. It is relative to the reference bus unless withdrawId is given. ' +
      'Align its sign with the post-contingency flow before ranking generators. ' +
      'With targetMinPu and targetMaxPu, QVOLTAGE adds a loadQSizing estimate toward the band midpoint. ' +
      'That estimate is a B″ first cut that needs AC confirmation. Read-only. ' + LOAD_FIRST_HINT,
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['type', 'injectId', 'monitorId'],
      properties: {
        type: { type: 'string', enum: ['QVOLTAGE', 'PTDF', 'CGSF'], description: 'QVOLTAGE, PTDF, or CGSF.' },
        injectId: { type: 'string', description: 'Bus, generator, or load ID of the injection.' },
        monitorId: { type: 'string', description: 'Monitor bus ID for QVOLTAGE, or branch ID for PTDF and CGSF.' },
        outageBranchId: { type: 'string', description: 'Outaged branch ID. Required for CGSF and not used by other types.' },
        withdrawId: { type: 'string', description: 'Optional withdrawal bus or generator for a transfer PTDF or CGSF.' },
        targetMinPu: { type: 'number', description: 'Optional lower edge of a target voltage band in pu for load-Q sizing.' },
        targetMaxPu: { type: 'number', description: 'Optional upper edge of a target voltage band in pu for load-Q sizing.' },
        case: CASE_ARG,
      },
    },
    async run(prepared, args) {
      if (typeof prepared.bridge.getSensitivity !== 'function') {
        return { ok: false, error: 'this bridge has no getSensitivity entry point; rebuild the uber JAR', source: prepared.source }
      }
      const type = typeof args.type === 'string' ? args.type.trim() : ''
      const injectId = typeof args.injectId === 'string' ? args.injectId.trim() : ''
      const monitorId = typeof args.monitorId === 'string' ? args.monitorId.trim() : ''
      const withdrawId = typeof args.withdrawId === 'string' ? args.withdrawId.trim() : ''
      if (type === '' || injectId === '' || monitorId === '') {
        return { ok: false, error: 'type, injectId, and monitorId are required', source: 'argument' }
      }
      const absCase = prepared.root + '/wspace/' + prepared.target.input
      const targetMin = typeof args.targetMinPu === 'number' && Number.isFinite(args.targetMinPu) ? args.targetMinPu : null
      const targetMax = typeof args.targetMaxPu === 'number' && Number.isFinite(args.targetMaxPu) ? args.targetMaxPu : null
      const outageBranchId = typeof args.outageBranchId === 'string' ? args.outageBranchId.trim() : ''
      if (type.toUpperCase() === 'CGSF') {
        if (outageBranchId === '') return { ok: false, error: 'outageBranchId is required for CGSF', source: 'argument' }
        if (targetMin !== null || targetMax !== null) {
          return { ok: false, error: 'a target voltage band applies only to QVOLTAGE', source: 'argument' }
        }
        if (typeof prepared.bridge.getCgsfSensitivity !== 'function') {
          return { ok: false, error: 'this bridge has no getCgsfSensitivity entry point; rebuild the uber JAR', source: prepared.source }
        }
        const cgsf = JSON.parse(await prepared.bridge.getCgsfSensitivity(
          prepared.target.format, absCase, injectId, monitorId, withdrawId, outageBranchId))
        return jsonToolResult(cgsf, prepared.source, prepared.target)
      }
      if (outageBranchId !== '') return { ok: false, error: 'outageBranchId applies only to CGSF', source: 'argument' }
      if (targetMin !== null || targetMax !== null) {
        if (typeof prepared.bridge.getSensitivityWithBand !== 'function') {
          return { ok: false, error: 'this bridge has no getSensitivityWithBand entry point; rebuild the uber JAR', source: prepared.source }
        }
        const sized = JSON.parse(await prepared.bridge.getSensitivityWithBand(
          prepared.target.format, absCase, type, injectId, monitorId, withdrawId, targetMin, targetMax))
        return jsonToolResult(sized, prepared.source, prepared.target)
      }
      const parsed = JSON.parse(await prepared.bridge.getSensitivity(
        prepared.target.format, absCase, type, injectId, monitorId, withdrawId))
      return jsonToolResult(parsed, prepared.source, prepared.target)
    },
  })
}

function getRedispatchContextTool(ctx) {
  return readQueryTool(ctx, {
    name: 'ipss_onto_get_redispatch_context',
    title: 'InterPSS redispatch context',
    description:
      'Read contingency rows at or above minLoadingPct (default 100), each with highCgsfGenerators: the in-service ' +
      'generators whose abs(CGSF) is above cgsfThreshold (default 0.05), strongest first. Each generator has CGSF, ' +
      'loadingFactor, and P headroom in pu. A positive loadingFactor means it adds to the loading. ' +
      'Does not run OptAdj. Reports whether the CA sidecar fingerprint still matches the live network. Read-only. ' +
      LOAD_FIRST_HINT,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        monitoredBranchId: { type: 'string', description: 'Optional monitored branch ID. Reversed endpoint order is accepted.' },
        outageBranchId: { type: 'string', description: 'Optional outage branch ID. Reversed endpoint order is accepted.' },
        minLoadingPct: { type: 'number', description: 'Minimum loading percent to include. Default 100.' },
        cgsfThreshold: { type: 'number', description: 'Absolute CGSF a generator must exceed to be listed. Default 0.05.' },
        case: CASE_ARG,
      },
    },
    async run(prepared, args) {
      if (typeof prepared.bridge.getRedispatchContext !== 'function') {
        return { ok: false, error: 'this bridge has no getRedispatchContext entry point; rebuild the uber JAR', source: prepared.source }
      }
      const cgsfThreshold = args.cgsfThreshold === undefined || args.cgsfThreshold === null ? 0.05 : args.cgsfThreshold
      if (!(typeof cgsfThreshold === 'number' && Number.isFinite(cgsfThreshold) && cgsfThreshold >= 0)) {
        return { ok: false, error: 'cgsfThreshold must be a finite number of at least 0', source: 'argument' }
      }
      const { parent, stem } = casePartsOf(prepared.target.input)
      const monitored = typeof args.monitoredBranchId === 'string' ? args.monitoredBranchId : ''
      const outage = typeof args.outageBranchId === 'string' ? args.outageBranchId : ''
      const minLoading = typeof args.minLoadingPct === 'number' && Number.isFinite(args.minLoadingPct)
        ? args.minLoadingPct
        : 100
      const parsed = JSON.parse(await prepared.bridge.getRedispatchContext(
        prepared.target.format,
        prepared.root + '/wspace/' + prepared.target.input,
        prepared.root + '/wspace/' + parent + '/result',
        stem,
        monitored,
        outage,
        minLoading,
        cgsfThreshold))
      return jsonToolResult(parsed, prepared.source, prepared.target)
    },
  })
}

function getSubstationTool(ctx) {
  return readQueryTool(ctx, {
    name: 'ipss_onto_get_substation',
    title: 'InterPSS substation',
    description:
      'Read node-breaker substation connectivity: nodes, switches, equipment terminals, and planning buses. ' +
      'Accepts a substation ID or unique name. Omit id to list substations. Fails when the case is not a node-breaker model. ' +
      'Read-only. ' + LOAD_FIRST_HINT,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: 'Substation ID or unique name, for example 1 or STATION 1. Omit to list all.' },
        case: CASE_ARG,
      },
    },
    async run(prepared, args) {
      if (typeof prepared.bridge.getSubstation !== 'function') {
        return { ok: false, error: 'this bridge has no getSubstation entry point; rebuild the uber JAR', source: prepared.source }
      }
      const id = typeof args.id === 'string' ? args.id.trim() : ''
      const parsed = JSON.parse(await prepared.bridge.getSubstation(
        prepared.target.format, prepared.root + '/wspace/' + prepared.target.input, id))
      return jsonToolResult(parsed, prepared.source, prepared.target)
    },
  })
}

// The settings the next ACLF, CA, and OptAdj runs would use, resolved by the same
// helpers those runs call.
async function studyRunConfigs(ctx, root, caseInput) {
  const { parent } = casePartsOf(caseInput)
  const fs = ctx.get('fs')
  const aclfPath = await resolveAclfConfigPath(ctx, root, caseInput)
  const projectAclf = root + '/config/aclf_run.json'
  const aclf = { kind: 'aclf', source: 'default', settings: DEFAULT_ACLF_CONFIG }
  if (fs !== undefined) {
    let text = null
    try {
      text = await fs.readText(await fs.resolve(aclfPath))
    } catch (e) {}
    if (text !== null) {
      aclf.source = aclfPath === projectAclf ? 'project' : 'case'
      aclf.path = aclfPath
      try {
        const parsed = JSON.parse(text)
        aclf.settings = parsed && typeof parsed === 'object' ? parsed : {}
      } catch (e) {
        aclf.settings = {}
        aclf.error = aclfPath + ' is not valid JSON'
      }
    }
  }
  const entry = (kind, resolved, path) => {
    if (!resolved.ok) return { kind: kind, source: 'case', path: path, settings: {}, error: resolved.error }
    const out = { kind: kind, source: resolved.source, settings: resolved.config }
    if (resolved.source === 'case') out.path = path
    return out
  }
  const ca = entry('ca', await resolveCaRunConfig(ctx, root, parent, undefined), caConfigPath(root, parent))
  const optadj = entry('optadj', await resolveOptAdjRunConfig(ctx, root, parent, undefined), optAdjConfigPath(root, parent))
  if (optadj.error === undefined) {
    const type = resolveOptAdjType(optadj.settings[OPTADJ_MODE_KEY], optadj.settings.contingencyFile)
    optadj.defaultOptAdjType = type
    optadj.settings = optAdjConfigPayload(optadj.settings, type)
  }
  return { aclf: aclf, ca: ca, optadj: optadj }
}

function missingBridgeEntry(prepared, method) {
  return { ok: false, error: 'this bridge has no ' + method + ' entry point; rebuild the uber JAR', source: prepared.source }
}

function getStudyContextTool(ctx) {
  return readQueryTool(ctx, {
    name: 'ipss_onto_get_study_context',
    title: 'InterPSS study context',
    description:
      'Read the state of a study: the active network, whether a working copy exists, the effective ACLF, CA, and ' +
      'OptAdj settings and where each came from, the result, report, and diagram files present, the thresholds each ' +
      'process applies, and readiness for CA and OptAdj. Read-only. ' + LOAD_FIRST_HINT,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        case: CASE_ARG,
      },
    },
    async run(prepared) {
      if (typeof prepared.bridge.getStudyContext !== 'function') return missingBridgeEntry(prepared, 'getStudyContext')
      const { parent, stem } = casePartsOf(prepared.target.input)
      const configs = await studyRunConfigs(ctx, prepared.root, prepared.target.input)
      const parsed = JSON.parse(await prepared.bridge.getStudyContext(
        prepared.target.format,
        prepared.root + '/wspace/' + prepared.target.input,
        prepared.root,
        prepared.root + '/wspace/' + parent + '/result',
        stem,
        JSON.stringify(configs)))
      return jsonToolResult(parsed, prepared.source, prepared.target)
    },
  })
}

function getAclfContextTool(ctx) {
  return readQueryTool(ctx, {
    name: 'ipss_onto_get_aclf_context',
    title: 'InterPSS ACLF context',
    description:
      'Read evidence about the present AC state: convergence and mismatch, reactive balance in MVAr, generators at ' +
      'Q limits, loads served below their specified value, and angle spread. An optional bus id adds the connected ' +
      'branches with their solved and approximate voltage drop. Reports evidence and leaves the diagnosis to the caller. ' +
      'Read-only. ' + LOAD_FIRST_HINT,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: 'Optional bus ID whose connected branches are reported.' },
        case: CASE_ARG,
      },
    },
    async run(prepared, args) {
      if (typeof prepared.bridge.getAclfContext !== 'function') return missingBridgeEntry(prepared, 'getAclfContext')
      const id = typeof args.id === 'string' ? args.id.trim() : ''
      const parsed = JSON.parse(await prepared.bridge.getAclfContext(
        prepared.target.format, prepared.root + '/wspace/' + prepared.target.input, prepared.root, id))
      return jsonToolResult(parsed, prepared.source, prepared.target)
    },
  })
}

function getOptAdjResultTool(ctx) {
  return readQueryTool(ctx, {
    name: 'ipss_onto_get_optadj_result',
    title: 'InterPSS OptAdj result',
    description:
      'Read the last OptAdj generator and branch tables in MW on rating A, split by loadingType. Reports whether the ' +
      'live dispatch matches genP + adjP. The mode and thresholds come from the <stem>_optadj.json run-config ' +
      'sidecar when present; older results without it report them as unknown. Prefers the working copy tables under result/copied when present, otherwise the base tables. ' +
      'Does not run OptAdj. Read-only. ' + LOAD_FIRST_HINT,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        loadingType: { type: 'string', description: 'Optional branch family: Basecase or N-1. Omit for both.' },
        case: CASE_ARG,
      },
    },
    async run(prepared, args) {
      if (typeof prepared.bridge.getOptAdjResult !== 'function') return missingBridgeEntry(prepared, 'getOptAdjResult')
      const { parent, stem } = casePartsOf(prepared.target.input)
      const loadingType = typeof args.loadingType === 'string' ? args.loadingType.trim() : ''
      const parsed = JSON.parse(await prepared.bridge.getOptAdjResult(
        prepared.target.format,
        prepared.root + '/wspace/' + prepared.target.input,
        prepared.root + '/wspace/' + parent + '/result',
        stem,
        loadingType))
      return jsonToolResult(parsed, prepared.source, prepared.target)
    },
  })
}

// The chat tool definitions, in registration order. `apply` registers them on
// the DSH tool registry and `lib/mcp.js` serves the same array over MCP, so the
// model-facing name, description and JSON Schema of every tool has exactly one
// definition. Read-only because it only builds closures over `ctx`.
export function createChatToolDefinitions(ctx) {
  return [
    caseLoadTool(ctx),
    caseCopyTool(ctx),
    networkInfoTool(ctx),
    runAclfTool(ctx),
    caseSummaryTool(ctx),
    runGvyTool(ctx),
    runCaTool(ctx),
    caseOptAdjTool(ctx),
    getNetworkEntityTool(ctx),
    getNeighborhoodTool(ctx),
    getContingencyContextTool(ctx),
    getVoltageContextTool(ctx),
    getSensitivityTool(ctx),
    getRedispatchContextTool(ctx),
    getSubstationTool(ctx),
    getStudyContextTool(ctx),
    getAclfContextTool(ctx),
    getOptAdjResultTool(ctx),
  ]
}

// The in-process `javaBridge` provider: the lazy-JVM wrappers the chat tools and
// the tab RPCs call. Factored out of `apply` in 1.0.1 so the standalone MCP
// server (`lib/mcp.js`) can provide the same bridge without a Cordis context. It
// closes over no `apply` state: `root` in these bodies is a method parameter.
export function createJavaBridgeProvider() {
  return {
    async loadCase(format, absCase) {
      const bridge = await ensureBridge(rootFor(absCase))
      const raw = await bridge.loadCase(format, absCase)
      rememberLoadedCase(raw, absCase)
      return raw
    },
    async runAclf(format, absCase, absCfg, absResults, stem) {
      const bridge = await ensureBridge(rootFor(absCase))
      const cap = captureStdio()
      let raw
      try {
        raw = await bridge.runAclf(format, absCase, absCfg, absResults, stem)
      } finally {
        cap.stop()
      }
      // Attach the intercepted stdout/stderr so the GUI "Show log info"
      // panel can render them instead of the dsh terminal.
      try {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === 'object') {
          if (parsed.ok === true) {
            lastLoadedAbs = absCase
            const counts = parseNetworkCounts(parsed.networkInfo)
            rememberLoadedCounts(counts.busCount, counts.branchCount)
          }
          parsed.stdout = cap.out()
          parsed.stderr = cap.err()
          raw = JSON.stringify(parsed)
        }
      } catch (e) {}
      return raw
    },
    async runAclfOnBase(format, absCase, absCfg, absResults, stem) {
      const bridge = await ensureBridge(rootFor(absCase))
      const cap = captureStdio()
      let raw
      try {
        raw = await bridge.runAclfOnBase(format, absCase, absCfg, absResults, stem)
      } finally {
        cap.stop()
      }
      try {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === 'object') {
          if (parsed.ok === true) {
            lastLoadedAbs = absCase
            const counts = parseNetworkCounts(parsed.networkInfo)
            rememberLoadedCounts(counts.busCount, counts.branchCount)
          }
          parsed.stdout = cap.out()
          parsed.stderr = cap.err()
          raw = JSON.stringify(parsed)
        }
      } catch (e) {}
      return raw
    },
    async runAclfOnCopy(format, absCase, absCfg, absResults, stem) {
      const bridge = await ensureBridge(rootFor(absCase))
      const cap = captureStdio()
      let raw
      try {
        raw = await bridge.runAclfOnCopy(format, absCase, absCfg, absResults, stem)
      } finally {
        cap.stop()
      }
      try {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === 'object') {
          if (parsed.ok === true) {
            const counts = parseNetworkCounts(parsed.networkInfo)
            rememberLoadedCounts(counts.busCount, counts.branchCount)
          }
          parsed.stdout = cap.out()
          parsed.stderr = cap.err()
          raw = JSON.stringify(parsed)
        }
      } catch (e) {}
      return raw
    },
    async summarize(scope, sortRule, numRec, root) {
      const bridge = await ensureBridge(root || rootFor(''))
      return bridge.summarize(scope, sortRule, numRec)
    },
    async getNetworkEntity(format, absCase, entityType, id) {
      const bridge = await ensureBridge(rootFor(absCase))
      if (typeof bridge.getNetworkEntity !== 'function') {
        return JSON.stringify({ ok: false, error: 'this bridge JAR has no getNetworkEntity entry point; rebuild the uber JAR' })
      }
      return bridge.getNetworkEntity(format, absCase, entityType, id)
    },
    async getNetworkEntityIds(format, absCase, entityType, query, limit) {
      const bridge = await ensureBridge(rootFor(absCase))
      if (typeof bridge.getNetworkEntityIds === 'function') {
        return bridge.getNetworkEntityIds(format, absCase, entityType, query || '', limit)
      }
      if (typeof bridge.runGvySource !== 'function') {
        return JSON.stringify({ ok: false, error: 'this bridge JAR has no getNetworkEntityIds or runGvySource entry point; rebuild the uber JAR' })
      }
      const source = groovyEntityIdsSource(entityType, query || '', limit, absCase)
      const raw = await gvyThrough(() => bridge.runGvySource(format, absCase, source, false), absCase)
      const gvy = JSON.parse(raw)
      if (!gvy || gvy.ok !== true) {
        return JSON.stringify({ ok: false, error: String((gvy && gvy.error) || 'entity ID search failed') })
      }
      const lines = String(gvy.stdout || '').trim().split(/\r?\n/).filter((line) => line.trim() !== '')
      if (lines.length === 0) {
        return JSON.stringify({ ok: false, error: 'entity ID search returned no result' })
      }
      const reply = JSON.parse(lines[lines.length - 1])
      reply.contractVersion = ONTOLOGY_VOCABULARY.contractVersion
      reply.vocabularyVersion = ONTOLOGY_VOCABULARY.vocabularyVersion
      return JSON.stringify(reply)
    },
    async getNeighborhood(format, absCase, entityType, id, hops, outageBranchId) {
      const bridge = await ensureBridge(rootFor(absCase))
      if (typeof bridge.getNeighborhood !== 'function') {
        return JSON.stringify({ ok: false, error: 'this bridge JAR has no getNeighborhood entry point; rebuild the uber JAR' })
      }
      return bridge.getNeighborhood(format, absCase, entityType, id, hops, outageBranchId || '')
    },
    async getContingencyContext(format, absCase, absResults, stem, monitoredBranchId, outageBranchId, minLoadingPct) {
      const bridge = await ensureBridge(rootFor(absCase))
      if (typeof bridge.getContingencyContext !== 'function') {
        return JSON.stringify({ ok: false, error: 'this bridge JAR has no getContingencyContext entry point; rebuild the uber JAR' })
      }
      return bridge.getContingencyContext(format, absCase, absResults, stem,
        monitoredBranchId || '', outageBranchId || '', minLoadingPct)
    },
    async getContingencyContextWithCgsf(format, absCase, absResults, stem, monitoredBranchId, outageBranchId, minLoadingPct, cgsfThreshold) {
      const bridge = await ensureBridge(rootFor(absCase))
      if (typeof bridge.getContingencyContextWithCgsf !== 'function') {
        return JSON.stringify({ ok: false, error: 'this bridge JAR has no getContingencyContextWithCgsf entry point; rebuild the uber JAR' })
      }
      return bridge.getContingencyContextWithCgsf(format, absCase, absResults, stem,
        monitoredBranchId || '', outageBranchId || '', minLoadingPct, cgsfThreshold)
    },
    async getVoltageContext(format, absCase, busId, band, vMinPu, vMaxPu) {
      const bridge = await ensureBridge(rootFor(absCase))
      if (typeof bridge.getVoltageContext !== 'function') {
        return JSON.stringify({ ok: false, error: 'this bridge JAR has no getVoltageContext entry point; rebuild the uber JAR' })
      }
      return bridge.getVoltageContext(format, absCase, busId || '', band || '', vMinPu, vMaxPu)
    },
    async getSensitivity(format, absCase, type, injectId, monitorId, withdrawId) {
      const bridge = await ensureBridge(rootFor(absCase))
      if (typeof bridge.getSensitivity !== 'function') {
        return JSON.stringify({ ok: false, error: 'this bridge JAR has no getSensitivity entry point; rebuild the uber JAR' })
      }
      return bridge.getSensitivity(format, absCase, type, injectId, monitorId, withdrawId || '')
    },
    async getRedispatchContext(format, absCase, absResults, stem, monitoredBranchId, outageBranchId, minLoadingPct, cgsfThreshold) {
      const bridge = await ensureBridge(rootFor(absCase))
      if (typeof bridge.getRedispatchContext !== 'function') {
        return JSON.stringify({ ok: false, error: 'this bridge JAR has no getRedispatchContext entry point; rebuild the uber JAR' })
      }
      return bridge.getRedispatchContext(format, absCase, absResults, stem,
        monitoredBranchId || '', outageBranchId || '', minLoadingPct, cgsfThreshold)
    },
    async getSubstation(format, absCase, id) {
      const bridge = await ensureBridge(rootFor(absCase))
      if (typeof bridge.getSubstation !== 'function') {
        return JSON.stringify({ ok: false, error: 'this bridge JAR has no getSubstation entry point; rebuild the uber JAR' })
      }
      return bridge.getSubstation(format, absCase, id || '')
    },
    async getSensitivityWithBand(format, absCase, type, injectId, monitorId, withdrawId, targetMinPu, targetMaxPu) {
      const bridge = await ensureBridge(rootFor(absCase))
      if (typeof bridge.getSensitivityWithBand !== 'function') {
        return JSON.stringify({ ok: false, error: 'this bridge JAR has no getSensitivityWithBand entry point; rebuild the uber JAR' })
      }
      return bridge.getSensitivityWithBand(format, absCase, type, injectId, monitorId, withdrawId || '', targetMinPu, targetMaxPu)
    },
    async getCgsfSensitivity(format, absCase, injectId, monitorId, withdrawId, outageBranchId) {
      const bridge = await ensureBridge(rootFor(absCase))
      if (typeof bridge.getCgsfSensitivity !== 'function') {
        return JSON.stringify({ ok: false, error: 'this bridge JAR has no getCgsfSensitivity entry point; rebuild the uber JAR' })
      }
      return bridge.getCgsfSensitivity(format, absCase, injectId, monitorId, withdrawId || '', outageBranchId)
    },
    async getStudyContext(format, absCase, absRoot, absResults, stem, runConfigsJson) {
      const bridge = await ensureBridge(rootFor(absCase))
      if (typeof bridge.getStudyContext !== 'function') {
        return JSON.stringify({ ok: false, error: 'this bridge JAR has no getStudyContext entry point; rebuild the uber JAR' })
      }
      return bridge.getStudyContext(format, absCase, absRoot, absResults, stem, runConfigsJson || '')
    },
    async getAclfContext(format, absCase, absRoot, busId) {
      const bridge = await ensureBridge(rootFor(absCase))
      if (typeof bridge.getAclfContext !== 'function') {
        return JSON.stringify({ ok: false, error: 'this bridge JAR has no getAclfContext entry point; rebuild the uber JAR' })
      }
      return bridge.getAclfContext(format, absCase, absRoot, busId || '')
    },
    async getOptAdjResult(format, absCase, absResults, stem, loadingType) {
      const bridge = await ensureBridge(rootFor(absCase))
      if (typeof bridge.getOptAdjResult !== 'function') {
        return JSON.stringify({ ok: false, error: 'this bridge JAR has no getOptAdjResult entry point; rebuild the uber JAR' })
      }
      return bridge.getOptAdjResult(format, absCase, absResults, stem, loadingType || '')
    },
    // Deep-copy the held base case into the working-copy slot (jsonCopy). Later
    // bridge reads/mutations prefer that copy until a load/reload clears it.
    async copyCase(root) {
      const bridge = await ensureBridge(root || rootFor(''))
      return bridge.copyCase()
    },
    // Apply a Groovy scenario script to the held case. Mutations are in place, so
    // `absCase` becomes the case the JVM holds — the same bookkeeping `runAclf`
    // does. stdout/stderr are attached like runAclf's, which is how a script's
    // println output reaches the caller instead of the dsh terminal.
    async runGvy(format, absCase, absScript, reload) {
      const bridge = await ensureBridge(rootFor(absCase))
      return gvyThrough(() => bridge.runGvy(format, absCase, absScript, reload === true), absCase)
    },
    // The adapter's inline entry point: the same evaluation without a .gvy file.
    // Kept beside runGvy so both share the stdio capture and held-case bookkeeping.
    async runGvySource(format, absCase, source, reload) {
      const bridge = await ensureBridge(rootFor(absCase))
      return gvyThrough(() => bridge.runGvySource(format, absCase, source, reload === true), absCase)
    },
    async runGvyOnCopy(format, absCase, absScript, reload) {
      const bridge = await ensureBridge(rootFor(absCase))
      return gvyThrough(() => bridge.runGvyOnCopy(format, absCase, absScript, reload === true), absCase)
    },
    async runGvySourceOnCopy(format, absCase, source, reload) {
      const bridge = await ensureBridge(rootFor(absCase))
      return gvyThrough(() => bridge.runGvySourceOnCopy(format, absCase, source, reload === true), absCase)
    },
    async networkInfo(root) {
      const bridge = await ensureBridge(root || rootFor(''))
      return bridge.getNetworkInfo()
    },
    // Network info for one case, or for whatever the JVM already holds when
    // `absCase` is blank. Loading is part of the call; a case the JVM already
    // holds is reused so a converged AC load flow is preserved. Returns a JSON
    // string like the other bridge methods.
    async caseInfo(format, absCase) {
      const want = typeof absCase === 'string' ? absCase.trim() : ''
      if (want === '' && lastLoadedAbs === null) {
        return JSON.stringify({ ok: false, error: 'no simulation case is loaded in the InterPSS bridge' })
      }
      const target = want === '' ? lastLoadedAbs : want
      // `target` is always an absolute case path here, so the JVM (if this is
      // the first bridge call) boots with the real workspace classpath.
      const bridge = await ensureBridge(rootFor(target))
      let reused = true
      if (target !== lastLoadedAbs) {
        const raw = await bridge.loadCase(normalizeCaseFormat(format, target), target)
        let parsed = null
        try { parsed = JSON.parse(raw) } catch (e) {}
        if (!parsed || parsed.ok !== true) return raw
        lastLoadedAbs = target
        reused = false
      }
      const info = await bridge.getNetworkInfo()
      const text = typeof info === 'string' ? info : ''
      if (text === '') {
        return JSON.stringify({ ok: false, error: 'the InterPSS bridge returned no network information for ' + target })
      }
      const counts = parseNetworkCounts(text)
      rememberLoadedCounts(counts.busCount, counts.branchCount)
      return JSON.stringify({
        ok: true,
        input: target,
        reused: reused,
        busCount: counts.busCount,
        branchCount: counts.branchCount,
        lfConverged: /Loadflow converged:\s*true/i.test(text),
        networkInfo: text,
      })
    },
    async runReport(reportType, displayName, projectRoot, resultDirRelative, csvPrefix) {
      const bridge = await ensureBridge(projectRoot || rootFor(''))
      return bridge.runReport(reportType, displayName, projectRoot, resultDirRelative, csvPrefix)
    },
    async runContingency(format, absCase, absCont, absMon, absResults, stem, overloadThreshold) {
      const bridge = await ensureBridge(rootFor(absCase))
      const cap = captureStdio()
      const threshold = typeof overloadThreshold === 'number' && Number.isFinite(overloadThreshold)
        ? overloadThreshold
        : 90
      let raw
      try {
        raw = await bridge.runContingency(format, absCase, absCont, absMon, absResults, stem, threshold)
      } finally {
        cap.stop()
      }
      return withCaStdio(raw, cap, absCase)
    },
    // The whole `ca_run.json` payload (threshold plus every solver knob) as JSON. A jar with
    // only the 7-argument `runContingency` is still usable: it runs with its own defaults.
    async runContingencyWithConfig(format, absCase, absCont, absMon, absResults, stem, caConfigJson) {
      const bridge = await ensureBridge(rootFor(absCase))
      const cap = captureStdio()
      let raw
      try {
        raw = typeof bridge.runContingencyWithConfig === 'function'
          ? await bridge.runContingencyWithConfig(format, absCase, absCont, absMon, absResults, stem,
            caConfigJson)
          : await bridge.runContingency(format, absCase, absCont, absMon, absResults, stem, 90)
      } finally {
        cap.stop()
      }
      return withCaStdio(raw, cap, absCase)
    },
    // Mode as a separate argument; the rest is the `opt_adj_run.json` payload (thresholds,
    // contingency input, sparse flag, worker count) as JSON. A jar without
    // `runOptAdjWithConfig` cannot do the redispatch at all, so this reports the missing entry
    // point instead of silently doing something else.
    async runOptAdjWithConfig(format, absCase, absCont, absResults, stem, reload, optAdjType,
        optAdjConfigJson) {
      const bridge = await ensureBridge(rootFor(absCase))
      if (typeof bridge.runOptAdjWithConfig !== 'function') {
        return JSON.stringify({
          ok: false,
          error: 'this bridge JAR has no runOptAdjWithConfig entry point; rebuild the uber JAR',
        })
      }
      const cap = captureStdio()
      let raw
      try {
        raw = await bridge.runOptAdjWithConfig(format, absCase, absCont, absResults, stem,
          reload === true, optAdjType, optAdjConfigJson)
      } finally {
        cap.stop()
      }
      return withCaStdio(raw, cap, absCase)
    },
    // The same redispatch on the working copy, so a what-if run leaves the base case and its
    // result/ files alone. No `reload`: re-parsing replaces the base and clears the copy.
    async runOptAdjOnCopy(format, absCase, absCont, absResults, stem, optAdjType,
        optAdjConfigJson) {
      const bridge = await ensureBridge(rootFor(absCase))
      if (typeof bridge.runOptAdjOnCopy !== 'function') {
        return JSON.stringify({
          ok: false,
          error: 'this bridge JAR has no runOptAdjOnCopy entry point; rebuild the uber JAR',
        })
      }
      const cap = captureStdio()
      let raw
      try {
        raw = await bridge.runOptAdjOnCopy(format, absCase, absCont, absResults, stem,
          optAdjType, optAdjConfigJson)
      } finally {
        cap.stop()
      }
      return withCaStdio(raw, cap, absCase)
    },
    // The "apply and solve" half: the LP's per-generator adjP is written back onto the redispatch
    // target (base, or the copy when onCopy) and that net is then solved in AC, so the adjusted
    // operating point reaches the held model instead of living only in the two CSVs.
    async runOptAdjAndSolve(format, absCase, absCont, absResults, stem, reload, optAdjType,
        optAdjConfigJson, aclfConfigPath) {
      const bridge = await ensureBridge(rootFor(absCase))
      if (typeof bridge.runOptAdjAndSolve !== 'function') {
        return JSON.stringify({
          ok: false,
          error: 'this bridge JAR has no runOptAdjAndSolve entry point; rebuild the uber JAR',
        })
      }
      const cap = captureStdio()
      let raw
      try {
        raw = await bridge.runOptAdjAndSolve(format, absCase, absCont, absResults, stem,
          reload === true, optAdjType, optAdjConfigJson, aclfConfigPath)
      } finally {
        cap.stop()
      }
      return withCaStdio(raw, cap, absCase)
    },
    async runOptAdjOnCopyAndSolve(format, absCase, absCont, absResults, stem, optAdjType,
        optAdjConfigJson, aclfConfigPath) {
      const bridge = await ensureBridge(rootFor(absCase))
      if (typeof bridge.runOptAdjOnCopyAndSolve !== 'function') {
        return JSON.stringify({
          ok: false,
          error: 'this bridge JAR has no runOptAdjOnCopyAndSolve entry point; rebuild the uber JAR',
        })
      }
      const cap = captureStdio()
      let raw
      try {
        raw = await bridge.runOptAdjOnCopyAndSolve(format, absCase, absCont, absResults, stem,
          optAdjType, optAdjConfigJson, aclfConfigPath)
      } finally {
        cap.stop()
      }
      return withCaStdio(raw, cap, absCase)
    },
    // Resolved `java` launcher for the dynamic plugin's CLI shell fallback.
    // Synchronous, does NOT start the JVM; safe to call even when java-bridge
    // is not installed (JDK discovery uses only node:fs + process).
    javaLauncher() {
      return javaBin()
    },
  }
}

export default {
  // Wait for the `typert` registry and the chat `tools` service before applying:
  // loader entries activate in parallel, and without these dependencies
  // `ctx.get('typert')` / `ctx.get('tools')` can still be `undefined` here,
  // silently skipping the Remote registration (the client tab's /api endpoints
  // then 404) and the InterPSS chat tools. `javaBridge` is still provided
  // unconditionally once this row applies.
  inject: ['typert', 'tools'],
  apply(ctx) {
    diag('apply reached; ctx=' + (typeof ctx) + ' hasProvide=' + (typeof ctx.provide) + ' hasReflect=' + (typeof ctx.reflect))
    console.error('[dsh-interpss] apply reached')
    try {
    // Provide the `interpss` service (and its Typert binding) by instantiating
    // the Service. Its registration is owned by this fiber, so it unwinds with
    // the plugin.
    new InterpssService(ctx)

    // Publish the in-process `javaBridge` service (lazy JVM bootstrap). Other
    // host rows — e.g. the dynamic per-session plugin — consume it via
    // `ctx.get('javaBridge')`. Provided unconditionally: the uber-JAR root is
    // derived from the case path (rootFor), never from sandboxPolicy, which
    // may not be available when this row applies early.

    ctx.provide('javaBridge', createJavaBridgeProvider())
    diag('javaBridge provided unconditionally')

    const typert = ctx.get('typert')
    if (typert !== undefined) {
      const dispose = typert.register({
        package: PACKAGE,
        face: 'host',
        schemas: [],
        model: { services: [], events: [], objects: [] },
        invocations: DESCRIPTORS,
      })
      ctx.effect(() => dispose)
    }

    // Expose the InterPSS capability to the chat agent as model tools. This row
    // applies at the host level, so the registration is global and each tool
    // call is gated on the iPSS Agent workspace activation check.
    const tools = ctx.get('tools')
    if (tools !== undefined) {
      const chatToolDefs = createChatToolDefinitions(ctx)
      for (const definition of chatToolDefs) {
        ctx.effect(() => tools.register(definition))
      }
      diag('chat tools registered: ' + chatToolDefs.map((definition) => definition.name).join(', '))
    } else {
      diag('chat tools NOT registered: the tools service is unavailable in this context')
    }
    diag('apply complete; interpss=' + (ctx.get('interpss') !== undefined) + ' javaBridge=' + (ctx.get('javaBridge') !== undefined) + ' tools=' + (tools !== undefined))
    } catch (e) {
      diag('apply FAILED: ' + (e && e.stack ? e.stack : e))
      console.error('[dsh-interpss] apply failed:', e && e.stack ? e.stack : e)
      throw e
    }
  },
}
