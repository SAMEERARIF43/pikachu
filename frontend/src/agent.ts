import {
  acceptAgentStep,
  acceptStopReceipt,
  fromStopResponse,
  parse,
  validateStop,
  type AgentStepEvent,
  type ApprovalRequest,
  type ApprovalDecision,
  type Job,
  type StopKillCommand,
} from '@pikachu/contracts'

type JobStop = Extract<StopKillCommand, { job_id: string }>
type Deliver = (command: JobStop, job: Job) => Promise<unknown>
export type Run = {
  job: Job
  events: AgentStepEvent[]
  request?: ApprovalRequest
  decision?: ApprovalDecision
  pending?: JobStop
  busy?: boolean
  retry?: boolean
  invalid?: boolean
}

// Projection only. A frame can update the display, never create an approval or dispatch work.
export function appendStep(
  run: Run,
  data: unknown,
  steps: Map<string, AgentStepEvent['type']>,
): Run {
  const event = parse('AgentStepEvent', data)
  const job = acceptAgentStep(run.job, event, steps)
  // A fresh event never carries forward decision authority from an older projection.
  return { job, events: [...run.events, event] }
}

export function canDecide(job: Job, request: ApprovalRequest, now: number) {
  try {
    parse('ApprovalRequest', request)
  } catch {
    return false
  }
  const start = Date.parse(request.issued_at_utc)
  const expiry = Date.parse(request.expires_at_utc)
  return (
    (job.state === 'running' || job.state === 'needs_input') &&
    job.job_id === request.job_id &&
    job.version === request.job_revision &&
    start <= now &&
    now < expiry &&
    expiry - start <= 600_000
  )
}

// This transport confirms only an in-memory simulation. Never use it for API jobs.
async function haltSample(command: JobStop, job: Job) {
  await new Promise((done) => setTimeout(done, 500))
  return fromStopResponse(
    command,
    {
      ...job,
      state: 'stopped',
      version: job.version + 1,
      last_sequence: job.last_sequence + 2,
    },
    new Date().toISOString(),
  )
}

export type ListenerHealth = 'initializing' | 'connected' | 'unavailable'

export class AgentDemo {
  private health: ListenerHealth | undefined
  private trayPending = false
  private trayRevision = 0
  // A start may cross awaits only while the same healthy tray session is current.
  watcherPermit = () => (this.canRun ? this.trayRevision : null)
  listenerHealth = () => this.health
  get canRun() {
    return this.health === undefined || (this.health === 'connected' && !this.trayPending)
  }
  setListenerHealth(health: ListenerHealth, pending = this.trayPending) {
    if (this.health === undefined || (this.health === health && pending === this.trayPending))
      return
    this.trayRevision++
    this.health = health
    this.trayPending = pending
    // A routine focus check blocks decisions without stopping an idle preview.
    // An in-flight decision must be invalidated even if the check succeeds immediately.
    if (health === 'unavailable' || pending || (health === 'initializing' && this.run?.busy))
      this.stop('workspace')
    this.listeners.forEach((listener) => listener())
  }

  private run: Run | undefined
  private listeners = new Set<() => void>()
  private lastKey = 0
  private serial = 0
  private issued = ''
  private steps = new Map<string, AgentStepEvent['type']>()
  private deliver: Deliver

  constructor(deliver: Deliver = haltSample, native = false) {
    this.health = native ? 'initializing' : undefined
    this.deliver = deliver
  }

  snapshot = () => this.run
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  private publish(run: Run) {
    this.run = run
    this.listeners.forEach((listener) => listener())
  }

  // All fixture frames use the same strict cursor and terminal-state checks as live events.
  private frame(run: Run, id: string, type: AgentStepEvent['type']) {
    return appendStep(
      run,
      {
        job_id: run.job.job_id,
        revision: run.job.version,
        sequence: run.job.last_sequence + 1,
        timestamp_utc: new Date().toISOString(),
        step_id: id,
        display_key: id,
        type,
        surface: { tier: id === 'protected' ? 'windows_uia' : 'structured_tool' },
        untrusted_sources: id === 'protected' ? ['screen'] : ['email'],
        ...(type === 'blocked'
          ? { reason: id === 'protected' ? 'excluded_action' : 'permission_denied' }
          : {}),
      },
      this.steps,
    )
  }

  start(replay = false) {
    if (!this.canRun) return
    if (this.run && !['completed', 'stopped'].includes(this.run.job.state)) return
    this.steps.clear()
    const job_id = 'northwind-demo-' + ++this.serial
    const now = Date.now()
    const request = parse('ApprovalRequest', {
      job_id,
      job_revision: 1,
      approval_id: job_id + '-mail',
      user_id: 'sample',
      workspace_id: 'northwind',
      account_id: 'fixture',
      risk_class: 'external_send',
      action: 'send_email',
      target: { tool: 'mcp', resource_id: 'northwind-update' },
      inputs_summary: 'Northwind delivery update for Alex Chen. No attachments.',
      inputs_hash: 'eb62f409023d26a36ef7d4db282a92c74f05ea5b454f66968acaeea93fb24dca',
      proposed_effect: 'Send one email to alex.chen@northwind.example about Monday delivery.',
      issued_at_utc: new Date(now).toISOString(),
      expires_at_utc: new Date(now + 300_000).toISOString(),
    })
    this.issued = JSON.stringify(request)
    const frames: [string, AgentStepEvent['type']][] = [
      ['review', 'proposed'],
      ['review', 'executing'],
      ['review', 'completed'],
      ['protected', 'proposed'],
      ['protected', 'blocked'],
      ['mail', 'proposed'],
      ['mail', 'awaiting_approval'],
    ]
    const advance = (run: Run) => {
      const [id, type] = frames.shift()!
      const next = this.frame(run, id, type)
      if (!frames.length) {
        this.publish({ ...next, job: { ...next.job, state: 'needs_input' }, request })
        return
      }
      this.publish(next)
      if (replay) {
        setTimeout(() => {
          if (this.run === next) advance(next)
        }, 120)
      } else advance(next)
    }
    advance({ job: { job_id, version: 1, last_sequence: 0, state: 'running' }, events: [] })
  }

  async decide(request: ApprovalRequest, choice: ApprovalDecision['decision']) {
    const run = this.run
    if (
      !this.canRun ||
      !run ||
      run.request !== request ||
      run.busy ||
      run.invalid ||
      !canDecide(run.job, request, Date.now())
    )
      return
    if (JSON.stringify(request) !== this.issued) {
      this.publish({ ...run, invalid: true })
      return
    }
    const checking = { ...run, busy: true }
    this.publish(checking)
    // Local rehearsal only. An authenticated issuer and atomic server ledger
    // are required before any real decision can be consumed.
    await Promise.resolve()
    if (!this.canRun || checking !== this.run) return
    const now = Date.now()
    if (this.issued !== JSON.stringify(checking.request) || !canDecide(run.job, request, now)) {
      this.publish({ ...run, invalid: true })
      return
    }
    const decision = parse('ApprovalDecision', {
      approval_id: request.approval_id,
      job_id: request.job_id,
      job_revision: request.job_revision,
      decision: choice,
      decided_at_utc: new Date(now).toISOString(),
    })
    const result = this.frame(run, 'mail', choice === 'reject' ? 'stopped' : 'blocked')
    this.publish({ job: { ...result.job, state: 'completed' }, events: result.events, decision })
  }

  stop(origin: JobStop['origin'], timestamp = new Date().toISOString()) {
    const run = this.run
    if (!run || run.pending || !['running', 'needs_input'].includes(run.job.state)) return
    const pending: JobStop = {
      job_id: run.job.job_id,
      job_revision: run.job.version,
      origin,
      client_command_key: this.lastKey + 1,
      requested_at_utc: timestamp,
    }
    const { job } = validateStop(run.job, pending, this.lastKey)
    this.lastKey = pending.client_command_key
    this.publish({ job, events: run.events, pending })
    void this.send(job, pending)
  }

  retry = () => {
    const run = this.run
    if (!run?.pending || !run.retry) return
    this.publish({ ...run, retry: false })
    void this.send(run.job, run.pending)
  }

  private async send(job: Job, pending: JobStop) {
    try {
      const receipt = await this.deliver(pending, job)
      if (this.run?.pending !== pending) return
      this.publish({ job: acceptStopReceipt(job, pending, receipt), events: this.run.events })
    } catch {
      if (this.run?.pending === pending) this.publish({ ...this.run, retry: true })
    }
  }
}
