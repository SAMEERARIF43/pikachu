import { apiNotice } from './api'
import { useEffect, useState, useRef } from 'react'
import type { Memory, Workspace } from './workspace'

export function MemoryPanel({ api }: { api: Workspace | undefined }) {
  const [items, set] = useState<Memory[]>([])
  const [busy, lock] = useState(false)
  const [notice, say] = useState('')
  const [editing, edit] = useState('')
  const [value, change] = useState('')
  const [kind, select] = useState<Memory['kind']>('preference')
  const [query, search] = useState('')
  const [remove, confirm] = useState('')
  const current = useRef<AbortController | null>(null)
  useEffect(() => {
    if (!api) return
    const session = (current.current = new AbortController())
    lock(true)
    api
      .memories(session.signal)
      .then((rows) => {
        if (!session.signal.aborted) set(rows)
      })
      .catch((error) => {
        if (!session.signal.aborted)
          say(apiNotice(error, 'Memory service unavailable. No saved items could be loaded.'))
      })
      .finally(() => {
        if (!session.signal.aborted) lock(false)
      })
    return () => session.abort()
  }, [api])

  function reset() {
    edit('')
    change('')
    confirm('')
    select('preference')
  }
  async function forget(item: Memory) {
    if (!api || busy) return
    lock(true)
    set(items.filter((m) => m.id !== item.id))
    reset()
    say('Forgetting…')
    try {
      const cached = await api.forget(item, current.current!.signal)
      say(
        cached
          ? 'Memory forgotten. Existing briefs are unchanged.'
          : 'Forgotten on server. Local deletion record could not be saved.',
      )
    } catch (error) {
      set(items)
      say(apiNotice(error, 'Could not confirm deletion. Try again.'))
    } finally {
      lock(false)
    }
  }
  function editor() {
    return (
      <form
        className="surface"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!api || busy || !value.trim()) return
          lock(true)
          try {
            const item = await api.save(
              { kind, value: value.trim() },
              current.current!.signal,
              editing || undefined,
            )
            set(editing ? items.map((m) => (m.id === editing ? item : m)) : [item, ...items])
            say(editing ? 'Memory updated.' : 'Memory added.')
            reset()
            search('')
          } catch (error) {
            say(apiNotice(error, 'Could not save memory. Your changes are still here.'))
          } finally {
            lock(false)
          }
        }}
      >
        <label>
          Type
          <select
            value={kind}
            disabled={busy}
            onChange={(e) => select(e.target.value === 'fact' ? 'fact' : 'preference')}
          >
            <option value="preference">Preference</option>
            <option value="fact">Fact</option>
          </select>
        </label>
        <label>
          {editing ? 'Edit memory' : 'New memory'}
          <input
            required
            maxLength={500}
            disabled={busy}
            value={value}
            onChange={(e) => change(e.target.value)}
          />
        </label>
        <small>Added by you · Current workspace · Until forgotten</small>
        <div className="buttons">
          <button disabled={busy || !value.trim()}>{editing ? 'Save changes' : 'Add'}</button>
          {editing && (
            <button type="button" disabled={busy} onClick={reset}>
              Cancel
            </button>
          )}
        </div>
      </form>
    )
  }
  return (
    <section className="workspace" aria-label="Memory">
      <h2>Memory</h2>
      <p>Save only facts and preferences you want used in future work.</p>
      {!api ? (
        <p>Choose Synthetic API and save a session above to manage workspace memory.</p>
      ) : (
        <>
          {!editing && editor()}
          {!editing && (
            <label>
              Search memory
              <input type="search" value={query} onChange={(e) => search(e.target.value)} />
            </label>
          )}
          <p role="status">
            {notice || (busy ? 'Loading memory…' : !items.length ? 'No saved memories.' : '')}
          </p>
          {items
            .filter((m) =>
              editing ? m.id === editing : m.value.toLowerCase().includes(query.toLowerCase()),
            )
            .map((m) => (
              <article key={m.id} className="surface">
                <small>
                  {m.kind === 'fact' ? 'Fact' : 'Preference'} · Current workspace · Added by you · Until
                  forgotten
                </small>
                <strong>{m.value}</strong>
                {editing === m.id ? (
                  editor()
                ) : remove === m.id ? (
                  <>
                    <p>Forget permanently? This cannot be undone.</p>
                    <div className="buttons">
                      <button disabled={busy} onClick={() => forget(m)}>
                        Confirm forget
                      </button>
                      <button onClick={() => confirm('')}>Cancel</button>
                    </div>
                  </>
                ) : (
                  <div className="buttons">
                    <button
                      disabled={busy}
                      onClick={() => {
                        reset()
                        edit(m.id)
                        change(m.value)
                        select(m.kind)
                      }}
                    >
                      Edit
                    </button>
                    <button disabled={busy} onClick={() => confirm(m.id)}>
                      Forget
                    </button>
                  </div>
                )}
              </article>
            ))}
        </>
      )}
    </section>
  )
}
