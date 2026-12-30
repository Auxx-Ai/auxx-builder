/**
 * The pure parts of Project › Levels and grids' grid section: the diagram's geometry, the view
 * counts by line and why no grid can be shown.
 */
import type { LevelReviewGrid, LevelReviewState } from './level-review-port'

/** The diagram's sizes (px of its view box) and how it treats angled wings. */
export const GRID_DIAGRAM = Object.freeze({
  width: 360,
  minHeight: 120,
  maxHeight: 240,
  /** Room around the lines for their bubbles. */
  marginPx: 20,
  /** From a line's end to its bubble's centre. */
  bubbleOffsetPx: 8,
  bubbleRadiusPx: 8,
  /** Labels of one family closer than this are left out (the table lists every line). */
  minLabelGapPx: 14,
  /** Families closer than this meet too far away to bound each other's lines. */
  minCrossingDeg: 15,
  /** How far from the grid's middle a line reaches, in spans of its widest family. */
  reachSpans: 1.5,
  /** Past its last crossing a line runs this share of the span. */
  overshootSpans: 0.06,
  /** The least a line is drawn, in spans. */
  minLengthSpans: 0.25,
  /** The span of a grid with one line, real mm. */
  loneSpanMm: 1000,
})

/** A family as the diagram reads it: the saved grid's or the proposed one's. */
export interface GridDiagramFamily {
  /** Degrees; the line's direction, with the page's Y up. */
  angleDeg: number
  lines: readonly { name: string; offsetMm: number }[]
}

export interface GridDiagramLine {
  name: string
  x1: number
  y1: number
  x2: number
  y2: number
  labelX: number
  labelY: number
  /** False where the label would sit on a neighbour's. */
  labelShown: boolean
}

/** The diagram in view box px, Y down. */
export interface GridDiagram {
  width: number
  height: number
  lines: GridDiagramLine[]
}

interface Vec {
  x: number
  y: number
}

const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]!
}

/**
 * The families' lines at their offsets and angles, scaled to fit (see `GRID_DIAGRAM`). The saved
 * grid has no ends for its lines, so each runs between its crossings with the other families; a
 * wing at a small angle would meet them far away, so what is out of reach of the grid's middle is
 * cut. Null with no lines.
 */
export function gridDiagramOf(families: readonly GridDiagramFamily[]): GridDiagram | null {
  const placed = families
    .filter((family) => family.lines.length)
    .map((family) => {
      const rad = (family.angleDeg * Math.PI) / 180
      return {
        angleDeg: family.angleDeg,
        direction: { x: Math.cos(rad), y: Math.sin(rad) },
        normal: { x: -Math.sin(rad), y: Math.cos(rad) },
        lines: family.lines,
      }
    })
  if (!placed.length) return null
  const widest = Math.max(
    ...placed.map((family) => {
      const offsets = family.lines.map((line) => line.offsetMm)
      return Math.max(...offsets) - Math.min(...offsets)
    }),
  )
  const span = widest > 0 ? widest : GRID_DIAGRAM.loneSpanMm
  // Each line's crossings with the other families, along its own direction.
  const crossingPoints: Vec[] = []
  const alongOf = new Map<string, number[]>()
  const keyOf = (family: number, line: number) => `${family}:${line}`
  placed.forEach((a, i) => {
    placed.forEach((b, j) => {
      if (j <= i) return
      const apart = Math.abs(((a.angleDeg - b.angleDeg) % 180) + 180) % 180
      if (Math.min(apart, 180 - apart) < GRID_DIAGRAM.minCrossingDeg) return
      const det = a.normal.x * b.normal.y - a.normal.y * b.normal.x
      a.lines.forEach((lineA, m) => {
        b.lines.forEach((lineB, n) => {
          const point = {
            x: (lineA.offsetMm * b.normal.y - lineB.offsetMm * a.normal.y) / det,
            y: (a.normal.x * lineB.offsetMm - b.normal.x * lineA.offsetMm) / det,
          }
          crossingPoints.push(point)
          const along = (key: string, direction: Vec) => {
            const t = point.x * direction.x + point.y * direction.y
            const list = alongOf.get(key)
            if (list) list.push(t)
            else alongOf.set(key, [t])
          }
          along(keyOf(i, m), a.direction)
          along(keyOf(j, n), b.direction)
        })
      })
    })
  })
  const feet = placed.flatMap((family) =>
    family.lines.map((line) => ({
      x: family.normal.x * line.offsetMm,
      y: family.normal.y * line.offsetMm,
    })),
  )
  const about = crossingPoints.length ? crossingPoints : feet
  const middle = { x: median(about.map((p) => p.x)), y: median(about.map((p) => p.y)) }
  const reach = GRID_DIAGRAM.reachSpans * span
  const least = GRID_DIAGRAM.minLengthSpans * span
  const overshoot = GRID_DIAGRAM.overshootSpans * span
  const ends = placed.flatMap((family, i) =>
    family.lines.map((line, m) => {
      const closest = middle.x * family.direction.x + middle.y * family.direction.y
      const ts = alongOf.get(keyOf(i, m))
      const clamp = (t: number) => Math.min(closest + reach, Math.max(closest - reach, t))
      let from = ts ? clamp(Math.min(...ts)) : closest - span / 2
      let to = ts ? clamp(Math.max(...ts)) : closest + span / 2
      if (to - from < least) {
        const at = (from + to) / 2
        from = at - least / 2
        to = at + least / 2
      }
      const point = (t: number): Vec => ({
        x: family.normal.x * line.offsetMm + family.direction.x * t,
        y: family.normal.y * line.offsetMm + family.direction.y * t,
      })
      return {
        family: i,
        name: line.name,
        a: point(from - overshoot),
        b: point(to + overshoot),
      }
    }),
  )
  const xs = ends.flatMap((end) => [end.a.x, end.b.x])
  const ys = ends.flatMap((end) => [end.a.y, end.b.y])
  const minX = Math.min(...xs)
  const minY = Math.min(...ys)
  const boundsX = Math.max(...xs) - minX
  const boundsY = Math.max(...ys) - minY
  const { width, minHeight, maxHeight, marginPx, bubbleOffsetPx, minLabelGapPx } = GRID_DIAGRAM
  const innerWidth = width - 2 * marginPx
  const height = Math.min(
    maxHeight,
    Math.max(minHeight, 2 * marginPx + (innerWidth * boundsY) / Math.max(boundsX, 1e-6)),
  )
  const innerHeight = height - 2 * marginPx
  const scale = Math.min(
    innerWidth / Math.max(boundsX, 1e-6),
    innerHeight / Math.max(boundsY, 1e-6),
  )
  const shiftX = marginPx + (innerWidth - boundsX * scale) / 2
  const shiftY = marginPx + (innerHeight - boundsY * scale) / 2
  // The page's Y is up, the picture's down.
  const screen = (p: Vec): Vec => ({
    x: shiftX + (p.x - minX) * scale,
    y: height - shiftY - (p.y - minY) * scale,
  })
  const lines: GridDiagramLine[] = []
  placed.forEach((_, i) => {
    const drawn = ends
      .filter((end) => end.family === i)
      .map((end) => {
        const a = screen(end.a)
        const b = screen(end.b)
        const dx = b.x - a.x
        const dy = b.y - a.y
        // One side for a whole family: the left end of a flat line, the top end of a steep one.
        const flat = Math.abs(dx) >= Math.abs(dy)
        const start = flat ? dx >= 0 : dy >= 0
        const head = start ? a : b
        const tail = start ? b : a
        const length = Math.hypot(dx, dy) || 1
        return {
          name: end.name,
          a,
          b,
          labelX: head.x + ((head.x - tail.x) / length) * bubbleOffsetPx,
          labelY: head.y + ((head.y - tail.y) / length) * bubbleOffsetPx,
        }
      })
      .sort((p, q) => p.labelX - q.labelX || p.labelY - q.labelY)
    let shownAt: Vec | null = null
    for (const line of drawn) {
      const here: Vec = { x: line.labelX, y: line.labelY }
      const labelShown =
        !shownAt || Math.hypot(here.x - shownAt.x, here.y - shownAt.y) >= minLabelGapPx
      if (labelShown) shownAt = here
      lines.push({
        name: line.name,
        x1: line.a.x,
        y1: line.a.y,
        x2: line.b.x,
        y2: line.b.y,
        labelX: line.labelX,
        labelY: line.labelY,
        labelShown,
      })
    }
  })
  return { width, height, lines }
}

/** A gridline's name as the review keys it (`foldGridName`; the page may not import the PDF side). */
const foldedName = (name: string) => name.trim().replace(/\s+/g, ' ').toUpperCase()

/** How many plan views read each line of the review's grid; `viewCountOfLine` reads it. */
export function gridLineViewCounts(grid: LevelReviewGrid): ReadonlyMap<string, number> {
  return new Map(
    grid.families.flatMap((family) =>
      family.lines.map((line) => [foldedName(line.name), line.views] as const),
    ),
  )
}

/** A line's view count by its name as saved, which may be written otherwise; 0 when unread. */
export const viewCountOfLine = (counts: ReadonlyMap<string, number>, name: string): number =>
  counts.get(foldedName(name)) ?? 0

const sheets = (count: number) => `${count} sheet${count === 1 ? '' : 's'}`

/** Why the project has no grid to show, saved or proposed (the state of the review). */
export function gridEmptyReason(state: LevelReviewState): string {
  if (state.state === 'unavailable')
    return 'No project grid saved, and the drawing index that would propose one is not available here.'
  if (state.state === 'loading') return 'Reading the drawing index for a proposed grid…'
  const { status, grid } = state.review
  if (grid) return 'Reading the drawing index for a proposed grid…'
  if (status.state === 'none') return 'No project grid yet: the project has no sheets to read.'
  if (status.state === 'not-indexed')
    return 'No project grid yet: the sheets are not indexed on this device.'
  const need =
    'no plan view read so far has a scale and gridlines that cross, with names the other views share'
  return status.state === 'indexing'
    ? `No project grid yet: ${need}. ${sheets(status.indexing)} still indexing.`
    : `No project grid yet: ${need}.`
}

/** The warning while sheets are indexing (LR6), or null. */
export const gridIndexingWarning = (indexing: number): string | null =>
  indexing > 0
    ? `${sheets(indexing)} still indexing: they will not refine the grid once it is confirmed.`
    : null
