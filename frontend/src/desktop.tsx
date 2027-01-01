import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen, emitTo } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useEffect, useRef, useState } from 'react'
import { petMask } from './petMask'
import { X } from 'lucide-react'
import { pebble, pack, PetView, PlainPet, poseLabel, type Pose } from './Pet'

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
export type Preferences = typeof defaults & { light?: boolean }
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
      ...(typeof values.light === 'boolean' ? { light: values.light } : {}),
      ready: typeof values.ready === 'boolean' ? values.ready : defaults.ready,
    }
  } catch {
    return { ...defaults }
  }
}

export function useDesktop(
  prefs: Preferences,
  pose: Pose,
  pet: Pet,
  panel: (action: string) => void,
) {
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
    if (!isTauri()) return
    // A desktop launch can restore a hidden pet during the first configuration.
    const unlisten = listen<string>('panel', (e) => callback.current(e.payload))
    return () => {
      void unlisten.then((remove) => remove())
    }
  }, [])
  useEffect(() => {
    if (isTauri())
      void invoke<boolean>('configure_pet', {
        size,
        hidden,
        onTop,
      })
        .then((conflict) => {
          if (conflict) setError('Ctrl+Shift+P unavailable. Use Hide/Show Pet in the tray.')
        })
        .catch(() => setError('Could not update the floating pet.'))
  }, [size, hidden, onTop])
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
  const start = useRef<{ id?: number; x: number; y: number } | null>(null)
  const dragging = useRef(false)
  function move(e: React.MouseEvent<HTMLButtonElement>, id?: number) {
    const press = start.current
    if (!press || press.id !== id || !(e.buttons & 1) || !isTauri()) return
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) <= 4) return
    start.current = null
    dragging.current = true
    if (id !== undefined && e.currentTarget.hasPointerCapture?.(id))
      e.currentTarget.releasePointerCapture(id)
    void getCurrentWindow().startDragging().catch(() => {
      console.warn('Could not start the companion drag.')
    })
  }
  const surface = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = surface.current
    if (!root || !isTauri()) return
    let generation = 0
    function refresh() {
      const request = ++generation
      void invoke<number>('pet_mask', { mask: null })
        .then(async (epoch) => ({ epoch, mask: await petMask(root!) }))
        .then(({ epoch, mask }) => {
          if (request === generation) return invoke('pet_mask', { mask, epoch })
        })
        .catch(() => console.warn('Could not refresh companion hit area.'))
    }
    const observer = new ResizeObserver(refresh)
    observer.observe(root)
    refresh()
    return () => {
      generation++
      observer.disconnect()
    }
  }, [pet, pose, prefs])
  useEffect(() => {
    if (!isTauri()) return
    const ready = listen<State>('appearance', (e) => update(e.payload))
    void ready.then(() => invoke('pet_ready'))
    return () => {
      void ready.then((remove) => remove())
    }
  }, [])
  return (
    <div className="pet-surface" ref={surface}>
      <button
        className={'floating' + (prefs.reduced || prefs.plain ? ' reduced' : '')}
        aria-label={'Open ' + prefs.name}
        title={poseLabel[pose] + ' · Click to open or drag to move'}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') dragging.current = false
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          dragging.current = false
          start.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
          e.currentTarget.setPointerCapture?.(e.pointerId)
        }}
        onPointerMove={(e) => move(e, e.pointerId)}
        onMouseDown={(e) => {
          // GTK can consume the release of a native drag. WebKit then sends
          // a mouse press without a new pointerdown on the next gesture.
          if (e.button !== 0 || start.current) return
          dragging.current = false
          start.current = { x: e.clientX, y: e.clientY }
        }}
        onMouseMove={(e) => move(e)}
        onMouseUp={() => {
          start.current = null
        }}
        onPointerCancel={(e) => {
          if (start.current && start.current.id !== e.pointerId) return
          dragging.current = true
          start.current = null
        }}
        onPointerUp={(e) => {
          if (start.current?.id === e.pointerId) start.current = null
        }}
        onClick={() => {
          if (!dragging.current && isTauri()) void invoke('launch')
        }}
      >
        {prefs.plain ? <PlainPet pose={pose} /> : <PetView pet={pet} pose={pose} {...prefs} />}
      </button>
      <button
        className="remove-pet"
        aria-label="Remove from screen"
        title="Hide Pebble"
        onClick={() => {
          if (isTauri()) void invoke('hide_pet')
        }}
      >
        <X />
      </button>
    </div>
  )
}

// Restricted to the main window. No credential ever travels over pet events.
export async function credential(
  base: string,
  operation: 'save' | 'load' | 'forget',
  token?: string,
) {
  if (!isTauri()) throw Error('Native secure storage unavailable')
  return invoke<string | null>('credential', { base, operation, token: token ?? null })
}

export function openConsent(url: string, base: string, service: 'calendar' | 'gmail') {
  return invoke<void>('open_google_consent', { url, base, service })
}
