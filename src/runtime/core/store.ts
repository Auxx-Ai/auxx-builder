/**
 * The editor runtime's reactive store. FE-4a chose it over alien-signals, @preact/signals-core,
 * MobX and zustand (no candidate was clearly better); the benchmark in `../bench/` still measures
 * it.
 *
 * A plain emitter store with no dependency. Cells hold a value and their listeners; a write of an
 * equal value (`Object.is`) does nothing. Derived values are explicit memoized functions over a
 * fixed list of dependencies, recomputed when one of them has a new version. Listeners run
 * synchronously after a write, or once each at the end of the outermost `batch`.
 */

export interface StoreCell<T> {
  readonly kind: 'cell'
  readonly name: string
  version: number
  readonly listeners: Set<() => void>
  get(): T
  set(value: T): void
}

export interface StoreDerived<T> {
  readonly kind: 'derived'
  readonly name: string
  version: number
  /** The cells under this value, through derived dependencies. */
  readonly leaves: readonly StoreCell<unknown>[]
  get(): T
}

export type StoreNode<T> = StoreCell<T> | StoreDerived<T>

export interface Store {
  cell<T>(initial: T, name: string): StoreCell<T>
  derived<T>(name: string, deps: readonly StoreNode<unknown>[], fn: () => T): StoreDerived<T>
  batch(fn: () => void): void
  /** Calls `listener` when the node's value changed (a derived value is recomputed to check). */
  subscribe(node: StoreNode<unknown>, listener: () => void): () => void
  /**
   * Every cell write, before its listeners run (the runtime's event log sets it; `cell.get()` is
   * the new value). One hook per store.
   */
  onWrite?: (cell: StoreCell<unknown>, previous: unknown) => void
}

export function createStore(): Store {
  let depth = 0
  // Incremented on every write: a derived value checked in the current epoch is current.
  let epoch = 0
  const queued = new Set<() => void>()

  const notify = (listeners: Set<() => void>) => {
    if (depth > 0) for (const listener of listeners) queued.add(listener)
    else for (const listener of [...listeners]) listener()
  }

  const store: Store = {
    cell<T>(initial: T, name: string): StoreCell<T> {
      let value = initial
      const cell: StoreCell<T> = {
        kind: 'cell',
        name,
        version: 0,
        listeners: new Set(),
        get: () => value,
        set(next) {
          if (Object.is(next, value)) return
          const previous = value
          value = next
          cell.version += 1
          epoch += 1
          store.onWrite?.(cell as StoreCell<unknown>, previous)
          notify(cell.listeners)
        },
      }
      return cell
    },

    derived<T>(name: string, deps: readonly StoreNode<unknown>[], fn: () => T): StoreDerived<T> {
      const leaves = new Set<StoreCell<unknown>>()
      for (const dep of deps) {
        if (dep.kind === 'cell') leaves.add(dep)
        else for (const leaf of dep.leaves) leaves.add(leaf)
      }
      const seen: number[] = deps.map(() => -1)
      let value: T
      let checkedAt = -1
      const node: StoreDerived<T> = {
        kind: 'derived',
        name,
        version: -1,
        leaves: [...leaves],
        get() {
          if (checkedAt === epoch) return value
          let stale = false
          for (let i = 0; i < deps.length; i += 1) {
            const dep = deps[i]!
            if (dep.kind === 'derived') dep.get()
            if (dep.version !== seen[i]) {
              seen[i] = dep.version
              stale = true
            }
          }
          if (stale) {
            const next = fn()
            if (node.version < 0 || !Object.is(next, value)) {
              value = next
              node.version += 1
            }
          }
          checkedAt = epoch
          return value
        },
      }
      return node
    },

    batch(fn) {
      depth += 1
      try {
        fn()
      } finally {
        depth -= 1
        if (depth === 0 && queued.size > 0) {
          const listeners = [...queued]
          queued.clear()
          for (const listener of listeners) listener()
        }
      }
    },

    subscribe: subscribeNode,
  }
  return store
}

/**
 * Calls `listener` when the node's value changed: a cell's listeners directly, a derived value's
 * through its cells (it is recomputed to check, and a recomputation to an equal value is silent).
 */
export function subscribeNode(node: StoreNode<unknown>, listener: () => void): () => void {
  if (node.kind === 'cell') {
    node.listeners.add(listener)
    return () => node.listeners.delete(listener)
  }
  node.get()
  let seenVersion = node.version
  const check = () => {
    node.get()
    if (node.version === seenVersion) return
    seenVersion = node.version
    listener()
  }
  for (const leaf of node.leaves) leaf.listeners.add(check)
  return () => {
    for (const leaf of node.leaves) leaf.listeners.delete(check)
  }
}
