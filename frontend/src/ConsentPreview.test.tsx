import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { App } from './App'
import { SampleRunner } from './runner'
import { scopes } from './workspace'

const button = (name: string) => screen.getByRole('button', { name })
function noSend() {
  expect(screen.queryByRole('button', { name: /\bsend\b/i })).toBeNull()
}
function click(name: string) {
  fireEvent.click(button(name))
  noSend()
}
function start(instant = true) {
  const runner = new SampleRunner({ instant })
  render(<App runner={runner} />)
  return runner
}

beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(Error('Unexpected network request'))
  vi.spyOn(window, 'open').mockReturnValue(null)
  vi.spyOn(console, 'error')
})
afterEach(() => {
  try {
    expect(fetch).not.toHaveBeenCalled()
    expect(window.open).not.toHaveBeenCalled()
    expect(console.error).not.toHaveBeenCalled()
  } finally {
    vi.restoreAllMocks()
  }
})

it('keeps each read-only preview off until explicitly chosen, without granting Google access', async () => {
  const user = userEvent.setup()
  start()
  click('Connect account')
  const card = (name: string) => within(screen.getByRole('article', { name }))
  for (const name of ['Google Calendar', 'Gmail']) {
    expect(card(name).getByText('Preview off')).toBeVisible()
  }
  button('Preview Google Calendar').focus()
  await user.keyboard('{Enter}')
  expect(screen.getByText(/system browser/i)).toBeVisible()
  expect(screen.getByText('Google sign-in preview')).toHaveFocus()
  noSend()
  await user.tab()
  expect(button('Review Google Calendar access')).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(screen.getByText(scopes.calendar)).toBeVisible()
  expect(screen.queryByText(scopes.gmail)).toBeNull()
  expect(screen.getByText(/No creating or changing events/)).toBeVisible()
  click('Allow Google Calendar in preview')
  expect(card('Google Calendar').getByText('Preview on')).toBeVisible()
  expect(card('Gmail').getByText('Preview off')).toBeVisible()
  click('Preview Gmail')
  click('Review Gmail access')
  expect(screen.getByText(scopes.gmail)).toBeVisible()
  expect(screen.queryByText(scopes.calendar)).toBeNull()
  expect(screen.getByText(/No sending, changing or deleting mail/)).toBeVisible()
  click('Allow Gmail in preview')
  expect(card('Gmail').getByText('Preview on')).toBeVisible()
  click('Turn off Gmail preview')
  expect(card('Google Calendar').getByText('Preview on')).toBeVisible()
  expect(card('Gmail').getByText('Preview off')).toBeVisible()
  expect(screen.queryByText('Connected')).toBeNull()
  click('Done')
  click('Connect account')
  expect(card('Google Calendar').getByText('Preview off')).toBeVisible()
})

it.each(['sign-in', 'Google Calendar', 'Gmail'])('cancels %s without changing the open Northwind sample', async (step) => {
  const user = userEvent.setup()
  const runner = start()
  click('Try sample')
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'A local edit' } })
  const before = structuredClone(runner.tasks)
  click('Settings')
  click('Connections')
  const service = step === 'sign-in' ? 'Google Calendar' : step
  click('Preview ' + service)
  if (step !== 'sign-in') click('Review ' + service + ' access')
  if (step === 'Gmail') await user.keyboard('{Escape}')
  else click('Cancel')
  expect(button('Preview ' + service)).toHaveFocus()
  expect(screen.getByText(/Preview cancelled/)).toHaveAttribute('aria-live', 'polite')
  click('Done')
  expect(screen.getByRole('heading', { name: 'Northwind review' })).toBeVisible()
  expect(screen.getByLabelText('Message')).toHaveValue('A local edit')
  expect(runner.tasks).toEqual(before)
})

it('T04 keeps Calendar evidence and unknown email through cancel and calendar-only completion', () => {
  const runner = start()
  click('Skip')
  click('Revoked Gmail')
  const task = runner.tasks[0]!
  const before = structuredClone(task)
  click('Inspect evidence (1)')
  click('Reconnect Gmail')
  click('Review Gmail access')
  expect(screen.getByText(scopes.gmail)).toBeVisible()
  expect(screen.getByText(/Calendar · northwind/)).toBeVisible()
  expect(screen.getByText(/Email context is unavailable/)).toBeVisible()
  click('Cancel')
  expect(button('Reconnect Gmail')).toHaveFocus()
  expect(task).toEqual(before)
  click('Finish calendar only')
  expect(screen.getByRole('heading', { name: 'Northwind review' })).toHaveFocus()
  expect(task.job.state).toBe('completed')
  expect(task.brief?.evidence).toEqual(before.brief?.evidence)
  expect(task.brief?.last_decision).toBeNull()
  expect(task.brief?.commitments).toEqual([])
  expect(screen.getByText(/Email context is unavailable/)).toBeVisible()
  expect(screen.queryByText(/Delivery moved|Private draft|Correction for Northwind/)).toBeNull()
  expect(screen.queryByRole('button', { name: 'Reconnect Gmail' })).toBeNull()
})

it('T04 requires explicit Gmail preview consent before using fictional messages and the private editor', () => {
  const runner = start()
  click('Skip')
  click('Revoked Gmail')
  const task = runner.tasks[0]!
  click('Reconnect Gmail')
  expect(screen.getByText(/system browser/i)).toBeVisible()
  click('Review Gmail access')
  expect(task.job.state).toBe('partial')
  expect(screen.queryByLabelText('Message')).toBeNull()
  click('Allow Gmail in preview')
  expect(screen.getByRole('heading', { name: 'Northwind review' })).toHaveFocus()
  expect(screen.getByText(/fictional Northwind messages/i)).toBeVisible()
  expect(screen.getByText(/Delivery moved from Friday/)).toBeVisible()
  expect(screen.getAllByText('Private draft — Nothing sent')).toHaveLength(1)
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Only a draft' } })
  click('Save privately')
  expect(task.brief?.draft?.body).toBe('Only a draft')
  expect(screen.getByLabelText('Message')).toBeEnabled()
})

it('T04 keeps the confirmed meeting visible during calendar-only recovery on real runner delays', () => {
  vi.useFakeTimers()
  try {
    start(false)
    click('Skip')
    click('Revoked Gmail')
    act(() => vi.runAllTimers())
    click('Finish calendar only')
    expect(screen.getByRole('heading', { name: 'Northwind review' })).toBeVisible()
    act(() => vi.runAllTimers())
    expect(screen.getByText('completed')).toBeVisible()
    noSend()
  } finally {
    vi.useRealTimers()
  }
})
