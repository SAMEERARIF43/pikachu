import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { App } from './App'
import { SampleRunner } from './runner'
import { Workspace } from './workspace'

const button = (name: string) => screen.getByRole('button', { name })
const click = (name: string) => fireEvent.click(button(name))

function history(second = false) {
  const runner = new SampleRunner({ instant: true })
  if (second) runner.submit('standard', 'other-private-key')
  render(<App runner={runner} />)
  click('Try sample')
  click('Back to activity')
  return runner
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Error('Unexpected network request')))
  vi.spyOn(console, 'error')
})
afterEach(() => {
  try {
    expect(console.error).not.toHaveBeenCalled()
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})

it('previews a single local job, downloads only the selected metadata and makes no requests', async () => {
  const runner = history(true)
  const task = runner.tasks[0]!
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  let file: Blob | undefined
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL(blob: Blob) {
      file = blob
      return 'blob:local-preview'
    }
    static revokeObjectURL() {}
  })
  fireEvent.click(screen.getAllByRole('button', { name: 'Export local JSON' })[0]!)
  expect(download).not.toHaveBeenCalled()
  expect(screen.getByText(/Local preview · 1 job/)).toBeVisible()
  expect(screen.getByText(/raw window titles, URLs, screenshots, keystrokes, and credentials/i)).toBeVisible()
  const scope = screen.getByLabelText('Export scope')
  expect(scope).toHaveFocus()
  fireEvent.change(scope, { target: { value: 'milestones' } })
  expect(screen.getByText(new RegExp(task.events.length + ' available milestones'))).toBeVisible()
  fireEvent.change(scope, { target: { value: 'summary' } })
  click('Download JSON')
  expect(download).toHaveBeenCalledTimes(1)
  const reader = new FileReader()
  reader.readAsText(file!)
  await waitFor(() => expect(reader.readyState).toBe(FileReader.DONE))
  expect(JSON.parse(String(reader.result))).toEqual({ ...task.job, calendar_only: false })
  expect(fetch).not.toHaveBeenCalled()
})

it('discloses the Google boundary and cancels with Escape without moving focus to Delete', async () => {
  const runner = history()
  click('Delete job')
  expect(screen.getByRole('heading', { name: 'What remains in Google' })).toBeVisible()
  expect(screen.getByText(/Calendar events, Gmail messages, and upstream OAuth grants/)).toBeVisible()
  expect(screen.getByText(/Google Account settings/)).toBeVisible()
  expect(screen.getByText(/Local preview · 1 job/)).toBeVisible()
  expect(button('Cancel')).toHaveFocus()
  await userEvent.setup().keyboard('{Escape}')
  expect(button('Export local JSON')).toHaveFocus()
  expect(screen.queryByText('Confirm delete')).toBeNull()
  expect(runner.tasks).toHaveLength(1)
  expect(fetch).not.toHaveBeenCalled()
})

it('deletes only the selected sample and its stored brief and focuses the result', async () => {
  const runner = history(true)
  const keys = runner.tasks.map((t) => 'pebble.brief.' + t.job.job_id)
  expect(sessionStorage.getItem(keys[0]!)).not.toBeNull()
  fireEvent.click(screen.getAllByRole('button', { name: 'Delete job' })[0]!)
  expect(runner.tasks).toHaveLength(2)
  click('Confirm delete')
  const notice = await screen.findByText('Local preview job removed.')
  expect(notice).toHaveAttribute('aria-live', 'polite')
  expect(notice).toHaveFocus()
  expect(runner.tasks).toHaveLength(1)
  expect(sessionStorage.getItem(keys[0]!)).toBeNull()
  expect(sessionStorage.getItem(keys[1]!)).not.toBeNull()
  expect(fetch).not.toHaveBeenCalled()
})

it('keeps the local job and reports failure if its brief cannot be cleared', async () => {
  const runner = history()
  const key = 'pebble.brief.' + runner.tasks[0]!.job.job_id
  vi.spyOn(Storage.prototype, 'removeItem').mockImplementationOnce(() => { throw Error('Blocked') })
  click('Delete job')
  click('Confirm delete')
  expect(await screen.findByText(/Could not confirm deletion/)).toBeVisible()
  expect(runner.tasks).toHaveLength(1)
  expect(sessionStorage.getItem(key)).not.toBeNull()
  expect(screen.queryByText('Local preview job removed.')).toBeNull()
  expect(button('Cancel')).toHaveFocus()
  expect(fetch).not.toHaveBeenCalled()
})

it('does not accept a pending workspace response as proof of deletion', async () => {
  const api = new Workspace({ base: 'http://127.0.0.1:8000', token: 'fixture', scope: 'preview-test' })
  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 202 }))
  await expect(api.deleteJob('demo')).rejects.toThrow()
  expect(fetch).toHaveBeenCalledTimes(1)
})
