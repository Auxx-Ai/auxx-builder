/**
 * Applying a design's record changes to its plain JSON value (the desktop change journal): the
 * replay and compaction in the desktop main process and other windows' follow. Imports only the row
 * types, so the main process's typecheck reaches no model module. Pure.
 */
import type { DesignRecordChanges } from './types'

type Fields = Record<string, unknown>
type Collection = Record<string, unknown>

/**
 * `document` (a plain JSON value of the design, not frozen) with `changes` applied: a new object
 * whose JSON equals `after`'s. Throws when `changes` is for another design.
 */
export function applyDesignRecordChanges(
  document: Record<string, unknown>,
  changes: DesignRecordChanges,
): Record<string, unknown> {
  if (document.designId !== changes.designId)
    throw new Error(
      `Changes for design ${changes.designId} applied to ${String(document.designId)}`,
    )
  const removedFields = new Set(changes.removeFields)
  const names = changes.fieldOrder ?? [
    ...Object.keys(document).filter((name) => !removedFields.has(name)),
    ...Object.keys(changes.setFields).filter((name) => !Object.hasOwn(document, name)),
  ]
  const result: Record<string, unknown> = {}
  for (const name of names) {
    if (name === 'records')
      result.records = appliedRecords((document.records ?? {}) as Fields, changes)
    else if (Object.hasOwn(changes.setFields, name)) result[name] = changes.setFields[name]
    else if (!removedFields.has(name)) result[name] = document[name]
  }
  return result
}

function appliedRecords(records: Fields, changes: DesignRecordChanges): Fields {
  const removed = new Set(changes.removeCollections)
  const names = changes.collectionOrder ?? [
    ...Object.keys(records).filter((name) => !removed.has(name)),
    ...Object.keys(changes.collections).filter((name) => !Object.hasOwn(records, name)),
  ]
  const result: Fields = {}
  for (const name of names) {
    const change = changes.collections[name]
    const base = (Object.hasOwn(records, name) ? records[name] : {}) as Collection
    if (!change) {
      result[name] = base
      continue
    }
    const { put } = change
    const collection: Collection = {}
    if (change.order) {
      for (const id of change.order) collection[id] = Object.hasOwn(put, id) ? put[id] : base[id]
    } else {
      const gone = new Set(change.remove)
      for (const id of Object.keys(base))
        if (!gone.has(id)) collection[id] = Object.hasOwn(put, id) ? put[id] : base[id]
      for (const id of Object.keys(put))
        if (!Object.hasOwn(collection, id)) collection[id] = put[id]
    }
    result[name] = collection
  }
  return result
}
