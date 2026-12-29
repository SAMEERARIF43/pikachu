import { invoke, isTauri } from '@tauri-apps/api/core'
import { useEffect, useState } from 'react'
import { ActivityClient } from './activity'
import type { Connection } from './api'
import { parse, type UIATarget } from './contracts'

// Mirror the native catalog. Never derive a privacy assertion from arbitrary
// saved targets or from text supplied by an application.
const catalog = new Map([
  ['Microsoft.WindowsNotepad_8wekyb3d8bbwe/SettingsButton', 'Settings'],
  ['Microsoft.WindowsNotepad_8wekyb3d8bbwe/AddButton', 'New tab'],
  ['Microsoft.Paint_8wekyb3d8bbwe/ZoomInButton', 'Zoom in'],
  ['Microsoft.Paint_8wekyb3d8bbwe/ZoomOutButton', 'Zoom out'],
])

export function checkedCapture(data: unknown) {
  const step = parse('UIAStep', data)
  const t = step.target
  if (
    step.action !== 'focus' ||
    t.control_type !== 'Button' ||
    t.name_path.length !== 1 ||
    catalog.get(t.app_id + '/' + t.automation_id) !== t.name_path[0]
  )
    throw Error('Unverified control')
  return step
}

export type Observation = ReturnType<typeof checkedCapture>
export type Resolution = 'resolved' | 'missing' | 'ambiguous'

async function native(command: string, args: Record<string, unknown>) {
  if (!isTauri()) throw Error('Desktop required')
  return invoke<unknown>(command, args)
}

export async function start(generation: string) {
  const id = await native('teach_start', { generation })
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) throw Error('Invalid session')
  return id
}
export async function stop(session: number) {
  const result = await native('teach_stop', { session })
  if (result !== null && result !== undefined) throw Error('Stop unconfirmed')
}
export async function capture(generation: string, session: number) {
  return checkedCapture(await native('teach_capture', { generation, session }))
}
export async function resolve(generation: string, target: UIATarget): Promise<Resolution> {
  const result = await native('resolve_semantic_target', {
    generation,
    target: parse('UIATarget', target),
  })
  if (result !== 'resolved' && result !== 'missing' && result !== 'ambiguous')
    throw Error('Unknown resolution')
  return result
}

// The workspace has focus when its button is pressed. Give the user time to
// switch windows. No observation runs on a timer without a fresh button press.
export function switchWindow(signal: AbortSignal) {
  return new Promise<void>((done, reject) => {
    signal.throwIfAborted()
    const cancel = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel)
      done()
    }, 3000)
    signal.addEventListener('abort', cancel, { once: true })
  })
}

export type Access = {
  generation: string
  signal: AbortSignal
  check: () => Promise<void>
}

export function useNativeAccess(connection: Connection | null) {
  const desktop = !!connection && isTauri()
  const [access, set] = useState<Access>()
  const [reason, explain] = useState('Checking activity consent…')
  useEffect(() => {
    if (!desktop || !connection) return
    const api = new ActivityClient(connection)
    const lifetime = new AbortController()
    let lease: AbortController | undefined
    let generation: string | undefined
    let timer: ReturnType<typeof setTimeout>
    function revoke(message: string) {
      lease?.abort()
      lease = undefined
      generation = undefined
      set(undefined)
      explain(message)
    }
    function suspend() {
      lifetime.abort()
      clearTimeout(timer)
      revoke('Watcher stopped. Restart it in Daily activity before teaching.')
    }
    // Serialize polling and preflight checks so old responses cannot restore consent.
    let checks = Promise.resolve()
    function refresh() {
      checks = checks.then(readPolicy)
      return checks
    }
    async function readPolicy() {
      if (lifetime.signal.aborted) return
      try {
        const state = await api.controls(
          undefined,
          undefined,
          AbortSignal.any([lifetime.signal, AbortSignal.timeout(5000)]),
        )
        if (lifetime.signal.aborted) return
        if (state.paused || state.blocked || !state.enabled || !state.generation) {
          revoke(
            state.paused
              ? 'Privacy Pause is active. Teaching is off.'
              : state.blocked
                ? 'Capture is blocked by operator policy.'
                : 'Start the local watcher in Daily activity to use Windows controls.',
          )
        } else if (generation !== state.generation) {
          lease?.abort()
          const active = new AbortController()
          lease = active
          generation = state.generation
          set({
            generation,
            signal: active.signal,
            check: async () => {
              active.signal.throwIfAborted()
              await refresh()
              active.signal.throwIfAborted()
            },
          })
        }
      } catch {
        if (!lifetime.signal.aborted) revoke('Activity consent unavailable. Teaching is off.')
      }
    }
    async function poll() {
      await refresh()
      if (!lifetime.signal.aborted) timer = setTimeout(poll, 1000)
    }
    window.addEventListener('pebble:watch-reset', suspend)
    window.addEventListener('pagehide', suspend)
    void poll()
    return () => {
      window.removeEventListener('pebble:watch-reset', suspend)
      window.removeEventListener('pagehide', suspend)
      clearTimeout(timer)
      lifetime.abort()
      lease?.abort()
    }
  }, [connection, desktop])
  return {
    access: desktop ? access : undefined,
    desktop,
    reason: desktop
      ? reason
      : 'Teach Pebble requires the Windows desktop app and a connected local backend.',
  }
}
