import { Fragment, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import {
  BookOpen,
  PanelLeft,
  EyeOff,
  Eye,
  PanelsTopLeft,
  Sun,
  Moon,
  Search,
  History,
  Brain,
  Inbox,
  CircleAlert,
  ArrowRight,
  ArrowUp,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  ClipboardList,
  Command,
  CornerDownLeft,
  ListChecks,
  MailX,
  Plus,
  Settings2,
  ShieldCheck,
  Shuffle,
  Sprout,
  X,
} from 'lucide-react'
import { useAgent, AgentPanel, AgentBar } from './AgentPanel'
import { PlaybooksPanel } from './PlaybooksPanel'
import type { Playbook } from './contracts'
import { Palette, type Action } from './Palette'
import { Diagnostics } from './Diagnostics'
import { Consent } from './Consent'
import { ActivityPanel } from './ActivityPanel'
import { MemoryPanel } from './Memory'
import { PreviewMemory } from './previewMemory'
import { HistoryActions } from './History'
import { ApiRunner } from './apiRunner'
import { RunnerSettings, readConfig } from './RunnerSettings'
import { PetIdentity, PetView, PlainPet, Scene, pack, pebble, companionPose, type Signal } from './Pet'
import { Gallery } from './Gallery'
import { readLibrary } from './importPet'
import { readPrefs, useDesktop, type Preferences } from './desktop'
import { Detail } from './Detail'
import { limitReason, withheld } from './outcomes'
import { SampleRunner, displayState, unverifiedCompletion, type Task } from './runner'
import { titles, samples, steps, type Sample } from './samples'

const tabs = ['Active', 'Needs attention', 'History'] as const
type Tab = (typeof tabs)[number]
type Page = 'agent' | 'playbooks' | 'tracking' | 'welcome' | 'launcher' | 'activity' | 'detail' | 'settings'
const icons = {
  standard: CalendarDays,
  'ambiguous-meeting': CircleHelp,
  'changed-intent': Shuffle,
  'revoked-gmail': MailX,
}
const scenarios = Object.keys(titles) as Sample[]
const builtin = new SampleRunner()
function group(t: Task): Tab {
  if (t.remote?.stopFence) return 'Needs attention'
  if (withheld(t) || limitReason(t)) return 'Needs attention'
  if (t.remote?.calendarOnly) return 'History'
  if (unverifiedCompletion(t)) return t.remote?.error ? 'Needs attention' : 'Active'
  if (['partial', 'failed', 'needs_input'].includes(t.job.state)) return 'Needs attention'
  return ['completed', 'stopped'].includes(t.job.state) ? 'History' : 'Active'
}
function status(t: Task) {
  if (t.remote?.stopFence)
    return 'Stop pending confirmation'
  if (withheld(t)) return 'Needs review'
  if (limitReason(t)) return 'Incomplete'
  if (t.remote?.calendarOnly) return 'partial · calendar only'
  if (unverifiedCompletion(t)) return t.remote?.error ? 'Result unavailable' : 'Verifying result'
  return t.job.state.replace('_', ' ')
}
function last(t: Task) {
  if (t.remote?.stopFence || unverifiedCompletion(t)) return status(t)
  if (withheld(t)) return 'Unsupported claim flagged'
  const limit = limitReason(t)
  if (limit) return limit
  const key = t.events.at(-1)?.display_key
  if (t.job.state === 'partial' && key === 'brief.verified') return 'Full result not verified'
  if (key) return Object.hasOwn(steps, key) ? steps[key] : key
  return t.remote ? status(t) : 'Starting local sample'
}
function Launcher({
  run,
  recent,
  view,
  blocked,
  live,
}: {
  run: (sample: Sample) => void
  recent: Task[]
  view: (t: Task) => void
  blocked: boolean
  live: boolean
}) {
  const [query, change] = useState('')
  function submit() {
    const sample = /revok|permission|lost access/i.test(query)
      ? 'revoked-gmail'
      : /ambiguous|two meetings|overlap/i.test(query)
        ? 'ambiguous-meeting'
        : /friday|alpine|changed intent|switch/i.test(query)
          ? 'changed-intent'
          : 'standard'
    run(sample)
  }
  return (
    <>
      {live ? (
        <button className="prepare primary" disabled={blocked} onClick={() => run('standard')}>
          Prepare next Google meeting
        </button>
      ) : (
        <>
          <div className="composer">
            <textarea
              aria-label="Sample request"
              autoFocus
              rows={2}
              disabled={blocked}
              value={query}
              onChange={(e) => change(e.target.value)}
              placeholder={samples.standard.request}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  if (!e.repeat) submit()
                }
              }}
            />
            <div className="row">
              <small>
                <CornerDownLeft /> Run sample · Shift + Enter for a new line
              </small>
              <button
                className="primary icon"
                aria-label="Run request"
                onClick={submit}
                disabled={blocked}
              >
                <ArrowUp />
              </button>
            </div>
          </div>
          <h3>Quick samples <small>Fictional data</small></h3>
          <div className="chips">
            {scenarios.map((key) => {
              const Icon = icons[key]
              return (
                <button onClick={() => run(key)} key={key} disabled={blocked}>
                  <Icon />
                  {titles[key]}
                  <ChevronRight />
                </button>
              )
            })}
          </div>
          <small className="sample-note">Other requests open the sample meeting brief.</small>
        </>
      )}
      {recent.length > 0 && (
        <>
          <h3>Recent tasks</h3>
          {recent.slice(0, 2).map((t) => (
            <button className="row recent" key={t.job.job_id} onClick={() => view(t)}>
              {t.remote?.live ? 'Google meeting brief' : titles[t.sample]} · {status(t)}{' '}
              <ChevronRight />
            </button>
          ))}
        </>
      )}
    </>
  )
}

export function App({ runner: local = builtin }: { runner?: SampleRunner }) {
  const [config, configure] = useState(readConfig)
  const [remote, connect] = useState(() => (config.enabled ? new ApiRunner(config) : null))
  const runner = remote ?? local
  useEffect(() => remote?.start(), [remote])
  const [playbook, selectBook] = useState<Playbook>()
  const [compactTracking, expandTracking] = useState(false)
  const [collapsed, collapse] = useState(false)
  const [palette, openPalette] = useState(false)
  const [prefs, set] = useState(readPrefs)
  const [library, update] = useState(readLibrary)
  const pet = [...pack, ...library].find((item) => item.id === prefs.petId) ?? pebble
  const patch = (p: Partial<Preferences>) => set((old) => ({ ...old, ...p }))
  const [page, go] = useState<Page>(prefs.ready ? 'launcher' : 'welcome')
  const [previewMemory] = useState(() => new PreviewMemory())
  const [temporaryMemory, setTemporaryMemory] = useState(false)
  const [panel, show] = useState<'Appearance' | 'Connections' | 'Memory' | 'Diagnostics'>(
    'Appearance',
  )
  const [message, announce] = useState('')
  const historyStatus = useRef<HTMLParagraphElement>(null)
  const [tab, select] = useState<Tab>('Active')
  const [selected, pick] = useState<Task>()
  const [back, remember] = useState<Page>('welcome')
  const [celebrate, cheer] = useState(false)
  const heading = useRef<HTMLElement>(null)
  const revision = useSyncExternalStore(runner.subscribe, runner.snapshot)
  const all = runner.tasks
  useLayoutEffect(() => {
    if (selected && !all.includes(selected)) {
      pick(undefined)
      if (page === 'detail') go('activity')
      if (back === 'detail') remember('activity')
    }
  }, [revision, selected, page, back, all])
  const active = all.filter((t) => group(t) === 'Active')
  const attention = all.filter((t) => group(t) === 'Needs attention')
  const [micRisk, setMicRisk] = useState(false)
  const [signal, setSignal] = useState<Signal>()
  const preview = useAgent(() => openPalette(false))
  const agentState = preview.run?.job.state
  const states = [...active, ...attention].map((t) =>
    unverifiedCompletion(t) ? (t.remote?.error ? 'failed' : 'queued') : displayState(t),
  )
  if (agentState && !['completed', 'stopped'].includes(agentState)) states.push(agentState)
  const pose = companionPose(
    states,
    remote ? signal : undefined,
    page === 'launcher',
    celebrate,
  )
  // Voice jobs are submitted by the backend, without a desktop POST receipt.
  useEffect(() => {
    if (!remote || !micRisk) return
    const timer = setInterval(remote.pollVoiceJobs, 5000)
    return () => clearInterval(timer)
  }, [remote, micRisk])
  function settings() {
    show('Appearance')
    announce('')
    if (page !== 'settings') remember(page)
    go('settings')
  }
  function activity(tab: Tab) {
    announce('')
    select(tab)
    go('activity')
  }
  async function deleteHistoryJob(task: Task) {
    const status = historyStatus.current
    announce('')
    await runner.deleteJob(task)
    // The user may have changed tabs, workspaces or pages during a slow DELETE.
    if (!status || status !== historyStatus.current) return
    announce(!remote
      ? 'Local preview job removed.'
      : remote.recoveryBlocked
        ? 'Workspace deletion confirmed. Local cached progress could not be cleared.'
        : 'Job deleted.')
    status.focus()
  }
  function launcher() {
    if (page !== 'launcher') {
      remember(page)
      go('launcher')
    } else focusLauncher()
  }
  function focusLauncher() {
    const main = heading.current
    const target = main?.querySelector<HTMLElement>('.composer textarea:enabled, .prepare:enabled')
    const destination = target ?? main
    destination?.focus({ preventScroll: true })
  }
  function dismiss() {
    if (page === 'settings') go(back)
    else if (page === 'launcher') {
      if (isTauri()) void invoke('dismiss')
      else go(selected ? 'detail' : 'activity')
    } else if (page === 'detail') activity(selected ? group(selected) : 'Active')
  }
  function view(t: Task) {
    if (t.deleting) return
    pick(t)
    go('detail')
  }
  // Keep the same key for repeated activation until the submitting surface unmounts.
  const pendingKey = useRef<string | null>(null)
  function start(sample: Sample, live = !!remote?.live) {
    if (remote?.recoveryBlocked) return
    pendingKey.current ??= crypto.randomUUID()
    const task = remote
      ? remote.submit(sample, pendingKey.current, live)
      : local.submit(sample, pendingKey.current)
    patch({ ready: true, name: prefs.name.trim() || pet.name })
    view(task)
  }
  const error = useDesktop(prefs, pose, pet, (action) => {
    if (action === 'visibility') set((old) => ({ ...old, hidden: !old.hidden }))
    if (action === 'hide') set((old) => ({ ...old, hidden: true }))
    if (action === 'hide-pet') patch({ hidden: true })
    if (action === 'show-pet') patch({ hidden: false, ready: true })
    if (action === 'plain') set((old) => ({ ...old, plain: !old.plain }))
    if (action === 'active') activity('Active')
    if (action === 'launcher') launcher()
  })
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (!e.repeat) openPalette(!palette)
        return
      }
      if (palette) return
      if (e.key === 'Escape') dismiss()
      if (e.code === 'Space' && (e.metaKey || e.ctrlKey) && e.shiftKey) {
        e.preventDefault()
        launcher()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  useLayoutEffect(() => {
    // The persistent activity indicator also acknowledges background updates.
    if (runner.latest) runner.visual(runner.latest)
    runner.measureDisplay()
    if (page === 'detail' && selected) pendingKey.current = null
  }, [revision, page, selected, runner])
  useEffect(() => {
    // Avoid a forced layout on the submission path. Keep launcher autofocus intact.
    if (page === 'launcher') {
      if (remote?.live || remote?.recoveryBlocked) focusLauncher()
      return
    }
    heading.current?.closest('.frame')?.scrollTo?.(0, 0)
    if (page !== 'detail') {
      heading.current?.focus({ preventScroll: true })
      heading.current?.scrollTo?.(0, 0)
      return
    }
    const frame = requestAnimationFrame(() => {
      if (heading.current?.contains(document.activeElement)) return
      heading.current?.focus({ preventScroll: true })
      heading.current?.scrollTo?.(0, 0)
    })
    return () => cancelAnimationFrame(frame)
  }, [page, selected])
  const observed = useRef(new Set<Task>())
  useEffect(() => {
    for (const task of all) {
      if (displayState(task) !== 'completed') observed.current.add(task)
      else if (!unverifiedCompletion(task) && observed.current.delete(task)) cheer(true)
    }
    for (const task of observed.current) if (!all.includes(task)) observed.current.delete(task)
  }, [revision, all])
  useEffect(() => {
    if (!celebrate) return
    const timer = setTimeout(() => cheer(false), 1350)
    return () => clearTimeout(timer)
  }, [celebrate])

  const tabIcons = { Active: Inbox, History, 'Needs attention': CircleAlert }
  const name = prefs.name.trim() || pet.name
  const welcome = page === 'welcome'
  const patchToggle = (label: string, key: 'plain' | 'hidden' | 'reduced' | 'onTop') => (
    <label className="toggle">
      <input type="checkbox" checked={prefs[key]} onChange={() => patch({ [key]: !prefs[key] })} />
      {label}
    </label>
  )
  const gallery = (
    <Gallery
      prefs={prefs}
      patch={patch}
      selected={pet}
      library={library}
      update={update}
      settings={!welcome}
    />
  )
  const latest = runner.latest
  const themeLabel = prefs.light ? 'Switch to dark theme' : 'Switch to light theme'
  const toggleTheme = () => patch({ light: !prefs.light })
  function memory() {
    settings()
    show('Memory')
  }
  const commands: Action[] = palette
    ? [
        ...all.flatMap((task, i) =>
          task.deleting
            ? []
            : [
                {
                  label:
                    'Job ' +
                    (all.length - i) +
                    ' · ' +
                    (task.meeting?.title ??
                      (task.remote?.live ? 'Google meeting' : titles[task.sample])) +
                    ' · ' +
                    status(task),
                  run: () => view(task),
                },
              ],
        ),
        ...(!remote?.recoveryBlocked
          ? scenarios.map((sample) => ({
              label: 'Run sample · ' + titles[sample],
              run: () => start(sample, false),
            }))
          : []),
        { label: 'Open launcher', run: launcher },
        { label: 'Open history', run: () => activity('History') },
        { label: 'Agent preview', run: () => go('agent') },
        { label: 'Open playbooks', run: () => go('playbooks') },
        { label: 'Open memory', run: memory },
        { label: 'Open settings', run: settings },
        { label: themeLabel, run: toggleTheme },
      ]
    : []
  return (
    <div
      data-theme={prefs.light ? 'light' : 'dark'}
      className={
        'frame ' +
        (prefs.reduced || prefs.plain ? 'reduced ' : '') +
        (collapsed && !welcome ? 'compact ' : '') +
        page
      }
    >
      {palette && (
        <Palette actions={commands} close={() => openPalette(false)}>
          <AgentBar {...preview} launcher={page === 'launcher'} />
        </Palette>
      )}
      <a className="skip-main" href="#workspace">
        Skip to workspace
      </a>
      {page !== 'launcher' && <header>
        <div className="brand">
          {!welcome && (
            <button
              className="icon rail-toggle"
              aria-label="Toggle sidebar"
              aria-expanded={!collapsed}
              onClick={() => collapse(!collapsed)}
            >
              <PanelLeft />
            </button>
          )}
          <Sprout />
          Pebble
        </div>
        <div className="tools">
          <button
            className="command-key"
            aria-label="Command palette"
            onClick={() => openPalette(true)}
          >
            <Search />
            <span>Commands</span>
            <kbd>{navigator.platform.startsWith('Mac') ? '⌘ K' : 'Ctrl K'}</kbd>
          </button>
          <button className="icon" aria-label={themeLabel} onClick={toggleTheme}>
            {prefs.light ? <Moon /> : <Sun />}
          </button>
          {welcome ? (
            <span className="local">
              <ShieldCheck />
              {remote?.live ? 'Live Google Workspace' : remote ? 'Synthetic API' : 'Local sample'}
            </span>
          ) : (
            <>
              <button onClick={launcher} aria-label="Open launcher">
                <Plus />
                New sample
              </button>
              <button onClick={() => activity('Active')} aria-label="Activity">
                <ListChecks />
                <span>Activity</span>
                {active.length || attention.length ? ' ' + (active.length + attention.length) : ''}
              </button>
            </>
          )}
          <button
            className="icon"
            aria-label="Settings"
            onClick={() => (page === 'settings' ? go(back) : settings())}
          >
            <Settings2 />
          </button>
        </div>
      </header>}
      <div className="layout">
        <aside hidden={page === 'launcher' || (collapsed && !welcome)}>
          {welcome ? (
            <Scene pet={pet} pose={pose} {...prefs} />
          ) : (
            <>
              <button className="portrait" aria-label="Launch sample" onClick={launcher}>
                {prefs.hidden ? (
                  <span className="shortcut">
                    <Command /> ⇧ Space
                  </span>
                ) : (
                  prefs.plain ? <PlainPet pose={pose} /> : <PetView pet={pet} pose={pose} {...prefs} />
                )}
              </button>
              <div className="companion">
                <h2>{name}</h2>
                <small>
                  <span className="dot" />
                  {remote?.live ? 'Live Google Workspace' : remote ? 'Sample workspace' : 'Local only'}
                </small>
              </div>
              <nav aria-label="Activity panel">
                {tabs.map((t) => {
                  const Icon = tabIcons[t]
                  return (
                    <button
                      key={t}
                      aria-current={page === 'activity' && tab === t ? 'page' : undefined}
                      onClick={() => activity(t)}
                    >
                      <Icon />
                      {t} <span>{all.filter((a) => group(a) === t).length}</span>
                    </button>
                  )
                })}
                <button onClick={() => go('tracking')} aria-current={page === 'tracking' ? 'page' : undefined}>
                  <ShieldCheck />Daily activity
                </button>
                <button onClick={() => go('playbooks')} aria-current={page === 'playbooks' ? 'page' : undefined}>
                  <BookOpen />Playbooks
                </button>
                <button onClick={() => go('agent')} aria-current={page === 'agent' ? 'page' : undefined}>
                  <ListChecks />Agent preview
                </button>
                <button aria-label="Open memory" onClick={memory}>
                  <Brain />
                  Memory
                </button>
                <button aria-label="Open settings" onClick={settings}>
                  <Settings2 />
                  Settings
                </button>
              </nav>
              {isTauri() && prefs.ready && (
                <button onClick={() => patch({ hidden: !prefs.hidden })}>
                  {prefs.hidden ? 'Show on screen' : 'Remove from screen'}
                </button>
              )}
              <button className="shortcut" onClick={launcher}>
                <Command /> ⇧ Space <span>Launcher</span>
              </button>
            </>
          )}
        </aside>
        <main id="workspace" aria-label="Pebble workspace" ref={heading} tabIndex={-1}>
          <AgentBar
            {...preview}
            focusStop={page === 'agent'}
            launcher={page === 'launcher'}
            review={page === 'agent' ? undefined : () => go('agent')}
          />
          {page === 'agent' && <AgentPanel agent={preview.agent} run={preview.run} />}
          {page === 'launcher' && (
            <div className="launch-banner">
              <PetIdentity {...prefs} name={name} pose={pose} pet={pet} />
              <div className="launch-tools">
                <button aria-label={themeLabel} title={themeLabel} onClick={toggleTheme}>
                  {prefs.light ? <Moon /> : <Sun />}
                </button>
                <button aria-label="Settings" title="Settings" onClick={settings}><Settings2 /></button>
                <button aria-label="Dismiss launcher" title="Close (Esc)" onClick={dismiss}><X /></button>
              </div>
            </div>
          )}
          {remote?.historyError && (
            <p className="network-status" role="alert">
              {remote.historyError}{' '}
              {!remote.recoveryBlocked && <button onClick={remote.reconnect}>Reconnect API</button>}
            </p>
          )}
          {remote &&
            page !== 'detail' &&
            all
              .filter(
                (t) =>
                  t.remote?.stopFence || t.remote?.conflict || t.remote?.error,
              )
              .map((t) => (
                <button
                  className="recent network-status"
                  key={t.request_key}
                  onClick={() => view(t)}
                >
                  {t.remote?.live ? 'Google meeting brief' : titles[t.sample]} · {status(t)}{' '}
                  {t.remote?.error}
                </button>
              ))}
          {error && <p role="alert">{error}</p>}
          {welcome && (
            <>
              <h1>
                Meet <span>{name}</span>
              </h1>
              <p>
                Try a fictional meeting brief and a private draft on this device.
              </p>
              {gallery}
              {patchToggle('Plain icon', 'plain')}
              <div className="actions">
                <button
                  className="primary try"
                  onClick={() => start('standard', false)}
                  disabled={remote?.recoveryBlocked}
                >
                  Try sample <ArrowRight />
                </button>
                <button
                  className="connect"
                  aria-label="Connect account"
                  onClick={() => {
                    settings()
                    show('Connections')
                  }}
                >
                  Connect account
                </button>
                <button
                  className="skip"
                  onClick={() => {
                    patch({ ready: true, name })
                    launcher()
                  }}
                >
                  Skip
                </button>
              </div>
            </>
          )}
          {page === 'launcher' && (
            <>
              <Launcher
                run={start}
                recent={[...attention, ...active, ...all.filter((t) => group(t) === 'History')]}
                view={view}
                blocked={!!remote?.recoveryBlocked}
                live={!!remote?.live}
              />
              {playbook && <button className="row recent" onClick={() => go('playbooks')}>
                <BookOpen />Playbook · {playbook.name} · v{playbook.version}<ChevronRight />
              </button>}
              <div className="launch-summary">
                <button aria-label="Daily activity" onClick={() => go('tracking')}>
                  <History />Daily activity
                </button>
                <div className="launch-counts" hidden={!active.length && !attention.length}>
                  <button onClick={() => activity('Active')}>{active.length} active</button>
                  <button onClick={() => activity('Needs attention')}>{attention.length} to review</button>
                </div>
                <button aria-expanded={compactTracking} onClick={() => expandTracking(!compactTracking)}>
                  Tracking controls
                </button>
              </div>
            </>
          )}
          {page === 'playbooks' && <PlaybooksPanel key={"playbooks-" + config.scope} connection={remote ? config : null}
            selected={playbook} onSelect={selectBook} />}
          <ActivityPanel watcherPermit={preview.agent.watcherPermit} onMicRisk={setMicRisk} onSignal={setSignal} key={config.scope} connection={remote ? config : null}
            visible={page === 'tracking' || (page === 'launcher' && compactTracking)}
            compact={page === 'launcher'} />
          {page === 'launcher' && (
            <div className="launch-footer">
              <button onClick={() => patch({ hidden: !prefs.hidden })}>
                {prefs.hidden ? <Eye /> : <EyeOff />}{prefs.hidden ? 'Show pet' : 'Hide pet'}
              </button>
              <button aria-label="Command palette" title="Commands (Ctrl/⌘ K)" onClick={() => openPalette(true)}>
                {navigator.platform.startsWith('Mac') ? <Command /> : 'Ctrl'} K
              </button>
              <button onClick={() => selected ? view(selected) : activity('Active')}>
                <PanelsTopLeft />Open Workspace
              </button>
            </div>
          )}
          {page === 'settings' && (
            <>
              <div className="row">
                <h1>Settings</h1>
                <button onClick={dismiss}>Done</button>
              </div>
              <div className="filters">
                {(['Appearance', 'Connections', 'Memory', 'Diagnostics'] as const).map((name) => (
                  <button key={name} aria-pressed={panel === name} onClick={() => show(name)}>
                    {name}
                  </button>
                ))}
              </div>
              {panel !== 'Diagnostics' && micRisk && (
                <p>Confirm microphone mute before switching runners.</p>
              )}
              {panel !== 'Diagnostics' && !micRisk && (
                <RunnerSettings
                  config={config}
                  apply={(next) => {
                    if (
                      config.enabled === next.enabled &&
                      !!config.live === !!next.live &&
                      config.base === next.base &&
                      config.token === next.token
                    )
                      return
                    selectBook(undefined)
                    configure(next)
                    connect(next.enabled ? new ApiRunner(next) : null)
                    pick(undefined)
                    if (back === 'detail') remember('activity')
                  }}
                />
              )}
              {panel === 'Diagnostics' ? (
                <Diagnostics runner={runner} />
              ) : panel === 'Connections' ? (
                <Consent key={config.scope} api={remote?.workspace} />
              ) : panel === 'Memory' ? (
                <MemoryPanel
                  key={remote ? config.scope : 'preview'}
                  api={remote?.workspace ?? previewMemory}
                  temporary={temporaryMemory}
                  onTemporaryChange={setTemporaryMemory}
                />
              ) : (
                <>
                  {gallery}
                  <h3>Appearance</h3>
                  <div className="toggles">
                    {patchToggle('Plain icon', 'plain')}
                    {patchToggle('Hide pet', 'hidden')}
                    {patchToggle('Reduced motion', 'reduced')}
                    {patchToggle('Always on top', 'onTop')}
                  </div>
                  <label>
                    Pet size
                    <select value={prefs.size} onChange={(e) => patch({ size: e.target.value })}>
                      <option value="small">Small</option>
                      <option value="medium">Medium</option>
                      <option value="large">Large</option>
                    </select>
                  </label>
                  {isTauri() && (
                    <button
                      onKeyDown={(e) => {
                        const d: Record<string, number[]> = {
                          ArrowLeft: [-30, 0],
                          ArrowRight: [30, 0],
                          ArrowUp: [0, -30],
                          ArrowDown: [0, 30],
                        }
                        const delta = d[e.key]
                        if (delta) {
                          e.preventDefault()
                          void invoke('nudge', { dx: delta[0], dy: delta[1] }).catch(() =>
                            announce('Keyboard positioning is unavailable. Drag the pet to move it.'),
                          )
                        }
                      }}
                    >
                      Move pet with arrow keys
                    </button>
                  )}
                  {message && <p role="status">{message}</p>}
                  <p>
                    Appearance stays on this device. API jobs and saved live drafts persist on the
                    local server.
                  </p>
                </>
              )}
            </>
          )}
          {page === 'activity' && (
            <>
              <h1>Activity</h1>
              <div className="filters">
                {tabs.map((t) => (
                  <button key={t} aria-pressed={tab === t} onClick={() => activity(t)}>
                    {t}
                  </button>
                ))}
              </div>
              <h2>{tab}</h2>
              <p key={config.scope + tab} ref={historyStatus} role="status" aria-live="polite" tabIndex={-1}>
                {message}
              </p>
              {all
                .filter((t) => group(t) === tab)
                .map((task) => (
                  <Fragment key={task.job.job_id}>
                    <button className="task" disabled={task.deleting} onClick={() => view(task)}>
                      <b>
                        {task.meeting?.title ??
                          (task.remote?.live ? 'Google meeting brief' : titles[task.sample])}{' '}
                        <span className="pill" data-state={displayState(task)}>
                          {status(task)}
                        </span>
                      </b>
                      <span>
                        {runner.position(task)
                          ? 'Queue position ' + runner.position(task)
                          : last(task)}
                      </span>
                      <small>
                        {task.remote?.live
                          ? (task.brief?.evidence[0]?.account ?? 'Google Workspace')
                          : task.inputs.account}{' '}
                        ·{' '}
                        {new Date(
                          task.events.at(-1)?.timestamp_utc ?? Date.now(),
                        ).toLocaleTimeString()}
                      </small>
                    </button>
                    {tab === 'Active' && task.remote?.live && (
                      <small>Stop the job before deleting it.</small>
                    )}
                    {!task.remote?.stopFence && (tab === 'History' ||
                      (task.remote?.live && ['partial', 'failed'].includes(task.job.state))) && (
                      <HistoryActions
                        task={task}
                        runner={runner}
                        onDelete={() => deleteHistoryJob(task)}
                      />
                    )}
                  </Fragment>
                ))}
              {!all.some((t) => group(t) === tab) && (
                <div className="empty">
                  <ClipboardList />
                  <p>
                    {tab === 'History'
                      ? 'No finished samples yet.'
                      : tab === 'Active'
                        ? 'No active samples.'
                        : 'Nothing needs your attention.'}
                  </p>
                  <button className="primary" onClick={launcher}>
                    Open launcher
                  </button>
                </div>
              )}
            </>
          )}
          {page === 'detail' && selected && (
            <>
              <div className="row detail-top">
                <button aria-label="Back to activity" onClick={() => activity(group(selected))}>
                  <ChevronLeft />
                  Activity
                </button>
                <span className="pill" data-state={displayState(selected)}>
                  {status(selected)}
                </span>
              </div>
              <small>
                {selected.remote?.live ? 'Google meeting brief' : titles[selected.sample]} ·{' '}
                {selected.remote?.live ? 'Live Google Workspace' : 'Fictional sample'}
              </small>
              {!selected.remote?.stopFence && !selected.meeting && selected.job.state !== 'needs_input' && (
                <h2>{last(selected)}</h2>
              )}
              <Detail
                key={selected.job.job_id + ':' + selected.job.version}
                runner={runner}
                task={selected}
              />
            </>
          )}
        </main>
      </div>
      <div className="sr" role="status" aria-live="polite" aria-atomic="true">
        {latest &&
          'Task ' +
            (all.length - all.indexOf(latest)) +
            ' · ' +
            titles[latest.sample] +
            ' · ' +
            (latest.remote?.stopFence ? status(latest) : last(latest))}
      </div>
    </div>
  )
}
