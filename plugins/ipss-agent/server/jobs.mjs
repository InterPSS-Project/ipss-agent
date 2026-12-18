import { randomUUID } from 'node:crypto'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const TERMINAL_LIMIT = 50
const WAIT_MAX_SECONDS = 45

export class JobQueue {
  constructor({ onLog = () => {} } = {}) {
    this.onLog = onLog
    this.jobs = new Map()
    this.pending = []
    this.running = false
    this.waiters = new Map()
  }

  enqueue({ type, workspaceRoot, input, execute }) {
    const now = new Date().toISOString()
    const job = {
      jobId: `ipss-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`,
      type,
      workspaceRoot,
      input: input || {},
      status: 'queued',
      stage: 'Waiting for the InterPSS bridge',
      createdAt: now,
      startedAt: null,
      finishedAt: null,
      elapsedMs: 0,
      result: null,
      error: null,
    }
    this.jobs.set(job.jobId, job)
    this.pending.push({ job, execute })
    this.persist(job)
    this.schedule()
    return this.snapshot(job)
  }

  schedule() {
    if (this.running) return
    const next = this.pending.shift()
    if (!next) return
    this.running = true
    const { job, execute } = next
    job.status = 'running'
    job.stage = 'Running'
    job.startedAt = new Date().toISOString()
    this.persist(job)
    const started = Date.now()
    Promise.resolve()
      .then(() => execute((stage) => {
        if (typeof stage === 'string' && stage !== '') {
          job.stage = stage
          this.persist(job)
        }
      }))
      .then((result) => {
        job.status = 'completed'
        job.stage = 'Completed'
        job.result = result
      })
      .catch((error) => {
        job.status = 'failed'
        job.stage = 'Failed'
        job.error = {
          message: error && error.message ? error.message : String(error),
          code: error && error.code ? error.code : 'INTERPSS_JOB_FAILED',
        }
      })
      .finally(() => {
        job.elapsedMs = Date.now() - started
        job.finishedAt = new Date().toISOString()
        this.persist(job)
        this.running = false
        for (const done of this.waiters.get(job.jobId) || []) done()
        this.waiters.delete(job.jobId)
        this.prune()
        this.schedule()
      })
  }

  get(jobId) {
    const job = this.jobs.get(jobId)
    if (!job) {
      const error = new Error('unknown InterPSS job: ' + jobId)
      error.code = 'JOB_NOT_FOUND'
      throw error
    }
    return job
  }

  async wait(jobId, seconds = 10) {
    const job = this.get(jobId)
    if (job.status === 'completed' || job.status === 'failed') return this.snapshot(job)
    const bounded = Math.max(0, Math.min(WAIT_MAX_SECONDS, Number(seconds) || 0))
    if (bounded === 0) return this.snapshot(job)
    await new Promise((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        const current = this.waiters.get(jobId) || []
        this.waiters.set(jobId, current.filter((entry) => entry !== finish))
        resolve()
      }
      const timer = setTimeout(finish, bounded * 1000)
      const current = this.waiters.get(jobId) || []
      current.push(finish)
      this.waiters.set(jobId, current)
    })
    return this.snapshot(job)
  }

  snapshot(job) {
    const value = {
      jobId: job.jobId,
      type: job.type,
      workspaceRoot: job.workspaceRoot,
      status: job.status,
      stage: job.stage,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      elapsedMs: job.elapsedMs,
      input: { ...job.input },
    }
    if (job.result !== null) value.result = job.result
    if (job.error !== null) {
      value.ok = false
      value.error = job.error
    } else if (job.status === 'completed') {
      value.ok = true
    }
    return value
  }

  prune() {
    const terminal = [...this.jobs.values()]
      .filter((job) => job.status === 'completed' || job.status === 'failed')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    for (const job of terminal.slice(TERMINAL_LIMIT)) this.jobs.delete(job.jobId)
  }

  async persist(job) {
    if (!job.workspaceRoot) return
    const directory = join(job.workspaceRoot, 'wspace', 'logs', 'ipss', 'jobs')
    const target = join(directory, job.jobId + '.json')
    const temporary = target + '.tmp'
    try {
      await mkdir(directory, { recursive: true })
      await writeFile(temporary, JSON.stringify(this.snapshot(job), null, 2) + '\n', 'utf8')
      await rename(temporary, target)
    } catch (error) {
      this.onLog('job persistence failed for ' + job.jobId + ': '
        + (error && error.message ? error.message : String(error)))
    }
  }
}

export function terminalJob(job) {
  return job && (job.status === 'completed' || job.status === 'failed')
}
