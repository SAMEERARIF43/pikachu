import { useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, type Connection } from './api'
import type { Signal } from './Pet'
import { Mic, MicOff, ShieldCheck, Clock3, BarChart3 } from 'lucide-react'
import { ActivityHistoryActions } from './History'
import { useVoice } from './voice'
import { ActivityClient, control, type Controls, type Changes } from './activity'

type HistoryData = Awaited<ReturnType<ActivityClient['historyData']>>
type Update = { kind: 'enable' | 'reduce' | 'pause' | 'delete' }
type Props = {
  watcherPermit: () => number | null
  connection: Connection | null
  visible?: boolean
  compact?: boolean
  onSignal?: (signal: Signal) => void
  onMicRisk?: (active: boolean) => void
}

export function ActivityPanel({
  watcherPermit,
  connection,
  visible = true,
  compact = false,
  onSignal,
  onMicRisk,
}: Props) {
  const api = useMemo(() => connection && new ActivityClient(connection), [connection])
  const [settings, setSettings] = useState<Controls>()
  const [history, setHistory] = useState<HistoryData>()
  const [pending, setPending] = useState<Update>()
  const busy = pending
    ? pending.kind === 'pause' ? 'Pause pending confirmation' : 'Waiting for confirmation…'
    : ''
  const pauseBusy = pending?.kind === 'pause' || pending?.kind === 'delete'
  const settingsBusy = pauseBusy || pending?.kind === 'reduce'
  const trayBlocked = watcherPermit() === null
  const [error, setError] = useState('')
  const [apps, setApps] = useState('')
  const [project, setProject] = useState('')
  const [running, setRunning] = useState(false)
  const [retry, setRetry] = useState(false)
  const [activityNotice, setActivityNotice] = useState('')
  const activityStatus = useRef<HTMLParagraphElement>(null)
  const samples = useRef<AbortController | null>(null)
  const locked = useRef<Update | null>(null)
  const mounted = useRef(false)
  const read = useRef(0)
  const trayEpoch = useRef(0)

  const [duplicate, setDuplicate] = useState(false)
  const voice = useVoice(connection, visible)
  const policyDenied = settings?.blocked || (!settings && !!error)
  const policyMute = useRef(false)
  useEffect(() => {
    // Request mute once per revocation. Leave an unconfirmed mute visible for manual retry.
    if (!policyDenied || !voice.mustStop) {
      policyMute.current = false
    } else if (!policyMute.current && voice.pending !== 'mute' && voice.pending !== 'disable') {
      policyMute.current = true
      void voice.send('mute')
    }
  }, [policyDenied, voice.mustStop, voice.pending, voice.send])

  const signal =
    voice.signal ??
    (retry
      ? 'error'
      : (settings?.paused && voice.confirmedQuiet) || settings?.blocked
        ? 'tracking-paused'
        : error
          ? 'error'
          : undefined)
  useEffect(() => {
    onSignal?.(signal)
  }, [signal, onSignal])
  useEffect(() => {
    onMicRisk?.(voice.mustStop)
  }, [voice.mustStop, onMicRisk])

  function suspend() {
    setDuplicate(false)
    samples.current?.abort()
    samples.current = null
    setRunning(false)
    setProject('')
    return control()
  }

  useEffect(() => {
    function onTrayStop() {
      // Invalidates pending starts even if the user acknowledges before consent returns.
      trayEpoch.current++
      samples.current?.abort()
      samples.current = null
      setRunning(false)
      setProject('')
    }
    window.addEventListener('pebble:tray-halt', onTrayStop)
    return () => window.removeEventListener('pebble:tray-halt', onTrayStop)
  }, [])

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
          setError(
            result.blocked
              ? 'Capture suspended. Policy or consent changed.'
              : 'Interval rejected. Capture suspended. Review consent before restarting.',
          )
          return
        }
        setDuplicate(result === 'duplicate')
        setTimeout(tick, 1000)
      } catch (err) {
        if (controller.signal.aborted) return
        const id = ++read.current
        void suspend().catch(() => {})
        const reason =
          err instanceof ApiError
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

  async function loadHistory(client: ActivityClient, id: number) {
    try {
      const data = await client.historyData()
      if (id === read.current) setHistory(data)
    } catch {
      if (id !== read.current) return
      void suspend().catch(() => {})
      setError('History unavailable. Capture suspended. Refresh to retry.')
    }
  }

  async function refresh() {
    if (!api || locked.current || retry) return
    const id = ++read.current
    setActivityNotice('')
    setError('')
    setHistory(undefined)
    try {
      const state = await api.controls()
      if (id !== read.current) return
      setSettings(state)
      if (state.blocked) {
        // The policy is authoritative even if native shutdown stalls or rejects.
        void suspend().catch(() => {})
      } else if (
        samples.current &&
        (state.paused || !state.enabled || settings?.generation !== state.generation)
      ) {
        await suspend()
      }
      if (id !== read.current) return
      void loadHistory(api, id)
    } catch {
      if (id !== read.current) return
      void suspend().catch(() => {})
      setSettings(undefined)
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
    setActivityNotice('')
    if (visible) void refresh()
  }, [api, visible])

  async function update(change: Changes | 'delete', selected = project) {
    const pause = change !== 'delete' && change.paused === true
    const reducing =
      change !== 'delete' &&
      change.enabled !== true &&
      change.labels !== true &&
      change.paused !== false &&
      (pause || change.enabled === false || change.labels === false)
    // Pause, disable and label removal may preempt a pending opt-in.
    if (!api) return
    const pendingKind = locked.current?.kind
    if (
      pendingKind &&
      !(reducing && pendingKind === 'enable') &&
      !(pause && pendingKind === 'reduce')
    ) return
    const op: Update = {
      kind: change === 'delete' ? 'delete' : pause ? 'pause' : reducing ? 'reduce' : 'enable',
    }
    const permit = watcherPermit()
    if (op.kind === 'enable' && (permit === null || settings?.blocked)) return
    const epoch = trayEpoch.current
    const canStart = () =>
      mounted.current &&
      locked.current === op &&
      epoch === trayEpoch.current &&
      permit !== null &&
      permit === watcherPermit()
    locked.current = op
    read.current++
    setActivityNotice('')
    setError('')
    setPending(op)
    try {
      const reset = suspend()
      if (change !== 'delete' && change.paused) {
        // Dispatch independently. An IPC failure must never prevent a server pause or mute.
        const [native, mute, server] = await Promise.allSettled([
          reset,
          voice.send('mute'),
          api.controls(change, settings?.generation).then((state) => {
            // Show denial immediately, but keep pause pending until all three confirm.
            if (state.blocked && mounted.current && locked.current === op) setSettings(state)
            return state
          }),
        ])
        if (
          native.status === 'rejected' ||
          server.status === 'rejected' ||
          mute.status === 'rejected' ||
          !mute.value
        )
          throw Error('Pause unconfirmed')
        setSettings(server.value)
      } else if (change === 'delete') {
        await reset
        const latest = await api.controls()
        if (!mounted.current) return
        // A pause can race this read. Only delete against a server that preserves it atomically.
        if (latest.preserves_pause_on_delete !== true) {
          setSettings(latest)
          setError('Deletion blocked. The local API cannot preserve Privacy Pause during deletion.')
          return
        }
        await api.erase()
        setActivityNotice('Activity history deleted from this Pebble workspace.')
        setApps('')
        setProject('')
        setHistory({ intervals: [], recaps: [], summaries: [] })
        setSettings(undefined)
        try {
          setSettings(await api.controls())
        } catch {
          // The 204 confirmed erasure even if the subsequent settings read failed.
          setError('Capture suspended. Could not refresh tracking settings. Refresh to retry.')
        }
      } else {
        // Revocation must reach the API even if native suspension stalls or fails.
        let next: Controls
        if (reducing) {
          const suspended = reset.then(() => true, () => false)
          next = await api.controls(change, settings?.generation)
          // A denial rules out restart, so native completion cannot change the outcome.
          if (!next.blocked && !(await suspended)) throw Error('Suspension unconfirmed')
        } else {
          await reset
          if (!canStart()) return
          next = await api.controls(change, settings?.generation)
        }
        if (!mounted.current || locked.current !== op) return
        setSettings(next)
        if (!canStart() || (reducing && !running)) return
        setProject(next.labels && !next.paused ? selected : '')
        if (!next.blocked && next.enabled && !next.paused && next.generation) {
          const supported = await control(next.generation, next.labels, selected, apps)
          if (!canStart()) {
            // A health check may have invalidated a control call already in native code.
            if (supported && mounted.current && locked.current === op) await control()
            return
          }
          if (supported) start(api, next.generation)
          else setError('Native capture unavailable. Use the Windows desktop app.')
        }
      }
      setRetry(false)
      if (!history && change !== 'delete') void loadHistory(api, ++read.current)
    } catch {
      if (locked.current !== op) return
      if (!pause) setSettings(undefined)
      setRetry(pause)
      setError(
        pause
          ? 'Capture suspended. Pause pending confirmation.'
          : change === 'delete'
            ? 'Capture suspended. Activity deletion unconfirmed. Refresh to check before retrying.'
            : 'Capture suspended. Change unconfirmed. Refresh and retry.',
      )
    } finally {
      if (locked.current === op) {
        locked.current = null
        setPending(undefined)
      }
    }
  }

  const captureStatus = settings?.blocked
    ? ['Capture disabled by local policy', busy || error].filter(Boolean).join(' · ')
    : busy ||
      error ||
      (running
        ? duplicate
          ? 'Watcher on · interval already recorded'
          : 'Watcher on · uncertain contexts skipped'
        : settings?.paused
          ? voice.confirmedQuiet
            ? 'Privacy Pause confirmed'
            : 'Activity paused. Microphone stop unconfirmed.'
          : 'Local capture off')
  const pauseButton = retry ? (
    <button disabled={pauseBusy} onClick={() => update({ paused: true })}>
      Retry pause
    </button>
  ) : (
    // Resume leaves the last confirmed pause in settings until its PATCH returns.
    (!settings?.paused || pending?.kind === 'enable' || (compact && !visible)) && (
      <button disabled={!api || pauseBusy} onClick={() => update({ paused: true })}>
        <ShieldCheck />
        Privacy Pause
      </button>
    )
  )
  if (compact && !visible) {
    const summary = history?.summaries[1]
    const micStatus = voice.mustStop
      ? voice.message
      : voice.confirmedQuiet
        ? 'Last check · ' + voice.message
        : ''
    return (
      <div className="quick-safety">
        <div className="buttons">
          {pauseButton}
          <button
            aria-label="Mute Microphone"
            disabled={!api || voice.pending === 'mute'}
            onClick={() => void voice.send('mute')}
          >
            <MicOff />
            Mute Mic
          </button>
        </div>
        <small role="status">
          {!api
            ? 'Tracking and voice are unavailable in local samples.'
            : [
                settings?.paused && !settings.blocked && !busy && !error
                  ? 'Last confirmed · Activity paused'
                  : captureStatus,
                micStatus,
              ]
                .filter(Boolean)
                .join(' · ')}
        </small>
        {api && (
          <small>
            {summary
              ? 'Last 24 hours · ' +
                summary.active +
                ' min active · ' +
                summary.idle +
                ' min AFK'
              : 'Open Daily activity for your summary.'}
          </small>
        )}
      </div>
    )
  }
  if (!visible && !voice.mustStop && !running && !retry && !busy && !error) return null
  const end = Math.floor(Date.now() / 60000) * 60
  return (
    <section className="surface daily" aria-label="Daily activity controls">
      {visible && <h2>Daily activity</h2>}
      {!api ? (
        <div className="offline-note">
          <ShieldCheck />
          <div>
            <h3>Local sample</h3>
            <p>
              Activity unavailable in local samples. Connect a workspace in Settings to use
              tracking and voice.
            </p>
          </div>
        </div>
      ) : (
        <>
          <div className="safety-line">
            <Mic />
            <strong>Voice</strong>
            <div role="status">{voice.message}</div>
            {voice.canMute && (
              <button disabled={voice.pending === 'mute'} onClick={() => void voice.send('mute')}>
                Mute Microphone
              </button>
            )}
            {visible && voice.canEnable && settings && !settings.blocked && !settings.paused && !busy && !retry && (
              <button disabled={trayBlocked} onClick={() => void voice.send('enable')}>Enable voice</button>
            )}
            {visible && (voice.active || voice.muted) && !voice.pending && (
              <button onClick={() => void voice.send('disable')}>Disable voice</button>
            )}
          </div>
          <div
            className="safety-line"
            data-alert={error ? 'error' : busy || settings?.paused ? 'pause' : undefined}
          >
            <ShieldCheck />
            <strong>Tracking</strong>
            <div role="status">{captureStatus}</div>
            {pauseButton}
          </div>
          <fieldset className="capture-options" disabled={settingsBusy}>
            {visible && !retry && (
              <>
                {settings && (
                  <>
                    <p>
                      On Windows, count full minutes in selected Microsoft Store apps. Away time
                      starts after five minutes. Browsers and unknown apps are skipped.
                    </p>
                    {!running && (
                      <label>
                        Allowed apps
                        <select
                          aria-label="Allowed apps"
                          disabled={!!busy}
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
                    {!settings.enabled && settings.paused && !settings.blocked && (
                      <button disabled={trayBlocked || !!busy} onClick={() => update({ paused: false })}>End Privacy Pause</button>
                    )}
                    {!running && (settings.enabled || !settings.paused) && (
                      <button
                        disabled={!apps || settings.blocked || trayBlocked || !!busy}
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
                    <label className="label-consent">
                      <input
                        type="checkbox"
                        checked={settings.labels}
                        disabled={
                          !settings.labels &&
                          (settings.blocked || trayBlocked || !!busy || !settings.enabled || (!running && !settings.paused))
                        }
                        onChange={() => update({ labels: !settings.labels })}
                      />{' '}
                      Include approved project labels (optional)
                    </label>
                    <small>
                      Selected labels apply to editor minutes until paused. Window titles and
                      document text are excluded.
                    </small>
                    {settings.labels && running && (
                      <label>
                        Editor project
                        <select
                          aria-label="Editor project"
                          disabled={trayBlocked || !!busy}
                          value={project}
                          onChange={(e) => update({ labels: true }, e.target.value)}
                        >
                          <option value="">No project</option>
                          <option>Pebble</option>
                          <option>Northwind</option>
                        </select>
                      </label>
                    )}
                    <ActivityHistoryActions
                      history={history}
                      disabled={!!busy}
                      onDelete={async () => {
                        activityStatus.current?.focus()
                        await update('delete')
                      }}
                    />
                  </>
                )}
                <button disabled={!!busy} onClick={refresh}>Refresh activity</button>
              </>
            )}
          </fieldset>
          <p ref={activityStatus} role="status" aria-live="polite" tabIndex={-1}>{activityNotice}</p>
          {visible &&
            (!history ? (
              !error && <p>Loading activity…</p>
            ) : (
              <>
                <h3>
                  <BarChart3 />
                  Recorded time
                </h3>
                <div className="time-summary">
                  {([12, 24] as const).map((hours) => {
                    const summary = history.summaries[hours === 12 ? 0 : 1]
                    if (summary)
                      return (
                        <div key={hours}>
                          <small>Last {hours} hours</small>
                          <b>{summary.active} min active</b> · {summary.idle} min AFK
                          {summary.categories.length > 0 && (
                            <small>{summary.categories.join(' · ')}</small>
                          )}
                        </div>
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
                </div>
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
                <h3>
                  <Clock3 />
                  Daily recaps
                </h3>
                {!history.recaps.length && <p>No recaps yet.</p>}
                {history.recaps.slice(compact ? -1 : 0).map((r) => (
                  <article key={r.day} className="recap">
                    <strong>{r.day}</strong> · {r.active_minutes} min active · {r.afk_minutes} min
                    AFK
                    <p>{r.suggestion}</p>
                  </article>
                ))}
              </>
            ))}
        </>
      )}
    </section>
  )
}
