import { limitReason, reviewBrief, withheld } from './outcomes'
import { acceptEvent, parse, redirect, verifyBrief } from './contracts'
import type { Job, JobEvent, MeetingBrief, Scenario } from '@pikachu/contracts'
import { calendarOnly, samples, type Meeting, type Sample } from './samples'

export interface Marks {
  t_submit: number
  t_first_visual_reaction?: number
  t_confirmed_receipt?: number
  t_first_useful_result?: number
  t_verified_completion?: number
}

export interface Task {
  remote?: {
    calendarOnly?: boolean
    live?: boolean
    gmailRetry?: { authorization: string; version: number }
    cursor: number
    confirmed: number
    submitted: boolean
    conflict?: import('./api').Action
    pending?: import('./api').Command
    stopFence?: import('./api').Command
    error?: string
    choices: string[]
    controls: import('./api').Action[]
  }
  deleting?: boolean
  unsupportedRevision?: number
  draftId?: string
  request_key: string
  sample: Sample
  job: Job
  benchmark?: Marks
  marks: Marks
  events: JobEvent[]
  rejected: number
  meeting: Meeting | null
  brief: MeetingBrief | null
  plan: JobEvent[]
  result: MeetingBrief | null
  inputs: Scenario
  sources: Set<string>
  edit?: NonNullable<MeetingBrief['draft']>
  discarded: boolean
}

type Step = Pick<JobEvent, 'type' | 'step' | 'display_key' | 'artifact_id'>

// Fixture sequence numbers describe the original recording. Re-sequence every live
// event because pauses, user choices and redirects add steps to that recording.
function emit(task: Task, step: Step, revision = task.job.version) {
  const event = parse('JobEvent', {
    ...step,
    job_id: task.job.job_id,
    revision,
    timestamp_utc: new Date().toISOString(),
    sequence: task.job.last_sequence + 1,
  })
  task.job = acceptEvent(task.job, event)
  task.events.push(event)
}

function verifyResult(task: Task) {
  const result = task.result
  if (!result || task.meeting?.event_id !== result.meeting.event_id) throw Error('Unmatched meeting')
  const scope = { job_id: task.job.job_id, revision: task.job.version }
  Object.assign(result, scope, { artifact_id: scope.job_id + '-' + scope.revision })
  if (result.draft) Object.assign(result.draft, scope)
  const stored = JSON.stringify(reviewBrief(task, result).brief)
  const key = 'pebble.brief.' + scope.job_id
  sessionStorage.setItem(key, stored)
  task.brief = reviewBrief(task, JSON.parse(sessionStorage.getItem(key)!)).brief
}

export function unverifiedCompletion(t: Task) {
  return (
    t.remote &&
    t.job.state === 'completed' &&
    (t.brief?.revision !== t.job.version || t.marks.t_verified_completion === undefined)
  )
}
export function displayState(t: Task) {
  if (t.job.state === 'completed' && (withheld(t) || limitReason(t))) return 'partial'
  return unverifiedCompletion(t) ? (t.remote?.error ? 'failed' : 'running') : t.job.state
}

export class SampleRunner {
  readonly tasks: Task[] = []
  private active = new Set<Task>()
  private queue: Task[] = []
  private timers = new Map<Task, ReturnType<typeof setTimeout>>()
  private subscribers = new Set<() => void>()
  private counter = 0
  private instant: boolean

  constructor(options: { instant?: boolean } = {}) {
    this.instant = options.instant ?? false
  }

  subscribe = (fn: () => void) => {
    this.subscribers.add(fn)
    return () => {
      this.subscribers.delete(fn)
    }
  }
  snapshot = () => this.counter
  latest?: Task
  protected notify(task?: Task) {
    if (task) this.latest = task
    this.counter++
    this.subscribers.forEach((fn) => fn())
  }

  submit(sample: Sample, request_key: string): Task {
    const t_submit = performance.now()
    const existing = this.tasks.find((t) => t.request_key === request_key)
    if (existing) {
      if (sample !== existing.sample) throw Error('Request key conflict')
      return existing
    }
    const inputs = samples[sample]
    const task: Task = {
      request_key,
      sample,
      inputs,
      marks: { t_submit },
      benchmark: { t_submit },
      job: { job_id: crypto.randomUUID(), version: 1, last_sequence: 0, state: 'sending' },
      events: [],
      rejected: 0,
      meeting: null,
      brief: null,
      sources: new Set(),
      // Keep the pending output independent of its reference evidence.
      result: structuredClone(inputs.expected.brief),
      plan: [...inputs.expected.events],
      discarded: false,
    }
    this.tasks.unshift(task)
    this.enqueue(task)
    return task
  }

  // Called from React's layout effect after the feedback DOM commits, never from fixture timings.
  visual(task: Task) {
    task.marks.t_first_visual_reaction ??= performance.now()
    if (task.events.some((e) => e.revision === task.job.version && e.type === 'queued')) {
      task.marks.t_confirmed_receipt ??= performance.now()
    }
  }

  // Only explicit submissions have a start time in this performance clock.
  // A redirect can reset the runner's step marks, but the user's wait continues.
  measureDisplay() {
    let changed = false
    const now = performance.now()
    for (const task of this.tasks) {
      const run = task.benchmark
      if (!run) continue
      const mark = (key: Exclude<keyof Marks, 't_submit'>) => {
        if (run[key] !== undefined) return
        run[key] = now
        changed = true
      }
      mark('t_first_visual_reaction')
      if (task.marks.t_confirmed_receipt !== undefined || task.remote?.submitted)
        mark('t_confirmed_receipt')
      if (task.meeting && task.marks.t_first_useful_result !== undefined) mark('t_first_useful_result')
      if (
        displayState(task) === 'completed' &&
        task.brief?.revision === task.job.version &&
        task.marks.t_verified_completion !== undefined
      )
        mark('t_verified_completion')
    }
    if (changed) this.notify()
  }

  private enqueue(task: Task) {
    if (this.active.size >= 2) {
      if (task.plan[0]?.type === 'queued') emit(task, task.plan.shift()!)
      else emit(task, { type: 'queued', step: 'request', display_key: 'job.queued' })
      // The first visible state is itself the receipt. Record both at DOM commit.
      this.queue.push(task)
    } else {
      this.active.add(task)
      this.schedule(task, 130)
    }
    this.notify(task)
  }

  position(task: Task) {
    return this.queue.indexOf(task) + 1
  }

  private release(task: Task) {
    clearTimeout(this.timers.get(task))
    this.timers.delete(task)
    this.active.delete(task)
    this.queue = this.queue.filter((other) => other !== task)
    const next = this.queue[0]
    if (next && this.active.size < 2) {
      this.queue.shift()
      this.active.add(next)
      this.schedule(next, 130)
    }
    this.notify(task)
  }

  private schedule(task: Task, delay: number) {
    if (this.instant) return this.advance(task)
    const timer = setTimeout(() => {
      if (this.timers.get(task) === timer) this.advance(task)
    }, delay)
    this.timers.set(task, timer)
  }

  private advance(task: Task): void {
    if (!this.active.has(task) || task.job.state === 'stopped') return
    const next = task.plan.shift()
    if (!next) return this.release(task)
    try {
      const change = task.inputs.redirect
      if (change && next.display_key === 'job.redirected') {
        task.job = redirect(task.job, change.expected_version)
        task.marks = { t_submit: performance.now() }
        task.meeting = null
        task.sources.clear()
        // Deliberately deliver the stale fixture before the next valid sequence.
        const late = {
          ...change.late_event,
          job_id: task.job.job_id,
          sequence: task.job.last_sequence + 1,
        }
        try {
          acceptEvent(task.job, late)
          throw Error('Unexpected stale acceptance')
        } catch (error) {
          if (!(error instanceof Error && error.message.includes('stale revision'))) throw error
          task.rejected++
        }
      }
      if (next.revision !== task.job.version) throw Error('Stale sample step')
      if (next.type === 'evidence_ready') this.collect(task, next)
      if (next.type === 'partial' || next.type === 'completed') {
        verifyResult(task)
        emit(task, { ...next, artifact_id: task.brief!.artifact_id }, next.revision)
        if (next.type === 'completed') task.marks.t_verified_completion = performance.now()
      } else {
        emit(task, next, next.revision)
      }
      if (next.type === 'queued' && (this.instant || task.marks.t_first_visual_reaction !== undefined)) {
        task.marks.t_confirmed_receipt ??= performance.now()
      }
      if (next.type === 'evidence_ready') task.marks.t_first_useful_result ??= performance.now()
    } catch {
      task.brief = null
      emit(task, { type: 'failed', step: 'verify', display_key: 'brief.invalid' })
      return this.release(task)
    }
    if (!task.plan.length || next.type === 'input_needed') return this.release(task)
    this.notify(task)
    this.schedule(task, 450)
  }

  private collect(task: Task, event: JobEvent) {
    if (event.step === 'calendar') {
      const match = task.inputs.calendar.find((m) => m.event_id === event.artifact_id)
      if (!match) throw Error('Unknown calendar event')
      task.meeting = match
      task.sources.add(match.event_id)
    } else if (event.step === 'gmail' && task.inputs.gmail === 'granted') {
      for (const mail of task.inputs.messages) {
        if (mail.sender === task.meeting?.organizer) task.sources.add(mail.source_id)
      }
    }
  }

  pause(task: Task) {
    if (!this.active.has(task) || task.job.state !== 'running') return
    emit(task, { type: 'pausing', step: 'control', display_key: 'Pausing' })
    emit(task, { type: 'paused', step: 'control', display_key: 'Paused' })
    this.release(task)
  }

  resume(task: Task) {
    if (task.job.state !== 'paused') return
    emit(task, { type: 'resumed', step: 'control', display_key: 'Resumed' })
    this.enqueue(task)
  }

  stop(task: Task) {
    if (!['sending', 'queued', 'running', 'paused', 'needs_input'].includes(task.job.state)) return
    task.plan = []
    emit(task, { type: 'stopping', step: 'control', display_key: 'Stopping' })
    // Only the local runner can confirm its own cancellation. Ordinary events
    // cannot advance a stopping job, even if they claim it has stopped.
    const sequence = task.job.last_sequence + 1
    task.events.push(parse('JobEvent', {
      job_id: task.job.job_id, revision: task.job.version, sequence,
      timestamp_utc: new Date().toISOString(), type: 'stopped', step: 'control', display_key: 'Stopped',
    }))
    task.job = parse('Job', { ...task.job, state: 'stopped', last_sequence: sequence })
    this.release(task)
  }

  choose(task: Task, id: string) {
    if (task.job.state !== 'needs_input') return
    const meeting = task.inputs.calendar.find((m) => m.event_id === id)
    if (!meeting) throw Error('Unknown meeting')
    this.restart(task, 'choose', id === 'northwind' ? null : meeting)
  }

  recover(task: Task, action: 'reconnect' | 'calendar') {
    if (task.job.state !== 'partial') return
    this.restart(task, action, action === 'calendar' ? task.meeting : null)
  }

  private restart(task: Task, action: string, only: Meeting | null) {
    task.job = redirect(task.job, task.job.version)
    task.sources.clear()
    // Recovery keeps the same meeting visible while the new revision verifies its sources.
    if (action === 'choose') task.meeting = null
    task.brief = null
    task.marks = { t_submit: performance.now() }
    if (!only) task.inputs = samples.standard
    task.result = only ? calendarOnly(task.inputs, only) : structuredClone(samples.standard.expected.brief)
    task.plan = samples.standard.expected.events
      .filter((event) => !only || event.step !== 'gmail')
      .map((event) => {
        const step = { ...event, revision: task.job.version }
        if (event.type === 'queued') step.display_key = 'job.' + action
        if (only && event.step === 'calendar' && event.artifact_id) step.artifact_id = only.event_id
        return step
      })
    this.enqueue(task)
  }

  protected remove(task: Task) {
    const index = this.tasks.indexOf(task)
    if (index < 0) return
    // Local samples own a session brief. Keep the job visible if its purge fails.
    if (!task.remote) {
      const key = 'pebble.brief.' + task.job.job_id
      sessionStorage.removeItem(key)
      if (sessionStorage.getItem(key) !== null) throw Error('Local deletion unconfirmed')
    }
    this.tasks.splice(index, 1)
    if (this.latest === task) delete this.latest
    this.notify()
  }
  async deleteJob(task: Task) {
    this.remove(task)
  }

  save(task: Task, draft: MeetingBrief['draft']) {
    if (!task.brief?.draft || displayState(task) !== 'completed') return
    const updated = verifyBrief(task.job, { ...task.brief, draft }, task.sources)
    if (!task.remote) sessionStorage.setItem('pebble.brief.' + task.job.job_id, JSON.stringify(updated))
    task.brief = updated
    delete task.edit
    task.discarded = !draft
    this.notify(task)
  }
}
