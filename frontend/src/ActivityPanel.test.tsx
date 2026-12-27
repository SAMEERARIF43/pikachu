import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ActivityPanel } from './ActivityPanel'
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
const connection = { base: 'http://127.0.0.1:8000', token: 'fixture', scope: 'test' }
const settings = { enabled: true, paused: false, labels: false, generation: 'a'.repeat(32) }
function serve(change: (request: RequestInit) => Promise<Response>) {
  const api = vi.fn(async (url: string, request: RequestInit) => {
    if (request.method !== 'GET') return change(request)
    if (url.endsWith('/intervals'))
      return Response.json([
        { kind: 'editor', start: Math.floor(Date.now() / 1000) - 120, label: 'Pebble' },
      ])
    if (url.endsWith('/recaps'))
      return Response.json([
        { day: '2026-01-01', active_minutes: 5, afk_minutes: 1, suggestion: 'Take breaks' },
      ])
    return Response.json(settings)
  })
  vi.stubGlobal('fetch', api)
  render(<ActivityPanel connection={connection} />)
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
  const { ActivityClient } = await import('./activity')
  const api = new ActivityClient(connection)
  const fetcher = vi.fn(async () => Response.json(settings))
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
  render(<ActivityPanel connection={connection} />)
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
  const { ActivityClient } = await import('./activity')
  const api = new ActivityClient(connection)
  const fetcher = vi.fn(async () => Response.json({ ...settings, labels: true }))
  vi.stubGlobal('fetch', fetcher)
  vi.mocked(invoke).mockResolvedValueOnce([settings.generation, 120, false, 'editor', 'untrusted'])
  await expect(api.sample(settings.generation, new AbortController().signal)).rejects.toThrow()
  expect(fetcher).toHaveBeenCalledTimes(1)
})
