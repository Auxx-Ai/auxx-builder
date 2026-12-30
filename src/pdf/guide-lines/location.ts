/**
 * Where a guide line is, as its location badges read it (docs/plans/editor/pdf-rulers-and-guide-
 * lines.md): its distance from the page's ruler origin along the ruler it is read on, and its
 * distances to the neighbouring parallel guide lines of its page; and back, the position a typed
 * value puts it at. Pure.
 *
 * A guide line is read on the ruler that runs across it on screen: a line shown upright on the top
 * ruler (screen right), a line shown level on the left ruler (screen down), whatever the page's and
 * the view's rotation (`RulerFrame`). Distances are paper mm; the badges write them in the rulers'
 * units (`formatRulerDistance`) and read typed values with the same scale (`pdfLengthScale`).
 */
import { dot } from '../../geometry/vec2'
import {
  guideLineNormal,
  guideLinePosition,
  type PdfGuideLine,
  sameGuideLine,
} from '../model/guide-line'
import { pagePointAtReading, type RulerFrame, rulerReading } from '../view/rulers'

/** The screen axis a guide line is read along: `x` the top ruler, `y` the left ruler. */
export type GuideLineAxis = 'x' | 'y'

/** The ruler a guide line is read on in `frame` (the one its normal runs along on screen). */
export function guideLineAxis(
  frame: RulerFrame,
  line: Pick<PdfGuideLine, 'direction'>,
): GuideLineAxis {
  const normal = guideLineNormal(line.direction)
  return Math.abs(dot(normal, frame.right)) >= Math.abs(dot(normal, frame.down)) ? 'x' : 'y'
}

/** The guide line's ruler reading, paper mm from the origin along its axis (signed). */
export function guideLineReading(
  frame: RulerFrame,
  line: Pick<PdfGuideLine, 'point' | 'direction'>,
): number {
  const reading = rulerReading(frame, line.point)
  return guideLineAxis(frame, line) === 'x' ? reading.x : reading.y
}

/** The position (`guideLinePosition`) that puts `line` at ruler reading `reading` (paper mm). */
export function guideLinePositionAtReading(
  frame: RulerFrame,
  line: Pick<PdfGuideLine, 'direction'>,
  reading: number,
): number {
  const axis = guideLineAxis(frame, line)
  const point = pagePointAtReading(
    frame,
    axis === 'x' ? { x: reading, y: 0 } : { x: 0, y: reading },
  )
  return dot(point, guideLineNormal(line.direction))
}

/** A neighbouring parallel guide line and the distance to it, paper mm (positive). */
export interface GuideLineNeighbour {
  id: string
  /** Its position (`guideLinePosition`). */
  position: number
  distance: number
  /** Which side: `-1` lower ruler readings, `1` higher. */
  side: -1 | 1
}

/**
 * The nearest parallel guide line on each side of `line` among `others` (same page, other ids;
 * lines on the same place are no neighbours), by ruler reading: `before` reads lower, `after`
 * higher.
 */
export function guideLineNeighbours(
  frame: RulerFrame,
  line: PdfGuideLine,
  others: readonly PdfGuideLine[],
): { before: GuideLineNeighbour | null; after: GuideLineNeighbour | null } {
  const reading = guideLineReading(frame, line)
  const axis = guideLineAxis(frame, line)
  let before: GuideLineNeighbour | null = null
  let after: GuideLineNeighbour | null = null
  for (const other of others) {
    if (other.id === line.id || other.pageId !== line.pageId) continue
    if (guideLineAxis(frame, other) !== axis) continue
    const normalA = guideLineNormal(line.direction)
    const normalB = guideLineNormal(other.direction)
    if (Math.abs(normalA.x * normalB.y - normalA.y * normalB.x) > 1e-9) continue
    if (sameGuideLine(line, other)) continue
    const delta = guideLineReading(frame, other) - reading
    const entry = (side: -1 | 1): GuideLineNeighbour => ({
      id: other.id,
      position: guideLinePosition(other),
      distance: Math.abs(delta),
      side,
    })
    if (delta < 0 && (!before || -delta < before.distance)) before = entry(-1)
    if (delta > 0 && (!after || delta < after.distance)) after = entry(1)
  }
  return { before, after }
}

/**
 * The position that puts `line` `distance` paper mm from neighbour `neighbour` on its side (a
 * typed value in a neighbour badge): the line keeps its side of the neighbour.
 */
export function guideLinePositionFromNeighbour(
  frame: RulerFrame,
  line: PdfGuideLine,
  neighbour: Pick<GuideLineNeighbour, 'side'> & { reading: number },
  distance: number,
): number {
  // The neighbour lies on `side` of the line: the line sits the distance the other way.
  return guideLinePositionAtReading(frame, line, neighbour.reading - neighbour.side * distance)
}
