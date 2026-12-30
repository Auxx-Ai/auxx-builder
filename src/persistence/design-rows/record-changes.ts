/**
 * What changed between two documents of one design, record by record, and applying it (the desktop
 * change journal). Pure.
 */
import { diffCollection, savedReplacements } from './layout'
import type { DesignRecordChanges, StoredDesign } from './types'

// Applying changes lives apart, importing only the row types: the desktop main process uses it.
export { applyDesignRecordChanges } from './apply-changes'

type Fields = Record<string, unknown>
type Collection = Record<string, unknown>

/**
 * The changes from `before` to `after`, compared by identity as `planDesignSave` does (key order
 * included), or null when they cannot be described that way: another design, either document not
 * frozen, or more than a quarter of the records changed (write the whole design instead).
 */
export function designRecordChanges(
  before: StoredDesign,
  after: StoredDesign,
): DesignRecordChanges | null {
  if (before.designId !== after.designId) return null
  if (
    !Object.isFrozen(before) ||
    !Object.isFrozen(after) ||
    !Object.isFrozen(before.records) ||
    !Object.isFrozen(after.records)
  )
    return null
  const beforeFields = before as unknown as Fields
  const afterFields = after as unknown as Fields
  const beforeRecords = (beforeFields.records ?? {}) as Fields
  const afterRecords = (afterFields.records ?? {}) as Fields

  const changes: DesignRecordChanges = {
    designId: after.designId,
    revisionId: after.revisionId,
    setFields: {},
    removeFields: [],
    collections: {},
    removeCollections: [],
  }
  const fieldNames = Object.keys(afterFields)
  for (const name of fieldNames) {
    if (name === 'records') continue
    if (!Object.hasOwn(beforeFields, name) || beforeFields[name] !== afterFields[name])
      changes.setFields[name] = afterFields[name]
  }
  const beforeNames = Object.keys(beforeFields)
  for (const name of beforeNames)
    if (name !== 'records' && !Object.hasOwn(afterFields, name)) changes.removeFields.push(name)
  if (!sameKeys(beforeNames, fieldNames)) changes.fieldOrder = fieldNames

  // Records changed, and the record count of every collection looked at (the quarter rule).
  let changed = 0
  let beforeSeen = 0
  let afterSeen = 0
  const looked = new Set<string>()
  const collectionNames = Object.keys(afterRecords)
  for (const name of collectionNames) {
    const collection = afterRecords[name] as Collection
    if (!Object.hasOwn(beforeRecords, name)) {
      const put: Record<string, unknown> = {}
      for (const id of Object.keys(collection)) put[id] = collection[id]
      const count = Object.keys(put).length
      changed += count
      afterSeen += count
      changes.collections[name] = { put, remove: [] }
      continue
    }
    const previous = beforeRecords[name] as Collection
    if (previous === collection) continue
    looked.add(name)
    const replacements = savedReplacements(previous, collection)
    if (replacements) {
      beforeSeen += replacements.size
      afterSeen += replacements.size
      changed += replacements.changed.length
      if (replacements.changed.length) {
        const put: Record<string, unknown> = {}
        for (const id of replacements.changed) put[id] = collection[id]
        changes.collections[name] = { put, remove: [] }
      }
      continue
    }
    const previousOrder = Object.keys(previous)
    const diff = diffCollection(previous, previousOrder, collection)
    beforeSeen += previousOrder.length
    afterSeen += diff.afterKeys.length
    changed += diff.added.length + diff.changed.length + diff.removed.length
    if (!diff.added.length && !diff.changed.length && !diff.removed.length && !diff.reordered)
      continue
    const put: Record<string, unknown> = {}
    for (const id of diff.added) put[id] = collection[id]
    for (const id of diff.changed) put[id] = collection[id]
    changes.collections[name] = {
      put,
      remove: diff.removed,
      ...(diff.reordered || diff.inserted ? { order: diff.afterKeys } : {}),
    }
  }
  const beforeCollectionNames = Object.keys(beforeRecords)
  for (const name of beforeCollectionNames)
    if (!Object.hasOwn(afterRecords, name)) {
      const count = Object.keys(beforeRecords[name] as Collection).length
      changed += count
      beforeSeen += count
      changes.removeCollections.push(name)
    }
  if (!sameKeys(beforeCollectionNames, collectionNames)) changes.collectionOrder = collectionNames

  // More than a quarter changed? Count the untouched collections only when it may be so.
  if (changed * 4 > Math.max(beforeSeen, afterSeen)) {
    let unchanged = 0
    for (const name of collectionNames)
      if (Object.hasOwn(beforeRecords, name) && !looked.has(name))
        unchanged += Object.keys(afterRecords[name] as Collection).length
    if (changed * 4 > Math.max(beforeSeen, afterSeen) + unchanged) return null
  }
  return changes
}

function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
