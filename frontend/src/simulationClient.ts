import {
  acceptAgentStep, computeApprovalDigest, parse, parseCanonicalJson, toStopCommand,
  type AgentStepEvent, type ApprovalDecision, type Job, type StopKillCommand,
} from '@pikachu/contracts'
import { Client } from './api'
import { canDecide } from './agent'

export const pageSize = 25

function id(value: string) {
  if (!/^[\w-]{1,128}$/.test(value)) throw Error('Invalid simulation identifier')
  return value
}

export function previewJob(data: unknown, expected?: string) {
  const job = parse('Job', data)
  if (expected && job.job_id !== expected) throw Error('Unexpected job')
  id(job.job_id)
  const { version, last_sequence: end, state } = job
  if (
    (version === 1 && state === 'needs_input' && end === 2) ||
    (version === 1 && state === 'completed' && end === 3) ||
    (version === 2 && state === 'stopped' && (end === 4 || end === 5))
  ) return job
  throw Error('Unexpected simulation state')
}

async function read(response: Response, status = 200) {
  if (response.status !== status || !response.body) throw Error('Unexpected simulation response')
  const reader = response.body.getReader()
  const bytes = new Uint8Array(8192)
  let used = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (used + value.byteLength > bytes.length) throw Error('Oversized simulation response')
      bytes.set(value, used)
      used += value.byteLength
    }
  } finally {
    void reader.cancel().catch(() => {})
  }
  return parseCanonicalJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, used)))
}

// The shared state machine also supports execution. This client accepts only
// the inert mail and Stop transcripts published by the Northwind simulation.
function matchesPreview(event: AgentStepEvent, job: Job) {
  const { sequence, type, display_key, untrusted_sources: sources } = event
  if (event.job_id !== job.job_id || event.surface.tier !== 'structured_tool') return false
  if (job.version === 2) {
    if (event.step_id !== 'control' || sources.length) return false
    return sequence === job.last_sequence
      ? type === 'stopped' && display_key === 'job.stopped'
      : type === 'proposed' && display_key === 'job.stopping'
  }
  if (event.step_id !== 'mail' || sources.length !== 1 || sources[0] !== 'email') return false
  if (sequence === 1) return type === 'proposed' && display_key === 'agent.preview'
  if (sequence === 2) return type === 'awaiting_approval' && display_key === 'agent.review'
  return (type === 'blocked' && event.reason === 'permission_denied' && display_key === 'agent.preview.blocked') ||
    (type === 'stopped' && display_key === 'agent.preview.rejected')
}

export class SimulationClient extends Client {
  async previews(offset: number, signal: AbortSignal) {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 2147483647) throw Error('Invalid offset')
    const path = 'agent/previews?limit=' + pageSize + '&offset=' + offset
    const data = await read(await this.request(path, signal))
    if (!Array.isArray(data) || data.length > pageSize) throw Error('Invalid page')
    const jobs = data.map((row) => previewJob(row))
    if (new Set(jobs.map((j) => j.job_id)).size !== jobs.length) throw Error('Duplicate job')
    return jobs
  }

  async createPreview(request_key: string, signal: AbortSignal) {
    return previewJob(await read(await this.request('agent/previews', signal, { request_key }), 201))
  }

  async approval(job: Job, signal: AbortSignal) {
    const response = await this.request('jobs/' + id(job.job_id) + '/approval', signal)
    const record = parse('ApprovalRecord', await read(response))
    const r = record.request
    id(r.approval_id)
    // Only the backend has the independently pinned Ed25519 key. This digest
    // binds the displayed intent to this one simulation, not to an executor.
    if (
      r.account_id !== 'fixture' || r.action !== 'send_email' || !('tool' in r.target) ||
      r.target.tool !== 'mcp' || r.target.resource_id !== 'northwind-update' ||
      (await computeApprovalDigest(r)) !== record.action_digest || !canDecide(job, r, Date.now())
    ) throw Error('Unverified simulation approval')
    return record
  }

  async decision(input: ApprovalDecision, signal: AbortSignal) {
    const body = parse('ApprovalDecision', input)
    if (new TextEncoder().encode(JSON.stringify(body)).length > 8192) throw Error('Decision too large')
    const response = await this.request('approvals/' + id(body.approval_id) + '/decision', signal, body)
    const job = previewJob(await read(response), body.job_id)
    if (job.state !== 'completed' || job.version !== body.job_revision) throw Error('Invalid decision receipt')
    return job
  }

  async stopPreview(command: Extract<StopKillCommand, { job_id: string }>, signal: AbortSignal) {
    const path = 'jobs/' + id(command.job_id) + '/commands'
    return previewJob(await read(await this.request(path, signal, toStopCommand(command))), command.job_id)
  }

  // Only a complete, bounded prefix is committed. Rebuild the transition map
  // from that prefix on reconnect. A dropped or invalid stream cannot advance it.
  async steps(job: Job, prefix: AgentStepEvent[], signal: AbortSignal) {
    const events = [...prefix]
    const cursor = events.at(-1)?.sequence ?? 0
    for await (const event of this.frames(id(job.job_id), 'steps', cursor, signal,
      (data) => parse('AgentStepEvent', parseCanonicalJson(data)))) {
      if (event.sequence !== (events.at(-1)?.sequence ?? 0) + 1 || event.sequence > 5)
        throw Error('Invalid step sequence')
      events.push(event)
    }
    if (signal.aborted) throw Error('Interrupted stream')
    const end = events.at(-1)
    if (end && (end.revision > job.version || end.sequence > job.last_sequence)) {
      const { job_id, version, state, last_sequence } = await this.job(job.job_id, signal)
      job = previewJob({ job_id, version, state, last_sequence }, job.job_id)
    }
    if (!end || end.sequence !== job.last_sequence || end.revision !== job.version)
      throw Error('Incomplete simulation replay')

    const current = events.filter((event) => event.revision === job.version)
    const states = new Map<string, AgentStepEvent['type']>()
    // Replay against a read-only projection. Never transition the authoritative
    // Job (especially a pending Stop) using an SSE event.
    let projection: Job = { ...job, state: 'running', last_sequence: job.version === 1 ? 0 : job.last_sequence - 2 }
    for (const event of current) {
      if (!matchesPreview(event, job)) throw Error('Unexpected simulation step')
      projection = acceptAgentStep(projection, event, states)
    }
    return { job, events: current }
  }
}
