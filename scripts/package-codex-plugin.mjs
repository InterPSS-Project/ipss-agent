#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PLUGIN_PARENT = join(ROOT, 'plugins')
const PLUGIN = join(PLUGIN_PARENT, 'ipss-agent')
const DIST = join(ROOT, 'dist')
const version = JSON.parse(await readFile(join(PLUGIN, 'plugin.json'), 'utf8')).version
const archive = join(DIST, 'interpss-agent-codex-' + version + '.tgz')

await mkdir(DIST, { recursive: true })
await execFileAsync('tar', [
  '-czf',
  archive,
  '-C',
  PLUGIN_PARENT,
  'ipss-agent',
], { maxBuffer: 10 * 1024 * 1024 })
const digest = createHash('sha256').update(await readFile(archive)).digest('hex')
const info = await stat(archive)
await writeFile(
  archive + '.sha256',
  digest + '  ' + archive.split('/').pop() + '\n',
  'utf8',
)
console.log('packaged ' + archive)
console.log('size     ' + (info.size / 1024 / 1024).toFixed(1) + ' MiB')
console.log('sha256   ' + digest)
