import { useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, type Connection } from './api'
import type { Signal } from './Pet'
import { useVoice } from './voice'
import { ActivityClient, control, type Controls, type Changes } from './activity'

type HistoryData = Awaited<ReturnType<ActivityClient['historyData']>>
type Props = {
  connection: Connection | null
  visible?: boolean
  compact?: boolean
  onSignal?: (signal: Signal) => void
  onMicRisk?: (active: boolean) => void
}

export function ActivityPanel({ connection, visible = true, compact = false, onSignal, onMicRisk }: Props) {
  const api = useMemo(() => connection && new ActivityClient(connection), [connection])
  const [settings, setSettings] = useState<Controls>()
  const [history, setHistory] = useState<HistoryData>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [apps, setApps] = useState('')
  const [project, setProject] = useState('')
  const [running, setRunning] = useState(false)
  const [retry, setRetry] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const samples = useRef<AbortController | null>(null)
  const locked = useRef(false)
  const mounted = useRef(false)
  const read = useRef(0)

  const [duplicate, setDuplicate] = useState(false)
  const voice = useVoice(connection, visible)
  const signal = voice.signal ?? (retry ? 'error'
    : (settings?.paused && voice.confirmedQuiet) || settings?.blocked ? 'tracking-paused'
    : error ? 'error' : undefined)
  useEffect(() => { onSignal?.(signal) }, [signal, onSignal])
  useEffect(() => { onMicRisk?.(voice.mustStop) }, [voice.mustStop, onMicRisk])

  function suspend() {
    setDuplicate(false)
    samples.current?.abort()
    samples.current = null
    setRunning(false)
    setProject('')
    return control()
  }

  function start(client: ActivityClient, generation: string) {
    const controller = new AbortController()
    samples.current = controller
    setRunning(true)
    async function tick() {
      if (controller.signal.aborted) return
      try {
        const result = await client.sample(generation, controller.signal)
        if (controller.signal.aborted) return
        if (typeof result === 'object') {
          read.current++
          void suspend().catch(() => {})
          setSettings(result.state)
          setError(result.blocked
            ? 'Capture suspended. Policy or consent changed.'
            : 'Interval rejected. Capture suspended. Review consent before restarting.')
          return
        }
        setDuplicate(result === 'duplicate')
        setTimeout(tick, 1000)
      } catch (err) {
        if (controller.signal.aborted) return
        const id = ++read.current
        void suspend().catch(() => {})
        const reason = err instanceof ApiError
          ? 'Activity request rejected (' + err.status + ').'
          : 'Interval unconfirmed.'
        setError(reason + ' Capture suspended. Checking consent…')
        try {
          const fresh = await client.controls()
          if (id !== read.current) return
          setSettings(fresh)
          setError(reason + ' Capture suspended. Review consent before restarting.')
        } catch {
          if (id !== read.current) return
          setSettings(undefined)
          setError(reason + ' Capture suspended. Consent unavailable. Refresh to retry.')
        }
      }
    }
    void tick()
  }

  async function refresh() {
    if (!api || locked.current || retry) return
    const id = ++read.current
    setError('')
    setHistory(undefined)
    try {
      const state = await api.controls()
      if (id !== read.current) return
      if (samples.current && (state.blocked || state.paused || !state.enabled || settings?.generation !== state.generation)) await suspend()
      if (id !== read.current) return
      setSettings(state)
      const data = await api.historyData()
      if (id === read.current) setHistory(data)
    } catch {
      if (id !== read.current) return
      void suspend().catch(() => {})
      setError('Activity unavailable. Check your local API session and retry.')
    }
  }

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      read.current++
      samples.current?.abort()
      if (api) void control().catch(() => {})
    }
  }, [api])
  useEffect(() => {
    setConfirm(false)
    if (visible) void refresh()
  }, [api, visible])

  async function update(change: Changes | 'delete', selected = project) {
    if (!api || locked.current) return
    locked.current = true
    read.current++
    setConfirm(false)
    setError('')
    const pause = change !== 'delete' && change.paused === true
    setBusy(pause ? 'Pause pending confirmation' : 'Waiting for confirmation…')
    try {
      const reset = suspend()
      if (change !== 'delete' && change.paused) {
        // Dispatch independently. An IPC failure must never prevent a server pause or mute.
        const [native, mute, server] = await Promise.allSettled([
          reset,
          voice.send('mute'),
          api.controls(change, settings?.generation),
        ])
        if (native.status === 'rejected' || server.status === 'rejected' ||
            mute.status === 'rejected' || !mute.value) throw Error('Pause unconfirmed')
        setSettings(server.value)
      } else if (change === 'delete') {
        await reset
        const latest = await api.controls()
        if (!mounted.current) return
        // DELETE resets shared consent. Never knowingly clear an existing pause.
        if (latest.paused || settings?.paused) {
          setSettings(latest)
          setError('Deletion blocked. The local API cannot preserve Privacy Pause during deletion.')
          return
        }
        await api.erase()
        setApps('')
        setProject('')
        setHistory({ intervals: [], recaps: [], summaries: [] })
        setSettings(undefined)
        setSettings(await api.controls())
      } else {
        await reset
        if (!mounted.current) return
        const next = await api.controls(change, settings?.generation)
        if (!mounted.current) return
        setSettings(next)
        setProject(next.labels && !next.paused ? selected : '')
        if (!next.blocked && next.enabled && !next.paused && next.generation) {
          const supported = await control(next.generation, next.labels, selected, apps)
          if (!mounted.current) return
          if (supported) start(api, next.generation)
          else setError('Native capture unavailable. Use the Windows desktop app.')
        }
      }
      setRetry(false)
      if (!history && change !== 'delete') {
        const id = ++read.current
        void api
          .historyData()
          .then((data) => {
            if (id === read.current) setHistory(data)
          })
          .catch(() => {
            if (id === read.current) {
              void suspend().catch(() => {})
              setError('History unavailable. Capture suspended. Refresh to retry.')
            }
          })
      }
    } catch {
      setRetry(pause)
      setError(
        pause
          ? 'Capture suspended. Pause pending confirmation.'
          : 'Capture suspended. Change unconfirmed. Refresh and retry.',
      )
    } finally {
      locked.current = false
      setBusy('')
    }
  }

  if (!visible && !voice.mustStop && !running && !retry && !busy && !error) return null
  const active = settings?.enabled && !settings.paused
  const end = Math.floor(Date.now() / 60000) * 60
  return (
    <section className="surface" aria-label="Daily activity controls">
      {visible && <h2>Daily activity</h2>}
      {!api ? (
        <p>Activity unavailable in Local sample. Choose an API runner in Settings.</p>
      ) : (
        <>
          <div role="status">{voice.message}</div>
          {voice.canMute && (
            <button disabled={voice.pending === 'mute'} onClick={() => void voice.send('mute')}>
              Mute Microphone
            </button>
          )}
          {visible && voice.canEnable && settings && !settings.paused && !busy && !retry && (
            <button onClick={() => void voice.send('enable')}>Enable voice</button>
          )}
          {visible && (voice.active || voice.muted) && !voice.pending && (
            <button onClick={() => void voice.send('disable')}>Disable voice</button>
          )}
          <div role="status">
            {busy ||
              error ||
              (running
                ? duplicate ? 'Watcher on · interval already recorded' : 'Watcher on · uncertain contexts skipped'
                : settings?.paused
                  ? voice.confirmedQuiet ? 'Privacy Pause confirmed' : 'Activity paused. Microphone stop unconfirmed.'
                  : settings?.blocked ? 'Capture disabled by local policy' : 'Local capture off')}
          </div>
          <fieldset disabled={!!busy}>
            {retry ? (
              <button onClick={() => update({ paused: true })}>Retry pause</button>
            ) : (
              (active || ((visible || voice.mustStop) && !settings?.paused)) && <button onClick={() => update({ paused: true })}>Privacy Pause</button>
            )}
            {visible && !retry && (
              <>
                {settings && (
                  <>
                    <p>
                      Windows records complete minutes in packaged Notepad and Paint and marks idle
                      time after five minutes. Browsers and unknown contexts are skipped. A selected
                      project applies to eligible editor minutes until paused.
                    </p>
                    {!running && (
                      <label>
                        Allowed apps
                        <select
                          aria-label="Allowed apps"
                          value={apps}
                          onChange={(e) => setApps(e.target.value)}
                        >
                          <option value="">Choose for this session</option>
                          <option value="notepad">Notepad only</option>
                          <option value="paint">Paint only</option>
                          <option value="both">Notepad and Paint</option>
                        </select>
                      </label>
                    )}
                    {!settings.enabled && settings.paused && (
                      <button onClick={() => update({ paused: false })}>End Privacy Pause</button>
                    )}
                    {!running && (settings.enabled || !settings.paused) && (
                      <button
                        disabled={!apps || (settings.blocked && settings.enabled && !settings.paused)}
                        onClick={() => update({ enabled: true, paused: false })}
                      >
                        {!settings.enabled
                          ? 'Enable tracking'
                          : settings.paused
                            ? 'Resume tracking'
                            : 'Start local watcher'}
                      </button>
                    )}
                    {settings.enabled && (
                      <button onClick={() => update({ enabled: false, labels: false })}>
                        Disable tracking
                      </button>
                    )}
                    <label>
                      <input
                        type="checkbox"
                        checked={settings.labels}
                        disabled={!settings.enabled || (!running && !settings.paused)}
                        onChange={() => update({ labels: !settings.labels })}
                      />{' '}
                      Include allowlisted labels
                    </label>
                    {settings.labels && running && (
                      <label>
                        Editor project
                        <select
                          aria-label="Editor project"
                          value={project}
                          onChange={(e) => update({ labels: true }, e.target.value)}
                        >
                          <option value="">No project</option>
                          <option>Pebble</option>
                          <option>Northwind</option>
                        </select>
                      </label>
                    )}
                    <button onClick={() => setConfirm(true)}>Delete activity history</button>
                    {confirm && (
                      <>
                        <p>Delete all intervals and recaps permanently?</p>
                        <button onClick={() => update('delete')}>Confirm deletion</button>
                        <button onClick={() => setConfirm(false)}>Cancel</button>
                      </>
                    )}
                  </>
                )}
                <button onClick={refresh}>Refresh activity</button>
              </>
            )}
          </fieldset>
          {visible &&
            (!history ? (
              !error && <p>Loading activity…</p>
            ) : (
              <>
                {([12, 24] as const).map((hours) => {
                  const summary = history.summaries[hours === 12 ? 0 : 1]
                  if (summary) return (
                    <p key={hours}>
                      {hours}h · {summary.active} min active · {summary.idle} min AFK
                      {summary.categories.length ? ' · ' + summary.categories.join(', ') : ''}
                    </p>
                  )
                  const rows = history.intervals.filter(
                    (i) => i.start >= end - hours * 3600 && i.start < end,
                  )
                  const idle = rows.filter((i) => i.kind === 'afk').length
                  return (
                    <p key={hours}>
                      {hours}h ·{' '}
                      {rows.length
                        ? rows.length - idle + ' min active · ' + idle + ' min AFK'
                        : 'No recorded activity'}
                    </p>
                  )
                })}
                {!compact && (
                  <details>
                    <summary>Recorded minutes ({history.intervals.length})</summary>
                    {history.intervals.map((i) => (
                      <p key={i.start}>
                        {new Date(i.start * 1000).toLocaleString()} · {i.kind} {i.label}
                      </p>
                    ))}
                  </details>
                )}
                <h3>Daily recaps</h3>
                {!history.recaps.length && <p>No recaps yet.</p>}
                {history.recaps.slice(compact ? -1 : 0).map((r) => (
                  <p key={r.day}>
                    {r.day} · {r.active_minutes} min active · {r.afk_minutes} min AFK ·{' '}
                    {r.suggestion}
                  </p>
                ))}
              </>
            ))}
        </>
      )}
    </section>
  )
}
