import { parse } from './contracts'
import type { MeetingBrief, Scenario } from '@pikachu/contracts'
import standard from '../../fixtures/northwind/standard.json'
import ambiguous from '../../fixtures/northwind/ambiguous-meeting.json'
import revoked from '../../fixtures/northwind/revoked-gmail.json'
import changed from '../../fixtures/northwind/changed-intent.json'

export const samples = {
  standard: parse('Scenario', standard),
  'ambiguous-meeting': parse('Scenario', ambiguous),
  'revoked-gmail': parse('Scenario', revoked),
  'changed-intent': parse('Scenario', changed),
}
export type Sample = keyof typeof samples
export type Meeting = MeetingBrief['meeting']

export const titles: Record<Sample, string> = {
  standard: 'Meeting brief',
  'ambiguous-meeting': 'Ambiguous meeting',
  'revoked-gmail': 'Revoked Gmail',
  'changed-intent': 'Changed intent',
}

export const steps: Record<string, string> = {
  'job.queued': 'Request queued',
  'calendar.search': 'Checking the sample calendar',
  'calendar.matched': 'Meeting found',
  'gmail.fetch': 'Checking sample messages',
  'gmail.found': 'Messages matched by address',
  'brief.verified': 'Brief verified',
  'calendar.choose_meeting': 'Choose a meeting',
  'gmail.permission_revoked': 'Gmail access revoked',
  'job.redirected': 'Meeting changed',
  'job.reconnect': 'Using fictional sample messages',
  'job.calendar': 'Scope changed to calendar only',
  'job.choose': 'Meeting selected',
  'job.pausing': 'Pausing',
  'job.paused': 'Paused',
  'job.resumed': 'Resume queued',
  'job.stopping': 'Stopping',
  'job.stopped': 'Stopped',
  'job.retry': 'Retry queued',
  'job.clarified': 'Meeting selected',
  'gmail.missing': 'Required messages unavailable',
  'job.retry_scheduled': 'Retry scheduled',
  'job.retries_exhausted': 'Retry limit reached',
  'brief.invalid': 'Verification failed',
  'calendar.choice_expired': 'Choice expired',
}

// The Tuesday kickoff has no matching messages. Never borrow the Friday review's claims.
export function calendarOnly(sample: Scenario, meeting: Meeting): MeetingBrief {
  const base = structuredClone(samples['revoked-gmail'].expected.brief!)
  base.meeting = meeting
  const original = sample.expected.brief?.evidence.find(
    (entry) => entry.kind === 'calendar' && entry.source_id === meeting.event_id,
  )
  base.evidence = [
    original ?? {
      source_id: meeting.event_id,
      account: sample.account,
      timestamp_utc: sample.now_utc,
      kind: 'calendar',
      locator: 'sample://calendar/' + meeting.event_id,
      excerpt: meeting.title,
    },
  ]
  base.missing_context = ['Calendar only. No email commitments verified.']
  return base
}
