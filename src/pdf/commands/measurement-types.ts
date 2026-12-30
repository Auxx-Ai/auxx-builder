/**
 * Measurement types: add, duplicate, rename, edit and delete the document's
 * `records.measurementTypes`, the chain resolver (system defaults → type → the measurement's
 * `overrides`) and Reset to type. Each command is one atomic `PdfHistory` step, as the markup
 * commands.
 *
 * A measurement markup saves the subject and style in force (`subject`, `style`) beside its
 * `overrides` (P3-d), so PDF-2 code reads them unchanged. Every command here that changes a type or
 * a measurement's own values rewrites `subject` and `style` of each measurement it reaches in the
 * same step (`materializeMeasurement`); a markup whose saved values do not change keeps its
 * `modifiedAt`. A type edit reaches locked measurements too: the lock protects the markup's own
 * values, not the document's types (as a builder type edit reaches locked instances).
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { LengthFormatOverrides } from '../../units/display'
import { PDF_QUANTITY_FORMAT_FIELDS, type PdfQuantityFormat } from '../model/calibration'
import { hostRefusal } from '../model/condition-family'
import type { PdfDocument } from '../model/document'
import type { PdfFieldDefaults } from '../model/field'
import { isTakeoffKind, type PdfFamilyField } from '../model/takeoff'
import {
  applyFillPatternPatch,
  type PdfFillPatternPatch,
  sameFillPattern,
} from '../model/fill-pattern-edit'
import type {
  PdfFontFamily,
  PdfMarkup,
  PdfMarkupStyle,
  PdfMeasurementMarkup,
} from '../model/markup'
import {
  isMeasurementKind,
  type PdfCountSymbol,
  type PdfMeasureEndMark,
  type PdfMeasurementKind,
} from '../model/measurement'
import {
  DRAWN_SIZE_KEYS,
  ensureSizeFields,
  fixedFieldOf,
  writeConditionSize,
  writeDrawnSize,
} from '../model/condition-inputs'
import { FIXED_INPUT_IDS, type FixedInputKey } from '../../project-records/fixed-fields'
import {
  defaultMeasurementType,
  fallbackMeasurementTypeId,
  fixedFieldId,
  type PdfSizeSetup,
  isDefaultMeasurementType,
  isSizedCountType,
  type PdfBandJustification,
  type PdfDrawFrom,
  type PdfPerimeterFrom,
  type PdfAttachedFaces,
  type PdfCountQuantity,
  type PdfCountShape,
  type PdfLinearDrawAs,
  type PdfMeasureTo,
  type PdfMeasurementQuantities,
  type PdfMeasurementQuantity,
  type PdfMeasurementType,
} from '../model/measurement-type'
import { bandLineOf, scaledBand } from '../measure/band'
import { hasSegmentJustifications, withoutSegmentJustifications } from '../measure/band-sides'
import { edgeValuesOf, withEdgeValues } from '../model/edge-tags'
import { defaultLabelText, type PdfLabelLeader } from '../model/label-text'
import { writeMeasurementLabel } from './dimension-text'
import {
  bandSpecOf,
  MEASUREMENT_LENGTH_FIELDS,
  MEASUREMENT_QUANTITY_FIELDS,
  MEASUREMENT_STYLE_FIELDS,
  measurementTypeOf,
  type PdfMeasurementField,
  type PdfMeasurementStyleField,
  resolveMeasurementSettings,
} from '../measure/chain'
import { measurementScale } from '../measure/scale'
import { applyConditionSwatch, giveBandFill, nextMeasurementTypeSwatch } from '../takeoff/swatches'
import { withSeamPieces } from './group-rules'
import { type PdfCommandResult, type PdfHistory, runPdfCommand } from './history'
import {
  findOrRefuse,
  type MarkupCommandOptions,
  markupCommandId,
  markupCommandTime,
  markupsById,
  refuse,
  refuseLocked,
  renormalizeLinearSegments,
} from './markups'
import { type AddedOptions, nextCopyName, stampFollowers, withAdded } from './type-commands'
import { uniqueListName } from './unique-name'

// ── The chain (one resolver: `src/pdf/measure/chain.ts`) ────────────────────────────────────

export {
  MEASUREMENT_LENGTH_FIELDS,
  MEASUREMENT_QUANTITY_FIELDS,
  MEASUREMENT_STYLE_FIELDS,
  measurementFields,
  measurementQuantityFields,
  measurementTypeOf,
  measurementTypeSettings,
  type PdfMeasurementField,
  type PdfMeasurementSettings,
  type PdfMeasurementStyleField,
  typeQuantityFields,
} from '../measure/chain'

/**
 * The values in force for `markup` (system defaults → its type → its `overrides` and own `label`),
 * with the fields it sets itself in `overridden`. Pure; the brief's name for
 * `resolveMeasurementSettings`.
 */
export const resolveMeasurementChain = resolveMeasurementSettings

export type PdfMeasurementStyle = Pick<PdfMarkupStyle, PdfMeasurementStyleField>

const pickStyle = (style: PdfMarkupStyle): PdfMeasurementStyle => ({
  strokeColor: style.strokeColor,
  fillColor: style.fillColor,
  opacity: style.opacity,
  fillOpacity: style.fillOpacity,
  lineWidthMm: style.lineWidthMm,
  linePattern: style.linePattern,
})

/**
 * Writes the chain's subject and style on `markup` (in place), keeping a font the style may carry.
 * True when either changed.
 */
export function materializeMeasurement(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMeasurementMarkup,
): boolean {
  const chain = resolveMeasurementSettings(document, markup)
  const style: PdfMarkupStyle = { ...markup.style, ...pickStyle(chain.style) }
  // The fill pattern in force (schema 45), absent for none.
  delete style.fillPattern
  if (chain.style.fillPattern) style.fillPattern = structuredClone(chain.style.fillPattern)
  const changed =
    markup.subject !== chain.subject || JSON.stringify(markup.style) !== JSON.stringify(style)
  markup.subject = chain.subject
  markup.style = style
  return changed
}

// ── Lookups ──────────────────────────────────────────────────────────────────────────────────

export const isMeasurementMarkup = (markup: { kind: string }): markup is PdfMeasurementMarkup =>
  isMeasurementKind(markup.kind)

/** The document's types of `kind`, Default first, then by name. */
export function measurementTypesOfKind(
  document: Pick<PdfDocument, 'records'>,
  kind: PdfMeasurementKind,
): PdfMeasurementType[] {
  return document.records.measurementTypes
    .filter((type) => type.kind === kind)
    .sort(
      (a, b) =>
        Number(isDefaultMeasurementType(b)) - Number(isDefaultMeasurementType(a)) ||
        a.name.localeCompare(b.name, undefined, { numeric: true }),
    )
}

/** Whether `type` is the only type of its kind in the document (which must keep one per kind). */
export const isLastTypeOfKind = (
  document: Pick<PdfDocument, 'records'>,
  type: Pick<PdfMeasurementType, 'id' | 'kind'>,
): boolean =>
  !document.records.measurementTypes.some(
    (other) => other.kind === type.kind && other.id !== type.id,
  )

/** The measurements that use type `id`. */
export function measurementTypeFollowers(
  document: Pick<PdfDocument, 'records'>,
  id: string,
): PdfMeasurementMarkup[] {
  return document.records.markups.filter(
    (markup): markup is PdfMeasurementMarkup => isMeasurementMarkup(markup) && markup.typeId === id,
  )
}

export const LAST_TYPE_DELETE_MESSAGE =
  'The last measurement type of a kind cannot be deleted. Create another one first.'
export const TYPE_IN_USE_MESSAGE = 'A measurement type in use by a measurement cannot be deleted.'

/**
 * Why type `id` cannot be deleted, or null when it can. `setup` holds the types; `objects` is how
 * many measurements use it (`measurementTypeFollowers` inside a command, the store's
 * `usage({ kind: 'condition' })` in a panel, which counts every page).
 */
export function measurementTypeDeleteRefusal(
  setup: Pick<PdfDocument, 'records'>,
  id: string,
  objects: number,
): string | null {
  const type = setup.records.measurementTypes.find((item) => item.id === id)
  if (!type) return 'The measurement type no longer exists.'
  if (isLastTypeOfKind(setup, type)) return LAST_TYPE_DELETE_MESSAGE
  if (objects > 0) return TYPE_IN_USE_MESSAGE
  return null
}

const typeById = (candidate: PdfDocument, id: string): PdfMeasurementType =>
  findOrRefuse(candidate.records.measurementTypes, id, 'The measurement type no longer exists.')

/** A trimmed name no other type of `kind` (but `exceptId`) has; refuses a blank or taken name. */
const uniqueTypeName = (
  candidate: PdfDocument,
  kind: PdfMeasurementKind,
  name: string,
  exceptId?: string,
): string =>
  uniqueListName(
    candidate.records.measurementTypes.filter((type) => type.kind === kind),
    name,
    'measurement type',
    exceptId,
  )

/** The next free "<name> <n>" (from 2) among the types of `kind`, regardless of case. */
export function measurementTypeCopyName(
  document: Pick<PdfDocument, 'records'>,
  kind: PdfMeasurementKind,
  name: string,
): string {
  const taken = new Set(
    document.records.measurementTypes
      .filter((type) => type.kind === kind)
      .map((type) => type.name.trim().toLowerCase()),
  )
  return nextCopyName(name, (copy) => taken.has(copy.toLowerCase()))
}

/** Rewrites subject and style of every follower of `typeId`; stamps those that changed. */
function syncFollowers(candidate: PdfDocument, typeId: string, now: string): void {
  stampFollowers(
    measurementTypeFollowers(candidate, typeId),
    (markup) => materializeMeasurement(candidate, markup),
    now,
  )
}

// ── Type commands ────────────────────────────────────────────────────────────────────────────

/**
 * Adds a type of `kind` with the system defaults (the Default type's values), named `name`; a type
 * of a kind that is not takeoff in the first swatch no type of its kind uses (TD19; a new
 * condition takes its swatch from the Condition dialog or `addConditionMutation`).
 */
export function addMeasurementTypeMutation(
  kind: PdfMeasurementKind,
  name: string,
  options?: AddedOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const unique = uniqueTypeName(candidate, kind, name)
    const id = markupCommandId(options)
    const type: PdfMeasurementType = { ...defaultMeasurementType(kind), id, name: unique }
    if (!isTakeoffKind(kind)) applyConditionSwatch(type, nextMeasurementTypeSwatch(candidate, kind))
    candidate.records.measurementTypes.push(type)
    options?.onAdded?.(id)
  }
}

/** Copies type `id` as `name` (absent: "<name> 2"); every value is the copy's own. */
export function duplicateMeasurementTypeMutation(
  id: string,
  name?: string,
  options?: AddedOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const type = typeById(candidate, id)
    const copyId = markupCommandId(options)
    const copyName = uniqueTypeName(
      candidate,
      type.kind,
      name ?? measurementTypeCopyName(candidate, type.kind, type.name),
    )
    candidate.records.measurementTypes.push({
      ...structuredClone(type),
      id: copyId,
      name: copyName,
    })
    options?.onAdded?.(copyId)
  }
}

/** Renames type `id` (Default types too); names are unique per kind regardless of case. */
export function renameMeasurementTypeMutation(
  id: string,
  name: string,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const type = typeById(candidate, id)
    type.name = uniqueTypeName(candidate, type.kind, name, id)
  }
}

/**
 * A change of a type's values (or, in `setMeasurementOverridesMutation`, of a measurement's own
 * values). Outside `style`, `null` clears a value: on a type an optional value takes the system
 * default again; on a measurement the value follows its type again.
 */
export interface PdfMeasurementValuesPatch {
  subject?: string | null
  /**
   * Literal values: a null stroke or fill color is "none" (reset a style value with Reset to type);
   * a null fill pattern is "none" too (a type's is removed, a measurement's covers its type's). A
   * fill pattern is a patch of its parts applied to each pattern in force, so a whole
   * `PdfFillPattern` sets it and `{ color }` recolors an existing one only.
   */
  style?: Partial<Omit<PdfMeasurementStyle, 'fillPattern'>> & {
    fillPattern?: PdfFillPatternPatch | null
  }
  lineEnds?: PdfMeasureEndMark | null
  /**
   * Schema 93: the end marks' size, paper mm; null removes it (Auto on a type, the type's on a
   * measurement). Dimension kinds only.
   */
  endMarkSizeMm?: number | null
  /**
   * Schema 95: a Length type's Snap distance, paper mm; null removes it (the default). Types only:
   * a measurement edit ignores it.
   */
  snapDistanceMm?: number | null
  textSizePt?: number | null
  textColor?: string | null
  /** A type saves only `true` (regular and upright are its defaults); a measurement saves either. */
  textBold?: boolean | null
  textItalic?: boolean | null
  /**
   * Schema 56: the label's typeface (null: Inter on a type, the type's on a measurement), its
   * background (null: none, on a measurement an own none over the type's) and Follow line (`true`
   * the line color, `false` `textColor`; null removes it).
   */
  textFamily?: PdfFontFamily | null
  textBackground?: string | null
  textFollowsLine?: boolean | null
  /**
   * The label: on a type its `labelText` (null the kind's default; empty no label), on a
   * measurement its own (null follows the type's).
   */
  label?: string | null
  /** When a moved label draws its leader (LB19): a type's only (refused on a measurement). */
  labelLeader?: PdfLabelLeader | null
  quantities?: { [K in PdfMeasurementQuantity]?: PdfMeasurementQuantities[K] | null }
  /** The fields the drawing reads (F8), by field id; null: none. */
  drawFrom?: PdfDrawFrom | null
  perimeterReads?: PdfPerimeterFrom | null
  /** The condition it belongs to, null none. */
  hostConditionId?: string | null
  /** Schema 37: length format fields over the scale's (a type) or the type's (a measurement). */
  length?: { [K in keyof LengthFormatOverrides]?: LengthFormatOverrides[K] | null }
  /** Schema 72: a type's area and volume format fields over its scale's (refused on a measurement). */
  quantityFormat?: { [K in keyof PdfQuantityFormat]?: PdfQuantityFormat[K] | null }
  countSymbol?: PdfCountSymbol | null
  countSizeMm?: number | null
  /** A Linear type's only (refused on a measurement). */
  drawAs?: PdfLinearDrawAs | null
  thicknessMm?: number | null
  justification?: PdfBandJustification | null
  /** pdf-sized-counts.md (SC2, SC3, SC6): a count type's only (refused on a measurement). */
  countShape?: PdfCountShape | null
  countDiameterMm?: number | null
  countWidthMm?: number | null
  countLengthMm?: number | null
  countQuantities?: [PdfCountQuantity, PdfCountQuantity] | null
  /**
   * Schema 58: a rectangular count type's attached faces (0 or null: none) and size as projection
   * only (`false` or null: the whole section); a type's only. Without attached faces (or a
   * rectangular shape) the projection setting is dropped.
   */
  attachedFaces?: 0 | PdfAttachedFaces | null
  sizeIsProjection?: boolean | null
  /** Schema 29: a condition's guide entry links; a type's only. */
  guideEntryIds?: string[] | null
  /** Schema 31: where Fill area's outlines lie; `inside` is none. */
  measureTo?: PdfMeasureTo | null
  /**
   * The family fields the condition sets itself (an empty list or null: none; it inherits every
   * field its family gives). A type's only.
   */
  familyOverrides?: PdfFamilyField[] | null
  /**
   * takeoff-fields.md F4, F5 level 5: the condition's field defaults, a constant or a formula by
   * field id (an empty record or null: none). A type's only. Each is checked by
   * `setFieldDefaultMutation` where it is set one at a time; here the condition dialog's OK writes
   * the draft's whole record.
   */
  fieldDefaults?: PdfFieldDefaults | null
  /** F9: the fields whose zones and views the condition ignores (an empty list or null: none). */
  fieldZoneOptOut?: string[] | null
  /** F19: the number fields shown in the bar (an empty list: none; null: the family's rule). */
  barFields?: string[] | null
}

/** The patch fields only a type takes (a measurement refuses them). */
const TYPE_ONLY_FIELDS = [
  'drawAs',
  'thicknessMm',
  'justification',
  'countShape',
  'countDiameterMm',
  'countWidthMm',
  'countLengthMm',
  'countQuantities',
  'attachedFaces',
  'sizeIsProjection',
  'guideEntryIds',
  'measureTo',
  'familyOverrides',
  'quantityFormat',
  'fieldDefaults',
  'fieldZoneOptOut',
  'barFields',
] as const satisfies readonly (keyof PdfMeasurementValuesPatch)[]

/** Sets (or with null deletes) `target[key]`. */
function put(target: object, key: string, value: unknown): void {
  if (value === undefined) return
  if (value === null) delete (target as Record<string, unknown>)[key]
  else (target as Record<string, unknown>)[key] = value
}

/** `owner.length` with `patch` applied (in place); removed when no field is left. */
export function applyLengthFormatPatch(
  owner: { length?: LengthFormatOverrides },
  patch: PdfMeasurementValuesPatch['length'],
): void {
  if (!patch) return
  const length = { ...owner.length }
  for (const key of MEASUREMENT_LENGTH_FIELDS) put(length, key, patch[key])
  put(owner, 'length', Object.keys(length).length ? length : null)
}

/** `owner.quantityFormat` with `patch` applied (in place); removed when no field is left. */
export function applyQuantityFormatPatch(
  owner: { quantityFormat?: PdfQuantityFormat },
  patch: PdfMeasurementValuesPatch['quantityFormat'],
): void {
  if (!patch) return
  const format = { ...owner.quantityFormat }
  for (const key of PDF_QUANTITY_FORMAT_FIELDS) put(format, key, patch[key])
  put(owner, 'quantityFormat', Object.keys(format).length ? format : null)
}

/** Clears refused on a type for values every type must hold. */
const TYPE_REQUIRED: readonly (keyof PdfMeasurementValuesPatch)[] = [
  'subject',
  'textSizePt',
  'textColor',
]

/**
 * Edits type `id`: every measurement that follows it, and does not set the value itself, changes
 * in the same step. The whole document is validated, so a value the kind does not take (end marks
 * of an area, a count symbol of a length) is refused.
 */
export function editMeasurementTypeMutation(
  id: string,
  patch: PdfMeasurementValuesPatch,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const type = typeById(candidate, id)
    for (const key of TYPE_REQUIRED)
      if (patch[key] === null) refuse(`A measurement type needs its ${key}.`)
    if (typeof patch.subject === 'string') {
      if (!patch.subject.trim()) refuse('A measurement type’s subject cannot be blank.')
      type.subject = patch.subject.trim()
    }
    for (const key of MEASUREMENT_STYLE_FIELDS) {
      const value = patch.style?.[key]
      if (key === 'fillPattern') {
        // A type's fill pattern is optional (schema 45): a patch of its parts, null removes it.
        if (value === undefined) continue
        const next = applyFillPatternPatch(type.style.fillPattern, patch.style?.fillPattern)
        if (next) type.style.fillPattern = next
        else delete type.style.fillPattern
      } else if (value !== undefined)
        (type.style as unknown as Record<string, unknown>)[key] = value
    }
    put(type, 'lineEnds', patch.lineEnds)
    put(type, 'endMarkSizeMm', patch.endMarkSizeMm)
    put(type, 'snapDistanceMm', patch.snapDistanceMm)
    put(type, 'textSizePt', patch.textSizePt)
    put(type, 'textColor', patch.textColor)
    put(type, 'textBold', patch.textBold === false ? null : patch.textBold)
    put(type, 'textItalic', patch.textItalic === false ? null : patch.textItalic)
    put(type, 'textFamily', patch.textFamily === 'inter' ? null : patch.textFamily)
    put(type, 'textBackground', patch.textBackground)
    put(type, 'textFollowsLine', patch.textFollowsLine === false ? null : patch.textFollowsLine)
    // The kind's default label is saved as none (`defaultLabelText`).
    put(type, 'labelText', patch.label === defaultLabelText(type.kind) ? null : patch.label)
    put(type, 'labelLeader', patch.labelLeader === 'away' ? null : patch.labelLeader)
    put(type, 'countSymbol', patch.countSymbol)
    put(type, 'countSizeMm', patch.countSizeMm)
    put(type, 'drawAs', patch.drawAs)
    // A band is filled unless the patch says otherwise: whatever makes one (Draw as, a size, the
    // agent tools), its line is the border of a soft fill.
    if (patch.drawAs === 'band' && patch.style?.fillColor === undefined) giveBandFill(type)
    put(type, 'thicknessMm', patch.thicknessMm)
    put(type, 'justification', patch.justification)
    put(type, 'countShape', patch.countShape)
    put(type, 'countDiameterMm', patch.countDiameterMm)
    put(type, 'countWidthMm', patch.countWidthMm)
    put(type, 'countLengthMm', patch.countLengthMm)
    put(type, 'countQuantities', patch.countQuantities)
    // TF1, TF2: none is saved as absent; a shape that is no rectangle, or no attached faces, drops
    // what depends on them unless the patch names it (then the validation refuses it).
    put(type, 'attachedFaces', patch.attachedFaces === 0 ? null : patch.attachedFaces)
    put(type, 'sizeIsProjection', patch.sizeIsProjection === false ? null : patch.sizeIsProjection)
    if (type.countShape !== 'rectangular' && patch.attachedFaces === undefined)
      delete type.attachedFaces
    if (type.attachedFaces === undefined && patch.sizeIsProjection === undefined)
      delete type.sizeIsProjection
    // takeoff-fields.md F4, F9: an empty record or list is none.
    const fieldDefaults = patch.fieldDefaults
    put(
      type,
      'fieldDefaults',
      fieldDefaults && Object.keys(fieldDefaults).length
        ? structuredClone(fieldDefaults)
        : fieldDefaults && null,
    )
    const fieldOptOut = patch.fieldZoneOptOut
    put(
      type,
      'fieldZoneOptOut',
      fieldOptOut?.length ? [...new Set(fieldOptOut)] : fieldOptOut && null,
    )
    put(type, 'barFields', patch.barFields && [...new Set(patch.barFields)])
    put(
      type,
      'guideEntryIds',
      patch.guideEntryIds?.length === 0
        ? null
        : patch.guideEntryIds
          ? [...patch.guideEntryIds]
          : patch.guideEntryIds,
    )
    put(type, 'measureTo', patch.measureTo === 'inside' ? null : patch.measureTo)
    const overrides = patch.familyOverrides
    put(type, 'familyOverrides', overrides?.length ? [...new Set(overrides)] : overrides && null)
    put(type, 'drawFrom', patch.drawFrom ? { ...patch.drawFrom } : patch.drawFrom)
    put(type, 'perimeterReads', patch.perimeterReads)
    if (patch.hostConditionId) {
      const refusal = hostRefusal(candidate.records.measurementTypes, type, patch.hostConditionId)
      if (refusal) refuse(refusal)
    }
    put(type, 'hostConditionId', patch.hostConditionId)
    for (const key of MEASUREMENT_QUANTITY_FIELDS) {
      const value = patch.quantities?.[key]
      if (value === undefined) continue
      // Depth, Height, Deduct and Waste are inputs; what stayed saved keeps writing where it is.
      if (key === 'slopeRad' || key === 'perimeterFrom') put(type.quantities, key, value)
      else writeConditionSize(candidate.records, type, key, value as number | null)
    }
    applyLengthFormatPatch(type, patch.length)
    applyQuantityFormatPatch(type, patch.quantityFormat)
    // WB57: a size given alone lands on the field the drawing reads, or `applyDrawFrom` undoes it.
    for (const key of DRAWN_SIZE_KEYS) {
      const value = patch[key]
      if (value != null)
        writeDrawnSize(
          candidate.records,
          type,
          key,
          value,
          type.folderId,
          patch.fieldDefaults ?? undefined,
        )
    }
    // takeoff-fields.md M5: a default on a fixed or preset field id makes the field in the list.
    if (isTakeoffKind(type.kind)) ensureSizeFields(candidate.records, type)
    syncFollowers(candidate, id, markupCommandTime(options))
  }
}

/** Deletes type `id`; refuses the last type of a kind and a type a measurement uses. */
export function deleteMeasurementTypeMutation(id: string): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const objects = measurementTypeFollowers(candidate, id).length
    const refusal = measurementTypeDeleteRefusal(candidate, id, objects)
    if (refusal) refuse(refusal)
    candidate.records.measurementTypes = candidate.records.measurementTypes.filter(
      (type) => type.id !== id,
    )
  }
}

/** Duplicates the types `ids` as one edit, each as `duplicateMeasurementTypeMutation` does. */
export function duplicateMeasurementTypesMutation(
  ids: readonly string[],
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    for (const id of ids) duplicateMeasurementTypeMutation(id)(candidate, base)
  }
}

/** Deletes the types `ids` as one edit; refused as a whole when one of them cannot be deleted. */
/**
 * The types of `ids` that can be deleted together: each unused (`objectsOf`: its measurements, as
 * `measurementTypeDeleteRefusal` counts them), and one type of every kind kept (when every type of
 * a kind is checked, the last of them in `ids` stays).
 */
export function deletableMeasurementTypeIds(
  setup: Pick<PdfDocument, 'records'>,
  ids: readonly string[],
  objectsOf: (id: string) => number,
): string[] {
  const deletable: string[] = []
  let types = setup.records.measurementTypes
  for (const id of ids) {
    const records = { ...setup.records, measurementTypes: types }
    if (measurementTypeDeleteRefusal({ records }, id, objectsOf(id))) continue
    deletable.push(id)
    types = types.filter((type) => type.id !== id)
  }
  return deletable
}

export function deleteMeasurementTypesMutation(
  ids: readonly string[],
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    for (const id of ids) deleteMeasurementTypeMutation(id)(candidate, base)
  }
}

// ── Measurement commands ─────────────────────────────────────────────────────────────────────

function measurementsById(candidate: PdfDocument, ids: readonly string[]): PdfMeasurementMarkup[] {
  const markups = markupsById(candidate, ids)
  if (!markups.every(isMeasurementMarkup)) refuse('Only measurements have a measurement type.')
  return markups as PdfMeasurementMarkup[]
}

/**
 * Switches the measurements `ids`, and the other pieces of their linked items, to type `typeId` of
 * their kind; their own values stay.
 */
export function setMeasurementsTypeMutation(
  ids: readonly string[],
  typeId: string,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    // A linked item moves to the condition whole, stitched or not.
    const markups = measurementsById(candidate, withSeamPieces(candidate.records.markups, ids))
    refuseLocked(markups)
    const type = typeById(candidate, typeId)
    if (markups.some((markup) => markup.kind !== type.kind))
      refuse(`The type "${type.name}" is not of the selected measurements’ kind.`)
    const now = markupCommandTime(options)
    for (const markup of markups) {
      if (markup.typeId === typeId) continue
      markup.typeId = typeId
      materializeMeasurement(candidate, markup)
      markup.modifiedAt = now
    }
  }
}

/**
 * Sets the measurements' own values (overrides; `label` is the markup's own `label`); `null` resets
 * a value to the type. Subject and style in force are rewritten in the same step.
 */
export function setMeasurementOverridesMutation(
  ids: readonly string[],
  patch: PdfMeasurementValuesPatch,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const markups = measurementsById(candidate, ids)
    refuseLocked(markups)
    if (typeof patch.subject === 'string' && !patch.subject.trim())
      refuse('A markup’s subject cannot be blank.')
    if (
      patch.drawAs !== undefined ||
      patch.thicknessMm !== undefined ||
      patch.justification !== undefined
    )
      refuse('Draw as, thickness and justification belong to the condition.')
    if (TYPE_ONLY_FIELDS.some((key) => patch[key] !== undefined))
      refuse('A count’s shape and size belong to the condition.')
    if (patch.labelLeader !== undefined) refuse('A label’s leader belongs to the type.')
    // A Height on a count only with a sized shape.
    if (
      patch.quantities?.heightMm != null &&
      markups.some(
        (markup) =>
          markup.kind === 'measure-count' &&
          !isSizedCountType(measurementTypeOf(candidate, markup)),
      )
    )
      refuse('A count with a symbol has no height.')
    const now = markupCommandTime(options)
    for (const markup of markups) {
      const before = JSON.stringify(markup)
      const overrides = markup.overrides
      put(
        overrides,
        'subject',
        typeof patch.subject === 'string' ? patch.subject.trim() : patch.subject,
      )
      if (patch.style) {
        const style: Record<string, unknown> = { ...overrides.style }
        for (const key of MEASUREMENT_STYLE_FIELDS) {
          if (patch.style[key] === undefined) continue
          if (key === 'fillPattern') {
            // The pattern in force with the patch's parts; own only when it changes.
            const current = resolveMeasurementSettings(candidate, markup).style.fillPattern
            const next = applyFillPatternPatch(current, patch.style.fillPattern)
            if (!sameFillPattern(current, next)) style.fillPattern = next ?? null
          } else style[key] = patch.style[key]
        }
        put(overrides, 'style', Object.keys(style).length ? style : null)
      }
      put(overrides, 'lineEnds', patch.lineEnds)
      put(overrides, 'endMarkSizeMm', patch.endMarkSizeMm)
      put(overrides, 'textSizePt', patch.textSizePt)
      put(overrides, 'textColor', patch.textColor)
      put(overrides, 'textBold', patch.textBold)
      put(overrides, 'textItalic', patch.textItalic)
      put(overrides, 'textFamily', patch.textFamily)
      // A null background is an own none over the type's (schema 56); Reset to type removes it.
      if (patch.textBackground !== undefined) overrides.textBackground = patch.textBackground
      put(overrides, 'textFollowsLine', patch.textFollowsLine)
      put(overrides, 'countSymbol', patch.countSymbol)
      put(overrides, 'countSizeMm', patch.countSizeMm)
      if (patch.quantities) {
        const quantities = { ...overrides.quantities }
        const onFields = isTakeoffKind(markup.kind)
        for (const key of MEASUREMENT_QUANTITY_FIELDS) {
          const value = patch.quantities[key]
          if (!onFields || key === 'slopeRad' || key === 'perimeterFrom') {
            put(quantities, key, value)
            continue
          }
          // takeoff-fields.md F5 level 2: an object's own size is its value of the fixed field by
          // hand (`fields`), the field made in the list when missing.
          if (value === undefined) continue
          delete quantities[key]
          const values = { ...markup.fields }
          if (value === null) {
            delete values[fixedFieldId(candidate.records.fields, key) ?? FIXED_INPUT_IDS[key]]
          } else values[fixedFieldOf(candidate.records, key).id] = value as number
          if (Object.keys(values).length) markup.fields = values
          else delete markup.fields
        }
        put(overrides, 'quantities', Object.keys(quantities).length ? quantities : null)
      }
      applyLengthFormatPatch(overrides, patch.length)
      // The own label and, on a dimension, its stale reference.
      if (patch.label !== undefined) writeMeasurementLabel(candidate, markup, patch.label)
      materializeMeasurement(candidate, markup)
      if (JSON.stringify(markup) !== before) markup.modifiedAt = now
      // An own size is the markup's `fields` (above); match properties comes this way too.
      renormalizeLinearSegments(candidate, markup)
    }
  }
}

/** Every chain field, for Reset to type of all of them. */
const ALL_FIELDS: readonly PdfMeasurementField[] = [
  'subject',
  ...MEASUREMENT_STYLE_FIELDS.map((key) => `style.${key}` as const),
  'lineEnds',
  'endMarkSizeMm',
  'textSizePt',
  'textColor',
  'textBold',
  'textItalic',
  'textFamily',
  'textBackground',
  'labelText',
  ...MEASUREMENT_QUANTITY_FIELDS.map((key) => `quantities.${key}` as const),
  'countSymbol',
  'countSizeMm',
  ...MEASUREMENT_LENGTH_FIELDS.map((key) => `length.${key}` as const),
  'justification',
]

/** Removes the own value `field` of `markup` (in place). */
function clearOwnValue(
  markup: PdfMeasurementMarkup,
  field: PdfMeasurementField,
  fields?: PdfSizeSetup['fields'],
): void {
  const overrides = markup.overrides as Record<string, unknown>
  const [group, key] = field.split('.') as [string, string | undefined]
  if (field === 'labelText') {
    delete markup.labelText
    delete markup.labelReference
  } else if (field === 'textColor') {
    // The color's own value is its color or Follow line (schema 56).
    delete overrides.textColor
    delete overrides.textFollowsLine
  } else if (!key) delete overrides[group]
  else {
    const fixed = group === 'quantities' ? (key as FixedInputKey) : undefined
    const fixedId = fixed && (fixedFieldId(fields, fixed) ?? FIXED_INPUT_IDS[fixed])
    if (fixedId && markup.fields?.[fixedId] !== undefined) {
      const { [fixedId]: _own, ...kept } = markup.fields
      if (Object.keys(kept).length) markup.fields = kept
      else delete markup.fields
    }
    const values = overrides[group] as Record<string, unknown> | undefined
    if (!values) return
    delete values[key]
    if (!Object.keys(values).length) delete overrides[group]
  }
}

/**
 * Reset to type: the measurements' `fields` (every own value for `'all'`) follow their type again,
 * subject and style in force rewritten in the same step.
 */
export function resetMeasurementsToTypeMutation(
  ids: readonly string[],
  fields: readonly PdfMeasurementField[] | 'all',
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const markups = measurementsById(candidate, ids)
    refuseLocked(markups)
    const now = markupCommandTime(options)
    for (const markup of markups) {
      const before = JSON.stringify(markup)
      // The justification resets as J6 changes it: the band stays, the path moves (B16: a mixed
      // band's path stays and its segments' own values go).
      for (const field of fields === 'all' ? ALL_FIELDS : fields)
        if (field === 'justification') rejustify(candidate, markup, null)
        else clearOwnValue(markup, field, candidate.records.fields)
      materializeMeasurement(candidate, markup)
      if (JSON.stringify(markup) !== before) markup.modifiedAt = now
    }
  }
}

// ── Update type from selection ────────────────────────────────

/**
 * The own values of `markup` as `[field, value]` pairs in the type's terms: the value in force of
 * every field it sets itself (a label color's Follow line as `textFollowsLine`).
 */
function ownTypeValues(
  candidate: PdfDocument,
  markup: PdfMeasurementMarkup,
): [PdfMeasurementField | 'textFollowsLine', unknown][] {
  const settings = resolveMeasurementSettings(candidate, markup)
  const own = markup.overrides
  const values: [PdfMeasurementField | 'textFollowsLine', unknown][] = []
  for (const field of settings.overridden) {
    const [group, key] = field.split('.') as [string, string | undefined]
    if (field === 'textColor') {
      if (own.textColor !== undefined) values.push(['textColor', own.textColor])
      if (own.textFollowsLine !== undefined) values.push(['textFollowsLine', own.textFollowsLine])
    } else if (group === 'style')
      values.push([field, settings.style[key as PdfMeasurementStyleField] ?? null])
    else if (group === 'quantities')
      values.push([field, settings.quantities[key as PdfMeasurementQuantity] ?? null])
    else if (group === 'length')
      values.push([field, settings.length[key as keyof LengthFormatOverrides] ?? null])
    else values.push([field, (settings as unknown as Record<string, unknown>)[field]])
  }
  return values
}

/** The type patch that sets `values` (from `ownTypeValues`). */
function typePatchOf(
  values: ReadonlyMap<PdfMeasurementField | 'textFollowsLine', unknown>,
): PdfMeasurementValuesPatch {
  const patch: Record<string, unknown> = {}
  for (const [field, value] of values) {
    const [group, key] = field.split('.') as [string, string | undefined]
    if (key) {
      const part = (patch[group] ??= {}) as Record<string, unknown>
      part[key] = value
    } else patch[field === 'labelText' ? 'label' : field] = value
  }
  return patch as PdfMeasurementValuesPatch
}

/** The one type of the measurements `ids`, and their own values merged; refuses a conflict. */
function selectionOwnValues(
  candidate: PdfDocument,
  ids: readonly string[],
): {
  markups: PdfMeasurementMarkup[]
  type: PdfMeasurementType
  values: Map<PdfMeasurementField | 'textFollowsLine', unknown>
} {
  const markups = measurementsById(candidate, ids)
  refuseLocked(markups)
  const types = new Set(markups.map((markup) => measurementTypeOf(candidate, markup).id))
  if (types.size !== 1) refuse('Select measurements of one type to update it.')
  const type = typeById(candidate, [...types][0])
  const values = new Map<PdfMeasurementField | 'textFollowsLine', unknown>()
  for (const markup of markups)
    for (const [field, value] of ownTypeValues(candidate, markup)) {
      if (values.has(field) && JSON.stringify(values.get(field)) !== JSON.stringify(value))
        refuse('The selected measurements set different values of their own.')
      values.set(field, value)
    }
  if (!values.size) refuse('The selection has no values of its own.')
  return { markups, type, values }
}

/** The fields Reset to type clears once `values` are the type's. */
const resetFieldsOf = (
  values: ReadonlyMap<PdfMeasurementField | 'textFollowsLine', unknown>,
): PdfMeasurementField[] =>
  [...values.keys()].map((field) => (field === 'textFollowsLine' ? 'textColor' : field))

/**
 * Update type to match: the own values of the measurements `ids` (of one type, agreeing where
 * several set a value) become their type's, and they follow it again. The type's other followers
 * take the new values where they do not set their own.
 */
export function updateMeasurementTypeFromSelectionMutation(
  ids: readonly string[],
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const { type, values } = selectionOwnValues(candidate, ids)
    editMeasurementTypeMutation(type.id, typePatchOf(values), options)(candidate, base)
    resetMeasurementsToTypeMutation(ids, resetFieldsOf(values), options)(candidate, base)
  }
}

/**
 * Save as new type: a copy of the measurements' one type ("<name> 2") with their own values, which
 * they then follow with none of their own.
 */
export function makeMeasurementTypeFromSelectionMutation(
  ids: readonly string[],
  options?: AddedOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const { type, values } = selectionOwnValues(candidate, ids)
    let copyId = ''
    duplicateMeasurementTypeMutation(type.id, undefined, {
      ...options,
      onAdded: (id) => (copyId = id),
    })(candidate, base)
    setMeasurementsTypeMutation(ids, copyId, options)(candidate, base)
    editMeasurementTypeMutation(copyId, typePatchOf(values), options)(candidate, base)
    resetMeasurementsToTypeMutation(ids, resetFieldsOf(values), options)(candidate, base)
    options?.onAdded?.(copyId)
  }
}

/** How many measurements of type `typeId` outside `ids` an update of it reaches. */
export function otherMeasurementTypeFollowers(
  document: Pick<PdfDocument, 'records'>,
  typeId: string,
  ids: readonly string[],
): number {
  const selected = new Set(ids)
  return measurementTypeFollowers(document, typeId).filter((markup) => !selected.has(markup.id))
    .length
}

// ── Justification of placed bands ────────────────────────────────────────────────

export const JUSTIFICATION_NOT_BAND_MESSAGE =
  'Justification applies only to Linear measurements whose condition draws a band.'

/** Whether `markup` is a Linear whose type draws a band (its Justification can change). */
export function isBandMeasurement(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
): markup is PdfMeasurementMarkup {
  return (
    markup.kind === 'measure-polylength' &&
    !!bandSpecOf(measurementTypeOf(document, markup as PdfMeasurementMarkup))
  )
}

/**
 * Sets (`null`: clears) the own justification of `markup` for every segment: the values saved on
 * its vertices go. A band of one justification stays where it is and its path moves to the line
 * that justification puts on the path (J6); a band whose segments differ keeps its path and the
 * band moves. The band is the one drawn now, in real units at the markup's scale; without a scale
 * no band is drawn and only the values change. Quantities, measured on the centerline (J2), do not
 * change with the path.
 */
function rejustify(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMeasurementMarkup,
  justification: PdfBandJustification | null,
): void {
  if (markup.kind !== 'measure-polylength') {
    delete markup.overrides.justification
    return
  }
  const type = measurementTypeOf(document, markup)
  const ratio = measurementScale(document, markup)?.ratio ?? null
  const points = markup.geometry.points
  const band = scaledBand(points, type, ratio, markup.overrides)
  put(markup.overrides, 'justification', justification)
  const next = bandSpecOf(type, markup.overrides)
  if (band && next && !band.mixed && next.justification !== band.justification) {
    // The moved path keeps each segment's edge tags and field values, point for point.
    const line = bandLineOf(band, next.justification)
    markup.geometry = {
      ...markup.geometry,
      points:
        line.length === points.length
          ? line.map((vertex, index) => withEdgeValues(vertex, edgeValuesOf(points[index])))
          : line,
    }
  } else if (hasSegmentJustifications(points))
    markup.geometry = { ...markup.geometry, points: withoutSegmentJustifications(points) }
}

/**
 * Justification of placed Linear bands (J6): each measurement takes `justification` as its own
 * value (`null`: follows its condition again) for all of its segments and its path moves to that
 * line of its band, every one by its own band; a band of mixed justifications keeps its path
 * (B16). One step; refused when one of them does not draw a band.
 */
export function setMeasurementsJustificationMutation(
  ids: readonly string[],
  justification: PdfBandJustification | null,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const markups = measurementsById(candidate, ids)
    refuseLocked(markups)
    if (!markups.every((markup) => isBandMeasurement(candidate, markup)))
      refuse(JUSTIFICATION_NOT_BAND_MESSAGE)
    const now = markupCommandTime(options)
    for (const markup of markups) {
      const before = JSON.stringify(markup)
      rejustify(candidate, markup, justification)
      materializeMeasurement(candidate, markup)
      if (JSON.stringify(markup) !== before) markup.modifiedAt = now
    }
  }
}

export const setPdfMeasurementsJustification = (
  history: PdfHistory,
  ids: readonly string[],
  justification: PdfBandJustification | null,
  options?: MarkupCommandOptions,
): PdfCommandResult =>
  runPdfCommand(history, setMeasurementsJustificationMutation(ids, justification, options))

// ── On a history ─────────────────────────────────────────────────────────────────────────────

/** Adds a type; returns its id when committed. */
export const addPdfMeasurementType = (
  history: PdfHistory,
  kind: PdfMeasurementKind,
  name: string,
  options?: MarkupCommandOptions,
): { result: PdfCommandResult; typeId: string | null } =>
  withAdded(history, (onAdded) => addMeasurementTypeMutation(kind, name, { ...options, onAdded }))

/** Duplicates a type; returns the copy's id when committed. */
export const duplicatePdfMeasurementType = (
  history: PdfHistory,
  id: string,
  name?: string,
  options?: MarkupCommandOptions,
): { result: PdfCommandResult; typeId: string | null } =>
  withAdded(history, (onAdded) =>
    duplicateMeasurementTypeMutation(id, name, { ...options, onAdded }),
  )

export const renamePdfMeasurementType = (
  history: PdfHistory,
  id: string,
  name: string,
): PdfCommandResult => runPdfCommand(history, renameMeasurementTypeMutation(id, name))

export const editPdfMeasurementType = (
  history: PdfHistory,
  id: string,
  patch: PdfMeasurementValuesPatch,
  options?: MarkupCommandOptions,
): PdfCommandResult => runPdfCommand(history, editMeasurementTypeMutation(id, patch, options))

export const deletePdfMeasurementType = (history: PdfHistory, id: string): PdfCommandResult =>
  runPdfCommand(history, deleteMeasurementTypeMutation(id))

export const resetPdfMeasurementsToType = (
  history: PdfHistory,
  ids: readonly string[],
  fields: readonly PdfMeasurementField[] | 'all',
  options?: MarkupCommandOptions,
): PdfCommandResult => runPdfCommand(history, resetMeasurementsToTypeMutation(ids, fields, options))

// ── Measurements moved between documents (paste of markups or pages) ─────────────────────────

/** The types of `document` the measurements among `markups` use (for a clipboard). */
export function usedMeasurementTypes(
  document: Pick<PdfDocument, 'records'>,
  markups: readonly PdfMarkup[],
): PdfMeasurementType[] {
  const used = new Set(markups.filter(isMeasurementMarkup).map((markup) => markup.typeId))
  return structuredClone(document.records.measurementTypes.filter((type) => used.has(type.id)))
}

/**
 * Makes the types of the measurements among `markups` (copies about to be added to `candidate`)
 * known to it, in place, inside the same mutation. A type the candidate has (same id) is kept as the
 * candidate has it. Otherwise the copied type (`carried`) is used: a type of the candidate with the
 * same kind and name takes the measurement (the target's types win, as Revit pastes), else the
 * copied type is added with its id. A type that was not carried falls to the kind's Default. A
 * measurement that changes type gets the subject and style of its new chain (its own values stay).
 */
export function adoptMeasurementTypes(
  candidate: PdfDocument,
  markups: readonly PdfMarkup[],
  carried: readonly PdfMeasurementType[] = [],
): void {
  const types = candidate.records.measurementTypes
  const mapped = new Map<string, string>()
  const target = (markup: PdfMeasurementMarkup): string => {
    const known = mapped.get(markup.typeId)
    if (known) return known
    let id = markup.typeId
    if (!types.some((type) => type.id === id)) {
      const copy = carried.find((type) => type.id === id && type.kind === markup.kind)
      const lower = copy?.name.trim().toLowerCase()
      const same =
        copy &&
        types.find((type) => type.kind === copy.kind && type.name.trim().toLowerCase() === lower)
      if (same) id = same.id
      else if (copy) types.push(structuredClone(copy))
      else id = fallbackMeasurementTypeId(types, markup.kind)
    }
    mapped.set(markup.typeId, id)
    return id
  }
  for (const markup of markups) {
    if (!isMeasurementMarkup(markup)) continue
    const id = target(markup)
    if (id === markup.typeId) continue
    markup.typeId = id
    materializeMeasurement(candidate, markup)
  }
}
