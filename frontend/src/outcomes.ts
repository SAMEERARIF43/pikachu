import type { MeetingBrief } from '@pikachu/contracts'
import { verifyBrief } from './contracts'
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
function checkFacts(brief: MeetingBrief, live: boolean) {
  const decision = brief.last_decision
  if (!decision && !brief.commitments.length) return
  const expected = [samples.standard, samples['changed-intent']]
    .map((sample) => sample.expected.brief)
    .find((item) => item?.meeting.event_id === brief.meeting.event_id)
  if (live || !expected) throw Error('No authorized claims')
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
  for (const source of brief.evidence) {
    if (!expected.evidence.some((item) => item.source_id === source.source_id &&
      item.kind === source.kind && item.account === source.account && item.excerpt === source.excerpt &&
      item.timestamp_utc === source.timestamp_utc && item.locator === source.locator))
      throw Error('Unrecognized evidence')
  }
}

function hasClaims(data: unknown) {
  if (!data || typeof data !== 'object') return false
  const b = data as Partial<MeetingBrief>
  return !!(b.last_decision || b.commitments?.length || b.draft ||
    'verified' in data || 'flagged' in data || 'unverified' in data)
}

// Remember only the affected revision on rejection, never the rejected payload.
export function reviewBrief(task: Task, data: unknown, verify: () => MeetingBrief) {
  try {
    const brief = verify()
    checkFacts(brief, !!task.remote?.live)
    return brief
  } catch (error) {
    if (hasClaims(data)) {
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
  if (!hasClaims(task.brief)) return false
  try {
    checkFacts(verifyBrief(task.job, task.brief, task.sources), !!task.remote?.live)
    return false
  } catch {
    return true
  }
}
