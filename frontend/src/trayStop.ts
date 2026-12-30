import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { AgentDemo, ListenerHealth } from './agent'

type TrayStop = {
  origin: 'native_tray'
  requested_at_utc: string
  stop_generation: number
  acknowledged: boolean
}

function isRecord(value: unknown): value is TrayStop {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 4) return false
  const v = value as TrayStop
  return (
    v.origin === 'native_tray' &&
    typeof v.acknowledged === 'boolean' &&
    Number.isSafeInteger(v.stop_generation) &&
    v.stop_generation > 0 &&
    typeof v.requested_at_utc === 'string' &&
    v.requested_at_utc.length === 24 &&
    Number.isFinite(Date.parse(v.requested_at_utc)) &&
    new Date(v.requested_at_utc).toISOString() === v.requested_at_utc
  )
}

type TrayView = { notice: string; action?: { label: string; run: () => void } }
const connecting = 'Connecting to system tray · Approvals blocked.'

export function useTrayStop(agent: AgentDemo, onTray: () => void) {
  const callback = useRef(onTray)
  callback.current = onTray
  const [view, setView] = useState<TrayView>({ notice: agent.listenerHealth() ? connecting : '' })

  useEffect(() => {
    if (agent.listenerHealth() === undefined) return
    let disposed = false
    let remove: (() => void) | undefined
    let latest: TrayStop | null = null
    let source = ''
    let epoch = 0
    let signaled = false
    let reviewed: number | undefined
    let ackTimer: ReturnType<typeof setTimeout> | undefined

    function endAck() {
      clearTimeout(ackTimer)
      ackTimer = undefined
    }

    function publish(health: ListenerHealth, timedOut = false) {
      const pending = latest && !latest.acknowledged ? latest.stop_generation : undefined
      agent.setListenerHealth(health, pending !== undefined)
      const notice = pending
        ? source +
          ' · Native tracking and teaching halted. Other jobs and voice have separate controls.'
        : ''
      if (health === 'unavailable') {
        setView({
          notice:
            notice +
            (timedOut ? ' Stop acknowledgement timed out.' : ' Tray notifications unavailable.') +
            ' Approvals blocked. Local previews suspended.',
          action: { label: 'Retry tray connection', run: reconnect },
        })
      } else if (health === 'initializing') {
        setView({ notice: notice || connecting })
      } else if (pending) {
        setView({
          notice,
          action: { label: 'Acknowledge stop ' + pending, run: () => acknowledge(pending) },
        })
      } else setView({ notice: '' })
    }

    function halt(timestamp?: string) {
      agent.stop('native_tray', timestamp)
      window.dispatchEvent(new Event('pebble:tray-halt'))
      window.dispatchEvent(new Event('pebble:watch-reset'))
      callback.current()
    }

    // Subscribe first. Only the newest read may release a fence, including after an ack.
    async function read() {
      const ticket = ++epoch
      publish('initializing')
      try {
        const value = await invoke<unknown>('stop_status')
        if (disposed || ticket !== epoch) return
        if (value === null) {
          if (latest || signaled) return publish('unavailable')
        } else {
          if (!isRecord(value) || (latest && value.stop_generation < latest.stop_generation))
            return publish('unavailable')
          // A reconnect cannot acknowledge an outstanding stop on the user's behalf.
          if (
            value.acknowledged &&
            (signaled || (latest && !latest.acknowledged)) &&
            reviewed !== value.stop_generation
          )
            return publish('unavailable')
          if (
            latest &&
            value.stop_generation === latest.stop_generation &&
            (latest.requested_at_utc !== value.requested_at_utc ||
              (latest.acknowledged && !value.acknowledged))
          )
            return publish('unavailable')
          if (!value.acknowledged && value.stop_generation !== latest?.stop_generation) {
            source = signaled ? 'Stopped from system tray' : 'Missed tray stop'
            if (!signaled) halt(value.requested_at_utc)
          }
          signaled = false
          latest = value
        }
        publish('connected')
      } catch {
        if (!disposed && ticket === epoch) publish('unavailable')
      }
    }

    async function acknowledge(generation: number) {
      if (
        disposed ||
        agent.listenerHealth() !== 'connected' ||
        latest?.acknowledged ||
        latest?.stop_generation !== generation
      )
        return
      reviewed = generation
      const ticket = ++epoch
      publish('initializing')
      // A timeout leaves the result unknown. Only a fresh status read can reconcile it.
      ackTimer = setTimeout(() => {
        if (disposed || ticket !== epoch) return
        ++epoch
        endAck()
        publish('unavailable', true)
      }, 5000)
      try {
        const ok = await invoke<unknown>('acknowledge_stop', { stop_generation: generation })
        if (disposed || ticket !== epoch) return
        endAck()
        if (ok !== true) return publish('unavailable')
        await read()
      } catch {
        if (disposed || ticket !== epoch) return
        endAck()
        publish('unavailable')
      }
    }

    function event({ payload }: { payload: unknown }) {
      if (disposed) return
      if (payload === 'check_status') {
        // Events carry no authority to resume. Halt synchronously, then consult the latch.
        endAck()
        signaled = true
        halt()
        if (remove) void read()
        return
      }
      // A legacy PR #45 notification can only strengthen the fence.
      if (
        !isRecord(payload) ||
        payload.acknowledged ||
        payload.stop_generation <= (latest?.stop_generation ?? 0)
      )
        return
      latest = payload
      source = 'Stopped from system tray'
      halt(payload.requested_at_utc)
      if (ackTimer !== undefined) {
        endAck()
        ++epoch
        publish('connected')
      } else publish(agent.listenerHealth()!)
    }

    async function attach() {
      publish('initializing')
      try {
        const unsubscribe = await listen<unknown>('pebble://emergency-stop', event, {
          target: 'main',
        })
        if (disposed) return unsubscribe()
        remove = unsubscribe
        await read()
      } catch {
        if (!disposed) publish('unavailable')
      }
    }

    function reconnect() {
      if (disposed || ackTimer !== undefined) return
      if (remove) void read()
      else if (agent.listenerHealth() === 'unavailable') void attach()
    }
    function visible() {
      if (!document.hidden) reconnect()
    }
    void attach()
    window.addEventListener('online', reconnect)
    window.addEventListener('focus', reconnect)
    document.addEventListener('visibilitychange', visible)
    return () => {
      disposed = true
      endAck()
      window.removeEventListener('online', reconnect)
      window.removeEventListener('focus', reconnect)
      document.removeEventListener('visibilitychange', visible)
      agent.stop('workspace')
      agent.setListenerHealth('initializing')
      remove?.()
    }
  }, [agent])
  return view
}
