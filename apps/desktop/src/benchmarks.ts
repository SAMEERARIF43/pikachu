import type { Marks, Task } from './runner'
import { ApiRunner } from './apiRunner'
import { displayState, type SampleRunner } from './runner'
import { titles, type Sample } from './samples'

const metrics = [
  ['t_first_visual_reaction', 'Visual reaction', 100],
  ['t_confirmed_receipt', 'Confirmed receipt', 1000],
  ['t_first_useful_result', 'First useful result', 3000],
  ['t_verified_completion', 'Verified completion', 30000],
] as const

// Nearest rank. Missing milestones have no observation, never a zero.
export function percentile(values: readonly number[], p: 50 | 95): number | null {
  const sorted = values.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b)
  if (!sorted.length) return null
  return sorted[Math.ceil((sorted.length * p) / 100) - 1]!
}

export function summarize(runs: Marks[]) {
  return metrics.map(([key, label, target]) => {
    const times: number[] = []
    for (const run of runs) {
      const end = run[key]
      if (
        end !== undefined &&
        Number.isFinite(end) &&
        Number.isFinite(run.t_submit) &&
        run.t_submit >= 0 &&
        end >= run.t_submit
      )
        times.push(end - run.t_submit)
    }
    const p50 = percentile(times, 50)
    const p95 = percentile(times, 95)
    return {
      label,
      target,
      count: times.length,
      p50,
      p95,
      verdict: p95 === null ? 'No data' : p95 < target ? 'Pass' : 'Fail',
    }
  })
}

function health(runner: SampleRunner) {
  if (!(runner instanceof ApiRunner)) return 'Local · no network required'
  if (runner.recoveryBlocked) return 'Recovery blocked'
  if (runner.historyError === 'Offline' || runner.tasks.some((t) => t.remote?.error === 'Offline'))
    return 'Offline'
  if (runner.historyError || runner.tasks.some((t) => t.remote?.error)) return 'Needs attention'
  return runner.historyConfirmed ? 'API reachable at last check' : 'Checking API'
}

function summary(tasks: Task[]) {
  const runs = tasks.flatMap((t) => (t.benchmark ? [t.benchmark] : []))
  return {
    runs: runs.length,
    failed: tasks.filter((t) => displayState(t) === 'failed').length,
    partial: tasks.filter((t) => t.job.state === 'partial').length,
    stopped: tasks.filter((t) => t.job.state === 'stopped').length,
    metrics: summarize(runs),
  }
}

// No task objects, job IDs, error strings, timestamps, addresses or configuration.
export function report(runner: SampleRunner) {
  const tasks = runner.tasks.filter((t) => t.benchmark)
  return {
    mode:
      runner instanceof ApiRunner
        ? runner.live
          ? 'Live Google Workspace'
          : 'Synthetic API'
        : 'Local sample',
    health: health(runner),
    unit: 'ms',
    method: 'nearest rank, submit to UI commit',
    overall: summary(tasks),
    workflows: (Object.keys(titles) as Sample[]).map((sample) => ({
      workflow: titles[sample],
      ...summary(tasks.filter((t) => t.sample === sample)),
    })),
  }
}

export function diagnosticsJSON(runner: SampleRunner) {
  return JSON.stringify(report(runner), null, 2)
}
