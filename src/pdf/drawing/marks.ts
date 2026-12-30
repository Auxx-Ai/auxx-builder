/**
 * Marks on a plan tied to the grid (improvement log IL-48, `locate_marks`): column marks (C1 …
 * C12) on a key plan, wall or footing marks, each with the grid crossing nearest it. Pure: text
 * runs and gridlines (`./grids.ts`) in page millimetres in, marks with their crossings out.
 *
 * A mark is a phrase matching the pattern whole, outside every grid bubble (a bubble's label is
 * the gridline's name) and inside the area the gridlines span (a schedule's header beside the plan
 * is left out). Its crossing is the nearest one where two gridlines of different directions meet
 * within their drawn lengths; a second crossing nearly as near (within `MARK_SEARCH.ambiguity`)
 * makes the reading ambiguous.
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import type { PdfTextRun } from '../../integrations/pdf/text'
import { boxCenter, boxContains, boxOfPoints, padBox } from './frame'
import { compareGridNames, gridCrossing, type GridReading } from './grids'
import { parseElevationText } from './drawn-lengths'
import { type TextPhrase, textPhrases } from './text-phrases'

export const MARK_SEARCH = Object.freeze({
  /** A crossing counts within this share of a gridline's length past its ends. */
  beyondShare: 0.02,
  /** The second nearest crossing within this factor of the nearest makes a mark ambiguous. */
  ambiguity: 1.25,
  /** The gridlines' area grown by this share of its size takes marks just outside the lines. */
  areaShare: 0.05,
})

/** The default mark pattern: C1, PC12, SW-3, F2A. */
export const DEFAULT_MARK_PATTERN = '[A-Z]{1,3}-?\\d{1,3}[A-Z]?'

export interface GridCrossing {
  /** The two gridline names, numbers first ("7", "F"). */
  grids: [string, string]
  point: Point2
}

export interface MarkReading {
  text: string
  centre: Point2
  box: PdfBox
  crossing: (GridCrossing & { distanceMm: number }) | null
  /**
   * A second grid crossing lies within `MARK_SEARCH.ambiguity` (1.25×) the nearest's distance: the
   * crossing is in doubt, not the mark's text (RY7). `alsoNear` is that second crossing.
   */
  ambiguous: boolean
  alsoNear?: GridCrossing & { distanceMm: number }
}

export interface MarksInput {
  runs: readonly PdfTextRun[]
  grids: readonly GridReading[]
  pattern: RegExp
  box?: PdfBox
}

/** Where gridlines of different directions meet within their drawn lengths, page mm. */
export function gridCrossings(grids: readonly GridReading[]): GridCrossing[] {
  const out: GridCrossing[] = []
  const within = (grid: GridReading, p: Point2) => {
    const dx = grid.end.x - grid.start.x
    const dy = grid.end.y - grid.start.y
    const length2 = dx * dx + dy * dy
    if (length2 < 1e-12) return false
    const t = ((p.x - grid.start.x) * dx + (p.y - grid.start.y) * dy) / length2
    return t >= -MARK_SEARCH.beyondShare && t <= 1 + MARK_SEARCH.beyondShare
  }
  for (let i = 0; i < grids.length; i++)
    for (let k = i + 1; k < grids.length; k++) {
      const a = grids[i]
      const b = grids[k]
      const point = gridCrossing(a, b)
      if (!point || !within(a, point) || !within(b, point)) continue
      const names = [a.name, b.name].sort(compareGridNames) as [string, string]
      out.push({ grids: names, point })
    }
  return out
}

/** The marks of the area with their nearest crossings (see the module comment). */
export function locateMarks(input: MarksInput): { marks: MarkReading[]; outside: number } {
  const crossings = gridCrossings(input.grids)
  const ends = input.grids.flatMap((g) => [g.start, g.end])
  const span = boxOfPoints(ends)
  const slack = span
    ? MARK_SEARCH.areaShare * Math.max(span.maxX - span.minX, span.maxY - span.minY)
    : 0
  const inBubble = (p: Point2) =>
    input.grids.some((g) =>
      g.bubbleCentres.some((c) => Math.hypot(c.x - p.x, c.y - p.y) < g.bubbleRadiusMm),
    )
  const marks: MarkReading[] = []
  let outside = 0
  for (const phrase of textPhrases(input.runs, input.box ? { box: input.box } : {})) {
    const text = phrase.text.trim()
    if (!input.pattern.test(text)) continue
    const centre = boxCenter(phrase.box)
    if (inBubble(centre)) continue
    if (span && !boxContains(padBox(span, slack), centre)) {
      outside++
      continue
    }
    const near = crossings
      .map((c) => ({ ...c, distanceMm: Math.hypot(c.point.x - centre.x, c.point.y - centre.y) }))
      .sort((a, b) => a.distanceMm - b.distanceMm)
    const nearest = near[0] ?? null
    const ambiguous =
      !!nearest &&
      near.length > 1 &&
      near[1].distanceMm < MARK_SEARCH.ambiguity * Math.max(nearest.distanceMm, 1e-6)
    marks.push({
      text,
      centre,
      box: phrase.box,
      crossing: nearest,
      ambiguous,
      ...(ambiguous ? { alsoNear: near[1] } : {}),
    })
  }
  return { marks, outside }
}

/** A mark pattern as given, matched against whole phrases (case ignored); null when no pattern. */
export function markPattern(pattern: string): RegExp | null {
  try {
    return new RegExp(`^(?:${pattern})$`, 'i')
  } catch {
    return null
  }
}

// ── Stacked tags (RY7) ───────────────────────────────────────────────────────────────────────

/**
 * A footing tag drawn as a vertical stack of boxes, read as one tag (RY7): the column type over
 * the footing mark over the top of footing elevation (`C-A` / `F8` / `199'-6"`).
 */
export interface TagStack {
  /** The label boxed over the mark (a column type, `C-A`), as written. */
  above?: string
  /** The elevation boxed under the mark (the top of the footing), as written and in mm. */
  elevation?: { text: string; mm: number }
}

export const TAG_STACK = Object.freeze({
  /** A stacked line's gap to the mark at most this many text heights. */
  gapHeights: 2.5,
  /** Its text height within this share of the mark's. */
  heightShare: 0.5,
})

/** A label boxed over a footing mark: a column type (`C-A`). */
const STACK_LABEL = /^(?=.*[\d-])[A-Z]{1,3}-?[A-Z\d]{1,3}$/i

/**
 * The stack `tag` heads (see `TagStack`): the upright phrase centred under it (its centre within
 * half the wider of the two) and within `TAG_STACK.gapHeights` heights that reads as an elevation
 * in feet and inches, and the label centred over it the same way; null without the elevation.
 */
export function tagStackOf(tag: TextPhrase, phrases: readonly TextPhrase[]): TagStack | null {
  if (Math.abs(tag.dir.x) < 0.99 || tag.dir.x < 0) return null
  const h = tag.height
  const middle = (tag.box.minX + tag.box.maxX) / 2
  const stacked = (other: TextPhrase, gap: number) =>
    other !== tag &&
    other.dir.x > 0.99 &&
    Math.abs(other.height - h) <= TAG_STACK.heightShare * h &&
    gap >= -0.3 * h &&
    gap <= TAG_STACK.gapHeights * h &&
    Math.abs((other.box.minX + other.box.maxX) / 2 - middle) <=
      Math.max(other.box.maxX - other.box.minX, tag.box.maxX - tag.box.minX) / 2
  const nearest = (gapOf: (other: TextPhrase) => number) =>
    phrases
      .filter((other) => stacked(other, gapOf(other)))
      .sort((a, b) => gapOf(a) - gapOf(b))[0] ?? null
  const below = nearest((other) => tag.box.minY - other.box.maxY)
  const text = below?.text.trim() ?? ''
  const elevation = /\d\s*'/.test(text) ? parseElevationText(text) : null
  if (!below || !elevation) return null
  const over = nearest((other) => other.box.minY - tag.box.maxY)
  const label = over?.text.trim() ?? ''
  return {
    ...(STACK_LABEL.test(label) ? { above: label } : {}),
    elevation: { text, mm: Math.round(elevation.mm * 10) / 10 },
  }
}
