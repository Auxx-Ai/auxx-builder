/**
 * A Linear's segment values: object fields overridden on a stretch of a `measure-polylength`, the
 * strongest level of F5 as a count item is. Saved on the vertex that starts the segment
 * (`PdfMeasureVertex.segment`), never on the last vertex; the same id within a Linear means the
 * same values. Edge values (`vertex.fields`, F10) are another thing and never split quantities.
 * Pure; new objects, the same object when nothing changes.
 *
 * Normalizing needs the Linear's own values (`markup.fields`, F5 level 2) and no document: a value
 * is dropped only when it equals the Linear's own hand value. A value equal to what a zone, a view or
 * a default gives is kept, since it still beats them.
 */
import { FIXED_INPUT_IDS, isViewingField } from '../../project-records/fixed-fields'
import { sameFieldValue } from './count-geometry'
import { sameEdgeFields, tidyEdgeFields } from './edge-tags'
import { isMeasureFieldId, type PdfField, type PdfFieldValues } from './field'
import type { PdfMarkup } from './markup'
import type { PdfLinearSegment, PdfMeasureVertex } from './measurement'

export type PdfLinearMarkup = Extract<PdfMarkup, { kind: 'measure-polylength' }>

/** What normalizing reads and writes of a Linear. */
type LinearValues = Pick<PdfLinearMarkup, 'geometry' | 'fields'>

/** Said when Waste is set on a segment or differs between Linears. */
export const SEGMENT_WASTE_MESSAGE = 'Waste stays on the whole Linear, not on its segments.'

/** Whether `field` is Waste: the fixed field, or a book's copy linked to its id (F63). */
const isWasteField = (field: Pick<PdfField, 'id' | 'templateLink'>): boolean =>
  field.id === FIXED_INPUT_IDS.wastePercent ||
  field.templateLink?.templateId === FIXED_INPUT_IDS.wastePercent

/**
 * Why `field` cannot hold a value on a segment; null when it can: only object fields a person may
 * set, and not what the drawing reads (Thickness), nor Waste.
 */
export function segmentFieldRefusal(
  field: Pick<
    PdfField,
    'id' | 'name' | 'appliesTo' | 'readOnly' | 'drawingReads' | 'templateLink'
  > &
    Partial<Pick<PdfField, 'kind'>>,
): string | null {
  if (isMeasureFieldId(field.id)) return `${field.name} comes from the drawing, not from a segment.`
  // OP14, OP36: a Linear has one table; each piece takes its share by length.
  if (field.kind === 'rows') return `${field.name} stays on the whole Linear, not on its segments.`
  if (field.readOnly) return `${field.name} is read-only, so a segment cannot hold it.`
  if (field.drawingReads) return `The drawing reads ${field.name}, so it is not set per segment.`
  if (isWasteField(field)) return SEGMENT_WASTE_MESSAGE
  // TP1, VF1: an object has one Placement and one Offset.
  if (isViewingField(field)) return `${field.name} stays on the whole Linear, not on its segments.`
  if (field.appliesTo === 'edges')
    return `${field.name} applies to edges, so it is an edge value, not a segment value.`
  if (field.appliesTo === 'holes') return `${field.name} applies to holes, not to segments.`
  return null
}

/** The segment a Linear's vertex starts, by segment index (`null`: on the Linear's own values). */
export function linearSegmentsOf(points: readonly PdfMeasureVertex[]): (PdfLinearSegment | null)[] {
  return points.slice(0, -1).map((vertex) => vertex.segment ?? null)
}

/** Whether any segment of `points` holds values. */
export const hasLinearSegments = (points: readonly PdfMeasureVertex[]): boolean =>
  points.some((vertex) => vertex.segment !== undefined)

/** A copy of `vertex` with `segment` as its segment's (the key removed when none). */
export function withLinearSegment(
  vertex: PdfMeasureVertex,
  segment: Readonly<PdfLinearSegment> | null | undefined,
): PdfMeasureVertex {
  const { segment: _, ...rest } = vertex
  return segment ? { ...rest, segment: structuredClone(segment) as PdfLinearSegment } : rest
}

/** `fields` tidied and without what equals the Linear's own; undefined when nothing is left. */
function heldOverOwn(
  fields: Readonly<PdfFieldValues> | undefined,
  own: Readonly<PdfFieldValues> | undefined,
): PdfFieldValues | undefined {
  const tidy = tidyEdgeFields(fields)
  if (!tidy) return undefined
  const kept = Object.entries(tidy).filter(([id, value]) => !sameFieldValue(value, own?.[id]))
  return kept.length ? Object.fromEntries(kept) : undefined
}

/** An id free among `taken`, from `id`: the second part given one id (Join, a merged paste). */
function freeSegmentId(id: string, taken: ReadonlySet<string>): string {
  if (!taken.has(id)) return id
  let n = 2
  while (taken.has(`${id}-${n}`)) n++
  return `${id}-${n}`
}

/**
 * `linear` with its segments as saved: a value equal to the Linear's own dropped, an empty segment
 * removed, equal value sets on one id (the first's), one id on one value set, none on the last
 * vertex, and **a set every segment holds folded into the Linear's own values**. The same object
 * when nothing changes, so a Linear without segments reads and saves as it did.
 */
export function normalizedLinearSegments<T extends LinearValues>(linear: T): T {
  const { points } = linear.geometry
  if (!hasLinearSegments(points)) return linear
  const parts: PdfLinearSegment[] = []
  const taken = new Set<string>()
  const next: (PdfLinearSegment | null)[] = points.map((vertex, index) => {
    if (index === points.length - 1 || !vertex.segment) return null
    const fields = heldOverOwn(vertex.segment.fields, linear.fields)
    if (!fields) return null
    const same = parts.find((part) => sameEdgeFields(part.fields, fields))
    if (same) return same
    const part: PdfLinearSegment = { id: freeSegmentId(vertex.segment.id, taken), fields }
    taken.add(part.id)
    parts.push(part)
    return part
  })
  const count = points.length - 1
  if (parts.length === 1 && count > 0 && next.slice(0, count).every(Boolean)) {
    const { fields: _own, ...rest } = linear as T & { fields?: PdfFieldValues }
    return {
      ...rest,
      geometry: {
        ...linear.geometry,
        points: points.map((vertex) => withLinearSegment(vertex, null)),
      },
      fields: { ...structuredClone(linear.fields ?? {}), ...structuredClone(parts[0].fields) },
    } as T
  }
  const nextPoints = points.map((vertex, index) => withLinearSegment(vertex, next[index]))
  if (JSON.stringify(nextPoints) === JSON.stringify(points)) return linear
  return { ...linear, geometry: { ...linear.geometry, points: nextPoints } }
}

/**
 * `linear` with the values of the segments at `indexes` passed through `change` (decision 8): a part
 * edited whole keeps its id (its row); a partial pick, or segments on the Linear's own values, join a
 * part that holds the same values or take a new id; a value equal to the Linear's own is dropped; the
 * result is normalized, so it folds when every segment ends on one set. The same object when nothing
 * changes. An index that is not a segment is ignored.
 */
export function linearWithSegmentValues<T extends LinearValues>(
  linear: T,
  indexes: readonly number[],
  change: (fields: PdfFieldValues | undefined) => PdfFieldValues | undefined,
  newId: () => string,
): T {
  const { points } = linear.geometry
  const next = linearSegmentsOf(points)
  const picked = new Set(indexes.filter((index) => index >= 0 && index < next.length))
  const unpicked = next.filter((part, index) => part && !picked.has(index)) as PdfLinearSegment[]
  const groups = new Map<string | null, number[]>()
  for (const index of [...picked].sort((a, b) => a - b)) {
    const id = next[index]?.id ?? null
    groups.set(id, [...(groups.get(id) ?? []), index])
  }
  const isWhole = (id: string | null) => id !== null && !unpicked.some((part) => part.id === id)
  // Parts edited whole go first, so that a partial pick joins them and they keep their ids.
  const ordered = [...groups].sort(([a], [b]) => Number(isWhole(b)) - Number(isWhole(a)))
  const parts = [...unpicked]
  const before = linearSegmentsOf(points)
  for (const [id, members] of ordered) {
    const fields = heldOverOwn(change(before[members[0]]?.fields), linear.fields)
    let part: PdfLinearSegment | null = null
    if (fields) {
      part = parts.find((other) => sameEdgeFields(other.fields, fields)) ?? null
      if (!part) {
        part = { id: id !== null && isWhole(id) ? id : newId(), fields }
        parts.push(part)
      }
    }
    for (const index of members) next[index] = part
  }
  const nextPoints = points.map((vertex, index) => withLinearSegment(vertex, next[index]))
  if (JSON.stringify(nextPoints) === JSON.stringify(points)) return linear
  return normalizedLinearSegments({
    ...linear,
    geometry: { ...linear.geometry, points: nextPoints },
  })
}

/** `markup` normalized when it is a Linear; any other kind as it is. */
export const markupWithNormalizedSegments = (markup: PdfMarkup): PdfMarkup =>
  markup.kind === 'measure-polylength' ? normalizedLinearSegments(markup) : markup

/**
 * `markup` as the Linear alone reads, whatever its segments hold; any other markup as it is. What the
 * rows read with no segment picked: a value by its own and its zones', as `countOwnRead` for a count.
 */
export function linearOwnRead<M extends PdfMarkup>(markup: M): M {
  if (markup.kind !== 'measure-polylength' || !hasLinearSegments(markup.geometry.points))
    return markup
  const points = markup.geometry.points.map((vertex) => {
    const { segment: _segment, ...rest } = vertex
    return rest
  })
  return { ...markup, geometry: { ...markup.geometry, points } }
}

/** How many segments of the Linears among `markups` hold a value of `fieldId`. */
export function linearSegmentsHoldingField(markups: readonly PdfMarkup[], fieldId: string): number {
  let total = 0
  for (const markup of markups) {
    if (markup.kind !== 'measure-polylength') continue
    for (const segment of linearSegmentsOf(markup.geometry.points))
      if (segment?.fields?.[fieldId] !== undefined) total++
  }
  return total
}
