/**
 * Conditions a file's measurements name but the file does not hold (IL-94 c). An import never
 * rewrites such a measurement to its kind's Default: it keeps the condition id, and the condition
 * is a **placeholder** with that id (the measurement stays valid), in the Conditions panel's
 * "Missing conditions" folder, named as the file names it (`/AuxxConditionName`) or "Missing
 * condition". The import says how many measurements reference how many such conditions; applying a
 * template whose conditions have those ids (one saved from the original, for instance) restores
 * them (`template/apply.ts`: a placeholder is replaced without a clash and leaves the folder, which
 * goes when empty).
 *
 * A placeholder is any condition in that folder (by its id): no saved field marks it, so the
 * format is unchanged.
 */
import type { PdfDocumentRecords } from '../model/document'
import type { PdfMarkupStyle } from '../model/markup'
import { isMeasurementKind, type PdfMeasurementKind } from '../model/measurement'
import { defaultMeasurementType, type PdfMeasurementType } from '../model/measurement-type'
import { isTakeoffKind, type PdfTakeoffFolder } from '../model/takeoff'
import { nextTakeoffOrder } from '../model/takeoff-tree'
import { MEASUREMENT_STYLE_FIELDS } from '../measure/chain'

/** The id of the folder placeholders are kept in (stable, so a later import finds it). */
export const MISSING_CONDITIONS_FOLDER_ID = 'missing-conditions'
export const MISSING_CONDITIONS_FOLDER_NAME = 'Missing conditions'
/** A placeholder's name when the file gives none. */
export const MISSING_CONDITION_NAME = 'Missing condition'

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`

/**
 * "349 measurements reference 25 conditions this file does not include. Apply a template or the
 * original's setup to restore them."
 */
export const missingConditionsMessage = (measurements: number, conditions: number): string =>
  `${plural(measurements, 'measurement')} ${measurements === 1 ? 'references' : 'reference'} ${plural(conditions, 'condition')} this file does not include. Apply a template or the original's setup to restore ${conditions === 1 ? 'it' : 'them'}.`

/** What an import counted of missing conditions. */
export interface MissingConditionsCount {
  /** Placeholder conditions made. */
  conditions: number
  /** Measurements that reference them. */
  measurements: number
}

/** Whether a condition is a placeholder for a missing one (it is in the Missing conditions folder). */
export const isMissingConditionPlaceholder = (type: Pick<PdfMeasurementType, 'folderId'>) =>
  type.folderId === MISSING_CONDITIONS_FOLDER_ID

/** The Missing conditions folder at the end of the top level, or null when the records have it. */
export function missingConditionsFolder(
  records: Pick<PdfDocumentRecords, 'takeoffFolders' | 'measurementTypes'>,
): PdfTakeoffFolder | null {
  if (records.takeoffFolders.some((folder) => folder.id === MISSING_CONDITIONS_FOLDER_ID))
    return null
  return {
    id: MISSING_CONDITIONS_FOLDER_ID,
    name: MISSING_CONDITIONS_FOLDER_NAME,
    parentId: null,
    order: nextTakeoffOrder(records, null),
  }
}

/** `name`, else `name (2)`, `name (3)`…: the first that no condition of the kind has. */
function freeName(types: readonly PdfMeasurementType[], kind: PdfMeasurementKind, name: string) {
  const taken = new Set(
    types.filter((type) => type.kind === kind).map((type) => type.name.trim().toLowerCase()),
  )
  const base = name.trim() || MISSING_CONDITION_NAME
  if (!taken.has(base.toLowerCase())) return base
  for (let n = 2; ; n++) {
    const next = `${base} (${n})`
    if (!taken.has(next.toLowerCase())) return next
  }
}

/**
 * A placeholder for condition `id` of `kind`, among `types` (its name made unique in the kind): the
 * kind's Default settings, the subject and style of the first measurement found (so it draws as
 * it did), in the Missing conditions folder when the kind takes folders.
 */
export function missingConditionPlaceholder(options: {
  id: string
  kind: PdfMeasurementKind
  name?: string | null
  types: readonly PdfMeasurementType[]
  /** The first measurement's look. */
  look?: { subject: string; style: PdfMarkupStyle }
}): PdfMeasurementType {
  const { id, kind, look } = options
  const type = defaultMeasurementType(kind)
  type.id = id
  type.name = freeName(options.types, kind, options.name ?? MISSING_CONDITION_NAME)
  if (look) {
    type.subject = look.subject
    const style = { ...type.style } as Record<string, unknown>
    for (const field of MEASUREMENT_STYLE_FIELDS)
      if (look.style[field] !== undefined) style[field] = look.style[field]
    type.style = style as unknown as PdfMeasurementType['style']
  }
  if (isTakeoffKind(kind)) type.folderId = MISSING_CONDITIONS_FOLDER_ID
  return type
}

/**
 * Records (saved form, any shape) whose measurement markups name conditions they do not hold, with
 * a placeholder for each such condition and the Missing conditions folder. `nameOf` gives the name
 * the file states for a markup's condition. Returns the count, zero when nothing was missing (the
 * records then unchanged). For a payload of the current schema, before it is validated.
 */
export function addMissingConditionPlaceholders(
  records: {
    markups?: unknown
    measurementTypes?: unknown
    takeoffFolders?: unknown
  },
  nameOf: (markupId: string) => string | null | undefined = () => null,
): MissingConditionsCount {
  const count: MissingConditionsCount = { conditions: 0, measurements: 0 }
  if (
    !Array.isArray(records.markups) ||
    !Array.isArray(records.measurementTypes) ||
    !Array.isArray(records.takeoffFolders)
  )
    return count
  const types = records.measurementTypes as PdfMeasurementType[]
  const folders = records.takeoffFolders as PdfTakeoffFolder[]
  const known = new Set(types.map((type) => type.id))
  const added = new Map<string, PdfMeasurementKind>()
  for (const markup of records.markups as Record<string, unknown>[]) {
    if (!markup || typeof markup !== 'object') continue
    const { id, kind, typeId } = markup
    if (typeof kind !== 'string' || !isMeasurementKind(kind)) continue
    if (typeof typeId !== 'string' || !typeId || (known.has(typeId) && !added.has(typeId))) continue
    const measurementKind = kind
    // An id another kind's placeholder took stays a reference the validation refuses.
    if (added.has(typeId)) {
      if (added.get(typeId) === measurementKind) count.measurements++
      continue
    }
    const style = markup.style as PdfMarkupStyle | undefined
    types.push(
      missingConditionPlaceholder({
        id: typeId,
        kind: measurementKind,
        name: typeof id === 'string' ? nameOf(id) : null,
        types,
        ...(style && typeof markup.subject === 'string'
          ? { look: { subject: markup.subject, style } }
          : {}),
      }),
    )
    known.add(typeId)
    added.set(typeId, measurementKind)
    count.conditions++
    count.measurements++
  }
  const needsFolder = [...added.values()].some((kind) => isTakeoffKind(kind))
  if (needsFolder) {
    const folder = missingConditionsFolder({
      takeoffFolders: folders,
      measurementTypes: types,
    })
    if (folder) folders.push(folder)
  }
  return count
}
