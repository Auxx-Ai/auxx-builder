/**
 * Tab-scoped state: the active tab and `tabCell`, one value per presentation id. A `tabCell`
 * replaces a per-tab `useState` Map, its updater and its lookups; closing a tab drops its entry in
 * one place (`drop`).
 *
 * The values live in one store cell holding a `ReadonlyMap`, replaced on every change, so
 * `useEditor(tabCell.map)` and the event log see each write. A write of the value the tab already
 * has (`Object.is`, the initial value for a tab with no entry) does nothing, as React's setter.
 */
import { applyUpdate, type Update } from '../../../runtime/core/cell-setter'
import type { Store, StoreCell, StoreDerived, StoreNode } from '../../../runtime/core/store'

export interface TabCell<T> {
  readonly name: string
  /** The values set so far (dropped tabs excluded), by presentation id. */
  readonly map: StoreCell<ReadonlyMap<string, T>>
  /** The value of tab `tabId` (the initial value when it has none). */
  get(tabId: string): T
  /** Sets tab `tabId`'s value, or applies an updater to it (React's `setState` shape). */
  set(tabId: string, next: Update<T>): void
  /** Applies `fn` to tab `tabId`'s value. */
  update(tabId: string, fn: (current: T) => T): void
  /** The active tab's value (the initial value with no active tab); throws without an active tab node. */
  active(): T
  /** `active()` as a store node, for `useEditor`; throws without an active tab node. */
  readonly activeNode: StoreDerived<T>
  /** Forgets tab `tabId`'s value (its tab closed). */
  drop(tabId: string): void
  /** Calls `listener` after any tab's value changed. */
  subscribe(listener: () => void): () => void
}

/**
 * A value per presentation id, named `name` in the event log. `activeTab` (the runtime's active
 * tab cell) is what `active()` reads.
 */
export function tabCell<T>(
  store: Store,
  name: string,
  initial: T,
  activeTab?: StoreNode<string | null>,
): TabCell<T> {
  const map = store.cell<ReadonlyMap<string, T>>(new Map(), name)
  const get = (tabId: string): T => {
    const values = map.get()
    return values.has(tabId) ? (values.get(tabId) as T) : initial
  }
  const set = (tabId: string, next: Update<T>) => {
    const current = get(tabId)
    const value = applyUpdate(current, next)
    if (Object.is(value, current)) return
    const values = new Map(map.get())
    values.set(tabId, value)
    map.set(values)
  }
  let activeNode: StoreDerived<T> | null = null
  const requireActiveNode = (): StoreDerived<T> => {
    if (!activeTab) throw new Error(`Tab cell "${name}" has no active tab to read.`)
    activeNode ??= store.derived(`${name}.active`, [map, activeTab], () => {
      const tabId = activeTab.get()
      return tabId === null ? initial : get(tabId)
    })
    return activeNode
  }
  return {
    name,
    map,
    get,
    set,
    update: (tabId, fn) => set(tabId, (current) => fn(current)),
    active: () => requireActiveNode().get(),
    get activeNode() {
      return requireActiveNode()
    },
    drop(tabId) {
      if (!map.get().has(tabId)) return
      const values = new Map(map.get())
      values.delete(tabId)
      map.set(values)
    },
    subscribe: (listener) => store.subscribe(map, listener),
  }
}

export interface TabsSlice {
  /** The active presentation id; null with no tab open. */
  readonly activeTab: StoreCell<string | null>
  readonly setActiveTab: (tabId: string | null) => void
  /** A `tabCell` on this runtime's store whose `active()` reads `activeTab`. */
  cell<T>(name: string, initial: T): TabCell<T>
}

export function createTabs(store: Store): TabsSlice {
  const activeTab = store.cell<string | null>(null, 'tabs.activeTab')
  return {
    activeTab,
    setActiveTab: (tabId) => activeTab.set(tabId),
    cell: (name, initial) => tabCell(store, name, initial, activeTab),
  }
}
