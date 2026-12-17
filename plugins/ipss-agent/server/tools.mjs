import {
  loadedCaseSnapshot,
  readResultCsvPage,
  relativeCasePath,
  resolveCaseArgument,
} from '../shared/lib/index.js'

export const RESULT_UI_URI = 'ui://interpss/result.html'

function errorValue(error) {
  return {
    ok: false,
    error: error && error.message ? error.message : String(error),
    ...(error && error.code ? { code: error.code } : {}),
    ...(error && error.details ? { details: error.details } : {}),
  }
}

function textRender(label) {
  return (args, value) => [{
    type: 'text',
    text: value && value.ok === true
      ? label + '\n' + JSON.stringify(value, null, 2)
      : label + ' failed: ' + String((value && (value.error?.message || value.error)) || 'unknown error'),
  }]
}

export function statusTool(activation) {
  return {
    name: 'interpss_status',
    title: 'Activate or inspect InterPSS',
    description:
      'Activate this Codex MCP process for one absolute iPSS Agent workspace root. '
      + 'The first successful call locks the process to that workspace; start a new chat '
      + 'to work in a different repository. Also reports the bundled runtime, JDK, JVM, and loaded case.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        workspaceRoot: {
          type: 'string',
          description: 'Absolute path to the ipss-agent repository containing wspace/ and config/.',
        },
      },
    },
    annotations: { readOnlyHint: true },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: { workspaceRoot: { type: 'string' } },
      },
      render: textRender('InterPSS status'),
    },
    async execute(args) {
      try {
        return await activation.activate(args.workspaceRoot)
      } catch (error) {
        return errorValue(error)
      }
    },
  }
}

export function jobStatusTool(jobs) {
  return {
    name: 'interpss_job_status',
    title: 'InterPSS job status',
    description:
      'Read an asynchronous InterPSS operation. waitSeconds is bounded to 45 seconds; '
      + 'poll again while status is queued or running. A completed job carries result; '
      + 'a failed job carries an error.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['jobId'],
      properties: {
        jobId: { type: 'string' },
        waitSeconds: { type: 'number', minimum: 0, maximum: 45 },
      },
    },
    annotations: { readOnlyHint: true },
    meta: { ui: { resourceUri: RESULT_UI_URI, visibility: ['model', 'app'] } },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: { workspaceRoot: { type: 'string' } },
      },
      render: (args, value) => {
        if (!value || typeof value !== 'object') return [{ type: 'text', text: String(value ?? '') }]
        const lines = [
          'InterPSS job ' + String(value.jobId || ''),
          'Status: ' + String(value.status || 'unknown'),
          'Stage: ' + String(value.stage || ''),
        ]
        if (typeof value.elapsedMs === 'number') lines.push('Elapsed: ' + value.elapsedMs + ' ms')
        if (value.error?.message) lines.push('Error: ' + value.error.message)
        if (value.result && value.result.converged !== undefined) {
          lines.push('Converged: ' + value.result.converged)
        }
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    async execute(args) {
      try {
        return await jobs.wait(args.jobId, args.waitSeconds === undefined ? 10 : args.waitSeconds)
      } catch (error) {
        return errorValue(error)
      }
    },
  }
}

export function readRowsTool(activation) {
  return {
    name: 'interpss_read_rows',
    title: 'Read InterPSS result rows',
    description:
      'Read one bounded page from a recognized InterPSS result CSV under wspace/data. '
      + 'Sorting is applied to the whole file before slicing. Allowed families are '
      + 'bus, branch, gen, load, contingency, optadj_branch, and optadj_gen.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['path'],
      properties: {
        path: { type: 'string' },
        start: { type: 'number', minimum: 0 },
        limit: { type: 'number', minimum: 1, maximum: 500 },
        sortColumn: { type: 'string' },
        sortDesc: { type: 'boolean' },
        workspaceRoot: {
          type: 'string',
          description: 'Workspace root bound to the result card. Optional for a direct chat call; '
            + 'allows an unactivated MCP process to page the card’s results after a restart.',
        },
      },
    },
    annotations: { readOnlyHint: true },
    meta: { ui: { visibility: ['model', 'app'] } },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: { workspaceRoot: { type: 'string' } },
      },
      render: (args, value) => {
        if (value && value.ok === true) {
          return [{
            type: 'text',
            text: 'InterPSS result page: ' + (value.rows?.length || 0) + ' of '
              + (value.totalRows || 0) + ' rows\nColumns: ' + String(value.header || ''),
          }]
        }
        return textRender('InterPSS result page')(args, value)
      },
    },
    async execute(args) {
      try {
        const active = await activation.readContext(args.workspaceRoot)
        const page = await readResultCsvPage(active.ctx, active.root, args)
        return page && page.ok === true ? { ...page, workspaceRoot: active.root } : page
      } catch (error) {
        return errorValue(error)
      }
    },
  }
}

function caseParent(caseInput) {
  const slash = caseInput.lastIndexOf('/')
  return slash < 0 ? '' : caseInput.slice(0, slash)
}

function caseStem(caseInput) {
  return caseInput.slice(caseInput.lastIndexOf('/') + 1).replace(/\.(ieee|raw|dat)$/i, '')
}

function selectedCase(requested) {
  const wanted = typeof requested === 'string' ? requested.trim() : ''
  if (wanted !== '') return resolveCaseArgument(wanted)
  const current = loadedCaseSnapshot().case
  if (current !== '') return { ok: true, input: current, format: undefined }
  return {
    ok: false,
    error: 'no simulation case is selected; pass `case` or call interpss_case_load first',
  }
}

export function reportTool(activation) {
  return {
    name: 'interpss_generate_report',
    title: 'Generate InterPSS report',
    description:
      'Generate the standard AC Loadflow Markdown report or NERC TPL-001-5 report from '
      + 'existing result CSVs. reportType defaults to NERC when a contingency CSV exists, '
      + 'otherwise ACLF. The report is written beside the case result files.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        case: { type: 'string' },
        reportType: { type: 'string', enum: ['aclf', 'nerc'] },
        displayName: { type: 'string' },
        workspaceRoot: {
          type: 'string',
          description: 'Workspace root bound to the result card. Lets a restarted MCP process '
            + 'reactivate the card’s workspace before generating the report.',
        },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    meta: { ui: { resourceUri: RESULT_UI_URI, visibility: ['model', 'app'] } },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: { workspaceRoot: { type: 'string' } },
      },
      render: (args, value) => {
        if (value && value.ok === true) {
          return [{
            type: 'text',
            text: 'InterPSS report generated\nType: ' + String(value.reportType || '')
              + '\nFile: wspace/' + String(value.reportPath || ''),
          }]
        }
        return textRender('InterPSS report')(args, value)
      },
    },
    async execute(args) {
      try {
        const active = activation.requireActive()
        const resolved = selectedCase(args.case)
        if (resolved.ok !== true) return { ok: false, error: resolved.error }
        const caseInput = resolved.input
        const parent = caseParent(caseInput)
        const stem = caseStem(caseInput)
        const bridge = active.ctx.get('javaBridge')
        if (!bridge || typeof bridge.runReport !== 'function') {
          return { ok: false, error: 'the in-process InterPSS bridge is unavailable' }
        }
        const displayName = typeof args.displayName === 'string' && args.displayName.trim() !== ''
          ? args.displayName.replace(/[\r\n\t'"]/g, ' ').trim()
          : stem
        let reportType = args.reportType
        if (reportType !== 'aclf' && reportType !== 'nerc') {
          const fs = active.ctx.get('fs')
          let hasContingency = false
          try {
            const target = await fs.resolve(active.root + '/wspace/' + parent + '/result/'
              + stem + '_DF_contingency.csv')
            hasContingency = (await fs.stat(target)) !== undefined
          } catch (error) {}
          reportType = hasContingency ? 'nerc' : 'aclf'
        }
        const raw = await bridge.runReport(
          reportType,
          displayName,
          active.root,
          parent + '/result',
          null,
        )
        const parsed = JSON.parse(raw)
        if (!parsed || parsed.ok !== true) {
          return { ok: false, error: parsed?.error || 'InterPSS report generation failed' }
        }
        const resultDir = String(parsed.resultDir || (parent + '/result'))
        const reportFile = reportType === 'nerc'
          ? 'NERC_TPL_001_5_Report.md'
          : 'AC_Loadflow_Report.md'
        return {
          ok: true,
          case: relativeCasePath(active.root + '/wspace/' + caseInput),
          reportType,
          displayName,
          resultDir,
          reportPath: resultDir + '/' + reportFile,
          markdown: String(parsed.markdown || ''),
        }
      } catch (error) {
        return errorValue(error)
      }
    },
  }
}
