import { limitReason, withheld } from './outcomes'
import { apiNotice } from './api'
import { useEffect, useRef, useState } from 'react'
import {
  CalendarDays,
  ShieldCheck,
  ChevronRight,
  Copy,
  LockKeyhole,
  ListChecks,
  Lightbulb,
  History,
  CircleHelp,
  Mail,
  Pause,
  Play,
  Save,
  Square,
  Trash2,
} from 'lucide-react'
import type { JobEvent, MeetingBrief, PrivateDraft } from '@pikachu/contracts'
import { steps, type Meeting } from './samples'
import { Consent, ConsentPreview } from './Consent'
import { ApiRunner } from './apiRunner'
import { type SampleRunner, type Task } from './runner'

function schedule(m: Meeting) {
  return new Date(m.starts_at_utc).toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: m.time_zone,
    timeZoneName: 'short',
  })
}

function Evidence({ brief, live }: { brief: MeetingBrief; live: boolean }) {
  const [open, expand] = useState(false)
  return (
    <section className="inspector">
      <button aria-expanded={open} aria-controls="evidence" onClick={() => expand(!open)}>
        <ChevronRight aria-hidden="true" />
        Inspect evidence ({brief.evidence.length})
      </button>
      <div id="evidence" hidden={!open}>
        {brief.evidence.map((source) => (
          <article key={source.source_id}>
            <b>
              {source.kind === 'gmail' ? <Mail /> : <CalendarDays />}
              {source.kind === 'gmail' ? 'Gmail' : 'Calendar'} · {source.source_id}
            </b>
            <p>{source.excerpt}</p>
            <small>
              {brief.meeting.organizer} ·{' '}
              {new Date(source.timestamp_utc).toLocaleDateString('en-US', {
                timeZone: brief.meeting.time_zone,
                dateStyle: 'medium',
              })}
            </small>
            <small>
              {live ? 'Google account' : 'Sample account'} · {source.account}
            </small>
            {live && <small>Provider homepage · {source.locator}</small>}
          </article>
        ))}
      </div>
    </section>
  )
}

function Draft({
  task,
  initial,
  runner,
}: {
  task: Task
  initial: PrivateDraft
  runner: SampleRunner
}) {
  const [draft, set] = useState(task.edit ?? initial)
  const [notice, say] = useState('')
  const [discard, confirm] = useState(false)
  const [busy, lock] = useState(false)
  const saveRequest = useRef<AbortController | null>(null)
  const live = task.remote?.live && runner instanceof ApiRunner
  useEffect(() => () => saveRequest.current?.abort(), [])
  function edit(value: PrivateDraft) {
    task.edit = value
    set(value)
    say('')
  }
  const dirty = draft.subject !== initial.subject || draft.body !== initial.body
  async function save(remove = false) {
    if (saveRequest.current) return
    if (live && runner instanceof ApiRunner) {
      if (remove) {
        delete task.edit
        set(initial)
        confirm(false)
        say('Unsaved edits discarded.')
        return
      }
      const controller = new AbortController()
      saveRequest.current = controller
      lock(true)
      try {
        await runner.saveLiveDraft(task, draft.subject, draft.body, controller.signal)
        if (!controller.signal.aborted) say('Saved privately and confirmed on the server.')
      } catch (error) {
        if (!controller.signal.aborted) say(apiNotice(error, 'Draft save could not be confirmed.'))
      } finally {
        saveRequest.current = null
        if (!controller.signal.aborted) lock(false)
      }
      return
    }
    try {
      runner.save(task, remove ? null : draft)
      say('Saved privately for this session.')
    } catch {
      say('Save failed. Check local storage or copy your draft.')
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(draft.subject + '\n\n' + draft.body)
      say('Copied to clipboard.')
    } catch {
      say('Clipboard unavailable. Select and copy the text manually.')
    }
  }
  return (
    <section className="draft">
      <h3>
        <LockKeyhole />
        Private draft — Nothing sent
      </h3>
      <small>
        {live
          ? 'Save changes privately in your workspace.'
          : 'Edits are session-local. Save privately to keep them here.'}
      </small>
      <p>To {draft.recipient}</p>
      <label>
        Subject
        <input
          value={draft.subject}
          disabled={busy}
          onChange={(e) => {
            edit({ ...draft, subject: e.target.value })
          }}
        />
      </label>
      <label>
        Message
        <textarea
          value={draft.body}
          disabled={busy}
          rows={3}
          onChange={(e) => {
            edit({ ...draft, body: e.target.value })
          }}
        />
      </label>
      <div className="buttons">
        <button onClick={copy}>
          <Copy />
          Copy
        </button>
        <button disabled={busy || (live && !dirty)} onClick={() => confirm(!discard)}>
          <Trash2 />
          Discard
        </button>
        <button
          className="primary"
          disabled={busy || !draft.subject.trim() || !draft.body.trim()}
          onClick={() => save()}
        >
          <Save />
          Save privately
        </button>
      </div>
      {discard && (
        <div className="buttons">
          {live ? 'Discard unsaved changes?' : 'Discard this draft?'}
          <button onClick={() => save(true)}>Yes, discard</button>
          <button onClick={() => confirm(false)}>Keep editing</button>
        </div>
      )}
      <small role="status" aria-live="polite">
        {notice ||
          (dirty
            ? 'Unsaved edits'
            : live
              ? 'Private draft in your workspace.'
              : 'Saved privately for this session.')}
      </small>
    </section>
  )
}

function Result({ task, runner }: { task: Task; runner: SampleRunner }) {
  const b = task.brief!
  const incomplete = task.job.state === 'partial' || !!limitReason(task)
  return (
    <>
      <div className="results">
        <section className="facts">
          <section aria-labelledby="verified-evidence">
            <h2 id="verified-evidence">
              <ShieldCheck /> Verified Evidence
            </h2>
            <h3>
              <History />
              Last decision
            </h3>
            <p>{b.last_decision?.statement ?? 'Unknown without email context.'}</p>
            <h3>
              <ListChecks />
              Commitments
            </h3>
            {b.commitments.length === 0 && <p>Unknown without email context.</p>}
            {b.commitments.map((c) => (
              <p key={c.deliverable}>
                {c.owner ?? 'Owner unknown'} · {c.deliverable} · {c.due_date ?? 'No date confirmed'}
              </p>
            ))}
            <Evidence brief={b} live={!!task.remote?.live} />
          </section>
          <h3>
            <Lightbulb />
            Suggested agenda
          </h3>
          {b.suggested_agenda.length ? (
            b.suggested_agenda.map((a) => <p key={a}>{a}</p>)
          ) : (
            <p>No suggestions available.</p>
          )}
          <h3>
            <CircleHelp />
            Missing context
          </h3>
          {!task.remote && task.sample === 'revoked-gmail' && (
            <p role="status" aria-live="polite">
              {task.job.state === 'partial'
                ? 'Calendar result preserved. Email context is unavailable.'
                : task.events.some((e) => e.display_key === 'job.calendar')
                  ? 'Finished with Calendar only. Email context is unavailable.'
                  : 'Preview restored with fictional Northwind messages. No Google account was accessed.'}
            </p>
          )}
          <p>
            {b.missing_context.join(' ') ||
              (incomplete
                ? 'Work stopped before the full brief could be confirmed.'
                : task.remote?.live
                  ? 'Metadata only. Email bodies and event descriptions were not used.'
                  : 'No gaps in the selected sample sources.')}
          </p>
          {task.remote &&
            runner instanceof ApiRunner &&
            task.job.state === 'partial' &&
            (task.sample === 'revoked-gmail' || task.remote.live) &&
            !task.remote.pending &&
            (task.remote.calendarOnly ? (
              <p role="status">
                {task.remote.live
                  ? 'Calendar only accepted by the server. The result remains partial.'
                  : 'Calendar only accepted on this device. The result remains partial.'}
              </p>
            ) : task.remote.live && !runner.live ? (
              <p>Select Live Google Workspace to continue this job.</p>
            ) : (
              <>
                <Consent
                  api={runner.workspace}
                  recovery={{
                    account: task.remote.live
                      ? b.evidence.find((source) => source.kind === 'calendar')!.account
                      : task.inputs.account,
                    job: task.job.job_id,
                    retry: (authorization) => runner.retryGmail(task, authorization),
                  }}
                />
                <button onClick={() => runner.acceptCalendar(task)}>
                  Finish with calendar only
                </button>
              </>
            ))}
          {!task.remote && task.sample === 'revoked-gmail' && task.job.state === 'partial' && (
            <ConsentPreview recover={(choice) => runner.recover(task, choice)} />
          )}
        </section>
        {!incomplete && b.draft && <Draft task={task} runner={runner} initial={b.draft} />}
      </div>
      {task.discarded && <p role="status">Draft discarded. Nothing sent.</p>}
    </>
  )
}

export function Detail({ task, runner }: { task: Task; runner: SampleRunner }) {
  const { job, meeting, events, inputs } = task
  const state = job.state
  const limit = limitReason(task)
  const flagged = withheld(task)
  const incomplete = flagged || !!limit || state === 'partial'
  function stepLabel(event: JobEvent) {
    if (incomplete && (event.type === 'completed' || event.display_key === 'brief.verified'))
      return 'Full result not verified'
    if (limit && event.revision === job.version && ['partial', 'failed'].includes(event.type))
      return limit
    if (task.remote && event.type === 'completed') return 'Server reported completion'
    return Object.hasOwn(steps, event.display_key) ? steps[event.display_key] : event.display_key
  }
  const meetingHeading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    // Recovery replaces the focused controls when the job revision changes.
    if (!task.remote && task.sample === 'revoked-gmail' && job.version > 1 &&
        document.activeElement === document.body) {
      meetingHeading.current?.focus()
    }
  }, [task, job.version])
  const position = runner.position(task)
  const blocked = runner instanceof ApiRunner && runner.recoveryBlocked && !!task.remote
  const fence = task.remote?.stopFence
  if (runner instanceof ApiRunner && task.remote && !blocked && fence) {
    const ended = ['completed', 'failed', 'partial'].includes(state)
    return (
      <>
        <p role="status">
          {task.remote.error && task.remote.error + ' · '}Last confirmed update{' '}
          {task.remote.confirmed ? new Date(task.remote.confirmed).toLocaleString() : 'unavailable'}
        </p>
        {!task.remote.pending && (
          <p role="alert">
            Stop pending confirmation · The original Stop could not be confirmed.
            Review revision {job.version} ({state}){meeting && ' · ' + meeting.title}.
          </p>
        )}
        {runner.canReviewStop(task) && (ended || task.remote.controls.includes('stop')) && (
          <button onClick={() => runner.reconcileStop(task, job, fence)}>
            {ended ? 'Acknowledge finished revision ' : 'Stop revision '}{job.version}
          </button>
        )}
        <button onClick={() => runner.sync(task)}>
          {task.remote.pending ? 'Retry connection' : 'Refresh job'}
        </button>
      </>
    )
  }
  if (blocked && fence && !task.remote?.pending)
    return <p role="alert">Stop is unconfirmed. Recovery is paused. Contact support to review the job.</p>
  // A restart may already be queued while the last confirmed state still looks terminal.
  const pendingRecovery = (state === 'partial' || state === 'failed') && !!task.remote?.pending
  const emergencyStop =
    blocked &&
    runner instanceof ApiRunner &&
    task.remote?.submitted &&
    (pendingRecovery || !['completed', 'failed', 'partial', 'stopped'].includes(state))
  return (
    <>
      {runner instanceof ApiRunner && task.remote && (
        <>
          <p className={task.remote.error ? 'network-status' : ''} role="status">
            {task.remote.error && task.remote.error + ' · '}Last confirmed update{' '}
            {task.remote.confirmed
              ? new Date(task.remote.confirmed).toLocaleString()
              : 'unavailable'}
          </p>
          {task.remote.conflict && (
            <p role="alert">
              Server rejected {task.remote.conflict}. Review the current job ({state}) before
              choosing another action.
            </p>
          )}
          {task.remote.error && !blocked && (
            <button onClick={() => runner.sync(task)}>Retry connection</button>
          )}
          {blocked && !task.remote.submitted && (
            <p role="alert">
              The server job is not confirmed. It may still be running. Contact support to locate
              and stop it.
            </p>
          )}
          {blocked &&
            task.remote.pending?.command === 'stop' &&
            task.remote.error &&
            !runner.emergencyStopPending(task) && (
              <p role="alert">Stop is not confirmed. Try again while this window remains open.</p>
            )}
          {!blocked && !task.remote.pending && (
            <div className="buttons">
              {task.remote.controls.includes('retry') &&
                !(state === 'partial' && (task.sample === 'revoked-gmail' || task.remote.live)) && (
                  <button onClick={() => runner.send(task, 'retry')}>Retry job</button>
                )}
              {task.remote.controls.includes('change') &&
                ['northwind', 'alpine']
                  .filter((id) => id !== meeting?.event_id)
                  .map((id) => (
                    <button key={id} onClick={() => runner.send(task, 'change', id)}>
                      Change to {id === 'alpine' ? 'Alpine' : 'Northwind'}
                    </button>
                  ))}
            </div>
          )}
          {!blocked && task.remote.pending && task.remote.pending.command !== 'stop' && (
            <p role="status">Awaiting {task.remote.pending.command} confirmation</p>
          )}
        </>
      )}
      {meeting && (
        <section className="meeting">
          <h3>
            <CalendarDays />
            Meeting
          </h3>
          <h2 ref={meetingHeading} tabIndex={-1}>{meeting.title}</h2>
          <p>
            {schedule(meeting)} · {meeting.organizer}
          </p>
        </section>
      )}
      {position > 0 && <p>Waiting in queue · Position {position}</p>}
      {state === 'needs_input' && !task.remote?.pending && (
        <>
          <h2>Which meeting?</h2>
          <p>Choose a calendar event before checking any email.</p>
          {inputs.calendar
            .filter((m) => (task.remote?.choices ?? inputs.expected.choices).includes(m.event_id))
            .map((m) => (
              <button
                className="choice"
                key={m.event_id}
                disabled={blocked}
                onClick={() => runner.choose(task, m.event_id)}
              >
                <b>{m.title}</b>
                <small>
                  {schedule(m)} · {m.organizer}
                </small>
              </button>
            ))}
          {!task.remote && (
            <details>
              <summary>Choose another event</summary>
              {inputs.calendar
                .filter((m) => !inputs.expected.choices.includes(m.event_id))
                .map((m) => (
                  <button
                    className="choice"
                    key={m.event_id}
                    onClick={() => runner.choose(task, m.event_id)}
                  >
                    {m.title} · {schedule(m)} · {m.organizer}
                  </button>
                ))}
            </details>
          )}
        </>
      )}
      <div className="buttons">
        {!blocked && !task.remote?.pending && state === 'running' && (
          <button onClick={() => runner.pause(task)}>
            <Pause />
            Pause
          </button>
        )}
        {!blocked && !task.remote?.pending && state === 'paused' && (
          <button onClick={() => runner.resume(task)}>
            <Play />
            Resume
          </button>
        )}
        {!blocked &&
          task.remote?.pending?.command !== 'stop' &&
          (pendingRecovery || ['queued', 'sending', 'needs_input', 'running', 'paused'].includes(state)) && (
            <button onClick={() => runner.stop(task)}>
              <Square />
              Stop
            </button>
          )}
        {emergencyStop && runner instanceof ApiRunner && (
          <button onClick={() => runner.stop(task)} disabled={runner.emergencyStopPending(task)}>
            <Square />
            {task.remote?.pending?.command === 'stop' ? 'Retry Stop' : 'Attempt Stop'}
          </button>
        )}
      </div>
      {incomplete && (
        <section className="work-summary" aria-label="Work summary" aria-live="polite">
          <div>
            <h3>Verified work</h3>
            <p>
              {meeting && task.sources.has(meeting.event_id)
                ? 'Calendar meeting confirmed.'
                : 'No verified results available.'}
            </p>
          </div>
          <div>
            <h3>Not completed / limit reached</h3>
            {flagged && <p>Unsupported claim flagged — not backed by authorized sources</p>}
            {limit && <p>{limit}. The full brief is incomplete.</p>}
            {!limit && !flagged && (
              <p>
                {task.sample === 'revoked-gmail'
                  ? 'Email decisions and commitments could not be verified.'
                  : 'Some requested work could not be verified.'}
              </p>
            )}
          </div>
        </section>
      )}
      <section className="timeline">
        <h3>Progress timeline</h3>
        {!events.length && (
          <p>
            {task.remote?.submitted
              ? 'No steps to display yet.'
              : 'Waiting for confirmation…'}
          </p>
        )}
        <ol>
          {events.map((event) => (
            <li key={event.sequence} aria-current={event === events.at(-1) ? 'step' : undefined}>
              <span className="milestone">{event.sequence}</span>
              {stepLabel(event)}
              <time dateTime={event.timestamp_utc}>
                {new Date(event.timestamp_utc).toLocaleTimeString()}
              </time>
            </li>
          ))}
        </ol>
        {task.rejected > 0 && <small>Ignored a late result from the previous meeting.</small>}
      </section>
      {task.brief && !flagged && <Result task={task} runner={runner} />}
      {state === 'stopped' && <p>Stopped. No further steps will run. Nothing was sent.</p>}
      {state === 'failed' && !incomplete && !task.remote && (
        <p>Could not verify or save the sample. Check local storage and try again.</p>
      )}
    </>
  )
}
