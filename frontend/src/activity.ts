import { invoke, isTauri } from '@tauri-apps/api/core'
import { Client } from './api'

export type Controls = {
  enabled: boolean
  paused: boolean
  labels: boolean
  generation: string | null
}
export type Changes = Partial<Omit<Controls, 'generation'>>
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
    return value
  }
  async historyData() {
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
    return { intervals: intervals as Interval[], recaps: recaps as Recap[] }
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
    const current = await this.controls(undefined, undefined, signal)
    signal.throwIfAborted()
    if (!current.enabled || current.paused || current.generation !== generation)
      throw Error('Consent changed')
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
    await this.request('activity/intervals', signal, {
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
  }
}

export function control(generation: string | null = null, labels = false, project = '', apps = '') {
  return isTauri()
    ? invoke<boolean>('watch_control', {
        generation,
        labels,
        ...(generation ? { apps } : {}),
        ...(labels && project ? { project } : {}),
      })
    : Promise.resolve(false)
}
