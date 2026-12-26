import { apiNotice } from './api'
import { useState } from 'react'
import type { SampleRunner, Task } from './runner'

// Whitelist operational fields. Never serialize the runner, fixture, source
// excerpts, private draft, credentials or request keys into a history export.
export function historyJSON(task: Task) {
  const { job_id, state, version, last_sequence } = task.job
  return JSON.stringify(
    {
      job_id,
      state,
      version,
      last_sequence,
      calendar_only: !!task.remote?.calendarOnly,
      events: task.events.map(({ revision, sequence, timestamp_utc, type, step }) => ({
        revision,
        sequence,
        timestamp_utc,
        type,
        step,
      })),
    },
    null,
    2,
  )
}

export function HistoryActions({
  task,
  runner,
  removed,
}: {
  task: Task
  runner: SampleRunner
  removed: () => void
}) {
  const [ask, confirm] = useState(false)
  const [busy, lock] = useState(false)
  const [notice, say] = useState('')
  async function deleteJob() {
    lock(true)
    try {
      await runner.deleteJob(task)
      removed()
    } catch (error) {
      lock(false)
      say(apiNotice(error, 'Could not confirm deletion. The job is still in History.'))
    }
  }
  function download() {
    try {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([historyJSON(task)], { type: 'application/json' }))
      a.download = 'job-' + task.job.job_id + '.json'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
      say('Requested a local download of status and available milestones only.')
    } catch {
      say('Local downloads are unavailable in this window.')
    }
  }
  return (
    <div className="history-actions">
      {task.deleting ? (
        <p role="status">Deleting job…</p>
      ) : ask ? (
        <>
          <p>
            Delete this job and its saved results permanently? Original Google events and messages remain
            untouched.
          </p>
          <div className="buttons">
            <button disabled={busy} onClick={deleteJob}>
              Confirm delete
            </button>
            <button disabled={busy} onClick={() => confirm(false)}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <div className="buttons">
          <button onClick={download}>Export local JSON</button>
          <button onClick={() => confirm(true)}>Delete job</button>
        </div>
      )}
      <small role="status">{notice}</small>
    </div>
  )
}
