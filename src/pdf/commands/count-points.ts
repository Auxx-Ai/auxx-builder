/**
 * Per-point values of a count: the Inspector's Mark and Rotation of the selected points of one
 * count, written as one undo step. And the items' own values: Height and any input on some items of
 * a count, kept as item groups in its geometry.
 */
import type { Point2 } from '../../geometry/vec2'
import { FIXED_INPUT_IDS } from '../../project-records/fixed-fields'
import type { HistoryMutation } from '../../shell/history/document-history'
import { resolveMeasurementSettings } from '../measure/chain'
import { countFootprintOf } from '../measure/count-footprint'
import {
  countGeometry,
  countGeometryWithItemsReset,
  countGeometryWithItemValues,
  countGeometryWithValues,
  countPointValues,
  normalizeCountRotation,
  type PdfCountItemOwnValues,
  type PdfCountPointPatch,
} from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasureCountGeometry } from '../model/measurement'
import {
  conditionInputRefusal,
  isSizedCountType,
  type PdfConditionInputValue,
} from '../model/measurement-type'
import { fieldValue } from '../takeoff/field-values'
import { conditionOfMarkup, fieldAsInput, markupFieldOf, markupFieldsOf } from '../takeoff/inputs'
import { inputMissingMessage } from './inputs'
import {
  type MarkupCommandOptions,
  markupById,
  markupCommandId,
  refuse,
  refuseLocked,
  setMarkupGeometriesMutation,
} from './markups'

/** Selected points of one count, by index. */
export interface PdfCountPointTarget {
  markupId: string
  indexes: readonly number[]
}

type CountMarkup = Extract<PdfMarkup, { kind: 'measure-count' }>

/** The longest mark a count point takes, characters. */
export const COUNT_MARK_MAX_LENGTH = 64

/**
 * Writes a Mark and/or Rotation on the selected points of one count as one undo step (the
 * Inspector's count point rows, SC7). Marks are trimmed; a rotation is normalized into [0, 2π).
 * Refuses a locked count, another kind, a non-finite rotation and an over-long mark.
 */
export function setCountPointValuesMutation(
  selection: PdfCountPointTarget,
  patch: PdfCountPointPatch,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markup = markupById(candidate, selection.markupId)
    if (markup.kind !== 'measure-count') refuse('Only a count’s points have marks and rotations.')
    refuseLocked([markup])
    const clean: PdfCountPointPatch = {}
    if (patch.rotationRad !== undefined) {
      if (!Number.isFinite(patch.rotationRad)) refuse('The rotation is not a number.')
      clean.rotationRad = normalizeCountRotation(patch.rotationRad)
    }
    if (patch.mark !== undefined) {
      const mark = patch.mark.trim()
      if (mark.length > COUNT_MARK_MAX_LENGTH)
        refuse(`A mark has at most ${COUNT_MARK_MAX_LENGTH} characters.`)
      clean.mark = mark
    }
    const geometry: PdfMeasureCountGeometry = (markup as CountMarkup).geometry
    const next = countGeometryWithValues(geometry, selection.indexes, clean)
    if (JSON.stringify(next) === JSON.stringify(geometry)) return
    setMarkupGeometriesMutation([{ id: markup.id, geometry: next }], options)(candidate, base)
  }
}

/** Why a turn of `markup`'s points is refused (a Space tap on a selection), or null. */
export function countTurnRefusal(
  document: PdfDocument,
  markup: PdfMarkup | undefined,
): string | null {
  if (markup?.kind !== 'measure-count') return 'Select a count of a Rectangular condition.'
  const type = document.records.measurementTypes.find((t) => t.id === markup.typeId)
  return type && countFootprintOf(type)?.shape === 'rectangular'
    ? null
    : 'Only the points of a Rectangular count turn.'
}

/** The geometry with `chosen` (null: every point) turned by `turnRad`, each about its center. */
function turnedCountGeometry(
  geometry: PdfMeasureCountGeometry,
  chosen: ReadonlySet<number> | null,
  turnRad: number,
): PdfMeasureCountGeometry {
  const values = countPointValues(geometry)
  return countGeometry(geometry.points, {
    ...values,
    rotations: values.rotations.map((r, i) =>
      !chosen || chosen.has(i) ? normalizeCountRotation(r + turnRad) : r,
    ),
  })
}

/**
 * Turns the picked or hovered items of one Rectangular count by `turnRad` each, every item about
 * its own center (a Space tap, ±90°, as the builder's Space rotates a selected item). One undo
 * step. Never the whole count: no `indexes` turn nothing; Turn all is `turnWholeCountMutation`.
 */
export function turnCountPointsMutation(
  selection: PdfCountPointTarget,
  turnRad: number,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markup = markupById(candidate, selection.markupId)
    const refusal = countTurnRefusal(candidate, markup)
    if (refusal) refuse(refusal)
    refuseLocked([markup])
    if (!selection.indexes.length) return
    const geometry: PdfMeasureCountGeometry = (markup as CountMarkup).geometry
    const next = turnedCountGeometry(geometry, new Set(selection.indexes), turnRad)
    setMarkupGeometriesMutation([{ id: markup.id, geometry: next }], options)(candidate, base)
  }
}

/** Turn all (CI4): every item of one Rectangular count by `turnRad`. One undo step. */
export function turnWholeCountMutation(
  markupId: string,
  turnRad: number,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markup = markupById(candidate, markupId)
    const refusal = countTurnRefusal(candidate, markup)
    if (refusal) refuse(refusal)
    refuseLocked([markup])
    const geometry: PdfMeasureCountGeometry = (markup as CountMarkup).geometry
    const next = turnedCountGeometry(geometry, null, turnRad)
    setMarkupGeometriesMutation([{ id: markup.id, geometry: next }], options)(candidate, base)
  }
}

/** The geometry with the points `indexes` moved by `delta`, their other values kept. */
export function countPointsMoved(
  geometry: PdfMeasureCountGeometry,
  indexes: readonly number[],
  delta: Point2,
): PdfMeasureCountGeometry {
  const chosen = new Set(indexes)
  return countGeometry(
    geometry.points.map((p, i) => (chosen.has(i) ? { x: p.x + delta.x, y: p.y + delta.y } : p)),
    countPointValues(geometry),
  )
}

/** Moves the picked items of one count by `delta` (a drag in item mode, CI6). One undo step. */
export function moveCountPointsMutation(
  selection: PdfCountPointTarget,
  delta: Point2,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markup = markupById(candidate, selection.markupId)
    if (markup.kind !== 'measure-count') refuse('Only a count’s points move one by one.')
    refuseLocked([markup])
    if (!selection.indexes.length || (delta.x === 0 && delta.y === 0)) return
    const next = countPointsMoved((markup as CountMarkup).geometry, selection.indexes, delta)
    setMarkupGeometriesMutation([{ id: markup.id, geometry: next }], options)(candidate, base)
  }
}

/**
 * What to set on some items of a count: a value, or `null` to give the field back to the count's.
 * Absent: unchanged. An input is named as `setMarkupInputsMutation` names it, by field id or name.
 */
export interface PdfCountItemPatch {
  /** Millimetres above zero. A sized count's only: a Symbol count has no height. */
  heightMm?: number | null
  inputValues?: Readonly<Record<string, PdfConditionInputValue | null>>
  // (A choice on items is a field value: `setFieldValueMutation` with an `items` target, F17.)
}

export const COUNT_ITEM_NOT_COUNT_MESSAGE = 'Only the items of a count hold their own values.'
export const COUNT_ITEM_NOTHING_MESSAGE = 'Name a value to set.'
export const COUNT_ITEM_NO_HEIGHT_MESSAGE = 'A count with a symbol has no height.'
export const COUNT_ITEM_HEIGHT_MESSAGE = 'Height needs a length above zero.'
export const COUNT_ITEM_WASTE_MESSAGE = 'Waste stays on the count, not on its items.'

const HEIGHT_INPUT = FIXED_INPUT_IDS.heightMm

/** `record` without `key`. */
function withoutKey<T>(
  record: Readonly<Record<string, T>> | undefined,
  key: string,
): Record<string, T> {
  const { [key]: _, ...rest } = record ?? {}
  return rest
}

/**
 * The edit `patch` makes to a group's values on `markup`: every value is checked here, once, so a
 * refusal leaves nothing behind. A value equal to what the item would read without one is removed
 * from it, so an item never holds the count's value and follows it when it changes: the count's
 * own, else its condition's. An item's Height is its value of the fixed Height field (`fields`), as
 * the count's own is (`setMeasurementOverridesMutation`), so the chain reads it the same way.
 */
function countItemEdit(
  candidate: PdfDocument,
  markup: CountMarkup,
  patch: PdfCountItemPatch,
): (values: PdfCountItemOwnValues) => PdfCountItemOwnValues {
  const type = conditionOfMarkup(candidate, markup)
  const inputs: [string, PdfConditionInputValue | null][] = []
  let heightMm = patch.heightMm
  for (const [ref, value] of Object.entries(patch.inputValues ?? {})) {
    // takeoff-fields.md F2: an input is a project field reaching the count's family.
    const field = markupFieldOf(candidate, markup, ref)
    if (ref === HEIGHT_INPUT || field?.id === HEIGHT_INPUT) {
      if (value !== null && typeof value !== 'number') refuse(COUNT_ITEM_HEIGHT_MESSAGE)
      heightMm = value
      continue
    }
    if (!field)
      refuse(
        inputMissingMessage(
          type?.name ?? markup.typeId,
          ref,
          markupFieldsOf(candidate, markup).map((entry) => entry.name),
        ),
      )
    if (field.id === FIXED_INPUT_IDS.wastePercent) refuse(COUNT_ITEM_WASTE_MESSAGE)
    if (value !== null) {
      const refusal = conditionInputRefusal(fieldAsInput(field), value)
      if (refusal) refuse(refusal)
    }
    inputs.push([field.id, value])
  }
  if (heightMm != null) {
    if (!isSizedCountType(resolveMeasurementSettings(candidate, markup).type))
      refuse(COUNT_ITEM_NO_HEIGHT_MESSAGE)
    if (!Number.isFinite(heightMm) || heightMm <= 0) refuse(COUNT_ITEM_HEIGHT_MESSAGE)
  }
  const countHeight = resolveMeasurementSettings(candidate, markup).quantities.heightMm
  // What the count reads without its items: its own value, else its condition's (F5).
  const { itemGroupIds: _ids, itemGroups: _groups, ...ownGeometry } = markup.geometry
  const countOwn = { ...markup, geometry: ownGeometry } as CountMarkup
  const pages = candidate.pages ?? []
  const countInputs = new Map(
    inputs.map(([id]) => [
      id,
      fieldValue({ records: candidate.records, pages }, countOwn, id).value,
    ]),
  )
  return (values) => {
    const next: PdfCountItemOwnValues = structuredClone(values)
    if (heightMm !== undefined) {
      // takeoff-fields.md F17: an item's Height is its value of the fixed Height field, as the
      // count's own is; what a group saved before in `quantities` goes.
      delete next.quantities
      next.fields = withoutKey(next.fields, HEIGHT_INPUT)
      if (heightMm !== null && heightMm !== countHeight) next.fields[HEIGHT_INPUT] = heightMm
    }
    for (const [id, value] of inputs) {
      next.fields = withoutKey(next.fields, id)
      if (value !== null && value !== countInputs.get(id)) next.fields[id] = value
    }
    if (next.fields && !Object.keys(next.fields).length) delete next.fields
    return next
  }
}

/** The count of `selection`, refused when it is another kind or locked. */
function editableCount(candidate: PdfDocument, selection: PdfCountPointTarget): CountMarkup {
  const markup = markupById(candidate, selection.markupId)
  if (markup.kind !== 'measure-count') refuse(COUNT_ITEM_NOT_COUNT_MESSAGE)
  refuseLocked([markup])
  return markup as CountMarkup
}

/**
 * Sets values on the picked items of one count as one undo step: every item of a group picked, the
 * group changes in place and its row stays; only some, they join a group of the same values, else a
 * new one. A value equal to the count's is removed from the item, and `null` does the same by hand.
 * Refuses another kind, a locked count, a Height on a Symbol count, an input the condition lacks or
 * its field cannot hold and a Waste (CI12). Unknown indexes are ignored. A choice on items is a
 * field value (`setFieldValueMutation`).
 */
export function setCountItemValuesMutation(
  selection: PdfCountPointTarget,
  patch: PdfCountItemPatch,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markup = editableCount(candidate, selection)
    const named = Object.keys(patch.inputValues ?? {}).length > 0
    if (patch.heightMm === undefined && !named) refuse(COUNT_ITEM_NOTHING_MESSAGE)
    const geometry = markup.geometry
    const next = countGeometryWithItemValues(
      geometry,
      selection.indexes,
      countItemEdit(candidate, markup, patch),
      () => markupCommandId(options),
    )
    if (JSON.stringify(next) === JSON.stringify(geometry)) return
    setMarkupGeometriesMutation([{ id: markup.id, geometry: next }], options)(candidate, base)
  }
}

/**
 * Reset values: the picked items go back to the count's own values as one undo step, a group left
 * with no item going with them. Refuses another kind and a locked count.
 */
export function resetCountItemValuesMutation(
  selection: PdfCountPointTarget,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markup = editableCount(candidate, selection)
    const next = countGeometryWithItemsReset(markup.geometry, selection.indexes)
    if (JSON.stringify(next) === JSON.stringify(markup.geometry)) return
    setMarkupGeometriesMutation([{ id: markup.id, geometry: next }], options)(candidate, base)
  }
}
