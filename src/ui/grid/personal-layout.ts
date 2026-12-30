/**
 * The personal layout of a grid in local storage: one record per grid key, read through one cache
 * so every grid and mark on the same key follows a change at once (and other tabs, through the
 * `storage` event). The first read of a `…:layout` key takes the widths saved under its old
 * `…:column-widths` key across once. Storage failures never stop the grid: a read falls back to no
 * layout, a write is skipped.
 */
import { useCallback, useSyncExternalStore } from 'react'
import { parseStoredWidths } from '../lib/stored-widths'
import { cleanLayout, type PersonalGridLayout, parsePersonalLayout } from './layout'

type LayoutStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const LAYOUT_SUFFIX = ':layout'
const OLD_WIDTHS_SUFFIX = ':column-widths'
const EMPTY: PersonalGridLayout = Object.freeze({})

const cache = new Map<string, PersonalGridLayout>()
const listeners = new Set<() => void>()
let version = 0

/** A number that changes with every write of any layout (a snapshot for marks over many keys). */
export const personalLayoutsVersion = () => version

function storage(): LayoutStorage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/**
 * The layout stored under `key` in `store`. With no record yet, the old widths record of the key
 * and the host's `legacy` layout (a preference it kept before) are taken across once: written
 * under `key`, the old widths removed.
 */
export function loadPersonalLayout(
  store: LayoutStorage | null,
  key: string,
  legacy?: () => PersonalGridLayout,
): PersonalGridLayout {
  if (!store) return EMPTY
  try {
    const text = store.getItem(key)
    if (text !== null) return parsePersonalLayout(JSON.parse(text))
    const oldKey = key.endsWith(LAYOUT_SUFFIX)
      ? `${key.slice(0, -LAYOUT_SUFFIX.length)}${OLD_WIDTHS_SUFFIX}`
      : null
    const oldText = oldKey ? store.getItem(oldKey) : null
    const migrated = cleanLayout({ ...legacy?.(), widths: parseStoredWidths(oldText) })
    if (Object.keys(migrated).length) store.setItem(key, JSON.stringify(migrated))
    if (oldKey && oldText !== null) store.removeItem(oldKey)
    return Object.keys(migrated).length ? migrated : EMPTY
  } catch {
    return EMPTY
  }
}

/** The layout of `key` (the cached one, the same object until it changes). */
export function readPersonalLayout(
  key: string,
  legacy?: () => PersonalGridLayout,
): PersonalGridLayout {
  let layout = cache.get(key)
  if (!layout) {
    layout = loadPersonalLayout(storage(), key, legacy)
    cache.set(key, layout)
  }
  return layout
}

/** Saves the layout of `key` (an empty one removes the record) and tells every reader. */
export function writePersonalLayout(key: string, layout: PersonalGridLayout): void {
  const clean = cleanLayout(layout)
  const empty = !Object.keys(clean).length
  cache.set(key, empty ? EMPTY : clean)
  try {
    const store = storage()
    if (empty) store?.removeItem(key)
    else store?.setItem(key, JSON.stringify(clean))
  } catch {
    /* Local storage is optional. */
  }
  version += 1
  for (const listener of listeners) listener()
}

let listening = false
/** Another tab wrote a layout: read it again. */
function listenToOtherTabs() {
  if (listening || typeof window === 'undefined') return
  listening = true
  window.addEventListener('storage', (e) => {
    if (e.key === null) cache.clear()
    else if (cache.has(e.key)) cache.delete(e.key)
    else return
    version += 1
    for (const listener of listeners) listener()
  })
}

/** Follows every personal layout (the changed marks of a list of views). */
export function subscribePersonalLayouts(listener: () => void): () => void {
  listenToOtherTabs()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export type SetPersonalLayout = (
  next: PersonalGridLayout | ((before: PersonalGridLayout) => PersonalGridLayout),
) => void

/**
 * The personal layout of grid `key` and its setter; `reset` removes it. Without a key the layout
 * is empty and the setter does nothing (a grid that keeps nothing).
 */
export function usePersonalGridLayout(
  key: string | undefined,
  legacy?: () => PersonalGridLayout,
): [PersonalGridLayout, SetPersonalLayout, () => void] {
  const layout = useSyncExternalStore(
    subscribePersonalLayouts,
    () => (key ? readPersonalLayout(key, legacy) : EMPTY),
    () => EMPTY,
  )
  const set = useCallback<SetPersonalLayout>(
    (next) => {
      if (!key) return
      writePersonalLayout(key, typeof next === 'function' ? next(readPersonalLayout(key)) : next)
    },
    [key],
  )
  const reset = useCallback(() => {
    if (key) writePersonalLayout(key, {})
  }, [key])
  return [layout, set, reset]
}

/** Forgets the cached layouts (tests). */
export function clearPersonalLayoutCache(): void {
  cache.clear()
}
