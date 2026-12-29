import { useEffect, useRef, useState } from 'react'
import { LockKeyhole, ScanSearch, Square } from 'lucide-react'
import type { Connection } from './api'
import type { Playbook } from './contracts'
import * as uia from './nativeUia'
import { PlaybooksClient } from './playbooks'

type Session = { abort: AbortController; id?: number; saving?: boolean }

export function Teaching({
  connection,
  access,
  reason,
  disabled,
  onSaved,
}: {
  connection: Connection | null
  access: uia.Access | undefined
  reason: string
  disabled: boolean
  onSaved: (book: Playbook) => void
}) {
  const current = useRef<Session | undefined>(undefined)
  const [open, expand] = useState(false)
  const [denied, deny] = useState(false)
  const [phase, setPhase] = useState<'idle' | 'starting' | 'ready' | 'capture' | 'saving'>('idle')
  const [steps, setSteps] = useState<uia.Observation[]>([])
  const [name, rename] = useState('')
  const [message, say] = useState('')
  const [unconfirmed, retry] = useState<number>()

  const [recovery, recover] = useState(false)
  const [pending, identify] = useState<string | null>(null)
  const [checking, check] = useState(false)
  async function reconcile() {
    if (!connection || checking) return
    const api = new PlaybooksClient(connection)
    check(true)
    try {
      if (pending) {
        await api.cancelRecording(pending)
        identify(null)
        recover(false)
        say('Pending recording discarded.')
      } else {
        const id = await api.pendingRecording()
        identify(id)
        recover(!!id)
        say(
          id
            ? 'This account has a pending recording. Discard it only if it is yours.'
            : 'No pending recording. Refresh the library to check saved playbooks.',
        )
      }
    } catch {
      say('Recording status unconfirmed. Check your connection and retry.')
    } finally {
      check(false)
    }
  }
  async function release(id: number) {
    try {
      await uia.stop(id)
      retry(undefined)
    } catch {
      retry(id)
    }
  }
  function stop(message: string) {
    const session = current.current
    if (session?.saving) {
      recover(true)
      message = 'Save unconfirmed. Refresh the library and check for a pending recording.'
    }
    current.current = undefined
    session?.abort.abort()
    if (session?.id) void release(session.id)
    setSteps([])
    rename('')
    setPhase('idle')
    expand(false)
    say(message)
  }
  useEffect(() => {
    deny(false)
    const revoke = () => stop('Session closed. Unsaved controls discarded.')
    access?.signal.addEventListener('abort', revoke, { once: true })
    return () => {
      access?.signal.removeEventListener('abort', revoke)
      if (current.current) revoke()
    }
  }, [access])

  async function begin() {
    if (!access || current.current) return
    const session: Session = { abort: new AbortController() }
    current.current = session
    setPhase('starting')
    say('')
    try {
      await access.check()
      session.abort.signal.throwIfAborted()
      const id = await uia.start(access.generation)
      if (current.current !== session) return void release(id)
      session.id = id
      setPhase('ready')
    } catch {
      if (current.current === session) {
        deny(true)
        stop(
          'Could not start. Check PEBBLE_ENABLE_LIVE_TEACH=1 and the active Windows watcher, then reopen Playbooks.',
        )
      }
    }
  }

  async function sample() {
    const session = current.current
    if (!access || !session?.id || phase !== 'ready') return
    setPhase('capture')
    say('Switch to the focused control now. One check in 3 seconds.')
    try {
      await uia.switchWindow(session.abort.signal)
      await access.check()
      session.abort.signal.throwIfAborted()
      const step = await uia.capture(access.generation, session.id)
      await access.check()
      if (current.current !== session) return
      setSteps((rows) => [...rows, step])
      setPhase('ready')
      say('Control captured for review. Nothing submitted.')
    } catch {
      if (current.current === session)
        stop(
          'No verified control or consent changed. Session closed and unsaved controls discarded.',
        )
    }
  }

  async function save() {
    const session = current.current
    if (!connection || !access || !session?.id || phase !== 'ready' || !steps.length) return
    session.saving = true
    setPhase('saving')
    say('Saving reviewed controls…')
    try {
      const book = await new PlaybooksClient(connection).saveRecording(
        name.trim(),
        steps,
        session.abort.signal,
        access.check,
      )
      if (current.current !== session) return
      session.saving = false
      stop('Playbook saved. Session closed.')
      onSaved(book)
    } catch {
      if (current.current === session)
        stop('Save unconfirmed. Session closed. Refresh the library before retrying.')
    }
  }
  const active = phase !== 'idle'
  return (
    <>
      <div className="pb-line">
        <h1>Playbooks</h1>
        {active ? (
          <button
            className="danger"
            onClick={() => stop('Session stopped. Unsaved controls discarded.')}
          >
            <Square />
            Stop session
          </button>
        ) : (
          <button
            disabled={!access || denied || disabled || recovery || !!unconfirmed}
            aria-expanded={open}
            aria-describedby="teach-gate"
            onClick={() => {
              expand(!open)
              say('')
            }}
          >
            {!access || denied ? <LockKeyhole /> : <ScanSearch />}Teach Pebble
          </button>
        )}
      </div>
      <p id="teach-gate">
        {!access
          ? reason
          : active
            ? 'One control per request. Stop discards all unsaved controls.'
            : 'Teaching is off. Starting requires PEBBLE_ENABLE_LIVE_TEACH=1 and an active Windows watcher.'}
      </p>
      {unconfirmed && (
        <div role="alert">
          Native stop unconfirmed. <button onClick={() => release(unconfirmed)}>Retry stop</button>
        </div>
      )}
      {access && open && (
        <section className="teach" aria-label="Teach Pebble session">
          <h2>{active ? 'Review controls' : 'Teach a playbook'}</h2>
          {!active ? (
            <>
              <p>
                Only static controls in approved Notepad and Paint windows can be captured. No text,
                screenshots or clicks are recorded.
              </p>
              <button className="primary" disabled={disabled} onClick={begin}>
                Start session
              </button>
            </>
          ) : (
            <>
              <p>
                After pressing Capture, switch to your chosen control within 3 seconds. Keep it
                focused until the check finishes.
              </p>
              {phase === 'starting' ? (
                <p>Checking native permission…</p>
              ) : (
                <button disabled={phase !== 'ready' || steps.length >= 100} onClick={sample}>
                  <ScanSearch />
                  Capture focused control
                </button>
              )}
              {!!steps.length && (
                <>
                  <ol>
                    {steps.map(({ target: t }, i) => (
                      <li key={i}>
                        <strong>
                          {i + 1}. Focus · {t.name_path.join(' › ')}
                        </strong>
                        <small>
                          {t.app_id} · {t.control_type} · {t.automation_id}
                        </small>
                      </li>
                    ))}
                  </ol>
                  <label>
                    New playbook name
                    <input
                      value={name}
                      maxLength={80}
                      autoComplete="off"
                      disabled={phase !== 'ready'}
                      onChange={(e) => rename(e.target.value)}
                    />
                  </label>
                  <button
                    className="primary"
                    disabled={
                      disabled ||
                      phase !== 'ready' ||
                      !/^[A-Za-z0-9][A-Za-z0-9_. -]{0,79}$/.test(name.trim())
                    }
                    onClick={save}
                  >
                    Confirm and save playbook
                  </button>
                </>
              )}
            </>
          )}
        </section>
      )}
      {recovery && (
        <button disabled={checking} onClick={reconcile}>
          {pending ? 'Discard pending recording' : 'Check pending recording'}
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </>
  )
}
