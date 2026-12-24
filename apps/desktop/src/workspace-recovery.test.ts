import { afterEach, expect, it, vi } from 'vitest'
import { Workspace } from './workspace'

const connection = { base: 'http://127.0.0.1:8000', token: 'synthetic', scope: 'test' }
const key = 'pebble.forgotten.test'
const signal = new AbortController().signal

afterEach(() => vi.unstubAllGlobals())

it.each(['{', '"m1"', '["m1", null]', '["../other"]'])(
  'fails closed on a corrupt deletion record (%s)',
  async (stored) => {
    localStorage.setItem(key, stored)
    const fetch = vi.fn(async () => Response.json({ items: [{ id: 'm1', kind: 'fact', value: 'old' }] }))
    vi.stubGlobal('fetch', fetch)
    const workspace = new Workspace(connection)
    await expect(workspace.memories(signal)).rejects.toThrow()
    await expect(workspace.save({ kind: 'fact', value: 'new' }, signal)).rejects.toThrow()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(key)).toBe(stored)
  },
)

it('preserves valid deletion records when filtering stale server results', async () => {
  localStorage.setItem(key, JSON.stringify(['m1']))
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: [
    { id: 'm1', kind: 'fact', value: 'forgotten' },
    { id: 'm2', kind: 'preference', value: 'kept' },
  ] })))
  await expect(new Workspace(connection).memories(signal)).resolves.toEqual([
    { id: 'm2', kind: 'preference', value: 'kept' },
  ])
})

it('refuses to update a forgotten memory before making a request', async () => {
  localStorage.setItem(key, JSON.stringify(['m1']))
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  await expect(new Workspace(connection).save({ kind: 'fact', value: 'new' }, signal, 'm1'))
    .rejects.toThrow('Stale memory')
  expect(fetch).not.toHaveBeenCalled()
})
