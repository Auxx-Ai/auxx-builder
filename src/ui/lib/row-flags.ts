/**
 * A list's per-row state outside the list's render (PDF fields and categories performance): a
 * selection reaches only the rows it changes, and the section around them does not render at all.
 *
 * - `RowFlags`: which row ids are marked. Publishing a new set wakes the listeners of the ids whose
 *   answer changed, and no others.
 * - `LatestStore`: one value for the few parts that read all of it (a selection chip, following).
 *
 * The hooks publish in a layout effect, so a subscriber renders before the paint of the commit that
 * brought the value, and nothing is written during a render.
 */
import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from 'react'

export interface RowFlags {
  has(id: string): boolean
  /** `listener` hears only of a change of `id`'s answer. */
  subscribe(id: string, listener: () => void): () => void
  publish(next: ReadonlySet<string>): void
}

export function createRowFlags(initial: ReadonlySet<string> = new Set()): RowFlags {
  let current = initial
  const listeners = new Map<string, Set<() => void>>()
  const wake = (id: string) => {
    const set = listeners.get(id)
    if (set) for (const listener of [...set]) listener()
  }
  return {
    has: (id) => current.has(id),
    subscribe(id, listener) {
      let set = listeners.get(id)
      if (!set) listeners.set(id, (set = new Set()))
      set.add(listener)
      return () => {
        set.delete(listener)
        if (!set.size && listeners.get(id) === set) listeners.delete(id)
      }
    },
    publish(next) {
      if (next === current) return
      const before = current
      current = next
      for (const id of before) if (!next.has(id)) wake(id)
      for (const id of next) if (!before.has(id)) wake(id)
    },
  }
}

/** The flags of `ids`: the same object for the list's life, holding the latest set. */
export function useRowFlags(ids: ReadonlySet<string>): RowFlags {
  const flags = useRef<RowFlags | null>(null)
  flags.current ??= createRowFlags(ids)
  const store = flags.current
  useLayoutEffect(() => store.publish(ids), [store, ids])
  return store
}

/** Whether row `id` is marked; the row renders when that answer changes, and only then. */
export function useRowFlag(flags: RowFlags, id: string): boolean {
  const subscribe = useCallback(
    (listener: () => void) => flags.subscribe(id, listener),
    [flags, id],
  )
  const read = () => flags.has(id)
  return useSyncExternalStore(subscribe, read, read)
}

export interface LatestStore<T> {
  get(): T
  subscribe(listener: () => void): () => void
  publish(next: T): void
}

export function createLatestStore<T>(initial: T): LatestStore<T> {
  let current = initial
  const listeners = new Set<() => void>()
  return {
    get: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    publish(next) {
      if (Object.is(next, current)) return
      current = next
      for (const listener of [...listeners]) listener()
    },
  }
}

/** A store of `value`: the same object for the list's life, holding the latest value. */
export function useLatestStore<T>(value: T): LatestStore<T> {
  const held = useRef<LatestStore<T> | null>(null)
  held.current ??= createLatestStore(value)
  const store = held.current
  useLayoutEffect(() => store.publish(value), [store, value])
  return store
}

/** The store's value; the caller renders with each new one. */
export function useLatestValue<T>(store: LatestStore<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get)
}

/** Whether two sets hold the same ids. */
export const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
  a === b || (a.size === b.size && [...a].every((id) => b.has(id)))

/** `next`, or the last set when it holds the same ids, so what is keyed on it does not start over. */
export function useStableSet<T extends ReadonlySet<string>>(next: T): T {
  const last = useRef(next)
  if (!sameSet(last.current, next)) last.current = next
  return last.current
}

/** Whether two rows' props are the same, each compared by identity (a `memo` comparison). */
export function sameProps(a: object, b: object): boolean {
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const keys = Object.keys(left)
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => key in right && Object.is(left[key], right[key]))
  )
}
