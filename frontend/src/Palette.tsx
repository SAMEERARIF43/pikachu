import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Search, CornerDownLeft } from 'lucide-react'

export type Action = { label: string; run: () => void }

export function Palette({ actions, close, children }: {
  actions: Action[]
  close: () => void
  children?: React.ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, filter] = useState('')
  const [index, select] = useState(0)
  const matches = actions.filter((a) => a.label.toLowerCase().includes(query.trim().toLowerCase()))
  const current = Math.min(index, matches.length - 1)
  useLayoutEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    return () => modal.close()
  }, [])
  useEffect(() => {
    dialog.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [current, query])
  function choose(action: Action) {
    dialog.current?.close()
    close()
    action.run()
  }
  return (
    <dialog
      ref={dialog}
      className="palette"
      aria-label="Command palette"
      onCancel={close}
      onClick={(e) => {
        if (e.target === dialog.current) close()
      }}
    >
      {children}
      <div className="search">
        <Search />
        <input
          autoFocus
          role="combobox"
          aria-label="Search commands"
          aria-expanded="true"
          aria-controls="commands"
          aria-activedescendant={current >= 0 ? 'cmd-' + current : undefined}
          placeholder="Search jobs and commands…"
          value={query}
          onChange={(e) => {
            filter(e.target.value)
            select(0)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || !matches.length) return
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              select((current + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length)
            } else if (e.key === 'Enter' && !e.repeat) {
              e.preventDefault()
              choose(matches[current]!)
            }
          }}
        />
        <button onClick={close} aria-label="Close commands">
          Esc
        </button>
      </div>
      <div role="listbox" aria-label="Commands" id="commands">
        {matches.map((action, i) => (
          <button
            key={action.label}
            id={'cmd-' + i}
            role="option"
            tabIndex={-1}
            aria-selected={current === i}
            onClick={() => choose(action)}
          >
            {action.label}
            {current === i && <CornerDownLeft />}
          </button>
        ))}
      </div>
      {!matches.length && <p role="status">No matching commands</p>}
    </dialog>
  )
}
