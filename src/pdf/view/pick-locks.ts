/**
 * Locks of a tab (the sidebar's lock buttons, as a CAD layer's lock): a condition, a category
 * value, a markup layer or one zone locked in a tab keeps its objects drawn and counted, but the
 * Select tool leaves them out of clicks, hover and the marquee (`PdfPickSkip.ids`). One set per tab, session
 * only, as the hidden set of `hide-isolate.ts` (never saved, not undoable, never exported); apart
 * from it, so hiding and showing a row keeps its lock. Snapping still finds locked objects.
 *
 * Pure: the app keeps one `PickLocks` per tab and passes it through these functions.
 */
import type { PdfMarkup } from '../model/markup'
import type { HideIsolateInputs } from './hide-isolate'
import { markupConditionId } from './hide-isolate'

/** One lock: every takeoff object of a condition or of a category value, or a markup layer. */
export type PickLock =
  | { kind: 'condition'; conditionId: string }
  /** Every takeoff object whose value in set `setId` is `value` (null: no value). */
  | { kind: 'category'; setId: string; value: string | null }
  /** Every markup on a markup layer. */
  | { kind: 'layer'; layerId: string }
  /** One zone, on a sheet loaded or not; not its saved item lock. */
  | { kind: 'zone'; zoneId: string }

/** A tab's locks, in the order added; one per `pickLockKey`. Treat as immutable. */
export type PickLocks = readonly PickLock[]

export const NO_PICK_LOCKS: PickLocks = Object.freeze([])

/** A lock's identity in the set. */
export function pickLockKey(lock: PickLock): string {
  switch (lock.kind) {
    case 'condition':
      return `condition:${lock.conditionId}`
    case 'category':
      return `category:${lock.setId}:${lock.value ?? ''}`
    case 'layer':
      return `layer:${lock.layerId}`
    case 'zone':
      return `zone:${lock.zoneId}`
  }
}

/** Whether `lock` is in the set. */
export const hasPickLock = (locks: PickLocks, lock: PickLock): boolean => {
  const key = pickLockKey(lock)
  return locks.some((each) => pickLockKey(each) === key)
}

/** The set with `targets` locked (`on`) or unlocked; the same set when nothing changes. */
export function setPickLocks(
  locks: PickLocks,
  targets: readonly PickLock[],
  on: boolean,
): PickLocks {
  const keys = new Set(targets.map(pickLockKey))
  if (!on) {
    const next = locks.filter((lock) => !keys.has(pickLockKey(lock)))
    return next.length === locks.length ? locks : next.length ? next : NO_PICK_LOCKS
  }
  const have = new Set(locks.map(pickLockKey))
  const added = targets.filter((lock) => {
    const key = pickLockKey(lock)
    if (have.has(key)) return false
    have.add(key)
    return true
  })
  return added.length ? [...locks, ...added] : locks
}

/**
 * A group's click: every target locked when one of them is not, else all unlocked (a folder, a
 * set, a section header).
 */
export function togglePickLocks(locks: PickLocks, targets: readonly PickLock[]): PickLocks {
  return setPickLocks(
    locks,
    targets,
    targets.some((lock) => !hasPickLock(locks, lock)),
  )
}

const NO_IDS: ReadonlySet<string> = new Set()
const cache = new WeakMap<
  PickLocks,
  WeakMap<readonly PdfMarkup[], Map<string, ReadonlySet<string>>>
>()

/**
 * The markups the locks leave out of picking: a locked zone, a markup on a locked layer, a takeoff
 * object of a locked condition or whose value in a set is locked: its largest share's, unlike
 * hiding's rule (`resolveMarkup`). Cached per set, markup list and `key` (the document's revision: what
 * `markupValuesOf` reads changes with it).
 */
export function lockedMarkupIds(
  locks: PickLocks,
  markups: readonly PdfMarkup[],
  markupValuesOf?: HideIsolateInputs['markupValuesOf'],
  key = '',
): ReadonlySet<string> {
  if (!locks.length) return NO_IDS
  let byMarkups = cache.get(locks)
  if (!byMarkups) {
    byMarkups = new WeakMap()
    cache.set(locks, byMarkups)
  }
  let byKey = byMarkups.get(markups)
  if (!byKey) {
    byKey = new Map()
    byMarkups.set(markups, byKey)
  }
  const cached = byKey.get(key)
  if (cached) return cached
  const layers = new Set<string>()
  const conditions = new Set<string>()
  const zones = new Set<string>()
  const categories: (PickLock & { kind: 'category' })[] = []
  for (const lock of locks) {
    if (lock.kind === 'layer') layers.add(lock.layerId)
    else if (lock.kind === 'condition') conditions.add(lock.conditionId)
    else if (lock.kind === 'zone') zones.add(lock.zoneId)
    else categories.push(lock)
  }
  const ids = new Set<string>()
  for (const markup of markups) {
    if (layers.has(markup.layerId) || zones.has(markup.id)) {
      ids.add(markup.id)
      continue
    }
    const conditionId = markupConditionId(markup)
    if (!conditionId) continue
    if (
      conditions.has(conditionId) ||
      (markupValuesOf &&
        categories.some((lock) => (markupValuesOf(markup, lock.setId)[0] ?? null) === lock.value))
    )
      ids.add(markup.id)
  }
  const result = ids.size ? ids : NO_IDS
  byKey.set(key, result)
  return result
}
