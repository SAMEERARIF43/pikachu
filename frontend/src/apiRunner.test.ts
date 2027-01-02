import { createElement } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { Detail } from './Detail'
import { afterEach, expect, it, vi } from 'vitest'
import type { Job, JobEvent } from '@pikachu/contracts'
import { ApiError } from './api'
import { ApiRunner } from './apiRunner'
import { samples } from './samples'

const config = { base: 'http://127.0.0.1:8000', token: 'fake-test', scope: 'test' }
const cleanups = new Set<() => void>()

function open() {
  const runner = new ApiRunner(config)
  const cleanup = runner.start()
  cleanups.add(cleanup)
  function close() {
    cleanup()
    cleanups.delete(cleanup)
  }
  return { runner, close }
}

afterEach(() => {
  cleanups.forEach((cleanup) => cleanup())
  cleanups.clear()
  vi.unstubAllGlobals()
})

// Keep the synthetic server alive across runner instances. Deliver frames in
// fragments to exercise the reader's buffering independently of fetch calls.
function mockService(scenario: 'standard' | 'changed-intent' = 'standard') {
  const events = [...samples[scenario].expected.events]
  const job_id = events[0]!.job_id
  const job: Job = { job_id, state: 'queued', version: 1, last_sequence: 1 }
  const cursors: number[] = []
  const commands: { command: string; command_key: string; expected_version: number }[] = []
  let stream: ReadableStreamDefaultController<Uint8Array>
  let created = false
  let offline = false
  const encoder = new TextEncoder()

  function send(event: JobEvent) {
    const frame = 'id: ' + event.sequence + '\ndata: ' + JSON.stringify(event) + '\n\n'
    stream.enqueue(encoder.encode(frame.slice(0, 20)))
    stream.enqueue(encoder.encode(frame.slice(20)))
  }

  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const path = new URL(url).pathname
      const headers = new Headers(init.headers)
      if (headers.get('Authorization') !== 'Bearer ' + config.token)
        return new Response(null, { status: 401 })
      const snapshot = {
        ...job,
        scenario,
        choices: [],
        artifacts: [],
        meeting_id:
          job.version === 2 && scenario === 'changed-intent'
            ? 'alpine'
            : job.last_sequence >= 3 && job.state === 'running'
              ? 'northwind'
              : null,
        allowed_controls: job.state === 'stopped' ? [] : ['change', 'stop'],
      }
      if (path === '/v1/jobs') {
        if (init.method === 'POST') {
          created = true
          return Response.json(job, { status: 202 })
        }
        return Response.json({ items: created ? [snapshot] : [], next_offset: null })
      }
      const resource = '/v1/jobs/' + job_id
      if (path === resource) return Response.json(snapshot)
      if (path === resource + '/commands') {
        commands.push(JSON.parse(String(init.body)))
        if (offline) throw new TypeError('offline')
        const stopping = {
          job_id,
          timestamp_utc: events[0]!.timestamp_utc,
          revision: 2,
          step: 'control',
        }
        events.splice(
          1,
          2,
          { ...stopping, sequence: 2, type: 'stopping', display_key: 'job.stopping' },
          { ...stopping, sequence: 3, type: 'stopped', display_key: 'job.stopped' },
        )
        Object.assign(job, { version: 2, state: 'stopped', last_sequence: 3 })
        return Response.json(job)
      }
      if (path !== resource + '/events') throw Error('Unexpected request ' + path)
      const cursor = Number(headers.get('Last-Event-ID') ?? '0')
      cursors.push(cursor)
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          stream = controller
          for (const event of events.slice(cursor, job.last_sequence)) send(event)
          if (job.state === 'stopped') controller.close()
        },
      })
      return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
    }),
  )
  function setOffline(value: boolean) {
    offline = value
  }
  return { job, events, cursors, commands, send, setOffline }
}

const wait = (check: () => void) => vi.waitFor(check, { timeout: 4000 })

it('refreshes a 429-rejected Resume from the last applied SSE cursor', async () => {
  const server = mockService()
  const { runner } = open()
  const task = runner.submit('standard', 'resume-429')
  await wait(() => expect(task.remote!.cursor).toBe(1))
  task.job.state = 'paused'
  task.remote!.controls = ['resume', 'stop']
  Object.assign(server.job, { state: 'paused', last_sequence: 2 })
  vi.spyOn(runner.workspace, 'command').mockRejectedValueOnce(new ApiError(429, '', 'Limit reached'))
  runner.send(task, 'resume')
  await wait(() => expect(task.remote!.cursor).toBe(2))
  expect(server.cursors).toEqual([0, 1])
  expect(task.remote!.pending).toBeUndefined()
  expect(task.remote!.error).toBe('Limit reached')
})

it('keeps the same pending Stop and fence across a 429 and reconnect', async () => {
  const server = mockService()
  const { runner } = open()
  const task = runner.submit('standard', 'stop-429')
  await wait(() => expect(server.cursors).toHaveLength(1))
  const send = vi.spyOn(runner.workspace, 'command').mockRejectedValue(new ApiError(429, ''))
  runner.stop(task)
  const stop = task.remote!.pending
  expect(stop?.command).toBe('stop')
  await wait(() => expect(task.remote!.error).toContain('Job limit reached'))
  expect(task.remote!.pending).toBe(stop)
  expect(task.remote!.stopFence).toBe(stop)
  runner.reconnect()
  await wait(() => expect(send).toHaveBeenCalledTimes(2))
  expect(send.mock.calls[1]![1]).toBe(stop)
  expect(task.remote!.pending).toBe(stop)
  expect(task.remote!.stopFence).toBe(stop)
})

it('T05 resumes after the persisted cursor and applies a duplicated sequence only once', async () => {
  const server = mockService()
  const first = open()
  const task = first.runner.submit('standard', 'test')
  await wait(() => expect(server.cursors).toHaveLength(1))
  Object.assign(server.job, { state: 'running', last_sequence: 2 })
  server.send(server.events[1]!)
  server.send(server.events[1]!)
  await wait(() => expect(task.job.last_sequence).toBe(2))
  expect(task.events.filter((e) => e.sequence === 2)).toHaveLength(1)
  first.close()

  sessionStorage.clear()
  server.job.last_sequence = 3
  const { runner } = open()
  await wait(() => expect(server.cursors.at(-1)).toBe(2))
  await wait(() => expect(runner.tasks[0]?.job.last_sequence).toBe(3))
  expect(runner.tasks).toHaveLength(1)
  expect(runner.tasks[0]?.events.filter((e) => e.sequence === 3)).toHaveLength(1)
})

it('T06 rejects a late Northwind match at the next valid Alpine sequence', async () => {
  const server = mockService('changed-intent')
  const { runner } = open()
  const task = runner.submit('changed-intent', 'test')
  await wait(() => expect(server.cursors).toHaveLength(1))
  Object.assign(server.job, { state: 'running', last_sequence: 3 })
  server.send(server.events[1]!)
  server.send(server.events[2]!)
  await wait(() => expect(task.job.last_sequence).toBe(3))
  Object.assign(server.job, { state: 'queued', version: 2, last_sequence: 4 })
  server.send(server.events[3]!)
  await wait(() => expect(task.job.version).toBe(2))
  expect(task.marks.t_first_useful_result).toBeUndefined()
  Object.assign(server.job, { state: 'running', last_sequence: 5 })
  server.send({ ...server.events[2]!, sequence: 5 })
  server.send(server.events[4]!)
  await wait(() => expect(task.meeting?.event_id).toBe('alpine'))
  expect(task.events.filter((e) => e.sequence === 5)).toMatchObject([
    { revision: 2, artifact_id: 'alpine' },
  ])
  expect(task.sources.has('northwind')).toBe(false)
})

it('T07 keeps an offline stop pending and retries the same command after restart', async () => {
  const server = mockService()
  const first = open()
  const task = first.runner.submit('standard', 'test')
  await wait(() => expect(server.cursors).toHaveLength(1))
  server.setOffline(true)
  first.runner.stop(task)
  await wait(() =>
    expect(server.commands[0]).toMatchObject({
      command: 'stop',
      expected_version: 1,
      command_key: expect.any(String),
    }),
  )
  expect(task.job.state).not.toBe('stopped')
  first.close()

  sessionStorage.clear()
  server.setOffline(false)
  const { runner } = open()
  await wait(() => expect(runner.tasks[0]?.job.state).toBe('stopped'))
  expect(server.commands).toEqual([server.commands[0], server.commands[0]])
  expect(runner.tasks[0]?.brief).toBeNull()
})

it('T01 reconciles server history when a committed POST lost its receipt', async () => {
  mockService()
  const transport = fetch
  let attempts = 0
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const response = await transport(url, init)
    if (init.method === 'POST') {
      if (++attempts === 1) throw new TypeError('Lost receipt')
      await gate
    }
    return response
  })
  const first = open()
  const original = first.runner.submit('standard', 'recover')
  await wait(() => expect(original.job.state).toBe('offline'))
  first.close()
  const { runner } = open()
  await wait(() => expect(attempts).toBe(2))
  await new Promise((resolve) => setTimeout(resolve, 0))
  release()
  await wait(() =>
    expect(runner.tasks.find((t) => t.request_key === 'recover')?.remote?.submitted).toBe(true),
  )
  expect(runner.tasks).toHaveLength(1)
})

it('T07 never silently retargets a rejected stop to a new revision', async () => {
  const server = mockService()
  const { runner } = open()
  const task = runner.submit('standard', 'conflict')
  await wait(() => expect(server.cursors).toHaveLength(1))
  const transport = fetch
  Object.assign(server.job, { state: 'paused', version: 2, last_sequence: 3 })
  vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
    url.endsWith('/commands')
      ? Response.json({ request_id: 'conflict' }, { status: 409 })
      : transport(url, init),
  )
  runner.stop(task)
  await wait(() => expect(task.job.state).toBe('paused'))
  expect(task.remote?.pending).toBeUndefined()
  expect(task.remote?.conflict).toBe('stop')
  expect(task.remote?.controls).toContain('stop')
})

it('preempts a pending change and ignores its late receipt', async () => {
  const server = mockService()
  const { runner } = open()
  const task = runner.submit('standard', 'priority')
  await wait(() => expect(server.cursors).toHaveLength(1))
  const transport = fetch
  let release!: () => void
  const delay = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/commands') && JSON.parse(String(init.body)).command === 'change') {
      await delay
      return Response.json({ ...server.job, state: 'queued', version: 3 })
    }
    return transport(url, init)
  })
  runner.send(task, 'change', 'alpine')
  expect(task.remote?.pending?.command).toBe('change')
  render(createElement(Detail, { runner, task }))
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
  await wait(() => expect(task.job.state).toBe('stopped'))
  release()
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(server.commands.map((c) => c.command)).toEqual(['stop'])
  expect(task.job.state).toBe('stopped')
  expect(task.remote?.stopFence).toBeUndefined()
})

it.each([
  ['partial', 'change', 'Change to Alpine'],
  ['partial', 'retry', 'Retry job'],
  ['failed', 'change', 'Change to Alpine'],
  ['failed', 'retry', 'Retry job'],
  ['partial', 'calendar_only', 'Finish with calendar only'],
  ['queued', 'change', 'Change to Alpine'],
  ['running', 'change', 'Change to Alpine'],
  ['running', 'pause', 'Pause'],
  ['paused', 'change', 'Change to Alpine'],
  ['paused', 'resume', 'Resume'],
  ['needs_input', 'change', 'Change to Alpine'],
  ['needs_input', 'clarify', /Northwind review/],
] as const)('keeps Stop usable from %s during delayed %s', async (state, command, label) => {
  const server = mockService()
  const live = command === 'calendar_only'
  const runner = new ApiRunner({ ...config, live })
  cleanups.add(runner.start())
  const task = runner.submit('standard', 'pending-restart')
  await wait(() => expect(server.cursors).toHaveLength(1))
  task.job.state = state
  task.remote!.controls = live ? ['retry'] : [command]
  if (command === 'clarify') task.remote!.choices = ['northwind', 'alpine']
  if (live) task.brief = samples['revoked-gmail'].expected.brief!

  // The server advanced before the original command's response reached the UI.
  let release!: (receipt: Job) => void
  const late = new Promise<Job>((resolve) => {
    release = resolve
  })
  const send = vi
    .spyOn(runner.workspace, 'command')
    .mockReturnValueOnce(late)
    .mockRejectedValueOnce(new ApiError(409, ''))
  const detail = () => createElement(Detail, { runner, task })
  const ui = render(detail())
  const button = (name: string | RegExp) => screen.getByRole('button', { name })
  if (state === 'partial' || state === 'failed')
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
  fireEvent.click(button(label))
  expect(task.remote?.pending?.command).toBe(command)
  ui.rerender(detail())
  const stop = button('Stop')
  expect(stop).toBeVisible()
  expect(stop).toBeEnabled()
  Object.assign(server.job, { version: 2, state: 'running', last_sequence: 3 })
  fireEvent.click(stop)
  expect(send.mock.calls[0]![2].aborted).toBe(true)
  const fence = task.remote?.stopFence
  expect(fence).toMatchObject({ command: 'stop', expected_version: 1 })
  expect(send.mock.calls[1]![1]).toEqual(fence)
  await wait(() => expect(runner.canReviewStop(task)).toBe(true))

  // Even a newer receipt that would pass the snapshot cursor check must be ignored.
  release({ ...server.job, version: 3, state: 'queued', last_sequence: 4 })
  await late
  ui.rerender(detail())
  expect(task.remote?.stopFence).toBe(fence)
  expect(task.job).toMatchObject({ state: 'running', version: 2, last_sequence: 3 })
  expect(screen.getByText(/Stop pending confirmation/)).toBeVisible()
  expect(
    screen.queryByRole('button', { name: /Pause|Change|Retry job|Finish with calendar/ }),
  ).toBeNull()
  expect(send).toHaveBeenCalledTimes(2)

  Object.assign(server.job, { version: 3, state: 'stopped', last_sequence: 5 })
  send.mockResolvedValueOnce({ ...server.job })
  fireEvent.click(button('Stop revision 2'))
  expect(send.mock.calls[2]![1]).toMatchObject({ command: 'stop', expected_version: 2 })
  expect(send.mock.calls[2]![1].command_key).not.toBe(fence!.command_key)
  await wait(() => expect(task.job.state).toBe('stopped'))
  expect(task.remote?.stopFence).toBeUndefined()
})

it('keeps emergency Stop available if recovery is blocked during a restart', async () => {
  const server = mockService()
  const { runner } = open()
  const task = runner.submit('standard', 'blocked-restart')
  await wait(() => expect(server.cursors).toHaveLength(1))
  task.job.state = 'failed'
  task.remote!.controls = ['retry']
  const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Storage full', 'QuotaExceededError')
  })
  try {
    runner.send(task, 'retry')
    expect(runner.recoveryBlocked).toBe(true)
    server.setOffline(true)
    const ui = render(createElement(Detail, { runner, task }))
    fireEvent.click(screen.getByRole('button', { name: 'Attempt Stop' }))
    await wait(() => expect(task.remote?.error).toMatch(/Stop not confirmed/))
    ui.rerender(createElement(Detail, { runner, task }))
    expect(screen.getByRole('button', { name: 'Retry Stop' })).toBeEnabled()
    expect(server.commands).toEqual([
      expect.objectContaining({ command: 'stop', expected_version: 1 }),
    ])
  } finally {
    storage.mockRestore()
  }
})

it('keeps rejected Stop fenced across running snapshots, redirects and reopen until explicit review', async () => {
  const server = mockService()
  const first = open()
  const task = first.runner.submit('standard', 'review')
  await wait(() => expect(server.cursors).toHaveLength(1))
  const transport = fetch
  const commands: typeof server.commands = []
  Object.assign(server.job, { state: 'running' })
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (!url.endsWith('/commands')) return transport(url, init)
    commands.push(JSON.parse(String(init.body)))
    if (commands.length === 1) return Response.json({}, { status: 409 })
    Object.assign(server.job, { version: 3, state: 'stopped', last_sequence: 4 })
    return Response.json(server.job)
  })
  first.runner.stop(task)
  await wait(() => expect(task.job.state).toBe('running'))
  expect(task.remote?.stopFence).toMatchObject(commands[0]!)
  first.runner['consume'](task, { ...server.events[0]!, sequence: 2, revision: 2, type: 'queued' })
  expect(task.job.version).toBe(1)
  first.runner.send(task, 'change', 'alpine')
  first.runner.stop(task)
  first.close()
  const { runner } = open()
  const restored = runner.tasks[0]!
  await wait(() => expect(runner.historyConfirmed).toBe(true))
  const ui = render(createElement(Detail, { runner, task: restored }))
  expect(screen.getByText(/Stop pending confirmation/)).toBeVisible()
  expect(screen.queryByRole('button', { name: /Pause|Change/ })).toBeNull()
  const stale = screen.getByRole('button', { name: 'Stop revision 1' })
  Object.assign(server.job, { version: 2, last_sequence: 2 })
  runner.reconnect()
  await wait(() => expect(restored.job.version).toBe(2))
  fireEvent.click(stale)
  expect(commands).toHaveLength(1)
  expect(restored.remote?.stopFence).toMatchObject(commands[0]!)
  ui.rerender(createElement(Detail, { runner, task: restored }))
  fireEvent.click(screen.getByRole('button', { name: 'Stop revision 2' }))
  await wait(() => expect(restored.job.state).toBe('stopped'))
  expect(commands).toHaveLength(2)
  expect(commands[1]?.expected_version).toBe(2)
  expect(commands[1]?.command_key).not.toBe(commands[0]?.command_key)
  expect(restored.remote?.stopFence).toBeUndefined()
  expect(restored.remote?.conflict).toBeUndefined()
})

it('does not clear a Stop fence when a stopping snapshot advertises stop', async () => {
  const server = mockService()
  const { runner } = open()
  const task = runner.submit('standard', 'stopping')
  await wait(() => expect(server.cursors).toHaveLength(1))
  const transport = fetch
  server.job.state = 'stopping'
  vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
    url.endsWith('/commands') ? Response.json({}, { status: 409 }) : transport(url, init),
  )
  runner.stop(task)
  await wait(() => expect(task.job.state).toBe('stopping'))
  const fence = task.remote!.stopFence!
  runner.reconcileStop(task, task.job, fence)
  expect(task.remote?.stopFence).toBe(fence)
  expect(runner.canReviewStop(task)).toBe(false)
})
