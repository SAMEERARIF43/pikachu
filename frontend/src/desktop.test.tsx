import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { App } from './App'
import { defaults, readPrefs } from './desktop'
import { SampleRunner } from './runner'

const key = 'pebble.preferences'

it('recovers invalid preference fields without losing valid settings', () => {
  localStorage.setItem(
    key,
    JSON.stringify({
      name: null,
      color: 'not-a-color',
      petId: ['pebble'],
      size: 'enormous',
      hidden: true,
      reduced: true,
      plain: 'false',
      onTop: false,
      ready: true,
    }),
  )
  expect(readPrefs()).toEqual({
    ...defaults,
    hidden: true,
    reduced: true,
    onTop: false,
    ready: true,
  })
  render(<App runner={new SampleRunner({ instant: true })} />)
  fireEvent.click(screen.getByRole('button', { name: 'Run request' }))
  expect(screen.getByText('Private draft — Nothing sent')).toBeVisible()
})

it('falls back safely for malformed JSON and non-object values', () => {
  for (const value of ['{', 'null', '[]', '123', '"hello"']) {
    localStorage.setItem(key, value)
    expect(readPrefs()).toEqual(defaults)
  }
})

it('preserves valid saved preferences without copying unknown properties', () => {
  const saved = {
    name: 'Spot',
    color: '#aa6699',
    petId: 'custom:123',
    glasses: true,
    flower: true,
    plain: true,
    hidden: true,
    reduced: true,
    size: 'large',
    onTop: false,
    ready: true,
  }
  localStorage.setItem(key, JSON.stringify({ ...saved, unexpected: 'ignored' }))
  expect(readPrefs()).toEqual(saved)
})
