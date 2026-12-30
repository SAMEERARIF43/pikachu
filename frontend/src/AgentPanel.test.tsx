import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { App } from './App'
import { AgentDemo } from './agent'
import { AgentBar, AgentPanel, ApprovalPreview, useAgent } from './AgentPanel'

const native = vi.hoisted(() => ({
  active: false,
  status: vi.fn<() => Promise<unknown>>(),
  ack: vi.fn<(args: unknown) => Promise<unknown>>(),
  registration: undefined as Promise<void> | undefined,
  event: (_event: { payload: unknown }) => {},
}))
vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/core')>()),
  isTauri: () => native.active,
  invoke: async (name: string, args: unknown) => {
    if (name === 'stop_status') return native.status()
    if (name === 'acknowledge_stop') return native.ack(args)
    return false
  },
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
beforeEach(() => {
  native.status.mockReset().mockResolvedValue(null)
  native.ack.mockReset().mockResolvedValue(true)
})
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
  expect(native.status).not.toHaveBeenCalled()
  expect(native.ack).not.toHaveBeenCalled()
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

function record(stop_generation: number, acknowledged = false) {
  return {
    origin: 'native_tray',
    requested_at_utc: '2026-08-01T10:00:00.000Z',
    stop_generation,
    acknowledged,
  }
}

function TrayPreview() {
  const preview = useAgent(() => {})
  return (
    <>
      <AgentBar {...preview} launcher={false} />
      <AgentPanel {...preview} />
    </>
  )
}

it('subscribes before reading the latch and blocks new previews until the read succeeds', async () => {
  native.active = true
  let register!: () => void
  native.registration = new Promise<void>((resolve) => {
    register = resolve
  })
  let finish!: (value: unknown) => void
  native.status.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve
    }),
  )
  render(<TrayPreview />)
  expect(native.status).not.toHaveBeenCalled()
  await act(async () => register())
  expect(native.status).toHaveBeenCalledOnce()
  expect(button('Start local preview')).toBeDisabled()
  expect(screen.getByText(/Connecting to system tray/)).toBeVisible()
  await act(async () => finish(null))
  expect(button('Start local preview')).toBeEnabled()
})

it.each([
  false,
  { ...record(1), origin: 'companion' },
  record(0),
  record(2.5),
  { ...record(1), requested_at_utc: 'yesterday' },
  { ...record(1), requested_at_utc: '+010000-01-01T00:00:00.000Z' },
  { ...record(1), acknowledged: 'false' },
  { ...record(1), extra: 'unexpected' },
])('fails closed on malformed stop status %#', async (invalid) => {
  native.active = true
  native.status.mockResolvedValueOnce(invalid)
  render(<TrayPreview />)
  expect(await screen.findByText(/Tray notifications unavailable/)).toBeVisible()
  expect(button('Start local preview')).toBeDisabled()
  expect(native.ack).not.toHaveBeenCalled()
})

it('recovers a missed stop without auto-acknowledging or accepting an older live event', async () => {
  native.active = true
  native.status.mockResolvedValueOnce(record(8)).mockResolvedValueOnce(record(8, true))
  render(<TrayPreview />)
  expect(await screen.findByText(/Missed tray stop/)).toBeVisible()
  act(() => native.event({ payload: record(7) }))
  expect(button('Start local preview')).toBeDisabled()
  expect(native.ack).not.toHaveBeenCalled()
  await act(async () => {
    fireEvent.click(button('Acknowledge stop 8'))
  })
  expect(native.ack).toHaveBeenCalledWith({ stop_generation: 8 })
  expect(native.ack).toHaveBeenCalledOnce()
  expect(native.status).toHaveBeenCalledTimes(2)
  expect(button('Start local preview')).toBeEnabled()
  act(() => native.event({ payload: record(8) }))
  expect(button('Start local preview')).toBeEnabled()
})

it('rejects a stale in-flight acknowledgement when a newer tray stop arrives', async () => {
  native.active = true
  native.status.mockResolvedValueOnce(record(3))
  let finish!: () => void
  native.ack.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () => resolve(true)
    }),
  )
  render(<TrayPreview />)
  fireEvent.click(await screen.findByRole('button', { name: 'Acknowledge stop 3' }))
  act(() => native.event({ payload: record(5) }))
  await act(async () => finish())
  expect(button('Acknowledge stop 5')).toBeEnabled()
  expect(button('Start local preview')).toBeDisabled()
  expect(native.ack).toHaveBeenCalledOnce()
})

it('checks for a missed newer stop before releasing the fence after acknowledgement', async () => {
  native.active = true
  native.status.mockResolvedValueOnce(record(3)).mockResolvedValueOnce(record(4))
  render(<TrayPreview />)
  fireEvent.click(await screen.findByRole('button', { name: 'Acknowledge stop 3' }))
  expect(await screen.findByRole('button', { name: 'Acknowledge stop 4' })).toBeEnabled()
  expect(button('Start local preview')).toBeDisabled()
})

it('keeps the fence through rejected acknowledgements and retries only the read', async () => {
  native.active = true
  native.status.mockResolvedValue(record(3))
  native.ack.mockRejectedValueOnce(Error('stale'))
  render(<TrayPreview />)
  fireEvent.click(await screen.findByRole('button', { name: 'Acknowledge stop 3' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Retry tray connection' }))
  expect(await screen.findByRole('button', { name: 'Acknowledge stop 3' })).toBeEnabled()
  expect(button('Start local preview')).toBeDisabled()
  expect(native.ack).toHaveBeenCalledOnce()
})

it('blocks decisions during reconnect and fences the active preview on IPC failure', async () => {
  native.active = true
  const { result } = renderHook(() => useAgent(() => {}))
  await act(async () => {})
  const { agent } = result.current
  act(() => agent.start())
  const request = agent.snapshot()!.request!
  let fail!: () => void
  native.status.mockReturnValueOnce(
    new Promise((_, reject) => {
      fail = () => reject(Error('IPC'))
    }),
  )
  fireEvent(window, new Event('online'))
  expect(agent.listenerHealth()).toBe('initializing')
  await act(async () => agent.decide(request, 'approve'))
  expect(agent.snapshot()?.decision).toBeUndefined()
  await act(async () => fail())
  expect(agent.listenerHealth()).toBe('unavailable')
  expect(agent.snapshot()?.job.state).toBe('stopping')
  expect(agent.snapshot()?.request).toBeUndefined()
})

it('halts immediately on a workspace signal and ignores an older outstanding read', async () => {
  native.active = true
  const halt = vi.fn()
  const { result } = renderHook(() => useAgent(halt))
  await act(async () => {})
  const { agent } = result.current
  act(() => agent.start())
  let finish!: (value: unknown) => void
  native.status
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    .mockResolvedValueOnce(record(7))
  fireEvent(window, new Event('focus'))
  act(() => native.event({ payload: 'check_status' }))
  expect(agent.snapshot()?.job.state).toBe('stopping')
  expect(agent.snapshot()?.pending?.origin).toBe('native_tray')
  expect(halt).toHaveBeenCalledOnce()
  await act(async () => finish(null))
  expect(agent.canRun).toBe(false)
  expect(result.current.notice).toMatch(/Stopped from system tray/)
})

it('keeps a signal received during registration fenced through empty status reads', async () => {
  native.active = true
  let register!: () => void
  native.registration = new Promise<void>((resolve) => {
    register = resolve
  })
  render(<TrayPreview />)
  act(() => native.event({ payload: 'check_status' }))
  await act(async () => register())
  expect(button('Start local preview')).toBeDisabled()
  await act(async () => {
    fireEvent(window, new Event('online'))
  })
  expect(button('Start local preview')).toBeDisabled()
  native.status.mockResolvedValueOnce(record(9))
  fireEvent(window, new Event('focus'))
  expect(await screen.findByRole('button', { name: 'Acknowledge stop 9' })).toBeEnabled()
})

it('does not release a missed stop on a conflicting acknowledged read without review', async () => {
  native.active = true
  native.status.mockResolvedValueOnce(record(9)).mockResolvedValueOnce(record(9, true))
  render(<TrayPreview />)
  await screen.findByRole('button', { name: 'Acknowledge stop 9' })
  await act(async () => {
    fireEvent(window, new Event('online'))
  })
  expect(button('Start local preview')).toBeDisabled()
  expect(native.ack).not.toHaveBeenCalled()
})

it('keeps the new stop latched when a workspace signal interrupts an acknowledgement', async () => {
  native.active = true
  native.status.mockResolvedValueOnce(record(2)).mockResolvedValueOnce(record(6))
  let finish!: () => void
  native.ack.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () => resolve(true)
    }),
  )
  render(<TrayPreview />)
  fireEvent.click(await screen.findByRole('button', { name: 'Acknowledge stop 2' }))
  act(() => native.event({ payload: 'check_status' }))
  await act(async () => finish())
  expect(button('Acknowledge stop 6')).toBeEnabled()
  expect(button('Start local preview')).toBeDisabled()
  expect(native.ack).toHaveBeenCalledOnce()
})

it.each(['manual', 'online'])('reconciles a timed-out acknowledgement via %s without resending', async (how) => {
  native.active = true
  native.status.mockResolvedValueOnce(record(12)).mockResolvedValueOnce(record(12, true))
  let finish!: (ok: boolean) => void
  native.ack.mockReturnValueOnce(new Promise<boolean>((resolve) => { finish = resolve }))
  render(<TrayPreview />)
  const ack = await screen.findByRole('button', { name: 'Acknowledge stop 12' })
  vi.useFakeTimers()
  try {
    fireEvent.click(ack)
    expect(button('Start local preview')).toBeDisabled()
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(screen.getByText(/timed out/i)).toHaveTextContent(/approvals blocked/i)
    expect(button('Retry tray connection')).toBeEnabled()
    expect(button('Start local preview')).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(native.status).toHaveBeenCalledOnce()
    if (how === 'manual') {
      await act(async () => finish(true))
      expect(native.status).toHaveBeenCalledOnce()
      expect(button('Start local preview')).toBeDisabled()
      await act(async () => { fireEvent.click(button('Retry tray connection')) })
    } else {
      await act(async () => { fireEvent(window, new Event('online')) })
      await act(async () => finish(false))
    }
    expect(button('Start local preview')).toBeEnabled()
    expect(native.status).toHaveBeenCalledTimes(2)
    expect(native.ack).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
})
