import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PlaybooksPanel } from './PlaybooksPanel'
import { PlaybooksClient } from './playbooks'
import { App } from './App'

const connection = { base: 'http://127.0.0.1:8000', token: 'fixture', scope: 'test' }
const target = {
  app_id: 'Example.Editor',
  control_type: 'Edit',
  automation_id: 'searchBox',
  name_path: ['Toolbar', 'Search'],
  is_password: false,
  protected: false,
}
const step = { target, action: 'set_value', slot: { name: 'query', type: 'string' } }
const book = { playbook_id: 'demo', version: 1, name: 'Search notes', steps: [step] }
const url = connection.base + '/v1/playbooks'
const button = (name: string) => screen.getByRole('button', { name })
afterEach(() => vi.unstubAllGlobals())

function serve(...responses: Response[]) {
  const fetcher = vi.fn(async (_url: string, _init: RequestInit) => {
    const next = responses.shift()
    if (!next) throw Error('Offline')
    return next
  })
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}
async function open(...responses: Response[]) {
  const fetcher = serve(Response.json([book]), Response.json(book), ...responses)
  render(<PlaybooksPanel connection={connection} onSelect={vi.fn()} />)
  expect(screen.getByText(/Loading playbooks/)).toBeVisible()
  fireEvent.click(await screen.findByText(book.name))
  await screen.findByDisplayValue('query')
  expect(fetcher).toHaveBeenCalledWith(
    url + '/demo',
    expect.objectContaining({
      method: 'GET',
      headers: { Authorization: 'Bearer fixture' },
      redirect: 'error',
    }),
  )
  return fetcher
}
it('keeps recording gated and edits typed slots with a version fence', async () => {
  const steps = [{ ...step, slot: { name: 'count', type: 'integer' } }]
  const fetcher = await open(Response.json({ ...book, version: 2, steps }))
  expect(button('Teach Pebble')).toBeDisabled()
  expect(screen.getByText(/Example.Editor/)).toBeVisible()
  fireEvent.change(screen.getByLabelText('Variable name'), { target: { value: 'count' } })
  fireEvent.change(screen.getByLabelText('Variable type'), { target: { value: 'integer' } })
  expect(button('Dry-run preview')).toBeDisabled()
  fireEvent.click(button('Save changes'))
  await screen.findByText(/Saved version 2/)
  expect(fetcher.mock.calls[2]?.[1]).toMatchObject({
    method: 'PATCH',
    body: JSON.stringify({ expected_version: 1, name: book.name, steps }),
  })
  expect(fetcher.mock.calls.some(([path]) => path.includes('recordings'))).toBe(false)
})
it('requires a reload after a conflict', async () => {
  const fetcher = await open(
    Response.json({}, { status: 409 }),
    Response.json({ ...book, version: 3 }),
  )
  fireEvent.change(screen.getByLabelText('Playbook name'), { target: { value: 'New' } })
  fireEvent.click(button('Save changes'))
  fireEvent.click(await screen.findByRole('button', { name: 'Reload latest version' }))
  await screen.findByDisplayValue(book.name)
  expect(fetcher.mock.calls.at(-1)?.[1].method).toBe('GET')
})
it('confirms hard deletion and clears the selection', async () => {
  const fetcher = await open(new Response(null, { status: 204 }))
  fireEvent.click(button('Delete playbook'))
  expect(fetcher).toHaveBeenCalledTimes(2)
  fireEvent.click(button('Delete permanently'))
  await screen.findByText(/No saved playbooks/)
  expect(screen.queryByDisplayValue('query')).toBeNull()
  expect(fetcher.mock.calls[2]).toMatchObject([url + '/demo/versions/1', { method: 'DELETE' }])
})
it('never retries an unversioned DELETE when a legacy server rejects the route', async () => {
  const fetcher = await open(Response.json({}, { status: 404 }))
  fireEvent.click(button('Delete playbook'))
  fireEvent.click(button('Delete permanently'))
  await screen.findByRole('alert')
  expect(fetcher.mock.calls.filter(([, init]) => init.method === 'DELETE').map(([path]) => path))
    .toEqual([url + '/demo/versions/1'])
})
it('requires reloading and confirming again after a newer edit blocks deletion', async () => {
  const fetcher = await open(Response.json({}, { status: 409 }), Response.json({ ...book, version: 2 }))
  fireEvent.click(button('Delete playbook'))
  fireEvent.click(button('Delete permanently'))
  fireEvent.click(await screen.findByRole('button', { name: 'Reload latest version' }))
  await screen.findByText('v2')
  expect(screen.queryByText('Delete permanently')).toBeNull()
  expect(fetcher.mock.calls.filter(([, init]) => init.method === 'DELETE')).toHaveLength(1)
})
const result = (resolution: string) => ({
  playbook_id: 'demo',
  version: 1,
  state: resolution === 'resolved' ? 'ready' : 'needs_review',
  steps: [{ step, resolution, requires_approval: true }],
})
it.each(['resolved', 'missing', 'ambiguous'])(
  'previews %s with typed examples and no execution',
  async (resolution) => {
    const fetcher = await open(Response.json(result(resolution)))
    fireEvent.change(screen.getByLabelText('Example for query'), { target: { value: 'Northwind' } })
    fireEvent.click(button('Dry-run preview'))
    await screen.findByText('Dry-run preview — no actions executed')
    expect(screen.getByText(new RegExp('^' + resolution + '$', 'i'))).toBeVisible()
    expect(screen.getByText('Approval required')).toBeVisible()
    expect(!!screen.queryByText(/Paused for review/)).toBe(resolution !== 'resolved')
    expect(screen.queryByRole('button', { name: /approve|execute/i })).toBeNull()
    expect(fetcher.mock.calls[2]).toMatchObject([
      url + '/demo/dry-run',
      { method: 'POST', body: '{"expected_version":1,"bindings":{"query":"Northwind"}}' },
    ])
  },
)
it('sends false and zero as typed values for repeated slots', async () => {
  const count = { ...step, slot: { name: 'count', type: 'integer' } }
  const enabled = { ...step, slot: { name: 'enabled', type: 'boolean' } }
  const steps = [count, enabled, count]
  const fetcher = serve(Response.json({ ...book, steps }), Response.json({
    ...result('resolved'),
    steps: steps.map((step) => ({ step, resolution: 'resolved', requires_approval: true })),
  }))
  const client = new PlaybooksClient(connection)
  const typed = await client.inspect('demo')
  await client.preview(typed, new Map([['count', '0'], ['enabled', 'false']]))
  expect(JSON.parse(String(fetcher.mock.calls[1]?.[1].body))).toEqual({
    expected_version: 1, bindings: { count: 0, enabled: false },
  })
  await expect(client.preview(typed, new Map([['count', '1.5'], ['enabled', 'true']]))).rejects.toThrow()
  expect(fetcher).toHaveBeenCalledTimes(2)
})
it.each([
  [403, /Privacy Pause/],
  [503, /operator/],
] as const)('reports blocked preview %s', async (status, pattern) => {
  await open(Response.json({}, { status }))
  fireEvent.change(screen.getByLabelText('Example for query'), { target: { value: 'Sample' } })
  fireEvent.click(button('Dry-run preview'))
  expect(await screen.findByRole('alert')).toHaveTextContent(pattern)
  expect(button('Teach Pebble')).toBeDisabled()
})
it('shows offline status without enabling capture', async () => {
  serve()
  render(<PlaybooksPanel connection={connection} onSelect={vi.fn()} />)
  expect(await screen.findByRole('alert')).toHaveTextContent(/unavailable/)
  expect(button('Teach Pebble')).toBeDisabled()
})
it('opens offline from the workspace without contacting the API', async () => {
  const fetcher = serve()
  localStorage.setItem('pebble.preferences', JSON.stringify({ ready: true }))
  render(<App />)
  fireEvent.click(button('Open Workspace'))
  fireEvent.click(button('Playbooks'))
  expect(screen.getByText(/Playbooks require the local backend/)).toBeVisible()
  expect(button('Teach Pebble')).toBeDisabled()
  expect(fetcher).not.toHaveBeenCalled()
})
it('rejects protected metadata and untrusted preview output', async () => {
  const client = new PlaybooksClient(connection)
  for (const patch of [
    { protected: true },
    { x: 20 },
    { screenshot: 'data' },
    { automation_id: 'Password' },
  ]) {
    serve(Response.json([{ ...book, steps: [{ ...step, target: { ...target, ...patch } }] }]))
    await expect(client.list()).rejects.toThrow()
  }
  for (const patch of [
    { version: 2 },
    { executed: true },
    { steps: [{ step, requires_approval: false, resolution: 'resolved' }] },
  ]) {
    serve(Response.json(book), Response.json({ ...result('resolved'), ...patch }))
    await expect(client.preview(await client.inspect('demo'), new Map([['query', 'Sample']]))).rejects.toThrow()
  }
})
it('only compiles a specified existing recording', async () => {
  const fetcher = serve(Response.json(book, { status: 201 }))
  await new PlaybooksClient(connection).compile('session', book.name)
  expect(fetcher.mock.calls[0]).toMatchObject([
    url + '/recordings/session/stop',
    { body: JSON.stringify({ name: book.name }) },
  ])
})

it('requires a fresh choice for every preview slot and clears choices on reload', async () => {
  const fetcher = await open(Response.json([book]))
  const input = screen.getByLabelText('Example for query')
  expect(input).toHaveValue('')
  expect(button('Dry-run preview')).toBeDisabled()
  fireEvent.click(button('Dry-run preview'))
  expect(fetcher).toHaveBeenCalledTimes(2)
  fireEvent.change(input, { target: { value: 'Northwind' } })
  expect(button('Dry-run preview')).toBeEnabled()
  fireEvent.click(button('Refresh'))
  await screen.findByText(/Choose a saved playbook/)
  expect(fetcher.mock.calls.every(([, req]) => req.method === 'GET')).toBe(true)
})

it('rejects recorded slot values and defaults before preview', async () => {
  for (const field of ['value', 'default']) {
    const stored = { ...step, slot: { ...step.slot, [field]: 'private' } }
    const fetcher = serve(Response.json({ ...book, steps: [stored] }))
    await expect(new PlaybooksClient(connection).inspect('demo')).rejects.toThrow()
    expect(fetcher).toHaveBeenCalledTimes(1)
  }
})
