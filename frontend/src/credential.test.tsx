import { invoke } from '@tauri-apps/api/core'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { RunnerSettings } from './RunnerSettings'
import { credential } from './desktop'

vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tauri-apps/api/core')>()),
  isTauri: () => true,
  invoke: vi.fn(),
}))

const base = 'http://127.0.0.1:8000'

function loadSaved() {
  const apply = vi.fn()
  render(
    <RunnerSettings
      config={{ enabled: true, base, scope: 'test', token: 'previous' }}
      apply={apply}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Load saved token' }))
  return apply
}

it('preserves a missing native credential as null', async () => {
  vi.mocked(invoke).mockResolvedValueOnce(null)
  await expect(credential(base, 'load')).resolves.toBeNull()
  expect(invoke).toHaveBeenCalledWith('credential', { base, operation: 'load', token: null })
})

it('clears the input without a vault error or automatic sign-in when no token exists', async () => {
  vi.mocked(invoke).mockResolvedValueOnce(null)
  const apply = loadSaved()
  expect(await screen.findByText('No saved token for this API origin.')).toBeVisible()
  expect(screen.getByLabelText('Bearer token')).toHaveValue('')
  expect(screen.queryByText(/Secure storage unavailable/)).toBeNull()
  expect(apply).not.toHaveBeenCalled()
})

it('reports real vault failures without exposing the underlying error or applying a token', async () => {
  vi.mocked(invoke).mockRejectedValueOnce(new Error('private OS detail'))
  const apply = loadSaved()
  expect(await screen.findByText(/Secure storage unavailable/)).toBeVisible()
  expect(screen.getByLabelText('Bearer token')).toHaveValue('')
  expect(screen.queryByText(/private OS detail/)).toBeNull()
  expect(apply).not.toHaveBeenCalled()
})

it('loads an existing credential into memory for explicit confirmation', async () => {
  vi.mocked(invoke).mockResolvedValueOnce('fixture-token')
  const apply = loadSaved()
  expect(await screen.findByText(/Loaded into memory/)).toBeVisible()
  expect(screen.getByLabelText('Bearer token')).toHaveValue('fixture-token')
  expect(apply).not.toHaveBeenCalled()
})

it('blocks control characters and oversized UTF-16 values before saving to the vault', () => {
  const apply = vi.fn()
  vi.mocked(invoke).mockClear()
  render(
    <RunnerSettings
      config={{ enabled: true, base, scope: 'test', token: '' }}
      apply={apply}
    />,
  )
  fireEvent.click(screen.getByLabelText(/Save or replace token/))
  const input = screen.getByLabelText('Bearer token')
  const save = screen.getByRole('button', { name: 'Save runner' })
  fireEvent.change(input, { target: { value: 'abc\x7fdef' } })
  fireEvent.click(save)
  expect(screen.getByText(/cannot contain control characters/)).toBeVisible()
  fireEvent.change(input, { target: { value: '🚀'.repeat(600) + 'a' } })
  fireEvent.click(save)
  expect(screen.getByText(/cannot exceed 1,200 UTF-16 code units/)).toBeVisible()
  expect(invoke).not.toHaveBeenCalled()
  expect(apply).not.toHaveBeenCalled()
})
