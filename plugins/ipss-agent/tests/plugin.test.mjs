#!/usr/bin/env node
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { access, mkdir, mkdtemp, readdir, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { JobQueue } from '../server/jobs.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const PLUGIN = process.env.IPSS_PLUGIN_ROOT
  ? resolve(process.env.IPSS_PLUGIN_ROOT)
  : resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SERVER = join(PLUGIN, 'server', 'index.mjs')

function parseResult(response) {
  assert.notEqual(response.isError, true, response.content?.[0]?.text || 'tool call failed')
  return response.structuredContent
}

async function waitForJob(client, value) {
  let current = value
  const deadline = Date.now() + 180_000
  while (current && typeof current.jobId === 'string'
    && (current.status === 'queued' || current.status === 'running')) {
    assert.ok(Date.now() < deadline, 'job ' + current.jobId + ' did not finish')
    current = parseResult(await client.callTool('interpss_job_status', {
      jobId: current.jobId,
      waitSeconds: 30,
    }))
  }
  assert.notEqual(current?.status, 'failed', current?.error?.message || 'job failed')
  return current?.result || current
}

function createClient(child) {
  const state = { buffer: '', nextId: 1, pending: new Map(), noise: [], stderr: '' }
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    state.buffer += chunk
    for (;;) {
      const newline = state.buffer.indexOf('\n')
      if (newline < 0) break
      const line = state.buffer.slice(0, newline).trim()
      state.buffer = state.buffer.slice(newline + 1)
      if (line === '') continue
      let message
      try {
        message = JSON.parse(line)
      } catch (error) {
        state.noise.push(line)
        continue
      }
      if (message.id !== undefined && state.pending.has(message.id)) {
        const settle = state.pending.get(message.id)
        state.pending.delete(message.id)
        settle(message)
      }
    }
  })
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk) => { state.stderr += chunk })
  return {
    stderr: () => state.stderr,
    noise: () => state.noise,
    notify(method, params) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
    },
    request(method, params, timeoutMs = 60_000) {
      const id = state.nextId++
      return new Promise((resolveRequest, reject) => {
        const timer = setTimeout(() => {
          state.pending.delete(id)
          reject(new Error('timeout waiting for ' + method + '\n' + state.stderr.slice(-1000)))
        }, timeoutMs)
        state.pending.set(id, (message) => {
          clearTimeout(timer)
          if (message.error) reject(new Error(message.error.message || JSON.stringify(message.error)))
          else resolveRequest(message.result)
        })
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
      })
    },
    callTool(name, args, timeoutMs = 60_000) {
      return this.request('tools/call', { name, arguments: args || {} }, timeoutMs)
    },
  }
}

console.log('1. manifests, skills, and UI script')
const manifest = JSON.parse(await readFile(join(PLUGIN, 'plugin.json'), 'utf8'))
const mcp = JSON.parse(await readFile(join(PLUGIN, 'mcp.json'), 'utf8'))
assert.equal(manifest.name, 'interpss-agent')
assert.equal(manifest.version, '1.2.1')
assert.equal(mcp.mcpServers.interpss.type, 'stdio')
const uiHtml = await readFile(join(PLUGIN, 'ui', 'result.html'), 'utf8')
const uiScript = /<script type="module">([\s\S]*?)<\/script>/.exec(uiHtml)?.[1]
assert.ok(uiScript)
new Function(uiScript)
assert.match(uiHtml, /var\(--color-background-primary, light-dark\(/)
assert.match(uiHtml, /ui\/notifications\/host-context-changed/)
assert.match(uiHtml, /styles\.variables/)
assert.match(uiHtml, /documentRoot\.dataset\.theme/)
assert.match(uiHtml, /await requestOpen\(reportPath\)/)
assert.doesNotMatch(uiHtml, /Send to Codex/)
const formatStart = uiScript.indexOf('function formatDecimal')
const formatEnd = uiScript.indexOf('async function openTable')
assert.ok(formatStart >= 0 && formatEnd > formatStart)
const formatCellValue = new Function(
  uiScript.slice(formatStart, formatEnd) + '\nreturn formatCellValue',
)()
for (const [column, raw, expected] of [
  ['VoltMag', '1.06', '1.0600'],
  ['VoltAng', '-4.71524', '-4.72'],
  ['genP', '250.0', '250.00'],
  ['genP', '650.0', '650.00'],
  ['genP', '0.25730000000000003', '0.26'],
  ['GenP', '0.25730000000000003', '0.2573'],
  ['GenQ', '-0.049400000000000006', '-0.0494'],
  ['GenQMax', '0.449456', '0.4495'],
  ['GenQMin', '-0.303856', '-0.3039'],
  ['AdjustableShuntB', '1.23456', '1.2346'],
  ['AdjustableShuntBMax', '-0.000004', '0.0000'],
  ['AdjustableShuntBMin', '0', '0.0000'],
  ['BusInjP', '-0.20781', '-0.2078'],
  ['BusInjQ', '-0.05888', '-0.0589'],
  ['PFrom2To', '0.679396', '0.6794'],
  ['QFrom2To', '-0.000004', '0.0000'],
  ['LimMvaA', '221.0', '221.00'],
  ['LimMvaB', '254.14999999999998', '254.15'],
  ['LimMvaC', '279.5651', '279.57'],
  ['Flow@FromSide', '0.6874755398394297', '0.6875'],
  ['Loading%', '31.10749049047193', '31.11'],
  ['BasecaseFlowMW', '58.23865741211637', '58.24'],
  ['PostFlowMW', '105.1092', '105.11'],
  ['LineRatingMW', '112.69999999999999', '112.70'],
  ['baseFlowMW', '-827.2444', '-827.24'],
  ['limitMW', '800.0', '800.00'],
  ['LoadingPercent', '93.26457395928672', '93.26'],
  ['adjP', '123.4', '123.40'],
  ['adjP', '-79.71688864850246', '-79.72'],
  ['limitMax', '201.6', '201.60'],
  ['limitMin', '52.900000000000006', '52.90'],
  ['limitMin', '-0.000004', '0.00'],
  ['loadingBeforePct', '93.26490533239632', '93.26'],
  ['shiftedFlowMWAfter', '46.870678941127764', '46.87'],
  ['shiftedFlowMWAfter', '-0.000004', '0.00'],
  ['loadingAfterPct', '92.83802643774965', '92.84'],
  ['LoadP', '0.63039', '0.6304'],
  ['LoadP', '0', '0.0000'],
  ['LoadQ', '0.17861000000000002', '0.1786'],
  ['LoadQ', '0.28676999999999997', '0.2868'],
  ['Name', 'North', 'North'],
]) {
  assert.equal(formatCellValue(column, raw), expected, column)
}
const titleStart = uiScript.indexOf('function titleFor')
const titleEnd = uiScript.indexOf('function badgeFor', titleStart)
assert.ok(titleStart >= 0 && titleEnd > titleStart)
const titleFor = new Function(
  uiScript.slice(titleStart, titleEnd) + '\nreturn titleFor',
)()
assert.equal(titleFor({}, { converged: true, net: 'base' }), 'AC load flow solved (Basecase)')
assert.equal(titleFor({}, { converged: true, net: 'copy' }), 'AC load flow solved (Copy)')
assert.equal(titleFor({}, { converged: true }), 'AC load flow solved')
assert.equal(titleFor({}, { caSummary: 'Threshold=90.0', net: 'base' }), 'InterPSS result (Basecase)')
assert.equal(titleFor({}, { caSummary: 'Threshold=90.0', net: 'copy' }), 'InterPSS result (Copy)')
assert.equal(titleFor({}, { caSummary: 'Threshold=90.0' }), 'InterPSS result')
assert.equal(titleFor({}, { reportType: 'nerc', caSummary: 'Threshold=90.0', net: 'copy' }), 'NERC report generated')
const cardRootStart = uiScript.indexOf('function cardWorkspaceRoot')
const cardRootEnd = uiScript.indexOf('function titleFor', cardRootStart)
assert.ok(cardRootStart >= 0 && cardRootEnd > cardRootStart)
const cardRootWith = (currentData, currentValue, hostContext, window) => new Function(
  'currentData', 'currentValue', 'hostContext', 'window',
  uiScript.slice(cardRootStart, cardRootEnd) + '\nreturn cardWorkspaceRoot',
)(currentData, currentValue, hostContext, window)()
assert.equal(cardRootWith({ workspaceRoot: ROOT }, null, null, {}), ROOT)
assert.equal(cardRootWith(null, { workspaceRoot: ROOT }, null, {}), ROOT)
assert.equal(cardRootWith(null, null, { workspaceRoot: ROOT }, {}), ROOT)
assert.equal(cardRootWith(null, null, { cwd: ROOT }, {}), ROOT)
assert.equal(cardRootWith(null, null, {}, { openai: { workspaceRoot: ROOT } }), ROOT)
assert.equal(cardRootWith(null, null, {}, {}), '')
const callToolStart = uiScript.indexOf('async function callTool')
const callToolEnd = uiScript.indexOf('function showReportMessage', callToolStart)
assert.ok(callToolStart >= 0 && callToolEnd > callToolStart)
const callTool = new Function(
  'bridgeReady', 'rpc', 'cardWorkspaceRoot',
  uiScript.slice(callToolStart, callToolEnd) + '\nreturn callTool',
)(Promise.resolve(), async (method, params) => ({ method, params }), () => ROOT)
const tableCall = await callTool('interpss_read_rows', { path: 'data/example.csv' })
assert.equal(tableCall.params.arguments.workspaceRoot, ROOT)
const reportCall = await callTool('interpss_generate_report', { case: 'data/example.ieee' })
assert.equal(reportCall.params.arguments.workspaceRoot, ROOT)
const statusCall = await callTool('interpss_job_status', { jobId: 'example' })
assert.equal(statusCall.params.arguments.workspaceRoot, undefined)
const skillRoot = join(PLUGIN, 'skills')
const skillDirs = (await readdir(skillRoot, { withFileTypes: true }))
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
assert.equal(skillDirs.length, 17)
for (const name of skillDirs) {
  await access(join(skillRoot, name, 'SKILL.md'))
}
await access(join(skillRoot, 'nerc-report-html', 'scripts', 'generate_nerc_html.py'))
await access(join(skillRoot, 'nerc-report-slides', 'references', 'deck-guidance.md'))

console.log('2. FIFO job queue')
{
  const queue = new JobQueue()
  const order = []
  const first = queue.enqueue({
    type: 'test',
    workspaceRoot: '',
    input: {},
    execute: async () => {
      await new Promise((done) => setTimeout(done, 20))
      order.push('first')
      return { value: 1 }
    },
  })
  const second = queue.enqueue({
    type: 'test',
    workspaceRoot: '',
    input: {},
    execute: async () => {
      order.push('second')
      return { value: 2 }
    },
  })
  await queue.wait(first.jobId, 2)
  await queue.wait(second.jobId, 2)
  assert.deepEqual(order, ['first', 'second'])
}

const temp = await mkdtemp(join(tmpdir(), 'ipss-codex-test-'))
let escapeLink = ''
const otherWorkspace = join(temp, 'other-workspace')
await mkdir(join(otherWorkspace, 'wspace'), { recursive: true })
await mkdir(join(otherWorkspace, 'config'), { recursive: true })
await writeFile(join(otherWorkspace, 'README.md'), '# iPSS Agent\n', 'utf8')

const child = spawn(process.execPath, [SERVER], {
  cwd: PLUGIN,
  stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, IPSS_XMX: process.env.IPSS_XMX || '2g' },
})
const client = createClient(child)
const childExit = new Promise((resolveExit) => child.on('exit', resolveExit))

try {
  console.log('3. MCP handshake and catalog')
  const initialize = await client.request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'ipss-codex-plugin-test', version: '1.1.1' },
  }, 30_000)
  assert.equal(initialize.serverInfo.name, 'interpss-codex')
  client.notify('notifications/initialized', {})

  const listed = await client.request('tools/list', {})
  const names = listed.tools.map((tool) => tool.name)
  assert.deepEqual(names, [
    'interpss_status',
    'interpss_case_load',
    'interpss_case_copy',
    'interpss_network_info',
    'interpss_run_aclf',
    'interpss_case_summary',
    'interpss_run_gvy',
    'interpss_run_ca',
    'interpss_case_optadj',
    'ipss_onto_get_network_entity',
    'ipss_onto_get_neighborhood',
    'ipss_onto_get_contingency_context',
    'ipss_onto_get_voltage_context',
    'ipss_onto_get_sensitivity',
    'ipss_onto_get_redispatch_context',
    'ipss_onto_get_substation',
    'ipss_onto_get_study_context',
    'ipss_onto_get_aclf_context',
    'ipss_onto_get_optadj_result',
    'interpss_job_status',
    'interpss_generate_report',
    'interpss_read_rows',
  ])
  const vocabulary = JSON.parse(await readFile(join(PLUGIN, 'ontology', 'interpss-vocabulary.schema.json'), 'utf8'))
  assert.equal(vocabulary.vocabularyVersion, 2)
  const processes = JSON.parse(await readFile(join(PLUGIN, 'ontology', 'interpss-processes.json'), 'utf8'))
  assert.equal(processes.vocabularyVersion, 2)
  assert.equal(processes.processes.length, 11)
  assert.equal(vocabulary.contractVersion, 6)
  const entitySchema = listed.tools.find((entry) => entry.name === 'ipss_onto_get_network_entity').inputSchema
  assert.deepEqual(entitySchema.required, ['entityType', 'id'])
  assert.ok(entitySchema.properties.entityType.enum.includes('Bus'))
  const neighborhoodSchema = listed.tools.find((entry) => entry.name === 'ipss_onto_get_neighborhood').inputSchema
  assert.deepEqual(neighborhoodSchema.required, ['entityType', 'id'])
  assert.deepEqual(neighborhoodSchema.properties.entityType.enum, ['Bus', 'Branch', 'Generator', 'Load', 'Substation', 'NBNode'])
  const jarListing = execFileSync('jar', ['tf', join(PLUGIN, 'runtime', 'ipss-agent-cmd-1.0.0-uber.jar')], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  })
  assert.match(jarListing, /org\/interpss\/agent\/query\/StudyQuery\.class/)
  assert.match(jarListing, /org\/interpss\/agent\/query\/QueryContract\.class/)
  assert.match(jarListing, /org\/interpss\/agent\/query\/ProcessQuery\.class/)
  assert.ok(names.every((name) => {
    const tool = listed.tools.find((entry) => entry.name === name)
    return tool.description && tool.inputSchema?.type === 'object'
  }))
  assert.ok(names.every((name) => {
    const tool = listed.tools.find((entry) => entry.name === name)
    return tool.outputSchema?.properties?.workspaceRoot?.type === 'string'
  }))
  assert.equal(listed.tools.find((tool) => tool.name === 'interpss_read_rows')
    .inputSchema.properties.workspaceRoot.type, 'string')
  assert.equal(listed.tools.find((tool) => tool.name === 'interpss_generate_report')
    .inputSchema.properties.workspaceRoot.type, 'string')
  const resources = await client.request('resources/list', {})
  assert.equal(resources.resources[0].uri, 'ui://interpss/result.html')
  const resource = await client.request('resources/read', { uri: 'ui://interpss/result.html' })
  assert.match(resource.contents[0].text, /InterPSS Result/)

  console.log('4. workspace activation')
  const before = await client.callTool('interpss_case_load', {
    case: 'data/ieee/Ieee14Bus/ieee14.ieee',
  })
  assert.equal(before.isError, true)
  assert.equal(before.structuredContent.code, 'WORKSPACE_NOT_ACTIVATED')
  const status = parseResult(await client.callTool('interpss_status', { workspaceRoot: ROOT }))
  assert.equal(status.workspaceRoot, ROOT)
  assert.equal(status.runtimeSource, 'bundled')
  const repeatedStatus = parseResult(await client.callTool('interpss_status', {}))
  assert.equal(repeatedStatus.workspaceRoot, ROOT)
  const locked = await client.callTool('interpss_status', { workspaceRoot: otherWorkspace })
  assert.equal(locked.isError, true)
  assert.equal(locked.structuredContent.code, 'WORKSPACE_LOCKED')

  console.log('5. IEEE 14 load and ACLF')
  const loaded = await waitForJob(client, parseResult(await client.callTool('interpss_case_load', {
    case: 'data/ieee/Ieee14Bus/ieee14.ieee',
  }, 60_000)))
  assert.equal(loaded.busCount, 14)
  assert.equal(loaded.branchCount, 20)
  assert.equal(loaded.workspaceRoot, ROOT)
  const aclf = await waitForJob(client, parseResult(await client.callTool('interpss_run_aclf', {}, 60_000)))
  assert.equal(aclf.converged, true)
  assert.ok(aclf.files.includes('ieee14_DF_bus.csv'))
  assert.equal(aclf.workspaceRoot, ROOT)

  console.log('6. result paging, path defense, and report')
  const rows = parseResult(await client.callTool('interpss_read_rows', {
    path: aclf.resultDir + '/ieee14_DF_bus.csv',
    limit: 5,
  }))
  assert.equal(rows.rows.length, 5)
  assert.ok(rows.totalRows >= 14)
  assert.equal(rows.workspaceRoot, ROOT)
  const lockedRows = await client.callTool('interpss_read_rows', {
    path: aclf.resultDir + '/ieee14_DF_bus.csv',
    workspaceRoot: otherWorkspace,
  })
  assert.equal(lockedRows.isError, true)
  assert.equal(lockedRows.structuredContent.code, 'WORKSPACE_LOCKED')
  const rejected = await client.callTool('interpss_read_rows', {
    path: 'data/../../README.md',
  })
  assert.equal(rejected.isError, true)
  if (process.platform !== 'win32') {
    escapeLink = join(ROOT, 'wspace', 'data', 'ieee', 'Ieee14Bus', 'result', 'escape_DF_bus.csv')
    await unlink(escapeLink).catch(() => {})
    try {
      await symlink(join(ROOT, 'README.md'), escapeLink)
      const escaped = await client.callTool('interpss_read_rows', {
        path: 'data/ieee/Ieee14Bus/result/escape_DF_bus.csv',
      })
      assert.equal(escaped.isError, true)
      assert.match(escaped.structuredContent.error, /outside the active workspace|escapes wspace/)
    } finally {
      await unlink(escapeLink).catch(() => {})
      escapeLink = ''
    }
  }
  const report = await waitForJob(client, parseResult(await client.callTool(
    'interpss_generate_report',
    { case: aclf.case, reportType: 'aclf' },
    60_000,
  )))
  assert.equal(report.reportType, 'aclf')
  assert.match(report.reportPath, /AC_Loadflow_Report\.md$/)
  assert.equal(report.workspaceRoot, ROOT)
  const lockedReport = await client.callTool('interpss_generate_report', {
    case: aclf.case,
    reportType: 'aclf',
    workspaceRoot: otherWorkspace,
  })
  assert.equal(lockedReport.isError, true)
  assert.equal(lockedReport.structuredContent.code, 'WORKSPACE_LOCKED')

  assert.deepEqual(client.noise(), [], 'stdout contained non-JSON-RPC output')
  console.log('7. shutdown')
  child.stdin.end()
  const exit = await Promise.race([
    childExit,
    new Promise((resolveTimeout) => setTimeout(() => resolveTimeout('timeout'), 8_000)),
  ])
  assert.notEqual(exit, 'timeout')

  console.log('8. result card resumes after an MCP process restart')
  const coldChild = spawn(process.execPath, [SERVER], {
    cwd: PLUGIN,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, IPSS_XMX: process.env.IPSS_XMX || '2g' },
  })
  const coldClient = createClient(coldChild)
  const coldExit = new Promise((resolveExit) => coldChild.on('exit', resolveExit))
  try {
    await coldClient.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'ipss-cold-card-test', version: '1.1.1' },
    }, 30_000)
    coldClient.notify('notifications/initialized', {})
    const dormant = await coldClient.callTool('interpss_read_rows', {
      path: aclf.resultDir + '/ieee14_DF_bus.csv',
      limit: 2,
    })
    assert.equal(dormant.isError, true)
    assert.equal(dormant.structuredContent.code, 'WORKSPACE_NOT_ACTIVATED')
    const resumed = parseResult(await coldClient.callTool('interpss_read_rows', {
      path: aclf.resultDir + '/ieee14_DF_bus.csv',
      limit: 2,
      workspaceRoot: aclf.workspaceRoot,
    }))
    assert.equal(resumed.rows.length, 2)
    assert.equal(resumed.workspaceRoot, ROOT)
    const stillDormant = await coldClient.callTool('interpss_read_rows', {
      path: aclf.resultDir + '/ieee14_DF_bus.csv',
      limit: 2,
    })
    assert.equal(stillDormant.isError, true)
    assert.equal(stillDormant.structuredContent.code, 'WORKSPACE_NOT_ACTIVATED')
    const resumedReport = await waitForJob(coldClient, parseResult(await coldClient.callTool(
      'interpss_generate_report',
      { case: aclf.case, reportType: 'aclf', workspaceRoot: aclf.workspaceRoot },
      60_000,
    )))
    assert.equal(resumedReport.reportType, 'aclf')
    assert.equal(resumedReport.workspaceRoot, ROOT)
    const reactivated = parseResult(await coldClient.callTool('interpss_status', {}))
    assert.equal(reactivated.activated, true)
    assert.equal(reactivated.workspaceRoot, ROOT)
  } finally {
    coldChild.stdin.end()
    await Promise.race([
      coldExit,
      new Promise((resolveTimeout) => setTimeout(() => resolveTimeout('timeout'), 8_000)),
    ])
    if (!coldChild.killed) coldChild.kill('SIGTERM')
  }

  console.log('9. missing Java error')
  const noJavaChild = spawn(process.execPath, [SERVER], {
    cwd: PLUGIN,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      PATH: join(temp, 'definitely-not-a-path'),
      JAVA_HOME: join(temp, 'definitely-not-a-java-home'),
    },
  })
  const noJavaClient = createClient(noJavaChild)
  const noJavaExit = new Promise((resolveExit) => noJavaChild.on('exit', resolveExit))
  try {
    await noJavaClient.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'ipss-no-java-test', version: '1.1.1' },
    }, 30_000)
    noJavaClient.notify('notifications/initialized', {})
    const missingJava = await noJavaClient.callTool('interpss_status', { workspaceRoot: ROOT })
    assert.equal(missingJava.isError, true)
    assert.equal(missingJava.structuredContent.code, 'JAVA_NOT_FOUND')
  } finally {
    noJavaChild.stdin.end()
    await Promise.race([
      noJavaExit,
      new Promise((resolveTimeout) => setTimeout(resolveTimeout, 8_000)),
    ])
    if (!noJavaChild.killed) noJavaChild.kill('SIGTERM')
  }
} finally {
  if (!child.killed) child.kill('SIGTERM')
  if (escapeLink !== '') await unlink(escapeLink).catch(() => {})
  await rm(temp, { recursive: true, force: true })
}

console.log('\nAll Codex plugin checks passed.')
