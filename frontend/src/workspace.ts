import { parse } from './contracts'
import { origin, type Connection } from './api'
import { SimulationClient } from './simulationClient'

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
const states = [
  'pending',
  'exchanging',
  'connected',
  'declined',
  'failed',
  'expired',
  'superseded',
] as const
export type AuthorizationStatus = (typeof states)[number]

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
export class Workspace extends SimulationClient {
  readonly base: string
  private deleted = new Set<string>()
  private readonly key: string
  constructor(connection: Connection) {
    super(connection)
    this.base = origin(connection.base)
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
    const url = consentURL(data.authorization_url, this.base, service, clientId, account)
    return { authorization_id: data.authorization_id, authorization_url: url.href }
  }
  async authorization(authorizationId: string, signal: AbortSignal): Promise<AuthorizationStatus> {
    const { status } = await (
      await this.request('connections/authorizations/' + id(authorizationId), signal)
    ).json()
    if (!states.includes(status)) throw Error('Invalid authorization status')
    return status
  }
  async patchDraft(draftId: string, subject: string, body: string, signal: AbortSignal) {
    return parse(
      'PrivateDraft',
      await (
        await this.request('artifacts/' + id(draftId), signal, { subject, body }, undefined, 'PATCH')
      ).json(),
    )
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
    const response = await this.request('memory/' + id(item.id), signal, undefined, undefined, 'DELETE')
    if (response.status !== 204) throw Error('Deletion not confirmed')
    this.deleted.add(item.id)
    try {
      localStorage.setItem(this.key, JSON.stringify([...this.forgotten()]))
    } catch {
      return false
    }
    return true
  }
  async deleteJob(job: string) {
    const response = await this.request('jobs/' + id(job), undefined, undefined, undefined, 'DELETE')
    if (response.status !== 204) throw Error('Deletion not confirmed')
  }
}

export function consentURL(
  raw: string,
  base: string,
  service: Service,
  clientId: string,
  account: string,
) {
  if (base !== 'http://127.0.0.1:8000') throw Error('Invalid Google callback origin')
  if (
    !raw.startsWith('https://accounts.google.com/o/oauth2/v2/auth?') ||
    raw.length > 8192 ||
    /[\x00-\x20#]/.test(raw) ||
    !clientId.endsWith('.apps.googleusercontent.com')
  )
    throw Error('Invalid consent destination')
  const url = new URL(raw)
  const allowed = new Set([
    'client_id',
    'redirect_uri',
    'response_type',
    'scope',
    'state',
    'code_challenge',
    'code_challenge_method',
    'nonce',
    'access_type',
    'prompt',
    'login_hint',
    'include_granted_scopes',
  ])
  const q = url.searchParams
  if (
    q.get('client_id') !== clientId ||
    q.get('redirect_uri') !== origin(base) + '/v1/connections/callback' ||
    (q.has('login_hint') && q.get('login_hint')?.toLowerCase() !== account.toLowerCase()) ||
    url.origin !== 'https://accounts.google.com' ||
    url.pathname !== '/o/oauth2/v2/auth' ||
    url.username ||
    url.password ||
    url.hash ||
    [...q.keys()].some((k) => !allowed.has(k) || q.getAll(k).length !== 1) ||
    q.get('scope') !== scopes[service] ||
    q.get('code_challenge_method') !== 'S256' ||
    !/^[A-Za-z0-9_-]{43}$/.test(q.get('code_challenge') ?? '') ||
    !q.get('state')?.trim() ||
    q.get('response_type') !== 'code' ||
    !['', 'false'].includes(q.get('include_granted_scopes') ?? '')
  )
    throw Error('Invalid authorization request')
  return url
}
