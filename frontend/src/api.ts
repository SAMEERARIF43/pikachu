import type { Job, JobEvent } from '@pikachu/contracts'
import { parse } from './contracts'
import { samples, type Sample } from './samples'

export interface Connection {
  base: string
  token: string
  scope: string
  live?: boolean
}
export type Action = 'pause' | 'resume' | 'stop' | 'clarify' | 'change' | 'retry' | 'calendar_only'
export type Command = {
  command: Action
  expected_version: number
  command_key: string
  meeting_id?: string
}
interface Reference {
  artifact_id: string
  kind: 'brief' | 'draft'
  revision: number
  expires_at_utc: string
}
export interface Snapshot extends Job {
  scenario: Sample
  meeting_id: string | null
  choices: string[]
  allowed_controls: Action[]
  artifacts: Reference[]
}

export function origin(base: string) {
  const u = new URL(base)
  if ((base !== u.origin && base !== u.origin + '/') || u.port === '0') throw Error('Invalid API origin')
  if (
    !['127.0.0.1', 'localhost'].includes(u.hostname) ||
    u.protocol !== 'http:' ||
    u.username ||
    u.password ||
    u.pathname !== '/' ||
    u.search ||
    u.hash
  )
    throw Error('Invalid local API origin')
  return u.origin
}

export class ApiError extends Error {
  readonly status: number
  readonly requestId: string
  readonly recovery: string
  constructor(status: number, requestId: string, message = '', recovery = '') {
    super(
      message ||
        (
          {
            401: 'Check the bearer token',
            403: 'Access denied',
            404: 'Resource unavailable',
            409: 'Version or cursor conflict',
            422: 'Invalid request',
            429: 'Job limit reached',
            503: 'Service unavailable',
          } as Record<number, string>
        )[status] ||
        'Request failed',
    )
    this.recovery = recovery
    this.status = status
    this.requestId = requestId
  }
}

const safeText = (value: unknown) =>
  typeof value === 'string' && value.length <= 240 && !/[\x00-\x1f\x7f]/.test(value) ? value : ''

export function apiNotice(error: unknown, fallback: string) {
  if (!(error instanceof ApiError)) return fallback
  return [error.message, error.recovery, error.requestId && 'Request ' + error.requestId]
    .filter(Boolean)
    .join(' · ')
}

function snapshot(input: unknown): Snapshot {
  const s = input as Snapshot
  const { job_id, state, version, last_sequence } = s
  parse('Job', { job_id, state, version, last_sequence })
  if (
    !Object.hasOwn(samples, s.scenario) ||
    !Array.isArray(s.allowed_controls) ||
    !Array.isArray(s.choices) ||
    !Array.isArray(s.artifacts) ||
    s.artifacts.some(
      (a) =>
        a.revision !== version ||
        !['brief', 'draft'].includes(a.kind) ||
        typeof a.artifact_id !== 'string',
    )
  )
    throw Error('Invalid snapshot')
  return s
}

export class Client {
  private connection: Connection
  constructor(connection: Connection) {
    this.connection = connection
  }
  protected async request(
    path: string,
    signal: AbortSignal | undefined,
    body?: object,
    cursor?: number,
    method = body ? 'POST' : 'GET',
  ) {
    const prefix = /^activity\/(12|24)h-summary$/.test(path) ? '/api/' : '/v1/'
    const r = await fetch(origin(this.connection.base) + prefix + path, {
      signal: signal ?? null,
      redirect: 'error',
      cache: 'no-store',
      credentials: 'omit',
      method,
      headers: {
        Authorization: 'Bearer ' + this.connection.token,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(cursor === undefined
          ? {}
          : { Accept: 'text/event-stream', 'Last-Event-ID': String(cursor) }),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    if (!r.ok) {
      const error = await r.json().catch(() => null)
      const id = [error?.request_id, r.headers.get('X-Request-ID')].find(
        (value) => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value),
      )
      throw new ApiError(r.status, id ?? '', safeText(error?.message), safeText(error?.recovery))
    }
    return r
  }
  async submit(scenario: Sample, request_key: string, signal: AbortSignal, live = false) {
    return parse(
      'Job',
      await (
        await this.request('jobs', signal, {
          scenario,
          request_key,
          ...(live ? { connection: 'google' } : {}),
        })
      ).json(),
    )
  }
  async command(id: string, body: Command, signal: AbortSignal) {
    return parse('Job', await (await this.request('jobs/' + id + '/commands', signal, body)).json())
  }
  async history(signal: AbortSignal) {
    let offset = 0
    const jobs: Snapshot[] = []
    for (;;) {
      const page = await (await this.request(offset ? 'jobs?offset=' + offset : 'jobs', signal)).json()
      jobs.push(...page.items.map(snapshot))
      if (page.next_offset === null) return jobs
      if (!Number.isSafeInteger(page.next_offset) || page.next_offset <= offset)
        throw Error('Invalid pagination')
      offset = page.next_offset
    }
  }
  async job(id: string, signal: AbortSignal) {
    const s = snapshot(await (await this.request('jobs/' + id, signal)).json())
    if (s.job_id !== id) throw Error('Wrong job')
    return s
  }
  async artifact(ref: Reference, signal: AbortSignal): Promise<unknown> {
    return (await this.request('artifacts/' + encodeURIComponent(ref.artifact_id), signal)).json()
  }
  async *events(id: string, cursor: number, signal: AbortSignal): AsyncGenerator<JobEvent> {
    yield* this.frames(id, 'events', cursor, signal, (data) => parse('JobEvent', JSON.parse(data)))
  }
  protected async *frames<T extends { job_id: string; sequence: number }>(
    id: string, feed: 'events' | 'steps', cursor: number, signal: AbortSignal,
    decode: (data: string) => T,
  ): AsyncGenerator<T> {
    const r = await this.request('jobs/' + id + '/' + feed, signal, undefined, cursor)
    if (!r.body || (feed === 'steps' && r.status !== 200)) throw Error('No stream')
    const reader = r.body.getReader()
    const decoder = new TextDecoder('utf-8', { fatal: feed === 'steps' })
    let buffer = ''
    let stepBytes = 0
    try {
      while (!signal.aborted) {
        const { value, done } = await reader.read()
        if (done) {
          if (feed === 'steps' && (buffer + decoder.decode()).trim()) throw Error('Truncated step')
          return
        }
        if (feed === 'steps') {
          stepBytes += value.byteLength
          if (stepBytes > 65536) throw Error('Oversized step replay')
        }
        buffer += decoder.decode(value, { stream: true })
        const frames = buffer.split(/\r?\n\r?\n/)
        buffer = frames.pop()!
        if (buffer.length > 65536) throw Error('Invalid frame')
        for (const frame of frames) {
          if (frame.length > 65536) throw Error('Invalid frame')
          const lines = frame.split(/\r?\n/)
          const data = lines
            .filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5))
            .join('\n')
          if (!data) continue
          const event = decode(data)
          const sequence = lines
            .find((l) => l.startsWith('id:'))
            ?.slice(3)
            .trim()
          if (event.job_id !== id || sequence !== String(event.sequence)) throw Error('Wrong event')
          yield event
        }
      }
    } finally {
      void reader.cancel().catch(() => {})
    }
  }
}
