import { useState } from 'react'
import { origin, type Connection } from './api'

export interface Config extends Connection {
  enabled: boolean
}
const key = 'pebble.synthetic'
export function readConfig(): Config {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (
      v &&
      typeof v.token === 'string' &&
      typeof v.scope === 'string' &&
      typeof v.enabled === 'boolean'
    )
      return { ...v, base: origin(v.base) }
  } catch {
    /* Invalid configuration always falls back to offline samples. */
  }
  return { enabled: false, base: 'http://127.0.0.1:8000', token: '', scope: '' }
}
export function RunnerSettings({ config, apply }: { config: Config; apply: (v: Config) => void }) {
  const [enabled, mode] = useState(config.enabled)
  const [base, url] = useState(config.base)
  const [token, secret] = useState(config.token)
  const [notice, say] = useState('')
  return (
    <form
      className="runner-settings"
      onSubmit={(e) => {
        e.preventDefault()
        let normalized: string
        try {
          normalized = origin(base)
        } catch {
          return say('Use http://127.0.0.1 or http://localhost with a local port.')
        }
        if (enabled && !token.trim()) return say('Enter a bearer token.')
        const scope =
          config.scope && config.token === token.trim() && config.base === normalized
            ? config.scope
            : crypto.randomUUID()
        const value = { scope, enabled, base: normalized, token: token.trim() }
        try {
          localStorage.setItem(key, JSON.stringify(value))
        } catch {
          return say('Settings could not be saved.')
        }
        apply(value)
        say('Runner saved.')
      }}
    >
      <label>
        Runner mode
        <select
          value={enabled ? 'api' : 'local'}
          onChange={(e) => {
            mode(e.target.value === 'api')
            say('')
          }}
        >
          <option value="local">Local sample</option>
          <option value="api">Synthetic API</option>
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
            Use a disposable synthetic token. Stored in local storage on this device. Clear the token and
            save Local sample to forget it.
          </small>
        </>
      )}
      <button type="submit">Save runner</button>
      <small role="status">{notice}</small>
    </form>
  )
}
