import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { App } from './App'
import { ApiRunner } from './apiRunner'
import { apiNotice } from './api'
import { verifyLiveBrief } from './liveBrief'
import { Workspace, scopes } from './workspace'

const base = 'http://127.0.0.1:8000'
const account = 'actual-fixture@example.com'
const organizer = 'organizer@example.com'
const meeting = 'calendar-' + 'a'.repeat(64)
const client = 'fixture.apps.googleusercontent.com'
const stamp = '2026-12-25T09:00:00Z'
const config = { base, token: 'mock-only', scope: 'live-tests', live: true }
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

function apiFixture(initial: 'partial' | 'completed' = 'partial') {
  let state = initial
  let version = 1
  let context = 'Gmail permission is missing or revoked. Email context is unavailable.'
  let created = false
  let draft = { subject: 'Upcoming meeting', body: 'Could you share the priorities?' }
  let connected: Array<'calendar' | 'gmail'> = []
  const auth = { status: 'connected', rejectRetry: false }
  const payloads: Record<string, unknown>[] = []
  const email = {
    source_id: 'gmail-' + 'b'.repeat(64),
    kind: 'gmail',
    account,
    excerpt: 'Matching message metadata.',
    timestamp_utc: stamp,
    locator: 'https://mail.google.com/',
  }
  const evidence = {
    source_id: meeting,
    kind: 'calendar',
    account,
    excerpt: 'Upcoming event metadata.',
    timestamp_utc: stamp,
    locator: 'https://calendar.google.com/',
  }
  const job = () => ({ job_id: 'job-live', state, version, last_sequence: 0 })
  const privateDraft = () => ({
    job_id: 'job-live',
    revision: version,
    kind: 'private',
    recipient: organizer,
    source_ids: [meeting],
    ...draft,
  })
  const brief = () => ({
    job_id: 'job-live',
    revision: version,
    artifact_id: 'brief-live',
    retrieved_at_utc: stamp,
    meeting: {
      event_id: meeting,
      title: 'Scheduled meeting',
      starts_at_utc: stamp,
      time_zone: 'UTC',
      organizer,
      participants: [organizer],
    },
    evidence: state === 'completed' ? [evidence, email] : [evidence],
    last_decision: null,
    commitments: [],
    suggested_agenda: ['Confirm meeting priorities.'],
    missing_context: state === 'partial' ? [context] : [],
    draft: state === 'completed' ? privateDraft() : null,
  })
  const snapshot = () => ({
    ...job(),
    scenario: 'standard',
    meeting_id: meeting,
    choices: [],
    allowed_controls: state === 'partial' ? ['retry'] : [],
    artifacts: [
      ...(state === 'completed' ? [{ kind: 'draft', artifact_id: 'draft-live' }] : []),
      { kind: 'brief', artifact_id: 'brief-live' },
    ].map((row) => ({ ...row, revision: version })),
  })
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname.slice(4)
    const body = init.body ? JSON.parse(String(init.body)) : null
    if (body) payloads.push(body)
    if (path === 'jobs' && init.method === 'POST') {
      created = true
      return Response.json(job())
    }
    if (path === 'jobs') return Response.json({ items: created ? [snapshot()] : [], next_offset: null })
    if (path === 'jobs/job-live' && init.method === 'DELETE') {
      created = false
      return new Response(null, { status: 204 })
    }
    if (path === 'jobs/job-live') return Response.json(snapshot())
    if (path === 'jobs/job-live/commands') {
      if (body.command === 'retry' && auth.rejectRetry)
        return Response.json(
          { message: 'Budget reached.', recovery: 'Review the allowance.' },
          { status: 429 },
        )
      version++
      if (body.command === 'calendar_only')
        context = 'Calendar-only scope accepted. Email context was not read.'
      if (body.command === 'retry') state = 'completed'
      return Response.json(job())
    }
    if (path === 'artifacts/brief-live') return Response.json(brief())
    if (path === 'artifacts/draft-live') {
      if (init.method === 'PATCH') draft = body
      return Response.json(privateDraft())
    }
    if (path === 'connections' && init.method === 'GET')
      return Response.json({
        items: connected.map((service) => ({
          id: 'grant-' + service,
          service,
          account,
          status: 'connected',
          authorization_id: 'auth-' + service,
        })),
      })
    if (path === 'connections' && init.method === 'POST') {
      const service = body.service as 'gmail' | 'calendar'
      if (auth.status === 'connected') connected = [...new Set([...connected, service])]
      const q = new URLSearchParams({
        scope: scopes[service],
        code_challenge_method: 'S256',
        code_challenge: 'A'.repeat(43),
        state: 'fixture',
        response_type: 'code',
        client_id: client,
        redirect_uri: base + '/v1/connections/callback',
        login_hint: account,
      })
      return Response.json({
        authorization_id: 'auth-' + service,
        authorization_url: 'https://accounts.google.com/o/oauth2/v2/auth?' + q,
      })
    }
    if (path.startsWith('connections/authorizations/')) return Response.json(auth)
    throw Error('Unexpected mock route ' + path)
  })
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('open', vi.fn())
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', client)
  return { fetch, payloads, auth, job, brief }
}

async function openLive(initial?: 'partial' | 'completed') {
  const mock = apiFixture(initial)
  render(<App />)
  click('Settings')
  fill('Runner mode', 'live')
  fill('Bearer token', config.token)
  fireEvent.click(screen.getByLabelText(/browser session only/))
  click('Save runner')
  await screen.findByText('Runner saved for this session.')
  click('Done')
  click('Skip')
  click('Prepare next Google meeting')
  await screen.findByRole('heading', { name: 'Scheduled meeting' })
  return mock
}

it('submits standard Google jobs and accepts Calendar-only on the server', async () => {
  const mock = await openLive()
  expect(mock.payloads[0]).toMatchObject({ scenario: 'standard', connection: 'google' })
  click('Finish with calendar only')
  expect(await screen.findByText(/accepted by the server/)).toBeVisible()
  expect(mock.payloads.at(-1)).toMatchObject({
    command: 'calendar_only',
    expected_version: 1,
    command_key: expect.any(String),
  })
})

it('refreshes after a 429 Retry and allows calendar-only recovery without replay', async () => {
  const mock = await openLive()
  mock.auth.rejectRetry = true
  const snapshots = () => mock.fetch.mock.calls.filter(([url]) => url.endsWith('/jobs/job-live')).length
  const before = snapshots()
  click('Reconnect')
  await screen.findByRole('button', { name: 'Check connection' })
  click('Check connection')
  expect(await screen.findByText(/Budget reached. · Review the allowance./)).toBeVisible()
  expect(snapshots()).toBeGreaterThan(before)
  expect(screen.queryByText(/Awaiting retry confirmation/)).toBeNull()
  expect(screen.getByRole('button', { name: 'Finish with calendar only' })).toBeEnabled()

  const refreshed = snapshots()
  fireEvent(window, new Event('online'))
  await waitFor(() => expect(snapshots()).toBeGreaterThan(refreshed))
  expect(mock.payloads.filter((body) => body.command === 'retry')).toHaveLength(1)
  click('Finish with calendar only')
  expect(await screen.findByText(/accepted by the server/)).toBeVisible()
  expect(mock.payloads.at(-1)).toMatchObject({ command: 'calendar_only', expected_version: 1 })
})

it('reconnects with the actual evidence account, saves a private draft and deletes the job', async () => {
  const mock = await openLive()
  click('Reconnect')
  await screen.findByRole('button', { name: 'Check connection' })
  click('Check connection')
  expect(await screen.findByText('Private draft — Nothing sent')).toBeVisible()
  expect(mock.payloads).toContainEqual({
    account,
    service: 'gmail',
    scope: scopes.gmail,
    job_id: 'job-live',
  })
  fill('Subject', 'New subject')
  fill('Message', 'New body')
  click('Save privately')
  expect(await screen.findByText(/confirmed on the server/)).toBeVisible()
  expect(mock.payloads.at(-1)).toEqual({ subject: 'New subject', body: 'New body' })
  const calls = mock.fetch.mock.calls
  const patch = calls.findIndex(
    ([path, init]) => path.endsWith('/draft-live') && init.method === 'PATCH',
  )
  expect(patch).toBeGreaterThan(-1)
  expect(
    calls.slice(patch + 1).some(([path, init]) => path.endsWith('/draft-live') && init.method === 'GET'),
  ).toBe(true)
  click('Back to activity')
  click('Delete job')
  click('Confirm delete')
  expect(await screen.findByText('Job deleted.')).toBeVisible()
  expect(
    mock.fetch.mock.calls.some(([path, init]) => path.endsWith('/job-live') && init.method === 'DELETE'),
  ).toBe(true)
})

it.each(['declined', 'expired'] as const)('ends reconnect after %s consent', async (status) => {
  const mock = await openLive()
  mock.auth.status = status
  click('Reconnect')
  await screen.findByRole('button', { name: 'Check connection' })
  click('Check connection')
  expect(await screen.findByText(new RegExp('Google consent ' + status))).toBeVisible()
  expect(mock.payloads.some((body) => body.command === 'retry')).toBe(false)
})

it('validates exact live metadata and fails closed on a lookalike source locator', () => {
  const mock = apiFixture('completed')
  expect(verifyLiveBrief(mock.job(), mock.brief(), meeting).allowed.size).toBe(2)
  const bad = mock.brief()
  bad.evidence[0]!.locator = 'https://calendar.google.com.example.com/'
  expect(() => verifyLiveBrief(mock.job(), bad, meeting)).toThrow()
})

it.each([429, 503])('shows recovery and request ID for HTTP %s', async (status) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json(
        { message: 'Try later.', recovery: 'Wait and retry.' },
        { status, headers: { 'X-Request-ID': 'a'.repeat(32) } },
      ),
    ),
  )
  const runner = new ApiRunner(config)
  const stop = runner.start()
  try {
    await waitFor(() =>
      expect(runner.historyError).toContain('Try later. · Wait and retry. · Request ' + 'a'.repeat(32)),
    )
    await new Workspace(config)
      .memories(new AbortController().signal)
      .catch((error) => expect(apiNotice(error, '')).toContain('Wait and retry.'))
  } finally {
    stop()
  }
})

it('does not replay an unconfirmed live submission in Synthetic API mode', async () => {
  localStorage.setItem(
    'pebble.api.jobs.' + config.scope,
    JSON.stringify([
      {
        sample: 'standard',
        request_key: 'pending-live',
        job: { job_id: 'pending-live', state: 'offline', version: 1, last_sequence: 0 },
        remote: { live: true, cursor: 0, confirmed: 0, submitted: false, choices: [], controls: [] },
      },
    ]),
  )
  const mock = apiFixture()
  const runner = new ApiRunner({ ...config, live: false })
  const stop = runner.start()
  try {
    await waitFor(() => expect(runner.historyConfirmed).toBe(true))
    expect(runner.tasks[0]?.remote?.error).toContain('Select Live Google Workspace')
    expect(mock.fetch.mock.calls).toHaveLength(1)
    expect(mock.fetch.mock.calls[0]?.[1].method).toBe('GET')
    expect(localStorage.getItem('pebble.api.jobs.' + config.scope)).not.toContain('Select Live')
  } finally {
    stop()
  }
})

it('blocks retry for imported live jobs that never matched a Calendar event', async () => {
  const snapshot = {
    job_id: 'without-event',
    state: 'failed',
    version: 1,
    last_sequence: 0,
    scenario: 'standard',
    meeting_id: null,
    choices: [],
    artifacts: [],
    allowed_controls: ['retry'],
  }
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('/jobs')) return Response.json({ items: [snapshot], next_offset: null })
    if (url.endsWith('/without-event') && init.method === 'GET') return Response.json(snapshot)
    throw Error('Unexpected provider work')
  })
  vi.stubGlobal('fetch', fetch)
  const runner = new ApiRunner({ ...config, live: false })
  const stop = runner.start()
  try {
    await waitFor(() => expect(runner.tasks[0]?.remote?.live).toBe(true))
    const task = runner.tasks[0]!
    runner.send(task, 'retry')
    expect(task.remote?.error).toContain('Select Live Google Workspace')
    expect(fetch.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true)
  } finally {
    stop()
  }
})
