/**
 * Atomic validation of the takeoff records (schema 11): the Conditions panel's folders, the Summary
 * setup and its named views. Every error is listed; a document with any error is refused as a
 * whole. Stale ids in a filter are allowed (they match nothing), as in the Markups List.
 */
import {
  isFiniteNumber,
  isNonBlankText,
  isOneOf,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../../model/validation'
import { customColumnIdOf } from './markups-list'
import { conditionFamilyErrors } from './measure-validation'
import { templateLinkErrors } from './zone-validation'
import {
  isBuiltinSummaryColumn,
  PDF_TAKEOFF_BREAKDOWN_KINDS,
  PDF_TAKEOFF_SORT_DIRECTIONS,
  type PdfTakeoffFolder,
  type PdfTakeoffSummaryFilter,
  type PdfTakeoffSummarySetup,
  type PdfTakeoffView,
  TAKEOFF_BREAKDOWN_MAX_LEVELS,
  TAKEOFF_FOLDER_MAX_DEPTH,
} from './takeoff'

const unsupported = (where: string, value: Record<string, unknown>, allowed: readonly string[]) =>
  unsupportedKeys(value, allowed).map((key) => `${where} has an unsupported field "${key}".`)

const FOLDER_KEYS = keysOf<PdfTakeoffFolder>()([
  'id',
  'name',
  'parentId',
  'order',
  'family',
  'templateLink',
  // takeoff-fields.md F20 (schema 75): checked against the field list (`fieldReferenceErrors`).
  'hiddenFields',
])
const SETUP_KEYS = keysOf<PdfTakeoffSummarySetup>()(['breakdown', 'columns', 'sort', 'filter'])
const FILTER_KEYS = keysOf<PdfTakeoffSummaryFilter>()([
  'conditionIds',
  'folderIds',
  'pageIds',
  'layerIds',
  'statusIds',
  'zoneIds',
])
const VIEW_KEYS = keysOf<PdfTakeoffView>()(['id', 'name', 'setup'])

/** The valid folder ids of a list (whatever else is wrong with it), for the types' `folderId`. */
export function takeoffFolderIds(list: unknown): Set<string> {
  const ids = new Set<string>()
  if (Array.isArray(list))
    for (const folder of list as unknown[])
      if (isPlainObject(folder) && isSafeId(folder.id)) ids.add(folder.id)
  return ids
}

/**
 * The errors of `records.takeoffFolders`: unique ids, a name unique among its siblings, a parent
 * of the list (no cycle), nesting at most `TAKEOFF_FOLDER_MAX_DEPTH` deep, a finite order.
 */
export function takeoffFolderListErrors(list: unknown): string[] {
  if (!Array.isArray(list)) return ['A PDF document needs a takeoff family list.']
  const errors: string[] = []
  const ids = takeoffFolderIds(list)
  const seen = new Set<string>()
  const parents = new Map<string, string | null>()
  const names = new Map<string, Set<string>>()
  list.forEach((folder: unknown, index) => {
    const where = `Takeoff family ${index + 1}`
    if (!isPlainObject(folder)) {
      errors.push(`${where} must be an object.`)
      return
    }
    errors.push(...unsupported(where, folder, FOLDER_KEYS))
    if (!isSafeId(folder.id)) errors.push(`${where} needs a valid id.`)
    else if (seen.has(folder.id)) errors.push(`${where} repeats the family id "${folder.id}".`)
    else seen.add(folder.id)
    const parent = folder.parentId
    if (parent !== null && (!isSafeId(parent) || !ids.has(parent)))
      errors.push(`${where} needs a parent family of the document or none.`)
    else if (isSafeId(folder.id)) parents.set(folder.id, parent)
    if (!isNonBlankText(folder.name)) errors.push(`${where} needs a name.`)
    else {
      const key = String(parent)
      const siblings = names.get(key) ?? new Set<string>()
      const name = folder.name.trim().toLowerCase()
      if (siblings.has(name)) errors.push(`${where} repeats the family name "${folder.name}".`)
      siblings.add(name)
      names.set(key, siblings)
    }
    if (!isFiniteNumber(folder.order)) errors.push(`${where} needs its place.`)
    errors.push(...conditionFamilyErrors(folder.family, where))
    errors.push(...templateLinkErrors(folder.templateLink, where))
  })
  for (const id of parents.keys()) {
    let depth = 0
    let at: string | null | undefined = id
    const path = new Set<string>()
    while (at) {
      if (path.has(at)) {
        errors.push(`The takeoff family "${id}" is inside itself.`)
        break
      }
      path.add(at)
      depth++
      at = parents.get(at)
    }
    if (depth > TAKEOFF_FOLDER_MAX_DEPTH)
      errors.push(`The takeoff family "${id}" nests deeper than ${TAKEOFF_FOLDER_MAX_DEPTH}.`)
  }
  return errors
}

const isSummaryColumnKey = (value: unknown, customIds: ReadonlySet<string>): boolean => {
  if (typeof value !== 'string') return false
  if (isBuiltinSummaryColumn(value)) return true
  const id = customColumnIdOf(value)
  return id !== null && customIds.has(id)
}

function breakdownErrors(value: unknown, where: string): string[] {
  if (!Array.isArray(value)) return [`${where} needs a breakdown list.`]
  const errors: string[] = []
  if (value.length > TAKEOFF_BREAKDOWN_MAX_LEVELS)
    errors.push(`${where} breaks down by at most ${TAKEOFF_BREAKDOWN_MAX_LEVELS} levels.`)
  const seen = new Set<string>()
  for (const level of value as unknown[]) {
    if (!isPlainObject(level) || !isOneOf(PDF_TAKEOFF_BREAKDOWN_KINDS, level.kind)) {
      errors.push(`${where} has an unknown breakdown level.`)
      continue
    }
    const zone = level.kind === 'zone-set'
    // A custom column's values (schema 23); a stale column id is allowed, as a set's is.
    const column = level.kind === 'column'
    // Takeoff fields (schema 75): a field's values; a stale field id is allowed, as a set's was.
    const field = level.kind === 'field'
    errors.push(
      ...unsupported(
        `A breakdown level of ${where}`,
        level,
        zone
          ? ['kind', 'setId']
          : column
            ? ['kind', 'columnId']
            : field
              ? ['kind', 'fieldId']
              : ['kind'],
      ),
    )
    if (zone && !isSafeId(level.setId)) errors.push(`${where} needs a zone set id.`)
    if (column && !isSafeId(level.columnId)) errors.push(`${where} needs a custom column id.`)
    if (field && !isSafeId(level.fieldId)) errors.push(`${where} needs a field id.`)
    const key = zone
      ? `zone-set:${String(level.setId)}`
      : column
        ? `column:${String(level.columnId)}`
        : field
          ? `field:${String(level.fieldId)}`
          : level.kind
    if (seen.has(key)) errors.push(`${where} repeats the breakdown level "${key}".`)
    seen.add(key)
  }
  return errors
}

function filterErrors(value: unknown, where: string): string[] {
  if (!isPlainObject(value)) return [`${where} needs its filter.`]
  const errors = unsupported(`The filter of ${where}`, value, FILTER_KEYS)
  for (const key of FILTER_KEYS) {
    const list = value[key]
    if (key === 'zoneIds') {
      if (
        !Array.isArray(list) ||
        !list.every(
          (zone) =>
            isPlainObject(zone) &&
            !unsupportedKeys(zone, ['fieldId', 'name']).length &&
            isSafeId(zone.fieldId) &&
            typeof zone.name === 'string',
        )
      )
        errors.push(`${where} needs a zone filter of fields and names.`)
    } else if (!Array.isArray(list) || !list.every((item) => typeof item === 'string'))
      errors.push(`${where} needs a ${key} filter list.`)
  }
  return errors
}

/**
 * The errors of a Summary setup (the current one, or a view's); `customIds` are the Markups List's
 * custom columns, which the Summary may show.
 */
export function takeoffSummarySetupErrors(
  value: unknown,
  where: string,
  customIds: ReadonlySet<string>,
): string[] {
  if (!isPlainObject(value)) return [`${where} needs its setup.`]
  const errors = unsupported(where, value, SETUP_KEYS)
  errors.push(...breakdownErrors(value.breakdown, where))
  if (!Array.isArray(value.columns) || !value.columns.length)
    errors.push(`${where} needs at least one column.`)
  else {
    const seen = new Set<string>()
    for (const column of value.columns as unknown[]) {
      if (!isPlainObject(column) || !isSummaryColumnKey(column.id, customIds)) {
        errors.push(`${where} has an unknown column.`)
        continue
      }
      errors.push(...unsupported(`A column of ${where}`, column, ['id', 'widthPx']))
      const key = column.id as string
      if (seen.has(key)) errors.push(`${where} repeats the column "${key}".`)
      seen.add(key)
      if (
        column.widthPx !== null &&
        !(isFiniteNumber(column.widthPx) && (column.widthPx as number) > 0)
      )
        errors.push(`${where} needs a positive column width or none.`)
    }
  }
  if (value.sort !== null) {
    const sort = value.sort
    if (
      !isPlainObject(sort) ||
      unsupportedKeys(sort, ['columnId', 'direction']).length ||
      !isSummaryColumnKey(sort.columnId, customIds) ||
      !isOneOf(PDF_TAKEOFF_SORT_DIRECTIONS, sort.direction)
    )
      errors.push(`${where} needs a sort by a known column or none.`)
  }
  errors.push(...filterErrors(value.filter, where))
  return errors
}

/** The errors of `records.takeoffViews`: unique ids and names, each with a valid setup. */
export function takeoffViewListErrors(list: unknown, customIds: ReadonlySet<string>): string[] {
  if (!Array.isArray(list)) return ['A PDF document needs a Summary view list.']
  const errors: string[] = []
  const ids = new Set<string>()
  const names = new Set<string>()
  list.forEach((view: unknown, index) => {
    const where = `Summary view ${index + 1}`
    if (!isPlainObject(view)) {
      errors.push(`${where} must be an object.`)
      return
    }
    errors.push(...unsupported(where, view, VIEW_KEYS))
    if (!isSafeId(view.id)) errors.push(`${where} needs a valid id.`)
    else if (ids.has(view.id)) errors.push(`${where} repeats the view id "${view.id}".`)
    else ids.add(view.id)
    if (!isNonBlankText(view.name)) errors.push(`${where} needs a name.`)
    else if (names.has(view.name.trim().toLowerCase()))
      errors.push(`${where} repeats the view name "${view.name}".`)
    else names.add(view.name.trim().toLowerCase())
    errors.push(...takeoffSummarySetupErrors(view.setup, where, customIds))
  })
  return errors
}
