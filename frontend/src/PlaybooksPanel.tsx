import { useEffect, useRef, useState } from 'react'
import { BookOpen, ChevronRight, LockKeyhole, ScanSearch, ShieldCheck, Trash2 } from 'lucide-react'
import { ApiError, type Connection } from './api'
import {
  parse,
  type DryRunPreview,
  type Playbook,
  type UIAStep,
  type VariableSlot,
} from './contracts'
import { Teaching } from './Teaching'
import { useNativeAccess, resolve, switchWindow, type Access, type Resolution } from './nativeUia'
import { InvalidPlaybook, PlaybooksClient, variables } from './playbooks'

type Props = {
  connection: Connection | null
  selected?: Playbook | undefined
  onSelect: (book?: Playbook) => void
}

function notice(error: unknown) {
  if (error instanceof InvalidPlaybook)
    return 'Invalid playbook data. Check names, steps and variable types.'
  if (!(error instanceof ApiError))
    return 'Local backend unavailable or invalid response. Check the connection and retry.'
  switch (error.status) {
    case 403:
      return 'Access blocked. Check Privacy Pause and local workspace permissions.'
    case 409:
      return 'Version or privacy settings changed. Reload before continuing. Unsaved edits will be lost on reload.'
    case 503:
      return 'Service unavailable. Check the operator kill-switch before retrying.'
    case 401:
      return 'Sign in to your local workspace again.'
    case 404:
      return 'Playbook unavailable. Refresh the library.'
    case 422:
      return 'Check the playbook name and variable types.'
    default:
      return 'Request failed. Refresh the library and retry.'
  }
}

const effects = {
  focus: 'Focus',
  invoke: 'Invoke',
  toggle: 'Toggle',
  select: 'Select',
  set_value: 'Set value',
}
function actions(step: UIAStep) {
  return (Object.keys(effects) as UIAStep['action'][]).flatMap((action) => {
    try {
      return [
        parse('UIAStep', {
          target: step.target,
          action,
          ...(action === 'set_value'
            ? { slot: step.action === action ? step.slot : { name: 'value', type: 'string' } }
            : {}),
        }),
      ]
    } catch {
      return []
    }
  })
}

function StepEditor({
  step,
  index,
  update,
}: {
  step: UIAStep
  index: number
  update: (step: UIAStep) => void
}) {
  const { target } = step
  const options = actions(step)
  return (
    <fieldset className="pb-step">
      <legend>
        {index + 1}. {target.name_path.join(' › ')}
      </legend>
      <small>
        {target.app_id} · {target.control_type} · {target.automation_id}
      </small>
      <div className="pb-fields">
        <label>
          Action
          <select
            value={step.action}
            onChange={(e) => update(options.find((s) => s.action === e.target.value)!)}
          >
            {options.map((s) => (
              <option key={s.action} value={s.action}>
                {effects[s.action]}
              </option>
            ))}
          </select>
        </label>
        {step.action === 'set_value' && (
          <>
            <label>
              Variable name
              <input
                maxLength={40}
                value={step.slot.name}
                autoComplete="off"
                onChange={(e) => update({ ...step, slot: { ...step.slot, name: e.target.value } })}
              />
            </label>
            <label>
              Variable type
              <select
                value={step.slot.type}
                onChange={(e) =>
                  update({
                    ...step,
                    slot: {
                      ...step.slot,
                      type: e.target.value as VariableSlot['type'],
                    },
                  })
                }
              >
                <option value="string">Text</option>
                <option value="integer">Integer</option>
                <option value="boolean">Boolean</option>
              </select>
            </label>
          </>
        )}
      </div>
    </fieldset>
  )
}

const examples = {
  string: ['Sample', 'Northwind', 'Pebble'],
  integer: [1, 2, 10],
  boolean: [true, false],
}

function Preview({
  result,
  values,
  access,
  desktop,
}: {
  result: DryRunPreview
  values: Map<string, string>
  access: Access | undefined
  desktop: boolean
}) {
  const [native, setNative] = useState<Resolution[]>()
  const [status, report] = useState('')
  const [checking, check] = useState(false)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => {
    setNative(undefined)
    report('')
    check(false)
    return () => pending.current?.abort()
  }, [access])
  async function verify() {
    if (!access || checking) return
    const task = new AbortController()
    pending.current = task
    const signal = AbortSignal.any([task.signal, access.signal])
    setNative(undefined)
    check(true)
    report('Switch to the target window now. Read-only check in 3 seconds.')
    try {
      await switchWindow(signal)
      await access.check()
      const results: Resolution[] = []
      for (const item of result.steps) {
        signal.throwIfAborted()
        results.push(await resolve(access.generation, item.step.target))
      }
      await access.check()
      signal.throwIfAborted()
      setNative(results)
      report('')
    } catch {
      if (!signal.aborted) report('Native verification unavailable. No actions executed.')
    } finally {
      if (!signal.aborted) check(false)
    }
  }
  const region = useRef<HTMLElement>(null)
  useEffect(() => {
    region.current?.focus()
  }, [])
  return (
    <section ref={region} tabIndex={-1} className="pb-preview" aria-label="Preview results">
      <h3 role="status">
        <ShieldCheck />
        Dry-run preview — no actions executed
      </h3>
      {desktop && (
        <>
          <button disabled={!access || checking} onClick={verify}>
            Check native targets
          </button>
          <p>
            {!access
              ? 'Active watcher consent required.'
              : status ||
                'Switch to the target window within 3 seconds. Missing can also mean a blocked or unavailable control.'}
          </p>
        </>
      )}
      {(result.state === 'needs_review' || native?.some((r) => r !== 'resolved')) && (
        <p role="alert">Paused for review. Check each unresolved target before trying again.</p>
      )}
      <ol>
        {result.steps.map(({ step, resolution }, i) => (
          <li key={i}>
            <div className="pb-line">
              <strong>
                {i + 1}. {effects[step.action]} · {step.target.name_path.join(' › ')}
              </strong>
              <span className="pb-resolution" data-result={resolution}>
                {desktop ? 'Backend · ' : ''}
                {resolution}
              </span>
              {native && (
                <span className="pb-resolution" data-result={native[i]}>
                  Native · {native[i]}
                </span>
              )}
            </div>
            {step.action === 'set_value' && (
              <p>
                {step.slot.name} = {values.get(step.slot.name)}
              </p>
            )}
            {resolution === 'missing' && (
              <p>No safe match. The control or native snapshot may be unavailable.</p>
            )}
            {resolution === 'ambiguous' && (
              <p>Multiple controls match. Review the application and control path.</p>
            )}
            <small>
              <LockKeyhole /> Approval required
            </small>
          </li>
        ))}
      </ol>
    </section>
  )
}

export function PlaybooksPanel({ connection, selected, onSelect }: Props) {
  const { access, desktop, reason } = useNativeAccess(connection)
  const [books, setBooks] = useState<Playbook[]>([])
  const [book, setBook] = useState<Playbook>()
  const [draft, setDraft] = useState<Playbook>()
  const [preview, show] = useState<DryRunPreview>()
  const [values, setValues] = useState(new Map<string, string>())
  const [busy, setBusy] = useState('')
  const [error, fail] = useState('')
  const [saved, announce] = useState('')
  const [conflict, block] = useState(false)
  const [deleting, confirm] = useState(false)
  const mounted = useRef(false)
  const dirty = draft !== book

  function choose(next?: Playbook) {
    setBook(next)
    setDraft(next)
    setValues(new Map())
    show(undefined)
    confirm(false)
    block(false)
    onSelect(next)
    if (next) setBooks((rows) => rows.map((b) => (b.playbook_id === next.playbook_id ? next : b)))
  }

  async function request(label: string, work: (api: PlaybooksClient) => Promise<() => void>) {
    if (!connection || busy) return
    setBusy(label)
    fail('')
    announce('')
    show(undefined)
    try {
      const apply = await work(new PlaybooksClient(connection))
      if (mounted.current) apply()
    } catch (err) {
      if (!mounted.current) return
      if (err instanceof ApiError && err.status === 409) {
        confirm(false)
        block(true)
      }
      if (err instanceof ApiError && err.status === 404) {
        setBooks([])
        choose()
      }
      if (desktop && err instanceof ApiError && [401, 403, 503].includes(err.status))
        window.dispatchEvent(new Event('pebble:watch-reset'))
      fail(notice(err))
    } finally {
      if (mounted.current) setBusy('')
    }
  }

  function reload() {
    void request('Loading playbooks…', async (api) => {
      const rows = await api.list()
      return () => {
        setBooks(rows)
        choose(rows.find((row) => row.playbook_id === selected?.playbook_id))
      }
    })
  }
  useEffect(() => {
    mounted.current = true
    reload()
    return () => {
      mounted.current = false
    }
  }, [])

  function inspect(id: string) {
    void request('Opening playbook…', async (api) => {
      const latest = await api.inspect(id)
      return () => choose(latest)
    })
  }

  function edit(next: Playbook) {
    setDraft(next)
    fail('')
    show(undefined)
    announce('')
    confirm(false)
  }

  return (
    <section className="studio" aria-label="Playbooks Studio">
      <Teaching
        access={access}
        reason={reason}
        connection={connection}
        disabled={!!busy || dirty || conflict || deleting}
        onSaved={(saved) => {
          setBooks((rows) => [saved, ...rows.filter((b) => b.playbook_id !== saved.playbook_id)])
        }}
      />
      {!connection ? (
        <p className="pb-note">
          Playbooks require the local backend. Choose a connected runner in Settings. Northwind
          samples remain available offline.
        </p>
      ) : (
        <>
          {error && <p role="alert">{error}</p>}
          {(busy || saved) && <p role="status">{busy || saved}</p>}
          <div className="pb-layout">
            <nav aria-label="Playbook library">
              <div className="pb-line">
                <h2>Library</h2>
                <button disabled={!!busy || dirty} onClick={reload}>
                  Refresh
                </button>
              </div>
              {!busy && !error && !books.length && <p>No saved playbooks yet.</p>}
              {books.map((row) => (
                <button
                  key={row.playbook_id}
                  disabled={!!busy || dirty}
                  aria-current={row.playbook_id === book?.playbook_id ? 'true' : undefined}
                  onClick={() => inspect(row.playbook_id)}
                >
                  <BookOpen />
                  <div>
                    {row.name}
                    <small>
                      v{row.version} · {row.steps.length}{' '}
                      {row.steps.length === 1 ? 'step' : 'steps'}
                    </small>
                  </div>
                  <ChevronRight />
                </button>
              ))}
            </nav>
            {!book || !draft ? (
              <p className="pb-note">
                Choose a saved playbook to inspect its controls and preview proposed changes.
              </p>
            ) : (
              <div className="pb-editor">
                <div className="pb-line">
                  <h2>
                    Steps <small>v{book.version}</small>
                  </h2>
                  <button
                    className="danger"
                    disabled={!!busy || conflict}
                    onClick={() => confirm(true)}
                  >
                    <Trash2 />
                    Delete playbook
                  </button>
                </div>
                {deleting && (
                  <div className="buttons">
                    <p>Delete version {book.version} permanently? A newer revision will block deletion.</p>
                    <button disabled={!!busy} onClick={() => confirm(false)}>
                      Cancel
                    </button>
                    <button
                      disabled={!!busy}
                      onClick={() =>
                        request('Deleting…', async (api) => {
                          await api.remove(book)
                          return () => {
                            setBooks((rows) =>
                              rows.filter((row) => row.playbook_id !== book.playbook_id),
                            )
                            choose()
                            announce('Playbook deleted.')
                          }
                        })
                      }
                    >
                      Delete permanently
                    </button>
                  </div>
                )}
                {conflict && (
                  <button disabled={!!busy} onClick={() => inspect(book.playbook_id)}>
                    Reload latest version
                  </button>
                )}
                <fieldset disabled={!!busy || conflict || deleting}>
                  <label>
                    Playbook name
                    <input
                      maxLength={80}
                      value={draft.name}
                      autoComplete="off"
                      onChange={(e) => edit({ ...draft, name: e.target.value })}
                    />
                  </label>
                  {draft.steps.map((step, i) => (
                    <StepEditor
                      key={i}
                      step={step}
                      index={i}
                      update={(next) =>
                        edit({ ...draft, steps: draft.steps.map((s, j) => (i === j ? next : s)) })
                      }
                    />
                  ))}
                  <div className="buttons">
                    <button
                      disabled={!dirty}
                      onClick={() =>
                        request('Saving…', async (api) => {
                          const next = await api.save(draft)
                          return () => {
                            choose(next)
                            announce('Saved version ' + next.version)
                          }
                        })
                      }
                    >
                      Save changes
                    </button>
                    {dirty && (
                      <button
                        onClick={() => {
                          choose(book)
                          fail('')
                        }}
                      >
                        Discard edits
                      </button>
                    )}
                  </div>
                </fieldset>
                <fieldset disabled={dirty || !!busy || conflict || deleting}>
                  <h2>Preview</h2>
                  <p>
                    {dirty
                      ? 'Save or discard edits before previewing.'
                      : 'Choose an example for each variable. Only your selections go to the local preview. Nothing is saved or entered into another app.'}
                  </p>
                  <div className="pb-fields">
                    {variables(book).map((slot) => (
                      <label key={slot.name}>
                        Example for {slot.name}
                        <select
                          value={values.get(slot.name) ?? ''}
                          onChange={(e) => {
                            show(undefined)
                            setValues(new Map(values).set(slot.name, e.target.value))
                          }}
                        >
                          <option value="" disabled>Choose an example</option>
                          {examples[slot.type].map((value) => (
                            <option key={String(value)}>{String(value)}</option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                  <button
                    className="primary"
                    disabled={variables(book).some((slot) => !values.has(slot.name))}
                    onClick={() =>
                      request('Checking targets…', async (api) => {
                        const result = await api.preview(book, values)
                        return () => show(result)
                      })
                    }
                  >
                    <ScanSearch />
                    Dry-run preview
                  </button>
                </fieldset>
                {preview && (
                  <Preview result={preview} values={values} access={access} desktop={desktop} />
                )}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  )
}
