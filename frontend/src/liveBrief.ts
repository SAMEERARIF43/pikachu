import type { Job } from '@pikachu/contracts'
import { parse, verifyBrief } from './contracts'

export const liveCalendarId = (id: string | null | undefined) =>
  typeof id === 'string' && /^calendar-[a-f0-9]{64}$/.test(id)

export function verifyLiveBrief(job: Job, payload: unknown, meetingId: string | null) {
  const brief = parse('MeetingBrief', payload)
  const calendar = brief.evidence.filter((source) => source.kind === 'calendar')
  if (
    !liveCalendarId(meetingId) ||
    brief.meeting.event_id !== meetingId ||
    calendar.length !== 1 ||
    calendar[0]!.source_id !== meetingId ||
    brief.last_decision !== null ||
    brief.commitments.length !== 0 ||
    brief.evidence.some(
      (source) =>
        source.account !== calendar[0]!.account ||
        (source.kind === 'calendar'
          ? source.locator !== 'https://calendar.google.com/' ||
            source.excerpt !== 'Upcoming event metadata.'
          : source.locator !== 'https://mail.google.com/' ||
            source.excerpt !== 'Matching message metadata.' ||
            !/^gmail-[a-f0-9]{64}$/.test(source.source_id)),
    ) ||
    (job.state === 'partial' &&
      (brief.draft !== null || brief.missing_context.length === 0 || brief.evidence.length !== 1)) ||
    (job.state === 'completed' &&
      (!brief.draft || brief.missing_context.length || brief.evidence.length < 2)) ||
    (brief.draft &&
      (brief.draft.recipient !== brief.meeting.organizer ||
        brief.draft.source_ids.length !== 1 ||
        brief.draft.source_ids[0] !== meetingId))
  )
    throw Error('Invalid Google metadata brief')
  const allowed = new Set(brief.evidence.map((source) => source.source_id))
  return { brief: verifyBrief(job, brief, allowed), allowed }
}
