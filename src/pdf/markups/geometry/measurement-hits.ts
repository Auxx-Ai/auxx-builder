/**
 * The geometry picking, the marquee and a page's reach (`hits.ts`, `interaction/picking.ts`) see
 * for a measurement: its measured lines and its dimension line, without the value text or end
 * marks, which need the document (`render/measurements.tsx` draws them). Measurements may reach
 * past their page's edge (handoff decision 22), so their bounds count for the page's reach.
 *
 * - Length: the dimension line at its offset and both witness lines, from their starts.
 * - Polylength: the chain; a band also its outline and inside; Perimeter: the outer loop; Area: the
 * outer loop and its inside.
 * - Count: a box of the symbol's size around each point (the size noted when it was last drawn,
 *   else the markup's own size, else the system default); a sized count's point also its footprint
 *   outline and inside (`counts`, as noted by drawing).
 * - Angle: both rays and the dimension arc; Radius and Diameter: the leader; Arc length: the measured
 *   arc and the dimension arc.
 */
import type { Point2 } from '../../../geometry/vec2'
import type { PaperBand } from '../../measure/band'
import { outlineRing, type PaperCountOutlines } from '../../measure/count-outlines'
import { lengthWitnessStarts } from '../../measure/length-witness'
import type { PdfMeasurementMarkup } from '../../model/markup'
import { MEASUREMENT_SYSTEM_DEFAULTS } from '../../model/measurement-type'
import { flattenVertices } from '../../model/polygon'
import { isOuterLoop } from '../../model/region'
import type { MarkupDrawing, MarkupStrokePath } from './drawing'

/** Points per full turn of a sampled arc. */
const ARC_SAMPLES_PER_TURN = 64

const polar = (center: Point2, radius: number, radians: number): Point2 => ({
  x: center.x + radius * Math.cos(radians),
  y: center.y + radius * Math.sin(radians),
})

function arc(center: Point2, radius: number, start: number, sweep: number): Point2[] {
  const count = Math.max(2, Math.ceil((Math.abs(sweep) / (2 * Math.PI)) * ARC_SAMPLES_PER_TURN))
  return Array.from({ length: count + 1 }, (_, i) =>
    polar(center, radius, start + (sweep * i) / count),
  )
}

const DEG = Math.PI / 180

/**
 * The pick drawing of a measurement (page mm); new objects, cached by the caller. A Linear band
 * (`band`) picks its inside and its outline as well as its path.
 */
export function measurementHitDrawing(
  markup: PdfMeasurementMarkup,
  band: PaperBand | null = null,
  counts: PaperCountOutlines | null = null,
): MarkupDrawing {
  const width = markup.style.lineWidthMm
  const strokes: MarkupStrokePath[] = []
  const fills: MarkupDrawing['fills'] = []
  const boxes: Point2[][] = []
  const line = (points: Point2[], closed = false) => {
    if (points.length)
      strokes.push({ points, closed, widthMm: width, patterned: false, color: 'stroke' })
  }
  switch (markup.kind) {
    case 'measure-length': {
      const { a, b, offsetMm } = markup.geometry
      const length = Math.hypot(b.x - a.x, b.y - a.y) || 1
      const n = { x: -(b.y - a.y) / length, y: (b.x - a.x) / length }
      const a1 = { x: a.x + n.x * offsetMm, y: a.y + n.y * offsetMm }
      const b1 = { x: b.x + n.x * offsetMm, y: b.y + n.y * offsetMm }
      line([a1, b1])
      const starts = lengthWitnessStarts(markup.geometry)
      line([starts.a, a1])
      line([starts.b, b1])
      break
    }
    case 'measure-polylength':
      line(flattenVertices(markup.geometry.points, false))
      if (band) {
        line(band.outline, true)
        for (const ring of band.pieces) fills.push({ ring, color: 'stroke' })
      }
      break
    case 'measure-area':
    case 'measure-perimeter': {
      const loops = markup.geometry.loops
      loops.forEach((loop, index) => {
        const ring = flattenVertices(loop, true)
        line(ring, true)
        // The inside of an area's outer loops picks whatever its fill (behind every edge, as a
        // filled shape; a hole inside picks it too).
        if (markup.kind === 'measure-area' && isOuterLoop(loops, index))
          fills.push({ ring, color: 'stroke' })
      })
      break
    }
    case 'measure-count': {
      const half =
        (counts?.symbolSizeMm ??
          markup.overrides.countSizeMm ??
          MEASUREMENT_SYSTEM_DEFAULTS.countSizeMm) / 2
      markup.geometry.points.forEach((p, index) => {
        // A footprint picks on its edge and inside (filled), and never less than the symbol.
        const outline = counts?.outlines[index]
        if (outline) {
          const ring = outlineRing(outline)
          line(ring, true)
          fills.push({ ring, color: 'stroke' })
        }
        boxes.push([
          { x: p.x - half, y: p.y - half },
          { x: p.x + half, y: p.y - half },
          { x: p.x + half, y: p.y + half },
          { x: p.x - half, y: p.y + half },
        ])
      })
      break
    }
    case 'measure-angle': {
      const { vertex, a, b, radiusMm } = markup.geometry
      line([vertex, a])
      line([vertex, b])
      const start = Math.atan2(a.y - vertex.y, a.x - vertex.x)
      let sweep = Math.atan2(b.y - vertex.y, b.x - vertex.x) - start
      while (sweep > Math.PI) sweep -= 2 * Math.PI
      while (sweep <= -Math.PI) sweep += 2 * Math.PI
      line(arc(vertex, radiusMm, start, sweep))
      break
    }
    case 'measure-radius':
    case 'measure-diameter': {
      const { center, radiusMm, angleDeg } = markup.geometry
      const t = angleDeg * DEG
      const from =
        markup.kind === 'measure-diameter' ? polar(center, radiusMm, t + Math.PI) : center
      line([from, polar(center, radiusMm, t)])
      break
    }
    case 'measure-arc-length': {
      const { center, radiusMm, startDeg, sweepDeg, offsetMm } = markup.geometry
      line(arc(center, radiusMm, startDeg * DEG, sweepDeg * DEG))
      line(arc(center, radiusMm + offsetMm, startDeg * DEG, sweepDeg * DEG))
      break
    }
  }
  const outline = strokes.map((s) => ({ points: s.points, closed: s.closed }))
  for (const ring of boxes) outline.push({ points: ring, closed: true })
  return { fills, strokes, richText: null, outline, boxes }
}
