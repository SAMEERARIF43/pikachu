import { reviewBrief } from './outcomes'
import { liveCalendarId } from './liveBrief'
import { Workspace } from './workspace'
import type { Job, JobEvent } from '@pikachu/contracts'
import { acceptEvent, parse } from './contracts'
import {
  ApiError,
  apiNotice,
  Client,
  type Action,
  type Command,
  type Connection,
  type Snapshot,
} from './api'
import { SampleRunner, type Task } from './runner'
import { samples, type Sample } from './samples'

type Remote = NonNullable<Task['remote']>
interface Saved {
  sample: Sample
  request_key: string
  job: Job
  remote: Remote
}
const actions = ['pause', 'resume', 'stop', 'clarify', 'change', 'retry', 'calendar_only'] as const
const key = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(value)
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const integer = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const action = (value: unknown): value is Action =>
  typeof value === 'string' && actions.some((item) => item === value)
const scenario = (value: unknown): value is Sample =>
  typeof value === 'string' && Object.hasOwn(samples, value)

function savedCommand(value: unknown, version: number): Command {
  if (
    !record(value) ||
    Object.keys(value).some(
      (k) => !['command', 'command_key', 'expected_version', 'meeting_id'].includes(k),
    )
  )
    throw Error('Invalid saved command')
  const { command, command_key, expected_version, meeting_id } = value
  if (
    !action(command) ||
    !key(command_key) ||
    !integer(expected_version) ||
    expected_version < 1 ||
    expected_version > version
  )
    throw Error('Invalid saved command')
  if (command === 'clarify' || command === 'change') {
    if (
      meeting_id !== 'northwind' &&
      meeting_id !== 'alpine' &&
      !(command === 'clarify' && meeting_id === 'alpine-tuesday')
    )
      throw Error('Invalid saved meeting')
    return { command, command_key, expected_version, meeting_id }
  }
  if (meeting_id !== undefined) throw Error('Unexpected saved meeting')
  return { command, command_key, expected_version }
}

function savedJob(value: unknown): Saved {
  if (
    !record(value) ||
    Object.keys(value).some((k) => !['sample', 'request_key', 'job', 'remote'].includes(k))
  )
    throw Error('Invalid saved job')
  const { sample, request_key } = value
  if (!scenario(sample) || !key(request_key) || !record(value.remote))
    throw Error('Invalid saved job')
  const job = parse('Job', value.job)
  const r = value.remote
  if (
    Object.keys(r).some(
      (k) =>
        ![
          'live',
          'calendarOnly',
          'gmailRetry',
          'cursor',
          'confirmed',
          'submitted',
          'conflict',
          'pending',
          'stopFence',
          'error',
          'choices',
          'controls',
        ].includes(k),
    ) ||
    !integer(r.cursor) ||
    r.cursor > job.last_sequence ||
    typeof r.confirmed !== 'number' ||
    !Number.isFinite(r.confirmed) ||
    r.confirmed < 0 ||
    typeof r.submitted !== 'boolean' ||
    !Array.isArray(r.choices) ||
    !r.choices.every(key) ||
    !Array.isArray(r.controls) ||
    !r.controls.every(action) ||
    (r.live !== undefined && (typeof r.live !== 'boolean' || (r.live && sample !== 'standard'))) ||
    (r.calendarOnly !== undefined && typeof r.calendarOnly !== 'boolean') ||
    (r.error !== undefined && typeof r.error !== 'string') ||
    (r.conflict !== undefined && !action(r.conflict)) ||
    (!r.submitted &&
      (job.version !== 1 ||
        job.last_sequence !== 0 ||
        !['sending', 'offline'].includes(job.state))) ||
    (r.submitted && ['sending', 'offline'].includes(job.state))
  )
    throw Error('Invalid saved progress')
  const remote: Remote = {
    cursor: r.cursor,
    confirmed: r.confirmed,
    submitted: r.submitted,
    choices: r.choices,
    controls: r.controls,
  }
  if (typeof r.live === 'boolean') remote.live = r.live
  if (r.calendarOnly !== undefined) remote.calendarOnly = r.calendarOnly
  if (r.conflict !== undefined) remote.conflict = r.conflict
  if (r.pending !== undefined) remote.pending = savedCommand(r.pending, job.version)
  // The enclosing saved job binds this fence to its server ID (request key before submission).
  if (r.stopFence !== undefined) {
    const fence = savedCommand(r.stopFence, job.version)
    if (
      fence.command !== 'stop' ||
      (remote.pending &&
        (remote.pending.command !== 'stop' ||
          remote.pending.command_key !== fence.command_key ||
          remote.pending.expected_version !== fence.expected_version))
    )
      throw Error('Invalid saved stop fence')
    remote.stopFence = fence
  } else if (remote.pending?.command === 'stop') {
    remote.stopFence = remote.pending
  } else if (remote.conflict === 'stop') {
    // Older clients did not retain rejected command keys. Require a fresh review, never replay.
    remote.stopFence = {
      command: 'stop',
      command_key: crypto.randomUUID(),
      expected_version: job.version,
    }
  }
  if (
    remote.stopFence &&
    (remote.conflict === 'stop' || remote.stopFence.expected_version !== job.version)
  )
    delete remote.pending
  if (r.gmailRetry !== undefined) {
    if (
      !record(r.gmailRetry) ||
      Object.keys(r.gmailRetry).some((k) => !['authorization', 'version'].includes(k)) ||
      typeof r.gmailRetry.authorization !== 'string' ||
      !/^[\w-]{1,128}$/.test(r.gmailRetry.authorization) ||
      !integer(r.gmailRetry.version) ||
      r.gmailRetry.version < 1
    )
      throw Error('Invalid saved retry')
    remote.gmailRetry = { authorization: r.gmailRetry.authorization, version: r.gmailRetry.version }
  }
  return { sample, request_key, job, remote }
}

function savedJobs(value: unknown): Saved[] {
  if (!Array.isArray(value)) throw Error('Invalid saved jobs')
  const rows = value.map(savedJob)
  if (
    new Set(rows.map((row) => row.request_key)).size !== rows.length ||
    new Set(rows.map((row) => row.job.job_id)).size !== rows.length
  )
    throw Error('Duplicate saved jobs')
  return rows
}
const active = (job: Job) => ['running', 'queued', 'pausing', 'stopping'].includes(job.state)
const describe = (e: unknown) =>
  e instanceof ApiError
    ? apiNotice(e, '')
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
  readonly live: boolean
  private client: Client
  private storage: string
  private reviewedSnapshots = new WeakSet<Job>()
  private historyDeferred = false
  private historyRequest?: AbortController
  private requests = new Map<Task, AbortController>()
  private retries = new Map<Task, ReturnType<typeof setTimeout>>()
  private emergencyStops = new Map<Task, AbortController>()
  private emergencyTimers = new Map<Task, ReturnType<typeof setTimeout>>()
  historyConfirmed = false
  historyError = ''
  recoveryBlocked = false
  constructor(connection: Connection) {
    super()
    this.live = connection.live === true
    this.workspace = new Workspace(connection)
    this.client = this.workspace
    this.storage = 'pebble.api.jobs.' + connection.scope
  }
  private persist() {
    if (this.recoveryBlocked) return
    try {
      localStorage.setItem(
        this.storage,
        JSON.stringify(
          this.tasks.map(({ sample, request_key, remote, job }) => {
            // Request problems are displayed only in memory.
            const { error: _error, ...progress } = remote!
            return { sample, request_key, remote: progress, job }
          }),
        ),
      )
    } catch {
      this.blockRecovery()
    }
  }
  private blockRecovery() {
    this.recoveryBlocked = true
    this.historyError =
      'Saved API progress is damaged or unavailable. Recovery is paused; preserve the local data and contact support before starting or retrying jobs.'
    this.historyRequest?.abort()
    this.requests.forEach((c) => c.abort())
    this.retries.forEach(clearTimeout)
  }
  private publish(task: Task) {
    this.persist()
    this.notify(task)
  }
  start = () => {
    if (this.recoveryBlocked) return () => {}
    if (!this.tasks.length) {
      try {
        const rows = savedJobs(JSON.parse(localStorage.getItem(this.storage) ?? '[]'))
        for (const row of rows) {
          this.tasks.push({ ...remoteTask(row.sample, row.request_key), ...row })
        }
      } catch {
        this.blockRecovery()
        this.notify()
        return () => {}
      }
    }
    for (const task of this.tasks) this.sync(task)
    this.refresh()
    window.addEventListener('online', this.reconnect)
    return () => {
      window.removeEventListener('online', this.reconnect)
      this.historyRequest?.abort()
      this.requests.forEach((c) => c.abort())
      this.emergencyStops.forEach((c) => c.abort())
      this.emergencyStops.clear()
      this.emergencyTimers.forEach(clearTimeout)
      this.emergencyTimers.clear()
      this.retries.forEach(clearTimeout)
    }
  }
  reconnect = () => {
    if (this.recoveryBlocked) return
    this.refresh()
    for (const t of this.tasks)
      if (t.remote?.stopFence || t.remote?.error || t.remote?.pending) this.sync(t)
  }
  // Discover jobs submitted by the local voice worker without replaying pending commands.
  pollVoiceJobs = () => {
    if (!this.historyRequest || this.historyRequest.signal.aborted) this.refresh()
  }
  private refresh() {
    if (this.recoveryBlocked) return
    this.historyRequest?.abort()
    const c = (this.historyRequest = new AbortController())
    void this.client
      .history(c.signal)
      .then((rows) => {
        if (c.signal.aborted) return
        // A lost POST receipt may already be present in history under its
        // server ID. Wait for idempotent resubmission before importing rows.
        this.historyDeferred = this.tasks.some(
          (t) => !t.remote?.submitted && (this.live || !t.remote?.live),
        )
        if (this.historyDeferred) return
        this.historyConfirmed = true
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
      .finally(() => {
        if (this.historyRequest === c) delete this.historyRequest
      })
  }
  override submit(sample: Sample, key: string, live = this.live) {
    if (this.recoveryBlocked) throw Error('API recovery is paused')
    const existing = this.tasks.find((t) => t.request_key === key)
    if (existing) return existing
    const task = remoteTask(live ? 'standard' : sample, key)
    task.remote!.live = live
    task.benchmark = { t_submit: task.marks.t_submit }
    this.tasks.unshift(task)
    this.publish(task)
    this.sync(task)
    return task
  }
  override async deleteJob(t: Task) {
    if (this.recoveryBlocked) throw Error('API recovery is paused')
    if (t.remote?.stopFence) throw Error('Resolve the pending stop first.')
    if (t.remote && !['completed', 'partial', 'failed', 'stopped'].includes(t.job.state))
      throw Error('Stop the job before deleting it.')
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
    if (this.recoveryBlocked) return
    const r = t.remote
    if (r?.live && !this.live) return
    if (
      !r ||
      r.stopFence ||
      r.pending ||
      r.calendarOnly ||
      !r.controls.includes('retry') ||
      t.job.state !== 'partial'
    )
      return
    r.gmailRetry = { authorization, version: t.job.version + 1 }
    this.send(t, 'retry')
  }
  acceptCalendar(t: Task) {
    if (this.recoveryBlocked) return
    if (!t.remote || t.remote.stopFence || t.job.state !== 'partial' || !t.brief) return
    if (t.remote.live) return this.send(t, 'calendar_only')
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
    if (this.recoveryBlocked) {
      this.emergencyStop(t)
      return
    }
    this.send(t, 'stop')
  }
  emergencyStopPending(t: Task) {
    return this.emergencyStops.has(t)
  }
  private emergencyStop(t: Task) {
    const r = t.remote
    if (!r || this.emergencyStops.has(t) || (r.stopFence && !r.pending)) return
    if (!r.submitted) {
      r.error = 'Stop not confirmed: the server job ID is unknown. Contact support.'
      this.notify(t)
      return
    }
    const command: Command =
      r.pending?.command === 'stop'
        ? r.pending
        : { command: 'stop', command_key: crypto.randomUUID(), expected_version: t.job.version }
    r.stopFence = command
    r.pending = command
    r.error = 'Stop requested; confirmation is unavailable until the server responds.'
    const c = new AbortController()
    this.emergencyStops.set(t, c)
    this.emergencyTimers.set(
      t,
      setTimeout(() => {
        if (this.emergencyStops.get(t) !== c) return
        this.emergencyStops.delete(t)
        this.emergencyTimers.delete(t)
        c.abort()
        r.error = 'Stop timed out and is not confirmed. Retry stop or contact support.'
        this.notify(t)
      }, 10_000),
    )
    this.notify(t)
    void this.client
      .command(t.job.job_id, command, c.signal)
      .then((receipt) => {
        if (c.signal.aborted) return
        if (
          receipt.job_id !== t.job.job_id ||
          receipt.state !== 'stopped' ||
          receipt.version !== command.expected_version + 1 ||
          receipt.last_sequence < t.job.last_sequence
        )
          throw Error('Invalid stop receipt')
        this.update(t, receipt)
      })
      .catch((error: unknown) => {
        if (c.signal.aborted) return
        r.error =
          error instanceof ApiError && error.status === 409
            ? 'Stop rejected because the job version changed. Stop is not confirmed; contact support.'
            : 'Stop not confirmed. Retry stop or contact support.'
      })
      .finally(() => {
        if (this.emergencyStops.get(t) === c) {
          this.emergencyStops.delete(t)
          clearTimeout(this.emergencyTimers.get(t))
          this.emergencyTimers.delete(t)
        }
        if (!c.signal.aborted) this.notify(t)
      })
  }
  canReviewStop(t: Task) {
    return (
      !this.recoveryBlocked &&
      !['stopping', 'stopped'].includes(t.job.state) &&
      !!t.remote?.stopFence &&
      !t.remote.pending &&
      this.reviewedSnapshots.has(t.job)
    )
  }
  reconcileStop(t: Task, reviewed: Job, fence: Command) {
    const r = t.remote
    // Every accepted snapshot replaces the job object, even within a revision.
    if (!r || !this.canReviewStop(t) || reviewed !== t.job || fence !== r.stopFence) return
    const ended = ['completed', 'failed', 'partial'].includes(reviewed.state)
    if (!ended && !r.controls.includes('stop')) return
    delete r.stopFence
    delete r.conflict
    if (!ended) return this.send(t, 'stop')
    this.publish(t)
    this.sync(t)
  }
  send(t: Task, command: Action, meeting_id?: string) {
    if (this.recoveryBlocked) return
    const r = t.remote!
    if (r.stopFence || ['stopping', 'stopped'].includes(t.job.state)) return
    if (!this.live && this.requiresLiveMode(t, command)) {
      r.error = 'Select Live Google Workspace to continue this job.'
      this.publish(t)
      return
    }
    const scopedFinish = command === 'calendar_only' && r.live && t.job.state === 'partial'
    if (command !== 'stop' && (r.pending || (!r.controls.includes(command) && !scopedFinish)))
      return
    delete r.conflict
    r.pending = {
      command,
      command_key: crypto.randomUUID(),
      expected_version: t.job.version,
      ...(meeting_id ? { meeting_id } : {}),
    }
    if (command === 'stop') r.stopFence = r.pending
    this.publish(t)
    if (this.recoveryBlocked && command === 'stop') {
      this.emergencyStop(t)
      return
    }
    this.sync(t)
  }
  private requiresLiveMode(t: Task, command: Action) {
    if (command === 'stop' || command === 'pause') return false
    return (
      t.remote?.live === true ||
      (t.remote?.live === undefined &&
        t.sample === 'standard' &&
        (command === 'resume' || command === 'retry'))
    )
  }
  private update(t: Task, j: Job) {
    if (
      (t.job.state === 'stopping' && !['stopping', 'stopped'].includes(j.state)) ||
      (t.job.state === 'stopped' && j.state !== 'stopped')
    )
      throw Error('Job stopped')
    const r = t.remote!
    if (
      r.submitted &&
      (j.job_id !== t.job.job_id ||
        j.version < t.job.version ||
        j.last_sequence < t.job.last_sequence)
    )
      throw Error('Stale snapshot')
    if ('scenario' in j && j.scenario !== t.sample) throw Error('Wrong scenario')
    if (r.stopFence && j.state !== 'stopped' && j.version !== r.stopFence.expected_version) {
      delete r.pending
      r.conflict = 'stop'
    }
    if (j.version > t.job.version) {
      delete r.calendarOnly
      delete t.marks.t_first_useful_result
      delete t.marks.t_verified_completion
      t.events = []
      t.brief = null
      delete t.draftId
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
      delete r.stopFence
      delete r.pending
      delete r.conflict
    }
    if ('scenario' in j) {
      const snapshot = j as Snapshot
      r.controls = snapshot.allowed_controls
      r.choices = snapshot.choices
      if (r.live === undefined && snapshot.scenario === 'standard') {
        // The established API lacks a mode field. Its synthetic checkpoints
        // always expose change, including before a Calendar result exists.
        if (liveCalendarId(snapshot.meeting_id)) r.live = true
        else if (
          snapshot.allowed_controls.includes('change') ||
          t.inputs.calendar.some((meeting) => meeting.event_id === snapshot.meeting_id)
        )
          r.live = false
        else if (snapshot.allowed_controls.length > 0) r.live = true
      }
      if (!r.live)
        t.meeting = t.inputs.calendar.find((m) => m.event_id === snapshot.meeting_id) ?? null
      if (t.meeting) t.marks.t_first_useful_result ??= performance.now()
    }
  }
  private consume(t: Task, event: JobEvent) {
    const r = t.remote!
    if (r.stopFence || event.sequence <= r.cursor) return
    // A newer queued revision must not bypass acceptEvent via the redirect path.
    if (event.sequence > t.job.last_sequence && ['stopping', 'stopped'].includes(t.job.state))
      throw new ApiError(409, '')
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
      r.controls = r.live ? ['stop'] : ['change', 'stop']
    }
    if (event.sequence !== r.cursor + 1 || event.revision > t.job.version)
      throw new ApiError(409, '')
    r.cursor = event.sequence
    r.confirmed = Date.now()
    if (event.sequence > t.job.last_sequence) {
      t.job = acceptEvent(t.job, event)
      if (event.type === 'step_started' || event.type === 'evidence_ready')
        r.controls = r.live ? ['pause', 'stop'] : ['pause', 'change', 'stop']
    }
    if (!r.live && event.type === 'evidence_ready' && event.step === 'calendar') {
      t.meeting = t.inputs.calendar.find((m) => m.event_id === event.artifact_id) ?? null
      if (t.meeting) t.marks.t_first_useful_result ??= performance.now()
    }
    t.events.push(event)
    this.publish(t)
  }
  private async result(t: Task, s: Snapshot, signal: AbortSignal) {
    const brief = s.artifacts.find((a) => a.kind === 'brief')
    const draft = s.artifacts.find((a) => a.kind === 'draft')
    if (!brief) throw Error('Missing brief')
    const data = await this.client.artifact(brief, signal)
    if (signal.aborted || s.version !== t.job.version) return
    const retrieved = new Set<string>()
    if (!t.remote?.live) {
      if (!t.meeting) throw Error('Missing meeting')
      retrieved.add(t.meeting.event_id)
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
        for (const m of t.inputs.messages)
          if (m.sender === t.meeting.organizer) retrieved.add(m.source_id)
    }
    if (signal.aborted || s.version !== t.job.version) return
    const { brief: b, allowed } = reviewBrief(t, data, retrieved, s)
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
        d.recipient !== b.meeting.organizer ||
        d.subject !== b.draft?.subject ||
        d.body !== b.draft.body ||
        d.source_ids.join() !== b.draft.source_ids.join()
      )
        throw Error('Wrong draft')
    }
    if (signal.aborted || s.version !== t.job.version) return
    delete t.unsupportedRevision
    t.sources = allowed
    t.brief = b
    t.meeting = b.meeting
    if (t.remote?.live) {
      t.remote.calendarOnly = b.missing_context.includes(
        'Calendar-only scope accepted. Email context was not read.',
      )
      t.marks.t_first_useful_result ??= performance.now()
    }
    if (draft) t.draftId = draft.artifact_id
    if (s.state === 'completed') t.marks.t_verified_completion ??= performance.now()
    this.publish(t)
  }
  async saveLiveDraft(t: Task, subject: string, body: string, signal: AbortSignal) {
    if (this.recoveryBlocked || !t.remote?.live || !t.draftId || !t.brief?.draft)
      throw Error('Draft unavailable')
    const { job_id, version } = t.job
    await this.workspace.patchDraft(t.draftId, subject, body, signal)
    if (signal.aborted) return
    const snapshot = await this.client.job(job_id, signal)
    if (snapshot.state !== 'completed' || snapshot.version !== version || t.job.version !== version)
      throw Error('Draft revision changed')
    await this.result(t, snapshot, signal)
    if (signal.aborted) return
    if (t.brief?.draft?.subject !== subject || t.brief.draft.body !== body)
      throw Error('Draft readback differs')
    delete t.edit
  }
  private async follow(t: Task, signal: AbortSignal, reset = false, notice?: string) {
    const r = t.remote!
    const s = await this.client.job(t.job.job_id, signal)
    if (signal.aborted) return
    this.update(t, s)
    if (notice) r.error = notice
    if (reset) r.cursor = s.last_sequence
    if (r.stopFence) {
      if (!r.pending) this.reviewedSnapshots.add(t.job)
      this.publish(t)
      return
    }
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
    // The credential namespace is shared for history, but switching to
    // Synthetic API must not replay live submissions or provider work.
    if (
      !this.live &&
      ((r.live && !r.submitted) || (r.pending && this.requiresLiveMode(t, r.pending.command)))
    ) {
      r.error = 'Select Live Google Workspace to replay the pending request.'
      this.publish(t)
      return
    }
    if (!r.submitted) {
      const job = await this.client.submit(t.sample, t.request_key, signal, r.live)
      if (signal.aborted) return
      this.update(t, job)
      if (
        this.historyDeferred &&
        this.tasks.every((row) => row.remote?.submitted || (!this.live && row.remote?.live))
      )
        this.refresh()
      t.marks.t_confirmed_receipt ??= performance.now()
      this.publish(t)
    }
    if (r.pending) {
      const cmd = r.pending
      try {
        const receipt = await this.client.command(t.job.job_id, cmd, signal)
        if (signal.aborted) return
        if (
          cmd.command === 'stop' &&
          (receipt.state !== 'stopped' || receipt.version !== cmd.expected_version + 1)
        )
          throw new ApiError(409, '')
        this.update(t, receipt)
        if (cmd.command !== 'stop' || receipt.state === 'stopped') delete r.pending
        this.publish(t)
      } catch (e) {
        if (signal.aborted) return
        // Only a direct command rejection is definitive. Stop must stay fenced.
        if (e instanceof ApiError && e.status === 429 && cmd.command !== 'stop' && r.pending === cmd) {
          delete r.pending
          if (cmd.command === 'retry') delete r.gmailRetry
          r.error = describe(e)
          this.publish(t)
          await this.follow(t, signal, false, r.error)
          return
        }
        if (!(e instanceof ApiError && e.status === 409)) throw e
        // A definitive rejection must never retry against a different revision.
        delete r.pending
        if (cmd.command === 'retry') delete r.gmailRetry
        r.conflict = cmd.command
        this.publish(t)
        await this.follow(t, signal, true)
        if (!signal.aborted && cmd.command !== 'stop') {
          r.error = describe(e)
          this.publish(t)
        }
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
    if (this.recoveryBlocked) return
    this.reviewedSnapshots.delete(t.job)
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
