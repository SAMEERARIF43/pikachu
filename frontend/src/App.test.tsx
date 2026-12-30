import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { App } from './App'
import { SampleRunner } from './runner'
import { readPrefs } from './desktop'
import { VectorPet, colors, type Pose } from './Pet'

const button = (name: string) => screen.getByRole('button', { name })
const instant = () => new SampleRunner({ instant: true })

it('commits visible feedback in under 100 ms before the first receipt', () => {
  vi.useFakeTimers()
  try {
    const runner = new SampleRunner()
    render(<App runner={runner} />)
    fireEvent.click(button('Try sample'))
    const first = runner.tasks[0]!
    expect(screen.getByText('sending')).toBeVisible()
    expect(first.marks.t_first_visual_reaction! - first.marks.t_submit).toBeLessThan(100)
    expect(first.marks.t_confirmed_receipt).toBeUndefined()
    act(() => vi.advanceTimersByTime(700))
    fireEvent.click(button('Pause'))
    expect(screen.getByText('paused')).toBeVisible()
    fireEvent.click(button('Resume'))
    fireEvent.click(button('Stop'))
    act(() => vi.runAllTimers())
    expect(first.job.state).toBe('stopped')
    expect(screen.queryByText(/Private draft/)).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

it('T10: a keyboard-only user can hide the pet, run a sample, inspect sources and switch modes', async () => {
  const user = userEvent.setup()
  const { container } = render(<App runner={instant()} />)
  async function reach(target: HTMLElement) {
    for (let i = 0; i < 30 && document.activeElement !== target; i++) await user.tab()
    expect(target).toHaveFocus()
  }
  async function press(target: HTMLElement) {
    await reach(target)
    await user.keyboard('{Enter}')
  }
  await press(button('Settings'))
  await reach(screen.getByLabelText('Hide pet'))
  await user.keyboard(' ')
  await reach(screen.getByLabelText('Reduced motion'))
  await user.keyboard(' ')
  await user.keyboard('{Escape}')
  expect(container.querySelector('.pet')).toBeNull()
  await press(button('Try sample'))
  expect(screen.getByRole('heading', { name: 'Northwind review' })).toBeVisible()
  await press(screen.getByText('Inspect evidence (3)'))
  const inspector = container.querySelector<HTMLElement>('#evidence')!
  expect(inspector).toBeVisible()
  expect(screen.getByText('Inspect evidence (3)')).toHaveAttribute('aria-expanded', 'true')
  expect(within(inspector).getByText(/Correction for Northwind/)).toBeVisible()
  expect(inspector).not.toHaveTextContent(/Alex Lee|alpine/i)
  await press(button('Settings'))
  await reach(screen.getByLabelText('Plain icon'))
  await user.keyboard(' ')
  await user.keyboard('{Escape}')
  expect(readPrefs()).toMatchObject({ hidden: true, reduced: true, plain: true })
  expect(screen.getByText('Private draft — Nothing sent')).toBeVisible()
  await reach(screen.getByLabelText('Subject'))
  await user.keyboard('{End} revised')
  await press(button('Save privately'))
  expect(screen.getByDisplayValue(/agenda revised/)).toBeVisible()
})

it('opens the launcher, supports newlines and Enter, and handles ambiguity before mail', async () => {
  const user = userEvent.setup()
  render(<App runner={instant()} />)
  await user.click(button('Skip'))
  const request = screen.getByLabelText('Sample request')
  expect(request).toHaveFocus()
  await user.keyboard('two meetings{Shift>}{Enter}{/Shift}today')
  expect(request).toHaveValue('two meetings\ntoday')
  await user.keyboard('{Enter}')
  expect(screen.getByText('Which meeting?')).toBeVisible()
  expect(screen.queryByText(/Checking sample messages/)).toBeNull()
  await user.click(screen.getByRole('button', { name: /Northwind review/ }))
  expect(screen.getByText(/Delivery moved from Friday/)).toBeVisible()
  await user.keyboard('{Control>}{Shift>}[Space]{/Shift}{/Control}')
  expect(screen.getByLabelText('Sample request')).toHaveFocus()
  await user.keyboard('{Escape}')
  expect(screen.getByText('Private draft — Nothing sent')).toBeVisible()
})

it('shows a partial result with both recovery actions and no invented commitments', () => {
  render(<App runner={instant()} />)
  fireEvent.click(button('Skip'))
  fireEvent.click(button('Revoked Gmail'))
  expect(screen.getByText('partial')).toBeVisible()
  expect(screen.getByText(/Gmail access revoked\. Email commitments are unknown/)).toBeVisible()
  expect(button('Reconnect Gmail')).toBeEnabled()
  fireEvent.click(button('Finish calendar only'))
  expect(screen.getByText('completed')).toBeVisible()
  expect(screen.getByRole('heading', { name: 'Northwind review' })).toBeVisible()
  expect(screen.queryByText(/Private draft/)).toBeNull()
})

it('shows only Alpine evidence after the redirect and supports copy and discard', async () => {
  const user = userEvent.setup()
  render(<App runner={instant()} />)
  await user.click(button('Skip'))
  await user.click(button('Changed intent'))
  expect(screen.getByRole('heading', { name: 'Alpine review' })).toBeVisible()
  expect(screen.queryByText(/Northwind/)).toBeNull()
  await user.click(button('Copy'))
  expect(await navigator.clipboard.readText()).toMatch(/packaging samples/)
  await user.click(button('Discard'))
  await user.click(button('Yes, discard'))
  expect(screen.queryByLabelText('Subject')).toBeNull()
  expect(screen.getByText('Draft discarded. Nothing sent.')).toBeVisible()
})

it('Escape leaves active jobs running and Activity displays queue position', () => {
  vi.useFakeTimers()
  try {
    const runner = new SampleRunner()
    render(<App runner={runner} />)
    fireEvent.click(button('Try sample'))
    for (const sample of ['Meeting brief', 'Changed intent']) {
      fireEvent.click(button('Open launcher'))
      fireEvent.click(button(sample))
    }
    fireEvent.click(button('Open launcher'))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByText(/Waiting in queue/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Active 3' }))
    expect(screen.getByText('Queue position 1')).toBeVisible()
    act(() => vi.runAllTimers())
    expect(runner.tasks.every((t) => t.job.state === 'completed')).toBe(true)
  } finally {
    vi.useRealTimers()
  }
})

it('renders all eight poses with no remote art', () => {
  for (const pose of [
    'neutral',
    'attentive',
    'working',
    'waiting',
    'question',
    'success',
    'error',
    'sleeping',
  ] as Pose[]) {
    const { container, unmount } = render(<VectorPet pose={pose} color={colors.Mint} />)
    expect(container.querySelector('svg')).toHaveClass(pose)
    expect(container.querySelector('[href]')).toBeNull()
    unmount()
  }
})

it('hands the launcher back to the selected private draft without sending or restarting', () => {
  const runner = instant()
  render(<App runner={runner} />)
  fireEvent.click(button('Try sample'))
  fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Local edit' } })
  fireEvent.click(button('Open launcher'))
  expect(button('Privacy Pause')).toBeDisabled()
  expect(button('Mute Microphone')).toBeDisabled()
  fireEvent.click(button('Hide pet'))
  expect(readPrefs().hidden).toBe(true)
  fireEvent.click(button('Open Workspace'))
  expect(screen.getByLabelText('Subject')).toHaveValue('Local edit')
  expect(screen.getByText('Private draft — Nothing sent')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Send' })).toBeNull()
  expect(runner.tasks).toHaveLength(1)
})
