/**
 * The box over some characters of a line of text: a callout's reference inside its line, the
 * hotspot Batch Link makes. Each run's share of the characters is cut by character count, from a
 * font's descent to its ascent, as search hits are; the box lies along the line's first run. Pure
 * (the drawing index's passes run it in a worker).
 */
import {
  PAGE_TEXT_ASCENT,
  PAGE_TEXT_DESCENT,
  type PdfPoint,
  type PdfTextRun,
} from '../../integrations/pdf'
import type { PdfTextLine } from '../jobs/text-lines'

/** A turned box in page mm (the shape of `PdfMarkupBox`). */
export interface TextSpanBox {
  center: PdfPoint
  widthMm: number
  heightMm: number
  /** Degrees counterclockwise, [0, 360). */
  rotationDeg: number
}

/** What `textSpanBox` reads of a run: its text (for its length) and its baseline. */
export type SpanRun = Pick<PdfTextRun, 'text' | 'startMm' | 'endMm' | 'upMm'>

/**
 * The turned box over characters `[start, end)` of `line` (made from `runs`). Null when the
 * characters belong to no run.
 */
export function textSpanBox(
  runs: readonly SpanRun[],
  line: Pick<PdfTextLine, 'spans'>,
  start: number,
  end: number,
): TextSpanBox | null {
  const corners: PdfPoint[] = []
  let along: PdfPoint | null = null
  for (const span of line.spans) {
    const from = Math.max(start, span.start)
    const to = Math.min(end, span.end)
    if (to <= from) continue
    const run = runs[span.run]
    // Trailing white space is the reader's word break (`textRunsFromItems` appends a blank item to
    // the run before it without widening it), so it takes no share of the run's width.
    const n = Math.max(run.text.trimEnd().length, 1)
    const at = (f: number) => ({
      x: run.startMm.x + (run.endMm.x - run.startMm.x) * f,
      y: run.startMm.y + (run.endMm.y - run.startMm.y) * f,
    })
    const p = at(Math.min((from - span.start) / n, 1))
    const q = at(Math.min((to - span.start) / n, 1))
    for (const base of [p, q])
      for (const k of [-PAGE_TEXT_DESCENT, PAGE_TEXT_ASCENT])
        corners.push({ x: base.x + run.upMm.x * k, y: base.y + run.upMm.y * k })
    if (!along) {
      const dx = run.endMm.x - run.startMm.x
      const dy = run.endMm.y - run.startMm.y
      const length = Math.hypot(dx, dy)
      along = length > 1e-9 ? { x: dx / length, y: dy / length } : { x: 1, y: 0 }
    }
  }
  if (!along || !corners.length) return null
  const dir = along
  const up = { x: -dir.y, y: dir.x }
  const a = corners.map((c) => c.x * dir.x + c.y * dir.y)
  const u = corners.map((c) => c.x * up.x + c.y * up.y)
  const [minA, maxA, minU, maxU] = [Math.min(...a), Math.max(...a), Math.min(...u), Math.max(...u)]
  const midA = (minA + maxA) / 2
  const midU = (minU + maxU) / 2
  const degrees = (Math.atan2(dir.y, dir.x) * 180) / Math.PI
  const rotationDeg = Math.round((((degrees % 360) + 360) % 360) * 1e6) / 1e6
  return {
    center: { x: dir.x * midA + up.x * midU, y: dir.y * midA + up.y * midU },
    widthMm: maxA - minA,
    heightMm: maxU - minU,
    rotationDeg: rotationDeg === 360 ? 0 : rotationDeg,
  }
}
