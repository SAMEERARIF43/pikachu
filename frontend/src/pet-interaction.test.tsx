import { invoke } from '@tauri-apps/api/core'
import type { EventCallback } from '@tauri-apps/api/event'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { App } from './App'
import { FloatingPet } from './desktop'
import { SampleRunner } from './runner'

const bridge = vi.hoisted(() => ({
  panel: new Set<EventCallback<string>>(),
  startDragging: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tauri-apps/api/core')>()),
  isTauri: () => true,
  invoke: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (event: string, handler: EventCallback<string>) => {
    if (event === 'panel') bridge.panel.add(handler)
    return () => bridge.panel.delete(handler)
  },
  emitTo: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ startDragging: bridge.startDragging }),
}))

const openPanelApp = () => render(<App runner={new SampleRunner({ instant: true })} />)
const button = (name: string) => screen.getByRole('button', { name })

function panelEvent(action: string) {
  expect(bridge.panel.size).toBe(1)
  act(() => {
    for (const handler of bridge.panel) handler({ event: 'panel', id: 1, payload: action })
  })
}

afterEach(() => vi.unstubAllGlobals())

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  vi.clearAllMocks()
  bridge.panel.clear()
})

it('requests a visible pet on the first run before onboarding and never requests panel activation', async () => {
  openPanelApp()
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('configure_pet', { size: 'medium', hidden: false, onTop: true }),
  )
  expect(invoke).not.toHaveBeenCalledWith('launch')
})

it('restores size, visibility and always-on-top preferences, including a tray restore after restart', async () => {
  const first = openPanelApp()
  fireEvent.click(button('Settings'))
  fireEvent.change(screen.getByLabelText('Pet size'), { target: { value: 'large' } })
  fireEvent.click(screen.getByLabelText('Always on top'))
  fireEvent.click(screen.getByLabelText('Hide pet'))
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('configure_pet', { size: 'large', hidden: true, onTop: false }),
  )
  first.unmount()
  vi.mocked(invoke).mockClear()

  openPanelApp()
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('configure_pet', { size: 'large', hidden: true, onTop: false }),
  )
  panelEvent('visibility')
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('configure_pet', { size: 'large', hidden: false, onTop: false }),
  )
  expect(invoke).not.toHaveBeenCalledWith('launch')
})

it('distinguishes a native drag from a click and opens the panel on the next click', () => {
  render(<FloatingPet />)
  const pet = button('Open Pebble')
  pet.setPointerCapture = vi.fn()
  const down = { pointerId: 1, buttons: 1, clientX: 100, clientY: 75 }
  fireEvent.pointerDown(pet, down)
  fireEvent.pointerMove(pet, { ...down, clientX: 120 })
  fireEvent.pointerUp(pet, { ...down, buttons: 0, clientX: 120 })
  fireEvent.click(pet)
  expect(bridge.startDragging).toHaveBeenCalledTimes(1)
  expect(invoke).not.toHaveBeenCalledWith('launch')

  fireEvent.pointerDown(pet, down)
  fireEvent.pointerMove(pet, { ...down, clientX: 101 })
  fireEvent.pointerUp(pet, { ...down, buttons: 0, clientX: 101 })
  fireEvent.click(pet)
  expect(bridge.startDragging).toHaveBeenCalledTimes(1)
  expect(invoke).toHaveBeenCalledWith('launch')
})

it('ignores secondary-button movement and cancels an interrupted primary gesture', () => {
  render(<FloatingPet />)
  const pet = button('Open Pebble')
  pet.setPointerCapture = vi.fn()
  fireEvent.pointerDown(pet, { pointerId: 1, button: 2, buttons: 2, clientX: 30 })
  fireEvent.pointerMove(pet, { pointerId: 1, buttons: 2, clientX: 80 })
  fireEvent.pointerUp(pet, { pointerId: 1, button: 2, buttons: 0, clientX: 80 })
  fireEvent.pointerDown(pet, { pointerId: 2, button: 0, buttons: 1, clientX: 30 })
  fireEvent.pointerCancel(pet, { pointerId: 2 })
  fireEvent.pointerMove(pet, { pointerId: 2, buttons: 1, clientX: 80 })
  expect(bridge.startDragging).not.toHaveBeenCalled()
  expect(invoke).not.toHaveBeenCalledWith('launch')
})

it('accepts a second drag or click when GTK consumed the previous pointer release', () => {
  render(<FloatingPet />)
  const pet = button('Open Pebble')
  const press = { button: 0, buttons: 1, clientX: 40, clientY: 40 }
  fireEvent.pointerDown(pet, { ...press, pointerId: 1 })
  fireEvent.mouseDown(pet, press)
  fireEvent.pointerMove(pet, { ...press, pointerId: 1, clientX: 60 })
  fireEvent.mouseMove(pet, { ...press, clientX: 60 })
  expect(bridge.startDragging).toHaveBeenCalledTimes(1)

  fireEvent.mouseDown(pet, press)
  fireEvent.mouseMove(pet, { ...press, clientY: 65 })
  fireEvent.mouseUp(pet)
  fireEvent.click(pet)
  expect(bridge.startDragging).toHaveBeenCalledTimes(2)
  expect(invoke).not.toHaveBeenCalledWith('launch')

  fireEvent.mouseDown(pet, press)
  fireEvent.mouseUp(pet)
  fireEvent.click(pet)
  expect(invoke).toHaveBeenCalledWith('launch')
})

it('only moves for the pressed pointer with the primary button still down', () => {
  render(<FloatingPet />)
  const pet = button('Open Pebble')
  const down = { pointerId: 3, button: 0, buttons: 1, clientX: 20 }
  fireEvent.pointerDown(pet, down)
  fireEvent.pointerMove(pet, { ...down, pointerId: 4, clientX: 80 })
  fireEvent.pointerMove(pet, { ...down, buttons: 2, clientX: 80 })
  fireEvent.pointerMove(pet, { ...down, clientX: 24 })
  expect(bridge.startDragging).not.toHaveBeenCalled()
  fireEvent.pointerMove(pet, { ...down, clientX: 25 })
  expect(bridge.startDragging).toHaveBeenCalledTimes(1)
})

it('dismisses only the panel and can run the offline sample when reopened', async () => {
  localStorage.setItem('pebble.preferences', JSON.stringify({ ready: true }))
  openPanelApp()
  panelEvent('launcher')
  fireEvent.click(button('Dismiss launcher'))
  expect(invoke).toHaveBeenCalledWith('dismiss')
  expect(invoke).not.toHaveBeenCalledWith('configure_pet', expect.objectContaining({ hidden: true }))

  panelEvent('launcher')
  fireEvent.click(button('Run request'))
  expect(await screen.findByRole('heading', { name: 'Northwind review' })).toBeVisible()
  expect(screen.getByText('Private draft — Nothing sent')).toBeVisible()
})

it('accepts keyboard activation after an interrupted drag', () => {
  render(<FloatingPet />)
  const pet = button('Open Pebble')
  fireEvent.pointerCancel(pet)
  fireEvent.keyDown(pet, { key: 'Enter' })
  fireEvent.click(pet)
  expect(invoke).toHaveBeenCalledWith('launch')
})
