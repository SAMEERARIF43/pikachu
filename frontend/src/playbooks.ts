import { checkedCapture, type Observation } from './nativeUia'
import { Client } from './api'
import { parse, type Playbook, type UIAStep, type VariableSlot } from './contracts'

export class InvalidPlaybook extends Error {}

function segment(id: string) {
  if (!/^[a-zA-Z0-9._-]+$/.test(id) || id === '.' || id === '..' || id === 'recordings')
    throw new InvalidPlaybook()
  return id
}

export function variables(book: Playbook) {
  const slots = new Map<string, VariableSlot>()
  for (const step of book.steps) {
    if (step.action !== 'set_value') continue
    const { name, type } = step.slot
    if (
      /password|passcode|secret|token|credential/i.test(name) ||
      (slots.has(name) && slots.get(name)?.type !== type)
    )
      throw new InvalidPlaybook()
    slots.set(name, step.slot)
  }
  return [...slots.values()]
}

function validateBook(input: unknown) {
  try {
    const book = parse('Playbook', input)
    segment(book.playbook_id)
    variables(book)
    return book
  } catch {
    throw new InvalidPlaybook()
  }
}

// Compare semantic fields independently of JSON property order.
function sameStep(a: UIAStep, b: UIAStep) {
  return (
    a.action === b.action &&
    a.target.app_id === b.target.app_id &&
    a.target.control_type === b.target.control_type &&
    a.target.automation_id === b.target.automation_id &&
    JSON.stringify(a.target.name_path) === JSON.stringify(b.target.name_path) &&
    (a.action !== 'set_value' ||
      (b.action === 'set_value' && a.slot.name === b.slot.name && a.slot.type === b.slot.type))
  )
}

export class PlaybooksClient extends Client {
  private async read(
    path: string,
    body?: object,
    method?: string,
    status = 200,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const response = await this.request(
      'playbooks' + path,
      signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
      body,
      undefined,
      method,
    )
    if (response.status !== status) throw new InvalidPlaybook()
    return response.json()
  }

  async list() {
    const rows = await this.read('')
    if (!Array.isArray(rows)) throw new InvalidPlaybook()
    const books = rows.map(validateBook)
    if (new Set(books.map((b) => b.playbook_id)).size !== books.length) throw new InvalidPlaybook()
    return books
  }

  async inspect(id: string) {
    const book = validateBook(await this.read('/' + segment(id)))
    if (book.playbook_id !== id) throw new InvalidPlaybook()
    return book
  }

  // Begin a volatile backend recording only after explicit review. Never
  // cancel another session on conflict or send unreviewed control values.
  async saveRecording(
    name: string,
    observations: Observation[],
    signal: AbortSignal,
    check: () => Promise<void>,
  ) {
    const steps = observations.map(checkedCapture)
    validateBook({ playbook_id: 'review', version: 1, name, steps })
    await check()
    signal.throwIfAborted()
    const root = 'playbooks/recordings'
    const opened = await this.request(
      root,
      AbortSignal.timeout(10000),
      undefined,
      undefined,
      'POST',
    )
    const { recording_id: id } = await opened.json()
    if (opened.status !== 201 || typeof id !== 'string') throw new InvalidPlaybook()
    const path = root + '/' + segment(id)
    try {
      for (const [i, step] of steps.entries()) {
        signal.throwIfAborted()
        await check()
        signal.throwIfAborted()
        // A checked focus observation can only come from a verified editor
        // surface after all four native privacy checks have passed.
        const privacy = {
          context: 'editor',
          private: false,
          banking: false,
          password_manager: false,
          drm: false,
        }
        const response = await this.request(
          path + '/steps',
          AbortSignal.any([signal, AbortSignal.timeout(10000)]),
          { step, privacy },
        )
        if (response.status !== 200 || (await response.json()).count !== i + 1)
          throw new InvalidPlaybook()
      }
      await check()
      signal.throwIfAborted()
      const saved = await this.compile(id, name, signal)
      if (
        saved.steps.length !== steps.length ||
        !saved.steps.every((s, i) => sameStep(s, steps[i]!))
      )
        throw new InvalidPlaybook()
      return saved
    } catch (error) {
      await this.cancelRecording(id)
      throw error
    }
  }

  async pendingRecording() {
    const info = await this.read('/recordings')
    if (info && typeof info === 'object' && 'state' in info) {
      if (info.state === 'idle') return null
      if (
        info.state === 'recording' &&
        'recording_id' in info &&
        typeof info.recording_id === 'string'
      )
        return segment(info.recording_id)
    }
    throw new InvalidPlaybook()
  }

  async cancelRecording(id: string) {
    const response = await this.request(
      'playbooks/recordings/' + segment(id),
      AbortSignal.timeout(5000),
      undefined,
      undefined,
      'DELETE',
    )
    if (response.status !== 204) throw new InvalidPlaybook()
  }

  async compile(recording: string, name: string, signal?: AbortSignal) {
    const book = validateBook(
      await this.read('/recordings/' + segment(recording) + '/stop', { name }, 'POST', 201, signal),
    )
    if (book.name !== name || book.version !== 1) throw new InvalidPlaybook()
    return book
  }

  async save(edit: Playbook) {
    const { playbook_id, version, name, steps } = validateBook(edit)
    const saved = validateBook(
      await this.read('/' + playbook_id, { expected_version: version, name, steps }, 'PATCH'),
    )
    if (
      saved.playbook_id !== playbook_id ||
      saved.version !== version + 1 ||
      saved.name !== name ||
      saved.steps.length !== steps.length ||
      !saved.steps.every((step, i) => sameStep(step, steps[i]!))
    )
      throw new InvalidPlaybook()
    return saved
  }

  async remove(input: Playbook) {
    const book = validateBook(input)
    const response = await this.request(
      'playbooks/' + book.playbook_id + '/versions/' + book.version,
      AbortSignal.timeout(10000),
      undefined,
      undefined,
      'DELETE',
    )
    if (response.status !== 204) throw new InvalidPlaybook()
  }

  async preview(input: Playbook, values: ReadonlyMap<string, string> = new Map()) {
    const book = validateBook(input)
    const slots = variables(book)
    if (slots.length !== values.size) throw new InvalidPlaybook()
    const bindings = Object.fromEntries(slots.map(({ name, type }) => {
      const value = values.get(name)
      if (value === undefined) throw new InvalidPlaybook()
      if (type === 'boolean') {
        if (value !== 'true' && value !== 'false') throw new InvalidPlaybook()
        return [name, value === 'true']
      }
      if (type === 'integer') {
        const number = Number(value)
        if (!Number.isSafeInteger(number) || String(number) !== value) throw new InvalidPlaybook()
        return [name, number]
      }
      return [name, value]
    }))
    const data = await this.read('/' + book.playbook_id + '/dry-run', {
      expected_version: book.version,
      ...(slots.length ? { bindings } : {}),
    })
    const preview = parse('DryRunPreview', data)
    if (
      preview.playbook_id !== book.playbook_id ||
      preview.version !== book.version ||
      preview.steps.length !== book.steps.length ||
      !preview.steps.every((item, i) => sameStep(item.step, book.steps[i]!))
    )
      throw new InvalidPlaybook()
    return preview
  }
}
