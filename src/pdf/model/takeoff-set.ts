/**
 * Reusing conditions: a **condition set** is folders and conditions on their own, outside any
 * document: what Import conditions… reads from another PDF and what a condition template keeps in
 * the Tool Chest. Folders reference each other and the conditions their folder inside the set only;
 * the top-level folders have `parentId: null`.
 *
 * The Default conditions are every document's own: a set never holds them (nor objects).
 */
import { isPlainObject, isSafeId } from '../../model/validation'
import type { PdfDocumentRecords } from './document'
import { measurementTypeListErrors } from './measure-validation'
import {
  defaultMeasurementTypeId,
  defaultMeasurementTypes,
  isDefaultMeasurementType,
} from './measurement-type'
import { savesConditionPlace, type PdfTakeoffFolder } from './takeoff'
import {
  conditionParent,
  conditionsOf,
  type PdfCondition,
  takeoffFolderSubtree,
  takeoffTreeRows,
} from './takeoff-tree'
import { takeoffFolderIds, takeoffFolderListErrors } from './takeoff-validation'

/** Folders and conditions on their own (Import conditions…, a template). */
export interface PdfConditionSet {
  folders: PdfTakeoffFolder[]
  conditions: PdfCondition[]
}

/** A condition template (per browser, in the Tool Chest store and its file). */
export interface PdfConditionTemplate extends PdfConditionSet {
  id: string
  /** Shown in New from template ▸; not unique. */
  name: string
}

/** The records a set reads as (for the tree helpers). */
export const conditionSetRecords = (
  set: PdfConditionSet,
): Pick<PdfDocumentRecords, 'measurementTypes' | 'takeoffFolders'> => ({
  measurementTypes: set.conditions,
  takeoffFolders: set.folders,
})

/**
 * The folders and conditions of a document as a set: all (`folderId` null; Save all as template,
 * Import conditions…) or the folder `folderId` with what it holds, the folder at the top (Save
 * folder as template…). Default conditions are left out unless `options.defaults` (a template's
 * Conditions section holds them); order is kept as panel order.
 */
export function conditionSetOf(
  records: Pick<PdfDocumentRecords, 'measurementTypes' | 'takeoffFolders'>,
  folderId: string | null = null,
  options: { defaults?: boolean } = {},
): PdfConditionSet {
  const subtree = folderId ? takeoffFolderSubtree(records.takeoffFolders, folderId) : null
  const folders: PdfTakeoffFolder[] = []
  const conditions: PdfCondition[] = []
  const order = new Map<string | null, number>()
  const place = (parentId: string | null) => {
    const next = order.get(parentId) ?? 0
    order.set(parentId, next + 1)
    return next
  }
  for (const row of takeoffTreeRows(records)) {
    if (row.kind === 'folder') {
      if (subtree && !subtree.has(row.id)) continue
      const parentId = row.id === folderId ? null : row.folder.parentId
      folders.push({ ...structuredClone(row.folder), parentId, order: place(parentId) })
      continue
    }
    if (!options.defaults && isDefaultMeasurementType(row.type)) continue
    const parent = conditionParent(records, row.type)
    if (subtree && (!parent || !subtree.has(parent))) continue
    const copy = structuredClone(row.type)
    if (parent) copy.folderId = parent
    else delete copy.folderId
    copy.order = place(parent)
    conditions.push(copy)
  }
  return { folders, conditions }
}

/** The document holds conditions of its own (not only the Default ones) or folders. */
export const hasOwnConditions = (
  records: Pick<PdfDocumentRecords, 'measurementTypes' | 'takeoffFolders'>,
): boolean =>
  records.takeoffFolders.length > 0 ||
  conditionsOf(records).some((type) => !isDefaultMeasurementType(type))

/** The errors of a condition set; empty when valid. */
export function conditionSetErrors(value: unknown, where = 'A condition set'): string[] {
  if (!isPlainObject(value)) return [`${where} must be an object.`]
  if (!Array.isArray(value.folders) || !Array.isArray(value.conditions))
    return [`${where} needs folders and conditions.`]
  const errors = takeoffFolderListErrors(value.folders).map((e) => `${where}: ${e}`)
  const conditions = value.conditions as unknown[]
  for (const type of conditions)
    if (!isPlainObject(type) || typeof type.kind !== 'string' || !savesConditionPlace(type.kind)) {
      errors.push(`${where} holds a type that is not a condition.`)
      return errors
    } else if (type.id === defaultMeasurementTypeId(type.kind)) {
      errors.push(`${where} holds a Default condition.`)
      return errors
    }
  // Checked as a document's list: the Default types every document has, then the set's.
  errors.push(
    ...measurementTypeListErrors(
      [...defaultMeasurementTypes(), ...conditions],
      takeoffFolderIds(value.folders),
    ).map((e) => `${where}: ${e}`),
  )
  return errors
}

/** The errors of a condition template; empty when valid. */
export function conditionTemplateErrors(value: unknown, where = 'A condition template'): string[] {
  if (!isPlainObject(value)) return [`${where} must be an object.`]
  const errors: string[] = []
  if (!isSafeId(value.id)) errors.push(`${where} needs an id.`)
  if (typeof value.name !== 'string' || !value.name.trim()) errors.push(`${where} needs a name.`)
  return [...errors, ...conditionSetErrors(value, where)]
}
