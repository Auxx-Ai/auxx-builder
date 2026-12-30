/**
 * Fillet and Chamfer at a corner of a polyline or polygon: the corner between two straight segments
 * becomes an arc of the given radius tangent to both (saved as a bulge on the arc's first point,
 * PDF schema 11), or a straight cut the given distance back along both. Pure; page mm. The tool
 * (`FL`) picks a segment: the corner is the end nearer the cursor. Chain measurements take it too
 * (polylength corners, area and perimeter corners on the outer loop or a cutout); their values are
 * computed from the geometry, so they follow at once.
 */
import { length, sub } from '../../geometry/vec2'
import { SketchEditError } from '../../geometry/sketch'
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  LOCKED_MARKUP_MESSAGE,
  type MarkupCommandOptions,
  setMarkupGeometriesMutation,
} from '../commands/markups'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup, PdfMarkupGeometry, Point2 } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import { lineChainOwner } from './line-kinds'
import type { PdfLinePick } from './line-pick'

/** Fillet (an arc) or Chamfer (a straight cut). */
export const PDF_FILLET_MODES = ['fillet', 'chamfer'] as const
export type PdfFilletMode = (typeof PDF_FILLET_MODES)[number]

/** A new Fillet's radius (and Chamfer's distance) on paper, mm. */
export const PDF_FILLET_DEFAULT_MM = 5

export const PDF_FILLET_TEXTS = Object.freeze({
  kinds:
    'Fillet and Chamfer work on corners of polylines, polygons and Linear, area and perimeter measurements.',
  pick: 'Pick a polyline, polygon or chain measurement near the corner to round or cut.',
  end: 'Pick near a corner between two segments, not at an end.',
  arcs: 'The corner needs two straight segments.',
  straight: 'The segments at this corner are in line: there is no corner to round.',
  tooLarge: 'The radius or distance is too large for the segments at this corner.',
  size: 'Enter a radius or distance greater than zero.',
})

const T = PDF_FILLET_TEXTS

/** The shortest piece of a segment a fillet or chamfer may leave, mm. */
const LEFTOVER_MM = 0.01
const along = (from: Point2, unit: Point2, distance: number): Point2 => ({
  x: from.x + unit.x * distance,
  y: from.y + unit.y * distance,
})

/**
 * The points with corner `index` rounded (`fillet`, radius `sizeMm`) or cut (`chamfer`, `sizeMm`
 * back along both segments). Throws a `SketchEditError` with the reason when it cannot.
 */
export function filletCorner(
  points: readonly PdfMeasureVertex[],
  closed: boolean,
  index: number,
  mode: PdfFilletMode,
  sizeMm: number,
): PdfMeasureVertex[] {
  if (!(sizeMm > 0)) throw new SketchEditError(T.size)
  const count = points.length
  if (!closed && (index <= 0 || index >= count - 1)) throw new SketchEditError(T.end)
  const previous = points[(index - 1 + count) % count]
  const corner = points[index]
  const next = points[(index + 1) % count]
  if (previous.bulge || corner.bulge) throw new SketchEditError(T.arcs)
  const toPrevious = sub(previous, corner)
  const toNext = sub(next, corner)
  const a = length(toPrevious)
  const b = length(toNext)
  if (a <= LEFTOVER_MM || b <= LEFTOVER_MM) throw new SketchEditError(T.tooLarge)
  const u1 = { x: toPrevious.x / a, y: toPrevious.y / a }
  const u2 = { x: toNext.x / b, y: toNext.y / b }
  // The angle between the two segments at the corner, (0, π).
  const angle = Math.acos(Math.max(-1, Math.min(1, u1.x * u2.x + u1.y * u2.y)))
  if (angle > Math.PI - 1e-6 || angle < 1e-6) throw new SketchEditError(T.straight)
  const back = mode === 'fillet' ? sizeMm / Math.tan(angle / 2) : sizeMm
  if (back > a - LEFTOVER_MM || back > b - LEFTOVER_MM) throw new SketchEditError(T.tooLarge)
  const t1 = along(corner, u1, back)
  const t2 = along(corner, u2, back)
  // A left turn (previous → corner → next) is a counterclockwise arc: a positive bulge.
  const turn = -u1.x * u2.y + u1.y * u2.x
  const bulge = mode === 'fillet' ? Math.sign(turn) * Math.tan((Math.PI - angle) / 4) : 0
  const out = points.map((point) => ({ ...point }))
  // A Linear's segments keep their band justifications, and every edge its tags: the segment after
  // the corner keeps its own on its new first point, and the arc or cut takes those of the segment
  // it leaves. Field values go with the tags.
  const own = (point: PdfMeasureVertex) => ({
    ...(point.justification ? { justification: point.justification } : {}),
    ...(point.edgeTags ? { edgeTags: point.edgeTags } : {}),
    ...(point.fields ? { fields: point.fields } : {}),
    ...(point.segment ? { segment: point.segment } : {}),
  })
  const before = own(previous)
  const after = own(corner)
  out.splice(index, 1, { ...t1, ...(bulge ? { bulge } : {}), ...before }, { ...t2, ...after })
  return out
}

/** The corner a segment pick names: the index of its end nearer the picked point. */
export function pickedCorner(
  points: readonly Point2[],
  closed: boolean,
  pick: { start: Point2; end: Point2; point: Point2 },
): number {
  const same = (p: Point2, q: Point2) => Math.hypot(p.x - q.x, p.y - q.y) <= 1e-6
  const count = points.length
  const segments = closed ? count : count - 1
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % count
    if (!same(points[i], pick.start) || !same(points[j], pick.end)) continue
    const toStart = length(sub(pick.point, pick.start))
    const toEnd = length(sub(pick.point, pick.end))
    return toStart <= toEnd ? i : j
  }
  return -1
}

/** The Fillet or Chamfer of the corner `pick` names, as one edit; or the refusal. */
export function pdfFilletEdit(
  document: PdfDocument,
  pick: PdfLinePick,
  mode: PdfFilletMode,
  sizeMm: number,
  options?: MarkupCommandOptions,
): { mutation: HistoryMutation<PdfDocument>; selectIds: string[] } | { error: string } {
  if (pick.kind !== 'markup') return { error: T.kinds }
  const markup = document.records.markups.find((item) => item.id === pick.markupId)
  const loop = markup ? filletLoop(markup, lineChainOwner(pick.chainId).loop) : null
  if (!markup || !loop) return { error: T.kinds }
  if (markup.locked) return { error: LOCKED_MARKUP_MESSAGE }
  const index = pickedCorner(loop.points, loop.closed, pick)
  if (index < 0) return { error: T.pick }
  try {
    const points = filletCorner(loop.points, loop.closed, index, mode, sizeMm)
    return {
      mutation: setMarkupGeometriesMutation(
        [{ id: markup.id, geometry: loop.write(points) }],
        options,
      ),
      selectIds: [markup.id],
    }
  } catch (error) {
    if (error instanceof SketchEditError) return { error: error.message }
    throw error
  }
}

/** The loop of `markup` Fillet edits (`loop`: an area's or perimeter's loop index), or null. */
function filletLoop(
  markup: PdfMarkup,
  loop: number,
): {
  points: PdfMeasureVertex[]
  closed: boolean
  write: (points: PdfMeasureVertex[]) => PdfMarkupGeometry
} | null {
  switch (markup.kind) {
    case 'polyline':
    case 'polygon':
    case 'measure-polylength':
      return loop === 0
        ? {
            points: markup.geometry.points,
            closed: markup.kind === 'polygon',
            write: (points) => ({ ...markup.geometry, points }),
          }
        : null
    case 'measure-area':
    case 'measure-perimeter': {
      const loops = markup.geometry.loops
      const own = loops[loop]
      if (!own) return null
      return {
        points: own,
        closed: true,
        write: (points) => ({
          loops: loops.map((item, index) => (index === loop ? points : item)),
        }),
      }
    }
    default:
      return null
  }
}
