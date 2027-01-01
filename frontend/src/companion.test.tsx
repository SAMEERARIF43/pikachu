import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { App } from './App'
import { readPrefs } from './desktop'
import { SampleRunner } from './runner'

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  panel: (_event: { payload: string }) => {},
}))

vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/core')>()),
  isTauri: () => true,
  invoke: native.invoke,
}))
vi.mock('@tauri-apps/api/event', () => ({
  emitTo: async () => {},
  listen: async (name: string, callback: typeof native.panel) => {
    if (name === 'panel') native.panel = callback
    return () => {}
  },
}))

beforeEach(() => {
  native.invoke.mockReset().mockResolvedValue(false)
})

it('restores a hidden pet from the desktop without completing onboarding', () => {
  localStorage.setItem('pebble.preferences', JSON.stringify({ hidden: true, size: 'small' }))
  render(<App />)
  act(() => native.panel({ payload: 'show-pet' }))
  expect(readPrefs()).toMatchObject({ hidden: false, ready: false, size: 'small' })
  expect(screen.getByRole('button', { name: 'Try sample' })).toBeVisible()
})

it('keeps the current workspace and job when the pet is removed and restored', () => {
  const runner = new SampleRunner({ instant: true })
  render(<App runner={runner} />)
  fireEvent.click(screen.getByRole('button', { name: 'Try sample' }))
  const task = runner.tasks[0]
  fireEvent.click(screen.getByRole('button', { name: 'Remove from screen' }))
  expect(native.invoke).toHaveBeenLastCalledWith(
    'configure_pet',
    expect.objectContaining({ hidden: true }),
  )
  expect(readPrefs().hidden).toBe(true)
  act(() => native.panel({ payload: 'show-pet' }))
  expect(native.invoke).toHaveBeenLastCalledWith(
    'configure_pet',
    expect.objectContaining({ hidden: false }),
  )
  act(() => native.panel({ payload: 'hide-pet' }))
  expect(readPrefs().hidden).toBe(true)
  expect(runner.tasks[0]).toBe(task)
  expect(screen.getByText('Private draft — Nothing sent')).toBeVisible()
  expect(native.invoke).not.toHaveBeenCalledWith('dismiss')
})

it('shows the tray fallback when the restore shortcut is unavailable', async () => {
  native.invoke.mockResolvedValue(true)
  render(<App />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Ctrl+Shift+P unavailable')
  expect(screen.getByRole('button', { name: 'Try sample' })).toBeEnabled()
})

it('clears the native mask before a failed appearance refresh', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  const { FloatingPet } = await import('./desktop')
  const decode = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  try {
    await act(async () => {
      render(<FloatingPet />)
    })
    expect(native.invoke).toHaveBeenCalledWith('pet_mask', { mask: null })
    expect(decode).toHaveBeenCalled()
  } finally {
    decode.mockRestore()
    vi.unstubAllGlobals()
  }
})
