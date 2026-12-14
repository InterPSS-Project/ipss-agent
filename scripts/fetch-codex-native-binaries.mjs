#!/usr/bin/env node
import { execFile } from 'node:child_process'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PLUGIN = join(ROOT, 'plugins', 'ipss-agent')
const NODE_MODULES = join(PLUGIN, 'node_modules')
const CACHE = join(ROOT, 'build', 'codex-native-cache')
const VERSION = JSON.parse(await readFile(join(PLUGIN, 'package.json'), 'utf8'))
  .dependencies['java-bridge']
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const PACKAGES = [
  'java-bridge-darwin-arm64',
  'java-bridge-darwin-x64',
  'java-bridge-linux-arm64-gnu',
  'java-bridge-linux-x64-gnu',
  'java-bridge-linux-x64-musl',
  'java-bridge-win32-x64-msvc',
]

await mkdir(CACHE, { recursive: true })
for (const packageName of PACKAGES) {
  const destination = join(NODE_MODULES, packageName)
  try {
    const metadata = JSON.parse(await readFile(join(destination, 'package.json'), 'utf8'))
    if (metadata.version === VERSION) {
      console.log('native  -> ' + packageName + '@' + VERSION + ' (present)')
      continue
    }
  } catch (error) {}

  console.log('native  -> ' + packageName + '@' + VERSION)
  const { stdout } = await execFileAsync(NPM, [
    'pack',
    packageName + '@' + VERSION,
    '--pack-destination',
    CACHE,
    '--json',
  ], {
    cwd: PLUGIN,
    maxBuffer: 10 * 1024 * 1024,
    shell: process.platform === 'win32',
  })
  const packed = JSON.parse(stdout)
  const tarball = join(CACHE, packed[0].filename)
  await rm(destination, { recursive: true, force: true })
  await mkdir(destination, { recursive: true })
  await execFileAsync('tar', [
    '-xzf',
    tarball,
    '--strip-components=1',
    '-C',
    destination,
  ])
  await rm(tarball, { force: true })
}
console.log('All declared Codex java-bridge native packages are present.')
