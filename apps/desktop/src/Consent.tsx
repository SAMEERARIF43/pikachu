import { useEffect, useRef, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { apiNotice } from './api'
import { openConsent } from './desktop'
import { scopes, type Workspace, type Grant, type Service, type Authorization } from './workspace'

const names = { calendar: 'Google Calendar', gmail: 'Gmail' }
const explain = {
  calendar:
    'Read event titles, times, attendees and descriptions on accessible calendars. No creating or changing events.',
  gmail:
    'Read messages and metadata across the mailbox. Meeting searches use relevant participants and the last 30 days. No sending, changing or deleting mail.',
}
interface Recovery {
  account: string
  job: string
  retry: (authorization: string) => void
}
export function Consent({ api, recovery }: { api: Workspace | undefined; recovery?: Recovery }) {
  const [grants, set] = useState<Grant[]>([])
  const [loaded, ready] = useState(false)
  const [notice, say] = useState('')
  const [account, email] = useState(recovery?.account ?? '')
  const [pending, wait] = useState<Authorization & { service: Service; account: string }>()
  const [busy, lock] = useState(false)
  const [poll, schedulePoll] = useState(0)
  const [pollPaused, pausePoll] = useState(false)
  const current = useRef<AbortController | null>(null)
  const bound = recovery?.account || grants[0]?.account
  const address = bound || account.trim()
  const services: Service[] = recovery ? ['gmail'] : ['calendar', 'gmail']

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    current.current?.abort()
    const c = (current.current = new AbortController())
    lock(true)
    say('')
    pausePoll(false)
    try {
      await action(c.signal)
    } catch (error) {
      if (!c.signal.aborted) pausePoll(true)
      if (!c.signal.aborted)
        say(
          apiNotice(
            error,
            'Could not confirm Google access. Check the connection service and try again.',
          ),
        )
    } finally {
      if (!c.signal.aborted) {
        lock(false)
        schedulePoll((attempt) => attempt + 1)
      }
    }
  }
  useEffect(() => {
    if (api && !recovery)
      void run(async (signal) => {
        const list = await api.grants(signal)
        if (!signal.aborted) {
          set(list)
          ready(true)
        }
      })
    return () => current.current?.abort()
  }, [api, !!recovery])

  function check() {
    if (!pending || !api || busy) return
    void run(async (signal) => {
      const status = await api.authorization(pending.authorization_id, signal)
      if (signal.aborted) return
      if (status === 'pending' || status === 'exchanging') {
        say(status === 'pending' ? 'Waiting for browser consent.' : 'Google is confirming consent.')
        return
      }
      if (status !== 'connected') {
        wait(undefined)
        say('Google consent ' + status + '. Start a new connection to try again.')
        return
      }
      const list = await api.grants(signal)
      if (signal.aborted) return
      const match = list.find(
        (g) =>
          g.service === pending.service &&
          g.status === 'connected' &&
          g.authorization_id === pending.authorization_id,
      )
      if (!match) {
        wait(undefined)
        say('This authorization has no matching grant. Start a new connection.')
        return
      }
      if (match.account.toLowerCase() !== pending.account.toLowerCase()) {
        wait(undefined)
        set(list)
        return say(
          'Different Google account connected. No retry was sent. Disconnect it and reconnect the original account.',
        )
      }
      set(list)
      wait(undefined)
      say(names[match.service] + ' connected.')
      recovery?.retry(match.authorization_id)
    })
  }
  useEffect(() => {
    if (!pending || busy || pollPaused) return
    const timer = setTimeout(check, 2500)
    return () => clearTimeout(timer)
  }, [pending, busy, api, poll, pollPaused])
  return (
    <section className="workspace" aria-label="Connected accounts">
      {!recovery && (
        <>
          <h2>Connected accounts</h2>
          <p>
            Google permissions are separate from your app session. Disconnect removes local access.
            Manage upstream revocation in your Google account.
          </p>
          {api ? (
            <label>
              Google account
              <input
                type="email"
                value={bound || account}
                disabled={!!bound || !!pending || busy}
                onChange={(e) => email(e.target.value)}
              />
            </label>
          ) : (
            <p>
              Choose Synthetic API and save a session above to manage connections. Local samples never
              access Google.
            </p>
          )}
        </>
      )}
      {services.map((service) => {
        const grant = grants.find((g) => g.service === service)
        const connected = grant?.status === 'connected'
        const name = names[service]
        return (
          <article key={service} aria-label={name} className="surface">
            <h3>{name} (read-only)</h3>
            <strong>
              {connected && recovery
                ? 'Different account connected'
                : recovery
                  ? 'Access revoked'
                  : connected
                    ? 'Connected'
                    : grant || loaded
                      ? 'Disconnected'
                      : api
                        ? 'Access unconfirmed'
                        : 'Local sample'}
            </strong>
            {address && <span>{grant?.account ?? address}</span>}
            <p>{explain[service]}</p>
            <code>{scopes[service]}</code>
            {pending?.service === service ? (
              <>
                <p>Finish in your browser with {pending.account}, then check the connection.</p>
                {!isTauri() && (
                  <a href={pending.authorization_url} target="_blank" rel="noopener noreferrer">
                    Open Google consent
                  </a>
                )}
                <div className="buttons">
                  <button disabled={busy} onClick={check}>
                    Check connection
                  </button>
                  <button
                    onClick={() => {
                      current.current?.abort()
                      lock(false)
                      wait(undefined)
                      say('Stopped checking. Close the Google tab to abandon unfinished consent.')
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </>
            ) : connected ? (
              <button
                disabled={busy || !!pending}
                aria-label={'Disconnect ' + name}
                onClick={() =>
                  run(async (signal) => {
                    await api!.disconnect(grant, signal)
                    if (signal.aborted) return
                    set(grants.filter((g) => g !== grant))
                    say(name + ' disconnected.')
                  })
                }
              >
                Disconnect
              </button>
            ) : (
              <button
                disabled={!api || busy || !!pending}
                aria-label={recovery ? 'Reconnect' : 'Connect ' + name}
                onClick={() => {
                  if (!api) return
                  if (!import.meta.env.VITE_GOOGLE_CLIENT_ID)
                    return say(
                      'Google sign-in is unavailable in this build. No account access was requested.',
                    )
                  if (!/^[^\s@]+@[^\s@]+$/.test(address))
                    return say('Enter your Google account email first.')
                  void run(async (signal) => {
                    const auth = await api.begin(service, address, signal, recovery?.job)
                    if (signal.aborted) return
                    if (isTauri()) await openConsent(auth.authorization_url, api.base, service)
                    else window.open(auth.authorization_url, '_blank', 'noopener,noreferrer')
                    if (!signal.aborted) wait({ ...auth, service, account: address })
                  })
                }}
              >
                {recovery ? 'Reconnect' : 'Connect'}
              </button>
            )}
          </article>
        )
      })}
      <p role="status">{busy ? 'Checking Google access…' : notice}</p>
    </section>
  )
}
