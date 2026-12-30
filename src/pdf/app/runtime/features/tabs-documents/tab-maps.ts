/**
 * The per-tab view maps as `tabCell`s, behind the surface the root used with `useState`: a
 * `ReadonlySet` of tab ids (View › Hide measurement values, Show links, note popups off, the
 * Comments view open) or a `Record` by tab id (Hide/Isolate, pick locks, Reveal Hidden, the
 * takeoff, category and zone filters), with a setter of React's shape (a value, or an updater of
 * the current one).
 *
 * The values live in the tab cell's map; the Set or Record is a view of one map value (the same
 * object until the map changes, so an updater that returns `current` writes nothing, as React's
 * setter). A write replaces the whole map, so entries go away exactly as the root's state lost
 * them: never on a tab close (none of these maps was cleaned up when a tab closed).
 */
import { applyUpdate, type Setter } from '../../../../../runtime/core/cell-setter'
import type { TabCell } from '../../tabs'

/** A Set of the tab ids whose entry is on, over a `TabCell<boolean>`. */
export interface TabSetSurface {
  readonly cell: TabCell<boolean>
  /** The Set of the map value `values` (the same object for the same map value). */
  viewOf(values: ReadonlyMap<string, boolean>): ReadonlySet<string>
  /** The Set now. */
  view(): ReadonlySet<string>
  readonly set: Setter<ReadonlySet<string>>
}

export function tabSetSurface(cell: TabCell<boolean>): TabSetSurface {
  const views = new WeakMap<ReadonlyMap<string, boolean>, ReadonlySet<string>>()
  const viewOf = (values: ReadonlyMap<string, boolean>): ReadonlySet<string> => {
    let view = views.get(values)
    if (!view) {
      view = new Set([...values].filter(([, on]) => on).map(([id]) => id))
      views.set(values, view)
    }
    return view
  }
  const view = () => viewOf(cell.map.get())
  const set: Setter<ReadonlySet<string>> = (next) => {
    const current = view()
    const value = applyUpdate(current, next)
    if (Object.is(value, current)) return
    const values = new Map([...value].map((id) => [id, true] as const))
    views.set(values, value)
    cell.map.set(values)
  }
  return { cell, viewOf, view, set }
}

/** A Record by tab id, over a `TabCell<T>`. */
export interface TabRecordSurface<T> {
  readonly cell: TabCell<T>
  /** The Record of the map value `values` (the same object for the same map value). */
  viewOf(values: ReadonlyMap<string, T>): Readonly<Record<string, T>>
  /** The Record now. */
  view(): Readonly<Record<string, T>>
  readonly set: Setter<Readonly<Record<string, T>>>
}

export function tabRecordSurface<T>(cell: TabCell<T>): TabRecordSurface<T> {
  const views = new WeakMap<ReadonlyMap<string, T>, Readonly<Record<string, T>>>()
  const viewOf = (values: ReadonlyMap<string, T>): Readonly<Record<string, T>> => {
    let view = views.get(values)
    if (!view) {
      view = Object.fromEntries(values) as Readonly<Record<string, T>>
      views.set(values, view)
    }
    return view
  }
  const view = () => viewOf(cell.map.get())
  const set: Setter<Readonly<Record<string, T>>> = (next) => {
    const current = view()
    const value = applyUpdate(current, next)
    if (Object.is(value, current)) return
    const values = new Map(Object.entries(value))
    views.set(values, value)
    cell.map.set(values)
  }
  return { cell, viewOf, view, set }
}
