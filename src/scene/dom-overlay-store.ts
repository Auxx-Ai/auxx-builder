import { isValidElement, type ReactNode } from 'react'

/**
 * ELA-3. The DOM overlays of one host element share one react-dom root. This store collects what
 * each overlay shows and hands the host's whole list to its root once per tick, so N overlays
 * changed by one scene commit make one react-dom commit, and an unchanged overlay makes none.
 * Plain TypeScript: the root is behind `OverlaySink` (`use-dom-overlay.ts` supplies react-dom).
 */

/** One overlay of a host: where it mounts and what it shows. `id` is stable for its lifetime. */
export interface OverlayEntry<Mount> {
  readonly id: number
  readonly mount: Mount
  readonly node: ReactNode
}

/** The shared root of one host. */
export interface OverlaySink<Mount> {
  /** `sync`: an overlay left, its content must be gone before this returns. */
  render(entries: readonly OverlayEntry<Mount>[], sync: boolean): void
  dispose(): void
}

export interface OverlayHandle {
  set(node: ReactNode): void
  /** `gone` runs once the root no longer renders this overlay. */
  remove(gone?: () => void): void
}

export interface OverlayHub<Host, Mount> {
  add(host: Host, mount: Mount): OverlayHandle
  /** Hosts that hold a live root (for tests and leak checks). */
  roots(): number
}

export interface OverlayHubOptions<Host, Mount> {
  sink(host: Host): OverlaySink<Mount>
  /** Runs `flush` later in the same task. */
  schedule?: (flush: () => void) => void
  count?: (key: 'updates' | 'commits' | 'skipped') => void
}

/** Props compared at most; an element with more counts as changed. */
const MAX_COMPARED_PROPS = 16

/**
 * Whether `next` renders what `previous` did: the same reference, or one element of the same type
 * and key whose props are each the same primitive or the same reference. One element is looked
 * at, never its children (a child element is a new reference, so the node counts as changed).
 *
 * Sound for a component that renders from its props, state and stores. A component that reads
 * something mutable while rendering and relies on its owner's render to refresh it would go
 * stale; no overlay does (December 17, 2026: the three single-component overlays were read).
 */
export function sameOverlayNode(previous: ReactNode, next: ReactNode): boolean {
  if (Object.is(previous, next)) return true
  if (!isValidElement(previous) || !isValidElement(next)) return false
  if (previous.type !== next.type || previous.key !== next.key) return false
  const before = previous.props as Record<string, unknown>
  const after = next.props as Record<string, unknown>
  const keys = Object.keys(after)
  if (keys.length > MAX_COMPARED_PROPS || keys.length !== Object.keys(before).length) return false
  for (const key of keys) {
    if (!Object.hasOwn(before, key) || !Object.is(before[key], after[key])) return false
  }
  return true
}

interface Group<Mount> {
  readonly entries: Map<number, OverlayEntry<Mount>>
  sink: OverlaySink<Mount> | null
  dirty: boolean
  /** An overlay left since the last flush. */
  left: boolean
  gone: (() => void)[]
}

export function createOverlayHub<Host extends object, Mount>(
  options: OverlayHubOptions<Host, Mount>,
): OverlayHub<Host, Mount> {
  const schedule = options.schedule ?? queueMicrotask
  const count = options.count ?? (() => {})
  const groups = new Map<Host, Group<Mount>>()
  let scheduled = false
  let nextId = 1

  function flush() {
    scheduled = false
    for (const [host, group] of groups) {
      if (!group.dirty) continue
      group.dirty = false
      const { left, gone } = group
      group.left = false
      group.gone = []
      try {
        if (group.entries.size === 0) {
          groups.delete(host)
          group.sink?.dispose()
          group.sink = null
        } else {
          const entries = [...group.entries.values()]
          // No root for a host whose overlays all show nothing yet.
          if (group.sink || entries.some((entry) => entry.node != null)) {
            group.sink ??= options.sink(host)
            count('commits')
            group.sink.render(entries, left)
          }
        }
      } finally {
        for (const each of gone) each()
      }
    }
  }

  function touch(group: Group<Mount>) {
    group.dirty = true
    if (scheduled) return
    scheduled = true
    schedule(flush)
  }

  return {
    add(host, mount) {
      let group = groups.get(host)
      if (!group) {
        group = { entries: new Map(), sink: null, dirty: false, left: false, gone: [] }
        groups.set(host, group)
      }
      const owner = group
      const id = nextId++
      let live = true
      // Not dirty yet: an overlay that shows nothing needs no commit.
      owner.entries.set(id, { id, mount, node: null })
      return {
        set(node) {
          if (!live) return
          const entry = owner.entries.get(id)!
          if (sameOverlayNode(entry.node, node)) {
            count('skipped')
            return
          }
          count('updates')
          owner.entries.set(id, { id, mount, node })
          touch(owner)
        },
        remove(gone) {
          if (!live) return
          live = false
          owner.entries.delete(id)
          owner.left = true
          if (gone) owner.gone.push(gone)
          // The group is still listed: a flush drops only a group with no overlay left.
          touch(owner)
        },
      }
    },
    roots() {
      let total = 0
      for (const group of groups.values()) if (group.sink) total++
      return total
    },
  }
}
