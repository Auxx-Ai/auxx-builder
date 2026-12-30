/**
 * What the funnel does for varying fields: a new area starts on the Varies its condition or family
 * names, and a point value linked to a neighbour follows it. A neighbour that is gone, or no longer
 * has one constant value, leaves the last value as a plain number.
 */
import { measurementScale } from '../measure/scale'
import { folderChain } from '../model/condition-family'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasureVertex, PdfVaryingArrow, PdfVaryingValue } from '../model/measurement'
import { fieldCanVary } from '../../project-records/fixed-fields'
import { fieldValue } from '../takeoff/field-values'

/**
 * VF28: a new area takes its condition's and family's `fieldVaryingDefaults`, of the fields set up to
 * vary (VF1). No hand value kept.
 */
export function stampVaryingDefaults(document: PdfDocument, markup: PdfMarkup): void {
  if (markup.kind !== 'measure-area' || markup.geometry.varyingFieldIds?.length) return
  const type = document.records.measurementTypes.find((entry) => entry.id === markup.typeId)
  if (!type) return
  const ids = new Set(type.fieldVaryingDefaults ?? [])
  for (const folder of folderChain(document.records.takeoffFolders, type.folderId))
    for (const id of folder.family?.fieldVaryingDefaults ?? []) ids.add(id)
  const fields = document.records.fields
  const stamped = [...ids].filter((id) => {
    const field = fields?.find((entry) => entry.id === id)
    return markup.fields?.[id] === undefined && !!field && fieldCanVary(fields, field)
  })
  if (stamped.length) markup.geometry = { ...markup.geometry, varyingFieldIds: stamped }
}

/** A saved value in step with what it is linked to, or the same value when it is in step. */
function followed(
  candidate: PdfDocument,
  fieldId: string,
  value: PdfVaryingValue,
): PdfVaryingValue {
  if (typeof value !== 'object') return value
  const neighbour = candidate.records.markups.find((each) => each.id === value.markupId)
  const read = neighbour ? fieldValue(candidate, neighbour, fieldId) : null
  if (!read || read.varying || typeof read.value !== 'number') return value.valueMm
  return read.value === value.valueMm ? value : { markupId: value.markupId, valueMm: read.value }
}

/**
 * A slope arrow in step: its linked ends follow, and a slope reads the object's scale as it is now
 * (`PdfVaryingArrow.runRatio`), gone with the scale. The same object when nothing changed.
 */
function followedArrow(
  candidate: PdfDocument,
  markup: Extract<PdfMarkup, { kind: 'measure-area' }>,
  fieldId: string,
  arrow: PdfVaryingArrow,
): PdfVaryingArrow {
  const tailValue =
    arrow.tailValue === undefined ? undefined : followed(candidate, fieldId, arrow.tailValue)
  const headValue =
    arrow.headValue === undefined ? undefined : followed(candidate, fieldId, arrow.headValue)
  const runRatio =
    arrow.specify === 'slope' ? measurementScale(candidate, markup)?.ratio : undefined
  if (tailValue === arrow.tailValue && headValue === arrow.headValue && runRatio === arrow.runRatio)
    return arrow
  const { tailValue: _tail, headValue: _head, runRatio: _ratio, ...rest } = arrow
  return {
    ...rest,
    ...(tailValue !== undefined ? { tailValue } : {}),
    ...(headValue !== undefined ? { headValue } : {}),
    ...(runRatio ? { runRatio } : {}),
  }
}

/** The funnel's follow-up: every linked value, and every slope arrow's scale, in step. */
export function reconcileVaryingLinks(candidate: PdfDocument): void {
  for (const markup of candidate.records.markups) {
    if (markup.kind !== 'measure-area' || !markup.geometry.varyingFieldIds?.length) continue
    if (markup.geometry.varyingArrows) {
      const before = markup.geometry.varyingArrows
      const entries = Object.entries(before).map(
        ([fieldId, arrow]) => [fieldId, followedArrow(candidate, markup, fieldId, arrow)] as const,
      )
      if (entries.some(([fieldId, arrow]) => arrow !== before[fieldId]))
        markup.geometry = { ...markup.geometry, varyingArrows: Object.fromEntries(entries) }
    }
    let changed = false
    const loops = markup.geometry.loops.map((loop) =>
      loop.map((vertex): PdfMeasureVertex => {
        if (!vertex.varying) return vertex
        const varying = Object.fromEntries(
          Object.entries(vertex.varying).map(([fieldId, value]) => {
            const next = followed(candidate, fieldId, value)
            if (next !== value) changed = true
            return [fieldId, next]
          }),
        )
        return { ...vertex, varying }
      }),
    )
    if (changed) markup.geometry = { ...markup.geometry, loops }
  }
}
