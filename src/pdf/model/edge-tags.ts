/**
 * Edge tags (schema 30): the values of category sets that apply to edges (`PdfZoneSet.appliesTo`),
 * saved on the vertex each edge starts from (`PdfMeasureVertex. edgeTags`, as a Linear segment's
 * justification is), several per edge and per set. An edge is addressed by its loop (an area's or
 * perimeter's loop index; 0 for a Linear) and the index of the vertex it starts from: no edge ids.
 * Pure; what edits do with the tags is in the edit code (`band-sides.ts`, `sketch/chains.ts`,
 * `line-kinds.ts`), what they measure in `edge-lengths.ts`.
 *
 * Edges hold fields (schema 75): `PdfMeasureVertex.fields`, by field id, on the same vertex as the
 * tags. A tags field (F11) holds `string[]` there, which is what edge tags become on upgrade (M5).
 * An edge's **values** (`PdfEdgeValues`) are both together: every edit that carries an edge's tags
 * carries its fields with them (`edgeValuesOf`, `withEdgeValues`, `unionEdgeValues`,
 * `edgeValuesByPlace`). The same carriers carry a Linear's segment values
 * (`PdfMeasureVertex.segment`), which are not edge values: they never unite (two merged keep the
 * first's whole) and normalizing is `linear-segments.ts`.
 */
import { isFieldNames } from './field'
import type { Point2 } from '../../geometry/vec2'
import type { PdfField, PdfFieldValue, PdfFieldValues } from './field'
import type { PdfMarkup } from './markup'
import type { PdfEdgeTags, PdfMeasureVertex } from './measurement'
import { categoryKey } from './zone'

export type { PdfEdgeTags }

/** The markup kinds whose edges take tags (ET4): areas and perimeters (every loop) and Linears. */
export const PDF_EDGE_TAG_KINDS = [
  'measure-area',
  'measure-perimeter',
  'measure-polylength',
] as const
export type PdfEdgeTagKind = (typeof PDF_EDGE_TAG_KINDS)[number]

export const hasTaggableEdges = (kind: string): kind is PdfEdgeTagKind =>
  (PDF_EDGE_TAG_KINDS as readonly string[]).includes(kind)

/** An edge of a markup: its loop (0 for a Linear) and the vertex it starts from. */
export interface PdfEdgeRef {
  loop: number
  index: number
}

/** A markup with taggable edges. */
export type PdfEdgeTagMarkup = Extract<PdfMarkup, { kind: PdfEdgeTagKind }>

/** The vertex chains of a markup with taggable edges: an area's loops (closed), a Linear's line. */
export function edgeChainsOf(
  markup: PdfEdgeTagMarkup,
): { vertices: readonly PdfMeasureVertex[]; closed: boolean }[] {
  return markup.kind === 'measure-polylength'
    ? [{ vertices: markup.geometry.points, closed: false }]
    : markup.geometry.loops.map((loop) => ({ vertices: loop, closed: true }))
}

/** Every edge of a markup with taggable edges, loop by loop. */
export function edgeRefsOf(markup: PdfEdgeTagMarkup): PdfEdgeRef[] {
  return edgeChainsOf(markup).flatMap((chain, loop) => {
    const count = chain.closed ? chain.vertices.length : chain.vertices.length - 1
    return Array.from({ length: Math.max(0, count) }, (_, index) => ({ loop, index }))
  })
}

/** Whether `ref` is an edge of `markup`. */
export function isEdgeOf(markup: PdfEdgeTagMarkup, ref: PdfEdgeRef): boolean {
  const chain = edgeChainsOf(markup)[ref.loop]
  if (!chain || !Number.isInteger(ref.index) || ref.index < 0) return false
  return ref.index < (chain.closed ? chain.vertices.length : chain.vertices.length - 1)
}

/** The tags of an edge (undefined: untagged, or no such edge). */
export const edgeTagsAt = (markup: PdfEdgeTagMarkup, ref: PdfEdgeRef): PdfEdgeTags | undefined =>
  isEdgeOf(markup, ref) ? edgeChainsOf(markup)[ref.loop].vertices[ref.index].edgeTags : undefined

/**
 * Tags tidied: names trimmed, blank ones dropped, each name once per set (its first spelling,
 * `categoryKey`), sets left empty dropped; undefined when nothing is left.
 */
export function tidyEdgeTags(tags: Readonly<PdfEdgeTags> | undefined): PdfEdgeTags | undefined {
  if (!tags) return undefined
  const out: PdfEdgeTags = {}
  for (const [setId, names] of Object.entries(tags)) {
    const seen = new Set<string>()
    const kept: string[] = []
    for (const name of names) {
      const trimmed = name.trim()
      const key = categoryKey(trimmed)
      if (!trimmed || seen.has(key)) continue
      seen.add(key)
      kept.push(trimmed)
    }
    if (kept.length) out[setId] = kept
  }
  return Object.keys(out).length ? out : undefined
}

/** The tags of several edges together (ET6: two edges merged keep the union); undefined: none. */
export function unionEdgeTags(
  ...list: readonly (Readonly<PdfEdgeTags> | undefined)[]
): PdfEdgeTags | undefined {
  const out: PdfEdgeTags = {}
  for (const tags of list)
    for (const [setId, names] of Object.entries(tags ?? {}))
      out[setId] = [...(out[setId] ?? []), ...names]
  return tidyEdgeTags(out)
}

/** Whether two edges carry the same tags (sets and names in any order, `categoryKey`). */
export function sameEdgeTags(
  a: Readonly<PdfEdgeTags> | undefined,
  b: Readonly<PdfEdgeTags> | undefined,
): boolean {
  const x = tidyEdgeTags(a) ?? {}
  const y = tidyEdgeTags(b) ?? {}
  const sets = new Set([...Object.keys(x), ...Object.keys(y)])
  for (const setId of sets) {
    const left = new Set((x[setId] ?? []).map(categoryKey))
    const right = new Set((y[setId] ?? []).map(categoryKey))
    if (left.size !== right.size || [...left].some((key) => !right.has(key))) return false
  }
  return true
}

/** Whether `tags` hold value `name` of set `setId`. */
export const edgeHasTag = (
  tags: Readonly<PdfEdgeTags> | undefined,
  setId: string,
  name: string,
): boolean => !!tags?.[setId]?.some((tag) => categoryKey(tag) === categoryKey(name))

/** A copy of `vertex` with `tags` as its segment's (the key removed when none). */
export function withEdgeTags(
  vertex: PdfMeasureVertex,
  tags: Readonly<PdfEdgeTags> | undefined,
): PdfMeasureVertex {
  const { edgeTags: _, ...rest } = vertex
  const tidy = tidyEdgeTags(tags)
  return tidy ? { ...rest, edgeTags: tidy } : rest
}

/**
 * `markup`'s geometry with every edge's tags passed through `change` (its tags, the edge), or null
 * when no edge changed. The last point of a Linear keeps none.
 */
export function mappedEdgeTagGeometry(
  markup: PdfEdgeTagMarkup,
  change: (tags: PdfEdgeTags | undefined, ref: PdfEdgeRef) => PdfEdgeTags | undefined,
): PdfEdgeTagMarkup['geometry'] | null {
  let changed = false
  const mapChain = (vertices: readonly PdfMeasureVertex[], closed: boolean, loop: number) =>
    vertices.map((vertex, index) => {
      const last = !closed && index === vertices.length - 1
      const next = last ? undefined : tidyEdgeTags(change(vertex.edgeTags, { loop, index }))
      // Compared as saved, so a rename that changes only the case is a change too.
      if (JSON.stringify(next) === JSON.stringify(vertex.edgeTags)) return vertex
      changed = true
      return withEdgeTags(vertex, next)
    })
  const geometry =
    markup.kind === 'measure-polylength'
      ? { ...markup.geometry, points: mapChain(markup.geometry.points, false, 0) }
      : {
          ...markup.geometry,
          loops: markup.geometry.loops.map((loop, index) => mapChain(loop, true, index)),
        }
  return changed ? (geometry as PdfEdgeTagMarkup['geometry']) : null
}

/**
 * Whether any edge of `markup` holds a value (an edge's `fields`, tags and numbers; a document not
 * yet upgraded, its `edgeTags`).
 */
export const hasEdgeTags = (markup: PdfMarkup): boolean =>
  hasTaggableEdges(markup.kind) &&
  edgeChainsOf(markup as PdfEdgeTagMarkup).some((chain) =>
    chain.vertices.some(
      (vertex) =>
        (vertex.fields !== undefined && Object.keys(vertex.fields).length > 0) ||
        vertex.edgeTags !== undefined,
    ),
  )

/** `tags` with value `from` of set `setId` renamed `to` (a rename of the value, ET1). */
export function renamedEdgeTags(
  tags: PdfEdgeTags | undefined,
  setId: string,
  from: string,
  to: string,
): PdfEdgeTags | undefined {
  if (!edgeHasTag(tags, setId, from)) return tags
  return tidyEdgeTags({
    ...tags,
    [setId]: tags![setId].map((name) => (categoryKey(name) === categoryKey(from) ? to : name)),
  })
}

/** `tags` without value `name` of set `setId` (the value deleted). */
export function withoutEdgeTag(
  tags: PdfEdgeTags | undefined,
  setId: string,
  name: string,
): PdfEdgeTags | undefined {
  if (!edgeHasTag(tags, setId, name)) return tags
  return tidyEdgeTags({
    ...tags,
    [setId]: tags![setId].filter((tag) => categoryKey(tag) !== categoryKey(name)),
  })
}

/** `tags` with only the sets `keep` keeps (a set deleted, or no longer applying to edges). */
export function keptEdgeTagSets(
  tags: PdfEdgeTags | undefined,
  keep: (setId: string) => boolean,
): PdfEdgeTags | undefined {
  if (!tags || Object.keys(tags).every(keep)) return tags
  return tidyEdgeTags(Object.fromEntries(Object.entries(tags).filter(([setId]) => keep(setId))))
}

// ── Edge values: tags and fields together ─────────────────────────────

/**
 * What an edge holds besides its shape: its tags (until stream B's upgrade), its field values and,
 * on a Linear, its segment values.
 */
export type PdfEdgeValues = Pick<PdfMeasureVertex, 'edgeTags' | 'fields' | 'segment'>

/**
 * One field value tidied for an edge: a list's names trimmed, blank ones dropped, each once
 * (`categoryKey`, its first spelling); undefined for an empty list or a blank name.
 */
function tidyEdgeFieldValue(value: PdfFieldValue | undefined): PdfFieldValue | undefined {
  if (value === undefined) return undefined
  if (typeof value === 'string') return value.trim() ? value.trim() : undefined
  if (!isFieldNames(value)) return value
  const seen = new Set<string>()
  const kept: string[] = []
  for (const name of value) {
    const trimmed = name.trim()
    const key = categoryKey(trimmed)
    if (!trimmed || seen.has(key)) continue
    seen.add(key)
    kept.push(trimmed)
  }
  return kept.length ? kept : undefined
}

/** Field values tidied (each by `tidyEdgeFieldValue`); undefined when none is left. */
export function tidyEdgeFields(
  fields: Readonly<PdfFieldValues> | undefined,
): PdfFieldValues | undefined {
  if (!fields) return undefined
  const out: PdfFieldValues = {}
  for (const [fieldId, value] of Object.entries(fields)) {
    const tidy = tidyEdgeFieldValue(value)
    if (tidy !== undefined) out[fieldId] = tidy
  }
  return Object.keys(out).length ? out : undefined
}

/**
 * The field values of several edges together (an edge merged into its neighbour, ET6): a list
 * (tags) is the union; any other value is the first edge's that holds one. Undefined: none.
 */
export function unionEdgeFields(
  ...list: readonly (Readonly<PdfFieldValues> | undefined)[]
): PdfFieldValues | undefined {
  const out: PdfFieldValues = {}
  for (const fields of list)
    for (const [fieldId, value] of Object.entries(fields ?? {})) {
      const held = out[fieldId]
      if (held === undefined) out[fieldId] = isFieldNames(value) ? [...value] : value
      else if (isFieldNames(held) && isFieldNames(value)) out[fieldId] = [...held, ...value]
    }
  return tidyEdgeFields(out)
}

/** Whether two edges hold the same field values (a list's names in any order, `categoryKey`). */
export function sameEdgeFields(
  a: Readonly<PdfFieldValues> | undefined,
  b: Readonly<PdfFieldValues> | undefined,
): boolean {
  const x = tidyEdgeFields(a) ?? {}
  const y = tidyEdgeFields(b) ?? {}
  for (const fieldId of new Set([...Object.keys(x), ...Object.keys(y)])) {
    const left = x[fieldId]
    const right = y[fieldId]
    if (isFieldNames(left) && isFieldNames(right)) {
      const keys = new Set(left.map(categoryKey))
      const others = new Set(right.map(categoryKey))
      if (keys.size !== others.size || [...keys].some((key) => !others.has(key))) return false
    } else if (typeof left === 'string' && typeof right === 'string') {
      if (categoryKey(left) !== categoryKey(right)) return false
    } else if (left !== right) return false
  }
  return true
}

/** The values of the edge starting at `vertex` (only the keys it holds). */
export function edgeValuesOf(vertex: Readonly<PdfMeasureVertex> | undefined): PdfEdgeValues {
  const out: PdfEdgeValues = {}
  if (vertex?.edgeTags) out.edgeTags = vertex.edgeTags
  if (vertex?.fields) out.fields = vertex.fields
  if (vertex?.segment) out.segment = vertex.segment
  return out
}

/** Whether `values` hold anything. */
export const hasEdgeValues = (values: Readonly<PdfEdgeValues> | undefined): boolean =>
  !!tidyEdgeTags(values?.edgeTags) || !!tidyEdgeFields(values?.fields) || !!values?.segment

/** A copy of `vertex` with `values` as its segment's (keys removed when none). */
export function withEdgeValues(
  vertex: PdfMeasureVertex,
  values: Readonly<PdfEdgeValues> | undefined,
): PdfMeasureVertex {
  const { edgeTags: _t, fields: _f, segment: _s, ...rest } = vertex
  const tags = tidyEdgeTags(values?.edgeTags)
  const fields = tidyEdgeFields(values?.fields)
  return {
    ...rest,
    ...(tags ? { edgeTags: tags } : {}),
    ...(fields ? { fields: structuredClone(fields) } : {}),
    ...(values?.segment ? { segment: structuredClone(values.segment) } : {}),
  }
}

/** A copy of `vertex` with `fields` as its segment's field values (the key removed when none). */
export function withEdgeFields(
  vertex: PdfMeasureVertex,
  fields: Readonly<PdfFieldValues> | undefined,
): PdfMeasureVertex {
  const { fields: _, ...rest } = vertex
  const tidy = tidyEdgeFields(fields)
  return tidy ? { ...rest, fields: structuredClone(tidy) } : rest
}

/**
 * The values of several edges together (ET6, F10): tags and fields each united; segment values the
 * first edge's whole, none if it holds none (never a union).
 */
export function unionEdgeValues(
  ...list: readonly (Readonly<PdfEdgeValues> | undefined)[]
): PdfEdgeValues {
  const out: PdfEdgeValues = {}
  const tags = unionEdgeTags(...list.map((values) => values?.edgeTags))
  const fields = unionEdgeFields(...list.map((values) => values?.fields))
  if (tags) out.edgeTags = tags
  if (fields) out.fields = fields
  if (list[0]?.segment) out.segment = list[0].segment
  return out
}

/** Whether two edges hold the same values (tags, fields and segment values). */
export const sameEdgeValues = (
  a: Readonly<PdfEdgeValues> | undefined,
  b: Readonly<PdfEdgeValues> | undefined,
): boolean =>
  sameEdgeTags(a?.edgeTags, b?.edgeTags) &&
  sameEdgeFields(a?.fields, b?.fields) &&
  sameEdgeFields(a?.segment?.fields, b?.segment?.fields)

/** The field values of an edge (undefined: none, or no such edge). */
export const edgeFieldsAt = (
  markup: PdfEdgeTagMarkup,
  ref: PdfEdgeRef,
): PdfFieldValues | undefined =>
  isEdgeOf(markup, ref) ? edgeChainsOf(markup)[ref.loop].vertices[ref.index].fields : undefined

/**
 * `markup`'s geometry with every edge's field values passed through `change` (its values, the
 * edge), or null when no edge changed. The last point of a Linear keeps none.
 */
export function mappedEdgeFieldGeometry(
  markup: PdfEdgeTagMarkup,
  change: (fields: PdfFieldValues | undefined, ref: PdfEdgeRef) => PdfFieldValues | undefined,
): PdfEdgeTagMarkup['geometry'] | null {
  let changed = false
  const mapChain = (vertices: readonly PdfMeasureVertex[], closed: boolean, loop: number) =>
    vertices.map((vertex, index) => {
      const last = !closed && index === vertices.length - 1
      const next = last ? undefined : tidyEdgeFields(change(vertex.fields, { loop, index }))
      if (JSON.stringify(next) === JSON.stringify(vertex.fields)) return vertex
      changed = true
      return withEdgeFields(vertex, next)
    })
  const geometry =
    markup.kind === 'measure-polylength'
      ? { ...markup.geometry, points: mapChain(markup.geometry.points, false, 0) }
      : {
          ...markup.geometry,
          loops: markup.geometry.loops.map((loop, index) => mapChain(loop, true, index)),
        }
  return changed ? (geometry as PdfEdgeTagMarkup['geometry']) : null
}

/** Whether any edge of `markup` holds a field value. */
export const hasEdgeFields = (markup: PdfMarkup): boolean =>
  hasTaggableEdges(markup.kind) &&
  edgeChainsOf(markup as PdfEdgeTagMarkup).some((chain) =>
    chain.vertices.some((vertex) => vertex.fields !== undefined),
  )

/**
 * The names an edge holds of tags field `fieldId` (F10, F11): its list, a lone name as a list of
 * one; empty when none.
 */
export function edgeTagNamesOf(
  fields: Readonly<PdfFieldValues> | undefined,
  fieldId: string,
): string[] {
  const value = fields?.[fieldId]
  if (isFieldNames(value)) return [...value]
  return typeof value === 'string' && value.trim() ? [value] : []
}

/**
 * Whether `field` is one edge tags are (F10, F11, M5): a choice field with several values in tags
 * mode that applies to edges or both.
 */
export const isEdgeTagField = (field: Pick<PdfField, 'kind' | 'several' | 'appliesTo'>): boolean =>
  field.kind === 'choice' &&
  field.several === 'tags' &&
  (field.appliesTo === 'edges' || field.appliesTo === 'both')

/**
 * An edge's tags as what measures them reads them: its values of tags fields (the lists among its
 * `fields`, by field id) over its old `edgeTags` (by set id, until stream B's upgrade turns them
 * into fields of the same ids). Undefined: untagged.
 */
export function edgeTagsOfVertex(
  vertex: Readonly<PdfMeasureVertex> | undefined,
): PdfEdgeTags | undefined {
  if (!vertex?.fields) return vertex?.edgeTags
  const lists = Object.entries(vertex.fields).filter((entry): entry is [string, string[]] =>
    Array.isArray(entry[1]),
  )
  if (!lists.length) return vertex.edgeTags
  return tidyEdgeTags({ ...vertex.edgeTags, ...Object.fromEntries(lists) })
}

/** Whether an edge's `fields` hold value `name` of tags field `fieldId` (`categoryKey`). */
export const edgeHasFieldTag = (
  fields: Readonly<PdfFieldValues> | undefined,
  fieldId: string,
  name: string,
): boolean => edgeTagNamesOf(fields, fieldId).some((tag) => categoryKey(tag) === categoryKey(name))

/** Within this of a source edge's line a new edge lies on it (`edgeTagsByPlace`), page mm. */
export const EDGE_ON_SOURCE_MM = 1e-6

/** Whether `p` lies on the straight segment `a`–`b` (within `EDGE_ON_SOURCE_MM`). */
function onStraightEdge(p: Point2, a: Point2, b: Point2): boolean {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const span = Math.hypot(dx, dy)
  if (span <= EDGE_ON_SOURCE_MM) return Math.hypot(p.x - a.x, p.y - a.y) <= EDGE_ON_SOURCE_MM
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (span * span)
  if (t < -EDGE_ON_SOURCE_MM / span || t > 1 + EDGE_ON_SOURCE_MM / span) return false
  return Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / span <= EDGE_ON_SOURCE_MM
}

/**
 * The values (tags and fields, F10) of the source edge the edge from `a` to `b` (bent by `bulge`)
 * lies on (ET6, for edits that redraw outlines: a region repaired, an Area with another cut out of
 * it): a straight edge on a straight source edge, either way; an arc on an arc between the same two
 * points. Undefined when it lies on none that holds any (a new edge, such as the cut's).
 */
export function edgeValuesByPlace(
  a: Point2,
  b: Point2,
  bulge: number | undefined,
  sources: readonly { vertices: readonly PdfMeasureVertex[]; closed: boolean }[],
  holds: (vertex: PdfMeasureVertex) => boolean = (vertex) =>
    !!(vertex.edgeTags || vertex.fields || vertex.segment),
): PdfEdgeValues | undefined {
  const same = (p: Point2, q: Point2) => Math.hypot(p.x - q.x, p.y - q.y) <= EDGE_ON_SOURCE_MM
  for (const { vertices, closed } of sources) {
    const count = closed ? vertices.length : vertices.length - 1
    for (let i = 0; i < count; i++) {
      const start = vertices[i]
      if (!holds(start)) continue
      const end = vertices[(i + 1) % vertices.length]
      const bend = start.bulge ?? 0
      if (bulge || bend) {
        if (same(a, start) && same(b, end) && Math.abs((bulge ?? 0) - bend) <= 1e-9)
          return edgeValuesOf(start)
        if (same(a, end) && same(b, start) && Math.abs((bulge ?? 0) + bend) <= 1e-9)
          return edgeValuesOf(start)
        continue
      }
      if (onStraightEdge(a, start, end) && onStraightEdge(b, start, end)) return edgeValuesOf(start)
    }
  }
  return undefined
}

/** The tags of the source edge the edge from `a` to `b` lies on (see `edgeValuesByPlace`). */
export const edgeTagsByPlace = (
  a: Point2,
  b: Point2,
  bulge: number | undefined,
  sources: readonly { vertices: readonly PdfMeasureVertex[]; closed: boolean }[],
): PdfEdgeTags | undefined =>
  edgeValuesByPlace(a, b, bulge, sources, (vertex) => !!vertex.edgeTags)?.edgeTags

/**
 * `loops`, redrawn from `sources`, with each edge's tags and field values (F10) from the source
 * edge it lies on.
 */
export const loopsWithEdgeTagsByPlace = (
  loops: readonly (readonly PdfMeasureVertex[])[],
  sources: readonly (readonly PdfMeasureVertex[])[],
): PdfMeasureVertex[][] => {
  const chains = sources.map((vertices) => ({ vertices, closed: true }))
  return loops.map((loop) =>
    loop.map((vertex, index) =>
      withEdgeValues(
        vertex,
        edgeValuesByPlace(vertex, loop[(index + 1) % loop.length], vertex.bulge, chains),
      ),
    ),
  )
}
