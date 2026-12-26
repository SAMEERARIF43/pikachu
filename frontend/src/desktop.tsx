import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen, emitTo } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useEffect, useRef, useState } from 'react'
import { Sprout } from 'lucide-react'
import { pebble, pack, PetView, type Pose } from './Pet'

import { readLibrary } from './importPet'
import type { Pet } from './pack'
export const defaults = {
  name: 'Pebble',
  color: pebble.accent,
  petId: pebble.id,
  glasses: false,
  flower: false,
  plain: false,
  hidden: false,
  reduced: false,
  size: 'medium',
  onTop: true,
  ready: false,
}
export type Preferences = typeof defaults
const storageKey = 'pebble.preferences'
export function readPrefs(): Preferences {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '{}')
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return { ...defaults }
    const values: Record<string, unknown> = { ...saved }
    return {
      name: typeof values.name === 'string' ? values.name : defaults.name,
      color:
        typeof values.color === 'string' && /^#[a-f\d]{6}$/i.test(values.color)
          ? values.color
          : defaults.color,
      petId: typeof values.petId === 'string' ? values.petId : defaults.petId,
      glasses: typeof values.glasses === 'boolean' ? values.glasses : defaults.glasses,
      flower: typeof values.flower === 'boolean' ? values.flower : defaults.flower,
      plain: typeof values.plain === 'boolean' ? values.plain : defaults.plain,
      hidden: typeof values.hidden === 'boolean' ? values.hidden : defaults.hidden,
      reduced: typeof values.reduced === 'boolean' ? values.reduced : defaults.reduced,
      size:
        values.size === 'small' || values.size === 'medium' || values.size === 'large'
          ? values.size
          : defaults.size,
      onTop: typeof values.onTop === 'boolean' ? values.onTop : defaults.onTop,
      ready: typeof values.ready === 'boolean' ? values.ready : defaults.ready,
    }
  } catch {
    return { ...defaults }
  }
}

export function useDesktop(prefs: Preferences, pose: Pose, pet: Pet, panel: (action: string) => void) {
  const callback = useRef(panel)
  callback.current = panel
  const [error, setError] = useState('')
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(prefs))
    } catch {
      setError('Settings could not be saved on this device.')
    }
  }, [prefs])
  const { size, hidden, onTop } = prefs
  useEffect(() => {
    if (isTauri())
      void invoke('configure_pet', {
        size,
        hidden,
        onTop,
      }).catch(() => setError('Could not update the floating pet.'))
  }, [size, hidden, onTop])
  useEffect(() => {
    if (!isTauri()) return
    const unlisten = listen<string>('panel', (e) => callback.current(e.payload))
    return () => {
      void unlisten.then((remove) => remove())
    }
  }, [])
  useEffect(() => {
    if (!isTauri()) return
    const send = () => emitTo('pet', 'appearance', { prefs, pose, pet })
    const ready = listen('pet-ready', send)
    void send()
    return () => {
      void ready.then((remove) => remove())
    }
  }, [prefs, pose, pet])
  return error
}

export function FloatingPet() {
  type State = { prefs: Preferences; pose: Pose; pet: Pet }
  const [{ prefs, pose, pet }, update] = useState<State>(() => {
    const prefs = readPrefs()
    return {
      prefs,
      pose: 'neutral',
      pet: [...pack, ...readLibrary()].find((p) => p.id === prefs.petId) ?? pebble,
    }
  })
  const start = useRef<[number, number] | null>(null)
  const dragging = useRef(false)
  useEffect(() => {
    if (!isTauri()) return
    const ready = listen<State>('appearance', (e) => update(e.payload))
    void ready.then(() => emitTo('main', 'pet-ready'))
    return () => {
      void ready.then((remove) => remove())
    }
  }, [])
  return (
    <button
      className={'floating' + (prefs.reduced ? ' reduced' : '')}
      aria-label={'Open ' + prefs.name}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        dragging.current = false
        start.current = [e.screenX, e.screenY]
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        if (!start.current || !e.buttons || !isTauri()) return
        const [x, y] = start.current
        if (Math.hypot(e.screenX - x, e.screenY - y) > 4) {
          start.current = null
          dragging.current = true
          void getCurrentWindow().startDragging().catch(() => {
            start.current = null
          })
        }
      }}
      onPointerCancel={() => {
        dragging.current = true
        start.current = null
      }}
      onPointerUp={() => {
        start.current = null
      }}
      onClick={() => {
        if (!dragging.current && isTauri()) void invoke('launch')
      }}
    >
      {prefs.plain ? <Sprout className="plain" /> : <PetView pet={pet} pose={pose} {...prefs} />}
    </button>
  )
}

// Restricted to the main window. No credential ever travels over pet events.
export async function credential(base: string, operation: 'save' | 'load' | 'forget', token?: string) {
  if (!isTauri()) throw Error('Native secure storage unavailable')
  return invoke<string | null>('credential', { base, operation, token: token ?? null })
}

export function openConsent(url: string, base: string, service: 'calendar' | 'gmail') {
  return invoke<void>('open_google_consent', { url, base, service })
}
