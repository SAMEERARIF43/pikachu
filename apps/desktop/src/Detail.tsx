import { useState } from 'react'
import {
  CalendarDays,
  Check,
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
import type { MeetingBrief, PrivateDraft } from '@pikachu/contracts'
import { steps, type Meeting } from './samples'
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

function Evidence({ brief }: { brief: MeetingBrief }) {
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
            <small>Sample account · {source.account}</small>
          </article>
        ))}
      </div>
    </section>
  )
}

function Draft({ task, initial, runner }: { task: Task; initial: PrivateDraft; runner: SampleRunner }) {
  const [draft, set] = useState(task.edit ?? initial)
  const [notice, say] = useState('')
  const [discard, confirm] = useState(false)
  function edit(value: PrivateDraft) {
    task.edit = value
    set(value)
    say('')
  }
  const dirty = draft.subject !== initial.subject || draft.body !== initial.body
  function save(remove = false) {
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
      <p>To {draft.recipient}</p>
      <label>
        Subject
        <input
          value={draft.subject}
          onChange={(e) => {
            edit({ ...draft, subject: e.target.value })
          }}
        />
      </label>
      <label>
        Message
        <textarea
          value={draft.body}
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
        <button onClick={() => confirm(!discard)}>
          <Trash2 />
          Discard
        </button>
        <button
          className="primary"
          disabled={!draft.subject.trim() || !draft.body.trim()}
          onClick={() => save()}
        >
          <Save />
          Save privately
        </button>
      </div>
      {discard && (
        <div className="buttons">
          Discard this draft?
          <button onClick={() => save(true)}>Yes, discard</button>
          <button onClick={() => confirm(false)}>Keep editing</button>
        </div>
      )}
      <small role="status">
        {notice || (dirty ? 'Unsaved edits' : 'Saved privately for this session.')}
      </small>
    </section>
  )
}

function Result({ task, runner }: { task: Task; runner: SampleRunner }) {
  const b = task.brief!
  return (
    <>
      <section className="facts">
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
        <p>{b.missing_context.join(' ') || 'No gaps in the selected sample sources.'}</p>
        {task.job.state === 'partial' && (
          <div className="buttons">
            <button onClick={() => runner.recover(task, 'reconnect')}>Reconnect</button>
            <button onClick={() => runner.recover(task, 'calendar')}>Finish with calendar only</button>
            <small>Reconnection is simulated locally.</small>
          </div>
        )}
      </section>
      <Evidence brief={b} />
      {b.draft && <Draft task={task} runner={runner} initial={b.draft} />}
      {task.discarded && <p role="status">Draft discarded. Nothing sent.</p>}
    </>
  )
}

export function Detail({ task, runner }: { task: Task; runner: SampleRunner }) {
  const { job, meeting, events, inputs } = task
  const state = job.state
  const position = runner.position(task)
  return (
    <>
      {meeting && (
        <section className="meeting">
          <h3>
            <CalendarDays />
            Meeting
          </h3>
          <h2>{meeting.title}</h2>
          <p>
            {schedule(meeting)} · {meeting.organizer}
          </p>
        </section>
      )}
      {position > 0 && <p>Waiting in queue · Position {position}</p>}
      {state === 'needs_input' && (
        <>
          <h2>Which meeting?</h2>
          <p>Choose a calendar event before checking any email.</p>
          {inputs.calendar
            .filter((m) => inputs.expected.choices.includes(m.event_id))
            .map((m) => (
              <button
                className="choice"
                key={m.event_id}
                onClick={() => runner.choose(task, m.event_id)}
              >
                <b>{m.title}</b>
                <small>
                  {schedule(m)} · {m.organizer}
                </small>
              </button>
            ))}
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
        </>
      )}
      {task.brief && <Result task={task} runner={runner} />}
      {state === 'stopped' && <p>Stopped. No further steps will run. Nothing was sent.</p>}
      {state === 'failed' && (
        <p>Could not verify or save the sample. Check local storage and try again.</p>
      )}
      <div className="buttons">
        {state === 'running' && (
          <button onClick={() => runner.pause(task)}>
            <Pause />
            Pause
          </button>
        )}
        {state === 'paused' && (
          <button onClick={() => runner.resume(task)}>
            <Play />
            Resume
          </button>
        )}
        {['queued', 'sending', 'needs_input', 'running', 'paused'].includes(state) && (
          <button onClick={() => runner.stop(task)}>
            <Square />
            Stop
          </button>
        )}
      </div>
      <section className="timeline">
        <h3>Progress timeline</h3>
        {!events.length && <p>Starting local sample…</p>}
        <ol>
          {events.map((event) => (
            <li key={event.sequence}>
              <Check />
              {steps[event.display_key] ?? event.display_key}
              <time dateTime={event.timestamp_utc}>
                {new Date(event.timestamp_utc).toLocaleTimeString()}
              </time>
            </li>
          ))}
        </ol>
        {task.rejected > 0 && <small>Ignored a late result from the previous meeting.</small>}
      </section>
    </>
  )
}
