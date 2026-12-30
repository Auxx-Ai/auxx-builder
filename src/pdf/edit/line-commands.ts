/**
 * Join, Explode, Convert and Reverse on the selected markups: commands on the selection, each one
 * undoable step, with the reason a selection is refused for the menus. Pure: the host runs
 * `edit.mutation` and selects `edit.selectIds`.
 *
 * - **Join** (`JN`): lines, arrows and polylines whose ends meet become one polyline (a polygon
 *   when the result closes); polylength measurements join only with each other and only of one
 *   type. The first selected markup is kept (its id, style, layer, status and comments; the others'
 *   comments are added to it) and the others are removed. Line ends are dropped (a polyline has
 *   none). The chains are joined by the sketch engine's `joinChains` (arcs carried along); each
 *   segment of a joined Linear band keeps its side. Linears touch within
 *   `LINEAR_JOIN_TOLERANCE_MM`; hand values that differ become segment values (`linearJoinValues`),
 *   and what a segment cannot hold refuses the Join (`linearJoinValueRefusal`). Trim/Extend joins
 *   the pair it leaves touching. With Stitch on a selection over the plan's sheets, or with a
 *   linked item's pieces, joins in the frame page's mm, the pieces joined first and takeoff cut
 *   again in the same step (`./line-stitch`); with Stitch off a piece refuses (`seam`) and the
 *   selection is one page's.
 * - **Explode**: a polyline or polygon into one line per straight segment (an arc stays a polyline
 *   of one arc segment); the first piece keeps the markup's id and comments.
 * - **Close to polygon**: rectangles, clouds and polylines (closed; a repeated last point
 *   dropped); a cloudy rectangle becomes a cloud. **Open to polyline**: polygons, rectangles and
 *   clouds, opened at their first point (which the last repeats, so the outline stays closed).
 *   Measurements are not converted.
 * - **Reverse**: lines and arrows swap start and end; the line ends stay where they are in the
 *   saved order, so the arrowhead moves to the other end. Polylines and polylength measurements
 *   run their points the other way (each arc's bulge moves to its new first point, negated); a
 *   polylength's value is unchanged, and a Linear band stays in place (Left and Right swap, on
 *   the measurement and on each segment with a justification of its own).
 */
import { joinChains, SketchEditError, type SketchChain } from '../../geometry/sketch'
import { cutOriginOf } from '../../project-records/takeoff-rows'
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  copiedMarkup,
  deleteMarkupsMutation,
  addMarkupsMutation,
  LOCKED_MARKUP_MESSAGE,
  markupCommandId,
  type MarkupCommandOptions,
  replaceMarkupsMutation,
  setMarkupGeometriesMutation,
} from '../commands/markups'
import { boxCorners } from '../markups/geometry/box'
import {
  bandSourceSegments,
  joinedSegmentJustifications,
  measurementJustification,
  reversedBandPath,
  swapMeasurementJustification,
  withJoinedEdgeTags,
  withSegmentJustifications,
} from '../measure/band-sides'
import type { PdfDocument } from '../model/document'
import { sameFieldValue } from '../model/count-geometry'
import { type PdfFieldValues, REPEAT_FIELD_ID } from '../model/field'
import { withoutImported } from '../model/imported'
import {
  SEGMENT_WASTE_MESSAGE,
  segmentFieldRefusal,
  withLinearSegment,
  type PdfLinearMarkup,
} from '../model/linear-segments'
import {
  defaultMarkupSubject,
  MARKUP_POINT_GRID_MM,
  type PdfMarkup,
  type PdfMarkupGeometry,
  type PdfMarkupKind,
  type Point2,
} from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import { resolveMeasurementSettings } from '../measure/chain'
import { conditionOfMarkup } from '../takeoff/inputs'
import { markupLineChains } from './line-kinds'
import { needsLineStitch, stitchedLineEdit, stitchHoldsPages } from './line-stitch'
import type { MarkupModifyStitch } from './stitch-modify'

/** The selection commands of PSM-4. */
export const PDF_LINE_COMMANDS = [
  'join',
  'explode',
  'convert-polygon',
  'convert-polyline',
  'reverse',
] as const
export type PdfLineCommand = (typeof PDF_LINE_COMMANDS)[number]

export const PDF_LINE_COMMAND_TEXTS = Object.freeze({
  join: {
    kinds: 'Join works on lines, arrows and polylines, or on Linear measurements.',
    two: 'Select two or more lines to join.',
    mixed: 'Linear measurements join only with each other.',
    type: 'Linear measurements join only with the same measurement type.',
    meet: 'The selected lines must meet end to end to join.',
    values: 'These Linears differ in a value a segment cannot hold, so they stay apart.',
    slope: 'These Linears differ in Slope. Slope stays on the whole Linear, not on its segments.',
    waste: `These Linears differ in Waste. ${SEGMENT_WASTE_MESSAGE}`,
    field: (name: string, why: string) => `These Linears differ in ${name}. ${why}`,
    tags: (name: string) => `${name} tags edges, so a segment cannot hold it.`,
    columns:
      'These Linears hold a typed number or different Markups List values, so they stay apart.',
    host: 'These Linears sit on different hosts, so they stay apart.',
    seam: 'A Linear cut at a seam stays in its pieces.',
  },
  explode: { kinds: 'Explode works on polylines and polygons.' },
  'convert-polygon': { kinds: 'Close to polygon works on rectangles, clouds and polylines.' },
  'convert-polyline': { kinds: 'Open to polyline works on polygons, rectangles and clouds.' },
  reverse: { kinds: 'Reverse works on lines, arrows, polylines and Linear measurements.' },
  nothing: 'Select markups first.',
  onePage: 'Select markups on one page.',
  shortPolyline: 'A polyline needs three different points to become a polygon.',
})

const T = PDF_LINE_COMMAND_TEXTS

/** Ends this close meet (the saved point grid: snapped ends are equal, typed ones may round). */
export const JOIN_TOLERANCE_MM = MARKUP_POINT_GRID_MM

/**
 * Linear ends this close on paper touch and join: about 4 px at 100 %, so a run drawn by hand
 * without a snap still joins. The second Linear's end moves onto the first's.
 */
export const LINEAR_JOIN_TOLERANCE_MM = 1

const JOIN_PLAIN = new Set<PdfMarkupKind>(['line', 'arrow', 'polyline'])
const EXPLODE = new Set<PdfMarkupKind>(['polyline', 'polygon'])
const TO_POLYGON = new Set<PdfMarkupKind>(['rectangle', 'cloud', 'polyline'])
const TO_POLYLINE = new Set<PdfMarkupKind>(['polygon', 'rectangle', 'cloud'])
const REVERSE = new Set<PdfMarkupKind>(['line', 'arrow', 'polyline', 'measure-polylength'])

const KINDS: Readonly<Record<Exclude<PdfLineCommand, 'join'>, ReadonlySet<PdfMarkupKind>>> = {
  explode: EXPLODE,
  'convert-polygon': TO_POLYGON,
  'convert-polyline': TO_POLYLINE,
  reverse: REVERSE,
}

/**
 * Why `command` cannot run on `markups` (the selection), or null. `stitch`: Stitch is on, so a Join
 * may take markups of the plan's sheets and a linked item's pieces (its values and ends are then
 * checked on the joined drawing, by the edit).
 */
export function pdfLineCommandReason(
  command: PdfLineCommand,
  markups: readonly PdfMarkup[],
  document?: Pick<PdfDocument, 'records'>,
  stitch?: MarkupModifyStitch | null,
): string | null {
  if (!markups.length) return T.nothing
  const pages = new Set(markups.map((markup) => markup.pageId))
  const stitched =
    command === 'join' &&
    !!stitch &&
    !!document &&
    needsLineStitch(
      { document: document as PdfDocument, stitch },
      markups.map((markup) => markup.id),
    )
  if (pages.size > 1 && !(stitched && stitchHoldsPages(stitch, pages))) return T.onePage
  if (command === 'join') {
    if (markups.length < 2) return T.join.two
    const polylengths = markups.filter((markup) => markup.kind === 'measure-polylength')
    if (polylengths.length && polylengths.length < markups.length)
      return markups.every(
        (markup) => markup.kind === 'measure-polylength' || JOIN_PLAIN.has(markup.kind),
      )
        ? T.join.mixed
        : T.join.kinds
    if (polylengths.length) {
      const types = new Set(
        polylengths.map((markup) => (markup.kind === 'measure-polylength' ? markup.typeId : '')),
      )
      if (types.size > 1) return T.join.type
      if (document && !stitched && !markups.some((markup) => markup.locked)) {
        const refusal = linearJoinValueRefusal(document, polylengths)
        if (refusal) return refusal
        if (!joinedChain(markups)) return T.join.meet
      }
    } else if (!markups.every((markup) => JOIN_PLAIN.has(markup.kind))) return T.join.kinds
  } else if (!markups.every((markup) => KINDS[command].has(markup.kind))) return T[command].kinds
  if (markups.some((markup) => markup.locked)) return LOCKED_MARKUP_MESSAGE
  return null
}

/** One command's edit: the mutation to run as one undo step and the markups to select. */
export interface PdfLineCommandEdit {
  mutation: HistoryMutation<PdfDocument>
  selectIds: string[]
}

/**
 * The edit of `command` on the markups `ids` (in selection order), or a refusal (the reason, or a
 * Join whose lines do not meet).
 */
export function pdfLineCommandEdit(
  command: PdfLineCommand,
  document: PdfDocument,
  ids: readonly string[],
  options?: MarkupCommandOptions,
  stitch?: MarkupModifyStitch | null,
): PdfLineCommandEdit | { error: string } {
  const byId = new Map(document.records.markups.map((markup) => [markup.id, markup]))
  const markups = ids.flatMap((id) => byId.get(id) ?? [])
  const reason = pdfLineCommandReason(command, markups, document, stitch)
  if (reason) return { error: reason }
  try {
    if (command === 'join' && stitch) {
      const stitched = stitchedLineEdit(
        { document, commandOptions: options, stitch },
        markups.map((markup) => markup.id),
        [],
        (plan) => {
          const joined = [...new Set(markups.map((markup) => plan.id(markup.id)))]
          const edit = pdfLineCommandEdit('join', plan.context.document, joined, options)
          if ('error' in edit) throw new SketchEditError(edit.error)
          return edit
        },
      )
      if (stitched) return stitched
    }
    switch (command) {
      case 'join':
        return joinEdit(document, markups, options)
      case 'explode':
        return explodeEdit(markups, options)
      case 'convert-polygon':
      case 'convert-polyline': {
        const converted = markups.map((markup) =>
          command === 'convert-polygon' ? toPolygon(markup) : toPolyline(markup),
        )
        return {
          mutation: replaceMarkupsMutation(converted, options),
          selectIds: converted.map((markup) => markup.id),
        }
      }
      case 'reverse': {
        const geometries = setMarkupGeometriesMutation(
          markups.flatMap((markup): { id: string; geometry: PdfMarkupGeometry }[] => {
            switch (markup.kind) {
              case 'line':
              case 'arrow':
                return [
                  {
                    id: markup.id,
                    geometry: {
                      ...markup.geometry,
                      start: { ...markup.geometry.end },
                      end: { ...markup.geometry.start },
                    },
                  },
                ]
              case 'polyline':
              case 'measure-polylength':
                return [
                  {
                    id: markup.id,
                    geometry: { points: reversedOpen(markup.geometry.points) },
                  },
                ]
              default:
                return []
            }
          }),
          options,
        )
        const linears = markups.filter((markup) => markup.kind === 'measure-polylength')
        return {
          // A reversed band stays where it is: the measurement's own justification swaps Left and
          // Right with its segments'.
          mutation: (candidate, base) => {
            geometries(candidate, base)
            for (const { id } of linears) {
              const linear = candidate.records.markups.find((markup) => markup.id === id)
              if (linear?.kind === 'measure-polylength')
                swapMeasurementJustification(candidate, linear)
            }
          },
          selectIds: markups.map((markup) => markup.id),
        }
      }
    }
  } catch (error) {
    if (error instanceof SketchEditError) return { error: error.message }
    // A seam refusal of the stitched Join's cut (`SEAM_REFUSALS`): nothing is saved.
    if (stitch && error instanceof Error && error.message) return { error: error.message }
    throw error
  }
}

// ── Kinds ─────────────────────────────────────────────────────────────────────────────────────

type PlainChainKind = 'line' | 'polyline' | 'polygon' | 'cloud'

/**
 * `markup` as a markup of `kind` with `geometry`: the imported annotation is dropped (it no longer
 * matches) and a default subject follows the kind; everything else is kept.
 */
function withKind<K extends PlainChainKind>(
  markup: PdfMarkup,
  kind: K,
  geometry: PdfMarkupGeometry<K>,
): PdfMarkup {
  const plain = withoutImported(markup)
  const subject =
    plain.subject === defaultMarkupSubject(plain.kind) ? defaultMarkupSubject(kind) : plain.subject
  return { ...plain, kind, geometry, subject } as PdfMarkup
}

const vertex = (point: PdfMeasureVertex): PdfMeasureVertex =>
  point.bulge ? { x: point.x, y: point.y, bulge: point.bulge } : { x: point.x, y: point.y }
const point = (p: Point2): Point2 => ({ x: p.x, y: p.y })
const near = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y) <= JOIN_TOLERANCE_MM

/**
 * An open chain's points the other way: the segment from `p[i]` to `p[i + 1]` becomes the one from
 * `p[i + 1]` to `p[i]`, so its bulge moves to `p[i + 1]` and turns the other way; a Linear
 * segment's own justification moves with it, Left and Right swapped (`reversedBandPath`), and its
 * edge tags and field values as they are.
 */
export function reversedOpen(points: readonly PdfMeasureVertex[]): PdfMeasureVertex[] {
  return reversedBandPath(points)
}

/** A chain's vertices as saved points (an arc's bulge on the vertex that starts it). */
function chainVertices(chain: SketchChain): PdfMeasureVertex[] {
  return chain.vertices.map((v, index) => {
    const last = !chain.closed && index === chain.vertices.length - 1
    const bulge = !last && v.curve?.kind === 'arc' ? v.curve.bulge : 0
    return bulge ? { x: v.x, y: v.y, bulge } : { x: v.x, y: v.y }
  })
}

/** A closed outline's points without a repeated last point (the closing segment kept straight). */
function closedPoints(points: readonly PdfMeasureVertex[]): PdfMeasureVertex[] {
  const out = points.map(vertex)
  if (out.length > 1 && near(out[0], out.at(-1)!)) out.pop()
  // The open line's last point had no bulge; as a loop's last it starts the closing segment.
  if (out.length < 3) throw new SketchEditError(T.shortPolyline)
  return out
}

function toPolygon(markup: PdfMarkup): PdfMarkup {
  switch (markup.kind) {
    case 'rectangle': {
      const points = boxCorners(markup.geometry.box).map(point)
      return markup.geometry.cloudy
        ? withKind(markup, 'cloud', { points, arcLengthMm: markup.geometry.arcLengthMm })
        : withKind(markup, 'polygon', { points })
    }
    case 'cloud':
      return withKind(markup, 'polygon', { points: markup.geometry.points.map(point) })
    case 'polyline':
      return withKind(markup, 'polygon', { points: closedPoints(markup.geometry.points) })
    default:
      throw new SketchEditError(T['convert-polygon'].kinds)
  }
}

function toPolyline(markup: PdfMarkup): PdfMarkup {
  const open = (loop: readonly PdfMeasureVertex[]) => [...loop.map(vertex), point(loop[0])]
  switch (markup.kind) {
    case 'polygon':
      return withKind(markup, 'polyline', { points: open(markup.geometry.points) })
    case 'rectangle':
      return withKind(markup, 'polyline', { points: open(boxCorners(markup.geometry.box)) })
    case 'cloud':
      return withKind(markup, 'polyline', { points: open(markup.geometry.points) })
    default:
      throw new SketchEditError(T['convert-polyline'].kinds)
  }
}

// ── Join ──────────────────────────────────────────────────────────────────────────────────────

function joinEdit(
  document: Pick<PdfDocument, 'records'>,
  markups: readonly PdfMarkup[],
  options?: MarkupCommandOptions,
): PdfLineCommandEdit {
  const [first, ...rest] = markups
  const joined = joinedChain(markups)
  if (!joined) throw new SketchEditError(T.join.meet)
  const points = chainVertices(joined)
  const comments = markups.flatMap((markup) => markup.comments)
  let result: PdfMarkup
  if (first.kind === 'measure-polylength') {
    // A measurement stays a polylength (a closed one repeats its first point, as drawn closed).
    // Each segment keeps its side: the first measurement's justification stays the joined one's,
    // and a segment of another justification (its own, or its measurement's) saves it (B13); its
    // edge tags go with it. Hand values that differ go to segments first (LS11); `writeMarkup` then
    // normalizes: colliding ids, equal sets on one id, the fold.
    const linears = markups as PdfLinearMarkup[]
    const values = linearJoinValues(linears)
    const item = measurementJustification(document, first)
    const sources = linears.flatMap((markup) =>
      bandSourceSegments(
        pointsWithOwnValuesDown(markup, values.down.get(markup.id), options),
        measurementJustification(document, markup),
      ),
    )
    const sides = joinedSegmentJustifications(points, sources)
    const { fields: _fields, ...kept } = withoutImported(first) as PdfLinearMarkup
    result = {
      ...kept,
      ...(values.own ? { fields: values.own } : {}),
      geometry: {
        // Field values (F10) and segment values go with their segment as its tags do. A touching
        // end moves up to `LINEAR_JOIN_TOLERANCE_MM`, so they are read from the nearest source
        // segment (`withJoinedEdgeTags`), never by place.
        points: withSegmentJustifications(withJoinedEdgeTags(points, sources), sides, item),
      },
    }
  } else {
    const closes = points.length >= 4 && near(points[0], points.at(-1)!)
    result = closes
      ? withKind(first, 'polygon', { points: closedPoints(points) })
      : withKind(first, 'polyline', { points })
  }
  result = { ...result, comments }
  const removed = rest.map((markup) => markup.id)
  return {
    mutation: (candidate, base) => {
      replaceMarkupsMutation([result], options)(candidate, base)
      deleteMarkupsMutation(removed, { alone: true })(candidate, base)
    },
    selectIds: [first.id],
  }
}

/**
 * The markups' chains joined end to end, greedily in any order, or null when one does not meet
 * the rest. Linears touch within `LINEAR_JOIN_TOLERANCE_MM`: the end that joins is moved onto the
 * joined chain's end first, so a gap closes there; other lines meet on the point grid.
 */
function joinedChain(markups: readonly PdfMarkup[]): SketchChain | null {
  const [first, ...rest] = markups
  const touch = first.kind === 'measure-polylength' ? LINEAR_JOIN_TOLERANCE_MM : 0
  let vertexIds = 0
  const newVertexId = () => `j${vertexIds++}`
  let joined = markupLineChains(first)[0]
  const remaining = rest.map((markup) => markupLineChains(markup)[0])
  while (remaining.length) {
    const index = remaining.findIndex((chain) => {
      try {
        joined = joinChains(
          joined,
          touching(joined, chain, touch),
          newVertexId,
          JOIN_TOLERANCE_MM,
        ).chain
        return true
      } catch (error) {
        if (error instanceof SketchEditError) return false
        throw error
      }
    })
    if (index < 0) return null
    remaining.splice(index, 1)
  }
  return joined
}

/** `chain` with the end nearest an end of `to` moved onto it, when within `toleranceMm`. */
function touching(to: SketchChain, chain: SketchChain, toleranceMm: number): SketchChain {
  if (!toleranceMm || to.closed || chain.closed || chain.vertices.length < 2) return chain
  const ends = [to.vertices[0], to.vertices.at(-1)!]
  let best: { index: number; at: Point2; gap: number } | null = null
  for (const index of [0, chain.vertices.length - 1])
    for (const at of ends) {
      const gap = Math.hypot(at.x - chain.vertices[index].x, at.y - chain.vertices[index].y)
      if (gap <= toleranceMm && (!best || gap < best.gap)) best = { index, at, gap }
    }
  if (!best || best.gap <= JOIN_TOLERANCE_MM) return chain
  const { index, at } = best
  const vertices = chain.vertices.map((v, i) => (i === index ? { ...v, x: at.x, y: at.y } : v))
  return { ...chain, vertices }
}

/** The fields whose hand values are not the same on every one of `linears`. */
function differingLinearFields(linears: readonly PdfLinearMarkup[]): string[] {
  const [first] = linears
  const ids = new Set(linears.flatMap((linear) => Object.keys(linear.fields ?? {})))
  return [...ids].filter(
    (id) => !linears.every((linear) => sameFieldValue(linear.fields?.[id], first.fields?.[id])),
  )
}

/**
 * Where the hand values of a Join go (LS11): the same on every Linear stays the joined Linear's own.
 * Differing, held by every Linear: the kept Linear's stays, and each Linear whose value differs takes
 * it down to its own segments. A Linear holding none follows its zone or condition, and the joined
 * Linear's own would overrule that, so every value of that field goes down to its Linear's segments:
 * a field a zone may fill is never frozen and no quantity moves.
 */
export function linearJoinValues(linears: readonly PdfLinearMarkup[]): {
  /** The joined Linear's own; undefined when none is left. */
  own: PdfFieldValues | undefined
  /** By Linear id, the values that go down to its segments. */
  down: ReadonlyMap<string, PdfFieldValues>
} {
  const [first] = linears
  const own: PdfFieldValues = { ...first.fields }
  const down = new Map<string, PdfFieldValues>()
  for (const id of differingLinearFields(linears)) {
    const everyHolds = linears.every((linear) => linear.fields?.[id] !== undefined)
    if (!everyHolds) delete own[id]
    for (const linear of linears) {
      const value = linear.fields?.[id]
      if (value === undefined) continue
      if (everyHolds && sameFieldValue(value, first.fields?.[id])) continue
      down.set(linear.id, { ...down.get(linear.id), [id]: value })
    }
  }
  return { own: Object.keys(own).length ? own : undefined, down }
}

/**
 * `linear`'s points with `down` on every segment: a value its segment holds stays, since it already
 * beat the Linear's own. A segment on the Linear's own values shares one id; normalizing tidies. That
 * id is the Linear's, where a row id can hold it: its row went with its own values, and a bid's pass
 * finds the row that took over by it (`linearOfGoneRow`, `foldedRowPass`).
 */
function pointsWithOwnValuesDown(
  linear: PdfLinearMarkup,
  down: Readonly<PdfFieldValues> | undefined,
  options?: MarkupCommandOptions,
): readonly PdfMeasureVertex[] {
  const { points } = linear.geometry
  if (!down) return points
  const newId = cutOriginOf(linear.id) === linear.id ? linear.id : markupCommandId(options)
  return points.map((point, index) =>
    index === points.length - 1
      ? point
      : withLinearSegment(point, {
          id: point.segment?.id ?? newId,
          fields: { ...down, ...point.segment?.fields },
        }),
  )
}

/** Why the fields' differing hand values cannot go to segments, or null. */
function joinFieldRefusal(document: Pick<PdfDocument, 'records'>, fieldId: string): string | null {
  if (fieldId === REPEAT_FIELD_ID) return null
  const field = document.records.fields?.find((entry) => entry.id === fieldId)
  if (!field) return T.join.values
  const why = field.several === 'tags' ? T.join.tags(field.name) : segmentFieldRefusal(field)
  return why ? T.join.field(field.name, why) : null
}

/**
 * Why the Linears may not join for their values, or null. Hand values a segment can hold never
 * refuse (`linearJoinValues`). Refused: a piece cut at a seam, Markups List columns that differ or
 * hold a typed number (it would count once), another host, Slope and Waste (whole-Linear values; a
 * hand Waste on only one refuses too, since a zone may fill the other's), and a field a segment
 * cannot hold. Justification, edge tags and edge values are per segment and carried.
 */
export function linearJoinValueRefusal(
  document: Pick<PdfDocument, 'records'>,
  linears: readonly PdfMarkup[],
): string | null {
  const measured = linears.filter(
    (markup): markup is PdfLinearMarkup => markup.kind === 'measure-polylength',
  )
  if (measured.some((markup) => markup.seamItemId)) return T.join.seam
  const typedNumber = (markup: PdfMarkup) =>
    Object.values(markup.customValues ?? {}).some((value) => typeof value === 'number')
  const columns = (markup: PdfMarkup) => sortedJson(markup.customValues ?? {})
  const [first, ...others] = measured
  if (!first) return null
  if (
    typedNumber(first) ||
    others.some((markup) => typedNumber(markup) || columns(markup) !== columns(first))
  )
    return T.join.columns
  const host = (markup: PdfLinearMarkup) =>
    markup.hostConditionId ?? conditionOfMarkup(document, markup)?.hostConditionId ?? null
  if (others.some((markup) => host(markup) !== host(first))) return T.join.host
  const inForce = (markup: PdfLinearMarkup) =>
    resolveMeasurementSettings(document, markup).quantities
  const firstSizes = inForce(first)
  const sizes = others.map(inForce)
  if (sizes.some((size) => (size.slopeRad ?? 0) !== (firstSizes.slopeRad ?? 0))) return T.join.slope
  if (sizes.some((size) => (size.wastePercent ?? 0) !== (firstSizes.wastePercent ?? 0)))
    return T.join.waste
  // Saved outside `fields`, so no segment can hold it: an own size a condition could not convert
  // (`fixed-fields.ts`).
  const elsewhere = (markup: PdfLinearMarkup) => {
    const { slopeRad: _slope, wastePercent: _waste, ...rest } = markup.overrides.quantities ?? {}
    return sortedJson(rest)
  }
  if (others.some((markup) => elsewhere(markup) !== elsewhere(first))) return T.join.values
  for (const fieldId of differingLinearFields(measured)) {
    const refusal = joinFieldRefusal(document, fieldId)
    if (refusal) return refusal
  }
  return null
}

const sortedJson = (record: object) =>
  JSON.stringify(
    Object.entries(record)
      .filter(([, value]) => value !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  )

// ── Explode ───────────────────────────────────────────────────────────────────────────────────

/** The pieces of a polyline or polygon: one per segment (a line, or a polyline of one arc). */
function pieces(markup: PdfMarkup, options?: MarkupCommandOptions): PdfMarkup[] {
  if (markup.kind !== 'polyline' && markup.kind !== 'polygon')
    throw new SketchEditError(T.explode.kinds)
  const points = markup.geometry.points
  const closed = markup.kind === 'polygon'
  const count = closed ? points.length : points.length - 1
  const out: PdfMarkup[] = []
  for (let i = 0; i < count; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    if (near(a, b)) continue
    // The first piece keeps the markup (its id and comments); the others are new.
    const source = out.length === 0 ? markup : { ...copiedMarkup(markup, options), comments: [] }
    out.push(
      a.bulge
        ? withKind(source, 'polyline', { points: [vertex(a), point(b)] })
        : withKind(source, 'line', {
            start: point(a),
            end: point(b),
            lineEnds: ['none', 'none'],
          }),
    )
  }
  return out
}

function explodeEdit(
  markups: readonly PdfMarkup[],
  options?: MarkupCommandOptions,
): PdfLineCommandEdit {
  const kept: PdfMarkup[] = []
  const added: PdfMarkup[] = []
  for (const markup of markups) {
    const [first, ...others] = pieces(markup, options)
    kept.push(first)
    added.push(...others)
  }
  return {
    mutation: (candidate, base) => {
      replaceMarkupsMutation(kept, options)(candidate, base)
      if (added.length) addMarkupsMutation(added, options)(candidate, base)
    },
    selectIds: [...kept, ...added].map((markup) => markup.id),
  }
}
