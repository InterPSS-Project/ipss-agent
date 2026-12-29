#!/usr/bin/env node
// One-shot caller for the Phase 1 read-only tools, used by the three-arm test.
// Uses the Codex plugin MCP server because that tree already has java-bridge.
//
//   node scripts/ontology-p1-tool.mjs --prepare-ieee39 ipss_onto_get_network_entity '{"entityType":"Bus","id":"Bus16"}'
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SERVER = join(ROOT, 'plugins', 'ipss-agent', 'server', 'index.mjs')
const argv = process.argv.slice(2)
const prepareIeee39 = argv[0] === '--prepare-ieee39'
const name = prepareIeee39 ? argv[1] : argv[0]
const rawArgs = (prepareIeee39 ? argv[2] : argv[1]) === undefined ? '{}' : (prepareIeee39 ? argv[2] : argv[1])
if (!name) {
  console.error('usage: node scripts/ontology-p1-tool.mjs [--prepare-ieee39] <tool> [json-args]')
  process.exit(2)
}
const args = JSON.parse(rawArgs)

const child = spawn(process.execPath, [SERVER], {
  cwd: join(ROOT, 'plugins', 'ipss-agent'),
  stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, IPSS_XMX: process.env.IPSS_XMX || '2g' },
})

let buffer = ''
let nextId = 1
const pending = new Map()
child.stdout.setEncoding('utf8')
child.stdout.on('data', (chunk) => {
  buffer += chunk
  for (;;) {
    const nl = buffer.indexOf('\n')
    if (nl < 0) break
    const line = buffer.slice(0, nl).trim()
    buffer = buffer.slice(nl + 1)
    if (line === '') continue
    const message = JSON.parse(line)
    if (message.id !== undefined && pending.has(message.id)) {
      pending.get(message.id)(message)
      pending.delete(message.id)
    }
  }
})
child.stderr.setEncoding('utf8')
let stderr = ''
child.stderr.on('data', (chunk) => { stderr += chunk })

function request(method, params, timeoutMs = 120000) {
  const id = nextId++
  const payload = { jsonrpc: '2.0', id, method }
  if (params !== undefined) payload.params = params
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error('timeout waiting for ' + method + (stderr ? ': ' + stderr.slice(-600) : '')))
    }, timeoutMs)
    pending.set(id, (message) => {
      clearTimeout(timer)
      resolve(message)
    })
    child.stdin.write(JSON.stringify(payload) + '\n')
  })
}

async function callTool(tool, toolArgs, timeoutMs) {
  const reply = await request('tools/call', { name: tool, arguments: toolArgs }, timeoutMs)
  if (reply.error) throw new Error(JSON.stringify(reply.error))
  const result = reply.result || {}
  if (result.isError) {
    throw new Error(JSON.stringify(result.structuredContent || result.content || result))
  }
  return result.structuredContent || result
}

try {
  const initialize = await request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'ontology-p1-tool', version: '0.0.0' },
  })
  if (initialize.error) throw new Error(JSON.stringify(initialize.error))
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
  await callTool('interpss_status', { workspaceRoot: ROOT })
  if (prepareIeee39) {
    const ieee39 = 'data/ieee/ieee39/ieee39.ieee'
    await callTool('interpss_case_load', { case: ieee39 })
    await callTool('interpss_run_gvy', { case: ieee39, script: 'ieee39_limit_setup.gvy', reload: true })
    await callTool('interpss_run_aclf', { case: ieee39 }, 240000)
  }
  const value = await callTool(name, args)
  console.log(JSON.stringify(value, null, 2))
} catch (error) {
  console.error(error && error.message ? error.message : String(error))
  if (stderr.trim() !== '') console.error(stderr.slice(-600))
  process.exitCode = 1
} finally {
  child.stdin.end()
  setTimeout(() => child.kill('SIGTERM'), 2000).unref()
}
