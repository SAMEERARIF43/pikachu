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
  expect(request).toHaveBeenCalledTimes(1)
  expect(() => origin('http://localhost.example')).toThrow()
  expect(() => origin('http://localhost@evil.example')).toThrow()
})
