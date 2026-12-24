import { Client, type Connection } from './api'

export const scopes = {
  calendar: 'https://www.googleapis.com/auth/calendar.events.readonly',
  gmail: 'https://www.googleapis.com/auth/gmail.readonly',
}
export type Service = keyof typeof scopes
export interface Grant {
  id: string
  service: Service
  account: string
  status: 'connected' | 'revoked'
  authorization_id: string
}
export interface Memory {
  id: string
  kind: 'preference' | 'fact'
  value: string
}
export interface Authorization {
  authorization_id: string
  authorization_url: string
}

function id(value: string) {
  if (typeof value !== 'string' || !/^[\w-]{1,128}$/.test(value)) throw Error('Invalid resource ID')
  return value
}
function memory(item: Memory) {
  id(item.id)
  if (
    !['preference', 'fact'].includes(item.kind) ||
    typeof item.value !== 'string' ||
    !item.value.trim()
  )
    throw Error('Invalid memory')
  return item
}

// Provisional Sprint 4 wire shapes. PKCE verifier, callback and state binding
// belong to the authenticated API, never to a local URL handler or the webview.
export class Workspace extends Client {
  private readonly callback: string
  private deleted = new Set<string>()
  private readonly key: string
  constructor(connection: Connection) {
    super(connection)
    this.callback = connection.base + '/v1/connections/callback'
    this.key = 'pebble.forgotten.' + connection.scope
  }
  async grants(signal: AbortSignal): Promise<Grant[]> {
    const { items } = (await (await this.request('connections', signal)).json()) as { items: Grant[] }
    if (
      !Array.isArray(items) ||
      new Set(items.map((g) => g.service)).size !== items.length ||
      new Set(items.map((g) => g.account.toLowerCase())).size > 1
    )
      throw Error('Conflicting accounts')
    for (const g of items) {
      id(g.id)
      if (
        !Object.hasOwn(scopes, g.service) ||
        !['connected', 'revoked'].includes(g.status) ||
        typeof g.account !== 'string' ||
        !g.account.includes('@')
      )
        throw Error('Invalid grant')
    }
    return items
  }
  async begin(
    service: Service,
    account: string,
    signal: AbortSignal,
    job_id?: string,
  ): Promise<Authorization> {
    const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID
    if (!clientId || !clientId.endsWith('.apps.googleusercontent.com'))
      throw Error('Missing public Google client ID')
    const response = await this.request('connections', signal, {
      service,
      account,
      scope: scopes[service],
      job_id,
    })
    const data: Authorization = await response.json()
    id(data.authorization_id)
    const url = new URL(data.authorization_url)
    const q = url.searchParams
    if (
      q.get('client_id') !== clientId ||
      q.get('redirect_uri') !== this.callback ||
      (q.has('login_hint') && q.get('login_hint')?.toLowerCase() !== account.toLowerCase()) ||
      url.origin !== 'https://accounts.google.com' ||
      url.pathname !== '/o/oauth2/v2/auth' ||
      url.username ||
      url.password ||
      url.hash ||
      [...q.keys()].some((k) => q.getAll(k).length !== 1) ||
      q.get('scope') !== scopes[service] ||
      q.get('code_challenge_method') !== 'S256' ||
      !/^[A-Za-z0-9_-]{43}$/.test(q.get('code_challenge') ?? '') ||
      !q.get('state') ||
      q.get('response_type') !== 'code' ||
      q.has('code_verifier') ||
      q.has('access_token') ||
      q.has('client_secret') ||
      q.has('id_token') ||
      q.has('refresh_token') ||
      q.get('include_granted_scopes') === 'true'
    )
      throw Error('Invalid authorization request')
    return { authorization_id: data.authorization_id, authorization_url: url.href }
  }
  async disconnect(grant: Grant, signal: AbortSignal) {
    await this.request('connections/' + id(grant.id), signal, undefined, undefined, 'DELETE')
  }
  private forgotten() {
    const saved: unknown = JSON.parse(localStorage.getItem(this.key) ?? '[]')
    // A corrupt tombstone list must not make a forgotten item visible again.
    if (
      !Array.isArray(saved) ||
      saved.some((entry) => typeof entry !== 'string' || !/^[\w-]{1,128}$/.test(entry))
    )
      throw Error('Invalid local deletion record')
    return new Set([...saved, ...this.deleted])
  }
  async memories(signal: AbortSignal): Promise<Memory[]> {
    const { items } = (await (await this.request('memory', signal)).json()) as { items: Memory[] }
    const hidden = this.forgotten()
    return items.map(memory).filter((m) => !hidden.has(m.id))
  }
  async save(item: Omit<Memory, 'id'>, signal: AbortSignal, existing?: string): Promise<Memory> {
    // Refuse writes while deletion records cannot be trusted.
    const hidden = this.forgotten()
    if (existing && hidden.has(existing)) throw Error('Stale memory')
    const r = await this.request(
      existing ? 'memory/' + id(existing) : 'memory',
      signal,
      item,
      undefined,
      existing ? 'PATCH' : 'POST',
    )
    const result = memory(await r.json())
    if ((existing && existing !== result.id) || this.forgotten().has(result.id))
      throw Error('Stale memory')
    return result
  }
  async forget(item: Memory, signal: AbortSignal) {
    await this.request('memory/' + id(item.id), signal, undefined, undefined, 'DELETE')
    this.deleted.add(item.id)
    try {
      localStorage.setItem(this.key, JSON.stringify([...this.forgotten()]))
    } catch {
      return false
    }
    return true
  }
  async deleteJob(job: string) {
    await this.request('jobs/' + id(job), undefined, undefined, undefined, 'DELETE')
  }
}
