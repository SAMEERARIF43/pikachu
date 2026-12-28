import { useEffect, useMemo, useRef, useState } from 'react'
import { Client, type Connection } from './api'

const labels = {
  off: 'Voice off',
  starting: 'Starting microphone',
  waiting: 'Waiting for Hey Pebble',
  listening: 'Listening',
  processing: 'Processing',
  muted: 'Microphone muted',
  stop_unconfirmed: 'Microphone stop unconfirmed. Retry mute.',
}
type Status = { state: keyof typeof labels; available: boolean }
type Action = 'enable' | 'disable' | 'mute'

class VoiceClient extends Client {
  async status(signal: AbortSignal, action?: Action): Promise<Status> {
    const response = await this.request(
      action ? 'voice/' + action : 'voice',
      AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      undefined,
      undefined,
      action ? 'POST' : 'GET',
    )
    const value = await response.json()
    if (
      typeof value?.available !== 'boolean' ||
      typeof value.state !== 'string' ||
      !Object.hasOwn(labels, value.state)
    ) throw Error('Invalid voice state')
    return { state: value.state, available: value.available }
  }
}

// Only status crosses this boundary. The local API owns capture and recognition buffers.
export function useVoice(connection: Connection | null, visible: boolean) {
  const api = useMemo(() => connection && new VoiceClient(connection), [connection])
  const [status, setStatus] = useState<Status>()
  const [pending, setPending] = useState<Action>()
  const [failure, setFailure] = useState('')
  const [startupFailed, setStartupFailed] = useState(false)
  const request = useRef<AbortController | null>(null)
  const stopping = useRef(false)
  const mayCapture = useRef(false)
  const active = status && !['off', 'muted'].includes(status.state)

  async function send(action?: Action): Promise<boolean> {
    if (!api) return false
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setPending(action)
    if (action === 'enable') {
      mayCapture.current = true
      setStartupFailed(false)
    }
    if (action === 'mute' || action === 'disable') stopping.current = true
    try {
      const next = await api.status(controller.signal, action)
      if (controller.signal.aborted) return false
      mayCapture.current = !['muted', 'off'].includes(next.state)
      if (stopping.current && mayCapture.current) throw Error('Stop pending')
      stopping.current = false
      setStatus(next)
      setFailure('')
      return true
    } catch {
      if (!controller.signal.aborted) {
        setStatus(undefined)
        if (action === 'enable') {
          // A lost startup response can leave the backend listening.
          setStartupFailed(true)
          return send('mute')
        }
        setFailure(stopping.current
          ? 'Mute unconfirmed. Retry mute.'
          : 'Voice unavailable. Check the local API, models and microphone.')
      }
      return false
    } finally {
      if (!controller.signal.aborted) setPending(undefined)
    }
  }

  useEffect(() => () => {
    request.current?.abort()
    if (api && mayCapture.current)
      void api.status(new AbortController().signal, 'mute').catch(() => {})
  }, [api])

  useEffect(() => {
    if (!api || pending) return
    // Selecting an API runner alone must not start microphone polling.
    if (!visible && !active && !mayCapture.current && !stopping.current) return
    if (!status && !failure) {
      void send()
      return
    }
    let reading = false
    const timer = setInterval(async () => {
      if (reading) return
      reading = true
      await send()
      reading = false
    }, active ? 400 : 5500)
    return () => clearInterval(timer)
  }, [api, status, pending, visible, failure, active])

  const mustStop = mayCapture.current || !!pending || stopping.current
  const message = pending === 'enable' ? 'Enabling voice…'
    : pending ? 'Mute pending confirmation'
    : failure || (!status ? 'Checking voice…'
      : !status.available && !active ? 'Offline voice models unavailable'
      : startupFailed && !active ? 'Voice startup failed. Check offline models and microphone.'
      : labels[status.state])
  const signal = pending ? undefined
    : (failure && mustStop) || status?.state === 'stop_unconfirmed' ? 'error'
    : status?.state === 'listening' ? 'listening'
    : status?.state === 'processing' ? 'thinking'
    : undefined
  return {
    message, signal, send, active, pending, mustStop,
    confirmedQuiet: !!status && !mustStop && !failure,
    canMute: mustStop || !!failure,
    canEnable: status?.available && !mustStop && !failure,
    muted: status?.state === 'muted',
  } as const
}
