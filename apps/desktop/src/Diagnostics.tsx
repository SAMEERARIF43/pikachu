import { useState } from 'react'
import { diagnosticsJSON, report } from './benchmarks'
import type { SampleRunner } from './runner'

function duration(value: number | null) {
  return value === null ? '—' : value.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ms'
}

export function Diagnostics({ runner }: { runner: SampleRunner }) {
  const [index, select] = useState(-1)
  const [notice, say] = useState('')
  const data = report(runner)
  const view = data.workflows[index] ?? data.overall
  function download() {
    try {
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob([diagnosticsJSON(runner)], { type: 'application/json' }))
      link.download = 'pebble-diagnostics.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 1000)
      say('Requested a local download of aggregate metrics for all workflows.')
    } catch {
      say('Could not start the download in this window.')
    }
  }
  return (
    <section className="workspace diagnostics" aria-label="Diagnostics & Benchmarks">
      <h2>Diagnostics &amp; Benchmarks</h2>
      <p>{data.mode} · {data.health}</p>
      <label>Workflow
        <select value={index} onChange={e => select(Number(e.target.value))}>
          <option value={-1}>All workflows</option>
          {data.workflows.map((row, i) => <option key={row.workflow} value={i}>{row.workflow}</option>)}
        </select>
      </label>
      <p role="status">{view.runs} runs · {view.failed} failed · {view.partial} partial · {view.stopped} stopped</p>
      <div className="benchmark-grid">
        {view.metrics.map(m => (
          <article className="surface" key={m.label}>
            <div className="row"><strong>{m.label}</strong>
              <span className="pill" data-verdict={m.verdict}>{m.verdict}</span>
            </div>
            <p>P50 {duration(m.p50)} · P95 {duration(m.p95)}</p>
            <small>Target P95 &lt; {m.target.toLocaleString('en-US')} ms · n = {m.count}</small>
          </article>
        ))}
      </div>
      <small>Current runner session. Timings end at the UI commit after each milestone, including background updates. They do not measure screen paint or prove the result was seen. Missing milestones are excluded. Local receipts are simulated.</small>
      <button onClick={download}>Redacted Diagnostics Export</button>
      <small role="status">{notice}</small>
    </section>
  )
}
