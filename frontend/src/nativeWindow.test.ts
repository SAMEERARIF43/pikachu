import config from '../../backend/native/tauri.conf.json'
import { expect, it } from 'vitest'

const windows = config.app.windows

it('keeps the interaction panel hidden at startup', () => {
  expect(windows.find(({ label }) => label === 'main')).toMatchObject({
    visible: false,
    focus: false,
  })
})

it('declares a frameless transparent pet that can appear without taking keyboard focus', () => {
  expect(windows.find(({ label }) => label === 'pet')).toMatchObject({
    focus: false,
    focusable: false,
    transparent: true,
    decorations: false,
    skipTaskbar: true,
  })
})
