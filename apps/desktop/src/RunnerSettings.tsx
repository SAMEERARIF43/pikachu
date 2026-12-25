import { isTauri } from '@tauri-apps/api/core'
import { credential as vault } from './desktop'
import { useState } from 'react'
import { origin, type Connection } from './api'

export interface Config extends Connection {
  enabled: boolean
}
const key = 'pebble.synthetic'
export function readConfig(): Config {
  let base = 'http://127.0.0.1:8000'
  try {
    const raw = localStorage.getItem(key)
    if (raw) {
      localStorage.removeItem(key)
      base = origin(JSON.parse(raw).base)
      localStorage.setItem(key, JSON.stringify({ base }))
    }
  } catch {
    /* Never rehydrate a legacy bearer. */
  }
  return { enabled: false, base, token: '', scope: '' }
}

// Re-entering the same high-entropy session restores its cursor namespace.
// Never use a persisted user-supplied ID to select another session's jobs.
async function namespace(base: string, token: string) {
  if (!crypto.subtle) return crypto.randomUUID()
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(base + '\n' + token))
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
export function RunnerSettings({ config, apply }: { config: Config; apply: (v: Config) => void }) {
  const [mode, chooseMode] = useState(config.live ? 'live' : config.enabled ? 'api' : 'local')
  const enabled = mode !== 'local'
  const [base, url] = useState(config.base)
  const [token, secret] = useState(config.token)
  const [session, consent] = useState(config.enabled)
  const [remember, persist] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, say] = useState('')
  async function manage(action: 'load' | 'forget') {
    if (busy) return
    setBusy(true)
    say('')
    try {
      const value = await vault(origin(base), action)
      secret(value ?? '')
      persist(false)
      if (action === 'load' && value === null) {
        say('No saved token for this API origin.')
        return
      }
      say(
        action === 'load'
          ? 'Loaded into memory. Save runner to use this credential.'
          : 'Saved credential removed. An active session continues until you switch to Local sample.',
      )
    } catch {
      secret('')
      say('Secure storage unavailable. No changes confirmed.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="runner-settings"
      onSubmit={async (e) => {
        e.preventDefault()
        const form = e.currentTarget
        let normalized: string
        try {
          normalized = origin(base)
        } catch {
          return say('Use http://127.0.0.1 or http://localhost with a local port.')
        }
        if (mode === 'live' && normalized !== 'http://127.0.0.1:8000')
          return say('Live Google Workspace requires http://127.0.0.1:8000.')
        if (enabled && /[\x00-\x1f\x7f]/.test(token))
          return say('Bearer tokens cannot contain control characters.')
        if (enabled && !token.trim()) return say('Enter a bearer token.')
        // JavaScript length counts UTF-16 code units, matching the native vault limit.
        if (enabled && isTauri() && remember && token.trim().length > 1200)
          return say('Saved tokens cannot exceed 1,200 UTF-16 code units.')
        if (enabled && !isTauri() && !session) return say('Confirm session-only use first.')
        if (busy) return
        setBusy(true)
        try {
          const credential = enabled ? token.trim() : ''
          const scope = enabled ? await namespace(normalized, credential) : ''
          if (!form.isConnected) return
          localStorage.setItem(key, JSON.stringify({ base: normalized }))
          let saved = false
          if (enabled && isTauri() && remember) {
            try {
              await vault(normalized, 'save', credential)
              saved = true
            } catch {
              return say(
                'Secure storage failed. Runner unchanged. Deselect secure storage for memory-only use.',
              )
            }
          }
          if (!form.isConnected) return
          secret(credential)
          apply({ scope, enabled, live: mode === 'live', base: normalized, token: credential })
          say(
            saved
              ? 'Credential saved securely for this API origin.'
              : enabled
                ? 'Runner saved for this session.'
                : 'Local sample enabled.',
          )
        } catch {
          say('Could not configure the runner.')
        } finally {
          setBusy(false)
        }
      }}
    >
      <fieldset disabled={busy}>
        <label>
          Runner mode
          <select
            value={mode}
            onChange={(e) => {
              chooseMode(e.target.value)
              say('')
            }}
          >
            <option value="local">Local sample</option>
            <option value="api">Synthetic API</option>
            <option value="live">Live Google Workspace</option>
          </select>
        </label>
        {enabled && (
          <>
            <label>
              API base URL
              <input
                type="url"
                required
                value={base}
                onChange={(e) => {
                  url(e.target.value)
                  secret('')
                  persist(false)
                  say('')
                }}
              />
            </label>
            <label>
              Bearer token
              <input
                type="password"
                autoComplete="off"
                value={token}
                onChange={(e) => secret(e.target.value)}
              />
            </label>
            <small>
              Use a disposable API token, never a Google password. Reloading clears in-memory
              credentials. Server jobs may continue.
            </small>
            {isTauri() ? (
              <>
                <label className="toggle">
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={(e) => persist(e.target.checked)}
                  />
                  Save or replace token in Keychain or Credential Manager
                </label>
                <div className="buttons">
                  <button type="button" onClick={() => manage('load')}>
                    Load saved token
                  </button>
                  <button type="button" onClick={() => manage('forget')}>
                    Forget saved token
                  </button>
                </div>
              </>
            ) : (
              <label className="toggle">
                <input type="checkbox" checked={session} onChange={(e) => consent(e.target.checked)} />
                Use token for this browser session only
              </label>
            )}
          </>
        )}
        <button type="submit">Save runner</button>
      </fieldset>
      <small role="status">{notice}</small>
    </form>
  )
}
