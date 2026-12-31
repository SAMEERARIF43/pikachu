import type { MeetingBrief } from '@pikachu/contracts'
import type { Snapshot } from './api'
import { parse, verifyBrief } from './contracts'
import { verifyLiveBrief } from './liveBrief'
import { samples } from './samples'
import type { Task } from './runner'

const limits = new Map([
  ['job.job_deadline', 'Time limit reached'],
  ['job.provider_timeout', 'Provider time limit reached'],
  ['job.step_timeout', 'Step time limit reached'],
  ['job.step_limit', 'Step limit reached'],
  ['job.retries_exhausted', 'Retry limit reached'],
  ['job.daily_provider', 'Daily provider budget exhausted'],
  ['job.spend_limit', 'Spend limit reached'],
])

export function limitReason(task: Task) {
  if (task.job.state === 'stopping' || task.job.state === 'stopped') return
  const event = task.events.findLast((e) =>
    e.job_id === task.job.job_id && e.revision === task.job.version &&
    (e.type === 'partial' || e.type === 'failed') && limits.has(e.display_key),
  )
  return event && limits.get(event.display_key)
}

const sameIds = (ids: string[], expected: string[]) =>
  ids.length === expected.length && expected.every((id) => ids.includes(id))

// A real source ID alone doesn't prove a statement. Only the two fictional
// exchanges have confirmed decisions and commitments. Live briefs are metadata only.
const exchanges = [samples.standard.expected.brief, samples['changed-intent'].expected.brief]

function checkFacts(task: Task, brief: MeetingBrief) {
  const decision = brief.last_decision
  if (task.remote?.live) {
    if (decision || brief.commitments.length) throw Error('Metadata only')
    return
  }
  const id = brief.meeting.event_id
  const meeting = task.inputs.calendar.find((item) => item.event_id === id)
  const expected = exchanges.find((item) => item?.meeting.event_id === id)
  if (!meeting || task.meeting?.event_id !== id ||
      meeting.title !== brief.meeting.title || meeting.organizer !== brief.meeting.organizer ||
      meeting.starts_at_utc !== brief.meeting.starts_at_utc) throw Error('Unmatched meeting')
  for (const source of brief.evidence) {
    // Calendar match time is generated at runtime. Message sent times are fixed.
    if (source.kind === 'calendar') {
      if (source.source_id !== id || source.account !== task.inputs.account ||
          source.excerpt !== meeting.title || source.locator !== 'sample://calendar/' + id)
        throw Error('Unrecognized calendar evidence')
    } else if (!expected?.evidence.some((item) => item.source_id === source.source_id &&
      item.kind === source.kind && item.account === source.account && item.excerpt === source.excerpt &&
      item.timestamp_utc === source.timestamp_utc && item.locator === source.locator))
      throw Error('Unrecognized message evidence')
  }
  if (!decision && !brief.commitments.length) return
  if (!expected) throw Error('No authorized claims')
  if (decision && (
    !expected.last_decision || decision.statement !== expected.last_decision.statement ||
    !sameIds(decision.source_ids, expected.last_decision.source_ids)
  )) throw Error('Unsupported decision')
  for (const c of brief.commitments) {
    if (!expected.commitments.some((source) =>
      c.owner === source.owner && c.deliverable === source.deliverable &&
      c.due_date === source.due_date && sameIds(c.source_ids, source.source_ids),
    )) throw Error('Unsupported commitment')
  }
}

// Remember only the affected revision on rejection, never the rejected payload.
export function reviewBrief(task: Task, data: unknown, allowed = task.sources, snapshot?: Snapshot) {
  try {
    if (task.remote?.live) {
      if (!snapshot) throw Error('Missing live snapshot')
      return verifyLiveBrief(snapshot, data, snapshot.meeting_id)
    }
    const brief = verifyBrief(snapshot ?? task.job, data, allowed)
    checkFacts(task, brief)
    return { brief, allowed }
  } catch (error) {
    if (data && typeof data === 'object' &&
        ('evidence' in data || 'last_decision' in data || 'commitments' in data)) {
      task.unsupportedRevision = task.job.version
      task.brief = null
      delete task.edit
      delete task.marks.t_verified_completion
    }
    throw error
  }
}

export function withheld(task: Task) {
  if (task.job.state === 'stopping' || task.job.state === 'stopped') return false
  if (task.unsupportedRevision === task.job.version) return true
  if (!task.brief) return false
  try {
    // Live metadata is authorized by verifyLiveBrief at intake, never by sample IDs.
    const brief = task.remote?.live
      ? parse('MeetingBrief', task.brief)
      : verifyBrief(task.job, task.brief, task.sources)
    checkFacts(task, brief)
    return false
  } catch {
    return true
  }
}
