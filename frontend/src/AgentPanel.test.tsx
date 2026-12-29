import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { App } from './App'
import { AgentDemo } from './agent'
import { ApprovalPreview } from './AgentPanel'

const native = vi.hoisted(() => ({ active: false, event: (_event: { payload: unknown }) => {} }))
vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/core')>()),
  isTauri: () => native.active,
  invoke: async () => false,
}))
vi.mock('@tauri-apps/api/event', () => ({
  emitTo: async () => {},
  listen: async (name: string, fn: typeof native.event) => {
    if (name === 'pebble://emergency-stop') native.event = fn
    return () => {}
  },
}))
afterEach(() => {
  native.active = false
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const button = (name: string) => screen.getByRole('button', { name })
function start() {
  localStorage.setItem('pebble.preferences', JSON.stringify({ ready: true }))
  render(<App />)
  fireEvent.click(button('Open Workspace'))
  fireEvent.click(button('Agent preview'))
  fireEvent.click(button('Start local preview'))
}

it('shows a bounded one-use preview and untrusted evidence without sending anything', async () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  start()
  expect(await screen.findByText(/external_send/, {}, { timeout: 5000 })).toBeVisible()
  expect(screen.getByText(/northwind-update/)).toBeVisible()
  expect(screen.getByText(/No attachments/)).toBeVisible()
  expect(screen.getByText(/Send one email/)).toBeVisible()
  expect(screen.getByText(/Revision 1/)).toBeVisible()
  expect(screen.queryByText(/always allow/i)).toBeNull()
  expect(screen.getAllByText(/data only/i).length).toBeGreaterThan(0)
  const blocked = screen.getByText(/Blocked by policy/).closest('li')!
  expect(within(blocked).queryByRole('button')).toBeNull()
  fireEvent.click(button('Approve'))
  await screen.findByText(/Sample approved/)
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  expect(fetcher).not.toHaveBeenCalled()
})

it('keeps Stop visible in the launcher and workspace and fences on tray notification', async () => {
  native.active = true
  start()
  expect(button('Stop / Kill')).toBeVisible()
  await screen.findByRole('button', { name: 'Approve' }, { timeout: 5000 })
  fireEvent.click(button('Open launcher'))
  expect(button('Stop / Kill')).toBeVisible()
  vi.useFakeTimers()
  act(() =>
    native.event({
      payload: {
        origin: 'native_tray',
        stop_generation: 7,
        requested_at_utc: new Date().toISOString(),
        acknowledged: false,
      },
    }),
  )
  expect(screen.getByText(/Stopped from system tray/)).toBeVisible()
  expect(screen.getByText(/Stop pending confirmation/)).toBeVisible()
  fireEvent(window, new Event('offline'))
  fireEvent(window, new Event('online'))
  fireEvent.click(button('Review agent'))
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  expect(screen.getByText(/Stopped from system tray/)).toBeVisible()
})

it('expires on screen and withholds decisions for stale, excluded and stopped requests', () => {
  vi.useFakeTimers()
  const agent = new AgentDemo()
  agent.start()
  const { job, request } = agent.snapshot()!
  const decide = vi.fn()
  const props = { job, request: request!, decide, busy: false }
  const ui = render(<ApprovalPreview {...props} />)
  expect(button('Reject')).toBeEnabled()
  for (const invalid of [
    { ...job, version: 2 },
    { ...job, state: 'stopping' as const },
    { ...job, state: 'stopped' as const },
  ]) {
    ui.rerender(<ApprovalPreview {...props} job={invalid} />)
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  }
  ui.rerender(
    <ApprovalPreview
      {...props}
      request={{ ...request!, risk_class: 'excluded_action' } as never}
    />,
  )
  expect(screen.getByText(/Blocked by policy/)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  ui.rerender(<ApprovalPreview {...props} />)
  vi.setSystemTime(Date.parse(request!.expires_at_utc))
  fireEvent.click(button('Approve'))
  expect(decide).not.toHaveBeenCalled()
  act(() => vi.advanceTimersByTime(1000))
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
})
