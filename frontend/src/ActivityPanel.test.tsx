import { invoke } from '@tauri-apps/api/core'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { ActivityPanel } from './ActivityPanel'

vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tauri-apps/api/core')>()),
  isTauri: () => true,
  invoke: vi.fn(),
}))

const settings = { consent: false, paused: false, excluded: ['sample-private-app'], retentionDays: 14 }
const snapshot = {
  ...settings,
  status: 'off',
  current: null,
  activeSeconds: 0,
  idleSeconds: 0,
  apps: [],
  sessions: [],
}

beforeEach(() => vi.mocked(invoke).mockReset())

async function clickButton(name: string) {
  fireEvent.click(await screen.findByRole('button', { name }))
}

it('enables collection only on request and preserves exclusions and retention on pause and resume', async () => {
  vi.mocked(invoke).mockResolvedValue(snapshot)
  render(<ActivityPanel />)
  expect(await screen.findByRole('button', { name: 'Enable tracking' })).toBeVisible()
  expect(vi.mocked(invoke).mock.calls.every(([command]) => command === 'activity_snapshot')).toBe(true)

  const enabled = { ...settings, consent: true }
  const paused = { ...enabled, paused: true }
  for (const [label, next, status] of [
    ['Enable tracking', enabled, 'active'],
    ['Pause tracking', paused, 'paused'],
    ['Resume tracking', enabled, 'active'],
  ] as const) {
    vi.mocked(invoke).mockResolvedValue({ ...snapshot, ...next, status })
    await clickButton(label)
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('activity_configure', { settings: next }))
  }
  expect(await screen.findByRole('button', { name: 'Pause tracking' })).toBeVisible()
})

it('requires explicit confirmation before erasing recorded app history', async () => {
  vi.mocked(invoke).mockResolvedValue({
    ...snapshot,
    consent: true,
    paused: true,
    status: 'paused',
    activeSeconds: 600,
    apps: [{ app: 'FixtureEditor', seconds: 600 }],
  })
  render(<ActivityPanel />)
  expect((await screen.findAllByText(/FixtureEditor/)).length).toBeGreaterThan(0)
  await clickButton('Delete activity history')
  expect(vi.mocked(invoke).mock.calls.some(([command]) => command === 'activity_delete')).toBe(false)
  vi.mocked(invoke).mockResolvedValue({ ...snapshot, consent: true, paused: true, status: 'paused' })
  await clickButton('Confirm deletion')
  await waitFor(() => expect(screen.queryAllByText(/FixtureEditor/)).toHaveLength(0))
  expect(vi.mocked(invoke).mock.calls.filter(([command]) => command === 'activity_delete')).toHaveLength(1)
})
