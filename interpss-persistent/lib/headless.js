// Headless host context for the standalone InterPSS MCP server (1.1.0).
//
// `lib/mcp.js` serves the chat tool definitions over stdio with no DeepSeek
// Harness process around it, so it needs a context object shaped like the one
// the Cordis host hands the tools: `ctx.get('fs')`, `ctx.get('javaBridge')` and
// `ctx.get('sandboxPolicy')`. This module supplies exactly that surface, using
// node:fs directly. The tool bodies themselves are untouched — they call
// `ctx.get(...)` and never assume Cordis.
//
// The `fs` shim mirrors the semantics the tool code relies on (verified against
// every call site in lib/index.js):
//   - resolve() returns an absolute path after checking it stays beneath the
//     workspace and resolves through symlinks to a location that is still inside;
//     listDir entries carry absolute `target` strings.
//   - stat() returns undefined for a missing path instead of throwing, which the
//     call sites test with `!== undefined`.
//   - listDir() throws for a missing directory, which the call sites catch.
//   - listDir() entries are { name, type: 'file' | 'directory', target }.
import { lstat, readdir, readFile, realpath, stat, writeFile, mkdir } from 'node:fs/promises'
import { dirname, resolve as resolvePath, sep } from 'node:path'

import { createJavaBridgeProvider } from './index.js'

// The three services the 8 chat tools reach for. `shell`, `subprocess`,
// `sessions`, `agents`, `typert` and `interpss` are deliberately absent: the
// tools have no shell-out path and no other host service dependency.
function inside(root, target) {
  return target === root || target.startsWith(root + sep)
}

function headlessFs(workspaceRoot) {
  async function resolveWithinWorkspace(path) {
    const absolute = resolvePath(String(path))
    const root = resolvePath(workspaceRoot)
    if (!inside(root, absolute)) {
      const error = new Error('path is outside the active workspace: ' + absolute)
      error.code = 'PATH_OUTSIDE_WORKSPACE'
      throw error
    }
    const realRoot = await realpath(root)
    let ancestor = absolute
    for (;;) {
      let info
      try {
        info = await lstat(ancestor)
      } catch (error) {
        if (!error || error.code !== 'ENOENT') throw error
        const parent = dirname(ancestor)
        if (parent === ancestor) {
          throw new Error('cannot resolve a path inside the active workspace: ' + absolute)
        }
        ancestor = parent
        continue
      }
      let real
      try {
        real = await realpath(ancestor)
      } catch (error) {
        const outside = new Error('path resolves through an unusable symbolic link: ' + absolute)
        outside.code = 'PATH_OUTSIDE_WORKSPACE'
        throw outside
      }
      if (!inside(realRoot, real)) {
        const error = new Error('path resolves outside the active workspace: ' + absolute)
        error.code = 'PATH_OUTSIDE_WORKSPACE'
        throw error
      }
      break
    }
    return absolute
  }

  return {
    async resolve(path) {
      return await resolveWithinWorkspace(path)
    },
    async readText(path) {
      return await readFile(String(path), 'utf8')
    },
    async writeText(path, text) {
      const abs = resolvePath(String(path))
      await mkdir(dirname(abs), { recursive: true })
      await writeFile(abs, String(text), 'utf8')
    },
    async stat(path) {
      try {
        const info = await stat(resolvePath(String(path)))
        return {
          size: info.size,
          mtimeMs: info.mtimeMs,
          isFile: info.isFile(),
          isDirectory: info.isDirectory(),
        }
      } catch (e) {
        if (e && e.code === 'ENOENT') return undefined
        throw e
      }
    },
    async listDir(path) {
      const dir = resolvePath(String(path))
      const entries = await readdir(dir, { withFileTypes: true })
      return entries.map((entry) => ({
        name: entry.name,
        type: entry.isDirectory() ? 'directory' : 'file',
        target: resolvePath(dir, entry.name),
      }))
    },
    processPath(path) {
      return resolvePath(String(path))
    },
  }
}

// Build the ctx-like object for one workspace. `root` is the only workspace the
// process serves, and `sandboxPolicy.workspaceRoot` is the branch
// `resolveWorkspaceRoot` falls through to once `sessions` and `agents` are
// absent — so every tool acts on `root` no matter which call path resolves it.
export function createHeadlessContext({ root }) {
  const fs = headlessFs(root)
  const bridge = createJavaBridgeProvider()
  const sandboxPolicy = { workspaceRoot: root }
  return {
    get(name) {
      if (name === 'fs') return fs
      if (name === 'javaBridge') return bridge
      if (name === 'sandboxPolicy') return sandboxPolicy
      return undefined
    },
  }
}

// Serialize tool calls: the bridge holds single-threaded model state, and
// `captureStdio()` redirects the JVM's global stdout for the duration of a call,
// so two overlapping calls would cross both their state and their output.
// Rejections never break the chain (the next call still runs).
export function createSerialQueue() {
  let tail = Promise.resolve()
  return function enqueue(run) {
    const next = tail.then(run, run)
    tail = next.then(() => undefined, () => undefined)
    return next
  }
}
