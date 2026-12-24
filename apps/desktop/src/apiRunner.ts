import { Workspace } from './workspace'
import type { Job, JobEvent } from '@pikachu/contracts'
import { acceptEvent, parse, verifyBrief } from './contracts'
import { ApiError, Client, type Action, type Connection, type Snapshot } from './api'
import { SampleRunner, type Task } from './runner'
import { samples, type Sample } from './samples'

type Remote = NonNullable<Task['remote']>
interface Saved {
  sample: Sample
  request_key: string
  job: Job
  remote: Remote
}
const active = (job: Job) => ['running', 'queued', 'pausing', 'stopping'].includes(job.state)
const describe = (e: unknown) =>
  e instanceof ApiError
    ? e.message + (e.requestId ? ' · ' + e.requestId : '')
    : e instanceof TypeError || e instanceof DOMException
      ? 'Offline'
      : 'Could not verify API data'

function remoteTask(sample: Sample, request_key: string): Task {
  return {
    sample,
    request_key,
    inputs: samples[sample],
    marks: { t_submit: performance.now() },
    job: { job_id: crypto.randomUUID(), state: 'sending', version: 1, last_sequence: 0 },
    remote: { cursor: 0, confirmed: 0, submitted: false, choices: [], controls: [] },
    meeting: null,
    brief: null,
    events: [],
    plan: [],
    result: null,
    rejected: 0,
    sources: new Set(),
    discarded: false,
  }
}

export class ApiRunner extends SampleRunner {
  readonly workspace: Workspace
  private client: Client
  private storage: string
  private historyDeferred = false
  private historyRequest?: AbortController
  private requests = new Map<Task, AbortController>()
  private retries = new Map<Task, ReturnType<typeof setTimeout>>()
  historyError = ''
  constructor(connection: Connection) {
    super()
    this.workspace = new Workspace(connection)
    this.client = this.workspace
    this.storage = 'pebble.api.jobs.' + connection.scope
  }
  private persist() {
    try {
      localStorage.setItem(
        this.storage,
        JSON.stringify(
          this.tasks.map(({ sample, request_key, remote, job }) => ({
            sample,
            request_key,
            remote,
            job,
          })),
        ),
      )
    } catch {
      this.historyError = 'Could not save API progress locally.'
    }
  }
  private publish(task: Task) {
    this.persist()
    this.notify(task)
  }
  start = () => {
    if (!this.tasks.length) {
      try {
        const rows: Saved[] = JSON.parse(localStorage.getItem(this.storage) ?? '[]')
        for (const row of rows) {
          parse('Job', row.job)
          if (Object.hasOwn(samples, row.sample) && row.remote)
            this.tasks.push({ ...remoteTask(row.sample, row.request_key), ...row })
        }
      } catch {
        this.historyError = 'Could not restore saved API jobs.'
      }
    }
    for (const task of this.tasks) this.sync(task)
    this.refresh()
    window.addEventListener('online', this.reconnect)
    return () => {
      window.removeEventListener('online', this.reconnect)
      this.historyRequest?.abort()
      this.requests.forEach((c) => c.abort())
      this.retries.forEach(clearTimeout)
    }
  }
  reconnect = () => {
    this.refresh()
    for (const t of this.tasks) if (t.remote?.error || t.remote?.pending) this.sync(t)
  }
  private refresh() {
    this.historyRequest?.abort()
    const c = (this.historyRequest = new AbortController())
    void this.client
      .history(c.signal)
      .then((rows) => {
        if (c.signal.aborted) return
        // A lost POST receipt may already be present in history under its
        // server ID. Wait for idempotent resubmission before importing rows.
        this.historyDeferred = this.tasks.some((t) => !t.remote?.submitted)
        if (this.historyDeferred) return
        this.historyError = ''
        for (const row of rows) {
          if (this.tasks.some((t) => t.job.job_id === row.job_id)) continue
          const t = remoteTask(row.scenario, crypto.randomUUID())
          this.update(t, row)
          this.tasks.push(t)
          this.sync(t)
        }
        this.persist()
        this.notify()
      })
      .catch((e) => {
        if (!c.signal.aborted) {
          this.historyError = describe(e)
          this.notify()
        }
      })
  }
  override submit(sample: Sample, key: string) {
    const existing = this.tasks.find((t) => t.request_key === key)
    if (existing) return existing
    const task = remoteTask(sample, key)
    this.tasks.unshift(task)
    this.publish(task)
    this.sync(task)
    return task
  }
  override async deleteJob(t: Task) {
    if (t.deleting) throw Error('Already deleting')
    t.deleting = true
    this.notify()
    try {
      await this.workspace.deleteJob(t.job.job_id)
    } catch (error) {
      delete t.deleting
      this.notify()
      throw error
    }
    this.historyRequest?.abort()
    this.requests.get(t)?.abort()
    this.requests.delete(t)
    clearTimeout(this.retries.get(t))
    this.retries.delete(t)
    this.remove(t)
    this.persist()
  }
  retryGmail(t: Task, authorization: string) {
    const r = t.remote
    if (!r || r.pending || r.calendarOnly || !r.controls.includes('retry') || t.job.state !== 'partial')
      return
    r.gmailRetry = { authorization, version: t.job.version + 1 }
    this.send(t, 'retry')
  }
  acceptCalendar(t: Task) {
    if (!t.remote || t.job.state !== 'partial' || !t.brief) return
    t.remote.calendarOnly = true
    this.publish(t)
  }

  override pause(t: Task) {
    this.send(t, 'pause')
  }
  override resume(t: Task) {
    this.send(t, 'resume')
  }
  override choose(t: Task, id: string) {
    this.send(t, 'clarify', id)
  }
  override stop(t: Task) {
    this.send(t, 'stop')
  }
  send(t: Task, command: Action, meeting_id?: string) {
    const r = t.remote!
    if (r.pending || (!r.controls.includes(command) && command !== 'stop')) return
    delete r.conflict
    r.pending = {
      command,
      command_key: crypto.randomUUID(),
      expected_version: t.job.version,
      ...(meeting_id ? { meeting_id } : {}),
    }
    this.publish(t)
    this.sync(t)
  }
  private update(t: Task, j: Job) {
    const r = t.remote!
    if (
      r.submitted &&
      (j.job_id !== t.job.job_id || j.version < t.job.version || j.last_sequence < t.job.last_sequence)
    )
      throw Error('Stale snapshot')
    if (j.version > t.job.version) {
      delete r.calendarOnly
      delete t.marks.t_first_useful_result
      delete t.marks.t_verified_completion
      t.events = []
      t.brief = null
      t.meeting = null
      t.sources.clear()
      delete t.edit
      t.discarded = false
    }
    const { job_id, state, version, last_sequence } = j
    t.job = { job_id, state, version, last_sequence }
    r.submitted = true
    r.confirmed = Date.now()
    delete r.error
    if (state === 'stopped') {
      delete r.pending
      delete r.conflict
    }
    if ('scenario' in j) {
      const snapshot = j as Snapshot
      if (snapshot.scenario !== t.sample) throw Error('Wrong scenario')
      r.controls = snapshot.allowed_controls
      r.choices = snapshot.choices
      t.meeting = t.inputs.calendar.find((m) => m.event_id === snapshot.meeting_id) ?? null
    }
  }
  private consume(t: Task, event: JobEvent) {
    const r = t.remote!
    if (event.sequence <= r.cursor) return
    if (event.revision < t.job.version) {
      if (event.sequence === r.cursor + 1 && event.sequence <= t.job.last_sequence)
        r.cursor = event.sequence
      t.rejected++
      return
    }
    if (
      event.revision === t.job.version + 1 &&
      event.type === 'queued' &&
      event.sequence === t.job.last_sequence + 1
    ) {
      this.update(t, { ...t.job, version: event.revision, state: 'queued' })
      r.controls = ['change', 'stop']
    }
    if (event.sequence !== r.cursor + 1 || event.revision > t.job.version) throw new ApiError(409, '')
    r.cursor = event.sequence
    r.confirmed = Date.now()
    if (event.sequence > t.job.last_sequence) {
      t.job = acceptEvent(t.job, event)
      if (event.type === 'step_started' || event.type === 'evidence_ready')
        r.controls = ['pause', 'change', 'stop']
    }
    if (event.type === 'evidence_ready' && event.step === 'calendar') {
      t.meeting = t.inputs.calendar.find((m) => m.event_id === event.artifact_id) ?? null
      t.marks.t_first_useful_result ??= performance.now()
    }
    t.events.push(event)
    this.publish(t)
  }
  private async result(t: Task, s: Snapshot, signal: AbortSignal) {
    const brief = s.artifacts.find((a) => a.kind === 'brief')
    const draft = s.artifacts.find((a) => a.kind === 'draft')
    if (!brief || !t.meeting) throw Error('Missing brief')
    const allowed = new Set([t.meeting.event_id])
    const retry = t.remote?.gmailRetry
    let mail = t.inputs.gmail === 'granted'
    if (t.sample === 'revoked-gmail' && s.state === 'completed' && retry?.version === s.version) {
      const grants = await this.workspace.grants(signal)
      mail = grants.some(
        (g) =>
          g.authorization_id === retry.authorization &&
          g.service === 'gmail' &&
          g.status === 'connected' &&
          g.account.toLowerCase() === t.inputs.account.toLowerCase(),
      )
    }
    if (mail)
      for (const m of t.inputs.messages) if (m.sender === t.meeting.organizer) allowed.add(m.source_id)
    const b = verifyBrief(t.job, await this.client.artifact(brief, signal), allowed)
    if (
      b.artifact_id !== brief.artifact_id ||
      b.meeting.event_id !== s.meeting_id ||
      !!draft !== !!b.draft
    )
      throw Error('Wrong artifact')
    if (draft) {
      const d = parse('PrivateDraft', await this.client.artifact(draft, signal))
      if (
        d.job_id !== s.job_id ||
        d.revision !== s.version ||
        d.recipient !== t.meeting.organizer ||
        d.subject !== b.draft?.subject ||
        d.body !== b.draft.body ||
        d.source_ids.join() !== b.draft.source_ids.join()
      )
        throw Error('Wrong draft')
    }
    if (signal.aborted || s.version !== t.job.version) return
    t.sources = allowed
    t.brief = b
    if (s.state === 'completed') t.marks.t_verified_completion ??= performance.now()
    this.publish(t)
  }
  private async follow(t: Task, signal: AbortSignal, reset = false) {
    const r = t.remote!
    const s = await this.client.job(t.job.job_id, signal)
    if (signal.aborted) return
    this.update(t, s)
    if (reset) r.cursor = s.last_sequence
    this.publish(t)
    if (s.state === 'completed' || s.state === 'partial') await this.result(t, s, signal)
    if (signal.aborted || (!active(s) && r.cursor >= s.last_sequence)) return
    for await (const event of this.client.events(s.job_id, r.cursor, signal)) {
      if (signal.aborted) return
      this.consume(t, event)
      if (!active(t.job) && r.cursor >= t.job.last_sequence) break
    }
    if (signal.aborted) return
    if (!active(s)) return
    if (active(t.job)) throw new TypeError('Disconnected')
    await this.follow(t, signal)
  }
  private async work(t: Task, signal: AbortSignal) {
    const r = t.remote!
    if (!r.submitted) {
      const job = await this.client.submit(t.sample, t.request_key, signal)
      if (signal.aborted) return
      this.update(t, job)
      if (this.historyDeferred && this.tasks.every((row) => row.remote?.submitted)) this.refresh()
      t.marks.t_confirmed_receipt ??= performance.now()
      this.publish(t)
    }
    if (r.pending) {
      const cmd = r.pending
      try {
        const receipt = await this.client.command(t.job.job_id, cmd, signal)
        if (signal.aborted) return
        this.update(t, receipt)
        if (cmd.command !== 'stop' || receipt.state === 'stopped') delete r.pending
        this.publish(t)
      } catch (e) {
        if (signal.aborted) return
        if (!(e instanceof ApiError && e.status === 409)) throw e
        // A definitive rejection must never retry against a different revision.
        delete r.pending
        if (cmd.command === 'retry') delete r.gmailRetry
        r.conflict = cmd.command
        this.publish(t)
        await this.follow(t, signal, true)
        return
      }
    }
    try {
      await this.follow(t, signal)
    } catch (e) {
      if (!signal.aborted && e instanceof ApiError && e.status === 409)
        await this.follow(t, signal, true)
      else throw e
    }
  }
  sync(t: Task) {
    clearTimeout(this.retries.get(t))
    this.requests.get(t)?.abort()
    const c = new AbortController()
    this.requests.set(t, c)
    void this.work(t, c.signal).catch((e) => {
      if (c.signal.aborted) return
      t.remote!.error = describe(e)
      if (!t.remote!.submitted) t.job.state = 'offline'
      this.publish(t)
      if (e instanceof TypeError || (e instanceof ApiError && e.status === 503))
        this.retries.set(
          t,
          setTimeout(() => this.sync(t), 3000),
        )
    })
  }
}
