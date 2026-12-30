/**
 * Beams from their tags: a beam tag of a beam schedule ("B12") stands beside or inside its beam,
 * drawn as two parallel edges spaced at the beam's width. Per tag, the reader takes the pair of
 * parallel lines spaced at the schedule's width (paper mm from the view's scale) nearest the tag,
 * the strip between them split where a column (a filled shape, or a small closed outline) crosses
 * it, and keeps the segment holding the tag. Tags of one mark placing the same run are one beam; a
 * tag it cannot place is listed with why.
 *
 * What the session's page helper got wrong, and what this does instead:
 *
 * - **Dashed edges** (beams below the slab) are pieces on one line: joined lines of the linework
 *   (`segmentLines`) and collinear pieces apart by less than `BEAM_SEARCH.dashGapMm` are one edge,
 *   `dashed` when the style says so or the edge bridges gaps (the helper read the style alone, and
 *   some dashed edges carry none).
 * - **Long lines** are kept whatever their length. The helper dropped lines over 1300 pt (458 mm)
 *   to leave out sheet borders and match lines; with them went B60's edge, one line running the
 *   length of the floor. A border never pairs with a line at a beam's width beside a tag, and a
 *   continuous edge is cut to the beam by the columns and the other edge.
 * - **Continuous lines serving several tags**: lines are never consumed; each tag pairs on its own.
 * - **Slanted beams**: every test is in the strip's own frame, at any angle.
 *
 * Pure: page millimetres in, page millimetres out.
 */
import { cross, dot, sub, type Point2 } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import { LINEWORK_CURVE, LINEWORK_HATCH, type PageLinework } from '../../integrations/pdf/linework'
import { pageGeometry } from './geometry'
import { boxGrid, isMaskFill } from './tag-objects'

/** The reader's tolerances, paper mm unless named otherwise. */
export const BEAM_SEARCH = Object.freeze({
  /** Edges farther than this from the tag (to the strip) are not its beam. */
  maxDistanceMm: 15,
  /** The drawn width may differ from the schedule's by this share, at least `minWidthToleranceMm`. */
  widthTolerance: 0.12,
  minWidthToleranceMm: 0.3,
  /** Parallel within this angle, degrees. */
  parallelDeg: 1.5,
  /** Pieces on one line apart by at most this are one edge (dashes). */
  dashGapMm: 1.8,
  /** A gap at least this long makes an edge dashed. */
  minDashGapMm: 0.2,
  /** Lines shorter than this are no edges (ticks, arrowheads). */
  minLineMm: 1.5,
  /** The two edges overlap along the beam by at least this many widths. */
  minOverlapWidths: 1.5,
  /** A tag not written along its beam is this much farther (it may be the other beam's). */
  crossTagPenaltyMm: 2,
  /** A tag written along the strip within this angle is along it, degrees. */
  alongTagDeg: 10,
  /** Without a schedule width, real widths taken as beams, mm. */
  realWidthRangeMm: Object.freeze([150, 1500] as const),
  /** Without a scale either, paper widths taken as beams, mm. */
  paperWidthRangeMm: Object.freeze([1, 10] as const),
  /** An obstacle covering more than this share of the strip is the beam itself (a fill), not a column. */
  maxObstacleShare: 0.6,
  /** A fill or outline crosses the strip when it spans this share of its width… */
  minObstacleSpan: 0.9,
  /**
   * …and stands out past one edge at least by this much (a beam drawn filled, or as closed
   * rectangles between its columns, is not cut by its own pieces)…
   */
  pastEdgesMm: 0.25,
  /** …or is at most this many beam widths long along it. */
  maxColumnWidths: 3,
  /** Two placements of one mark are one beam when their segments overlap by this share. */
  sameRunShare: 0.5,
})

/** A beam tag to place. */
export interface BeamTag {
  id: string
  mark: string
  boxMm: PdfBox
  /** Its reading direction, degrees counterclockwise (0 when absent). */
  angleDeg?: number
  /** The schedule's width and depth, real mm; null when the schedule gives none. */
  widthMm: number | null
  depthMm?: number | null
  /** The schedule's depth as written when it is no length ("VARIES"): the depth is needed. */
  depthVaries?: string
  /** Real mm per paper mm where the tag is (its view's scale), or null. */
  ratio: number | null
}

/** A straight line of the drawing that may be a beam edge, page mm. */
export interface BeamEdgeLine {
  a: Point2
  b: Point2
  dashed: boolean
}

/** A filled shape or small closed outline that may be a column, page mm. */
export interface BeamObstacle {
  points: Point2[]
  box: PdfBox
}

export interface PlacedBeam {
  mark: string
  /** The tags it serves (the first placed it). */
  tagIds: string[]
  /** The centre line, page mm. */
  from: Point2
  to: Point2
  /** Drawn width, paper mm, and the edges' direction, degrees counterclockwise in [0, 180). */
  widthPaperMm: number
  angleDeg: number
  /** Real width, depth and length, mm (null without a scale or schedule value). */
  widthMm: number | null
  depthMm: number | null
  /** The schedule's depth as written when it is no length ("VARIES"). */
  depthVaries?: string
  lengthMm: number | null
  /** Either edge dashed (a beam under the slab). */
  dashed: boolean
  /** The width came from the schedule, or from the drawing (no schedule width). */
  widthFrom: 'schedule' | 'drawing'
  /** Columns cut the strip at its ends. */
  cut: { start: boolean; end: boolean }
  /** The two edges as drawn (clipped to the beam), page mm. */
  edges: [BeamEdgeLine, BeamEdgeLine]
}

export type UnplacedReason =
  /** No two parallel lines at the width near the tag. */
  | 'no-edges'
  /** The tag's strip is all columns. */
  | 'in-column'
  /** The segment holding the tag is shorter than the beam is wide. */
  | 'too-short'

export interface UnplacedBeamTag {
  tagId: string
  mark: string
  reason: UnplacedReason
  /** What it looked for, paper mm (null: any width in range). */
  widthPaperMm: number | null
}

/** A run's frame: unit direction `u`, normal `n`, origin. */
interface Frame {
  o: Point2
  u: Point2
  n: Point2
}

const along = (f: Frame, p: Point2) => dot(sub(p, f.o), f.u)
const across = (f: Frame, p: Point2) => dot(sub(p, f.o), f.n)
const at = (f: Frame, s: number, t: number): Point2 => ({
  x: f.o.x + f.u.x * s + f.n.x * t,
  y: f.o.y + f.u.y * s + f.n.y * t,
})
const centreOf = (box: PdfBox) => ({ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 })
const lengthOf = (line: { a: Point2; b: Point2 }) =>
  Math.hypot(line.b.x - line.a.x, line.b.y - line.a.y)

/** The direction of a line, its u turned so that it points right (or up). */
function directionOf(line: { a: Point2; b: Point2 }): Point2 {
  const length = lengthOf(line)
  let u = { x: (line.b.x - line.a.x) / length, y: (line.b.y - line.a.y) / length }
  if (u.x < -1e-9 || (Math.abs(u.x) <= 1e-9 && u.y < 0)) u = { x: -u.x, y: -u.y }
  return u
}

const lineBox = (line: { a: Point2; b: Point2 }): PdfBox => ({
  minX: Math.min(line.a.x, line.b.x),
  minY: Math.min(line.a.y, line.b.y),
  maxX: Math.max(line.a.x, line.b.x),
  maxY: Math.max(line.a.y, line.b.y),
})

/**
 * The lines and obstacles of a page as the reader takes them: joined lines (dashes as one, with
 * their gaps) and lone straight segments of stroked paths, no curves or hatch; filled shapes but
 * masks, and closed rectangles (outlined columns), as obstacles. `area`: only what meets it.
 */
export function beamLinesOf(
  linework: PageLinework,
  area?: PdfBox,
): { lines: BeamEdgeLine[]; obstacles: BeamObstacle[] } {
  if (linework.tooDense) return { lines: [], obstacles: [] }
  return { lines: lineworkEdgeLines(linework, area), obstacles: lineworkObstacles(linework, area) }
}

function lineworkEdgeLines(linework: PageLinework, area?: PdfBox): BeamEdgeLine[] {
  const lines: BeamEdgeLine[] = []
  if (linework.tooDense) return lines
  const c = linework.coords
  const paths = linework.paths
  // Per segment: its path is dashed, or only filled (no stroke: not an edge).
  const dashedSegment = new Uint8Array(linework.segmentCount)
  const unstroked = new Uint8Array(linework.segmentCount)
  if (paths)
    for (let p = 0; p < paths.count; p++) {
      const style = paths.styles[paths.style[p]]
      const first = paths.firstSegment[p]
      for (let s = first; s < first + paths.segmentCount[p]; s++) {
        if (style.dashed) dashedSegment[s] = 1
        if (!style.stroke || style.stroke === 'none') unstroked[s] = 1
      }
    }
  // Joined lines: pieces and their total length, to tell a line drawn as dashes.
  const pieces = new Float64Array(linework.lineCount)
  const lineDashed = new Uint8Array(linework.lineCount)
  const lineStroked = new Uint8Array(linework.lineCount)
  for (let s = 0; s < linework.segmentCount; s++) {
    const line = linework.segmentLines[s]
    if (line < 0) continue
    pieces[line] += Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1])
    if (dashedSegment[s]) lineDashed[line] = 1
    if (!unstroked[s]) lineStroked[line] = 1
  }
  const meets = (box: PdfBox) =>
    !area ||
    !(box.maxX < area.minX || box.minX > area.maxX || box.maxY < area.minY || box.minY > area.maxY)
  const l = linework.lines
  for (let k = 0; k < linework.lineCount; k++) {
    if (linework.lineFlags[k] & LINEWORK_HATCH || !lineStroked[k]) continue
    const line = { a: { x: l[4 * k], y: l[4 * k + 1] }, b: { x: l[4 * k + 2], y: l[4 * k + 3] } }
    const length = lengthOf(line)
    if (length < BEAM_SEARCH.minLineMm || !meets(lineBox(line))) continue
    lines.push({ ...line, dashed: !!lineDashed[k] || length > pieces[k] * 1.05 })
  }
  for (let s = 0; s < linework.segmentCount; s++) {
    if (linework.segmentLines[s] >= 0 || unstroked[s]) continue
    if (linework.segmentFlags[s] & (LINEWORK_CURVE | LINEWORK_HATCH)) continue
    const line = { a: { x: c[4 * s], y: c[4 * s + 1] }, b: { x: c[4 * s + 2], y: c[4 * s + 3] } }
    if (lengthOf(line) < BEAM_SEARCH.minLineMm || !meets(lineBox(line))) continue
    lines.push({ ...line, dashed: !!dashedSegment[s] })
  }
  return lines
}

function lineworkObstacles(linework: PageLinework, area?: PdfBox): BeamObstacle[] {
  const obstacles: BeamObstacle[] = []
  if (linework.paths && !linework.tooDense) {
    const geometry = pageGeometry({
      linework,
      ...(area ? { box: area } : {}),
      limit: Number.MAX_SAFE_INTEGER,
    })
    for (const group of geometry.fills) {
      if (isMaskFill(group.fill)) continue
      for (const shape of group.shapes) obstacles.push({ points: shape.points, box: shape.box })
    }
    for (const outline of geometry.outlines)
      if (outline.rectangle) obstacles.push({ points: outline.points, box: outline.box })
  }
  return obstacles
}

/** A candidate beam strip: two parallel edges, the run between them. */
interface Strip {
  frame: Frame
  /** The edges' offsets across the frame (lower, upper) and the run along it. */
  t0: number
  t1: number
  s0: number
  s1: number
  dashed: boolean
}

/** Collinear pieces (in `lines`, all along `u`) joined over gaps up to `dashGapMm`. */
function joinCollinear(lines: readonly BeamEdgeLine[]): (BeamEdgeLine & { gaps: number })[] {
  const out: (BeamEdgeLine & { gaps: number })[] = []
  const items = lines.map((line) => {
    const u = directionOf(line)
    const n = { x: -u.y, y: u.x }
    const offset = dot(line.a, n)
    const s = [dot(line.a, u), dot(line.b, u)].sort((x, y) => x - y)
    return { line, u, n, offset, s0: s[0], s1: s[1] }
  })
  const done = new Uint8Array(items.length)
  const sinTol = Math.sin((BEAM_SEARCH.parallelDeg * Math.PI) / 180)
  for (let i = 0; i < items.length; i++) {
    if (done[i]) continue
    done[i] = 1
    const base = items[i]
    const group = [base]
    for (let j = i + 1; j < items.length; j++) {
      if (done[j]) continue
      const other = items[j]
      if (Math.abs(cross(base.u, other.u)) > sinTol) continue
      if (Math.abs(dot(other.line.a, base.n) - base.offset) > 0.15) continue
      group.push(other)
      done[j] = 1
    }
    group.sort((a, b) => a.s0 - b.s0)
    let run = { s0: group[0].s0, s1: group[0].s1, dashed: group[0].line.dashed, gaps: 0 }
    const flush = () => {
      const a = {
        x: base.u.x * run.s0 + base.n.x * base.offset,
        y: base.u.y * run.s0 + base.n.y * base.offset,
      }
      const b = {
        x: base.u.x * run.s1 + base.n.x * base.offset,
        y: base.u.y * run.s1 + base.n.y * base.offset,
      }
      out.push({ a, b, dashed: run.dashed || run.gaps > 0, gaps: run.gaps })
    }
    for (const item of group.slice(1)) {
      const gap = item.s0 - run.s1
      if (gap <= BEAM_SEARCH.dashGapMm) {
        if (gap >= BEAM_SEARCH.minDashGapMm) run.gaps++
        run.s1 = Math.max(run.s1, item.s1)
        run.dashed ||= item.line.dashed
      } else {
        flush()
        run = { s0: item.s0, s1: item.s1, dashed: item.line.dashed, gaps: 0 }
      }
    }
    flush()
  }
  // A lone piece joined with nothing keeps its own dash reading.
  return out
}

/** The paper width range a tag looks for: the schedule's ± tolerance, else beams in range. */
function widthRange(tag: BeamTag): { min: number; max: number; target: number | null } {
  if (tag.widthMm && tag.ratio) {
    const target = tag.widthMm / tag.ratio
    const tolerance = Math.max(BEAM_SEARCH.minWidthToleranceMm, target * BEAM_SEARCH.widthTolerance)
    return { min: target - tolerance, max: target + tolerance, target }
  }
  const [lo, hi] = tag.ratio
    ? BEAM_SEARCH.realWidthRangeMm.map((mm) => mm / tag.ratio!)
    : BEAM_SEARCH.paperWidthRangeMm
  return { min: lo, max: hi, target: null }
}

/** The strips of parallel pairs among `lines` within the width range. */
function stripsOf(
  lines: readonly (BeamEdgeLine & { gaps: number })[],
  range: { min: number; max: number },
): Strip[] {
  const strips: Strip[] = []
  const sinTol = Math.sin((BEAM_SEARCH.parallelDeg * Math.PI) / 180)
  for (let i = 0; i < lines.length; i++) {
    const a = lines[i]
    const u = directionOf(a)
    const frame: Frame = { o: a.a, u, n: { x: -u.y, y: u.x } }
    const as = [along(frame, a.a), along(frame, a.b)].sort((x, y) => x - y)
    for (let j = 0; j < lines.length; j++) {
      if (i === j) continue
      const b = lines[j]
      if (Math.abs(cross(u, directionOf(b))) > sinTol) continue
      const t = (across(frame, b.a) + across(frame, b.b)) / 2
      // Each pair once: the upper edge is `b`.
      if (t <= 0 || t < range.min || t > range.max) continue
      const bs = [along(frame, b.a), along(frame, b.b)].sort((x, y) => x - y)
      const s0 = Math.max(as[0], bs[0])
      const s1 = Math.min(as[1], bs[1])
      if (s1 - s0 < Math.max(BEAM_SEARCH.minLineMm, t * BEAM_SEARCH.minOverlapWidths)) continue
      strips.push({ frame, t0: 0, t1: t, s0, s1, dashed: a.dashed || b.dashed })
    }
  }
  return strips
}

/** How far the tag is from a strip (0 inside it), with the penalty of a tag not along it. */
function distanceToStrip(tag: BeamTag, strip: Strip): number {
  const c = centreOf(tag.boxMm)
  const s = along(strip.frame, c)
  const t = across(strip.frame, c)
  const ds = s < strip.s0 ? strip.s0 - s : s > strip.s1 ? s - strip.s1 : 0
  const dt = t < strip.t0 ? strip.t0 - t : t > strip.t1 ? t - strip.t1 : 0
  const stripDeg = (Math.atan2(strip.frame.u.y, strip.frame.u.x) * 180) / Math.PI
  const turn = Math.abs(((((tag.angleDeg ?? 0) - stripDeg) % 180) + 180) % 180)
  const alongTag = Math.min(turn, 180 - turn) <= BEAM_SEARCH.alongTagDeg
  return Math.hypot(ds, dt) + (alongTag ? 0 : BEAM_SEARCH.crossTagPenaltyMm)
}

/** The runs of the strip between the columns crossing it (along-axis intervals). */
function runsBetweenColumns(
  strip: Strip,
  obstacles: readonly BeamObstacle[],
  near: readonly number[],
): { s0: number; s1: number; cutStart: boolean; cutEnd: boolean }[] {
  const width = strip.t1 - strip.t0
  const length = strip.s1 - strip.s0
  const cuts: [number, number][] = []
  for (const k of near) {
    const points = obstacles[k].points
    let smin = Infinity
    let smax = -Infinity
    let tmin = Infinity
    let tmax = -Infinity
    for (const p of points) {
      const s = along(strip.frame, p)
      const t = across(strip.frame, p)
      smin = Math.min(smin, s)
      smax = Math.max(smax, s)
      tmin = Math.min(tmin, t)
      tmax = Math.max(tmax, t)
    }
    if (smax <= strip.s0 || smin >= strip.s1) continue
    // A column spans the strip and stands out past an edge (flush with the other, often), or is
    // short along it (a column as wide as the beam); a long piece within the edges is the beam's
    // own fill or outline.
    const past = BEAM_SEARCH.pastEdgesMm
    const span = Math.min(tmax, strip.t1) - Math.max(tmin, strip.t0)
    if (span < width * BEAM_SEARCH.minObstacleSpan) continue
    const within = tmin > strip.t0 - past && tmax < strip.t1 + past
    if (within && smax - smin > width * BEAM_SEARCH.maxColumnWidths) continue
    const covered = Math.min(smax, strip.s1) - Math.max(smin, strip.s0)
    if (covered > length * BEAM_SEARCH.maxObstacleShare) continue
    cuts.push([smin, smax])
  }
  cuts.sort((a, b) => a[0] - b[0])
  const runs: { s0: number; s1: number; cutStart: boolean; cutEnd: boolean }[] = []
  let start = strip.s0
  let cutStart = false
  for (const [a, b] of cuts) {
    if (a > start) runs.push({ s0: start, s1: a, cutStart, cutEnd: true })
    if (b > start) {
      start = b
      cutStart = true
    }
  }
  if (start < strip.s1) runs.push({ s0: start, s1: strip.s1, cutStart, cutEnd: false })
  return runs
}

/** One tag's beam, or why not. */
function placeTag(
  tag: BeamTag,
  lines: readonly BeamEdgeLine[],
  lineIndex: { query(box: PdfBox): number[] },
  obstacles: readonly BeamObstacle[],
  obstacleIndex: { query(box: PdfBox): number[] },
): PlacedBeam | UnplacedBeamTag {
  const range = widthRange(tag)
  const c = centreOf(tag.boxMm)
  const reach = BEAM_SEARCH.maxDistanceMm + range.max
  const window = { minX: c.x - reach, minY: c.y - reach, maxX: c.x + reach, maxY: c.y + reach }
  const near = joinCollinear(lineIndex.query(window).map((i) => lines[i]))
  const strips = stripsOf(near, range)
    .map((strip) => ({ strip, distance: distanceToStrip(tag, strip) }))
    .filter((item) => item.distance <= BEAM_SEARCH.maxDistanceMm)
    // Nearest first; at one distance the width nearer the schedule's, then the narrower pair.
    .sort(
      (a, b) =>
        a.distance - b.distance ||
        (range.target === null
          ? a.strip.t1 - b.strip.t1
          : Math.abs(a.strip.t1 - range.target) - Math.abs(b.strip.t1 - range.target)),
    )
  const unplaced = (reason: UnplacedReason): UnplacedBeamTag => ({
    tagId: tag.id,
    mark: tag.mark,
    reason,
    widthPaperMm: range.target,
  })
  if (!strips.length) return unplaced('no-edges')
  // Of strips at nearly one distance, the one whose run is longest is the beam (not a stub).
  const { strip } = strips[0]
  const runs = runsBetweenColumns(
    strip,
    obstacles,
    obstacleIndex.query(
      lineBox({ a: at(strip.frame, strip.s0, strip.t0), b: at(strip.frame, strip.s1, strip.t1) }),
    ),
  )
  if (!runs.length) return unplaced('in-column')
  const s = Math.min(Math.max(along(strip.frame, c), strip.s0), strip.s1)
  const run =
    runs.find((item) => s >= item.s0 && s <= item.s1) ??
    runs.reduce((best, item) =>
      Math.min(Math.abs(item.s0 - s), Math.abs(item.s1 - s)) <
      Math.min(Math.abs(best.s0 - s), Math.abs(best.s1 - s))
        ? item
        : best,
    )
  const width = strip.t1 - strip.t0
  if (run.s1 - run.s0 < width) return unplaced('too-short')
  const mid = (strip.t0 + strip.t1) / 2
  const from = at(strip.frame, run.s0, mid)
  const to = at(strip.frame, run.s1, mid)
  const deg = (Math.atan2(strip.frame.u.y, strip.frame.u.x) * 180) / Math.PI
  return {
    mark: tag.mark,
    tagIds: [tag.id],
    from,
    to,
    widthPaperMm: width,
    angleDeg: ((deg % 180) + 180) % 180,
    widthMm: tag.widthMm ?? (tag.ratio ? width * tag.ratio : null),
    depthMm: tag.depthMm ?? null,
    ...(tag.depthMm == null && tag.depthVaries ? { depthVaries: tag.depthVaries } : {}),
    lengthMm: tag.ratio ? (run.s1 - run.s0) * tag.ratio : null,
    dashed: strip.dashed,
    widthFrom: tag.widthMm && tag.ratio ? 'schedule' : 'drawing',
    cut: { start: run.cutStart, end: run.cutEnd },
    edges: [
      {
        a: at(strip.frame, run.s0, strip.t0),
        b: at(strip.frame, run.s1, strip.t0),
        dashed: strip.dashed,
      },
      {
        a: at(strip.frame, run.s0, strip.t1),
        b: at(strip.frame, run.s1, strip.t1),
        dashed: strip.dashed,
      },
    ],
  }
}

/** Whether two placements are one run: parallel, one centre line, overlapping by `sameRunShare`. */
function sameRun(a: PlacedBeam, b: PlacedBeam): boolean {
  const turn = Math.abs(a.angleDeg - b.angleDeg)
  if (Math.min(turn, 180 - turn) > BEAM_SEARCH.parallelDeg) return false
  const u = directionOf({ a: a.from, b: a.to })
  const frame: Frame = { o: a.from, u, n: { x: -u.y, y: u.x } }
  const tolerance = Math.max(a.widthPaperMm, b.widthPaperMm) / 2
  if (Math.abs(across(frame, b.from)) > tolerance || Math.abs(across(frame, b.to)) > tolerance)
    return false
  const as = [along(frame, a.from), along(frame, a.to)].sort((x, y) => x - y)
  const bs = [along(frame, b.from), along(frame, b.to)].sort((x, y) => x - y)
  const overlap = Math.min(as[1], bs[1]) - Math.max(as[0], bs[0])
  const shorter = Math.min(as[1] - as[0], bs[1] - bs[0])
  return overlap >= shorter * BEAM_SEARCH.sameRunShare
}

/** What `placeBeams` gives. */
export interface BeamPlacements {
  beams: PlacedBeam[]
  unplaced: UnplacedBeamTag[]
  /** Tags of a mark whose beam another tag of that mark already placed (one run, one beam). */
  sameRun: { tagId: string; mark: string; servedBy: string }[]
  /** Beams of two marks on one run (both kept: the drawing tags one run twice). */
  overlaps: { marks: [string, string]; tagIds: [string, string] }[]
}

/**
 * The beams of `tags` among `lines`, split at `obstacles` (see the module comment). Tags of one
 * mark that place the same run are one beam (`sameRun`); beams of two marks on one run are both
 * kept and listed in `overlaps`.
 */
export function placeBeams(
  tags: readonly BeamTag[],
  lines: readonly BeamEdgeLine[],
  obstacles: readonly BeamObstacle[] = [],
): BeamPlacements {
  const lineIndex = boxGrid(lines.map(lineBox))
  const obstacleIndex = boxGrid(obstacles.map((item) => item.box))
  const out: BeamPlacements = { beams: [], unplaced: [], sameRun: [], overlaps: [] }
  for (const tag of tags) {
    const placed = placeTag(tag, lines, lineIndex, obstacles, obstacleIndex)
    if (!('from' in placed)) {
      out.unplaced.push(placed)
      continue
    }
    const same = out.beams.find((beam) => beam.mark === tag.mark && sameRun(beam, placed))
    if (same) {
      same.tagIds.push(tag.id)
      out.sameRun.push({ tagId: tag.id, mark: tag.mark, servedBy: same.tagIds[0] })
      continue
    }
    const other = out.beams.find((beam) => beam.mark !== tag.mark && sameRun(beam, placed))
    if (other)
      out.overlaps.push({ marks: [other.mark, tag.mark], tagIds: [other.tagIds[0], tag.id] })
    out.beams.push(placed)
  }
  return out
}

// ── A beam under the cursor ───────────────────────────────────────────

/** The lines and obstacles of a page with their grids, kept for one linework. */
export interface BeamLineSet {
  lines: readonly BeamEdgeLine[]
  obstacles: readonly BeamObstacle[]
  lineIndex: { query(box: PdfBox): number[] }
  obstacleIndex: { query(box: PdfBox): number[] }
}

/** A page's lines, with no obstacles: quick. `beamObstaclesOf` adds them, which takes long. */
export function beamLineSet(linework: PageLinework): BeamLineSet {
  return beamSetOf(lineworkEdgeLines(linework))
}

/** The set with the page's filled shapes and closed rectangles as obstacles. */
export function beamObstaclesOf(linework: PageLinework, set: BeamLineSet): BeamLineSet {
  return beamSetOf(set.lines, lineworkObstacles(linework))
}

/** A line set of given lines and obstacles. */
export function beamSetOf(
  lines: readonly BeamEdgeLine[],
  obstacles: readonly BeamObstacle[] = [],
): BeamLineSet {
  return {
    lines,
    obstacles,
    lineIndex: boxGrid(lines.map(lineBox)),
    obstacleIndex: boxGrid(obstacles.map((item) => item.box)),
  }
}

/** A beam's two edges found at a point: its frame, and where runs end along it, page mm. */
export interface BeamStrip {
  o: Point2
  /** Unit direction along the beam (right, or up); `n` is `u` turned counterclockwise. */
  u: Point2
  n: Point2
  /** The edges' offsets across the frame, `t0` < `t1`, and the strip's extent along it. */
  t0: number
  t1: number
  s0: number
  s1: number
  /** The runs between the columns along the frame, ascending. */
  runs: { s0: number; s1: number }[]
  /** Their ends: the strip's ends and the columns' faces, ascending. */
  stops: number[]
}

/**
 * The beam nearest `point`, or null: the pair of parallel edges `range` apart (paper mm) within
 * `reachMm` of it, not wholly inside columns. Nearest first; at one distance the width nearer
 * `range.target`, then the longer strip.
 */
export function beamStripAt(
  set: BeamLineSet,
  point: Point2,
  range: { min: number; max: number; target?: number | null },
  reachMm: number,
  /** Only a strip this many widths long, crossed by a column (a beam of no known width). */
  evidence?: { minWidths: number },
): BeamStrip | null {
  const reach = reachMm + range.max
  const near = joinCollinear(
    set.lineIndex
      .query({
        minX: point.x - reach,
        minY: point.y - reach,
        maxX: point.x + reach,
        maxY: point.y + reach,
      })
      .map((i) => set.lines[i]),
  )
  const target = range.target ?? null
  const widthOff = (strip: Strip) => (target === null ? strip.t1 : Math.abs(strip.t1 - target))
  const found = stripsOf(near, range)
    .map((strip) => {
      const s = along(strip.frame, point)
      const t = across(strip.frame, point)
      const ds = s < strip.s0 ? strip.s0 - s : s > strip.s1 ? s - strip.s1 : 0
      const dt = t < strip.t0 ? strip.t0 - t : t > strip.t1 ? t - strip.t1 : 0
      return { strip, distance: Math.hypot(ds, dt) }
    })
    .filter(
      (item) =>
        item.distance <= reachMm &&
        (!evidence || item.strip.s1 - item.strip.s0 >= item.strip.t1 * evidence.minWidths),
    )
    .sort(
      (a, b) =>
        a.distance - b.distance ||
        widthOff(a.strip) - widthOff(b.strip) ||
        b.strip.s1 - b.strip.s0 - (a.strip.s1 - a.strip.s0),
    )
  for (const { strip } of found) {
    const runs = runsBetweenColumns(
      strip,
      set.obstacles,
      set.obstacleIndex.query(
        lineBox({ a: at(strip.frame, strip.s0, strip.t0), b: at(strip.frame, strip.s1, strip.t1) }),
      ),
    )
    if (!runs.length || (evidence && !runs.some((run) => run.cutStart || run.cutEnd))) {
      // The narrowest pair at the cursor speaks for it: a wider one around it is no beam either.
      if (evidence) return null
      continue
    }
    const stops = [...new Set(runs.flatMap((run) => [run.s0, run.s1]))].sort((a, b) => a - b)
    const { o, u, n } = strip.frame
    return {
      o,
      u,
      n,
      t0: strip.t0,
      t1: strip.t1,
      s0: strip.s0,
      s1: strip.s1,
      runs: runs.map((run) => ({ s0: run.s0, s1: run.s1 })),
      stops,
    }
  }
  return null
}
