import type { Memory, Workspace } from './workspace'

export type PreviewItem = Memory & {
  origin: 'User-provided' | 'Observed' | 'Inferred'
  scope: 'Northwind sample' | 'Local preview'
  expiry: 'No expiry' | 'On reload'
}

const deletionKey = 'pebble.preview.memory.forgotten'
type Deletion = { id: string; forgotten_at_utc: string }

function deletions(): Deletion[] {
  const records: unknown = JSON.parse(sessionStorage.getItem(deletionKey) ?? '[]')
  if (!Array.isArray(records)) throw Error('Invalid preview deletion log')
  return records.map(({ id, forgotten_at_utc }) => {
    if (
      typeof id !== 'string' ||
      !/^(sample-[123]|[a-f0-9-]{36})$/.test(id) ||
      typeof forgotten_at_utc !== 'string' ||
      new Date(forgotten_at_utc).toISOString() !== forgotten_at_utc
    ) {
      throw Error('Invalid preview deletion')
    }
    return { id, forgotten_at_utc }
  })
}

// One instance per open app. Only opaque deletion IDs and times survive a reload.
export class PreviewMemory implements Pick<Workspace, 'memories' | 'save' | 'forget'> {
  private pending: Deletion[] = []
  private items: PreviewItem[] = [
    {
      id: 'sample-1', kind: 'preference', value: 'Keep meeting briefs to three bullets.',
      origin: 'User-provided', scope: 'Northwind sample', expiry: 'No expiry',
    },
    {
      id: 'sample-2', kind: 'fact', value: 'Northwind reviews use Pacific time.',
      origin: 'Observed', scope: 'Northwind sample', expiry: 'No expiry',
    },
    {
      id: 'sample-3', kind: 'preference', value: 'Lead with delivery changes.',
      origin: 'Inferred', scope: 'Northwind sample', expiry: 'No expiry',
    },
  ]

  async memories(signal: AbortSignal) {
    signal.throwIfAborted()
    const hidden = new Set(deletions().map((record) => record.id))
    this.items = this.items.filter((item) => !hidden.has(item.id))
    return this.items
  }

  async save(input: Omit<Memory, 'id'>, signal: AbortSignal, existing?: string) {
    signal.throwIfAborted()
    const hidden = deletions()
    if (!input.value.trim()) throw Error('Empty memory')
    if (existing && (!this.items.some((m) => m.id === existing) ||
      hidden.some((record) => record.id === existing))) {
      throw Error('Stale preview edit')
    }
    const item: PreviewItem = {
      ...input, id: existing ?? crypto.randomUUID(), origin: 'User-provided',
      scope: 'Local preview', expiry: 'On reload',
    }
    this.items = existing ? this.items.map((m) => m.id === existing ? item : m) : [item, ...this.items]
    return item
  }

  async forget({ id }: Memory, signal: AbortSignal) {
    signal.throwIfAborted()
    this.items = this.items.filter((m) => m.id !== id)
    this.pending.push({ id, forgotten_at_utc: new Date().toISOString() })
    try {
      sessionStorage.setItem(deletionKey, JSON.stringify([...deletions(), ...this.pending]))
      this.pending = []
      return true
    } catch {
      // Keep the in-memory purge even if the browser refuses session storage.
      return false
    }
  }
}
