import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { App } from './App'
import { Diagnostics } from './Diagnostics'
import { diagnosticsJSON, percentile, report, summarize } from './benchmarks'
import { ApiRunner } from './apiRunner'
import { SampleRunner } from './runner'
import { consentURL, scopes } from './workspace'

it('uses nearest rank without mutating input or counting missing and invalid observations', () => {
  const values = Array.from({ length: 20 }, (_, i) => 20 - i)
  expect(percentile(values, 50)).toBe(10)
  expect(percentile(values, 95)).toBe(19)
  expect(values[0]).toBe(20)
  expect(percentile([0], 95)).toBe(0)
  expect(percentile([NaN, -1, Infinity], 95)).toBeNull()
  const rows = summarize([{ t_submit: 10 }, { t_submit: 10, t_first_useful_result: 9 }])
  expect(rows.every(row => row.count === 0 && row.verdict === 'No data')).toBe(true)
})

it('fails on each exact P95 boundary and displays counts and badges', () => {
  const runner = new SampleRunner({ instant: true })
  const task = runner.submit('standard', 'budget')
  task.benchmark = {
    t_submit: 50, t_first_visual_reaction: 150, t_confirmed_receipt: 1050,
    t_first_useful_result: 3050, t_verified_completion: 30050,
  }
  const { rerender } = render(<Diagnostics runner={runner} />)
  expect(screen.getAllByText('Fail')).toHaveLength(4)
  task.benchmark.t_submit = 51
  rerender(<Diagnostics runner={runner} />)
  expect(screen.getAllByText('Pass')).toHaveLength(4)
  expect(screen.getByText(/P50 99 ms/)).toBeVisible()
})

it('records monotonic submission-to-display marks across runs and excludes partial completion', () => {
  vi.useFakeTimers()
  try {
    const runner = new SampleRunner()
    render(<App runner={runner} />)
    fireEvent.click(screen.getByRole('button', { name: 'Try sample' }))
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    fireEvent.click(screen.getByRole('button', { name: 'Diagnostics' }))
    expect(screen.getAllByText('No data')).toHaveLength(3)
    act(() => vi.advanceTimersByTime(130))
    expect(report(runner).overall.metrics[1]?.p95).toBe(130)
    act(() => vi.runAllTimers())
    act(() => { runner.submit('revoked-gmail', 'second') })
    act(() => vi.runAllTimers())
    expect(report(runner).overall.metrics.map(m => m.count)).toEqual([2, 2, 2, 1])
    expect(screen.getByText(/2 runs · 0 failed · 1 partial/)).toBeVisible()
  } finally {
    vi.useRealTimers()
  }
})

it('exports only aggregate fields even with credential, source, draft and error canaries', () => {
  const runner = new ApiRunner({ base: 'http://localhost:8000', token: 'sensitive-token', scope: 'scope-id' })
  const task = new SampleRunner({ instant: true }).submit('standard', 'private-key')
  task.brief!.draft!.body = 'secret draft text'
  task.brief!.evidence[0]!.excerpt = 'private email quote'
  runner.historyError = 'alice@example.com'
  runner.tasks.push(task)
  const json = diagnosticsJSON(runner)
  expect(json).not.toMatch(/sensitive-token|private-key|scope-id|secret draft|email quote|@|localhost|request_key|job_id/)
  expect(json).not.toContain(task.job.job_id)
  expect(JSON.parse(json).health).toBe('Needs attention')
  task.remote = { cursor: 1, submitted: true, controls: [], choices: [], confirmed: 1, error: 'unavailable' }
  task.brief = null
  expect(report(runner).overall.failed).toBe(1)
  delete task.benchmark
  expect(report(runner).overall.runs).toBe(0)
})

it('T10 reaches diagnostics and the export with the keyboard while the pet is hidden', async () => {
  localStorage.setItem('pebble.preferences', JSON.stringify({ hidden: true, plain: true, reduced: true }))
  const user = userEvent.setup()
  const { container } = render(<App runner={new SampleRunner()} />)
  async function reach(name: string) {
    const target = screen.getByRole('button', { name })
    for (let i = 0; i < 35 && document.activeElement !== target; i++) await user.tab()
    expect(target).toHaveFocus()
  }
  await reach('Settings')
  await user.keyboard('{Enter}')
  await reach('Diagnostics')
  await user.keyboard('{Enter}')
  expect(screen.getByRole('heading', { name: 'Diagnostics & Benchmarks' })).toBeVisible()
  await reach('Redacted Diagnostics Export')
  expect(container.querySelector('.pet')).toBeNull()
  await user.keyboard('{Escape}')
  expect(screen.getByRole('button', { name: 'Try sample' })).toBeVisible()
})

const base = 'http://127.0.0.1:8000'
const client = 'test.apps.googleusercontent.com'
const callback = base + '/v1/connections/callback'
const params = new URLSearchParams({
  client_id: client, redirect_uri: callback, scope: scopes.gmail, state: 'sample',
  code_challenge_method: 'S256', code_challenge: 'x'.repeat(43), response_type: 'code',
})
const good = 'https://accounts.google.com/o/oauth2/v2/auth?' + params.toString()
const validate = (value: string) => consentURL(value, base, 'gmail', client, 'sam@example.com')

it('accepts only the intended Google authorization endpoint and exact loopback callback', () => {
  expect(validate(good).origin).toBe('https://accounts.google.com')
  for (const bad of [
    good.replace('https:', 'http:'), good.replace('.com/', '.com.example/'),
    good.replace('accounts.', 'attacker@accounts.'), good.replace('/auth?', '/other/../auth?'),
    good + '#fragment', good + '&scope=extra', good + '&code_verifier=unsafe',
    good.replace('S256', 'plain'), good.replace('state=sample', 'state='),
  ]) expect(() => validate(bad)).toThrow()
  for (const redirect of [
    callback + '/', callback + '?next=other', callback + '#x', callback.replace('8000', '8001'),
    callback.replace('127.0.0.1', 'localhost'), callback.replace('127.0.0.1', 'evil.example'),
    callback.replace('connections', 'x/../connections'),
  ]) {
    const url = new URL(good)
    url.searchParams.set('redirect_uri', redirect)
    expect(() => validate(url.href)).toThrow()
  }
})
