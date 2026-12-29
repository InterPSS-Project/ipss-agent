#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { constants } from 'node:fs'
import {
  access,
  copyFile,
  mkdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PLUGIN = join(ROOT, 'plugins', 'ipss-agent')
const SHARED = join(PLUGIN, 'shared')
const RUNTIME = join(PLUGIN, 'runtime')
const TARGET_JAR = join(ROOT, 'target', 'ipss-agent-cmd-1.0.0-uber.jar')
const RUNTIME_JAR = join(RUNTIME, 'ipss-agent-cmd-1.0.0-uber.jar')
const VERSION = JSON.parse(await readFile(join(PLUGIN, 'plugin.json'), 'utf8')).version
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm'

function run(command, args, cwd = ROOT) {
  execFileSync(command, args, {
    cwd,
    stdio: 'inherit',
    env: { ...process.env },
    shell: process.platform === 'win32' && command === 'npm.cmd',
  })
}

async function validateJson(path) {
  const value = JSON.parse(await readFile(path, 'utf8'))
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(path + ' must contain a JSON object')
  }
  return value
}

console.log('==> Copy the shared InterPSS MCP runtime');
await rm(SHARED, { recursive: true, force: true })
await mkdir(join(SHARED, 'lib'), { recursive: true })
for (const name of ['index.js', 'headless.js', 'mcp-runtime.js', 'ontology-vocabulary.js', 'ontology-processes.js']) {
  await copyFile(
    join(ROOT, 'interpss-persistent', 'lib', name),
    join(SHARED, 'lib', name),
  )
}
await copyFile(join(ROOT, 'interpss-persistent', 'package.json'), join(SHARED, 'package.json'))

console.log('==> Copy the pinned query vocabulary')
const ONTOLOGY = join(PLUGIN, 'ontology')
await rm(ONTOLOGY, { recursive: true, force: true })
await mkdir(ONTOLOGY, { recursive: true })
for (const name of [
  'interpss-vocabulary.schema.json',
  'interpss-processes.json',
  'VOCABULARY.md',
  'QUERY_CONTRACT.md',
]) {
  await copyFile(join(ROOT, 'docs', 'ontology', name), join(ONTOLOGY, name))
}

console.log('==> Install pinned plugin dependencies');
const packageLock = join(PLUGIN, 'package-lock.json')
try {
  await access(packageLock, constants.R_OK)
  run(NPM, ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], PLUGIN)
} catch (error) {
  run(NPM, ['install', '--ignore-scripts', '--no-audit', '--no-fund'], PLUGIN)
}

console.log('==> Build the InterPSS Uber JAR');
if (process.env.IPSS_CODEX_SKIP_JAVA_BUILD === '1') {
  console.log('    reuse the existing target Uber JAR')
} else if (process.platform === 'win32') {
  run('cmd.exe', ['/d', '/s', '/c', 'mvnw.cmd', '-q', 'clean', 'package'])
} else {
  run('./mvnw', ['-q', 'clean', 'package'])
}
await access(TARGET_JAR, constants.R_OK)
await mkdir(RUNTIME, { recursive: true })
await copyFile(TARGET_JAR, RUNTIME_JAR)
const checksum = createHash('sha256').update(await readFile(RUNTIME_JAR)).digest('hex')
await writeFile(
  join(RUNTIME, 'checksum.txt'),
  checksum + '  ipss-agent-cmd-1.0.0-uber.jar\n',
  'utf8',
)

console.log('==> Fetch supported java-bridge native packages');
run(process.execPath, [join(ROOT, 'scripts', 'fetch-codex-native-binaries.mjs')])

console.log('==> Validate manifests and shared runtime');
const pluginManifest = await validateJson(join(PLUGIN, 'plugin.json'))
await validateJson(join(PLUGIN, 'mcp.json'))
await validateJson(join(PLUGIN, 'package.json'))
if (pluginManifest.version !== VERSION) throw new Error('plugin manifest version changed during build')
run(process.execPath, ['--check', join(PLUGIN, 'server', 'index.mjs')])
run(process.execPath, ['--check', join(SHARED, 'lib', 'mcp-runtime.js')])

console.log('==> Run Codex plugin integration tests');
run(process.execPath, [join(PLUGIN, 'tests', 'plugin.test.mjs')])

console.log('==> Package the plugin');
run(process.execPath, [join(ROOT, 'scripts', 'package-codex-plugin.mjs')])
console.log('Built InterPSS Agent for Codex ' + VERSION)
