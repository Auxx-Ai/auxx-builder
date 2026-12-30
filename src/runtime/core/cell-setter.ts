import type { Store, StoreCell } from './store'

/** A new value, or a function of the current one (as a React state setter takes). */
export type Update<T> = T | ((current: T) => T)

/** A setter in the shape of React's `setState`, so a hook's setter can be swapped for it. */
export type Setter<T> = (next: Update<T>) => void

/**
 * `next` applied to `current`. A cell holding a function cannot take a value through this (as
 * with React): pass an updater that returns it.
 */
export function applyUpdate<T>(current: T, next: Update<T>): T {
  return typeof next === 'function' ? (next as (current: T) => T)(current) : next
}

/** A setter that writes `cell` (an equal value does nothing, as the store's `set`). */
export function cellSetter<T>(cell: StoreCell<T>): Setter<T> {
  return (next) => cell.set(applyUpdate(cell.get(), next))
}

/** A cell with its React-style setter. */
export function settableCell<T>(
  store: Store,
  initial: T,
  name: string,
): readonly [StoreCell<T>, Setter<T>] {
  const cell = store.cell(initial, name)
  return [cell, cellSetter(cell)]
}
