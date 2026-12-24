import { afterEach, expect, it, vi } from 'vitest'
import { ApiRunner } from './apiRunner'

const storage = 'pebble.api.jobs.test'
const config = { base: 'http://127.0.0.1:8000', token: 'synthetic-test', scope: 'test' }
const row = () => ({
  sample: 'standard',
  request_key: 'original-key',
  job: { job_id: 'job-1', version: 1, state: 'queued', last_sequence: 1 },
  remote: { cursor: 0, confirmed: 1, submitted: true, choices: [], controls: ['stop'] },
})

afterEach(() => vi.unstubAllGlobals())

it.each([
  ['malformed JSON', '{'],
  ['non-array data', '{}'],
  ['unknown scenario', JSON.stringify([{ ...row(), sample: 'unknown' }])],
  ['invalid request key', JSON.stringify([{ ...row(), request_key: '' }])],
  ['cursor beyond the saved sequence', JSON.stringify([{ ...row(), remote: { ...row().remote, cursor: 2 } }])],
  ['unknown control', JSON.stringify([{ ...row(), remote: { ...row().remote, controls: ['send'] } }])],
  ['malformed pending stop', JSON.stringify([{ ...row(), remote: { ...row().remote, pending: { command: 'stop', command_key: '', expected_version: 1 } } }])],
  ['unconfirmed job with advanced state', JSON.stringify([{ ...row(), remote: { ...row().remote, submitted: false } }])],
  ['duplicate job identity', JSON.stringify([row(), { ...row(), request_key: 'other-key' }])],
  ['duplicate request key', JSON.stringify([row(), { ...row(), job: { ...row().job, job_id: 'job-2' } }])],
  ['valid job followed by invalid job', JSON.stringify([row(), null])],
])('preserves %s and blocks automatic recovery and new work', (_label, saved) => {
  localStorage.setItem(storage, saved)
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const runner = new ApiRunner(config)
  const stop = runner.start()
  runner.reconnect()
  expect(runner.recoveryBlocked).toBe(true)
  expect(runner.historyError).toMatch(/Recovery is paused/)
  expect(runner.tasks).toEqual([])
  expect(() => runner.submit('standard', 'new-key')).toThrow('API recovery is paused')
  expect(fetch).not.toHaveBeenCalled()
  expect(localStorage.getItem(storage)).toBe(saved)
  stop()
})

it('does not submit a new job if its recovery record cannot be saved', () => {
  const fetch = vi.fn(() => Promise.reject(new TypeError('offline')))
  vi.stubGlobal('fetch', fetch)
  const runner = new ApiRunner(config)
  const stop = runner.start()
  fetch.mockClear()
  const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Storage full', 'QuotaExceededError')
  })
  try {
    runner.submit('standard', 'original-key')
    expect(runner.recoveryBlocked).toBe(true)
    expect(fetch).not.toHaveBeenCalled()
    expect(runner.tasks[0]?.request_key).toBe('original-key')
  } finally {
    set.mockRestore()
    stop()
  }
})

it('allows explicit stop and same-key manual retry when progress storage fails', async () => {
  const saved = JSON.stringify([row()])
  localStorage.setItem(storage, saved)
  const commands: unknown[] = []
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (!url.endsWith('/commands')) return new Promise<Response>(() => {})
    commands.push(JSON.parse(String(init.body)))
    if (commands.length === 1) throw new TypeError('offline')
    return Response.json({ job_id: 'job-1', version: 2, state: 'stopped', last_sequence: 3 })
  })
  vi.stubGlobal('fetch', fetch)
  const runner = new ApiRunner(config)
  const stop = runner.start()
  const task = runner.tasks[0]!
  const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Storage full', 'QuotaExceededError')
  })
  try {
    runner.stop(task)
    await vi.waitFor(() => expect(task.remote?.error).toMatch(/Stop not confirmed/))
    expect(runner.recoveryBlocked).toBe(true)
    expect(task.job.state).toBe('queued')
    expect(task.remote?.pending?.command).toBe('stop')
    expect(commands).toHaveLength(1)
    runner.reconnect()
    runner.pause(task)
    expect(commands).toHaveLength(1)
    expect(() => runner.submit('standard', 'new-key')).toThrow('API recovery is paused')
    runner.stop(task)
    await vi.waitFor(() => expect(task.job.state).toBe('stopped'))
    expect(commands).toEqual([commands[0], commands[0]])
    expect(task.remote?.pending).toBeUndefined()
    expect(localStorage.getItem(storage)).toBe(saved)
  } finally {
    set.mockRestore()
    stop()
  }
})

it('does not send stop to an unconfirmed placeholder job ID', () => {
  const saved = JSON.stringify([{
    ...row(),
    job: { job_id: 'placeholder', version: 1, state: 'offline', last_sequence: 0 },
    remote: { ...row().remote, submitted: false },
  }])
  localStorage.setItem(storage, saved)
  const fetch = vi.fn((_url: string) => new Promise<Response>(() => {}))
  vi.stubGlobal('fetch', fetch)
  const runner = new ApiRunner(config)
  const stop = runner.start()
  const task = runner.tasks[0]!
  const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Storage full', 'QuotaExceededError')
  })
  try {
    runner.pause(task)
    // Trigger a failed save through the explicitly requested stop.
    runner.stop(task)
    expect(runner.recoveryBlocked).toBe(true)
    expect(task.remote?.error).toMatch(/server job ID is unknown/)
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/commands'))).toBe(false)
    expect(task.job.state).toBe('offline')
  } finally {
    set.mockRestore()
    stop()
  }
})

it('times out a hung stop, ignores its late receipt and retries the same command only on request', async () => {
  vi.useFakeTimers()
  const saved = JSON.stringify([row()])
  localStorage.setItem(storage, saved)
  const commands: { body: string; signal: AbortSignal; resolve: (r: Response) => void }[] = []
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    if (!url.endsWith('/commands')) return new Promise<Response>(() => {})
    return new Promise<Response>((resolve) => {
      if (init.signal) commands.push({ body: String(init.body), signal: init.signal, resolve })
    })
  })
  const runner = new ApiRunner(config)
  const stop = runner.start()
  const task = runner.tasks[0]!
  const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Storage full', 'QuotaExceededError')
  })
  try {
    runner.stop(task)
    expect(runner.emergencyStopPending(task)).toBe(true)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(commands).toHaveLength(1)
    expect(commands[0]?.signal.aborted).toBe(true)
    expect(task.remote?.error).toMatch(/timed out.*not confirmed/)
    expect(task.remote?.pending?.command).toBe('stop')
    expect(runner.emergencyStopPending(task)).toBe(false)
    expect(task.job.state).toBe('queued')
    runner.stop(task)
    expect(commands).toHaveLength(2)
    expect(commands[1]?.body).toBe(commands[0]?.body)
    commands[0]?.resolve(Response.json({ job_id: 'job-1', version: 2, state: 'stopped', last_sequence: 3 }))
    await vi.advanceTimersByTimeAsync(0)
    expect(task.job.state).toBe('queued')
    expect(runner.emergencyStopPending(task)).toBe(true)
    commands[1]?.resolve(Response.json({ job_id: 'job-1', version: 2, state: 'stopped', last_sequence: 3 }))
    await vi.advanceTimersByTimeAsync(0)
    expect(task.job.state).toBe('stopped')
    expect(runner.emergencyStopPending(task)).toBe(false)
    expect(localStorage.getItem(storage)).toBe(saved)
  } finally {
    set.mockRestore()
    stop()
    vi.useRealTimers()
  }
})

it('aborts and clears the emergency stop timeout on disposal without reporting a timeout', async () => {
  vi.useFakeTimers()
  localStorage.setItem(storage, JSON.stringify([row()]))
  let signal: AbortSignal | null | undefined
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    if (url.endsWith('/commands')) signal = init.signal
    return new Promise<Response>(() => {})
  })
  const runner = new ApiRunner(config)
  const dispose = runner.start()
  const task = runner.tasks[0]!
  const clear = vi.spyOn(globalThis, 'clearTimeout')
  const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Storage full', 'QuotaExceededError')
  })
  try {
    runner.stop(task)
    expect(runner.emergencyStopPending(task)).toBe(true)
    dispose()
    expect(signal?.aborted).toBe(true)
    expect(runner.emergencyStopPending(task)).toBe(false)
    expect(clear).toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(task.remote?.error).not.toMatch(/timed out/)
  } finally {
    set.mockRestore()
    clear.mockRestore()
    dispose()
    vi.useRealTimers()
  }
})
