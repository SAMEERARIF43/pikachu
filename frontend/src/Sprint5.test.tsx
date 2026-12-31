import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { App } from './App'
import { readPrefs } from './desktop'
import { SampleRunner, type Task } from './runner'

const button = (name: string) => screen.getByRole('button', { name })
const warning = 'Unsupported claim flagged — not backed by authorized sources'
const instant = () => new SampleRunner({ instant: true })

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Error('Preview must stay offline')))
  vi.spyOn(console, 'error')
})
afterEach(() => {
  try {
    expect(fetch).not.toHaveBeenCalled()
    expect(console.error).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})

it('T10 navigates a hidden, static Northwind run and stops the local agent without approving', async () => {
  localStorage.setItem('pebble.preferences', JSON.stringify({ hidden: true, plain: true }))
  const user = userEvent.setup()
  const { container } = render(<App runner={instant()} />)
  async function press(target: HTMLElement) {
    for (let i = 0; i < 35 && document.activeElement !== target; i++) await user.tab()
    expect(target).toHaveFocus()
    await user.keyboard('{Enter}')
  }
  await press(button('Try sample'))
  expect(container.querySelector('.pet, .plain')).toBeNull()
  await press(button('Inspect evidence (3)'))
  expect(within(screen.getByRole('region', { name: 'Verified Evidence' }))
    .getByText(/Correction for Northwind/)).toBeVisible()
  expect(screen.getByText('Private draft — Nothing sent')).toBeVisible()
  expect(screen.queryByRole('button', { name: /^send$/i })).toBeNull()
  const subject = screen.getByLabelText('Subject')
  for (let i = 0; i < 10 && document.activeElement !== subject; i++) await user.tab()
  expect(subject).toHaveFocus()
  await user.keyboard('{End} revised')
  await press(button('Save privately'))
  expect(screen.getByDisplayValue(/revised$/)).toBeVisible()
  await press(button('Agent preview'))
  await press(button('Start local preview'))
  await screen.findByRole('button', { name: 'Stop / Kill' })
  expect(button('Stop / Kill')).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(await screen.findByText('Local preview stopped')).toHaveAttribute('aria-live', 'polite')
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
})

it('T10 persists plain icon independently of reduced motion and labels the skip destination', () => {
  const view = render(<App runner={instant()} />)
  expect(screen.getByRole('link', { name: 'Skip to workspace' })).toHaveAttribute('href', '#workspace')
  expect(screen.getByRole('main', { name: 'Pebble workspace' })).toHaveAttribute('id', 'workspace')
  fireEvent.click(button('Settings'))
  fireEvent.click(screen.getByLabelText('Reduced motion'))
  expect(readPrefs().reduced).toBe(true)
  expect(view.container.querySelector('.frame')).toHaveClass('reduced')
  fireEvent.click(screen.getByLabelText('Reduced motion'))
  fireEvent.click(screen.getByLabelText('Plain icon'))
  expect(readPrefs()).toMatchObject({ plain: true, reduced: false })
  view.unmount()
  const restored = render(<App runner={instant()} />)
  expect(restored.container.querySelector('.frame')).toHaveClass('reduced')
  expect(restored.container.querySelector('.plain')).toHaveAttribute('aria-hidden', 'true')
  expect(restored.container.querySelector('.hero .pet')).toBeNull()
})

function preview(seed: (task: Task) => void) {
  const runner = instant()
  const task = runner.submit('standard', 'local-only')
  seed(task)
  vi.spyOn(runner, 'submit').mockReturnValue(task)
  render(<App runner={runner} />)
  fireEvent.click(button('Try sample'))
  return task
}

it('T11 keeps verified Calendar work separate from missing email without claiming a budget limit', () => {
  render(<App runner={instant()} />)
  fireEvent.click(button('Skip'))
  fireEvent.click(button('Revoked Gmail'))
  const report = screen.getByRole('region', { name: 'Work summary' })
  expect(report).toHaveTextContent('Verified work')
  expect(report).toHaveTextContent(/Calendar/)
  expect(report).toHaveTextContent('Not completed / limit reached')
  expect(report).toHaveTextContent(/email/i)
  expect(report).not.toHaveTextContent(/budget exhausted/i)
  expect(button('Reconnect Gmail')).toBeEnabled()
})

it.each([
  ['job.job_deadline', 'Time limit reached'],
  ['job.step_timeout', 'Step time limit reached'],
  ['job.step_limit', 'Step limit reached'],
  ['job.daily_provider', 'Daily provider budget exhausted'],
  ['job.spend_limit', 'Spend limit reached'],
])('T11 treats %s as incomplete even alongside a completion marker', (key, reason) => {
  preview((task) => {
    const event = task.events.at(-1)!
    event.type = 'partial'
    event.display_key = key
  })
  const report = screen.getByRole('region', { name: 'Work summary' })
  expect(report).toHaveTextContent('Verified work')
  expect(report).toHaveTextContent(reason)
  expect(screen.queryByText('completed')).toBeNull()
  expect(screen.queryByText('Brief verified')).toBeNull()
  expect(screen.queryByText(/No gaps/)).toBeNull()
  expect(screen.getByRole('button', { name: 'Needs attention 1' })).toBeVisible()
})

it('ignores old limits from superseded revisions and keeps agenda separate from verified facts', () => {
  preview((task) => {
    task.job.version = 2
    task.brief!.revision = 2
    task.brief!.draft!.revision = 2
    task.events.forEach((event) => { event.revision = 2 })
    Object.assign(task.events[0]!, { revision: 1, type: 'failed', display_key: 'job.job_deadline' })
  })
  expect(screen.getByText('completed')).toBeVisible()
  expect(screen.queryByRole('region', { name: 'Work summary' })).toBeNull()
  expect(screen.getByText('Suggested agenda').closest('section')).not.toBe(
    screen.getByRole('region', { name: 'Verified Evidence' }),
  )
})

it('T11 never announces a complete brief for a partial snapshot', () => {
  preview((task) => { task.job.state = 'partial' })
  expect(screen.getByRole('region', { name: 'Work summary' })).toBeVisible()
  expect(screen.queryByText(/Brief verified/)).toBeNull()
  expect(screen.queryByText(/No gaps/)).toBeNull()
})

it('T11 reports a provider timeout before any evidence without inventing verified work', () => {
  preview((task) => {
    task.brief = null
    task.meeting = null
    task.sources.clear()
    task.job.state = 'failed'
    task.events = [{ ...task.events[0]!, type: 'failed', display_key: 'job.provider_timeout' }]
  })
  const report = screen.getByRole('region', { name: 'Work summary' })
  expect(report).toHaveTextContent('No verified results available.')
  expect(report).toHaveTextContent('Provider time limit reached')
  expect(screen.queryByText(/Check local storage/)).toBeNull()
})

it.each(['unavailable ID', 'empty IDs', 'flagged', 'fabricated text', 'fabricated excerpt'])(
  'T12 withholds a seeded unsupported decision (%s) across detail and history', (reason) => {
    preview((task) => {
      const decision = task.brief!.last_decision!
      if (reason === 'fabricated text') decision.statement = 'Unverified price promise'
      if (reason === 'fabricated excerpt') task.brief!.evidence[1]!.excerpt = 'Unverified price promise'
      if (reason === 'unavailable ID') decision.source_ids = ['foreign-id']
      if (reason === 'empty IDs') decision.source_ids = []
      if (reason === 'flagged') Object.assign(decision, { verified: false })
    })
    expect(screen.getByText(warning)).toBeVisible()
    expect(screen.queryByText('Unverified price promise')).toBeNull()
    expect(screen.queryByRole('region', { name: 'Verified Evidence' })).toBeNull()
    expect(screen.queryByText('Brief verified')).toBeNull()
    expect(screen.queryByText('completed')).toBeNull()
    expect(screen.queryByLabelText('Message')).toBeNull()
    fireEvent.click(button('Back to activity'))
    expect(screen.getByRole('heading', { name: 'Needs attention' })).toBeVisible()
    expect(screen.queryByText('completed')).toBeNull()
  },
)

it('T12 identifies an unsupported commitment rejected before sample persistence', () => {
  vi.useFakeTimers()
  const runner = new SampleRunner()
  render(<App runner={runner} />)
  fireEvent.click(button('Try sample'))
  const task = runner.tasks[0]!
  task.result!.commitments[0]!.source_ids = ['not-retrieved']
  act(() => vi.runAllTimers())
  expect(screen.getByText(warning)).toBeVisible()
  expect(task.job.state).toBe('failed')
  expect(sessionStorage.getItem('pebble.brief.' + task.job.job_id)).toBeNull()
  expect(task.marks.t_verified_completion).toBeUndefined()
})

it('T12 accepts a runtime Calendar match time while preserving verified mail evidence', () => {
  preview((task) => {
    task.brief!.evidence[0]!.timestamp_utc = '2026-12-31T18:48:01.001Z'
  })
  expect(screen.getByText('completed')).toBeVisible()
  expect(screen.getByText(/Delivery moved from Friday/)).toBeVisible()
  expect(screen.queryByText(warning)).toBeNull()
})

it('T12 keeps a pending sample output independent of the trusted decision', () => {
  vi.useFakeTimers()
  const runner = new SampleRunner()
  render(<App runner={runner} />)
  fireEvent.click(button('Try sample'))
  runner.tasks[0]!.result!.last_decision!.statement = 'Unverified price promise'
  act(() => vi.runAllTimers())
  expect(screen.getByText(warning)).toBeVisible()
  expect(screen.queryByText('Unverified price promise')).toBeNull()
})

it.each(['flagged', 'altered'])('T12 withholds %s Calendar-only evidence', (reason) => {
  const runner = instant()
  const task = runner.submit('revoked-gmail', 'local-only')
  const calendar = task.brief!.evidence[0]!
  if (reason === 'flagged') Object.assign(calendar, { flagged: true })
  else calendar.excerpt = 'Unverified price promise'
  vi.spyOn(runner, 'submit').mockReturnValue(task)
  render(<App runner={runner} />)
  fireEvent.click(button('Try sample'))
  expect(screen.getByText(warning)).toBeVisible()
  expect(screen.queryByRole('region', { name: 'Verified Evidence' })).toBeNull()
  expect(screen.queryByText('Unverified price promise')).toBeNull()
})
