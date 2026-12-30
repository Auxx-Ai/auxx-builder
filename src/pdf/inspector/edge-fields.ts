/**
 * The Inspector's **Edges** section as data, for areas, perimeters and Linears, read from takeoff
 * fields: the edges' tags are the values of choice fields with several values in tags mode that
 * apply to edges, read by stream A's resolver with the edge as the part (`{ edge: { chain, segment
 * } }`).
 *
 * - **Edges selected** (one markup, its picked edges): one row per such field, with the values the
 *   edges carry (each on all of them or on some: Mixed), the field's choices to add, and the edges'
 *   total real length. The Fields rows of the edges (`field-rows.ts`, every field that applies to
 *   edges, numbers too) are what the Fields card and, after the merge, the Inspector draw.
 * - **No edge selected**: the selected markups' edge length per tag and the untagged length, read
 *   only.
 *
 * Lengths are real, in the first markup's scale format ("Not calibrated" without a scale).
 */
import { isFieldNames } from '../model/field'
import type { PdfDocument } from '../model/document'
import { hasTaggableEdges, type PdfEdgeRef, type PdfEdgeTagMarkup } from '../model/edge-tags'
import type { PdfField, PdfFieldPart } from '../model/field'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { formatMeasureLength, NOT_CALIBRATED } from '../measure/format'
import { measurementScale } from '../measure/scale'
import { choicesInContext, fieldContextOf, fieldsInContext } from '../takeoff/field-list'
import { fieldValue } from '../takeoff/field-values'
import { measuredEdges } from '../takeoff/edge-lengths'

/** A value the selected edges carry in one field. */
export interface PdfEdgeTagValueState {
  name: string
  color: string
  /** On every selected edge, or only on some (Mixed). */
  on: 'all' | 'some'
}

/** One tags field's row of the selected edges. */
export interface PdfEdgeTagRowState {
  /** The field (id and name), where a category set was. */
  set: { id: string; name: string }
  /** The values on the edges, in the field's choice order. */
  values: PdfEdgeTagValueState[]
  /** The field's choices offered here (what Add offers), with their swatches. */
  options: { value: string; label: string; color: string }[]
  /** The edges differ in this field. */
  mixed: boolean
}

/** One line of the read-only list: a value's length, the untagged length, the totals. */
export interface PdfEdgeLengthLine {
  /** The field's name, or null for the totals. */
  set: string | null
  label: string
  length: string
  color?: string
}

export type PdfEdgeFieldStates =
  | {
      mode: 'edges'
      markupId: string
      edges: PdfEdgeRef[]
      locked: boolean
      rows: PdfEdgeTagRowState[]
      /** The edges' total real length. */
      length: string
    }
  | {
      mode: 'summary'
      locked: boolean
      /** Whether any tags field applies to edges. */
      hasSets: boolean
      lines: PdfEdgeLengthLine[]
    }

const NO_COLOR = '#888888'

/** "1 edge", "3 edges". */
export const edgeCountLabel = (count: number): string =>
  `${count} ${count === 1 ? 'edge' : 'edges'}`

/** The field part of an edge (F10). */
export const edgePart = (edge: PdfEdgeRef): PdfFieldPart => ({
  edge: { chain: edge.loop, segment: edge.index },
})

const key = (name: string) => name.trim().toLowerCase()

/** The written real length `mm` in `markup`'s scale format, or "Not calibrated". */
function lengthText(document: PdfDocument, markup: PdfMarkup, mm: number | null): string {
  const scale = measurementScale(document, markup as PdfMeasurementMarkup)
  return scale && mm !== null ? formatMeasureLength(mm, scale.format) : NOT_CALIBRATED
}

/** The tags fields of `markups`' edges (F11 tags mode, applying to edges; U3), in list order. */
export function edgeTagFieldsOf(
  document: Pick<PdfDocument, 'records'>,
  markups: readonly PdfMarkup[],
): PdfField[] {
  if (!markups.length) return []
  const context = fieldContextOf(document, markups, 'edges')
  return fieldsInContext(document, context).filter(
    (field) => field.kind === 'choice' && field.several === 'tags',
  )
}

/** The names of `field` an edge holds, by the one order (F10, edge first). */
function edgeTagNames(
  document: PdfDocument,
  markup: PdfMarkup,
  field: PdfField,
  edge: PdfEdgeRef,
): string[] {
  const { value } = fieldValue(document, markup, field.id, edgePart(edge))
  return isFieldNames(value) ? value : typeof value === 'string' && value ? [value] : []
}

/** A choice's swatch color in `field`. */
const choiceColor = (field: PdfField, name: string): string =>
  field.choices?.find((choice) => key(choice.name) === key(name))?.color ?? NO_COLOR

/** The rows of the selected edges' tags in every tags field that applies to edges. */
export function edgeTagRows(
  document: PdfDocument,
  markup: PdfEdgeTagMarkup,
  edges: readonly PdfEdgeRef[],
): PdfEdgeTagRowState[] {
  const context = fieldContextOf(document, [markup], 'edges')
  return edgeTagFieldsOf(document, [markup]).map((field) => {
    const known = choicesInContext(document, field, context)
    const counts = new Map<string, { name: string; count: number }>()
    for (const edge of edges)
      for (const name of new Set(edgeTagNames(document, markup, field, edge))) {
        const entry = counts.get(key(name))
        if (entry) entry.count++
        else counts.set(key(name), { name, count: 1 })
      }
    const order = (name: string) => {
      const at = known.findIndex((choice) => key(choice.name) === key(name))
      return at < 0 ? known.length : at
    }
    const values = [...counts.values()]
      .sort((a, b) => order(a.name) - order(b.name))
      .map(({ name, count }) => ({
        name: known.find((choice) => key(choice.name) === key(name))?.name ?? name,
        color: choiceColor(field, name),
        on: count === edges.length ? ('all' as const) : ('some' as const),
      }))
    return {
      set: { id: field.id, name: field.name },
      values,
      options: known.map((choice) => ({
        value: choice.name,
        label: choice.name,
        color: choice.color ?? NO_COLOR,
      })),
      mixed: values.some((value) => value.on === 'some'),
    }
  })
}

/**
 * The section for `markups` with `selectedEdges` of the one selected markup; null unless every
 * markup has taggable edges.
 */
/** The edge lengths blank, while Edit sketch's sketch is invalid. */
export const blankEdgeLengths = (fields: PdfEdgeFieldStates): PdfEdgeFieldStates =>
  fields.mode === 'edges'
    ? { ...fields, length: '' }
    : { ...fields, lines: fields.lines.map((line) => ({ ...line, length: '' })) }

export function edgeFieldStates(
  document: PdfDocument,
  markups: readonly PdfMarkup[],
  selectedEdges: readonly PdfEdgeRef[] = [],
): PdfEdgeFieldStates | null {
  if (!markups.length || !markups.every((markup) => hasTaggableEdges(markup.kind))) return null
  const locked = markups.some((markup) => markup.locked)
  if (markups.length === 1 && selectedEdges.length) {
    const markup = markups[0] as PdfEdgeTagMarkup
    const picked = new Set(selectedEdges.map((edge) => `${edge.loop}:${edge.index}`))
    const measured = measuredEdges(document, markup)
    const total = measured
      ? measured
          .filter((edge) => picked.has(`${edge.loop}:${edge.index}`))
          .reduce((sum, edge) => sum + edge.lengthMm, 0)
      : null
    return {
      mode: 'edges',
      markupId: markup.id,
      edges: [...selectedEdges],
      locked,
      rows: edgeTagRows(document, markup, selectedEdges),
      length: lengthText(document, markup, total),
    }
  }
  const fields = edgeTagFieldsOf(document, markups)
  const measured = markups.map((markup) => measuredEdges(document, markup))
  const first = markups[0]
  if (measured.some((edges) => edges === null))
    return {
      mode: 'summary',
      locked,
      hasSets: fields.length > 0,
      lines: [{ set: null, label: 'Edge length', length: NOT_CALIBRATED }],
    }
  // Per field, per value (by key): its name and length; then untagged and every edge.
  const byField = fields.map(() => new Map<string, { name: string; mm: number }>())
  let untaggedMm = 0
  let totalMm = 0
  markups.forEach((markup, at) => {
    for (const edge of measured[at] ?? []) {
      totalMm += edge.lengthMm
      let tagged = false
      fields.forEach((field, index) => {
        for (const name of new Set(edgeTagNames(document, markup, field, edge))) {
          tagged = true
          const entry = byField[index].get(key(name))
          if (entry) entry.mm += edge.lengthMm
          else byField[index].set(key(name), { name, mm: edge.lengthMm })
        }
      })
      if (!tagged) untaggedMm += edge.lengthMm
    }
  })
  const write = (mm: number) => lengthText(document, first, mm)
  const lines: PdfEdgeLengthLine[] = []
  fields.forEach((field, index) => {
    const values = byField[index]
    // The field's choices in order, then any value held that is no choice (yet).
    for (const choice of field.choices ?? []) {
      const value = values.get(key(choice.name))
      if (!value) continue
      values.delete(key(choice.name))
      lines.push({
        set: field.name,
        label: choice.name,
        length: write(value.mm),
        color: choice.color ?? NO_COLOR,
      })
    }
    for (const value of values.values())
      lines.push({ set: field.name, label: value.name, length: write(value.mm), color: NO_COLOR })
  })
  lines.push({ set: null, label: 'Untagged', length: write(untaggedMm) })
  lines.push({ set: null, label: 'All edges', length: write(totalMm) })
  return { mode: 'summary', locked, hasSets: fields.length > 0, lines }
}

/**
 * The hover tooltip of an edge (ET9): its real length and its tags by field ("Edge 12′-0″ · Edge
 * type: Exterior, Glazing"), "Untagged" without any.
 */
export function edgeHoverTitle(
  document: PdfDocument,
  markup: PdfEdgeTagMarkup,
  edge: PdfEdgeRef,
): string {
  const measured = measuredEdges(document, markup)?.find(
    (candidate) => candidate.loop === edge.loop && candidate.index === edge.index,
  )
  const parts = edgeTagFieldsOf(document, [markup]).flatMap((field) => {
    const names = edgeTagNames(document, markup, field, edge)
    return names.length ? [`${field.name}: ${names.join(', ')}`] : []
  })
  return [
    `Edge ${lengthText(document, markup, measured?.lengthMm ?? null)}`,
    ...(parts.length ? parts : ['Untagged']),
  ].join(' · ')
}
