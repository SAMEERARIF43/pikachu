import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { CircleStop, ShieldCheck } from 'lucide-react'
import type { ApprovalDecision, ApprovalRequest, Job } from './contracts'
import { AgentDemo, canDecide, type Run } from './agent'

type TrayStop = {
  origin: 'native_tray'
  requested_at_utc: string
  stop_generation: number
  acknowledged: false
}

function trayNotice(value: unknown): value is TrayStop {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 4) return false
  const v = value as TrayStop
  return (
    v.origin === 'native_tray' &&
    v.acknowledged === false &&
    Number.isSafeInteger(v.stop_generation) &&
    v.stop_generation > 0 &&
    typeof v.requested_at_utc === 'string' &&
    Number.isFinite(Date.parse(v.requested_at_utc)) &&
    new Date(v.requested_at_utc).toISOString() === v.requested_at_utc
  )
}

// Lives above navigation so a hidden launcher or an unmounted preview cannot miss a stop.
export function useAgent(onTray: () => void) {
  const [agent] = useState(() => new AgentDemo(undefined, isTauri()))
  const health = useSyncExternalStore(agent.subscribe, agent.listenerHealth)
  const run = useSyncExternalStore(agent.subscribe, agent.snapshot)
  const [trayNoticeText, setNotice] = useState('')
  const latest = useRef(0)
  const callback = useRef(onTray)
  callback.current = onTray
  useEffect(() => {
    window.addEventListener('online', agent.retry)
    let disposed = false
    let remove: (() => void) | undefined
    async function attach() {
      if (agent.listenerHealth() === undefined) return
      agent.setListenerHealth('initializing')
      try {
        const unsubscribe = await listen<unknown>('pebble://emergency-stop', ({ payload }) => {
          if (disposed || !trayNotice(payload) || payload.stop_generation <= latest.current) return
          latest.current = payload.stop_generation
          agent.stop('native_tray', payload.requested_at_utc)
          window.dispatchEvent(new Event('pebble:tray-halt'))
          window.dispatchEvent(new Event('pebble:watch-reset'))
          setNotice(
            'Stopped from system tray · Native tracking and teaching halted. Other jobs and voice have separate controls.',
          )
          callback.current()
        })
        if (disposed) unsubscribe()
        else {
          remove = unsubscribe
          agent.setListenerHealth('connected')
        }
      } catch {
        if (!disposed) agent.setListenerHealth('unavailable')
      }
    }
    void attach()
    return () => {
      disposed = true
      window.removeEventListener('online', agent.retry)
      agent.setListenerHealth('initializing')
      remove?.()
    }
  }, [agent])
  const notice =
    health === 'initializing'
      ? 'Connecting to system tray · Approvals blocked.'
      : health === 'unavailable'
        ? 'Tray notifications unavailable · Approvals blocked. Local previews suspended.'
        : trayNoticeText
  return { agent, run, notice }
}

type PreviewProps = {
  request: ApprovalRequest
  job: Job
  busy: boolean
  decide: (choice: ApprovalDecision['decision']) => void
}

export function ApprovalPreview({ request, job, busy, decide }: PreviewProps) {
  const [, tick] = useState(0)
  const now = Date.now()
  const expiry = Date.parse(request.expires_at_utc)
  const available = canDecide(job, request, now)
  useEffect(() => {
    if (!available) return
    const id = setTimeout(() => tick((value) => value + 1), Math.min(1000, expiry - Date.now()))
    return () => clearTimeout(id)
  })
  const remaining = Math.ceil((expiry - now) / 1000)
  if (!available) {
    return (
      <p role="status">
        {remaining <= 0 ? 'Approval expired' : 'Blocked by policy · Request unavailable'}
      </p>
    )
  }
  const target = request.target
  function choose(choice: ApprovalDecision['decision']) {
    if (!busy && canDecide(job, request, Date.now())) decide(choice)
  }
  return (
    <section className="agent-review" aria-label="One-time approval">
      <div className="row">
        <strong>{request.risk_class}</strong>
        <span>
          Revision {request.job_revision} · Expires in {Math.floor(remaining / 60)}:
          {String(remaining % 60).padStart(2, '0')}
        </span>
      </div>
      <h2>Proposed effect</h2>
      <p>{request.proposed_effect}</p>
      <dl>
        <dt>Action</dt>
        <dd>{request.action}</dd>
        <dt>Target</dt>
        <dd>
          {'tool' in target
            ? target.tool + ' · ' + target.resource_id
            : [target.app_id, target.control_type, target.automation_id, ...target.name_path].join(
                ' › ',
              )}
        </dd>
        <dt>Inputs</dt>
        <dd>{request.inputs_summary}</dd>
      </dl>
      <p>One decision for this sample only. Nothing will be sent.</p>
      <div className="buttons">
        <button onClick={() => choose('reject')} disabled={busy}>
          Reject
        </button>
        <button className="primary" onClick={() => choose('approve')} disabled={busy}>
          Approve
        </button>
      </div>
    </section>
  )
}

export function AgentBar({
  agent,
  run,
  notice,
  launcher,
  review,
}: ReturnType<typeof useAgent> & {
  launcher: boolean
  review?: (() => void) | undefined
}) {
  const active = run && ['running', 'needs_input', 'stopping'].includes(run.job.state)
  if (!active && !notice) return null
  return (
    <div className="agent-bar">
      {notice && <small role="status">{notice}</small>}
      {active && (
        <div className="row">
          {review ? <button onClick={review}>Review agent</button> : <strong>Local preview</strong>}
          {run.pending && <span role="status">Stop pending confirmation</span>}
          <button
            className="agent-stop"
            disabled={!!run.pending && !run.retry}
            onClick={() =>
              run.retry ? agent.retry() : agent.stop(launcher ? 'companion_launcher' : 'workspace')
            }
          >
            <CircleStop />
            {run.retry ? 'Retry Stop / Kill' : 'Stop / Kill'}
          </button>
        </div>
      )}
    </div>
  )
}

const labels: Record<string, string> = {
  review: 'Review sample email',
  protected: 'Protected control',
  mail: 'Delivery update',
}

export function AgentPanel({ agent, run }: { agent: AgentDemo; run: Run | undefined }) {
  const request = run?.request
  return (
    <section className="agent-panel">
      <h1>Agent preview</h1>
      <p>
        <ShieldCheck /> {agent.listenerHealth() === undefined && 'Browser-only offline demo · '}
        Fictional Northwind sample · Live execution is disabled.
      </p>
      {(!run || run.decision || run.job.state === 'stopped') && (
        <button disabled={!agent.canRun} onClick={() => agent.start(true)}>
          {run ? 'New local preview' : 'Start local preview'}
        </button>
      )}
      {run?.invalid && (
        <p role="alert">Request changed. Stop this preview and review a new request.</p>
      )}
      {run?.decision && (
        <p role="status">
          {run.decision.decision === 'approve' ? 'Sample approved' : 'Sample rejected'} · Nothing
          sent or executed.
        </p>
      )}
      {run?.job.state === 'stopped' && <p role="status">Local preview stopped</p>}
      {agent.canRun && run && request && !run.invalid && (
        <ApprovalPreview
          job={run.job}
          request={request}
          busy={!!run.busy}
          decide={(choice) => void agent.decide(request, choice)}
        />
      )}
      {run && (
        <>
          <h2>Confirmed sample steps</h2>
          <ol className="agent-stream" role="log" aria-label="Confirmed sample steps">
            {run.events.map((event) => (
              <li key={event.job_id + ':' + event.sequence}>
                <strong>
                  {event.sequence}.{' '}
                  {Object.hasOwn(labels, event.display_key)
                    ? labels[event.display_key]
                    : event.display_key}
                </strong>
                <code>{event.surface.tier}</code>
                <span>
                  {event.type === 'blocked' && event.reason === 'excluded_action'
                    ? 'Blocked by policy · excluded_action'
                    : event.type.replaceAll('_', ' ')}
                </span>
                {!!event.untrusted_sources.length && (
                  <small>Untrusted {event.untrusted_sources.join(', ')} · data only</small>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  )
}
