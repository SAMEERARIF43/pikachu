import { invoke, isTauri } from '@tauri-apps/api/core'
import { Client } from './api'

export type Controls = {
  enabled: boolean
  paused: boolean
  labels: boolean
  generation: string | null
  blocked: boolean
  preserves_pause_on_delete: boolean
}
export type Changes = Partial<Pick<Controls, 'enabled' | 'paused' | 'labels'>>
type Interval = { kind: string; start: number; label: string | null }
type Recap = { day: string; active_minutes: number; afk_minutes: number; suggestion: string }
type Observation = [string, number, boolean, 'editor' | 'browser' | 'terminal', string | null]

export class ActivityClient extends Client {
  async controls(
    changes?: Changes,
    generation?: string | null,
    signal?: AbortSignal,
  ): Promise<Controls> {
    const response = await this.request(
      'activity',
      signal ?? AbortSignal.timeout(5000),
      changes ? { ...changes, generation } : undefined,
      undefined,
      changes ? 'PATCH' : 'GET',
    )
    const value = await response.json()
    if (
      typeof value.enabled !== 'boolean' ||
      typeof value.paused !== 'boolean' ||
      typeof value.labels !== 'boolean' ||
      !(
        (value.generation === null && !value.enabled) ||
        (typeof value.generation === 'string' && /^[a-f0-9]{32}$/.test(value.generation))
      ) ||
      Object.entries(changes ?? {}).some(([key, v]) => value[key] !== v) ||
      (changes && generation === value.generation)
    )
      throw Error('Unconfirmed activity settings')
    // A server that cannot report its effective switch cannot authorize local sampling.
    const blocked =
      value.kill_switch !== false ||
      ['capture_disabled', 'effective_capture_disabled', 'kill_switch_active'].some(
        (key) => key in value && value[key] !== false,
      ) ||
      ['capture_allowed', 'capture_enabled', 'effective_capture_enabled', 'effective_enabled'].some(
        (key) => key in value && value[key] !== true,
      )
    return { ...value, blocked }
  }

  private async summary(hours: 12 | 24) {
    const response = await this.request('activity/' + hours + 'h-summary', AbortSignal.timeout(2000))
    const data = await response.json()
    const minutes = (n: number) => Number.isSafeInteger(n) && n >= 0 && n % 60 === 0
    if (
      data.window_hours !== hours ||
      !minutes(data.total_active_seconds) ||
      !minutes(data.total_idle_seconds) ||
      data.total_active_seconds + data.total_idle_seconds > hours * 3600 ||
      !Array.isArray(data.category_usage)
    ) return
    const usage = new Map<string, number>()
    for (const { category, seconds } of data.category_usage) {
      if (!['editor', 'terminal', 'browser'].includes(category) || usage.has(category) || !minutes(seconds)) return
      usage.set(category, seconds)
    }
    if ([...usage.values()].reduce((a, b) => a + b, 0) !== data.total_active_seconds) return
    return {
      active: data.total_active_seconds / 60,
      idle: data.total_idle_seconds / 60,
      categories: [...usage].map(([name, seconds]) => name + ' ' + seconds / 60 + ' min'),
    }
  }

  async historyData() {
    const summaries = Promise.all(
      ([12, 24] as const).map((hours) => this.summary(hours).catch(() => undefined)),
    )
    const [intervals, recaps] = await Promise.all(
      ['intervals', 'recaps'].map(async (path) =>
        (await this.request('activity/' + path, AbortSignal.timeout(5000))).json(),
      ),
    )
    if (
      !Array.isArray(intervals) ||
      !Array.isArray(recaps) ||
      intervals.some(
        (i) =>
          !Number.isInteger(i.start) ||
          !['editor', 'terminal', 'browser', 'afk'].includes(i.kind) ||
          ![null, 'Pebble', 'Northwind', 'github.com', 'youtube.com'].includes(i.label),
      ) ||
      recaps.some(
        (r) =>
          typeof r.day !== 'string' ||
          typeof r.suggestion !== 'string' ||
          !Number.isInteger(r.active_minutes) ||
          !Number.isInteger(r.afk_minutes),
      )
    )
      throw Error('Invalid activity history')
    return { intervals: intervals as Interval[], recaps: recaps as Recap[], summaries: await summaries }
  }
  async erase() {
    const response = await this.request(
      'activity',
      AbortSignal.timeout(5000),
      undefined,
      undefined,
      'DELETE',
    )
    if (response.status !== 204) throw Error('Deletion not confirmed')
  }
  async sample(generation: string, cancel: AbortSignal) {
    const signal = AbortSignal.any([cancel, AbortSignal.timeout(4000)])
    const permitted = (state: Controls) =>
      !state.blocked && state.enabled && !state.paused && state.generation === generation
    const current = await this.controls(undefined, undefined, signal)
    signal.throwIfAborted()
    if (!permitted(current)) return { blocked: true, state: current }
    const observation = await invoke<Observation | null>('watch_sample', { generation })
    signal.throwIfAborted()
    if (observation === null) return
    if (!Array.isArray(observation) || observation.length !== 5) throw Error('Invalid observation')
    const [revision, start, afk, context, label] = observation
    if (revision !== generation) return
    if (
      !Number.isSafeInteger(start) ||
      start < 0 ||
      start % 60 !== 0 ||
      typeof afk !== 'boolean' ||
      !['editor', 'terminal', 'browser'].includes(context) ||
      !(
        label === null ||
        (context === 'editor' && ['Pebble', 'Northwind'].includes(label)) ||
        (context === 'browser' && ['github.com', 'youtube.com'].includes(label))
      )
    )
      throw Error('Unsafe observation')
    // Another client may pause or revoke consent during native sampling.
    // Recheck only completed minutes. The API still fences the write by generation.
    const latest = await this.controls(undefined, undefined, signal)
    signal.throwIfAborted()
    if (!permitted(latest) || latest.labels !== current.labels)
      return { blocked: true, state: latest }
    const response = await this.request('activity/intervals', signal, {
      generation,
      start,
      afk,
      context,
      private: false,
      banking: false,
      password_manager: false,
      drm: false,
      ...(label && current.labels && !afk
        ? context === 'browser'
          ? { domain: label }
          : { project: label }
        : {}),
    })
    const ack = await response.json()
    signal.throwIfAborted()
    if (typeof ack?.recorded !== 'boolean') throw Error('Invalid interval acknowledgement')
    if (ack.recorded) return 'recorded' as const

    // Polling stays suspended during reconciliation. Never retry an uncertain write.
    const state = await this.controls(undefined, undefined, signal)
    signal.throwIfAborted()
    if (permitted(state) && state.labels === current.labels) {
      const rows = await (await this.request('activity/intervals', signal)).json()
      signal.throwIfAborted()
      const expected = current.labels && !afk ? label : null
      if (Array.isArray(rows) && rows.some((row) =>
        row?.start === start && row.kind === (afk ? 'afk' : context) && row.label === expected,
      )) return 'duplicate' as const
    }
    return { blocked: false, state }
  }
}

export function control(generation: string | null = null, labels = false, project = '', apps = '') {
  if (isTauri()) window.dispatchEvent(new Event("pebble:watch-reset"))
  return isTauri()
    ? invoke<boolean>('watch_control', {
        generation,
        labels,
        ...(generation ? { apps } : {}),
        ...(labels && project ? { project } : {}),
      })
    : Promise.resolve(false)
}
