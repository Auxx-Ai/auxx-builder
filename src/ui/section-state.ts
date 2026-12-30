import { useCallback, useSyncExternalStore } from 'react'

/**
 * Saved state of collapsible sections (panel state plan): the entry rules every saved section list
 * follows (the builder's sidebar, the PDF sidebar, the Inspectors), and a small store outside React
 * state whose readers render again only when what they read changes.
 */

/** A section's saved state: open, and the body height the user gave it (CSS px; absent: default). */
export interface SectionState {
  open: boolean
  heightPx?: number
}

export type SectionStates<Id extends string = string> = Readonly<Partial<Record<Id, SectionState>>>

export interface ParseSectionStatesOptions<Id extends string> {
  /** The open state of an entry whose `open` is unreadable; default: open. */
  defaultOpen?: (id: Id) => boolean
  /** Read `heightPx` (default true); false drops every height (an older format's sizes). */
  heights?: boolean
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

/** A saved height: a positive finite number, rounded; else none. */
export function parseHeightPx(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : undefined
}

/**
 * The saved entries, one by one: unknown ids (when `ids` is given) and entries that are not
 * objects are dropped; `open` when a boolean, else the default; `heightPx` when positive and
 * finite, rounded. An entry with an unreadable `open` keeps its height.
 */
export function parseSectionStates<Id extends string = string>(
  value: unknown,
  ids?: readonly Id[],
  options: ParseSectionStatesOptions<Id> = {},
): Partial<Record<Id, SectionState>> {
  const sections: Partial<Record<Id, SectionState>> = {}
  if (!isRecord(value)) return sections
  const { defaultOpen, heights = true } = options
  for (const [key, entry] of Object.entries(value)) {
    if (ids && !(ids as readonly string[]).includes(key)) continue
    if (!isRecord(entry)) continue
    const id = key as Id
    const heightPx = heights ? parseHeightPx(entry.heightPx) : undefined
    const open = typeof entry.open === 'boolean' ? entry.open : (defaultOpen?.(id) ?? true)
    sections[id] = heightPx === undefined ? { open } : { open, heightPx }
  }
  return sections
}

/** Section `id`'s open state: saved, else `defaultOpen`. */
export function sectionOpen<Id extends string>(
  sections: SectionStates<Id>,
  id: Id,
  defaultOpen: boolean,
): boolean {
  return sections[id]?.open ?? defaultOpen
}

/** `sections` with `id` open or collapsed, its height kept; the same object when unchanged. */
export function withOpen<Id extends string>(
  sections: SectionStates<Id>,
  id: Id,
  open: boolean,
): SectionStates<Id> {
  const before = sections[id]
  if (before?.open === open) return sections
  return { ...sections, [id]: { ...before, open } }
}

/**
 * `sections` with `id`'s height set (rounded, at least 1 px) or cleared (null); a section with no
 * entry yet takes `defaultOpen`.
 */
export function withHeight<Id extends string>(
  sections: SectionStates<Id>,
  id: Id,
  heightPx: number | null,
  defaultOpen = true,
): SectionStates<Id> {
  const { heightPx: _drop, ...rest } = sections[id] ?? { open: defaultOpen }
  const next = heightPx === null ? rest : { ...rest, heightPx: Math.max(1, Math.round(heightPx)) }
  return { ...sections, [id]: next }
}

/** The heights the user gave, by id: the map `SplitSections` takes. */
export function sectionHeights(sections: SectionStates): Record<string, number> {
  const heights: Record<string, number> = {}
  for (const [id, state] of Object.entries(sections))
    if (state?.heightPx !== undefined) heights[id] = state.heightPx
  return heights
}

/**
 * `record` with `key` set to `value` as its most recent entry (or removed, `undefined`), keeping
 * at most `limit` entries: the least recently written go first (insertion order is the order of
 * writing).
 */
export function withRecentEntry<V>(
  record: Readonly<Record<string, V>>,
  key: string,
  value: NoInfer<V> | undefined,
  limit: number,
): Record<string, V> {
  const next: Record<string, V> = { ...record }
  delete next[key]
  if (value !== undefined) next[key] = value
  const keys = Object.keys(next)
  for (const old of keys.slice(0, Math.max(0, keys.length - limit))) delete next[old]
  return next
}

export interface SectionStateStoreOptions<T> {
  /** The stored value, read once when the store is made. */
  read: () => T
  /** Stores `value`; called at most once per task, after the changes of that task. */
  write: (value: T) => void
  /** The saved open state of `key` in `value` (undefined: none), for `useSectionOpen`. */
  openOf?: (value: T, key: string) => boolean | undefined
  /** Runs `flush` after the current task; default `queueMicrotask`. */
  schedule?: (flush: () => void) => void
}

/**
 * Saved section state outside React state: read once, changed by `update`, written once per task
 * however many changes it holds. Readers subscribe through `useSectionStore` or `useSectionOpen`
 * and render again only when the part they select changes, not the component that owns the store.
 */
export class SectionStateStore<T> {
  private value: T
  private dirty = false
  private readonly listeners = new Set<() => void>()
  private readonly writeValue: (value: T) => void
  private readonly schedule: (flush: () => void) => void
  readonly openOf: (value: T, key: string) => boolean | undefined

  constructor(options: SectionStateStoreOptions<T>) {
    this.value = options.read()
    this.writeValue = options.write
    this.schedule = options.schedule ?? ((flush) => queueMicrotask(flush))
    this.openOf =
      options.openOf ?? ((value, key) => (value as SectionStates | undefined)?.[key]?.open)
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  readonly getValue = (): T => this.value

  /** Replaces the value with `change(value)`; nothing happens when it returns the same value. */
  readonly update = (change: (value: T) => T) => {
    const next = change(this.value)
    if (next === this.value) return
    this.value = next
    if (!this.dirty) {
      this.dirty = true
      this.schedule(this.flush)
    }
    for (const listener of this.listeners) listener()
  }

  /** Writes a pending change now (tests, page hide); nothing when there is none. */
  readonly flush = () => {
    if (!this.dirty) return
    this.dirty = false
    this.writeValue(this.value)
  }
}

const NO_SUBSCRIPTION = () => () => {}

/**
 * `select(value)` of `store`, rendered again only when it changes (`Object.is`); `select` must
 * return the same object for the same input (or a primitive). Without a store, `select(undefined)`.
 */
export function useSectionStore<T, S>(
  store: SectionStateStore<T> | undefined,
  select: (value: T | undefined) => S,
): S {
  const subscribe = useCallback(
    (listener: () => void) => store?.subscribe(listener) ?? NO_SUBSCRIPTION(),
    [store],
  )
  const snapshot = () => select(store?.getValue())
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

/** Whether section `key` is open: its saved state in `store`, else `defaultOpen`. */
export function useSectionOpen<T>(
  store: SectionStateStore<T> | undefined,
  key: string,
  defaultOpen: boolean,
): boolean {
  return useSectionStore(
    store,
    (value) => (store && value !== undefined ? store.openOf(value, key) : undefined) ?? defaultOpen,
  )
}
