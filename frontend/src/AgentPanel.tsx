import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { useTrayStop } from './trayStop'
import { CircleStop, ShieldCheck } from 'lucide-react'
import type { ApprovalDecision, ApprovalRequest, Job } from './contracts'
import { AgentDemo, canDecide, type Run } from './agent'
import type { ApiRunner } from './apiRunner'
import { Simulation } from './simulation'
import { pageSize } from './simulationClient'

const offline = () => 0
const noSubscription = () => () => {}

// Keep the listener mounted across navigation, including the compact launcher.
export function useAgent(onTray: () => void, remote?: ApiRunner | null, scope = '') {
  const [agent] = useState(() => new AgentDemo(undefined, isTauri()))
  const local = useSyncExternalStore(agent.subscribe, agent.snapshot)
  const simulation = useMemo(() => remote ? new Simulation(remote, agent, scope) : undefined,
    [agent, remote, scope])
  useSyncExternalStore(simulation?.subscribe ?? noSubscription, simulation?.snapshot ?? offline)
  useEffect(() => simulation?.attach(), [simulation])
  const run = simulation?.enabled ? simulation.run : local
  const tray = useTrayStop(agent, onTray)
  useEffect(() => {
    window.addEventListener('online', agent.retry)
    return () => window.removeEventListener('online', agent.retry)
  }, [agent])
  return { agent, run, ...tray, ...(simulation && { simulation }) }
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
  simulation,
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
  const api = simulation?.enabled ? simulation : undefined
  const active = api ? api.active : run && ['running', 'needs_input', 'stopping'].includes(run.job.state)
  const controller = api ?? agent
  const pending = run?.pending || api?.pendingCreationStop
  const retry = run?.retry || api?.canRecoverCreation
  const receipt = review && api && run?.job.state === 'stopped' && api.notice
  if (!active && !notice && !receipt) return null
  return (
    <div className="agent-bar">
      {notice && (
        <div className="row">
          <small role="status">{notice}</small>
          {action && <button onClick={action.run}>{action.label}</button>}
        </div>
      )}
      {receipt && (
        <div className="row">
          <span role="status" aria-live="polite">{receipt}</span>
          <button onClick={review}>Review agent</button>
        </div>
      )}
      {active && (
        <div className="row">
          {review ? <button onClick={review}>Review agent</button> : <strong>{api ? 'API simulation' : 'Local preview'}</strong>}
          {pending && <span role="status" aria-live="polite">Stop pending confirmation</span>}
          <button
            className="agent-stop"
            autoFocus={focusStop}
            disabled={!!pending && !retry}
            onClick={() =>
              retry ? controller.retry() : controller.stop(launcher ? 'companion_launcher' : 'workspace')
            }
          >
            <CircleStop />
            {retry ? 'Retry Stop / Kill' : 'Stop / Kill'}
          </button>
        </div>
      )}
    </div>
  )
}

const labels: Record<string, string> = {
  'agent.preview': 'Northwind preview',
  'agent.review': 'Review sample email',
  'agent.preview.blocked': 'Simulation approved · Execution blocked',
  'agent.preview.rejected': 'Simulation rejected',
  'job.stopping': 'Stop requested',
  'job.stopped': 'Work halted',
  review: 'Review sample email',
  protected: 'Protected control',
  mail: 'Delivery update',
}

function SimulationControls({ api }: { api: Simulation }) {
  const [confirm, setConfirm] = useState(false)
  const refresh = useRef<HTMLButtonElement>(null)
  function dismissDeletion() {
    setConfirm(false)
    refresh.current?.focus()
  }
  const { run, jobs, offset } = api
  const finished = run && ['stopped', 'completed'].includes(run.job.state)
  return (
    <>
      <p className="simulation-label">API simulation only — no message sent or tool executed</p>
      {api.damaged && <p role="status">Stop storage unavailable. New previews and decisions are blocked.</p>}
      {api.pendingCreationStop && !api.creating && (
        <p role="status">The preview ID is unknown. Retry Stop repeats the original preview request to recover its ID and immediately stop it.</p>
      )}
      <div className="buttons">
        <button disabled={!api.safe || api.busy || api.active || confirm} onClick={() => api.start()}>
          Start API preview
        </button>
        {run && <button disabled={api.busy || confirm} onClick={() => api.refresh()}>Refresh steps</button>}
        {finished && !confirm && (
          <button disabled={api.busy} onClick={() => setConfirm(true)}>Delete preview</button>
        )}
      </div>
      {confirm && finished && (
        <div className="buttons" onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            dismissDeletion()
          }
        }}>
          Delete this preview, its steps and approvals?
          <button autoFocus onClick={dismissDeletion}>Cancel</button>
          <button onClick={() => { dismissDeletion(); api.deleteFinished() }}>Confirm deletion</button>
        </div>
      )}
      <p role="status" aria-live="polite">
        {api.notice || (api.creating ? 'Requesting preview…' : api.busy ? 'Checking preview…' : '')}
      </p>
      <section className="simulation-list" aria-label="API preview history">
        <div className="buttons">
          <button ref={refresh} onClick={() => api.discover()}>Refresh previews</button>
          {offset > 0 && <button onClick={() => api.discover(offset - pageSize)}>Newer</button>}
          {jobs.length === pageSize && <button onClick={() => api.discover(offset + pageSize)}>Older</button>}
        </div>
        {api.listError && <p role="status">{api.listError}</p>}
        {jobs.length > 0 && (
          <div className="simulation-rows">
            {jobs.map((job) => (
              <button key={job.job_id} disabled={api.active || api.busy || confirm}
                aria-label={'Open preview ' + job.job_id} onClick={() => api.open(job)}>
                {job.job_id} · {job.state === 'needs_input' ? 'Awaiting review' : job.state}
              </button>
            ))}
          </div>
        )}
      </section>
    </>
  )
}

export function AgentPanel({ agent, run, simulation }: {
  agent: AgentDemo; run: Run | undefined; simulation?: Simulation
}) {
  const api = simulation?.enabled ? simulation : undefined
  const allowed = simulation ? simulation.safe : agent.canRun
  const request = run?.request
  return (
    <section className="agent-panel">
      <h1>Agent preview</h1>
      {simulation && (
        <div className="buttons" role="group" aria-label="Preview mode">
          <button aria-pressed={!api} disabled={simulation.active || simulation.busy || simulation.damaged}
            onClick={() => simulation.switchMode(false)}>Offline demo</button>
          <button aria-pressed={!!api} disabled={!api && !!run && !['stopped', 'completed'].includes(run.job.state)}
            onClick={() => simulation.switchMode(true)}>API simulation</button>
        </div>
      )}
      {api ? <SimulationControls api={api} /> : <p>
        <ShieldCheck /> {agent.listenerHealth() === undefined && 'Browser-only offline demo · '}
        Fictional Northwind sample · Live execution is disabled.
      </p>}
      {!api && (!run || run.decision || run.job.state === 'stopped') && (
        <button disabled={!allowed} onClick={() => agent.start(true)}>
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
      {!api && run?.job.state === 'stopped' && <p role="status" aria-live="polite">Local preview stopped</p>}
      {allowed && run && request && !run.invalid && (
        <ApprovalPreview
          job={run.job}
          request={request}
          busy={!!run.busy}
          decide={(choice) => void (api ?? agent).decide(request, choice)}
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
