import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'
import { App } from './App'
import { SampleRunner } from './runner'

const openApp = () => render(<App runner={new SampleRunner({ instant: true })} />)
const button = (name: string) => screen.getByRole('button', { name })
const toggle = (name: string) => screen.getByRole('checkbox', { name })

it('selects each starter from Welcome and updates the name and pressed state', async () => {
  const user = userEvent.setup()
  openApp()
  const starters = screen.getAllByRole('button', { name: /^Select / })
  expect(starters.map((s) => s.getAttribute('aria-label'))).toEqual(
    expect.arrayContaining([
      'Select Pebble',
      'Select Spark',
      'Select Cloud',
      'Select Ember',
      'Select Byte',
    ]),
  )
  for (const starter of starters) {
    await user.click(starter)
    const name = starter.getAttribute('aria-label')!.slice('Select '.length)
    expect(screen.getByLabelText('Pet name')).toHaveValue(name)
    expect(screen.getByRole('button', { name: /^Select /, pressed: true })).toBe(starter)
  }
})

it('restores the chosen starter, custom name and accessories after a local restart', async () => {
  const user = userEvent.setup()
  const { unmount } = openApp()
  await user.click(button('Select Spark'))
  await user.click(button('Settings'))
  const input = screen.getByLabelText('Pet name')
  await user.clear(input)
  await user.type(input, 'Sunny')
  for (const label of ['Glasses', 'Flower']) {
    await user.click(toggle(label))
    expect(toggle(label)).toBeChecked()
  }
  unmount()

  openApp()
  await user.click(button('Settings'))
  expect(button('Select Spark')).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByLabelText('Pet name')).toHaveValue('Sunny')
  expect(toggle('Glasses')).toBeChecked()
  expect(toggle('Flower')).toBeChecked()
})

it('T10 keeps pet switching and plain mode keyboard-accessible while hidden', async () => {
  localStorage.setItem('pebble.preferences', JSON.stringify({ hidden: true }))
  const user = userEvent.setup()
  const { container } = openApp()
  async function activate(target: HTMLElement, key = '{Enter}', shift = false) {
    for (let i = 0; i < 50 && document.activeElement !== target; i++) await user.tab({ shift })
    expect(target).toHaveFocus()
    await user.keyboard(key)
  }
  await activate(button('Settings'), '{Enter}', true)
  expect(toggle('Hide pet')).toBeChecked()
  expect(container.querySelector('.pet')).toBeNull()
  await activate(button('Select Spark'))
  await activate(toggle('Plain icon'), ' ')
  await user.keyboard('{Escape}')
  expect(container.querySelector('.pet')).toBeNull()

  await activate(button('Settings'), '{Enter}', true)
  expect(button('Select Spark')).toHaveAttribute('aria-pressed', 'true')
  expect(toggle('Hide pet')).toBeChecked()
  expect(toggle('Plain icon')).toBeChecked()
  expect(container.querySelector('.pet')).toBeNull()
})
