import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { PlaybooksPanel } from './PlaybooksPanel'
import { control } from './activity'
import { checkedCapture } from './nativeUia'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), isTauri: vi.fn() }))
const ipc = vi.mocked(invoke)
const connection = { base: 'http://127.0.0.1:8000', token: 'fixture', scope: 'test' }
const generation = 'a'.repeat(32)
const target = {
  app_id: 'Microsoft.WindowsNotepad_8wekyb3d8bbwe',
  automation_id: 'SettingsButton',
  name_path: ['Settings'],
  control_type: 'Button',
  is_password: false,
  protected: false,
}
const step = { action: 'focus', target }
const book = { name: 'Test controls', playbook_id: 'demo', version: 1, steps: [step] }
const button = (name: string) => screen.getByRole('button', { name })
const mount = () => render(<PlaybooksPanel connection={connection} onSelect={vi.fn()} />)
let policy: Record<string, unknown>
let writes: string[]
beforeEach(() => {
  policy = { enabled: true, paused: false, labels: false, generation, kill_switch: false }
  writes = []
  vi.mocked(isTauri).mockReturnValue(true)
  ipc.mockImplementation(async (command) => {
    if (command === 'teach_start') return 7
    if (command === 'teach_capture') return step
    if (command === 'teach_stop') return null
    if (command === 'resolve_semantic_target') return 'resolved'
    return true
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname
      if (init.method !== 'GET') writes.push(path)
      if (path.endsWith('/activity')) return Response.json(policy)
      if (path.endsWith('/recordings'))
        return Response.json({ recording_id: 'rec' }, { status: 201 })
      if (path.endsWith('/steps')) return Response.json({ count: 1 })
      if (path.endsWith('/stop'))
        return Response.json({ ...book, name: 'My book', playbook_id: 'saved' }, { status: 201 })
      if (path.endsWith('/dry-run'))
        return Response.json({
          playbook_id: 'demo',
          version: 1,
          state: 'ready',
          steps: [{ step, requires_approval: true, resolution: 'resolved' }],
        })
      if (path.endsWith('/demo')) return Response.json(book)
      return Response.json([book])
    }),
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})
async function begin() {
  const view = mount()
  await waitFor(() => expect(button('Teach Pebble')).toBeEnabled())
  fireEvent.click(button('Teach Pebble'))
  fireEvent.click(button('Start session'))
  await screen.findByRole('button', { name: 'Capture focused control' })
  return view
}
async function capture() {
  vi.useFakeTimers()
  fireEvent.click(button('Capture focused control'))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3100)
  })
  vi.useRealTimers()
}
it('keeps the browser gate closed', async () => {
  vi.mocked(isTauri).mockReturnValue(false)
  mount()
  await screen.findByText(book.name)
  expect(button('Teach Pebble')).toBeDisabled()
  expect(ipc).not.toHaveBeenCalled()
})
it('never probes the gate by starting automatically and reports a denied start', async () => {
  ipc.mockRejectedValueOnce(Error('hidden exception'))
  mount()
  await waitFor(() => expect(button('Teach Pebble')).toBeEnabled())
  expect(ipc).not.toHaveBeenCalled()
  fireEvent.click(button('Teach Pebble'))
  fireEvent.click(button('Start session'))
  await screen.findByText(/Could not start/)
  expect(screen.queryByText(/hidden exception/)).toBeNull()
  expect(button('Teach Pebble')).toBeDisabled()
})
it('only samples once and discards without submission on Stop', async () => {
  await begin()
  expect(ipc).toHaveBeenCalledWith('teach_start', { generation })
  await capture()
  expect(screen.getByText(/SettingsButton/)).toBeVisible()
  expect(ipc).toHaveBeenCalledWith('teach_capture', { generation, session: 7 })
  fireEvent.click(button('Stop session'))
  expect(ipc).toHaveBeenCalledWith('teach_stop', { session: 7 })
  expect(screen.queryByText(/SettingsButton/)).toBeNull()
  expect(writes).toEqual([])
})
it.each([
  { paused: true },
  { generation: 'b'.repeat(32) },
  { kill_switch: true },
  { kill_switch: undefined },
  { enabled: false },
])('revokes captures on %j', async (change) => {
  await begin()
  await capture()
  expect(screen.getByText(/SettingsButton/)).toBeVisible()
  policy = { ...policy, ...change }
  await waitFor(() => expect(ipc).toHaveBeenCalledWith('teach_stop', { session: 7 }), {
    timeout: 2500,
  })
  expect(screen.queryByText(/SettingsButton/)).toBeNull()
  expect(writes).toEqual([])
})
it('stops on watcher suspension before any server confirmation', async () => {
  await begin()
  await act(async () => {
    await control()
  })
  expect(ipc).toHaveBeenCalledWith('teach_stop', { session: 7 })
})
it('stops immediately on unmount', async () => {
  const view = await begin()
  view.unmount()
  expect(ipc).toHaveBeenCalledWith('teach_stop', { session: 7 })
})
it('submits only reviewed steps after confirmation', async () => {
  await begin()
  await capture()
  expect(writes).toEqual([])
  fireEvent.change(screen.getByLabelText('New playbook name'), { target: { value: 'My book' } })
  fireEvent.click(button('Confirm and save playbook'))
  await screen.findByText('My book')
  expect(writes).toEqual([
    '/v1/playbooks/recordings',
    '/v1/playbooks/recordings/rec/steps',
    '/v1/playbooks/recordings/rec/stop',
  ])
  expect(ipc).toHaveBeenCalledWith('teach_stop', { session: 7 })
})
it('rejects extra data, unknown static labels, protected controls and non-focus observations', () => {
  for (const extra of [
    { x: 0 },
    { y: 0 },
    { screenshot: 'raw' },
    { value: 'text' },
    { protected: true },
    { is_password: true },
    { name_path: ['Document'] },
  ])
    expect(() => checkedCapture({ ...step, target: { ...target, ...extra } })).toThrow()
  for (const data of [{ ...step, action: 'invoke' }, { ...step, text: 'raw' }, null])
    expect(() => checkedCapture(data)).toThrow()
})
it.each(['resolved', 'missing', 'ambiguous'])(
  'compares native %s with the backend',
  async (resolution) => {
    ipc.mockResolvedValue(resolution)
    mount()
    fireEvent.click(await screen.findByText(book.name))
    fireEvent.click(await screen.findByRole('button', { name: 'Dry-run preview' }))
    await screen.findByText('Dry-run preview — no actions executed')
    vi.useFakeTimers()
    fireEvent.click(button('Check native targets'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3100)
    })
    vi.useRealTimers()
    expect(ipc).toHaveBeenCalledWith('resolve_semantic_target', { generation, target })
    expect(screen.getByText('Native · ' + resolution)).toBeVisible()
    expect(screen.getByText('Approval required')).toBeVisible()
    expect(!!screen.queryByText(/Paused for review/)).toBe(resolution !== 'resolved')
    expect(writes).toEqual(['/v1/playbooks/demo/dry-run'])
  },
)
it('recovers a lost recording receipt only after explicit inspection and discard', async () => {
  await begin()
  await capture()
  const original = fetch
  const calls: string[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (!url.includes('/recordings')) return original(url, init)
    calls.push(init.method + ' ' + new URL(url).pathname)
    if (init.method === 'POST') throw Error('lost')
    if (init.method === 'GET')
      return Response.json({ state: 'recording', recording_id: 'pending', count: 0 })
    return new Response(null, { status: 204 })
  })
  fireEvent.change(screen.getByLabelText('New playbook name'), { target: { value: 'My book' } })
  fireEvent.click(button('Confirm and save playbook'))
  fireEvent.click(await screen.findByRole('button', { name: 'Check pending recording' }))
  const discard = await screen.findByRole('button', { name: 'Discard pending recording' })
  expect(calls).toHaveLength(2)
  fireEvent.click(discard)
  await screen.findByText('Pending recording discarded.')
  expect(calls).toEqual([
    'POST /v1/playbooks/recordings',
    'GET /v1/playbooks/recordings',
    'DELETE /v1/playbooks/recordings/pending',
  ])
})
it('releases a late start after Stop without accepting a capture', async () => {
  let finish!: (id: number) => void
  ipc.mockImplementationOnce(
    () =>
      new Promise<number>((r) => {
        finish = r
      }),
  )
  mount()
  await waitFor(() => expect(button('Teach Pebble')).toBeEnabled())
  fireEvent.click(button('Teach Pebble'))
  fireEvent.click(button('Start session'))
  await waitFor(() => expect(ipc).toHaveBeenCalledWith('teach_start', { generation }))
  fireEvent.click(button('Stop session'))
  await act(async () => finish(9))
  expect(ipc).toHaveBeenCalledWith('teach_stop', { session: 9 })
  expect(screen.queryByText('Capture focused control')).toBeNull()
})
