import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { apiNotice } from './api'
import { PreviewMemory, type PreviewItem } from './previewMemory'
import type { Memory, Workspace } from './workspace'

type Props = {
  api: Workspace | PreviewMemory
  temporary: boolean
  onTemporaryChange: (enabled: boolean) => void
}

export function MemoryPanel({ api, temporary, onTemporaryChange }: Props) {
  const preview = api instanceof PreviewMemory
  const [items, set] = useState<(Memory & Partial<PreviewItem>)[]>([])
  const [busy, lock] = useState(true)
  const [loadError, fail] = useState('')
  const [notice, say] = useState('')
  const [editing, edit] = useState('')
  const [value, change] = useState('')
  const [kind, select] = useState<Memory['kind']>('preference')
  const [query, search] = useState('')
  const [remove, confirm] = useState('')
  const current = useRef<AbortController | null>(null)
  const prefix = useId()
  const restore = useRef<string | null>(null)
  const blocked = busy || temporary || !!loadError
  const visible = items.filter((m) =>
    editing ? m.id === editing : m.value.toLowerCase().includes(query.toLowerCase()),
  )

  useEffect(() => {
    const session = (current.current = new AbortController())
    lock(true)
    fail('')
    api
      .memories(session.signal)
      .then((rows) => {
        if (!session.signal.aborted) set(rows)
      })
      .catch((error) => {
        if (!session.signal.aborted)
          fail(
            preview
              ? 'Local deletion records could not be verified. Preview memories are hidden.'
              : apiNotice(error, 'Memory service unavailable. No saved items could be loaded.'),
          )
      })
      .finally(() => {
        if (!session.signal.aborted) lock(false)
      })
    return () => session.abort()
  }, [api, preview])

  useLayoutEffect(() => {
    if (busy || restore.current === null) return
    // Repeated Enter must never land on the next destructive action.
    const editButton = temporary ? null : document.getElementById(prefix + 'edit-' + restore.current)
    const target = editButton ?? document.getElementById(prefix + 'search')
    target?.focus()
    restore.current = null
  })

  function reset() {
    edit('')
    change('')
    confirm('')
    select('preference')
  }
  function cancel() {
    restore.current = editing || remove
    reset()
    say('Cancelled. Memory unchanged.')
  }
  async function forget(item: Memory) {
    if (busy) return
    const index = visible.indexOf(item)
    restore.current = visible[index + 1]?.id ?? visible[index - 1]?.id ?? ''
    lock(true)
    set(items.filter((m) => m.id !== item.id))
    reset()
    search('')
    say('Forgetting…')
    try {
      const cached = await api.forget(item, current.current!.signal)
      say(
        cached
          ? 'Memory forgotten. Existing briefs are unchanged.'
          : preview
            ? 'Removed from this view. The sample may return on reload because the deletion record could not be saved.'
            : 'Forgotten on server. Local deletion record could not be saved.',
      )
    } catch (error) {
      restore.current = item.id
      set(items)
      say(apiNotice(error, 'Could not confirm deletion. Try again.'))
    } finally {
      lock(false)
    }
  }
  function editor() {
    return (
      <form
        className="memory-editor"
        onSubmit={async (e) => {
          e.preventDefault()
          if (blocked || !value.trim()) return
          lock(true)
          try {
            const item = await api.save(
              { kind, value: value.trim() },
              current.current!.signal,
              editing || undefined,
            )
            set(editing ? items.map((m) => (m.id === editing ? item : m)) : [item, ...items])
            restore.current = item.id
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
            disabled={blocked}
            onChange={(e) => select(e.target.value === 'fact' ? 'fact' : 'preference')}
          >
            <option value="preference">Preference</option>
            <option value="fact">Fact</option>
          </select>
        </label>
        <label>
          {editing ? 'Edit memory' : 'New memory'}
          <input
            autoFocus={!!editing}
            autoComplete="off"
            required
            maxLength={500}
            disabled={blocked}
            value={value}
            onChange={(e) => change(e.target.value)}
          />
        </label>
        <div className="buttons">
          <button className="primary" disabled={blocked || !value.trim()}>
            {editing ? 'Save changes' : 'Add'}
          </button>
          {editing && (
            <button type="button" disabled={busy} onClick={cancel}>
              Cancel
            </button>
          )}
        </div>
      </form>
    )
  }
  const empty = items.length ? 'No matching memories.' : 'No saved memories.'
  return (
    <section
      className="workspace memory"
      aria-label="Memory"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && (editing || remove)) {
          event.stopPropagation()
          if (!busy) cancel()
        }
      }}
    >
      <div className="row">
        <h2>Memory</h2>
        <small>{preview ? 'Local preview' : 'Workspace API'}</small>
      </div>
      <p>
        {preview
          ? 'These confirmed Northwind examples are fictional. Your additions and edits stay in this window until reload. Forgotten examples stay hidden for this tab session.'
          : 'These memories belong to the current workspace. Changes are saved through the API.'}
      </p>
      <div>
        <label className="toggle">
          <input
            type="checkbox"
            checked={temporary}
            onChange={(e) => {
              reset()
              say(e.target.checked ? '' : 'Temporary mode off. You can add or edit memories.')
              onTemporaryChange(e.target.checked)
            }}
          />
          Temporary mode
        </label>
        <p className="memory-mode" aria-live="polite">
          {temporary && 'Temporary mode on — nothing new will be saved'}
        </p>
        <small>Pause additions and edits in this window. You can still forget memories.</small>
      </div>
      {!editing && (
        <>
          {editor()}
          <label>
            Search memory
            <input
              id={prefix + 'search'}
              type="search"
              value={query}
              onChange={(e) => {
                search(e.target.value)
                confirm('')
                say('')
              }}
            />
          </label>
        </>
      )}
      <p role="status" aria-live="polite">
        {loadError || notice || (busy ? 'Loading memory…' : !visible.length ? empty : '')}
      </p>
      {visible.map((m) => (
        <article key={m.id} className="surface" aria-labelledby={prefix + 'value-' + m.id}>
          <div className="row">
            <small>Confirmed value</small>
            <small>{m.kind === 'fact' ? 'Fact' : 'Preference'}</small>
          </div>
          <strong id={prefix + 'value-' + m.id}>{m.value}</strong>
          <dl>
            <div><dt>Origin</dt><dd>{preview ? m.origin : 'Not reported by API'}</dd></div>
            <div><dt>Scope</dt><dd>{preview ? m.scope : 'Current workspace'}</dd></div>
            <div><dt>Expiry</dt><dd>{preview ? m.expiry : 'No expiry reported'}</dd></div>
          </dl>
          {editing === m.id ? (
            editor()
          ) : remove === m.id ? (
            <>
              <p>Forget permanently? This cannot be undone.</p>
              <div className="buttons">
                <button disabled={busy} onClick={() => forget(m)}>Confirm forget</button>
                <button autoFocus onClick={cancel}>Cancel</button>
              </div>
            </>
          ) : (
            <div className="buttons">
              <button
                id={prefix + 'edit-' + m.id}
                aria-describedby={prefix + 'value-' + m.id}
                disabled={blocked}
                onClick={() => {
                  reset()
                  say('')
                  edit(m.id)
                  change(m.value)
                  select(m.kind)
                }}
              >
                Edit
              </button>
              <button
                aria-describedby={prefix + 'value-' + m.id}
                disabled={busy}
                onClick={() => preview ? forget(m) : confirm(m.id)}
              >
                Forget
              </button>
            </div>
          )}
        </article>
      ))}
    </section>
  )
}
