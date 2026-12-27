#!/usr/bin/env node
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { serveStdio } from '@modelcontextprotocol/server/stdio'

import { createChatToolDefinitions } from '../shared/lib/index.js'
import { createSerialQueue } from '../shared/lib/headless.js'
import { createInterpssMcpServer } from '../shared/lib/mcp-runtime.js'
import { JobQueue, terminalJob } from './jobs.mjs'
import {
  RESULT_UI_URI,
  jobStatusTool,
  readRowsTool,
  reportTool,
  statusTool,
} from './tools.mjs'
import { ActivationManager } from './workspace.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const UI_PATH = join(ROOT, 'ui', 'result.html')
const PACKAGE_VERSION = JSON.parse(
  await readFile(join(ROOT, 'package.json'), 'utf8'),
).version
const LONG_RUNNING = new Set([
  'interpss_case_load',
  'interpss_run_aclf',
  'interpss_run_ca',
  'interpss_case_optadj',
  'interpss_run_gvy',
  'interpss_generate_report',
])
const TITLES = {
  interpss_case_load: 'Load InterPSS case',
  interpss_case_copy: 'Copy InterPSS case',
  interpss_network_info: 'InterPSS network information',
  interpss_run_aclf: 'Run InterPSS AC load flow',
  interpss_case_summary: 'Summarize InterPSS case',
  interpss_run_gvy: 'Apply InterPSS Groovy script',
  interpss_run_ca: 'Run InterPSS contingency analysis',
  interpss_case_optadj: 'Run InterPSS generator redispatch',
  ipss_ontology_get_network_entity: 'Read InterPSS network entity',
  ipss_ontology_get_neighborhood: 'Read InterPSS neighborhood',
  ipss_ontology_get_contingency_context: 'Read InterPSS contingency context',
  ipss_ontology_get_voltage_context: 'Read InterPSS voltage context',
  ipss_ontology_get_sensitivity: 'Read InterPSS sensitivity',
  ipss_ontology_get_redispatch_context: 'Read InterPSS redispatch context',
  ipss_ontology_get_substation: 'Read InterPSS substation',
  ipss_ontology_get_study_context: 'Read InterPSS study context',
  ipss_ontology_get_aclf_context: 'Read InterPSS ACLF context',
  ipss_ontology_get_optadj_result: 'Read InterPSS OptAdj result',
}
const DESCRIPTIVE_SUFFIX =
  ' In the Codex adapter, JVM-intensive operations may return a jobId; '
  + 'poll interpss_job_status until completed or failed.'

let logFilePath = ''
function note(line) {
  const text = '[interpss-codex] ' + line + '\n'
  try { process.stderr.write(text) } catch (error) {}
  if (logFilePath !== '') {
    import('node:fs').then(({ appendFileSync }) => {
      try { appendFileSync(logFilePath, text) } catch (error) {}
    }).catch(() => {})
  }
}

console.log = console.error
console.info = console.error
if (process.env.IPSS_CODEX_LOG) logFilePath = process.env.IPSS_CODEX_LOG

const activation = new ActivationManager({ onLog: note })
const proxyContext = {
  get(name) {
    return activation.ctx ? activation.ctx.get(name) : undefined
  },
}
const bridgeQueue = createSerialQueue()
const jobs = new JobQueue({ onLog: note })

const WORKSPACE_ROOT_OUTPUT = {
  type: 'string',
  description: 'Absolute workspace root this result belongs to; interactive result cards send it '
    + 'back so table and report actions survive an MCP process restart.',
}

function outputWithWorkspaceRoot(output, open = false) {
  if (!output || typeof output !== 'object') return output
  const schema = output.schema
  if (!schema || typeof schema !== 'object') return output
  if (open) {
    return {
      ...output,
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          ...(schema.properties || {}),
          workspaceRoot: WORKSPACE_ROOT_OUTPUT,
        },
      },
    }
  }
  if (schema.type !== 'object') return output
  return {
    ...output,
    schema: {
      ...schema,
      properties: {
        ...(schema.properties || {}),
        workspaceRoot: WORKSPACE_ROOT_OUTPUT,
      },
    },
  }
}

function decorateCanonical(definition) {
  let readOnly = false
  try {
    const call = typeof definition.presentCall === 'function' ? definition.presentCall({}) : null
    readOnly = Boolean(call && call.kind === 'read')
  } catch (error) {}
  const destructive = definition.name === 'interpss_run_gvy'
    || definition.name === 'interpss_case_optadj'
  return {
    ...definition,
    title: TITLES[definition.name] || definition.name,
    description: definition.description + (LONG_RUNNING.has(definition.name) ? DESCRIPTIVE_SUFFIX : ''),
    output: outputWithWorkspaceRoot(definition.output, LONG_RUNNING.has(definition.name)),
    annotations: {
      readOnlyHint: readOnly,
      destructiveHint: destructive,
      openWorldHint: false,
    },
    meta: {
      ...(definition.meta || {}),
      ui: {
        resourceUri: RESULT_UI_URI,
        visibility: ['model', 'app'],
      },
    },
  }
}

const canonicalDefinitions = createChatToolDefinitions(proxyContext).map(decorateCanonical)
const definitions = [
  statusTool(activation),
  ...canonicalDefinitions,
  jobStatusTool(jobs),
  reportTool(activation),
  readRowsTool(activation),
]

function structuredError(error) {
  return {
    ok: false,
    error: error && error.message ? error.message : String(error),
    ...(error && error.code ? { code: error.code } : {}),
    ...(error && error.details ? { details: error.details } : {}),
  }
}

function attachWorkspaceRoot(value, root) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  if (value.ok === false || value.workspaceRoot !== undefined) return value
  return { ...value, workspaceRoot: root }
}

async function executeDefinition(definition, args) {
  if (definition.name === 'interpss_status') {
    return await definition.execute(args, { agent: { id: 'codex' } })
  }
  if (definition.name === 'interpss_job_status') {
    return await definition.execute(args, { agent: { id: 'codex' } })
  }
  if (definition.name === 'interpss_read_rows') {
    return await definition.execute(args, { agent: { id: 'codex' } })
  }
  const report = definition.name === 'interpss_generate_report'
    && typeof args.workspaceRoot === 'string'
    && args.workspaceRoot.trim() !== ''
  if (report) {
    try {
      await activation.activate(args.workspaceRoot)
    } catch (error) {
      return structuredError(error)
    }
  }
  let active
  try {
    active = activation.requireActive()
  } catch (error) {
    return structuredError(error)
  }

  const run = () => bridgeQueue(
    async () => attachWorkspaceRoot(
      await definition.execute(args, { agent: { id: 'codex' } }),
      active.root,
    ),
  )
  if (!LONG_RUNNING.has(definition.name)) return await run()

  const job = jobs.enqueue({
    type: definition.name,
    workspaceRoot: active.root,
    input: args,
    execute: run,
  })
  const current = await jobs.wait(job.jobId, 45)
  if (!terminalJob(current)) return current
  if (current.status === 'completed') return current.result
  return current
}

const { server, tools } = createInterpssMcpServer({
  name: 'interpss-codex',
  version: PACKAGE_VERSION,
  instructions:
    'InterPSS power-system simulation for Codex Desktop. Call interpss_status with an '
    + 'absolute workspaceRoot before the first simulation. The process locks to that '
    + 'workspace. Simulation tools use the loaded case when `case` is omitted. Long '
    + 'operations may return a jobId; poll interpss_job_status. Result cards can page '
    + 'CSV tables and generate ACLF or NERC reports.',
  definitions,
  capabilities: { tools: {}, resources: {} },
  execute: executeDefinition,
  onLog: note,
})

server.setRequestHandler('resources/list', async () => ({
  resources: [{
    uri: RESULT_UI_URI,
    name: 'interpss-result',
    title: 'InterPSS Result',
    description: 'Interactive InterPSS result, table, job, and report card',
    mimeType: 'text/html;profile=mcp-app',
    _meta: {
      ui: {
        prefersBorder: false,
        csp: { connectDomains: [], resourceDomains: [] },
      },
      'openai/ui': { availableDisplayModes: ['inline'] },
    },
  }],
}))

server.setRequestHandler('resources/read', async (request) => {
  if (!request?.params || request.params.uri !== RESULT_UI_URI) {
    throw new Error('Unknown InterPSS UI resource: ' + String(request?.params?.uri || ''))
  }
  const html = await readFile(UI_PATH, 'utf8')
  return {
    contents: [{
      uri: RESULT_UI_URI,
      mimeType: 'text/html;profile=mcp-app',
      text: html,
      _meta: {
        ui: {
          prefersBorder: false,
          csp: { connectDomains: [], resourceDomains: [] },
        },
        'openai/ui': { availableDisplayModes: ['inline'] },
      },
    }],
  }
})

const handle = serveStdio(() => server, {
  onerror: (error) => note('transport error: ' + (error?.message || String(error))),
})

process.on('SIGINT', () => handle.close().finally(() => process.exit(0)))
process.on('SIGTERM', () => handle.close().finally(() => process.exit(0)))
process.on('uncaughtException', (error) => note('uncaught: ' + (error?.stack || String(error))))
process.on('unhandledRejection', (error) => note('unhandled: ' + (error?.stack || String(error))))
process.stdin.on('end', () => setTimeout(() => process.exit(0), 100))

note('serving ' + tools.length + ' tools and ' + RESULT_UI_URI)
