import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parse } from '@pikachu/contracts'
import { SampleRunner } from './runner'

describe('sample outcomes', () => {
  it('resolves the date correction and produces a private, sourced draft', () => {
    const task = new SampleRunner({ instant: true }).submit('standard', 'normal')
    expect(task.job.state).toBe('completed')
    const brief = parse('MeetingBrief', task.brief)
    expect(brief.meeting.event_id).toBe('northwind')
    expect(brief.last_decision?.source_ids).toEqual(['nw-old', 'nw-new'])
    expect(brief.commitments[0]?.due_date).toBe('2026-06-15')
    expect(brief.draft).toMatchObject({ kind: 'private', recipient: 'alex.chen@northwind.example' })
    expect(brief.draft).not.toHaveProperty('message_id')
  })

  it.each(['northwind', 'alpine-tuesday'] as const)('waits before searching mail for %s', (choice) => {
    const runner = new SampleRunner({ instant: true })
    const task = runner.submit('ambiguous-meeting', 'choose')
    expect(task.job.state).toBe('needs_input')
    expect(task.events.some((event) => event.step === 'gmail')).toBe(false)
    expect(task.brief).toBeNull()
    expect(task.marks.t_verified_completion).toBeUndefined()

    runner.choose(task, choice)
    expect(task.job.state).toBe('completed')
    expect(task.brief?.meeting.event_id).toBe(choice)
    const recipient = choice === 'northwind' ? 'alex.chen@northwind.example' : 'alex.lee@alpine.example'
    expect(task.brief?.meeting.organizer).toBe(recipient)
    if (choice === 'alpine-tuesday') {
      expect(task.brief?.evidence.map((source) => source.source_id)).toEqual(['alpine-tuesday'])
      expect(task.brief?.draft).toBeNull()
    }
  })

  it.each(['calendar', 'reconnect'] as const)(
    'preserves a partial calendar result before %s',
    (action) => {
      const runner = new SampleRunner({ instant: true })
      const task = runner.submit('revoked-gmail', 'partial')
      expect(task.job.state).toBe('partial')
      expect(task.brief?.evidence.map((source) => source.kind)).toEqual(['calendar'])
      expect(task.brief?.draft).toBeNull()
      expect(task.brief?.missing_context.join(' ')).toMatch(/gmail/i)
      expect(task.marks.t_verified_completion).toBeUndefined()

      runner.recover(task, action)
      expect(task.job.state).toBe('completed')
      expect(task.brief?.evidence.some((source) => source.kind === 'gmail')).toBe(action === 'reconnect')
      if (action === 'calendar') {
        expect(task.job.version).toBeGreaterThan(1)
        expect(task.brief?.draft).toBeNull()
      }
    },
  )

  it('rejects the old revision without advancing the event cursor or leaking Northwind', () => {
    const task = new SampleRunner({ instant: true }).submit('changed-intent', 'change')
    expect(task.job).toMatchObject({ version: 2, state: 'completed' })
    expect(task.rejected).toBe(1)
    expect(task.events.map((event) => event.sequence)).toEqual(task.events.map((_, i) => i + 1))
    expect(task.job.last_sequence).toBe(task.events.length)
    expect(task.events.some((event) => event.artifact_id === 'nw-new')).toBe(false)
    expect(task.brief).toMatchObject({ revision: 2, meeting: { event_id: 'alpine' } })
    expect(JSON.stringify(task.brief)).not.toMatch(/northwind|nw-old|nw-new/i)
  })
})

describe('scheduled execution', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('T01 deduplicates retry during receipt and after completion', () => {
    const runner = new SampleRunner()
    const task = runner.submit('standard', 'retry')
    expect(runner.submit('standard', 'retry')).toBe(task)
    vi.runAllTimers()
    expect(runner.submit('standard', 'retry')).toBe(task)
    expect(task.events.filter((event) => event.type === 'completed')).toHaveLength(1)
    expect(task.brief?.draft?.kind).toBe('private')
  })

  it('marks the first committed reaction, receipt, useful evidence and verification separately', () => {
    const runner = new SampleRunner()
    vi.advanceTimersByTime(200)
    const task = runner.submit('standard', 'clock')
    expect(task.marks.t_submit).toBe(performance.now())
    expect(task.marks.t_first_visual_reaction).toBeUndefined()
    vi.advanceTimersByTime(16)
    runner.visual(task)
    vi.advanceTimersByTime(16)
    runner.visual(task)
    expect(task.marks.t_first_visual_reaction).toBe(task.marks.t_submit + 16)
    expect(task.marks.t_confirmed_receipt).toBeUndefined()

    vi.advanceTimersByTime(98)
    expect(task.marks.t_confirmed_receipt).toBe(performance.now())
    expect(task.marks.t_first_useful_result).toBeUndefined()
    vi.runAllTimers()
    const marks = task.marks
    expect(marks.t_first_useful_result).toBeGreaterThan(marks.t_confirmed_receipt!)
    expect(marks.t_verified_completion).toBeGreaterThan(marks.t_first_useful_result!)
    expect(marks.t_verified_completion).toBeLessThanOrEqual(performance.now())
  })

  it('pauses a running job without continuing to fetch and resumes once', () => {
    const runner = new SampleRunner()
    const task = runner.submit('standard', 'pause')
    vi.advanceTimersByTime(700)
    expect(task.job.state).toBe('running')
    runner.pause(task)
    vi.advanceTimersByTime(10_000)
    expect(task.job.state).toBe('paused')
    expect(task.brief).toBeNull()
    expect(task.events.some((event) => event.step === 'gmail')).toBe(false)
    runner.resume(task)
    vi.runAllTimers()
    expect(task.job.state).toBe('completed')
    expect(task.events.filter((event) => event.type === 'completed')).toHaveLength(1)
  })

  it.each(['standard', 'changed-intent'] as const)('stop fences queued work for %s', (scenario) => {
    const runner = new SampleRunner()
    const task = runner.submit(scenario, 'cancel')
    vi.advanceTimersByTime(700)
    runner.stop(task)
    vi.runAllTimers()
    expect(task.job).toMatchObject({ state: 'stopped', version: 1 })
    expect(task.events.at(-1)?.type).toBe('stopped')
    expect(task.events.some((event) => event.step === 'gmail' || event.revision > 1)).toBe(false)
    expect(task.brief).toBeNull()
    expect(task.marks.t_verified_completion).toBeUndefined()
  })

  it('fences the pending intent change even while paused at the first evidence', () => {
    const runner = new SampleRunner()
    const task = runner.submit('changed-intent', 'before-redirect')
    vi.advanceTimersByTime(1100)
    expect(task.events.at(-1)?.type).toBe('evidence_ready')
    runner.pause(task)
    vi.advanceTimersByTime(10_000)
    expect(task.job).toMatchObject({ state: 'paused', version: 1 })
    runner.stop(task)
    vi.runAllTimers()
    expect(task.job).toMatchObject({ state: 'stopped', version: 1 })
    expect(task.rejected).toBe(0)
    expect(task.brief).toBeNull()
  })

  it('queues the third job and releases capacity when a slot opens', () => {
    const runner = new SampleRunner()
    const first = runner.submit('standard', 'one')
    const second = runner.submit('standard', 'two')
    const third = runner.submit('standard', 'three')
    vi.advanceTimersByTime(700)
    expect([first.job.state, second.job.state, third.job.state]).toEqual([
      'running',
      'running',
      'queued',
    ])
    runner.stop(first)
    vi.runAllTimers()
    expect([first.job.state, second.job.state, third.job.state]).toEqual([
      'stopped',
      'completed',
      'completed',
    ])
    expect(second.brief?.job_id).not.toBe(third.brief?.job_id)
  })
})

describe('per-revision feedback ordering', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('records a queued receipt at visual commit, never before it', () => {
    const runner = new SampleRunner()
    runner.submit('standard', 'one')
    runner.submit('standard', 'two')
    const task = runner.submit('standard', 'three')
    expect(task.job.state).toBe('queued')
    expect(task.marks.t_confirmed_receipt).toBeUndefined()
    vi.advanceTimersByTime(16)
    runner.visual(task)
    expect(task.marks.t_confirmed_receipt).toBeGreaterThanOrEqual(task.marks.t_first_visual_reaction!)
    vi.runAllTimers()
    expect(task.marks.t_confirmed_receipt).toBe(16)
  })

  it('gives Alpine its own timing origin and first evidence after the redirect', () => {
    const runner = new SampleRunner()
    const task = runner.submit('changed-intent', 'friday')
    runner.visual(task)
    vi.advanceTimersByTime(1100)
    const original = task.marks
    expect(original.t_first_useful_result).toBeDefined()
    vi.advanceTimersByTime(400)
    expect(task.job.version).toBe(2)
    expect(task.marks.t_submit).toBeGreaterThan(original.t_first_useful_result!)
    expect(task.marks.t_first_useful_result).toBeUndefined()
    runner.visual(task)
    expect(task.marks.t_confirmed_receipt).toBeGreaterThanOrEqual(task.marks.t_first_visual_reaction!)
    vi.runAllTimers()
    expect(task.marks.t_first_useful_result).toBeGreaterThan(task.marks.t_confirmed_receipt!)
    expect(task.marks.t_verified_completion).toBeGreaterThan(task.marks.t_first_useful_result!)
  })
})
