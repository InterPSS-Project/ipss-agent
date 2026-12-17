import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createHeadlessContext } from '../shared/lib/headless.js'
import { loadedCaseSnapshot } from '../shared/lib/index.js'

const SERVER_DIR = dirname(fileURLToPath(import.meta.url))
export const PLUGIN_ROOT = resolve(SERVER_DIR, '..')
export const BUNDLED_JAR = join(PLUGIN_ROOT, 'runtime', 'ipss-agent-cmd-1.0.0-uber.jar')
export const BUNDLED_CHECKSUM = join(PLUGIN_ROOT, 'runtime', 'checksum.txt')

function codedError(message, code, details = undefined) {
  const error = new Error(message)
  error.code = code
  if (details !== undefined) error.details = details
  return error
}

function workspaceLockedError(activeRoot, requestedRoot) {
  return codedError(
    'this InterPSS MCP process is already active for ' + activeRoot
      + '; start a new Codex chat for ' + requestedRoot,
    'WORKSPACE_LOCKED',
    { activeWorkspaceRoot: activeRoot, requestedWorkspaceRoot: requestedRoot },
  )
}

async function firstHeading(path) {
  try {
    const text = await readFile(path, 'utf8')
    return text
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .find((line) => /^#\s+/.test(line))
      ?.trim() || ''
  } catch (error) {
    return ''
  }
}

async function validateWorkspace(workspaceRoot) {
  if (typeof workspaceRoot !== 'string' || workspaceRoot.trim() === '' || !isAbsolute(workspaceRoot)) {
    throw codedError(
      'workspaceRoot must be an absolute path to the iPSS Agent repository',
      'WORKSPACE_ROOT_INVALID',
    )
  }
  const requested = resolve(workspaceRoot)
  let root
  try {
    root = await realpath(requested)
  } catch (error) {
    throw codedError('workspace root does not exist: ' + requested, 'WORKSPACE_NOT_FOUND')
  }
  for (const relative of ['wspace', 'config']) {
    try {
      if (!(await stat(join(root, relative))).isDirectory()) {
        throw new Error('not a directory')
      }
    } catch (error) {
      throw codedError(
        root + ' is not an iPSS Agent workspace (' + relative + '/ is required)',
        'WORKSPACE_INVALID',
      )
    }
  }
  const heading = await firstHeading(join(root, 'README.md'))
  if (heading !== '# iPSS Agent') {
    throw codedError(
      'InterPSS is not available in this workspace: README.md first heading must be "# iPSS Agent"',
      'WORKSPACE_INACTIVE',
    )
  }
  return root
}

async function validateRuntime() {
  const override = typeof process.env.IPSS_UBER_JAR === 'string'
    ? process.env.IPSS_UBER_JAR.trim()
    : ''
  const jar = override !== '' ? resolve(override) : BUNDLED_JAR
  if (!existsSync(jar)) {
    throw codedError(
      override !== ''
        ? 'IPSS_UBER_JAR points to a missing file: ' + jar
        : 'the bundled InterPSS JAR is missing: ' + jar + '; run scripts/build-codex-plugin.mjs',
      'RUNTIME_JAR_MISSING',
    )
  }
  if (override === '') {
    let expected = ''
    try {
      expected = (await readFile(BUNDLED_CHECKSUM, 'utf8')).trim().split(/\s+/)[0]
    } catch (error) {
      throw codedError('runtime/checksum.txt is missing; rebuild the plugin', 'RUNTIME_CHECKSUM_MISSING')
    }
    const actual = createHash('sha256').update(await readFile(jar)).digest('hex')
    if (expected === '' || expected !== actual) {
      throw codedError(
        'the bundled InterPSS JAR checksum does not match runtime/checksum.txt; rebuild the plugin',
        'RUNTIME_JAR_CHECKSUM',
      )
    }
  }
  return { jar, source: override === '' ? 'bundled' : 'IPSS_UBER_JAR' }
}

export function probeJava() {
  const candidates = []
  if (process.env.JAVA_HOME) {
    candidates.push(join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java'))
  }
  candidates.push('java')
  let executable = candidates[0]
  let result = null
  for (const candidate of candidates) {
    const attempt = spawnSync(candidate, ['-version'], {
      encoding: 'utf8',
      timeout: 15_000,
      windowsHide: true,
    })
    executable = candidate
    result = attempt
    if (!attempt.error && attempt.status === 0) break
  }
  const output = String(result.stdout || '') + '\n' + String(result.stderr || '')
  if (result.error || result.status !== 0) {
    return {
      available: false,
      requiredMajor: 21,
      error: result.error && result.error.message ? result.error.message : output.trim(),
    }
  }
  const major = Number(/(?:java|openjdk) version "(\d+)/i.exec(output)?.[1] || 0)
  return {
    available: true,
    major,
    supported: major === 21,
    requiredMajor: 21,
    launcher: executable,
  }
}

export class ActivationManager {
  constructor({ onLog = () => {} } = {}) {
    this.onLog = onLog
    this.root = null
    this.ctx = null
    this.runtime = null
  }

  async activate(workspaceRoot) {
    const requested = typeof workspaceRoot === 'string' && workspaceRoot.trim() !== ''
      ? workspaceRoot
      : (typeof process.env.IPSS_WORKSPACE_ROOT === 'string' ? process.env.IPSS_WORKSPACE_ROOT : '')
    if (requested.trim() === '' && this.root !== null) return this.status()
    const root = await validateWorkspace(requested)
    if (this.root !== null && this.root !== root) {
      throw workspaceLockedError(this.root, root)
    }
    if (this.root === null) {
      const java = probeJava()
      if (java.available !== true) {
        throw codedError(
          'Java was not found. Install JDK 21 and expose java on PATH or set JAVA_HOME.',
          'JAVA_NOT_FOUND',
          { cause: java.error },
        )
      }
      if (java.major !== 21) {
        throw codedError(
          'iPSS Agent requires Java 21; found Java ' + String(java.major || 'unknown'),
          'JAVA_VERSION_UNSUPPORTED',
          { detected: java.major, required: 21 },
        )
      }
      const runtime = await validateRuntime()
      process.env.IPSS_UBER_JAR = runtime.jar
      if (process.env.IPSS_LOG_CONSOLE === undefined) process.env.IPSS_LOG_CONSOLE = 'off'
      this.runtime = runtime
      this.root = root
      this.ctx = createHeadlessContext({ root })
      this.onLog('activated workspace=' + root + '; jar=' + runtime.jar)
    }
    return this.status()
  }

  /**
   * Resolve the workspace context for a card-originated read-only call.
   *
   * A result card keeps its workspaceRoot after the MCP process has restarted, so table
   * paging must not depend on process-local activation. When this process is already
   * active, the requested root must match it exactly; when it is dormant, validate the
   * root and read through an ephemeral filesystem context without probing Java or
   * changing the activation lock.
   */
  async readContext(workspaceRoot) {
    const explicit = typeof workspaceRoot === 'string' ? workspaceRoot.trim() : ''
    const requested = explicit !== ''
      ? explicit
      : (this.root === null && typeof process.env.IPSS_WORKSPACE_ROOT === 'string'
        ? process.env.IPSS_WORKSPACE_ROOT
        : '')
    if (this.root !== null) {
      if (requested !== '') {
        const root = await validateWorkspace(requested)
        if (root !== this.root) throw workspaceLockedError(this.root, root)
      }
      return { root: this.root, ctx: this.ctx }
    }
    if (requested.trim() === '') return this.requireActive()
    const root = await validateWorkspace(requested)
    return { root, ctx: createHeadlessContext({ root }) }
  }

  requireActive() {
    if (this.root === null || this.ctx === null) {
      throw codedError(
        'InterPSS is not activated: call interpss_status({workspaceRoot:"/absolute/ipss-agent/root"}) first',
        'WORKSPACE_NOT_ACTIVATED',
      )
    }
    return { root: this.root, ctx: this.ctx }
  }

  status() {
    const java = probeJava()
    return {
      ok: true,
      activated: this.root !== null,
      workspaceRoot: this.root || '',
      runtimeJar: this.runtime ? this.runtime.jar : '',
      runtimeSource: this.runtime ? this.runtime.source : '',
      java,
      bridge: loadedCaseSnapshot(),
    }
  }
}
