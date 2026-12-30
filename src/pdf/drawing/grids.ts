/**
 * Gridlines read from a drawing (improvement plan IM-6, IL-27/IL-38 `read_grids`). Pure: text runs
 * and linework in page millimetres in, gridlines in page millimetres and, with a scale, in real
 * millimetres from an origin at a grid crossing.
 *
 * - **Bubbles:** closed circles of the linework (recognized arcs on one centre and radius whose
 *   sweeps close the circle, as `detectOutline` finds circles), between `GRID_BUBBLE` sizes, with
 *   one short label inside ("7", "B", "3.5", "C.1"). Circles holding two lines of text (section
 *   and detail marks such as 16 over S3.13) are left out.
 * - **Lines:** the straight line leaving a bubble radially, followed outward along its collinear
 *   pieces (dashes bridged) until a gap longer than `GRID_BUBBLE.maxGapMm`. A bubble at the other
 *   end with the same label and on the same line makes one gridline with two bubbles.
 * - **Families and spacings:** parallel gridlines form a family, ordered across it; each pair of
 *   neighbours gets its spacing at the scale, checked against a dimension whose witness points
 *   lie on the two lines.
 * - **Order:** families by their first label (numbers, then letters), and the gridlines family by
 *   family in their order across, so lists read as the bubbles do.
 * - **Origin:** the crossing of two named gridlines, by default the first of each of the first two
 *   families in label order (numbers ascending, then letters).
 */
import { dot, type Point2 } from '../../geometry/vec2'
import { LINEWORK_HATCH, type PageLinework } from '../../integrations/pdf/linework'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import type { PdfTextRun } from '../../integrations/pdf/text'
import { type DimensionReading, type ReadingConfidence } from './dimensions'
import { type DrawingFrame, toReal } from './drawing-frame'
import { boxContains, normalOfRadians, padBox } from './frame'
import { type SegmentIndex, segmentIndex } from './segment-index'
import { phraseCentre, type TextPhrase, textPhrases } from './text-phrases'

/** Bubble sizes and line following, paper mm. */
export const GRID_BUBBLE = Object.freeze({
  minRadiusMm: 1.5,
  maxRadiusMm: 15,
  /** Arcs whose sweeps add up to this share of a turn close a circle. */
  closedShare: 0.95,
  /** The longest gap bridged when following a gridline's pieces. */
  maxGapMm: 25,
})

/** A label a grid bubble holds: 7, 12, 3.5, B, AA, C.1, C1, B-2. */
const GRID_LABEL = /^(?:[A-Z]{1,2}(?:[.\-]?\d{1,2}(?:\.\d+)?)?|\d{1,3}(?:\.\d+)?[A-Z]?)$/

/** A circle found in the linework, page mm. */
export interface DrawnCircle {
  center: Point2
  radiusMm: number
}

/** One gridline as read, page mm. */
export interface GridReading {
  name: string
  /** The end without a bubble (or the second bubble), page mm. */
  start: Point2
  /** The bubble end, page mm. */
  end: Point2
  bubbles: 'end' | 'both'
  /** The bubbles' centres and radius, page mm. */
  bubbleCentres: Point2[]
  bubbleRadiusMm: number
  /** The label as the page writes it. */
  text: string
  /** Whether a line was found leaving the bubble (else the line is only the bubble's axis). */
  lineFound: boolean
  confidence: ReadingConfidence
}

/** A neighbour spacing in a family. */
export interface GridSpacing {
  from: string
  to: string
  /** Distance between the two parallel lines on paper, mm. */
  paperMm: number
  /** At the scale, mm; null without one. */
  spacingMm: number | null
  /** The dimension whose witness points lie on the two lines. */
  dimension: { text: string; valueMm: number; textBox: PdfBox } | null
  /** The spacing agrees with that dimension within `SPACING_AGREEMENT`; null without one. */
  agrees: boolean | null
}

export interface GridFamily {
  /** The direction of the family's lines, radians in [0, π). */
  angleRad: number
  names: string[]
  spacings: GridSpacing[]
}

export interface GridsResult {
  grids: GridReading[]
  families: GridFamily[]
  /** The crossing the real coordinates are measured from, or null (fewer than two families). */
  origin: { grids: [string, string]; point: Point2 } | null
  /** Bubbles found without a usable label or line, for the agent to check. */
  skipped: { text: string; center: Point2; reason: string }[]
  /** Names read more than once on different lines (two views of the grid on one page). */
  duplicates: string[]
}

/** A spacing agrees with its dimension within 0.5 % or 25 mm (1"). */
const SPACING_AGREEMENT = { share: 0.005, mm: 25 }

export interface ReadGridsInput {
  runs: readonly PdfTextRun[]
  linework: PageLinework | null
  box?: PdfBox
  /** Dimension readings of the same area, for the spacing check. */
  dimensions?: readonly DimensionReading[]
  /** Real mm per paper mm; null: spacings in paper only. */
  ratio?: number | null
  /** The names of the two gridlines whose crossing is the origin. */
  origin?: [string, string]
  index?: SegmentIndex
}

/** Full circles of the linework within `box`, from arcs on one centre and radius. */
export function drawnCircles(linework: PageLinework, box?: PdfBox): DrawnCircle[] {
  const groups: { cx: number; cy: number; r: number; sweep: number; n: number }[] = []
  for (const arc of linework.arcs) {
    const r = arc.radiusMm
    if (r < GRID_BUBBLE.minRadiusMm || r > GRID_BUBBLE.maxRadiusMm) continue
    if (box && !boxContains(box, arc.center)) continue
    const tol = 0.05 * r + 0.05
    const group = groups.find(
      (g) =>
        Math.hypot(g.cx / g.n - arc.center.x, g.cy / g.n - arc.center.y) < tol &&
        Math.abs(g.r / g.n - r) < tol,
    )
    if (group) {
      group.cx += arc.center.x
      group.cy += arc.center.y
      group.r += r
      group.sweep += Math.abs(arc.sweep)
      group.n++
    } else groups.push({ cx: arc.center.x, cy: arc.center.y, r, sweep: Math.abs(arc.sweep), n: 1 })
  }
  return groups
    .filter((g) => g.sweep >= 2 * Math.PI * GRID_BUBBLE.closedShare)
    .map((g) => ({ center: { x: g.cx / g.n, y: g.cy / g.n }, radiusMm: g.r / g.n }))
}

/** Natural label order: numbers by value first, then letters. */
export function compareGridNames(a: string, b: string): number {
  const na = Number(a)
  const nb = Number(b)
  const numA = Number.isFinite(na)
  const numB = Number.isFinite(nb)
  if (numA && numB) return na - nb
  if (numA !== numB) return numA ? -1 : 1
  return a.localeCompare(b, 'en', { numeric: true })
}

interface Bubble {
  circle: DrawnCircle
  text: string
}

interface Ray {
  bubble: Bubble
  dir: Point2
  /** Distance from the bubble's centre to the far end of the line. */
  length: number
  found: boolean
}

/** The gridlines of the page's area (see the module comment). */
export function readGrids(input: ReadGridsInput): GridsResult {
  const skipped: GridsResult['skipped'] = []
  if (!input.linework) return emptyResult(skipped)
  const linework = input.linework
  const index = input.index ?? segmentIndex(linework, { box: input.box && padBox(input.box, 200) })
  const phrases = textPhrases(input.runs, input.box ? { box: input.box } : {})
  // Bubbles: circles with one label inside.
  const bubbles: Bubble[] = []
  for (const circle of drawnCircles(linework, input.box)) {
    const inside = phrases.filter((p) => {
      const c = phraseCentre(p)
      return Math.hypot(c.x - circle.center.x, c.y - circle.center.y) < circle.radiusMm * 0.85
    })
    if (inside.length === 0) continue
    const text = inside.map((p) => p.text).join(' ')
    if (inside.length > 1) {
      skipped.push({ text, center: circle.center, reason: 'more than one line of text' })
      continue
    }
    const label = text.replace(/\s+/g, '').toUpperCase()
    if (!GRID_LABEL.test(label) || inside[0].height < 0.3 * circle.radiusMm) {
      skipped.push({ text, center: circle.center, reason: 'not a grid label' })
      continue
    }
    bubbles.push({ circle, text: label })
  }
  // Each bubble's line.
  const all = bubbles.map((bubble) => rayOf(bubble, index))
  const rays: Ray[] = []
  for (const ray of all) {
    // A view title's number: its underline leaves the circle with the title written on it.
    if (ray.found && titleAlong(ray, phrases)) {
      skipped.push({
        text: ray.bubble.text,
        center: ray.bubble.circle.center,
        reason: 'view title',
      })
      continue
    }
    rays.push(ray)
  }
  // Bubbles without a line take the direction of a family member's line across their row.
  for (let i = rays.length - 1; i >= 0; i--) {
    const ray = rays[i]
    if (ray.found) continue
    const guess = rowDirection(ray, rays)
    if (guess) {
      ray.dir = guess.dir
      ray.length = guess.length
    } else {
      skipped.push({ text: ray.bubble.text, center: ray.bubble.circle.center, reason: 'no line' })
      rays.splice(i, 1)
    }
  }
  // One gridline per ray, or per two facing rays with the same label on one line.
  const grids: GridReading[] = []
  const used = new Set<number>()
  rays.forEach((ray, i) => {
    if (used.has(i)) return
    used.add(i)
    const { center, radiusMm } = ray.bubble.circle
    const end = { x: center.x + ray.dir.x * radiusMm, y: center.y + ray.dir.y * radiusMm }
    let start = { x: center.x + ray.dir.x * ray.length, y: center.y + ray.dir.y * ray.length }
    const centres = [center]
    const partner = rays.findIndex(
      (other, k) =>
        k !== i &&
        !used.has(k) &&
        other.bubble.text === ray.bubble.text &&
        dot(other.dir, ray.dir) < -0.999 &&
        Math.abs(
          (other.bubble.circle.center.x - center.x) * ray.dir.y -
            (other.bubble.circle.center.y - center.y) * ray.dir.x,
        ) <
          0.5 * radiusMm,
    )
    if (partner >= 0) {
      used.add(partner)
      const other = rays[partner].bubble.circle
      centres.push(other.center)
      start = {
        x: other.center.x - ray.dir.x * other.radiusMm,
        y: other.center.y - ray.dir.y * other.radiusMm,
      }
    }
    grids.push({
      name: ray.bubble.text,
      start,
      end,
      bubbles: partner >= 0 ? 'both' : 'end',
      bubbleCentres: centres,
      bubbleRadiusMm: radiusMm,
      text: ray.bubble.text,
      lineFound: ray.found || (partner >= 0 && rays[partner].found),
      confidence: ray.found ? 'high' : 'low',
    })
  })
  const counts = new Map<string, number>()
  for (const grid of grids) counts.set(grid.name, (counts.get(grid.name) ?? 0) + 1)
  const duplicates = [...counts].filter(([, n]) => n > 1).map(([name]) => name)
  // Families numbers first, then letters (by their first name); the gridlines family by family,
  // each across by position as the bubbles read.
  const ordered = familiesOf(grids, input.dimensions ?? [], input.ratio ?? null).sort((a, b) =>
    compareGridNames(a.members[0]?.name ?? '', b.members[0]?.name ?? ''),
  )
  const families = ordered.map((o) => o.family)
  const listed = new Set<GridReading>()
  const sortedGrids: GridReading[] = []
  for (const { members } of ordered)
    for (const grid of members)
      if (!listed.has(grid)) {
        listed.add(grid)
        sortedGrids.push(grid)
      }
  for (const grid of grids) if (!listed.has(grid)) sortedGrids.push(grid)
  grids.splice(0, grids.length, ...sortedGrids)
  // Families whose spacings all agree with their dimensions raise their members' confidence.
  for (const family of families)
    for (const name of family.names) {
      const grid = grids.find((g) => g.name === name)
      if (!grid) continue
      const checks = family.spacings.filter((s) => s.from === name || s.to === name)
      if (checks.some((s) => s.agrees === false)) grid.confidence = 'medium'
    }
  const origin = originOf(grids, families, input.origin)
  return { grids, families, origin, skipped, duplicates }
}

const emptyResult = (skipped: GridsResult['skipped']): GridsResult => ({
  grids: [],
  families: [],
  origin: null,
  skipped,
  duplicates: [],
})

/** The line leaving a bubble radially, followed outward (see the module comment). */
function rayOf(bubble: Bubble, index: SegmentIndex): Ray {
  const { center, radiusMm: r } = bubble.circle
  const lw = index.linework
  const c = lw.coords
  const near = index.query({
    minX: center.x - 2.5 * r,
    minY: center.y - 2.5 * r,
    maxX: center.x + 2.5 * r,
    maxY: center.y + 2.5 * r,
  })
  const candidates: { dir: Point2; start: number }[] = []
  for (const i of near) {
    if (lw.segmentFlags[i] & LINEWORK_HATCH || lw.segmentArcs[i] >= 0) continue
    const a = { x: c[4 * i], y: c[4 * i + 1] }
    const b = { x: c[4 * i + 2], y: c[4 * i + 3] }
    const da = Math.hypot(a.x - center.x, a.y - center.y)
    const db = Math.hypot(b.x - center.x, b.y - center.y)
    const [inner, outer, dIn] = da < db ? [a, b, da] : [b, a, db]
    // Starts at or just outside the circle and points away from its centre.
    if (dIn < r * 0.9 || dIn > r * 2.2) continue
    const len = Math.hypot(outer.x - inner.x, outer.y - inner.y)
    if (len < 0.3 * r) continue
    const dir = { x: (outer.x - inner.x) / len, y: (outer.y - inner.y) / len }
    const off = Math.abs((inner.x - center.x) * dir.y - (inner.y - center.y) * dir.x)
    if (off > 0.12 * r + 0.1) continue
    if (dot({ x: inner.x - center.x, y: inner.y - center.y }, dir) <= 0) continue
    candidates.push({ dir, start: dIn })
  }
  candidates.sort((p, q) => p.start - q.start)
  // A line running on through the circle (a wall line under a beam mark) is no gridline.
  const best = candidates.find((k) => !passesThrough(index, near, center, k.dir, r))
  if (!best) return { bubble, dir: { x: 0, y: -1 }, length: r, found: false }
  return { bubble, dir: best.dir, length: follow(index, center, best.dir, r), found: true }
}

/** Whether a piece on the line through `center` along `dir` lies inside the circle or behind it. */
function passesThrough(
  index: SegmentIndex,
  near: readonly number[],
  center: Point2,
  dir: Point2,
  r: number,
): boolean {
  const c = index.linework.coords
  const tol = Math.max(0.1 * r, 0.2)
  for (const i of near) {
    if (index.linework.segmentArcs[i] >= 0) continue
    const a = { x: c[4 * i] - center.x, y: c[4 * i + 1] - center.y }
    const b = { x: c[4 * i + 2] - center.x, y: c[4 * i + 3] - center.y }
    if (Math.abs(a.x * dir.y - a.y * dir.x) > tol || Math.abs(b.x * dir.y - b.y * dir.x) > tol)
      continue
    const t0 = Math.min(dot(a, dir), dot(b, dir))
    const t1 = Math.max(dot(a, dir), dot(b, dir))
    if (t0 < 0.5 * r && t1 > -1.5 * r) return true
  }
  return false
}

/** How far the collinear pieces from `center` along `dir` reach, gaps up to `maxGapMm` bridged. */
function follow(index: SegmentIndex, center: Point2, dir: Point2, r: number): number {
  const c = index.linework.coords
  const tol = Math.max(0.1 * r, 0.2)
  const pieces: [number, number][] = []
  // Walk outward in windows so a long line does not query the whole page at once.
  let reach = r
  const window = 200
  for (let from = 0; from < 5000; from += window) {
    const p = { x: center.x + dir.x * from, y: center.y + dir.y * from }
    const q = { x: center.x + dir.x * (from + window), y: center.y + dir.y * (from + window) }
    const found = index.query({
      minX: Math.min(p.x, q.x) - tol,
      minY: Math.min(p.y, q.y) - tol,
      maxX: Math.max(p.x, q.x) + tol,
      maxY: Math.max(p.y, q.y) + tol,
    })
    for (const i of found) {
      const a = { x: c[4 * i] - center.x, y: c[4 * i + 1] - center.y }
      const b = { x: c[4 * i + 2] - center.x, y: c[4 * i + 3] - center.y }
      if (Math.abs(a.x * dir.y - a.y * dir.x) > tol || Math.abs(b.x * dir.y - b.y * dir.x) > tol)
        continue
      const ta = dot(a, dir)
      const tb = dot(b, dir)
      if (Math.max(ta, tb) <= 0) continue
      pieces.push([Math.min(ta, tb), Math.max(ta, tb)])
    }
    pieces.sort((x, y) => x[0] - y[0])
    let stopped = false
    reach = r
    for (const [t0, t1] of pieces) {
      if (t0 > reach + GRID_BUBBLE.maxGapMm) {
        stopped = true
        break
      }
      reach = Math.max(reach, t1)
    }
    if (stopped || reach < from + window - GRID_BUBBLE.maxGapMm) break
  }
  return reach
}

/** Whether a phrase of words runs along the ray's line just beside it near the bubble (a title). */
function titleAlong(ray: Ray, phrases: readonly TextPhrase[]): boolean {
  const { center, radiusMm: r } = ray.bubble.circle
  const d = ray.dir
  return phrases.some((p) => {
    if (p.text.length < 6 || Math.abs(p.dir.x * d.x + p.dir.y * d.y) < 0.99) return false
    const rel = { x: p.start.x - center.x, y: p.start.y - center.y }
    const along = rel.x * d.x + rel.y * d.y
    const aside = Math.abs(rel.x * d.y - rel.y * d.x)
    return along > 0 && along < 4 * r && aside < 2 * r && along < ray.length
  })
}

/**
 * For a bubble without a line: the direction of the found lines of bubbles in its row (bubbles
 * lined up across the line direction), and their length.
 */
function rowDirection(ray: Ray, rays: readonly Ray[]): { dir: Point2; length: number } | null {
  const c = ray.bubble.circle.center
  for (const other of rays) {
    if (!other.found) continue
    const o = other.bubble.circle.center
    const along = Math.abs((o.x - c.x) * other.dir.x + (o.y - c.y) * other.dir.y)
    if (along < ray.bubble.circle.radiusMm) return { dir: other.dir, length: other.length }
  }
  return null
}

/** The direction of a gridline, radians in [0, π). */
function angleOf(grid: GridReading): number {
  let a = Math.atan2(grid.end.y - grid.start.y, grid.end.x - grid.start.x) % Math.PI
  if (a < 0) a += Math.PI
  return a
}

const ANGLE_TOLERANCE = (1 * Math.PI) / 180

/** Parallel gridlines in families, ordered across, with their spacings and their readings. */
function familiesOf(
  grids: readonly GridReading[],
  dimensions: readonly DimensionReading[],
  ratio: number | null,
): { family: GridFamily; members: GridReading[] }[] {
  const families: { angle: number; members: GridReading[] }[] = []
  for (const grid of grids) {
    const angle = angleOf(grid)
    const family = families.find((f) => {
      const d = Math.abs(f.angle - angle)
      return Math.min(d, Math.PI - d) < ANGLE_TOLERANCE
    })
    if (family) family.members.push(grid)
    else families.push({ angle, members: [grid] })
  }
  const runs: { angle: number; members: GridReading[] }[] = []
  for (const { angle, members } of families)
    for (const view of byView(members, angle)) {
      // A name read again across the family starts another view's run (two elevations side by side).
      const normal = normalOfRadians(angle)
      const sorted = [...view].sort((a, b) => dot(a.end, normal) - dot(b.end, normal))
      let run: GridReading[] = []
      for (const grid of sorted) {
        if (run.some((g) => g.name === grid.name)) {
          runs.push({ angle, members: run })
          run = []
        }
        run.push(grid)
      }
      runs.push({ angle, members: run })
    }
  return runs.map(({ angle, members }) => {
    const normal = normalOfRadians(angle)
    const across = (g: GridReading) => dot(g.end, normal)
    const ordered = [...members].sort((a, b) => across(a) - across(b))
    // Order so that the first name in label order comes first.
    if (
      ordered.length > 1 &&
      compareGridNames(ordered[0].name, ordered[ordered.length - 1].name) > 0
    )
      ordered.reverse()
    const spacings: GridSpacing[] = []
    for (let k = 1; k < ordered.length; k++) {
      const a = ordered[k - 1]
      const b = ordered[k]
      const paperMm = Math.abs(across(b) - across(a))
      const dimension = dimensionBetween(a, b, dimensions)
      const spacingMm = ratio ? paperMm * ratio : null
      spacings.push({
        from: a.name,
        to: b.name,
        paperMm,
        spacingMm,
        dimension: dimension
          ? { text: dimension.text, valueMm: dimension.valueMm, textBox: dimension.textBox }
          : null,
        agrees:
          dimension && spacingMm !== null
            ? Math.abs(spacingMm - dimension.valueMm) <=
              Math.max(SPACING_AGREEMENT.mm, SPACING_AGREEMENT.share * dimension.valueMm)
            : null,
      })
    }
    return {
      family: { angleRad: angle, names: ordered.map((g) => g.name), spacings },
      members: ordered,
    }
  })
}

/**
 * Parallel gridlines split by drawing: two belong together when a bubble of each lies in one row
 * across the lines (within three radii along them), or when their lines start and end alike.
 */
function byView(members: readonly GridReading[], angle: number): GridReading[][] {
  const dir = { x: Math.cos(angle), y: Math.sin(angle) }
  const parent = members.map((_, i) => i)
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])))
  const along = (g: GridReading) => g.bubbleCentres.map((c) => dot(c, dir))
  const span = (g: GridReading) => [dot(g.start, dir), dot(g.end, dir)].sort((a, b) => a - b)
  for (let i = 0; i < members.length; i++)
    for (let k = i + 1; k < members.length; k++) {
      const a = members[i]
      const b = members[k]
      const tol = 3 * Math.max(a.bubbleRadiusMm, b.bubbleRadiusMm)
      const row = along(a).some((p) => along(b).some((q) => Math.abs(p - q) < tol))
      const [a0, a1] = span(a)
      const [b0, b1] = span(b)
      const alike = Math.abs(a0 - b0) < 2 * tol && Math.abs(a1 - b1) < 2 * tol
      if (row || alike) parent[root(i)] = root(k)
    }
  const groups = new Map<number, GridReading[]>()
  members.forEach((g, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), g]))
  return [...groups.values()]
}

/** Distance from `p` to the infinite line of `grid`. */
function offLine(grid: GridReading, p: Point2): number {
  const dx = grid.end.x - grid.start.x
  const dy = grid.end.y - grid.start.y
  const len = Math.hypot(dx, dy) || 1
  return Math.abs((p.x - grid.start.x) * dy - (p.y - grid.start.y) * dx) / len
}

/** The dimension whose witness points lie one on each of two gridlines. */
function dimensionBetween(
  a: GridReading,
  b: GridReading,
  dimensions: readonly DimensionReading[],
): DimensionReading | null {
  const tol = Math.max(0.5, a.bubbleRadiusMm * 0.15)
  let best: DimensionReading | null = null
  for (const d of dimensions) {
    if (!d.witness) continue
    const [p, q] = d.witness
    const fits =
      (offLine(a, p) < tol && offLine(b, q) < tol) || (offLine(a, q) < tol && offLine(b, p) < tol)
    if (fits && (!best || d.confidence === 'high')) best = d
  }
  return best
}

/** The crossing of two non-parallel gridlines, page mm. */
export function gridCrossing(a: GridReading, b: GridReading): Point2 | null {
  const d1 = { x: a.end.x - a.start.x, y: a.end.y - a.start.y }
  const d2 = { x: b.end.x - b.start.x, y: b.end.y - b.start.y }
  const den = d1.x * d2.y - d1.y * d2.x
  const scale = Math.hypot(d1.x, d1.y) * Math.hypot(d2.x, d2.y)
  if (Math.abs(den) < 1e-9 * scale) return null
  const t = ((b.start.x - a.start.x) * d2.y - (b.start.y - a.start.y) * d2.x) / den
  return { x: a.start.x + d1.x * t, y: a.start.y + d1.y * t }
}

/** The origin crossing: the names asked for, else the first gridline of each of two families. */
function originOf(
  grids: readonly GridReading[],
  families: readonly GridFamily[],
  names: [string, string] | undefined,
): GridsResult['origin'] {
  const byName = (name: string) => grids.find((g) => g.name === name.trim().toUpperCase())
  if (names) {
    const a = byName(names[0])
    const b = byName(names[1])
    const point = a && b ? gridCrossing(a, b) : null
    return a && b && point ? { grids: [a.name, b.name], point } : null
  }
  const firsts = families
    .filter((f) => f.names.length > 0)
    .map((f) => [...f.names].sort(compareGridNames)[0])
    .sort(compareGridNames)
  for (let i = 0; i < firsts.length; i++)
    for (let k = i + 1; k < firsts.length; k++) {
      const a = byName(firsts[i])
      const b = byName(firsts[k])
      const point = a && b ? gridCrossing(a, b) : null
      if (a && b && point) return { grids: [a.name, b.name], point }
    }
  return null
}

/** A gridline in real millimetres in `frame` (start and end), or null without a scale. */
export function gridInReal(
  grid: GridReading,
  frame: DrawingFrame,
): { start: Point2; end: Point2 } | null {
  const start = toReal(frame, grid.start)
  const end = toReal(frame, grid.end)
  return start && end ? { start, end } : null
}
