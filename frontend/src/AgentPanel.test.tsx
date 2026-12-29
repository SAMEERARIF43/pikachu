import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { App } from './App'
import { AgentDemo } from './agent'
import { AgentBar, AgentPanel, ApprovalPreview } from './AgentPanel'

const native = vi.hoisted(() => ({
  active: false,
  registration: undefined as Promise<void> | undefined,
  event: (_event: { payload: unknown }) => {},
}))
vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/core')>()),
  isTauri: () => native.active,
  invoke: async () => false,
}))
vi.mock('@tauri-apps/api/event', () => ({
  emitTo: async () => {},
  listen: async (name: string, fn: typeof native.event) => {
    if (name === 'pebble://emergency-stop') {
      native.event = fn
      await native.registration
    }
    return () => {}
  },
}))
afterEach(() => {
  native.active = false
  native.registration = undefined
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const button = (name: string) => screen.getByRole('button', { name })
function openPreview() {
  localStorage.setItem('pebble.preferences', JSON.stringify({ ready: true }))
  render(<App />)
  fireEvent.click(button('Open Workspace'))
  fireEvent.click(button('Agent preview'))
}

it('shows a bounded one-use preview and untrusted evidence without sending anything', async () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  openPreview()
  await vi.waitFor(() => expect(button('Start local preview')).toBeEnabled())
  fireEvent.click(button('Start local preview'))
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
  openPreview()
  await vi.waitFor(() => expect(button('Start local preview')).toBeEnabled())
  fireEvent.click(button('Start local preview'))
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

it('blocks native previews until connected and stays closed on registration failure', async () => {
  native.active = true
  let fail!: () => void
  native.registration = new Promise<void>((_, reject) => {
    fail = () => reject(Error('IPC'))
  })
  openPreview()
  expect(button('Start local preview')).toBeDisabled()
  expect(screen.getByText(/Connecting to system tray/i)).toBeVisible()
  await act(async () => fail())
  expect(screen.getByText(/Tray notifications unavailable/i)).toHaveTextContent(
    /approvals blocked/i,
  )
  expect(button('Start local preview')).toBeDisabled()
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
})

it('fences a pending decision synchronously on listener loss', async () => {
  const agent = new AgentDemo(undefined, true)
  agent.start()
  expect(agent.snapshot()).toBeUndefined()
  agent.setListenerHealth('connected')
  agent.start()
  const request = agent.snapshot()!.request!
  const checking = agent.decide(request, 'approve')
  agent.setListenerHealth('unavailable')
  expect(agent.snapshot()?.job.state).toBe('stopping')
  await checking
  await agent.decide(request, 'approve')
  expect(agent.snapshot()?.request).toBeUndefined()
  expect(agent.snapshot()?.decision).toBeUndefined()
  expect(agent.canRun).toBe(false)
})

it('keeps browser demo Stop available with prototype and unknown labels', () => {
  const agent = new AgentDemo()
  agent.start()
  const run = agent.snapshot()!
  const keys = ['__proto__', 'constructor', 'toString', 'valueOf', 'unknown_key']
  const events = run.events.map((event, i) => ({
    ...event,
    display_key: keys[i] ?? event.display_key,
  }))
  render(
    <>
      <AgentBar agent={agent} run={run} notice="" launcher={false} />
      <AgentPanel agent={agent} run={{ ...run, events }} />
    </>,
  )
  expect(screen.getByText(/Browser-only offline demo/i)).toBeVisible()
  keys.forEach((key, i) => expect(screen.getByText(i + 1 + '. ' + key)).toBeVisible())
  expect(button('Approve')).toBeEnabled()
  expect(button('Stop / Kill')).toBeEnabled()
})
