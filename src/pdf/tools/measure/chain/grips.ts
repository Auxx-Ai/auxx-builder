/**
 * Grips of the chain measurements (P3-j, decision 14 of the PDF editor): vertex handles for
 * Polylength's points and for every loop of Area, Perimeter and zones (A5, A7), and the `+`
 * Continue handles at a polylength's ends (the builder's line Continue, drawn
 * `lineContinueOffsetPx` beyond the end along its last segment). Pure; page mm. The grip layer
 * (`src/pdf/edit`) draws them as `MarkupGrip`s and saves an edit with
 * `setMarkupGeometriesMutation`, whose validation refuses loops that cross, overlap or touch
 * (`regionIssues`).
 *
 * Keys: `vertex-<i>` (polylength points, the corners of an area's first loop), `cutout-<c>-<i>`
 * (the corners of loop `c + 1`; the name is older than A5, when every other loop was a cutout).
 */
import { INTERACTION_DEFAULTS } from '../../../../config/editor-policy'
import type { Point2 } from '../../../../geometry/vec2'
import type { PdfMarkup, PdfMarkupGeometry } from '../../../model/markup'
import type { PdfMeasureVertex } from '../../../model/measurement'

export interface PdfMeasureVertexGrip {
  key: `vertex-${number}` | `cutout-${number}-${number}`
  point: Point2
  label: string
}

const point = (v: PdfMeasureVertex): Point2 => ({ x: v.x, y: v.y })

/** The vertex grips of a polylength, area or perimeter; none for other kinds or a locked one. */
export function measureChainGrips(markup: PdfMarkup): PdfMeasureVertexGrip[] {
  if (markup.locked) return []
  switch (markup.kind) {
    case 'measure-polylength':
      return markup.geometry.points.map((v, i) => ({
        key: `vertex-${i}` as const,
        point: point(v),
        label: `Move point ${i + 1}`,
      }))
    case 'measure-area':
    case 'measure-perimeter':
    case 'zone':
      return markup.geometry.loops.flatMap((loop, l) =>
        loop.map(
          (v, i): PdfMeasureVertexGrip => ({
            key: l === 0 ? `vertex-${i}` : `cutout-${l - 1}-${i}`,
            point: point(v),
            label:
              markup.geometry.loops.length === 1
                ? `Move corner ${i + 1}`
                : `Move corner ${i + 1} of outline ${l + 1}`,
          }),
        ),
      )
    default:
      return []
  }
}

const moved = (list: readonly PdfMeasureVertex[], index: number, to: Point2) =>
  list.map((v, i) => (i === index ? { ...v, x: to.x, y: to.y } : { ...v }))

/**
 * The geometry after grip `key` was dragged to `to` (page mm, past the page's edge too), or null when
 * the key is not one of the markup's grips. A new object; the bulges of the segments stay.
 */
export function measureChainGripEdit(
  markup: PdfMarkup,
  key: string,
  to: Point2,
): PdfMarkupGeometry | null {
  if (markup.locked) return null
  const vertex = /^vertex-(\d+)$/.exec(key)
  const cutout = /^cutout-(\d+)-(\d+)$/.exec(key)
  switch (markup.kind) {
    case 'measure-polylength': {
      const index = vertex ? Number(vertex[1]) : -1
      if (index < 0 || index >= markup.geometry.points.length) return null
      return { points: moved(markup.geometry.points, index, to) }
    }
    case 'measure-area':
    case 'measure-perimeter':
    case 'zone': {
      const loops = markup.geometry.loops
      const l = vertex ? 0 : cutout ? Number(cutout[1]) + 1 : -1
      const index = vertex ? Number(vertex[1]) : cutout ? Number(cutout[2]) : -1
      if (l < 0 || l >= loops.length || index >= loops[l].length) return null
      // The rest of the geometry stays: a varying area's fields, folds and arrows, a hole's values.
      return {
        ...markup.geometry,
        loops: loops.map((loop, i) =>
          i === l ? moved(loop, index, to) : loop.map((v) => ({ ...v })),
        ),
      }
    }
    default:
      return null
  }
}

/** A `+` Continue handle of a polylength end. */
export interface PdfChainContinueHandle {
  end: 'start' | 'end'
  /** Beyond the end along its segment, page mm. */
  at: Point2
  label: string
}

/** The `+` handles of an unlocked polylength at the zoom (page mm per CSS pixel). */
export function chainContinueHandles(
  markup: PdfMarkup,
  mmPerPixel: number,
): PdfChainContinueHandle[] {
  if (markup.locked || markup.kind !== 'measure-polylength') return []
  const points = markup.geometry.points
  if (points.length < 2) return []
  const offset = INTERACTION_DEFAULTS.lineContinueOffsetPx * mmPerPixel
  const beyond = (end: PdfMeasureVertex, inner: PdfMeasureVertex): Point2 => {
    const dx = end.x - inner.x
    const dy = end.y - inner.y
    const span = Math.hypot(dx, dy) || 1
    return { x: end.x + (dx / span) * offset, y: end.y + (dy / span) * offset }
  }
  return [
    { end: 'start', at: beyond(points[0], points[1]), label: 'Continue Linear from start' },
    {
      end: 'end',
      at: beyond(points[points.length - 1], points[points.length - 2]),
      label: 'Continue Linear from end',
    },
  ]
}
