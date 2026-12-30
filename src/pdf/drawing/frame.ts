/**
 * Shared geometry of the drawing readers (improvement plan IM-6): boxes, text directions and the
 * straight lines of a page's linework, all in page millimetres on the unrotated page (origin lower
 * left, y up), as the text runs and the linework reader give them. Pure.
 */
import type { PdfBox, PdfPoint, PdfTextRun } from '../../integrations/pdf'
import { type PdfTextLine, textLines } from '../jobs/text-lines'
import {
  LINEWORK_CURVE,
  LINEWORK_HATCH,
  lineworkLine,
  lineworkSegment,
  type PageLinework,
} from '../../integrations/pdf/linework'

/** A straight line of the drawing, page mm. */
export interface DrawingLine {
  a: PdfPoint
  b: PdfPoint
}

/** A turn of a drawing or a text on the page: degrees counterclockwise, a multiple of 90. */
export type DrawingRotation = 0 | 90 | 180 | 270

export const boxCenter = (box: PdfBox): PdfPoint => ({
  x: (box.minX + box.maxX) / 2,
  y: (box.minY + box.maxY) / 2,
})

export const boxContains = (box: PdfBox, p: PdfPoint): boolean =>
  p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY

/** The unit normal of a line at `angleRad` radians, turned a quarter counterclockwise from its direction. */
export const normalOfRadians = (angleRad: number): PdfPoint => ({
  x: -Math.sin(angleRad),
  y: Math.cos(angleRad),
})

export const boxWidth = (box: PdfBox): number => box.maxX - box.minX
export const boxHeight = (box: PdfBox): number => box.maxY - box.minY

export const padBox = (box: PdfBox, pad: number): PdfBox => ({
  minX: box.minX - pad,
  minY: box.minY - pad,
  maxX: box.maxX + pad,
  maxY: box.maxY + pad,
})

/** The union of `boxes`, or null when there are none. */
export function unionBox(boxes: Iterable<PdfBox>): PdfBox | null {
  let out: PdfBox | null = null
  for (const box of boxes) {
    out = out
      ? {
          minX: Math.min(out.minX, box.minX),
          minY: Math.min(out.minY, box.minY),
          maxX: Math.max(out.maxX, box.maxX),
          maxY: Math.max(out.maxY, box.maxY),
        }
      : { ...box }
  }
  return out
}

/** The box around `points`, or null when there are none. */
export function boxOfPoints(points: Iterable<PdfPoint>): PdfBox | null {
  let out: PdfBox | null = null
  for (const p of points) {
    out = out
      ? {
          minX: Math.min(out.minX, p.x),
          minY: Math.min(out.minY, p.y),
          maxX: Math.max(out.maxX, p.x),
          maxY: Math.max(out.maxY, p.y),
        }
      : { minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }
  }
  return out
}

/** Whether two boxes share a point; touching counts. */
export const boxesOverlap = (a: PdfBox, b: PdfBox, slack = 0): boolean =>
  a.minX <= b.maxX + slack &&
  a.maxX + slack >= b.minX &&
  a.minY <= b.maxY + slack &&
  a.maxY + slack >= b.minY

/** The box with two opposite corners `a` and `b`. */
export const boxOfCorners = (a: PdfPoint, b: PdfPoint): PdfBox => ({
  minX: Math.min(a.x, b.x),
  minY: Math.min(a.y, b.y),
  maxX: Math.max(a.x, b.x),
  maxY: Math.max(a.y, b.y),
})

/** The run's height across its baseline (its font size), mm. */
export const runHeight = (run: Pick<PdfTextRun, 'upMm'>): number =>
  Math.hypot(run.upMm.x, run.upMm.y)

/** The run's unit direction along its baseline (from its up vector when it has no length). */
export function runDirection(run: Pick<PdfTextRun, 'startMm' | 'endMm' | 'upMm'>): PdfPoint {
  const dx = run.endMm.x - run.startMm.x
  const dy = run.endMm.y - run.startMm.y
  const length = Math.hypot(dx, dy)
  if (length > 1e-9) return { x: dx / length, y: dy / length }
  const up = Math.hypot(run.upMm.x, run.upMm.y)
  return up > 1e-9 ? { x: run.upMm.y / up, y: -run.upMm.x / up } : { x: 1, y: 0 }
}

/** The nearest quarter turn of a direction (0° along +x, counterclockwise). */
export function quarterTurnOf(direction: PdfPoint): DrawingRotation {
  const degrees = (Math.atan2(direction.y, direction.x) * 180) / Math.PI
  const quarter = (((Math.round(degrees / 90) % 4) + 4) % 4) as 0 | 1 | 2 | 3
  return (quarter * 90) as DrawingRotation
}

/**
 * The unit vectors along and up of a view turned `rotation` degrees counterclockwise: exact for a
 * quarter turn (the views found on a sheet), else through its cosine and sine (a view given by hand).
 */
export function rotationAxes(rotation: number): { along: PdfPoint; up: PdfPoint } {
  switch (rotation) {
    case 0:
      return { along: { x: 1, y: 0 }, up: { x: 0, y: 1 } }
    case 90:
      return { along: { x: 0, y: 1 }, up: { x: -1, y: 0 } }
    case 180:
      return { along: { x: -1, y: 0 }, up: { x: 0, y: -1 } }
    case 270:
      return { along: { x: 0, y: -1 }, up: { x: 1, y: 0 } }
  }
  const a = (rotation * Math.PI) / 180
  return { along: { x: Math.cos(a), y: Math.sin(a) }, up: { x: -Math.sin(a), y: Math.cos(a) } }
}

/**
 * The straight lines of a page's linework: its joined lines and the straight segments on no joined
 * line, flattened curves left out, and hatch too unless `withHatch` (a schedule's evenly spaced
 * rules read as hatch). Empty for a page over the cap.
 */
export function straightLines(
  linework: PageLinework | null | undefined,
  withHatch = false,
): DrawingLine[] {
  if (!linework || linework.tooDense) return []
  const hatch = withHatch ? 0 : LINEWORK_HATCH
  const lines: DrawingLine[] = []
  for (let l = 0; l < linework.lineCount; l++) {
    const line = lineworkLine(linework, l)
    if (line.flags & hatch) continue
    lines.push({ a: line.a, b: line.b })
  }
  for (let s = 0; s < linework.segmentCount; s++) {
    if (linework.segmentLines[s] !== -1) continue
    const segment = lineworkSegment(linework, s)
    if (segment.arc !== -1 || segment.flags & (LINEWORK_CURVE | hatch)) continue
    lines.push({ a: segment.a, b: segment.b })
  }
  return lines
}

/** Text with its white space collapsed and trimmed. */
export const cleanText = (text: string): string => text.replace(/\s+/g, ' ').trim()

/**
 * `textLines` kept apart by text size: runs of clearly different heights never share a line, so
 * a bubble's detail number never joins the scale text beside it. Heights within `tolerance` of a
 * group's first run share the group.
 */
export function linesBySize(runs: readonly PdfTextRun[], tolerance = 0.15): PdfTextLine[] {
  return linesBySizeWithRuns(runs, tolerance).map((item) => item.line)
}

/**
 * `linesBySize` with the runs each line's `spans` index (`PdfTextLineSpan.run` is an index into
 * its size group's runs, not into `runs`).
 */
export function linesBySizeWithRuns(
  runs: readonly PdfTextRun[],
  tolerance = 0.15,
): { line: PdfTextLine; runs: readonly PdfTextRun[] }[] {
  const groups: { height: number; runs: PdfTextRun[] }[] = []
  for (const run of runs) {
    const height = runHeight(run)
    const group = groups.find((item) => Math.abs(item.height - height) <= tolerance * item.height)
    if (group) group.runs.push(run)
    else groups.push({ height, runs: [run] })
  }
  return groups.flatMap((group) =>
    textLines(group.runs).map((line) => ({ line, runs: group.runs })),
  )
}
