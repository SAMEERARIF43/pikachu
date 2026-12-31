import { useLayoutEffect, useRef, useState } from 'react'
import { apiNotice } from './api'
import type { ActivityClient } from './activity'
import type { SampleRunner, Task } from './runner'

// Only export operational metadata. Even event step names and display keys
// can carry arbitrary strings, so leave them out along with the brief and draft.
export function historyJSON(task: Task, milestones = true) {
  const { job_id, state, version, last_sequence } = task.job
  return JSON.stringify(
    {
      job_id,
      state,
      version,
      last_sequence,
      calendar_only: !!task.remote?.calendarOnly,
      events: milestones ? task.events.map(({ revision, sequence, timestamp_utc, type }) => ({
        revision, sequence, timestamp_utc, type,
      })) : undefined,
    },
    null,
    2,
  )
}

type Choice = { id: string; label: string; detail: string; json: () => string }
type Controls = {
  scope: string
  choices: Choice[]
  deletion: string
  onDelete: () => Promise<void>
  disabled: boolean
  activity?: boolean
}

function HistoryControls({ scope, choices, deletion, onDelete, disabled, activity }: Controls) {
  const [view, show] = useState<'export' | 'delete' | null>(null)
  const [choice, choose] = useState('')
  const [busy, lock] = useState(false)
  const [notice, say] = useState('')
  const selected = choices.find((option) => option.id === choice) ?? choices[0]
  const panel = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const restore = useRef(false)

  useLayoutEffect(() => {
    if (busy || disabled || !restore.current) return
    restore.current = false
    if (view === 'delete') cancel.current?.focus()
    else if (trigger.current?.disabled) panel.current?.focus()
    else trigger.current?.focus()
  }, [busy, disabled, view])

  function close(message: string) {
    restore.current = true
    show(null)
    choose('')
    say(message)
  }

  async function remove() {
    if (busy || disabled || view !== 'delete') return
    lock(true)
    say('Deletion pending confirmation…')
    try {
      await onDelete()
      // The parent owns confirmed removal and its announcement.
      close('')
    } catch (error) {
      restore.current = true
      say(apiNotice(error, 'Could not confirm deletion. The job is still in History.'))
    } finally {
      lock(false)
    }
  }

  function download() {
    if (!selected || disabled) return
    try {
      const file = new Blob([selected.json()], { type: 'application/json' })
      const url = URL.createObjectURL(file)
      try {
        const a = document.createElement('a')
        a.href = url
        a.download = 'pebble-' + selected.id + '.json'
        a.click()
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
      close('Local JSON download requested.')
    } catch {
      say('Could not start a local download in this window.')
    }
  }

  return (
    <div
      className="history-actions"
      ref={panel}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (!view || event.key !== 'Escape') return
        event.stopPropagation()
        if (!busy) close('Cancelled. History unchanged.')
      }}
    >
      {!view ? (
        <div className="buttons">
          <button
            ref={trigger}
            disabled={disabled || !selected}
            onClick={() => { say(''); show('export') }}
          >
            {activity ? 'Export activity JSON' : 'Export local JSON'}
          </button>
          <button disabled={disabled} onClick={() => { say(''); show('delete') }}>
            {activity ? 'Delete activity history' : 'Delete job'}
          </button>
        </div>
      ) : (
        <section className="history-review" aria-label={view === 'export' ? 'Export preview' : 'Deletion preview'}>
          <strong>{scope}</strong>
          {view === 'export' ? (
            <>
              <label>
                Export scope
                <select autoFocus value={selected?.id} onChange={(e) => choose(e.target.value)}>
                  {choices.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                </select>
              </label>
              <p aria-live="polite">{selected?.detail}</p>
              <p>
                Local JSON only. History never collects or exports raw window titles, URLs, screenshots,
                keystrokes, and credentials. Email content and private drafts are excluded.
              </p>
            </>
          ) : (
            <>
              <p>{deletion}</p>
              <h3>What remains in Google</h3>
              <p>Calendar events, Gmail messages, and upstream OAuth grants stay in your Google account.</p>
              <p>
                Pebble only reads Google data when connected and never changes or deletes it.
                Revoke access in Google Account settings.
              </p>
            </>
          )}
          <div className="buttons">
            <button
              ref={cancel}
              autoFocus={view === 'delete'}
              disabled={busy}
              onClick={() => close('Cancelled. History unchanged.')}
            >
              Cancel
            </button>
            {view === 'export' ? (
              <button disabled={disabled || !selected} onClick={download}>Download JSON</button>
            ) : (
              <button disabled={busy || disabled} onClick={remove}>
                {activity ? 'Confirm deletion' : 'Confirm delete'}
              </button>
            )}
          </div>
        </section>
      )}
      <small role="status" aria-live="polite">{notice}</small>
    </div>
  )
}

export function HistoryActions({
  task,
  runner,
  onDelete,
}: {
  task: Task
  runner: SampleRunner
  onDelete: () => Promise<void>
}) {
  const { version, state, last_sequence } = task.job
  const summary = 'Job ID, status, revision, last sequence and calendar-only flag'
  return (
    <HistoryControls
      key={[version, state, last_sequence].join('-')}
      scope={(task.remote ? 'Workspace API' : 'Local preview') +
        ' · 1 job · ' + state + ' · revision ' + version + ' · ID ' + task.job.job_id}
      choices={[
        { id: 'summary', label: 'Job summary', detail: summary + '.', json: () => historyJSON(task, false) },
        {
          id: 'milestones', label: 'Job summary and milestones',
          detail: summary + ' and ' + task.events.length + ' available milestones with times and event types.',
          json: () => historyJSON(task),
        },
      ]}
      deletion={task.remote
        ? 'Permanently delete this Pebble workspace job, its event history, saved brief and private draft. Other jobs are unchanged.'
        : 'Remove this sample job, its history, brief and private draft from this window. No server or Google account is contacted.'}
      disabled={!!(task.deleting || task.remote?.pending || task.remote?.stopFence)}
      onDelete={async () => {
        if (!runner.tasks.includes(task) || task.job.version !== version ||
            task.job.state !== state || task.job.last_sequence !== last_sequence ||
            task.remote?.pending || task.remote?.stopFence) {
          throw Error('Review the updated job first')
        }
        await onDelete()
      }}
    />
  )
}

type ActivityHistory = Awaited<ReturnType<ActivityClient['historyData']>>

export function ActivityHistoryActions({ history, disabled, onDelete }: {
  history: ActivityHistory | undefined
  disabled: boolean
  onDelete: () => Promise<void>
}) {
  const choices: Choice[] = []
  if (history) {
    const idle = history.intervals.filter((item) => item.kind === 'afk').length
    const active = history.intervals.length - idle
    const recap = history.recaps.reduce((totals, row) => ({
      active_minutes: totals.active_minutes + row.active_minutes,
      afk_minutes: totals.afk_minutes + row.afk_minutes,
    }), { active_minutes: 0, afk_minutes: 0 })
    choices.push(
      {
        id: 'minutes', label: 'Recorded minute totals',
        detail: active + ' min active and ' + idle + ' min AFK. No individual intervals or labels.',
        json: () => JSON.stringify({ active_minutes: active, afk_minutes: idle }),
      },
      {
        id: 'recaps', label: 'Daily recap totals',
        detail: history.recaps.length + (history.recaps.length === 1 ? ' daily recap' : ' daily recaps') +
          ' · ' + recap.active_minutes + ' min active · ' +
          recap.afk_minutes + ' min AFK. No recap text.',
        json: () => JSON.stringify({ recap_count: history.recaps.length, ...recap }),
      },
    )
  }
  return (
    <HistoryControls
      key={disabled ? 'pending' : 'ready'}
      activity
      scope="Workspace API · Daily activity"
      choices={choices}
      deletion="Permanently delete all activity intervals and daily recaps in this Pebble workspace. Tracking and project labels will turn off. Privacy Pause stays unchanged. Jobs and briefs are kept."
      disabled={disabled}
      onDelete={onDelete}
    />
  )
}
