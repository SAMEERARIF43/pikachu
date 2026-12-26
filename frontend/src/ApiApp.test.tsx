import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { App } from './App'
import { samples } from './samples'
import { origin } from './api'

afterEach(() => vi.unstubAllGlobals())
const button = (name: string) => screen.getByRole('button', { name })

async function enabled() {
  fireEvent.click(button('Settings'))
  fireEvent.change(screen.getByLabelText('Runner mode'), { target: { value: 'api' } })
  fireEvent.change(screen.getByLabelText('Bearer token'), { target: { value: 'test' } })
  fireEvent.click(screen.getByLabelText(/browser session only/))
  fireEvent.click(button('Save runner'))
  await screen.findByText('Runner saved for this session.')
  fireEvent.click(button('Done'))
}
function service(complete: boolean) {
  const { job, events, brief } = samples.standard.expected
  const receipt = complete ? job : { ...job, state: 'running', last_sequence: 2 }
  const request = vi.fn(async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname
    if (path === '/v1/jobs')
      return Response.json(init.method === 'POST' ? receipt : { items: [], next_offset: null })
    if (path.endsWith('/commands')) throw new TypeError('offline')
    if (path.endsWith('/events')) {
      const text = events
        .slice(0, receipt.last_sequence)
        .map((e) => 'id: ' + e.sequence + '\ndata: ' + JSON.stringify(e) + '\n\n')
        .join('')
      return new Response(text, { headers: { 'Content-Type': 'text/event-stream' } })
    }
    if (path.endsWith('/artifacts/draft-1')) return Response.json(brief!.draft)
    if (path.endsWith('/artifacts/' + brief!.artifact_id)) return Response.json(brief)
    return Response.json({
      ...receipt,
      scenario: 'standard',
      meeting_id: 'northwind',
      choices: [],
      allowed_controls: complete ? [] : ['stop', 'pause'],
      artifacts: complete
        ? [
            { kind: 'brief', revision: 1, artifact_id: brief!.artifact_id },
            { kind: 'draft', revision: 1, artifact_id: 'draft-1' },
          ]
        : [],
    })
  })
  vi.stubGlobal('fetch', request)
  return request
}

it('T07 keeps Stop pending confirmation visible after a failed request', async () => {
  service(false)
  render(<App />)
  await enabled()
  fireEvent.click(button('Try sample'))
  await screen.findByText('running')
  fireEvent.click(button('Stop'))
  expect(screen.getByText('Stop pending confirmation')).toBeVisible()
  expect(await screen.findByText(/Offline · Last confirmed update/)).toBeVisible()
  expect(screen.queryByText('stopped')).toBeNull()
})

it('T10 uses the API keyboard-only with a hidden pet and separate draft ID', async () => {
  const user = userEvent.setup()
  localStorage.setItem(
    'pebble.preferences',
    JSON.stringify({ hidden: true, plain: true, reduced: true }),
  )
  const request = service(true)
  const { container } = render(<App />)
  await enabled()
  async function press(target: HTMLElement) {
    for (let i = 0; i < 24 && document.activeElement !== target; i++) await user.tab()
    expect(target).toHaveFocus()
    await user.keyboard('{Enter}')
  }
  await press(button('Try sample'))
  expect(await screen.findByText('Private draft — Nothing sent')).toBeVisible()
  await press(screen.getByText('Inspect evidence (3)'))
  expect(screen.getByText(/Correction for Northwind/)).toBeVisible()
  expect(container.querySelector('.pet')).toBeNull()
  expect(request.mock.calls.some(([url]) => url.endsWith('/artifacts/draft-1'))).toBe(true)
})

it('does not present a server completion as verified while the brief is loading', async () => {
  service(true)
  const transport = fetch
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const artifact = samples.standard.expected.brief!.artifact_id
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/artifacts/' + artifact)) await gate
    return transport(url, init)
  })
  render(<App />)
  await enabled()
  fireEvent.click(button('Try sample'))
  expect(await screen.findByText('Verifying result')).toBeVisible()
  expect(screen.queryByText('completed')).toBeNull()
  release()
  expect(await screen.findByText('Private draft — Nothing sent')).toBeVisible()
  expect(screen.getByText('completed')).toBeVisible()
})

it('presents an invalid completed artifact as unavailable, not completed', async () => {
  service(true)
  const transport = fetch
  const artifact = samples.standard.expected.brief!.artifact_id
  vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
    url.endsWith('/artifacts/' + artifact) ? Promise.resolve(Response.json({})) : transport(url, init),
  )
  render(<App />)
  await enabled()
  fireEvent.click(button('Try sample'))
  expect(await screen.findByText('Result unavailable')).toBeVisible()
  expect(screen.queryByText('completed')).toBeNull()
  expect(screen.queryByText('Private draft — Nothing sent')).toBeNull()
})

it('distinguishes a streamed server completion from a locally verified brief', async () => {
  service(false)
  const transport = fetch
  const { job, events, brief } = samples.standard.expected
  let streamed = false
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname
    if (path.endsWith('/events')) {
      streamed = true
      return new Response(
        events
          .map((event) => 'id: ' + event.sequence + '\ndata: ' + JSON.stringify(event) + '\n\n')
          .join(''),
      )
    }
    if (streamed && path === '/v1/jobs/' + job.job_id)
      return Response.json({
        ...job,
        scenario: 'standard',
        meeting_id: 'northwind',
        choices: [],
        allowed_controls: [],
        artifacts: [
          { kind: 'brief', revision: 1, artifact_id: brief!.artifact_id },
          { kind: 'draft', revision: 1, artifact_id: 'draft-1' },
        ],
      })
    if (path.endsWith('/artifacts/' + brief!.artifact_id)) {
      await gate
      return Response.json(brief)
    }
    if (path.endsWith('/artifacts/draft-1')) return Response.json(brief!.draft)
    return transport(url, init)
  })
  render(<App />)
  await enabled()
  fireEvent.click(button('Try sample'))
  expect(await screen.findByText('Server reported completion')).toBeVisible()
  expect(screen.getByText('Verifying result')).toHaveAttribute('data-state', 'running')
  expect(screen.queryByText('Brief verified')).toBeNull()
  release()
  expect(await screen.findByText('Private draft — Nothing sent')).toBeVisible()
  expect(screen.getByText('completed')).toHaveAttribute('data-state', 'completed')
})

it('blocks new API submissions when saved recovery data is corrupted', async () => {
  const request = service(false)
  const original = Storage.prototype.getItem
  const storage = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key: string) {
    return key.startsWith('pebble.api.jobs.') ? '{' : original.call(this, key)
  })
  try {
    render(<App />)
    await enabled()
    expect(await screen.findByText(/Saved API progress is damaged or unavailable/)).toBeVisible()
    expect(button('Try sample')).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Reconnect API' })).toBeNull()
    fireEvent.click(button('Skip'))
    expect(screen.getByLabelText('Sample request')).toBeDisabled()
    expect(button('Run request')).toBeDisabled()
    expect(request.mock.calls.some(([, init]) => init.method === 'POST')).toBe(false)
  } finally {
    storage.mockRestore()
  }
})

it('offers manual stop and retry when storage fails during a running job', async () => {
  const request = service(false)
  render(<App />)
  await enabled()
  fireEvent.click(button('Try sample'))
  await screen.findByText('running')
  const original = Storage.prototype.setItem
  const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
    if (key.startsWith('pebble.api.jobs.')) throw new DOMException('Storage full', 'QuotaExceededError')
    return original.call(this, key, value)
  })
  try {
    fireEvent.click(button('Pause'))
    expect(await screen.findByText(/Saved API progress is damaged or unavailable/)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Retry connection' })).toBeNull()
    fireEvent.click(button('Attempt Stop'))
    expect(await screen.findByText('Stop is not confirmed. Try again while this window remains open.')).toBeVisible()
    expect(button('Retry Stop')).toBeEnabled()
    const first = request.mock.calls.filter(([url]) => url.endsWith('/commands'))
    expect(first).toHaveLength(1)
    fireEvent.click(button('Retry Stop'))
    await vi.waitFor(() => expect(request.mock.calls.filter(([url]) => url.endsWith('/commands'))).toHaveLength(2))
    const commands = request.mock.calls.filter(([url]) => url.endsWith('/commands'))
    expect(commands[0]?.[1].body).toEqual(commands[1]?.[1].body)
    expect(screen.queryByText('stopped')).toBeNull()
  } finally {
    storage.mockRestore()
  }
})

it('defaults to local mode and restricts bearer destinations to loopback', async () => {
  const request = service(true)
  render(<App />)
  fireEvent.click(button('Settings'))
  const mode = screen.getByLabelText('Runner mode')
  expect(mode).toHaveValue('local')
  expect(request).not.toHaveBeenCalled()
  fireEvent.change(mode, { target: { value: 'api' } })
  expect(screen.getByLabelText('API base URL')).toHaveValue('http://127.0.0.1:8000')
  fireEvent.change(screen.getByLabelText('Bearer token'), { target: { value: 'test' } })
  fireEvent.click(screen.getByLabelText(/browser session only/))
  fireEvent.click(button('Save runner'))
  await screen.findByText('Runner saved for this session.')
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1))
  expect(() => origin('http://localhost.example')).toThrow()
  expect(() => origin('http://localhost@evil.example')).toThrow()
})
