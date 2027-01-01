import {
  acceptStopReceipt, computeApprovalDigest, fromStopResponse, parse, validateStop,
  type ApprovalDecision, type ApprovalRequest, type Job,
} from '@pikachu/contracts'
import { canDecide, type AgentDemo, type Run } from './agent'
import { ApiError } from './api'
import type { ApiRunner } from './apiRunner'
import { previewJob } from './simulationClient'

type Stop = NonNullable<Run['pending']>

function failure(error: unknown) {
  if (!(error instanceof ApiError))
    return 'Could not verify the API simulation. Check the connection and refresh.'
  const reasons: Record<number, string> = {
    401: 'Sign in to the local API again.',
    403: 'This session cannot access that preview.',
    404: 'Preview unavailable. Refresh previews.',
    409: 'The request was used, expired or changed. Refresh before reviewing again.',
    422: 'The API rejected an invalid request.',
    429: 'Preview limit reached. Stop an unfinished preview.',
    503: 'Service unavailable. The operator switch or missing approval keys may block decisions.',
  }
  return 'HTTP ' + error.status + ' · ' + (reasons[error.status] ?? 'Request failed.')
}

// One selected simulation per workspace. The API owns the Job. Only the
// correlated command reply can release a local Stop fence.
export class Simulation {
  enabled = false
  run: Run | undefined
  jobs: Job[] = []
  offset = 0
  notice = ''
  listError = ''
  creating = false
  private generation = 0
  private listeners = new Set<() => void>()
  private work?: AbortController
  private list?: AbortController
  private createKey = ''
  private haltCreation: Stop['origin'] | undefined
  private expectedDecision: ApprovalDecision['decision'] | undefined
  private digest = ''
  private runner: ApiRunner
  private agent: AgentDemo
  private storage: string
  private lastKey = 0
  private restored = false
  damaged = false

  constructor(runner: ApiRunner, agent: AgentDemo, scope: string) {
    this.runner = runner
    this.agent = agent
    this.storage = 'pebble.simulation.stop.' + scope
    try {
      const saved = JSON.parse(localStorage.getItem(this.storage) ?? 'null')
      if (saved === null) return
      if (!Number.isSafeInteger(saved.key) || saved.key < 0 || saved.key >= Number.MAX_SAFE_INTEGER)
        throw Error()
      this.lastKey = saved.key
      if (saved.creation) {
        const { key, origin } = saved.creation
        if (saved.pending || typeof key !== 'string' || !/^preview:[a-f0-9-]{36}$/.test(key) ||
            !['workspace', 'companion_launcher', 'native_tray'].includes(origin)) throw Error()
        this.createKey = key
        this.haltCreation = origin
        this.enabled = true
      } else if (saved.pending) {
        const job = previewJob(saved.job)
        const pending = parse('StopKillCommand', saved.pending)
        if (!('job_id' in pending) || pending.client_command_key !== this.lastKey ||
            job.state !== 'needs_input') throw Error()
        this.run = { job: validateStop(job, pending, this.lastKey - 1).job, events: [], pending, retry: true }
        this.restored = true
        this.enabled = true
      }
    } catch {
      this.damaged = true
      this.enabled = true
    }
  }

  snapshot = () => this.generation
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  private notify() {
    this.generation++
    this.listeners.forEach((listener) => listener())
  }
  attach = () => {
    const remove = this.agent.subscribe(() => {
      if (this.agent.listenerHealth() === 'unavailable') this.stop('workspace')
    })
    const halt = () => this.stop('native_tray')
    window.addEventListener('pebble:tray-halt', halt)
    return () => {
      remove()
      window.removeEventListener('pebble:tray-halt', halt)
      this.work?.abort()
      this.list?.abort()
    }
  }

  get pendingCreationStop() {
    return this.haltCreation !== undefined
  }
  private get healthy() {
    return this.agent.canRun && !this.runner.recoveryBlocked &&
      !this.runner.tasks.some((t) => t.remote?.stopFence)
  }
  get canRecoverCreation() {
    return this.pendingCreationStop && !this.creating && this.healthy
  }
  get safe() {
    return this.healthy && !this.damaged && !this.pendingCreationStop && !this.run?.pending
  }
  get active() {
    return this.creating || this.pendingCreationStop || this.run?.job.state === 'needs_input' || !!this.run?.pending
  }
  get busy() {
    return !!this.run?.busy || this.creating
  }
  switchMode(enabled: boolean) {
    if (this.active || this.busy || this.damaged || this.haltCreation) return
    const local = this.agent.snapshot()
    if (local && !['completed', 'stopped'].includes(local.job.state)) return
    this.enabled = enabled
    this.notify()
    if (enabled) void this.discover(0)
  }

  async discover(offset = this.offset) {
    this.list?.abort()
    const request = this.list = new AbortController()
    try {
      const jobs = await this.runner.workspace.previews(offset, request.signal)
      if (request.signal.aborted) return
      this.jobs = jobs
      this.offset = offset
      this.listError = ''
    } catch (error) {
      if (request.signal.aborted) return
      this.listError = failure(error)
    }
    this.notify()
  }

  private async operation(work: (signal: AbortSignal) => Promise<void>) {
    this.work?.abort()
    const controller = this.work = new AbortController()
    const { signal } = controller
    this.notice = ''
    this.notify()
    const timer = setTimeout(() => {
      if (signal.aborted) return
      controller.abort()
      this.finish('API request timed out. Refresh or retry.')
    }, 10000)
    try {
      await work(signal)
      if (!signal.aborted) this.finish(this.notice)
    } catch (error) {
      if (!signal.aborted) this.finish(failure(error))
    } finally {
      clearTimeout(timer)
    }
  }
  private finish(message: string) {
    this.notice = message
    this.creating = false
    if (this.run) this.run = { ...this.run, busy: false, retry: !!this.run.pending }
    this.notify()
  }

  start() {
    if (!this.enabled || !this.safe || this.busy || this.active) return
    this.createKey ||= 'preview:' + crypto.randomUUID()
    this.create()
  }

  private create() {
    this.creating = true
    this.expectedDecision = undefined
    this.run = undefined
    void this.operation(async (signal) => {
      const job = await this.runner.workspace.createPreview(this.createKey, signal)
      if (signal.aborted) return
      this.creating = false
      if (this.haltCreation && job.state !== 'needs_input') throw Error('Cannot correlate Stop')
      this.createKey = ''
      this.run = { job, events: [], busy: true }
      if (this.haltCreation) {
        const origin = this.haltCreation
        this.haltCreation = undefined
        return this.stop(origin)
      }
      this.notify()
      await this.replay(signal)
    })
  }

  open(job: Job) {
    if (this.active || this.busy || !this.enabled) return
    this.expectedDecision = undefined
    this.run = { job, events: [] }
    this.refresh()
  }

  refresh() {
    const run = this.run
    if (!run || this.busy) return
    this.run = { job: run.job, events: run.events, busy: true,
      ...(run.pending ? { pending: run.pending, retry: true } : {}) }
    void this.operation((signal) => this.replay(signal))
  }

  private async replay(signal: AbortSignal, receipt?: Job, prefix?: Run['events']) {
    const run = this.run!
    const api = this.runner.workspace
    const next = await api.steps(receipt ?? run.job, prefix ?? run.events, signal)
    if (signal.aborted) return
    if (run.pending) {
      // Even a complete stopped stream is observational. Preserve the original
      // revision, cursor and command used to verify a retried receipt.
      this.run = { ...run, events: next.events }
      return
    }
    if (this.expectedDecision && next.job.state !== 'stopped' &&
        next.events.at(-1)?.type !== (this.expectedDecision === 'approve' ? 'blocked' : 'stopped'))
      throw Error('Decision result mismatch')
    this.jobs = this.jobs.map(job => job.job_id === next.job.job_id ? next.job : job)
    this.run = { ...next, busy: true }
    this.notify()
    if (next.job.state !== 'needs_input' || !this.safe) return
    const record = await api.approval(next.job, signal)
    if (signal.aborted || !this.safe) return
    this.digest = record.action_digest
    this.run = { ...next, request: record.request }
  }

  decide(request: ApprovalRequest, decision: ApprovalDecision['decision']) {
    const run = this.run
    if (!this.enabled || !this.safe || this.busy || !run || run.request !== request) return
    const permit = this.agent.watcherPermit()
    const { job, events } = run
    this.run = { job, events, busy: true }
    void this.operation(async (signal) => {
      // Web Crypto yields. Never submit a different proposal from the one hashed.
      const reviewed = JSON.stringify(request)
      const digest = await computeApprovalDigest(request)
      if (signal.aborted) return
      const now = Date.now()
      if (digest !== this.digest || JSON.stringify(request) !== reviewed ||
          !this.safe || permit !== this.agent.watcherPermit() ||
          !canDecide(job, request, now)) throw Error('Approval changed')
      const receipt = await this.runner.workspace.decision({
        approval_id: request.approval_id, job_id: job.job_id, job_revision: job.version,
        decision, decided_at_utc: new Date(now).toISOString(),
      }, signal)
      if (signal.aborted) return
      // Keep Stop reachable until both the decision and its terminal steps
      // have been verified. A Stop racing a decision is valid at revision 1.
      this.expectedDecision = decision
      await this.replay(signal, receipt)
    })
  }

  stop(origin: Stop['origin']) {
    if (!this.enabled) return
    if (this.creating && !this.haltCreation) {
      this.haltCreation = origin
      this.persist({ creation: { key: this.createKey, origin } })
      this.notify()
      return
    }
    const run = this.run
    if (!run || run.pending || run.job.state !== 'needs_input') return
    const pending: Stop = {
      origin, job_id: run.job.job_id, job_revision: run.job.version,
      requested_at_utc: new Date().toISOString(),
      client_command_key: Math.max(Date.now(), this.lastKey + 1),
    }
    const { job } = validateStop(run.job, pending, this.lastKey)
    this.run = { job, pending, events: run.events }
    this.lastKey = pending.client_command_key
    this.persist({ job: run.job, pending })
    this.sendStop()
  }

  private persist(fields: object) {
    try {
      localStorage.setItem(this.storage, JSON.stringify({ key: this.lastKey, ...fields }))
    } catch {
      // Still attempt an immediate Stop if storage fails.
      this.damaged = true
    }
  }

  retry() {
    if (this.canRecoverCreation) return this.create()
    if (this.run?.pending && this.run.retry) this.sendStop()
  }
  private sendStop() {
    const { job, events, pending } = this.run!
    if (!pending) return
    this.run = { job, pending, events, busy: true }
    void this.operation(async (signal) => {
      const api = this.runner.workspace
      // Re-establish preview ownership before trusting an ID restored from storage.
      if (this.restored) await api.steps(job, [], signal)
      if (signal.aborted) return
      this.restored = false
      const reply = await api.stopPreview(pending, signal)
      if (signal.aborted) return
      const receipt = fromStopResponse(pending, reply, new Date().toISOString())
      const confirmed = acceptStopReceipt(job, pending, receipt)
      this.persist({})
      this.run = { job: confirmed, events: events.filter(e => e.revision === confirmed.version), busy: true }
      this.notice = 'API Stop confirmed'
      this.notify()
      // Keep the cursor for catch-up, without displaying superseded mail steps.
      await this.replay(signal, confirmed, events)
    })
  }

  deleteFinished() {
    const run = this.run
    if (this.active || this.busy || !run || !['completed', 'stopped'].includes(run.job.state)) return
    this.run = { ...run, busy: true }
    void this.operation(async (signal) => {
      await this.runner.workspace.deleteJob(run.job.job_id)
      if (signal.aborted) return
      this.jobs = this.jobs.filter(job => job.job_id !== run.job.job_id)
      this.run = undefined
      this.notice = 'Preview deleted.'
      void this.discover(0)
    })
  }
}
