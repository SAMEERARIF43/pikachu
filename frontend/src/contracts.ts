import type { definitions, Job, JobEvent, MeetingBrief } from '@pikachu/contracts'
import type { Static } from '@sinclair/typebox'
import validators from 'virtual:contract-validators'

export type * from '@pikachu/contracts'

// Use the generated JSON Schema for shape checks. Runtime imports of the
// shared entry point would compile schemas inside the locked-down webview.
type Contracts = typeof definitions
export function parse<K extends keyof Contracts>(name: K, data: unknown): Static<Contracts[K]> {
  if (!Object.hasOwn(validators, name) || !validators[name](data)) {
    throw new Error('Invalid ' + name)
  }
  return data as Static<Contracts[K]>
}

function checkScope(job: Job, item: Pick<JobEvent, 'job_id' | 'revision'>) {
  if (item.job_id !== job.job_id || item.revision !== job.version) {
    throw new Error('Wrong job or stale revision')
  }
}

export function redirect(job: Job, expectedVersion: number): Job {
  if (job.state === 'stopped') throw new Error('Job stopped')
  if (job.version !== expectedVersion) throw new Error('Version conflict')
  return parse('Job', { ...job, version: job.version + 1, state: 'queued' })
}

export function acceptEvent(job: Job, data: unknown): Job {
  if (job.state === 'stopped') throw new Error('Job stopped')
  const event = parse('JobEvent', data)
  checkScope(job, event)
  if (event.sequence !== job.last_sequence + 1) throw new Error('Out of order event')
  const states: Record<JobEvent['type'], Job['state']> = {
    queued: 'queued',
    step_started: 'running',
    evidence_ready: 'running',
    input_needed: 'needs_input',
    delayed: job.state,
    pausing: 'pausing',
    paused: 'paused',
    resumed: 'running',
    stopping: 'stopping',
    stopped: 'stopped',
    partial: 'partial',
    failed: 'failed',
    completed: 'completed',
  }
  return parse('Job', { ...job, last_sequence: event.sequence, state: states[event.type] })
}

export function verifyBrief(job: Job, data: unknown, retrieved: ReadonlySet<string>): MeetingBrief {
  if (job.state === 'stopped') throw new Error('Job stopped')
  const brief = parse('MeetingBrief', data)
  checkScope(job, brief)
  if (brief.draft) checkScope(job, brief.draft)
  const sources = new Map(brief.evidence.map((item) => [item.source_id, item]))
  if (sources.size !== brief.evidence.length) throw new Error('Duplicate evidence')
  for (const id of sources.keys()) {
    if (!retrieved.has(id)) throw new Error('Unsupported source ID: ' + id)
  }
  if (sources.get(brief.meeting.event_id)?.kind !== 'calendar') {
    throw new Error('Missing calendar evidence')
  }
  for (const claim of [brief.last_decision, ...brief.commitments, brief.draft]) {
    for (const id of claim?.source_ids ?? []) {
      if (!sources.has(id)) throw new Error('Unsupported source ID: ' + id)
    }
  }
  return brief
}
