import { render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { companionPose, Scene, pebble, colors } from './Pet'

it('maps confirmed events to ten companion states with static alternatives', () => {
  const cases = [
    [companionPose([], undefined, false, false), 'idle'],
    [companionPose([], undefined, true, false), 'active'],
    [companionPose(['running'], undefined, false, false), 'working'],
    [companionPose(['running'], 'thinking', false, false), 'thinking'],
    [companionPose(['paused'], undefined, false, false), 'sleeping'],
    [companionPose(['running'], 'listening', false, false), 'listening'],
    [companionPose([], undefined, false, true), 'task-completed'],
    [companionPose(['needs_input'], undefined, false, false), 'notification'],
    [companionPose(['failed'], undefined, false, false), 'error'],
    [companionPose(['running'], 'tracking-paused', false, false), 'tracking-paused'],
  ] as const
  for (const [pose, state] of cases) {
    const scene = (plain: boolean) => (
      <div className="reduced">
        <Scene pose={pose} pet={pebble} color={colors.Mint} hidden={false} plain={plain} />
      </div>
    )
    const { container, rerender, unmount } = render(scene(false))
    expect(container.querySelector('.reduced .hero .pet')).toHaveAttribute('data-state', state)
    rerender(scene(true))
    expect(container.querySelector('.plain')).toHaveAttribute('data-state', state)
    expect(container.querySelector('.pet')).toBeNull()
    unmount()
  }
})
