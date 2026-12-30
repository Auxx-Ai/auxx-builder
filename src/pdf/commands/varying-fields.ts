/**
 * Varying fields, folds and Fill the opening, each one undo step. The saved shape is
 * `PdfMeasureVertex.varying`, `PdfMeasureAreaGeometry.varyingFieldIds` and `folds`; loop edits
 * carry them on the points. Bodies are the first cut; `VF-1`, `VF-2` and `VF-3` own them (refusals
 * such as a varying neighbour, VF30).
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { Point2 } from '../../geometry/vec2'
import { ARROW_LEAST_RUN_MM, ARROW_TEXTS } from '../measure/varying-arrow'
import { withoutVaryingArrow, withVaryingArrow } from '../measure/varying-arrow-edits'
import { foldProblem } from '../measure/varying-folds'
import { fieldMayVaryOn } from '../measure/varying-read'
import { varyingNeedsFold } from '../measure/varying-surface-input'
import { fieldValue } from '../takeoff/field-values'
import type { PdfDocument } from '../model/document'
import type {
  PdfFoldLine,
  PdfMeasureAreaGeometry,
  PdfVaryingArrow,
  PdfVaryingValue,
} from '../model/measurement'
import { createMeasurementMarkup } from '../model/factory'
import { holeLoopIndexes } from '../model/hole-fields'
import {
  addMarkupsMutation,
  type MarkupCommandOptions,
  markupById,
  markupCommandId,
  markupCommandTime,
  refuse,
  refuseLocked,
  setMarkupGeometriesMutation,
} from './markups'

export const VARYING_TEXTS = Object.freeze({
  notArea: 'Only an area’s fields vary.',
  notLength: 'Only a length field varies.',
  notSetUp: (name: string) =>
    `${name} is not set up to vary. Turn on Can vary across an object for it in the Fields dialog.`,
  noPoint: 'That point is not on this area.',
  negative: 'A value can’t be below 0.',
  neighbourGone: 'That object is not in this document.',
  neighbourSelf: 'Pick another object for this value.',
  neighbourVarying: 'That object’s value varies. Type a value here.',
  neighbourNone: (name: string) => `That object has no ${name} to take.`,
  offPlane: (name: string) =>
    `Those points of ${name} are not on one plane. Add a fold, or give them values on one plane.`,
  arrowHolds: (name: string) =>
    `A slope arrow sets ${name} on this object. Change its values, or remove it to set points.`,
  noArrow: 'This field has no slope arrow.',
  notAreaHole: 'Only an area’s holes can be filled.',
  notHole: 'Select one hole of the area first.',
  notAreaCondition: 'Pick an area condition to fill the opening with.',
})

/** The refusal for a neighbour's value (VF30), or the number to link to. */
export function neighbourValue(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markupId: string,
  neighbourId: string,
  fieldId: string,
): number | { refusal: string } {
  const neighbour = document.records.markups.find((markup) => markup.id === neighbourId)
  if (!neighbour) return { refusal: VARYING_TEXTS.neighbourGone }
  if (neighbourId === markupId) return { refusal: VARYING_TEXTS.neighbourSelf }
  const resolved = fieldValue(document, neighbour, fieldId)
  if (resolved.varying) return { refusal: VARYING_TEXTS.neighbourVarying }
  const name = document.records.fields?.find((field) => field.id === fieldId)?.name ?? fieldId
  return typeof resolved.value === 'number'
    ? resolved.value
    : { refusal: VARYING_TEXTS.neighbourNone(name) }
}

/** A point of one area's loops. */
export interface PdfVaryingPoint {
  loop: number
  index: number
}

function areaEdit(
  markupId: string,
  options: MarkupCommandOptions | undefined,
  next: (geometry: PdfMeasureAreaGeometry, candidate: PdfDocument) => PdfMeasureAreaGeometry,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markup = markupById(candidate, markupId)
    if (markup.kind !== 'measure-area') refuse(VARYING_TEXTS.notArea)
    refuseLocked([markup])
    setMarkupGeometriesMutation(
      [{ id: markup.id, geometry: next(markup.geometry, candidate) }],
      options,
    )(candidate, base)
  }
}

/**
 * Sets `fieldId` to Varies on an area and gives `points` a value (an edge is its two points); `null`
 * unsets them. With no points it only turns Varies on (VF28's state after a fill).
 */
export function setVaryingValueMutation(
  target: { markupId: string; fieldId: string; points: readonly PdfVaryingPoint[] },
  value: PdfVaryingValue | null,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  const { fieldId, points } = target
  return areaEdit(target.markupId, options, (geometry, candidate) => {
    const field = candidate.records.fields?.find((entry) => entry.id === fieldId)
    if (field?.kind !== 'length') refuse(VARYING_TEXTS.notLength)
    if (!fieldMayVaryOn(candidate.records.fields, geometry, field))
      refuse(VARYING_TEXTS.notSetUp(field.name))
    const number = typeof value === 'object' && value ? value.valueMm : value
    if (number !== null && !(number >= 0)) refuse(VARYING_TEXTS.negative)
    if (points.some((point) => !geometry.loops[point.loop]?.[point.index]))
      refuse(VARYING_TEXTS.noPoint)
    if (points.length && geometry.varyingArrows?.[fieldId])
      refuse(VARYING_TEXTS.arrowHolds(field.name))
    return {
      ...geometry,
      varyingFieldIds: geometry.varyingFieldIds?.includes(fieldId)
        ? geometry.varyingFieldIds
        : [...(geometry.varyingFieldIds ?? []), fieldId],
      loops: geometry.loops.map((loop, at) =>
        loop.map((vertex, index) => {
          if (!points.some((point) => point.loop === at && point.index === index)) return vertex
          const { [fieldId]: _, ...others } = vertex.varying ?? {}
          const varying = value === null ? others : { ...others, [fieldId]: value }
          const { varying: _old, ...rest } = vertex
          return Object.keys(varying).length ? { ...rest, varying } : rest
        }),
      ),
    }
  })
}

/**
 * `points` of `fieldId` take neighbour `neighbourId`'s constant value, linked so they follow it (VF10);
 * a neighbour whose value varies is refused, and the badge asks for a typed value (VF30).
 */
export function linkVaryingValueMutation(
  target: {
    markupId: string
    fieldId: string
    points: readonly PdfVaryingPoint[]
    neighbourId: string
  },
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const value = neighbourValue(candidate, target.markupId, target.neighbourId, target.fieldId)
    if (typeof value !== 'number') refuse(value.refusal)
    setVaryingValueMutation(
      target,
      { markupId: target.neighbourId, valueMm: value },
      options,
    )(candidate, base)
  }
}

/**
 * Agent `set_varying_field` (VF4): as `setVaryingValueMutation`, each value of `values` on its point,
 * refusing points left off one plane with no fold: the app never picks where a surface folds.
 */
export function setVaryingValuesMutation(
  target: {
    markupId: string
    fieldId: string
    values: readonly (PdfVaryingPoint & { value: PdfVaryingValue | null })[]
  },
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const { markupId, fieldId } = target
    if (!target.values.length)
      setVaryingValueMutation({ markupId, fieldId, points: [] }, null, options)(candidate, base)
    for (const { value, loop, index } of target.values)
      setVaryingValueMutation(
        { markupId, fieldId, points: [{ loop, index }] },
        value,
        options,
      )(candidate, base)
    const markup = markupById(candidate, markupId)
    if (markup.kind === 'measure-area' && varyingNeedsFold(markup.geometry, fieldId)) {
      const name = candidate.records.fields?.find((field) => field.id === fieldId)?.name ?? fieldId
      refuse(VARYING_TEXTS.offPlane(name))
    }
  }
}

/**
 * A slope arrow drawn on `fieldId` (VF32), one undo step, with what Edit sketch's Finish does:
 * `withVaryingArrow`. Values and a slope come from `values`; without them a later arrow keeps those it
 * replaces, and a first one is blank and flagged until they are given (VF29).
 */
export function setVaryingArrowMutation(
  target: {
    markupId: string
    fieldId: string
    tail: Point2
    head: Point2
    values?: Omit<PdfVaryingArrow, 'tail' | 'head'>
  },
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  const { fieldId, tail, head } = target
  return areaEdit(target.markupId, options, (geometry, candidate) => {
    const field = candidate.records.fields?.find((entry) => entry.id === fieldId)
    if (field?.kind !== 'length') refuse(VARYING_TEXTS.notLength)
    if (!fieldMayVaryOn(candidate.records.fields, geometry, field))
      refuse(VARYING_TEXTS.notSetUp(field.name))
    if (Math.hypot(head.x - tail.x, head.y - tail.y) < ARROW_LEAST_RUN_MM)
      refuse(ARROW_TEXTS.tooShort)
    const values = target.values ?? geometry.varyingArrows?.[fieldId]
    const {
      tail: _tail,
      head: _head,
      ...kept
    } = (values ?? {
      specify: 'values',
    }) as PdfVaryingArrow
    return withVaryingArrow(geometry, fieldId, { ...kept, tail, head }).geometry
  })
}

/** Removes `fieldId`'s slope arrow, writing its calculated values onto the points (`withoutVaryingArrow`). */
export function removeVaryingArrowMutation(
  target: { markupId: string; fieldId: string },
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return areaEdit(target.markupId, options, (geometry) => {
    if (!geometry.varyingArrows?.[target.fieldId]) refuse(VARYING_TEXTS.noArrow)
    return withoutVaryingArrow(geometry, target.fieldId)
  })
}

/** Back to Constant: `fieldId` no longer varies and its point values and arrow go (the folds stay). */
export function clearVaryingMutation(
  target: { markupId: string; fieldId: string },
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  const { fieldId } = target
  return areaEdit(target.markupId, options, ({ varyingFieldIds, varyingArrows, ...geometry }) => {
    const left = (varyingFieldIds ?? []).filter((id) => id !== fieldId)
    const { [fieldId]: _arrow, ...arrows } = varyingArrows ?? {}
    return {
      ...geometry,
      ...(left.length ? { varyingFieldIds: left } : {}),
      ...(Object.keys(arrows).length ? { varyingArrows: arrows } : {}),
      loops: geometry.loops.map((loop) =>
        loop.map((vertex) => {
          const { [fieldId]: _, ...others } = vertex.varying ?? {}
          const { varying: _old, ...rest } = vertex
          return Object.keys(others).length ? { ...rest, varying: others } : rest
        }),
      ),
    }
  })
}

/**
 * An area's fold lines as a whole (VF4): an empty list removes them. A fold that is not between two
 * points of the outline, leaves the area or crosses another is refused (`foldProblem`).
 */
export function setFoldMutation(
  target: { markupId: string; folds: readonly PdfFoldLine[] },
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return areaEdit(target.markupId, options, ({ folds: _, ...geometry }) => {
    target.folds.forEach((fold, index) => {
      const problem = foldProblem(geometry.loops, fold, target.folds.slice(0, index))
      if (problem) refuse(problem)
    })
    return target.folds.length ? { ...geometry, folds: [...target.folds] } : geometry
  })
}

/**
 * Fill the opening (VF31): a new area of condition `typeId` with hole `loop`'s outline, one undo step.
 * No link is kept (VF8), so editing either leaves the other as it is; the outline's edge tags and
 * values stay on the hole's area.
 */
export function fillOpeningMutation(
  target: { markupId: string; loop: number; typeId: string; author?: string },
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markup = markupById(candidate, target.markupId)
    if (markup.kind !== 'measure-area') refuse(VARYING_TEXTS.notAreaHole)
    if (!holeLoopIndexes(markup.geometry.loops).includes(target.loop)) refuse(VARYING_TEXTS.notHole)
    const type = candidate.records.measurementTypes.find((entry) => entry.id === target.typeId)
    if (type?.kind !== 'measure-area') refuse(VARYING_TEXTS.notAreaCondition)
    const outline = markup.geometry.loops[target.loop].map(({ x, y, bulge }) =>
      bulge === undefined ? { x, y } : { x, y, bulge },
    )
    const area = createMeasurementMarkup(
      candidate,
      {
        kind: 'measure-area',
        pageId: markup.pageId,
        typeId: type.id,
        author: target.author ?? markup.author,
        at: markupCommandTime(options),
        geometry: { loops: [outline] },
      },
      () => markupCommandId(options),
    )
    addMarkupsMutation([area], options)(candidate, base)
  }
}
