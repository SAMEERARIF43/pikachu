import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'

interface ActivityApp {
  app: string
  seconds: number
}

interface ActivitySnapshot {
  consent: boolean
  paused: boolean
  excluded: string[]
  retentionDays: number
  status: string
  current: string | null
  activeSeconds: number
  idleSeconds: number
  apps: ActivityApp[]
  sessions: unknown[]
}

interface ActivitySettings {
  consent: boolean
  paused: boolean
  excluded: string[]
  retentionDays: number
}

export function ActivityPanel() {
  const [snapshot, setSnapshot] = useState<ActivitySnapshot | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  useEffect(() => {
    let mounted = true
    void invoke<ActivitySnapshot>('activity_snapshot').then((result) => {
      if (mounted) setSnapshot(result)
    })
    return () => {
      mounted = false
    }
  }, [])

  const settings: ActivitySettings = snapshot
    ? {
        consent: snapshot.consent,
        paused: snapshot.paused,
        excluded: snapshot.excluded,
        retentionDays: snapshot.retentionDays,
      }
    : { consent: false, paused: false, excluded: [], retentionDays: 14 }

  const enabled: ActivitySettings = { ...settings, consent: true, paused: false }
  const paused: ActivitySettings = { ...enabled, paused: true }

  function configure(next: ActivitySettings) {
    setSnapshot((prev) => (prev ? { ...prev, consent: next.consent, paused: next.paused } : prev))
    return void invoke<ActivitySnapshot>('activity_configure', { settings: next })
  }

  async function handleDelete() {
    setConfirmingDelete(false)
    await invoke<ActivitySnapshot>('activity_delete')
    void invoke<ActivitySnapshot>('activity_snapshot').then((result) => {
      setSnapshot(result)
    })
  }

  if (!snapshot) {
    return (
      <section className="surface" aria-label="Activity panel">
        <h2>Activity tracking</h2>
        <p>Loading activity status…</p>
      </section>
    )
  }

  return (
    <section className="surface" aria-label="Activity panel">
      <h2>Activity tracking</h2>
      <p>
        Activity tracking is off by default. No app usage is recorded until you enable it, and it can
        be paused or deleted at any time.
      </p>
      {!settings.consent ? (
        <button onClick={() => configure(enabled)}>Enable tracking</button>
      ) : settings.paused ? (
        <button onClick={() => configure(enabled)}>Resume tracking</button>
      ) : (
        <button onClick={() => configure(paused)}>Pause tracking</button>
      )}
      <section aria-label="Recorded apps">
        <h3>Recorded apps</h3>
        <ul>
          {snapshot.apps.map((app) => (
            <li key={app.app}>
              {app.app} <span>{app.seconds}s</span>
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="12h Summary">
        <h3>12h Summary</h3>
        <p role="status">Rolling 12-hour activity summary appears here.</p>
      </section>
      <section aria-label="24h Summary">
        <h3>24h Summary</h3>
        <p role="status">Rolling 24-hour activity summary appears here.</p>
      </section>
      <section aria-label="Upcoming Meetings">
        <h3>Upcoming Meetings</h3>
        <p role="status">Upcoming meetings appear here.</p>
      </section>
      <button onClick={() => setConfirmingDelete(true)}>Delete activity history</button>
      {confirmingDelete && (
        <>
          <p>Delete all recorded activity history? This cannot be undone.</p>
          <button onClick={handleDelete}>Confirm deletion</button>
        </>
      )}
    </section>
  )
}
