import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { App } from './App'

const preference = 'Keep meeting briefs to three bullets.'
const observation = 'Northwind reviews use Pacific time.'
const inference = 'Lead with delivery changes.'
const banner = 'Temporary mode on — nothing new will be saved'
const deletionKey = 'pebble.preview.memory.forgotten'
const button = (name: string) => screen.getByRole('button', { name })
const row = (text: string) => within(screen.getByText(text).closest('article')!)
const toggle = () => screen.getByRole('checkbox', { name: 'Temporary mode' })

function open() {
  const view = render(<App />)
  fireEvent.click(button('Settings'))
  fireEvent.click(button('Memory'))
  return view
}

beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(Error('No network in preview'))
  vi.spyOn(console, 'error')
})
afterEach(() => {
  try {
    expect(fetch).not.toHaveBeenCalled()
    expect(console.error).not.toHaveBeenCalled()
  } finally {
    vi.restoreAllMocks()
  }
})

it('labels fictional confirmed values, separate origins, scope and expiry', async () => {
  open()
  expect(screen.getByText('Local preview')).toBeVisible()
  await screen.findByText(preference)
  for (const [value, origin] of [
    [preference, 'User-provided'], [observation, 'Observed'], [inference, 'Inferred'],
  ] as const) {
    const item = row(value)
    expect(item.getByText('Confirmed value')).toBeVisible()
    expect(item.getByText(origin)).toBeVisible()
    expect(item.getByText('Northwind sample')).toBeVisible()
    expect(item.getByText('No expiry')).toBeVisible()
  }
})

it('keeps the confirmed value until Save, restores edit focus, and rejects blank changes', async () => {
  const user = userEvent.setup()
  open()
  await screen.findByText(inference)
  const edit = () => row(inference).getByRole('button', { name: 'Edit' })
  edit().focus()
  await user.keyboard('{Enter}')
  const input = screen.getByLabelText('Edit memory')
  expect(input).toHaveFocus()
  fireEvent.change(input, { target: { value: '   ' } })
  expect(button('Save changes')).toBeDisabled()
  fireEvent.submit(input.closest('form')!)
  expect(screen.getByText(inference)).toBeVisible()
  fireEvent.change(input, { target: { value: 'Discard this' } })
  fireEvent.click(button('Cancel'))
  expect(edit()).toHaveFocus()
  expect(row(inference).getByText('Inferred')).toBeVisible()
  await user.keyboard('{Enter}')
  fireEvent.change(screen.getByLabelText('Edit memory'), { target: { value: '  Short summaries  ' } })
  fireEvent.click(button('Save changes'))
  await screen.findByText('Short summaries')
  expect(row('Short summaries').getByRole('button', { name: 'Edit' })).toHaveFocus()
  expect(row('Short summaries').getByText('User-provided')).toBeVisible()
  expect(screen.queryByText(inference)).toBeNull()
  fireEvent.click(button('Appearance'))
  fireEvent.click(button('Memory'))
  expect(await screen.findByText('Short summaries')).toBeVisible()
  expect(JSON.stringify([localStorage, sessionStorage])).not.toContain('Short summaries')
})

it('T09 forget immediately hides the key and filters the original fixture on a fresh app mount', async () => {
  const app = open()
  await screen.findByText(preference)
  fireEvent.click(row(preference).getByRole('button', { name: 'Forget' }))
  expect(screen.queryByText(preference)).toBeNull()
  expect(await screen.findByText(/Memory forgotten/)).toHaveAttribute('aria-live', 'polite')
  expect(row(observation).getByRole('button', { name: 'Edit' })).toHaveFocus()
  const records = JSON.parse(sessionStorage.getItem(deletionKey)!)
  expect(records).toEqual([{ id: 'sample-1', forgotten_at_utc: expect.any(String) }])
  expect(new Date(records[0].forgotten_at_utc).toISOString()).toBe(records[0].forgotten_at_utc)
  expect(JSON.stringify([localStorage, sessionStorage])).not.toContain(preference)
  app.unmount()
  open()
  await screen.findByText(observation)
  expect(screen.queryByText(preference)).toBeNull()
})

it('T09 fails closed on an unreadable purge record instead of reseeding preview data', async () => {
  sessionStorage.setItem(deletionKey, '[{}]')
  open()
  expect(await screen.findByText(/deletion records could not be verified/i)).toBeVisible()
  expect(screen.queryByText(preference)).toBeNull()
  expect(screen.getByLabelText('New memory')).toBeDisabled()
  expect(sessionStorage.getItem(deletionKey)).toBe('[{}]')
})

it('pauses writes across panel switches, keeps Forget available and requires a fresh explicit add', async () => {
  open()
  await screen.findByText(preference)
  expect(toggle()).not.toBeChecked()
  const input = screen.getByLabelText('New memory')
  fireEvent.change(input, { target: { value: 'Never save this' } })
  fireEvent.click(toggle())
  expect(screen.getByText(banner)).toHaveAttribute('aria-live', 'polite')
  expect(button('Add')).toBeDisabled()
  expect(input).toBeDisabled()
  expect(input).toHaveValue('')
  fireEvent.change(input, { target: { value: 'Never save this' } })
  fireEvent.submit(input.closest('form')!)
  expect(row(preference).getByRole('button', { name: 'Edit' })).toBeDisabled()
  fireEvent.click(row(preference).getByRole('button', { name: 'Forget' }))
  await screen.findByText(/Memory forgotten/)
  expect(screen.getByLabelText('Search memory')).toHaveFocus()
  expect(screen.getByText(banner)).toBeVisible()
  fireEvent.click(button('Connections'))
  fireEvent.click(button('Memory'))
  await screen.findByText(observation)
  expect(toggle()).toBeChecked()
  fireEvent.click(toggle())
  expect(screen.queryByText(banner)).toBeNull()
  expect(screen.queryByText('Never save this')).toBeNull()
  expect(screen.getByLabelText('New memory')).toHaveValue('')
  fireEvent.change(screen.getByLabelText('New memory'), { target: { value: 'Use plain text' } })
  fireEvent.click(button('Add'))
  await screen.findByText('Use plain text')
  expect(row('Use plain text').getByText('User-provided')).toBeVisible()
  expect(row('Use plain text').getByText('On reload')).toBeVisible()
  expect(screen.queryByText(preference)).toBeNull()
})

it('keeps the local purge when session storage fills and retries only the deletion metadata', async () => {
  open()
  await screen.findByText(preference)
  const store = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw new DOMException('Storage is full', 'QuotaExceededError')
  })
  fireEvent.click(row(preference).getByRole('button', { name: 'Forget' }))
  expect(await screen.findByText(/may return on reload/)).toBeVisible()
  store.mockRestore()
  fireEvent.click(button('Connections'))
  fireEvent.click(button('Memory'))
  await screen.findByText(observation)
  expect(screen.queryByText(preference)).toBeNull()
  fireEvent.click(row(observation).getByRole('button', { name: 'Forget' }))
  await screen.findByText(/Memory forgotten/)
  expect(JSON.parse(sessionStorage.getItem(deletionKey)!)).toEqual([
    { id: 'sample-1', forgotten_at_utc: expect.any(String) },
    { id: 'sample-2', forgotten_at_utc: expect.any(String) },
  ])
})

it('Escape cancels an inline edit, and pausing drops an unconfirmed edit', async () => {
  open()
  await screen.findByText(observation)
  const edit = () => row(observation).getByRole('button', { name: 'Edit' })
  fireEvent.click(edit())
  fireEvent.keyDown(screen.getByLabelText('Edit memory'), { key: 'Escape' })
  expect(edit()).toHaveFocus()
  fireEvent.click(edit())
  fireEvent.change(screen.getByLabelText('Edit memory'), { target: { value: 'Unconfirmed' } })
  fireEvent.click(toggle())
  expect(screen.queryByLabelText('Edit memory')).toBeNull()
  expect(screen.getByText(observation)).toBeVisible()
  fireEvent.click(toggle())
  fireEvent.click(edit())
  expect(screen.getByLabelText('Edit memory')).toHaveValue(observation)
})
