import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { App } from './App'
import { historyJSON } from './History'
import { SampleRunner } from './runner'
import { samples } from './samples'
import { Workspace, scopes, type Grant, type Memory, type Service } from './workspace'

const button = (name: string) => screen.getByRole('button', { name })
const click = (name: string) => fireEvent.click(button(name))
const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
const token = 'test-session-no-persistence'
const sample = samples['revoked-gmail']
const { job, brief, events } = sample.expected
function service() {
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'sample.apps.googleusercontent.com')
  const state = {
    grants: [] as Grant[],
    rows: [] as Memory[],
    retries: 0,
    wrong: false,
    invalid: false,
    fail: false,
  }
  const verified = structuredClone(samples.standard.expected.brief!)
  const scope = { job_id: job.job_id, revision: 2 }
  Object.assign(verified, scope)
  Object.assign(verified.draft!, scope)
  const open = vi.fn()
  vi.stubGlobal('open', open)
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname
    const method = init.method
    const data = JSON.parse(String(init.body ?? '{}'))
    if (new Headers(init.headers).get('Authorization') !== 'Bearer ' + token)
      return new Response(null, { status: 401 })
    if (method === 'DELETE') {
      if (state.fail) return new Response(null, { status: 503 })
      state.grants = state.grants.filter((g) => !path.endsWith('/' + g.id))
      // Keep returning a stale list to exercise the T09 tombstone.
      return new Response(null, { status: 204 })
    }
    if (path.startsWith('/v1/connections/authorizations/')) return Response.json({ status: 'connected' })
    if (path === '/v1/connections') {
      if (method === 'GET') return Response.json({ items: state.grants })
      const key: Service = data.service
      const authorization_id = 'attempt-' + key
      if (!state.invalid)
        state.grants.push({
          id: 'grant-' + key,
          authorization_id,
          account: state.wrong ? 'other@example.com' : data.account,
          status: 'connected',
          service: key,
        })
      const params = new URLSearchParams({
        scope: data.scope,
        state: 'state',
        code_challenge: 'X'.repeat(43),
        code_challenge_method: 'S256',
        response_type: 'code',
        client_id: 'sample.apps.googleusercontent.com',
        redirect_uri: 'http://127.0.0.1:8000/v1/connections/callback',
      })
      const host = state.invalid ? 'evil.example' : 'accounts.google.com'
      return Response.json({
        authorization_id,
        authorization_url: 'https://' + host + '/o/oauth2/v2/auth?' + params,
      })
    }
    if (path.startsWith('/v1/memory')) {
      if (method === 'GET') return Response.json({ items: state.rows })
      state.rows = [{ ...data, id: 'm1' }]
      return Response.json(state.rows[0])
    }
    if (path === '/v1/jobs')
      return Response.json(method === 'GET' ? { items: [], next_offset: null } : job)
    if (path.endsWith('/commands')) {
      state.retries++
      return Response.json({ ...job, version: 2, state: 'queued', last_sequence: 6 })
    }
    if (state.retries && path.endsWith('/' + job.job_id))
      return Response.json({
        ...job,
        state: 'completed',
        version: 2,
        last_sequence: 7,
        scenario: 'revoked-gmail',
        choices: [],
        allowed_controls: [],
        meeting_id: 'northwind',
        artifacts: [
          { kind: 'brief', artifact_id: verified.artifact_id, revision: 2 },
          { kind: 'draft', artifact_id: 'new-draft', revision: 2 },
        ],
      })
    if (path.endsWith('/' + verified.artifact_id)) return Response.json(verified)
    if (path.endsWith('/new-draft')) return Response.json(verified.draft)
    if (path.endsWith('/events') && state.retries) {
      const newer = [
        { ...events[0], ...scope, sequence: 6 },
        { ...samples.standard.expected.events.at(-1), ...scope, sequence: 7 },
      ]
      return new Response(
        newer.map((e) => 'id: ' + e.sequence + '\ndata: ' + JSON.stringify(e) + '\n\n').join(''),
      )
    }
    if (path.endsWith('/events'))
      return new Response(
        events.map((e) => 'id: ' + e.sequence + '\ndata: ' + JSON.stringify(e) + '\n\n').join(''),
      )
    if (path.endsWith('/' + job.job_id))
      return Response.json({
        ...job,
        scenario: 'revoked-gmail',
        choices: [],
        allowed_controls: ['retry'],
        meeting_id: 'northwind',
        artifacts: [{ kind: 'brief', artifact_id: brief!.artifact_id, revision: 1 }],
      })
    if (path.endsWith('/' + brief!.artifact_id)) return Response.json(brief)
    throw Error('Unexpected endpoint')
  })
  vi.stubGlobal('fetch', fetch)
  return {
    state,
    open,
    fetch,
    requests: () => fetch.mock.calls.map(([url, init]) => [init.method, new URL(url).pathname]),
  }
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
async function start() {
  const api = service()
  render(<App />)
  click('Connect account')
  fill('Runner mode', 'api')
  fill('Bearer token', token)
  fireEvent.click(screen.getByLabelText(/browser session only/))
  click('Save runner')
  await screen.findByText('Runner saved for this session.')
  await waitFor(() => expect(button('Connect Gmail')).toBeEnabled())
  return api
}
async function partial() {
  const api = await start()
  click('Done')
  click('Skip')
  click('Revoked Gmail')
  await screen.findByRole('button', { name: 'Reconnect' })
  return api
}

it('purges legacy credentials, requires session opt-in and never writes a bearer to web storage', async () => {
  localStorage.setItem(
    'pebble.synthetic',
    JSON.stringify({ enabled: true, base: 'http://127.0.0.1:8000', token: 'old-credential' }),
  )
  const writes = vi.spyOn(Storage.prototype, 'setItem')
  try {
    const { fetch } = service()
    render(<App />)
    expect(JSON.stringify(localStorage)).not.toContain('old-credential')
    click('Settings')
    fill('Runner mode', 'api')
    fill('Bearer token', token)
    click('Save runner')
    expect(fetch).not.toHaveBeenCalled()
    fireEvent.click(screen.getByLabelText(/browser session only/))
    click('Save runner')
    await screen.findByText('Runner saved for this session.')
    expect(JSON.stringify(writes.mock.calls)).not.toContain(token)
    expect(JSON.stringify(localStorage) + JSON.stringify(sessionStorage)).not.toContain(token)
  } finally {
    writes.mockRestore()
  }
})

it('authorizes and disconnects Calendar and Gmail independently with exact read scopes', async () => {
  const api = await start()
  fill('Google account', sample.account)
  for (const [index, name] of ['Google Calendar', 'Gmail'].entries()) {
    click('Connect ' + name)
    await screen.findByText('Check connection')
    const url = new URL(api.open.mock.calls[index]![0])
    expect(url.searchParams.get('scope')).toBe(index ? scopes.gmail : scopes.calendar)
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    click('Check connection')
    await screen.findByRole('button', { name: 'Disconnect ' + name })
  }
  click('Disconnect Gmail')
  await screen.findByText('Gmail disconnected.')
  click('Disconnect Google Calendar')
  await screen.findByText('Google Calendar disconnected.')
  expect(api.requests()).toContainEqual(['DELETE', '/v1/connections/grant-calendar'])
  expect(api.requests()).toContainEqual(['DELETE', '/v1/connections/grant-gmail'])
})

it('T04 retries only after fresh Gmail confirmation', async () => {
  const api = await partial()
  click('Reconnect')
  await screen.findByText('Check connection')
  expect(api.state.retries).toBe(0)
  click('Check connection')
  await waitFor(() => expect(api.state.retries).toBe(1))
  expect(await screen.findByText('Private draft — Nothing sent')).toBeVisible()
  expect(screen.getByText(/Edits are session-local/)).toBeVisible()
  const command = api.fetch.mock.calls.find(([url]) => url.endsWith('/commands'))!
  expect(JSON.parse(String(command[1].body))).toMatchObject({ command: 'retry', expected_version: 1 })
})

it('T04 blocks unsafe destinations and wrong-account reconnects', async () => {
  const api = await partial()
  api.state.invalid = true
  api.state.wrong = true
  click('Reconnect')
  await screen.findByText(/Could not confirm Google/)
  expect(api.open).not.toHaveBeenCalled()
  api.state.invalid = false
  click('Reconnect')
  await screen.findByText('Check connection')
  click('Check connection')
  await screen.findByText(/Different Google account/)
  expect(api.state.retries).toBe(0)
})

it('T04 keeps calendar-only partial, exports redacted history and deletes the remote job', async () => {
  const api = await partial()
  click('Finish with calendar only')
  expect(screen.getByText(/result remains partial/)).toBeVisible()
  expect(api.state.retries).toBe(0)
  expect(api.open).not.toHaveBeenCalled()
  click('Back to activity')
  expect(button('Export local JSON')).toBeVisible()
  const task = new SampleRunner({ instant: true }).submit('standard', 'private-key')
  expect(historyJSON(task)).not.toMatch(/private-key|@|excerpt|draft|subject|bearer/i)
  click('Delete job')
  click('Confirm delete')
  expect(screen.getByRole('button', { name: /Northwind review/ })).toBeDisabled()
  await screen.findByText('Job deleted.')
  expect(api.requests()).toContainEqual(['DELETE', '/v1/jobs/' + job.job_id])
  expect(JSON.stringify(localStorage)).not.toContain(job.job_id)
  expect(screen.queryByText('Delete job')).toBeNull()
})

it.each([200, 202])('T09 keeps memory recoverable after an unconfirmed DELETE (HTTP %i)', async status => {
  const api = await start()
  api.state.rows = [{ id: 'm1', kind: 'preference', value: 'Keep this preference' }]
  click('Memory')
  await screen.findByText('Keep this preference')
  click('Forget')
  api.fetch.mockResolvedValueOnce(new Response(null, { status }))
  click('Confirm forget')
  await screen.findByText('Could not confirm deletion. Try again.')
  expect(api.requests()).toContainEqual(['DELETE', '/v1/memory/m1'])
  expect(screen.queryByText(/Memory forgotten/)).toBeNull()
  expect(button('Edit')).toHaveFocus()
  click('Connections')
  click('Memory')
  await screen.findByText('Keep this preference')
  click('Forget')
  click('Confirm forget')
  await screen.findByText(/Memory forgotten/)
  expect(screen.queryByText('Keep this preference')).toBeNull()
})

it('T09 a fresh workspace rejects a forgotten ID from stale reads and edits after reload', async () => {
  const api = service()
  const connection = { base: 'http://127.0.0.1:8000', token, scope: 'test' }
  const signal = new AbortController().signal
  const item: Memory = { id: 'old', value: 'Three bullets', kind: 'preference' }
  api.state.rows = [item]
  const first = new Workspace(connection)
  expect(await first.memories(signal)).toEqual([item])
  expect(await first.forget(item, signal)).toBe(true)
  sessionStorage.clear()
  const next = new Workspace(connection)
  expect(await next.memories(signal)).toEqual([])
  await expect(next.save({ value: 'Change', kind: item.kind }, signal, item.id)).rejects.toThrow('Stale memory')
  expect(api.requests()).toEqual([
    ['GET', '/v1/memory'], ['DELETE', '/v1/memory/old'], ['GET', '/v1/memory'],
  ])
  expect(JSON.stringify(localStorage)).not.toContain(item.value)
})

it('T09 adds and edits explicit memory, rolls back a failed delete and blocks stale reappearance', async () => {
  const api = await start()
  click('Memory')
  await screen.findByText('No saved memories.')
  click('Save runner')
  await waitFor(() => expect(button('Save runner')).toBeEnabled())
  fill('New memory', 'Three bullets')
  click('Add')
  await screen.findByText('Three bullets')
  click('Edit')
  fill('Edit memory', 'Two bullets')
  click('Save changes')
  await screen.findByText('Two bullets')
  expect(api.requests()).toContainEqual(['PATCH', '/v1/memory/m1'])
  api.state.fail = true
  click('Forget')
  click('Confirm forget')
  expect(screen.queryByText('Two bullets')).toBeNull()
  await screen.findByText('Two bullets')
  api.state.fail = false
  click('Forget')
  click('Confirm forget')
  await screen.findByText(/Memory forgotten/)
  expect(api.requests()).toContainEqual(['DELETE', '/v1/memory/m1'])
  click('Connections')
  click('Memory')
  await screen.findByText('No saved memories.')
  expect(screen.queryByText('Two bullets')).toBeNull()
  expect(JSON.stringify(localStorage)).not.toContain('Two bullets')
})

it('T10 reaches both consent cards and memory with only the keyboard and hidden pet', async () => {
  const user = userEvent.setup()
  localStorage.setItem(
    'pebble.preferences',
    JSON.stringify({ hidden: true, reduced: true, plain: true }),
  )
  const { container } = render(<App />)
  async function press(name: string) {
    const target = button(name)
    for (let i = 0; i < 35 && document.activeElement !== target; i++) await user.tab()
    expect(target).toHaveFocus()
    await user.keyboard('{Enter}')
  }
  await press('Connect account')
  expect(screen.getByText('Google Calendar (read-only)')).toBeVisible()
  expect(screen.getByText('Gmail (read-only)')).toBeVisible()
  await press('Memory')
  expect(screen.getByRole('heading', { name: 'Memory' })).toBeVisible()
  await user.keyboard('{Escape}')
  expect(button('Try sample')).toBeVisible()
  expect(container.querySelector('.pet')).toBeNull()
})

it('requires the configured OAuth client before browser handoff', async () => {
  const api = await start()
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'different.apps.googleusercontent.com')
  fill('Google account', sample.account)
  click('Connect Gmail')
  await screen.findByText(/Could not confirm Google/)
  expect(api.open).not.toHaveBeenCalled()
})

it('preserves a failed server deletion and offers a retry', async () => {
  const api = await partial()
  api.state.fail = true
  click('Finish with calendar only')
  click('Back to activity')
  click('Delete job')
  click('Confirm delete')
  await screen.findByText('Service unavailable')
  expect(screen.getByRole('button', { name: /Northwind review/ })).toBeEnabled()
  api.state.fail = false
  click('Confirm delete')
  await screen.findByText('Job deleted.')
})

it('keeps API memory isolated from preview and blocks writes from this window in temporary mode', async () => {
  const api = await start()
  api.state.rows = [{ id: 'server-id', kind: 'fact', value: 'Workspace fact' }]
  click('Memory')
  await screen.findByText('Workspace fact')
  expect(screen.getByText('Workspace API')).toBeVisible()
  expect(screen.queryByText('Northwind sample')).toBeNull()
  expect(screen.getByText('Not reported by API')).toBeVisible()
  fill('New memory', 'Unsaved')
  fireEvent.click(screen.getByLabelText('Temporary mode'))
  expect(button('Edit')).toBeDisabled()
  expect(button('Add')).toBeDisabled()
  fireEvent.submit(screen.getByLabelText('New memory').closest('form')!)
  expect(api.requests().filter(([, path]) => path === '/v1/memory')).toEqual([['GET', '/v1/memory']])
  expect(button('Forget')).toBeEnabled()
  fireEvent.click(screen.getByLabelText('Temporary mode'))
  expect(screen.getByLabelText('New memory')).toHaveValue('')
  expect(button('Edit')).toBeEnabled()
})

it('defaults permanent API deletion to the safe keyboard choice', async () => {
  const api = await start()
  api.state.rows = [{ id: 'm1', kind: 'preference', value: 'Keep this preference' }]
  click('Memory')
  await screen.findByText('Keep this preference')
  click('Forget')
  expect(button('Cancel')).toHaveFocus()
  await userEvent.setup().keyboard('{Enter}')
  expect(button('Edit')).toHaveFocus()
  expect(api.requests()).not.toContainEqual(['DELETE', '/v1/memory/m1'])
})
