import { useEffect, useState, useSyncExternalStore } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { useTrayStop } from './trayStop'
import { CircleStop, ShieldCheck } from 'lucide-react'
import type { ApprovalDecision, ApprovalRequest, Job } from './contracts'
import { AgentDemo, canDecide, type Run } from './agent'

// Keep the listener mounted across navigation, including the compact launcher.
export function useAgent(onTray: () => void) {
  const [agent] = useState(() => new AgentDemo(undefined, isTauri()))
  const run = useSyncExternalStore(agent.subscribe, agent.snapshot)
  const tray = useTrayStop(agent, onTray)
  useEffect(() => {
    window.addEventListener('online', agent.retry)
    return () => window.removeEventListener('online', agent.retry)
  }, [agent])
  return { agent, run, ...tray }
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
  action,
  launcher,
  focusStop,
  review,
}: ReturnType<typeof useAgent> & {
  launcher: boolean
  focusStop?: boolean
  review?: (() => void) | undefined
}) {
  const active = run && ['running', 'needs_input', 'stopping'].includes(run.job.state)
  if (!active && !notice) return null
  return (
    <div className="agent-bar">
      {notice && (
        <div className="row">
          <small role="status">{notice}</small>
          {action && <button onClick={action.run}>{action.label}</button>}
        </div>
      )}
      {active && (
        <div className="row">
          {review ? <button onClick={review}>Review agent</button> : <strong>Local preview</strong>}
          {run.pending && <span role="status">Stop pending confirmation</span>}
          <button
            className="agent-stop"
            autoFocus={focusStop}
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
      {run?.job.state === 'stopped' && <p role="status" aria-live="polite">Local preview stopped</p>}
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
