import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ActivityPanel } from './ActivityPanel'
import { ActivityClient } from './activity'
import { AgentDemo } from './agent'
import { App } from './App'
import { invoke } from '@tauri-apps/api/core'

vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/core')>()),
  isTauri: () => true,
  invoke: vi.fn(async () => true),
}))
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {}, emitTo: async () => {} }))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})
const readyTray = () => 0
const connection = { base: 'http://127.0.0.1:8000', token: 'fixture', scope: 'test' }
const settings = {
  enabled: true, paused: false, labels: false, generation: 'a'.repeat(32),
  kill_switch: false, preserves_pause_on_delete: true,
}
function serve(change: (request: RequestInit) => Promise<Response>, initial = settings) {
  const api = vi.fn(async (url: string, request: RequestInit) => {
    if (url.endsWith('/voice/mute')) return Response.json({ state: 'muted', available: true })
    if (url.endsWith('/voice')) return Response.json({ state: 'off', available: true })
    if (request.method !== 'GET') return change(request)
    if (url.endsWith('/intervals'))
      return Response.json([
        { kind: 'editor', start: Math.floor(Date.now() / 1000) - 120, label: 'Pebble' },
      ])
    if (url.endsWith('/recaps'))
      return Response.json([
        { day: '2026-01-01', active_minutes: 5, afk_minutes: 1, suggestion: 'Take breaks' },
      ])
    return Response.json(initial)
  })
  vi.stubGlobal('fetch', api)
  render(<ActivityPanel watcherPermit={readyTray} connection={connection} />)
  return api
}

it('mounts tracking separately in the workspace and compact launcher without requiring the API', () => {
  localStorage.setItem('pebble.preferences', JSON.stringify({ ready: true }))
  render(<App />)
  fireEvent.click(screen.getByRole('button', { name: 'Daily activity' }))
  expect(screen.getByText(/Activity unavailable/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Open launcher' }))
  fireEvent.click(screen.getByRole('button', { name: 'Tracking controls' }))
  expect(screen.getByText(/Activity unavailable/)).toBeVisible()
})

it('loads authenticated intervals and recaps and requires confirmation before hard deletion', async () => {
  const change = vi.fn(async () => new Response(null, { status: 204 }))
  const api = serve(change)
  expect(await screen.findByText(/Take breaks/)).toBeVisible()
  fireEvent.click(screen.getByText(/Recorded minutes/))
  expect(screen.getByText(/editor.*Pebble/)).toBeVisible()
  for (const path of ['', '/intervals', '/recaps'])
    expect(api).toHaveBeenCalledWith(
      connection.base + '/v1/activity' + path,
      expect.objectContaining({
        headers: { Authorization: 'Bearer fixture' },
        redirect: 'error',
        method: 'GET',
      }),
    )
  fireEvent.click(screen.getByText('Delete activity history'))
  expect(change).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Confirm deletion'))
  await waitFor(() =>
    expect(change).toHaveBeenCalledWith(expect.objectContaining({ method: 'DELETE' })),
  )
  await waitFor(() => expect(screen.queryByText(/Take breaks/)).toBeNull())
})

it('suspends first, blocks duplicate pauses and stays suspended through failure until confirmed', async () => {
  let reject!: () => void
  const change = vi
    .fn(async (request: RequestInit) => {
      expect(invoke).toHaveBeenLastCalledWith('watch_control', { generation: null, labels: false })
      expect(JSON.parse(String(request.body))).toEqual({
        paused: true,
        generation: settings.generation,
      })
      return Response.json({ ...settings, paused: true, generation: 'b'.repeat(32) })
    })
    .mockImplementationOnce(
      () =>
        new Promise<Response>((_, fail) => {
          reject = () => fail(Error())
        }),
    )
  serve(change)
  const button = await screen.findByRole('button', { name: 'Privacy Pause' })
  fireEvent.click(button)
  fireEvent.click(button)
  expect(screen.getByText(/Pause pending confirmation/)).toBeVisible()
  await waitFor(() => expect(change).toHaveBeenCalledTimes(1))
  reject()
  fireEvent.click(await screen.findByText('Retry pause'))
  expect(await screen.findByText('Resume tracking')).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Allowed apps'), { target: { value: 'paint' } })
  expect(screen.getByText('Resume tracking')).toBeEnabled()
  expect(change).toHaveBeenCalledTimes(2)
  expect(invoke).not.toHaveBeenCalledWith('watch_sample', expect.anything())
})

it('discards a native minute returned after local suspension and checks the revision before posting', async () => {
  const api = new ActivityClient(connection)
  const fetcher = vi.fn(async (_url: string, req: RequestInit) =>
    Response.json(req.method === 'POST' ? { recorded: true } : settings),
  )
  vi.stubGlobal('fetch', fetcher)
  const controller = new AbortController()
  const result = [settings.generation, 120, false, 'editor', 'Pebble']
  vi.mocked(invoke).mockImplementationOnce(async () => {
    controller.abort()
    return result
  })
  await expect(api.sample(settings.generation, controller.signal)).rejects.toThrow()
  vi.mocked(invoke).mockResolvedValueOnce(['stale', 120, false, 'editor', null])
  await api.sample(settings.generation, new AbortController().signal)
  expect(fetcher).toHaveBeenCalledTimes(2)
  vi.mocked(invoke).mockResolvedValueOnce(result)
  await api.sample(settings.generation, new AbortController().signal)
  expect(fetcher).toHaveBeenLastCalledWith(
    connection.base + '/v1/activity/intervals',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        generation: settings.generation,
        start: 120,
        afk: false,
        context: 'editor',
        private: false,
        banking: false,
        password_manager: false,
        drm: false,
      }),
    }),
  )
})

it.each([
  { paused: true },
  { enabled: false },
  { labels: false },
  { generation: 'b'.repeat(32) },
  { kill_switch: true },
  { kill_switch: undefined },
])('drops a labeled minute if consent or policy changes during native sampling: %o', async (change) => {
  const before = { ...settings, labels: true }
  const after = { ...before, ...change }
  let current: unknown = before
  const fetcher = vi.fn(async (_url: string, request: RequestInit) =>
    Response.json(request.method === 'GET' ? current : { recorded: true }),
  )
  vi.stubGlobal('fetch', fetcher)
  vi.mocked(invoke).mockImplementationOnce(async () => {
    current = after
    return [settings.generation, 120, false, 'editor', 'Northwind']
  })

  const result = await new ActivityClient(connection).sample(settings.generation, new AbortController().signal)
  expect(fetcher.mock.calls.map(([, request]) => request.method)).toEqual(['GET', 'GET'])
  expect(result).toMatchObject({
    blocked: true,
    state: { paused: after.paused, enabled: after.enabled, labels: after.labels, generation: after.generation },
  })
})

it('does not read the watcher or post when Privacy Pause is already active with labels on', async () => {
  const fetcher = vi.fn(async () => Response.json({ ...settings, labels: true, paused: true }))
  vi.stubGlobal('fetch', fetcher)
  const result = await new ActivityClient(connection).sample(settings.generation, new AbortController().signal)
  expect(result).toMatchObject({ blocked: true, state: { paused: true } })
  expect(invoke).not.toHaveBeenCalled()
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it('discards the minute if local pause aborts the final consent read', async () => {
  const controller = new AbortController()
  const enabled = { ...settings, labels: true }
  const fetcher = vi.fn(async (_url: string, request: RequestInit) => {
    controller.abort()
    return Response.json(request.method === 'GET' ? enabled : { recorded: true })
  }).mockResolvedValueOnce(Response.json(enabled))
  vi.stubGlobal('fetch', fetcher)
  vi.mocked(invoke).mockResolvedValueOnce([settings.generation, 120, false, 'editor', 'Pebble'])
  await expect(new ActivityClient(connection).sample(settings.generation, controller.signal))
    .rejects.toMatchObject({ name: 'AbortError' })
  expect(fetcher.mock.calls.map(([, request]) => request.method)).toEqual(['GET', 'GET'])
})

it('skips consent recheck and submission for a minute withheld by the native privacy filter', async () => {
  const fetcher = vi.fn(async () => Response.json({ ...settings, labels: true }))
  vi.stubGlobal('fetch', fetcher)
  vi.mocked(invoke).mockResolvedValueOnce(null)
  await new ActivityClient(connection).sample(settings.generation, new AbortController().signal)
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(fetcher).toHaveBeenCalledWith(connection.base + '/v1/activity', expect.objectContaining({ method: 'GET' }))
})

it('drops a completed minute if the final policy check is unavailable', async () => {
  const fetcher = vi.fn(async (_url: string, _request: RequestInit) => new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ ...settings, labels: true }))
  vi.stubGlobal('fetch', fetcher)
  vi.mocked(invoke).mockResolvedValueOnce([settings.generation, 120, false, 'editor', 'Pebble'])
  await expect(new ActivityClient(connection).sample(settings.generation, new AbortController().signal))
    .rejects.toThrow()
  expect(fetcher.mock.calls.map(([, request]) => request.method)).toEqual(['GET', 'GET'])
})

it('only includes a project during opt-in and never backfills earlier minutes', async () => {
  let state = settings
  const writes: unknown[] = []
  vi.stubGlobal('fetch', async (_url: string, request: RequestInit) => {
    if (request.method === 'GET') return Response.json(state)
    writes.push(JSON.parse(String(request.body)))
    return Response.json({ recorded: true })
  })
  const client = new ActivityClient(connection)
  for (const [i, labels] of [false, true, false].entries()) {
    state = { ...settings, labels, generation: String(i + 1).repeat(32) }
    vi.mocked(invoke).mockResolvedValueOnce([state.generation, 120 + i * 60, false, 'editor', 'Northwind'])
    await expect(client.sample(state.generation, new AbortController().signal)).resolves.toBe('recorded')
  }
  expect(writes).toHaveLength(3)
  expect(writes[0]).not.toHaveProperty('project')
  expect(writes[1]).toMatchObject({ start: 180, project: 'Northwind' })
  expect(writes[2]).not.toHaveProperty('project')
})

it.each(['editor', 'browser'])('omits %s labels from AFK minutes even with separate consent', async (context) => {
  const fetcher = vi.fn(async (_url: string, request: RequestInit) =>
    Response.json(request.method === 'GET' ? { ...settings, labels: true } : { recorded: true }),
  )
  vi.stubGlobal('fetch', fetcher)
  const label = context === 'editor' ? 'Northwind' : 'github.com'
  vi.mocked(invoke).mockResolvedValueOnce([settings.generation, 120, true, context, label])
  await expect(new ActivityClient(connection).sample(settings.generation, new AbortController().signal))
    .resolves.toBe('recorded')
  const writes = fetcher.mock.calls.filter(([, request]) => request.method === 'POST')
  expect(writes).toHaveLength(1)
  expect(JSON.parse(String(writes[0]![1].body))).toEqual({
    generation: settings.generation, start: 120, afk: true, context,
    private: false, banking: false, password_manager: false, drm: false,
  })
})

it.each(['private', 'banking', 'password_manager', 'drm', 'mixed', 'unknown'])(
  'refuses a malformed native observation with context %s even when labels are enabled',
  async (context) => {
    const fetcher = vi.fn(async () => Response.json({ ...settings, labels: true }))
    vi.stubGlobal('fetch', fetcher)
    vi.mocked(invoke).mockResolvedValueOnce([settings.generation, 120, false, context, null])
    await expect(new ActivityClient(connection).sample(settings.generation, new AbortController().signal))
      .rejects.toThrow('Unsafe observation')
    expect(fetcher).toHaveBeenCalledTimes(1)
  },
)

it('binds the native watcher to acknowledged opt-in and a separately selected project', async () => {
  let current = settings
  const api = vi.fn(async (url: string, request: RequestInit) => {
    if (!url.endsWith('/activity')) return Response.json([])
    if (request.method === 'PATCH') {
      const patch = JSON.parse(String(request.body))
      current = { ...current, ...patch, generation: crypto.randomUUID().replaceAll('-', '') }
    }
    return Response.json(current)
  })
  vi.stubGlobal('fetch', api)
  vi.mocked(invoke).mockImplementation(async (command) =>
    command === 'watch_control' ? true : null,
  )
  render(<ActivityPanel watcherPermit={readyTray} connection={connection} />)
  expect(await screen.findByText('Start local watcher')).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Allowed apps'), { target: { value: 'notepad' } })
  fireEvent.click(screen.getByText('Start local watcher'))
  await screen.findByText(/Watcher on/)
  fireEvent.click(screen.getByRole('checkbox'))
  const select = await screen.findByLabelText('Editor project')
  fireEvent.change(select, { target: { value: 'Northwind' } })
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('watch_control', {
      generation: current.generation,
      labels: true,
      project: 'Northwind',
      apps: 'notepad',
    }),
  )
})

it('rejects an unexpected native label before any interval leaves the workspace', async () => {
  const api = new ActivityClient(connection)
  const fetcher = vi.fn(async () => Response.json({ ...settings, labels: true }))
  vi.stubGlobal('fetch', fetcher)
  vi.mocked(invoke).mockResolvedValueOnce([settings.generation, 120, false, 'editor', 'untrusted'])
  await expect(api.sample(settings.generation, new AbortController().signal)).rejects.toThrow()
  expect(fetcher).toHaveBeenCalledTimes(1)
})

async function startWatcher(ack: unknown, retained: string | null = null) {
  let current = { ...settings }
  const fetcher = vi.fn(async (url: string, req: RequestInit) => {
    if (req.method === 'PATCH') current = { ...settings, generation: 'b'.repeat(32) }
    if (req.method === 'POST') {
      if (typeof ack === 'number') {
        current = { ...settings, paused: true, generation: 'c'.repeat(32) }
        return Response.json({}, { status: ack })
      }
      return Response.json(ack)
    }
    if (url.endsWith('/intervals') && retained)
      return Response.json([{ start: 120, kind: retained, label: null }])
    if (url.endsWith('/voice')) return Response.json({ state: 'off', available: false })
    return Response.json(url.endsWith('/activity') ? current : [])
  })
  vi.stubGlobal('fetch', fetcher)
  vi.mocked(invoke).mockImplementation(async (command) =>
    command === 'watch_sample' ? [current.generation, 120, false, 'editor', null] : true,
  )
  render(<ActivityPanel watcherPermit={readyTray} connection={connection} />)
  fireEvent.change(await screen.findByLabelText('Allowed apps'), { target: { value: 'paint' } })
  fireEvent.click(screen.getByText('Start local watcher'))
  return fetcher
}

it('suspends on a rejected interval with a mismatched retained minute and never reposts', async () => {
  const fetcher = await startWatcher({ recorded: false }, 'afk')
  await screen.findByText(/Interval rejected/)
  expect(screen.queryByText(/Watcher on/)).toBeNull()
  expect(invoke).toHaveBeenLastCalledWith('watch_control', { generation: null, labels: false })
  expect(fetcher.mock.calls.filter(([, req]) => req.method === 'POST')).toHaveLength(1)
})

it('keeps watching for an exact confirmed duplicate', async () => {
  await startWatcher({ recorded: false }, 'editor')
  await screen.findByText(/Watcher on · interval already recorded/)
})

it('stops on a malformed acknowledgement', async () => {
  await startWatcher({ recorded: 'true' })
  await screen.findByText(/Interval unconfirmed/)
  expect(invoke).toHaveBeenLastCalledWith('watch_control', { generation: null, labels: false })
})

it.each([403, 503])('refreshes consent after HTTP %i without sampling again', async (code) => {
  await startWatcher(code)
  await screen.findByText(/Activity request rejected/)
  await screen.findByText('Resume tracking')
  expect(invoke).toHaveBeenLastCalledWith('watch_control', { generation: null, labels: false })
})

it.each([{ capture_allowed: false }, { kill_switch: true }, { kill_switch: undefined }, { capture_disabled: true }])(
  'checks effective policy before polling native capture %o', async (flag) => {
    const fetcher = vi.fn(async () => Response.json({ ...settings, ...flag }))
    vi.stubGlobal('fetch', fetcher)
    await expect(new ActivityClient(connection).sample(settings.generation, new AbortController().signal))
      .resolves.toMatchObject({ blocked: true })
    expect(invoke).not.toHaveBeenCalledWith('watch_sample', expect.anything())
    expect(fetcher).toHaveBeenCalledTimes(1)
  },
)

it('blocks deletion on legacy servers that could clear a concurrent pause', async () => {
  let paused = false
  const fetcher = vi.fn(async (url: string, _req: RequestInit) =>
    Response.json(url.endsWith('/activity') ? { ...settings, paused, preserves_pause_on_delete: undefined } : []),
  )
  vi.stubGlobal('fetch', fetcher)
  render(<ActivityPanel watcherPermit={readyTray} connection={connection} />)
  fireEvent.click(await screen.findByText('Delete activity history'))
  paused = true
  fireEvent.click(screen.getByText('Confirm deletion'))
  await screen.findByText(/Deletion blocked/)
  expect(fetcher.mock.calls.every(([, req]) => req.method === 'GET')).toBe(true)
})

it('allows confirmed deletion without resuming a paused workspace', async () => {
  let current = { ...settings, paused: true }
  const fetcher = vi.fn(async (url: string, req: RequestInit) => {
    if (req.method === 'DELETE') {
      current = { ...current, enabled: false, generation: 'd'.repeat(32) }
      return new Response(null, { status: 204 })
    }
    return Response.json(url.endsWith('/activity') ? current : [])
  })
  vi.stubGlobal('fetch', fetcher)
  render(<ActivityPanel watcherPermit={readyTray} connection={connection} />)
  fireEvent.click(await screen.findByText('Delete activity history'))
  fireEvent.click(screen.getByText('Confirm deletion'))
  await screen.findByText('End Privacy Pause')
  expect(fetcher.mock.calls.filter(([, req]) => req.method !== 'GET').map(([, req]) => req.method))
    .toEqual(['DELETE'])
})

it('requests server pause even if the native reset fails', async () => {
  const patch = vi.fn(async () =>
    Response.json({ ...settings, paused: true, generation: 'c'.repeat(32) }),
  )
  serve(patch)
  vi.mocked(invoke).mockRejectedValueOnce(Error('IPC unavailable'))
  fireEvent.click(await screen.findByText('Privacy Pause'))
  await screen.findByText('Retry pause')
  expect(patch).toHaveBeenCalledTimes(1)
  expect(screen.queryByText('Privacy Pause confirmed')).toBeNull()
})

function voiceFixture(available = true) {
  let state = 'off'
  const onSignal = vi.fn()
  const onMicRisk = vi.fn()
  const fetcher = vi.fn(async (url: string, req: RequestInit) => {
    if (url.endsWith('/voice/enable')) state = 'listening'
    if (url.endsWith('/voice/mute')) state = 'muted'
    if (url.includes('/voice')) return Response.json({ state, available })
    if (url.endsWith('/activity')) return Response.json(
      req.method === 'PATCH' ? { ...settings, paused: true, generation: 'd'.repeat(32) } : settings,
    )
    if (url.endsWith('/api/activity/12h-summary')) return Response.json({
      window_hours: 12, total_active_seconds: 120, total_idle_seconds: 60,
      category_usage: [{ category: 'editor', seconds: 120 }],
    })
    return Response.json([])
  })
  vi.stubGlobal('fetch', fetcher)
  render(<ActivityPanel watcherPermit={readyTray} connection={connection} onSignal={onSignal} onMicRisk={onMicRisk} compact />)
  return { fetcher, onSignal, onMicRisk, process: () => { state = 'processing' } }
}

it('shows confirmed listening and processing, then mutes without sending audio', async () => {
  const { fetcher, onSignal, onMicRisk, process } = voiceFixture()
  await screen.findByText('Voice off')
  expect(fetcher.mock.calls.every(([, req]) => req.method === 'GET')).toBe(true)
  fireEvent.click(await screen.findByText('Enable voice'))
  await screen.findByText('Listening')
  await waitFor(() => {
    expect(onSignal).toHaveBeenCalledWith('listening')
    expect(onMicRisk).toHaveBeenLastCalledWith(true)
  })
  process()
  await screen.findByText('Processing', {}, { timeout: 3000 })
  await waitFor(() => expect(onSignal).toHaveBeenCalledWith('thinking'))
  fireEvent.click(screen.getByText('Mute Microphone'))
  expect(fetcher).toHaveBeenCalledWith(
    connection.base + '/v1/voice/mute', expect.objectContaining({ method: 'POST' }),
  )
  expect(fetcher.mock.calls.at(-1)?.[1]).not.toHaveProperty('body')
  await screen.findByText('Microphone muted')
  await waitFor(() => expect(onMicRisk).toHaveBeenLastCalledWith(false))
})

it('mutes immediately with Privacy Pause and presents typed category summaries', async () => {
  const { fetcher, onSignal } = voiceFixture()
  await screen.findByText(/editor 2 min/)
  fireEvent.click(await screen.findByText('Enable voice'))
  await screen.findByText('Listening')
  fireEvent.click(screen.getByText('Privacy Pause'))
  expect(fetcher.mock.calls.some(([url]) => url.endsWith('/voice/mute'))).toBe(true)
  await screen.findByText('Privacy Pause confirmed')
  expect(onSignal).toHaveBeenCalledWith('tracking-paused')
  expect(screen.queryByText('Enable voice')).toBeNull()
})

it('hides voice enablement under the operator switch even when models are available', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/voice')) return Response.json({ state: 'off', available: true })
    return Response.json(url.endsWith('/activity') ? { ...settings, kill_switch: true } : [])
  }))
  render(<ActivityPanel watcherPermit={readyTray} connection={connection} />)
  await screen.findByText('Voice off')
  await screen.findByText('Delete activity history')
  expect(screen.queryByText('Enable voice')).toBeNull()
})

it('does not enable voice when local models are unavailable', async () => {
  voiceFixture(false)
  await screen.findByText(/Offline voice models unavailable/)
  expect(screen.queryByText('Enable voice')).toBeNull()
})

it('keeps mute visible after a failed stop without claiming Privacy Pause', async () => {
  let muted = false
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/voice/mute')) muted = true
    if (url.includes('/voice'))
      return Response.json({ available: true, state: muted ? 'stop_unconfirmed' : 'processing' })
    return Response.json(url.endsWith('/activity') ? { ...settings, paused: true } : [])
  }))
  const { rerender } = render(<ActivityPanel watcherPermit={readyTray} connection={connection} />)
  await screen.findByText('Processing')
  expect(screen.queryByText('Privacy Pause confirmed')).toBeNull()
  fireEvent.click(screen.getByText('Mute Microphone'))
  await screen.findByText(/Mute unconfirmed/)
  rerender(<ActivityPanel watcherPermit={readyTray} connection={connection} visible={false} />)
  expect(screen.getByText('Mute Microphone')).toBeEnabled()
  expect(screen.queryByText('Privacy Pause confirmed')).toBeNull()
})

it('lets mute preempt startup and ignores a late listening response', async () => {
  let finish!: (response: Response) => void
  const startup = new Promise<Response>((resolve) => { finish = resolve })
  const fetcher = vi.fn(async (url: string) => {
    if (url.endsWith('/voice/enable')) return startup
    if (url.endsWith('/voice/mute')) return Response.json({ state: 'muted', available: true })
    if (url.endsWith('/voice')) return Response.json({ state: 'off', available: true })
    return Response.json(url.endsWith('/activity') ? settings : [])
  })
  vi.stubGlobal('fetch', fetcher)
  const onSignal = vi.fn()
  const { rerender } = render(<ActivityPanel watcherPermit={readyTray} connection={connection} visible={false} />)
  expect(fetcher).not.toHaveBeenCalled()
  rerender(<ActivityPanel watcherPermit={readyTray} connection={connection} onSignal={onSignal} />)
  fireEvent.click(await screen.findByText('Enable voice'))
  fireEvent.click(screen.getByText('Mute Microphone'))
  await screen.findByText('Microphone muted')
  finish(Response.json({ state: 'listening', available: true }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(onSignal).not.toHaveBeenCalledWith('listening')
  expect(screen.getByText('Microphone muted')).toBeVisible()
})

it('keeps compact pause available after confirmation and does not poll on open', async () => {
  const fetcher = vi.fn(async (url: string, req: RequestInit) => {
    if (url.endsWith('/voice/mute')) return Response.json({ state: 'muted', available: true })
    if (req.method === 'PATCH') return Response.json({
      ...settings, paused: true, generation: 'e'.repeat(32),
    })
    return Response.json([])
  })
  vi.stubGlobal('fetch', fetcher)
  render(<ActivityPanel watcherPermit={readyTray} connection={connection} visible={false} compact />)
  expect(fetcher).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Privacy Pause' }))
  expect(fetcher.mock.calls.some(([url]) => url.endsWith('/voice/mute'))).toBe(true)
  await screen.findByText(/Last confirmed · Activity paused/)
  expect(screen.getByRole('button', { name: 'Privacy Pause' })).toBeEnabled()
})

it.each([
  { kill_switch: true },
  { kill_switch: undefined },
  { kill_switch: 'false' },
  { capture_disabled: true },
])('blocks both watcher and voice on untrusted policy %o', async (policy) => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/voice')) return Response.json({ state: 'off', available: true })
    return Response.json(url.endsWith('/activity') ? { ...settings, ...policy } : [])
  }))
  render(<ActivityPanel watcherPermit={readyTray} connection={connection} />)
  await screen.findByText('Voice off')
  fireEvent.change(await screen.findByLabelText('Allowed apps'), { target: { value: 'paint' } })
  expect(screen.getByText('Start local watcher')).toBeDisabled()
  expect(screen.queryByText('Enable voice')).toBeNull()
  expect(screen.getByText('Privacy Pause')).toBeEnabled()
  expect(invoke).not.toHaveBeenCalledWith('watch_sample', expect.anything())
})

it.each(['blocked', 'unavailable'])('revokes previous consent and mutes on %s policy refresh', async (mode) => {
  const { fetcher } = voiceFixture()
  fireEvent.change(await screen.findByLabelText('Allowed apps'), { target: { value: 'paint' } })
  expect(screen.getByText('Start local watcher')).toBeEnabled()
  fireEvent.click(await screen.findByText('Enable voice'))
  await screen.findByText('Listening')
  fetcher.mockImplementationOnce(async () => mode === 'blocked'
    ? Response.json({ ...settings, kill_switch: true })
    : new Response(null, { status: 503 }))
  fireEvent.click(screen.getByText('Refresh activity'))
  await screen.findByText(mode === 'blocked' ? /Capture disabled/ : /Activity unavailable/)
  if (mode === 'blocked') expect(screen.getByText('Start local watcher')).toBeDisabled()
  else expect(screen.queryByText('Start local watcher')).toBeNull()
  await screen.findByText('Microphone muted')
  expect(screen.queryByText('Enable voice')).toBeNull()
  expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/voice/mute'))).toHaveLength(1)
})

it('keeps confirmed voice policy when only activity history is unavailable', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/voice')) return Response.json({ state: 'off', available: true })
    if (url.endsWith('/activity')) return Response.json(settings)
    return new Response(null, { status: 503 })
  }))
  render(<ActivityPanel watcherPermit={readyTray} connection={connection} />)
  await screen.findByText(/History unavailable/)
  expect(screen.getByText('Enable voice')).toBeEnabled()
})

it('discards a pre-stop watcher start even when consent returns after tray acknowledgement', async () => {
  let complete!: (response: Response) => void
  const consent = vi.fn(() => new Promise<Response>((resolve) => { complete = resolve }))
  serve(consent)
  await screen.findByText(/Take breaks/)
  fireEvent.change(screen.getByLabelText('Allowed apps'), { target: { value: 'notepad' } })
  fireEvent.click(screen.getByText('Start local watcher'))
  await waitFor(() => expect(consent).toHaveBeenCalledOnce())
  fireEvent(window, new Event('pebble:tray-halt'))
  const generation = 'b'.repeat(32)
  complete(Response.json({ ...settings, generation }))
  await waitFor(() => expect(screen.queryByText(/Waiting for confirmation/)).toBeNull())
  expect(invoke).not.toHaveBeenCalledWith('watch_control', expect.objectContaining({ generation }))
  expect(invoke).not.toHaveBeenCalledWith('watch_sample', expect.anything())
  expect(screen.getByText('Local capture off')).toBeVisible()
})

it('requires a fresh start after tray reconciliation even if earlier consent arrives late', async () => {
  const tray = new AgentDemo(undefined, true)
  let current = settings
  let finish!: () => void
  const delayed = new Promise<void>((resolve) => { finish = resolve })
  const patch = vi.fn(async () => {
    await delayed
    current = { ...settings, generation: crypto.randomUUID().replaceAll('-', '') }
    return Response.json(current)
  })
  vi.stubGlobal('fetch', vi.fn(async (url: string, req: RequestInit) => {
    if (url.endsWith('/voice')) return Response.json({ state: 'listening', available: true })
    if (req.method === 'PATCH') return patch()
    return Response.json(url.endsWith('/activity') ? current : [])
  }))
  vi.mocked(invoke).mockImplementation(async (name) => name === 'watch_control' ? true : null)
  const panel = () => <ActivityPanel watcherPermit={tray.watcherPermit} connection={connection} />
  const ui = render(panel())
  fireEvent.change(await screen.findByLabelText('Allowed apps'), { target: { value: 'paint' } })
  const start = () => screen.getByText('Start local watcher')
  expect(start()).toBeDisabled()
  tray.setListenerHealth('unavailable')
  ui.rerender(panel())
  expect(start()).toBeDisabled()
  tray.setListenerHealth('connected')
  ui.rerender(panel())
  fireEvent.click(start())
  await waitFor(() => expect(patch).toHaveBeenCalledOnce())
  tray.setListenerHealth('connected', true)
  fireEvent(window, new Event('pebble:tray-halt'))
  ui.rerender(panel())
  expect(start()).toBeDisabled()
  for (const name of ['Privacy Pause', 'Mute Microphone', 'Disable tracking'])
    expect(screen.getByText(name)).toBeEnabled()
  tray.setListenerHealth('connected', false)
  ui.rerender(panel())
  await act(async () => finish())
  await waitFor(() => expect(start()).toBeEnabled())
  expect(invoke).not.toHaveBeenCalledWith('watch_sample', expect.anything())
  expect(invoke).not.toHaveBeenCalledWith('watch_control', expect.objectContaining({ generation: current.generation }))

  // A click while latched must not even start a new consent request.
  tray.setListenerHealth('connected', true)
  ui.rerender(panel())
  expect(start()).toBeDisabled()
  fireEvent.click(start())
  expect(patch).toHaveBeenCalledOnce()
  tray.setListenerHealth('connected', false)
  ui.rerender(panel())
  expect(start()).toBeEnabled()
  fireEvent.click(start())
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('watch_sample', { generation: current.generation }))
  expect(patch).toHaveBeenCalledTimes(2)
})

it.each(['disable', 'revoke labels'])('persists %s when a tray stop interrupts suspension', async (action) => {
  const current = { ...settings, labels: true }
  const changes = action === 'disable' ? { enabled: false, labels: false } : { labels: false }
  const patch = vi.fn(async (request: RequestInit) => {
    expect(JSON.parse(String(request.body))).toEqual({ ...changes, generation: current.generation })
    return Response.json({ ...current, ...changes, generation: 'b'.repeat(32) })
  })
  vi.stubGlobal('fetch', vi.fn(async (url: string, req: RequestInit) => {
    if (url.endsWith('/voice')) return Response.json({ state: 'off', available: true })
    if (req.method === 'PATCH') return patch(req)
    return Response.json(url.endsWith('/activity') ? current : [])
  }))
  let finish!: (value: boolean) => void
  vi.mocked(invoke).mockReturnValueOnce(new Promise<boolean>((resolve) => { finish = resolve }))
  render(<ActivityPanel watcherPermit={readyTray} connection={connection} />)
  await screen.findByText('Disable tracking')
  const button = action === 'disable' ? screen.getByText('Disable tracking') : screen.getByRole('checkbox')
  expect(button).toBeEnabled()
  fireEvent.click(button)
  expect(invoke).toHaveBeenCalledWith('watch_control', { generation: null, labels: false })
  fireEvent(window, new Event('pebble:tray-halt'))
  await act(async () => finish(true))
  await waitFor(() => expect(patch).toHaveBeenCalledOnce())
  expect(screen.getByRole('checkbox')).not.toBeChecked()
  expect(invoke).not.toHaveBeenCalledWith('watch_sample', expect.anything())
  expect(invoke).not.toHaveBeenCalledWith('watch_control', expect.objectContaining({ generation: 'b'.repeat(32) }))
})

it('does not carry consent across a failed and recovered tray check', async () => {
  const tray = new AgentDemo(undefined, true)
  tray.setListenerHealth('connected')
  let finish!: (response: Response) => void
  const patch = vi.fn(() => new Promise<Response>((resolve) => { finish = resolve }))
  vi.stubGlobal('fetch', vi.fn(async (url: string, req: RequestInit) => {
    if (req.method === 'PATCH') return patch()
    if (url.endsWith('/voice')) return Response.json({ state: 'off', available: true })
    return Response.json(url.endsWith('/activity') ? settings : [])
  }))
  render(<ActivityPanel watcherPermit={tray.watcherPermit} connection={connection} />)
  fireEvent.change(await screen.findByLabelText('Allowed apps'), { target: { value: 'notepad' } })
  fireEvent.click(screen.getByText('Start local watcher'))
  await waitFor(() => expect(patch).toHaveBeenCalledOnce())
  tray.setListenerHealth('unavailable')
  tray.setListenerHealth('connected')
  const generation = 'c'.repeat(32)
  await act(async () => finish(Response.json({ ...settings, generation })))
  expect(invoke).not.toHaveBeenCalledWith('watch_control', expect.objectContaining({ generation }))
  expect(screen.getByText('Start local watcher')).toBeEnabled()
})

it('allows Privacy Pause to preempt a pending opt-in without reviving it on a late reply', async () => {
  let finish!: (response: Response) => void
  const change = vi.fn(async () => Response.json({
    ...settings, paused: true, generation: 'c'.repeat(32),
  })).mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve }))
  const api = serve(change)
  await screen.findByText(/Take breaks/)
  fireEvent.change(screen.getByLabelText('Allowed apps'), { target: { value: 'paint' } })
  fireEvent.click(screen.getByText('Start local watcher'))
  await waitFor(() => expect(change).toHaveBeenCalledOnce())
  fireEvent(window, new Event('pebble:tray-halt'))
  fireEvent.click(screen.getByText('Privacy Pause'))
  expect(await screen.findByText('Privacy Pause confirmed')).toBeVisible()
  expect(change).toHaveBeenCalledTimes(2)
  expect(api.mock.calls.some(([url]) => url.endsWith('/voice/mute'))).toBe(true)
  await act(async () => finish(Response.json({ ...settings, generation: 'b'.repeat(32) })))
  expect(screen.getByText('Privacy Pause confirmed')).toBeVisible()
  expect(invoke).not.toHaveBeenCalledWith('watch_sample', expect.anything())
})

it('keeps Privacy Pause available while a disable is waiting on native suspension', async () => {
  let finish!: (value: boolean) => void
  vi.mocked(invoke).mockReturnValueOnce(new Promise<boolean>((resolve) => { finish = resolve }))
  const change = vi.fn(async (request: RequestInit) => Response.json({
    ...settings,
    enabled: false,
    paused: JSON.parse(String(request.body)).paused === true,
    generation: crypto.randomUUID().replaceAll('-', ''),
  }))
  const api = serve(change)
  fireEvent.click(await screen.findByText('Disable tracking'))
  fireEvent(window, new Event('pebble:tray-halt'))
  await waitFor(() => expect(change).toHaveBeenCalledOnce())
  expect(screen.getByText('Privacy Pause')).toBeEnabled()
  fireEvent.click(screen.getByText('Privacy Pause'))
  expect(await screen.findByText('Privacy Pause confirmed')).toBeVisible()
  expect(api.mock.calls.some(([url]) => url.endsWith('/voice/mute'))).toBe(true)
  await act(async () => finish(true))
  expect(screen.getByText('Privacy Pause confirmed')).toBeVisible()
  expect(change).toHaveBeenCalledTimes(2)
})

it.each([true, false])('lets Privacy Pause preempt a pending resume (tracking enabled: %s)', async (enabled) => {
  const paused = { ...settings, enabled, paused: true }
  let finish!: (response: Response) => void
  const resume = new Promise<Response>((resolve) => { finish = resolve })
  const patch = vi.fn(async (req: RequestInit) =>
    JSON.parse(String(req.body)).paused === false
      ? resume
      : Response.json({ ...paused, generation: 'c'.repeat(32) }),
  )
  const api = serve(patch, paused)
  const action = enabled ? 'Resume tracking' : 'End Privacy Pause'
  await screen.findByText(/Take breaks/)
  fireEvent.change(screen.getByLabelText('Allowed apps'), { target: { value: 'paint' } })
  fireEvent.click(screen.getByText(action))
  await waitFor(() => expect(patch).toHaveBeenCalledOnce())

  const pause = screen.getByRole('button', { name: 'Privacy Pause' })
  expect(pause).toBeEnabled()
  vi.mocked(invoke).mockClear()
  fireEvent.click(pause)
  expect(invoke).toHaveBeenCalledWith('watch_control', { generation: null, labels: false })
  expect(api).toHaveBeenCalledWith(connection.base + '/v1/voice/mute', expect.objectContaining({ method: 'POST' }))
  expect(patch).toHaveBeenLastCalledWith(expect.objectContaining({
    method: 'PATCH', body: JSON.stringify({ paused: true, generation: settings.generation }),
  }))
  await screen.findByText('Privacy Pause confirmed')

  const generation = 'b'.repeat(32)
  await act(async () => finish(Response.json({ ...paused, paused: false, generation })))
  expect(screen.getByText('Privacy Pause confirmed')).toBeVisible()
  expect(screen.getByText(action)).toBeEnabled()
  expect(invoke).not.toHaveBeenCalledWith('watch_control', expect.objectContaining({ generation }))
  expect(invoke).not.toHaveBeenCalledWith('watch_sample', expect.anything())
})

it.each([
  ['refresh', 'reject'],
  ['revoke labels', 'resolve'],
  ['revoke labels', 'reject'],
  ['pause', 'reject'],
])('applies policy denial during %s before native suspension can %s', async (action, outcome) => {
  let current = { ...settings, labels: true }
  let voice = 'listening'
  const api = vi.fn(async (url: string, req: RequestInit) => {
    if (url.endsWith('/voice/mute')) voice = 'muted'
    if (url.includes('/voice')) return Response.json({ state: voice, available: true })
    if (!url.endsWith('/activity')) return Response.json([])
    if (req.method === 'PATCH') {
      current = { ...current, ...JSON.parse(String(req.body)), generation: crypto.randomUUID().replaceAll('-', '') }
    }
    return Response.json(current)
  })
  vi.stubGlobal('fetch', api)
  vi.mocked(invoke).mockImplementation(async (name) => name === 'watch_control' ? true : null)
  render(<ActivityPanel watcherPermit={readyTray} connection={connection} />)
  fireEvent.change(await screen.findByLabelText('Allowed apps'), { target: { value: 'paint' } })
  fireEvent.click(screen.getByText('Start local watcher'))
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('watch_sample', { generation: current.generation }))
  await screen.findByText('Listening')

  let settle!: () => void
  vi.mocked(invoke).mockClear().mockReturnValueOnce(new Promise<boolean>((resolve, reject) => {
    settle = () => outcome === 'reject' ? reject(Error('IPC failed')) : resolve(true)
  }))
  current = { ...current, kill_switch: true }
  fireEvent.click(action === 'revoke labels' ? screen.getByRole('checkbox')
    : screen.getByText(action === 'pause' ? 'Privacy Pause' : 'Refresh activity'))
  await screen.findByText(/Capture disabled by local policy/)
  expect(invoke).toHaveBeenCalledWith('watch_control', { generation: null, labels: false })
  await screen.findByText('Microphone muted')
  expect(api.mock.calls.filter(([url]) => url.endsWith('/voice/mute'))).toHaveLength(1)
  if (action === 'pause') expect(screen.getByText(/Pause pending confirmation/)).toBeVisible()
  else expect(screen.getByText('Start local watcher')).toBeDisabled()
  if (action === 'revoke labels') expect(screen.getByRole('checkbox')).not.toBeChecked()

  await act(async () => settle())
  expect(screen.getByText(/Capture disabled by local policy/)).toBeVisible()
  if (action === 'pause') expect(screen.getByText('Retry pause')).toBeEnabled()
  else expect(screen.getByText('Start local watcher')).toBeDisabled()
  expect(screen.queryByText('Enable voice')).toBeNull()
  expect(invoke).not.toHaveBeenCalledWith('watch_sample', expect.anything())
})

it('previews scoped daily totals without new requests and safely cancels full activity deletion', async () => {
  const change = vi.fn(async () => new Response(null, { status: 204 }))
  const api = serve(change)
  await screen.findByText(/Take breaks/)
  const requests = api.mock.calls.length
  fireEvent.click(screen.getByText('Export activity JSON'))
  fireEvent.change(screen.getByLabelText('Export scope'), { target: { value: 'recaps' } })
  expect(screen.getByText(/1 daily recap.*5 min active.*1 min AFK/)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(requests)
  fireEvent.click(screen.getByText('Cancel'))
  fireEvent.click(screen.getByText('Delete activity history'))
  expect(screen.getByText('What remains in Google')).toBeVisible()
  expect(screen.getByText(/all activity intervals and daily recaps/i)).toBeVisible()
  fireEvent.keyDown(screen.getByText('Cancel'), { key: 'Escape' })
  expect(screen.getByText('Export activity JSON')).toHaveFocus()
  expect(screen.queryByText('Confirm deletion')).toBeNull()
  expect(screen.getByText(/Take breaks/)).toBeVisible()
  expect(change).not.toHaveBeenCalled()
})

it('keeps history until the activity API confirms permanent deletion', async () => {
  serve(async () => new Response(null, { status: 202 }))
  await screen.findByText(/Take breaks/)
  fireEvent.click(screen.getByText('Delete activity history'))
  expect(screen.getByText(/Tracking and project labels will turn off/)).toHaveTextContent(
    'Privacy Pause stays unchanged',
  )
  fireEvent.click(screen.getByText('Confirm deletion'))
  expect(await screen.findByText(/Activity deletion unconfirmed/)).toBeVisible()
  expect(screen.getByText(/Take breaks/)).toBeVisible()
  expect(screen.queryByText(/Activity history deleted/)).toBeNull()
})

it('distinguishes a confirmed purge from failure refreshing the controls', async () => {
  const api = serve(async () => new Response(null, { status: 204 }))
  await screen.findByText(/Take breaks/)
  const respond = api.getMockImplementation()!
  let erased = false
  api.mockImplementation(async (url, request) => {
    if (erased && url.endsWith('/activity')) return new Response(null, { status: 503 })
    if (request.method === 'DELETE') erased = true
    return respond(url, request)
  })
  fireEvent.click(screen.getByText('Delete activity history'))
  fireEvent.click(screen.getByText('Confirm deletion'))
  expect(await screen.findByText(/could not refresh tracking settings/i)).toBeVisible()
  expect(screen.getByText(/Activity history deleted/)).toHaveAttribute('aria-live', 'polite')
  expect(screen.queryByText(/Change unconfirmed|Take breaks/)).toBeNull()
})
