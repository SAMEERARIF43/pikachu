import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen, emitTo } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useEffect, useRef, useState } from 'react'
import { Sprout } from 'lucide-react'
import { colors, VectorPet, type Pose } from './Pet'

export const defaults = {
  name: 'Pebble',
  color: colors.Lilac,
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
    return { ...defaults, ...JSON.parse(localStorage.getItem(storageKey) ?? '{}') }
  } catch {
    return defaults
  }
}

export function useDesktop(prefs: Preferences, pose: Pose, panel: (action: string) => void) {
  const callback = useRef(panel)
  callback.current = panel
  const [error, setError] = useState('')
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(prefs))
    } catch {
      setError('Settings could not be saved on this device.')
    }
    if (isTauri())
      void invoke('configure_pet', {
        size: prefs.size,
        hidden: prefs.hidden || !prefs.ready,
        onTop: prefs.onTop,
      }).catch(() => setError('Could not update the floating pet.'))
  }, [prefs])
  useEffect(() => {
    if (!isTauri()) return
    const unlisten = listen<string>('panel', (e) => callback.current(e.payload))
    return () => {
      void unlisten.then((remove) => remove())
    }
  }, [])
  useEffect(() => {
    if (!isTauri()) return
    const send = () => emitTo('pet', 'appearance', { prefs, pose })
    const ready = listen('pet-ready', send)
    void send()
    return () => {
      void ready.then((remove) => remove())
    }
  }, [prefs, pose])
  return error
}

export function FloatingPet() {
  const [{ prefs, pose }, update] = useState<{ prefs: Preferences; pose: Pose }>({
    prefs: readPrefs(),
    pose: 'neutral',
  })
  const start = useRef<[number, number] | null>(null)
  const dragging = useRef(false)
  useEffect(() => {
    if (!isTauri()) return
    const ready = listen<{ prefs: Preferences; pose: Pose }>('appearance', (e) => update(e.payload))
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
          void getCurrentWindow().startDragging()
        }
      }}
      onPointerUp={() => {
        start.current = null
      }}
      onClick={() => {
        if (!dragging.current && isTauri()) void invoke('launch')
      }}
    >
      {prefs.plain ? <Sprout className="plain" /> : <VectorPet pose={pose} color={prefs.color} />}
    </button>
  )
}
