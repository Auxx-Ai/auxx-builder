/**
 * The slab edge of a plan view as one closed loop (improvement log IL-83, `read_slab_outline`).
 * The outlines of `./outlines.ts` are every face of the linework; on real sets the face taken for
 * the slab was often wrong: a slanted poché wall came back as its bounding box (a wedge outside the
 * building closed by thin lines), wall-enclosed boxes outside the perimeter were taken in, a loop
 * closed with a diagonal across an opening, and where the slab edge was not drawn as a closed loop
 * a small box (425 sf) came back as the slab. This reader works on a raster of the area
 * (`./region-raster.ts`, as `DI-13` closes regions), so slanted faces, T-junctions and pieces
 * ending inside come out right without a planar arrangement:
 *
 * - **Strong edges first.** Poché (filled shapes, interiors included) alone, then poché with the
 *   heaviest solid lines, then lighter ones: the first set whose enclosure holds at least
 *   `substantialShare` of what every solid line encloses is the slab edge's. Thin dimension lines,
 *   leaders, tag boxes and lines closing a wedge outside a wall never take part when the walls or
 *   heavy edges close on their own. Dashed and dash-dot lines, hatch and X diagonals (two strokes
 *   crossing inside both, `crossingDiagonals`) are never edges.
 * - **The main interior and the walls around it.** Inside the enclosure the largest free part is
 *   the slab's interior; the loop is that interior with the edges reached from it within the wall
 *   thickness (the thickness of the edges along it, read from the raster) and every hole filled
 *   (columns, cores, shafts inside). A box walled off outside the perimeter is reached only through
 *   its far walls, which lie beyond that thickness, so it is left out, as is a wedge beyond a
 *   slanted wall. What the enclosure of every solid line holds beyond the loop is listed in
 *   `leftOut` (outline, area), so a balcony beyond a wall line can be added back by hand.
 * - **Openings at the edge are notches.** An X'd opening (`readOpenings`) touching the loop's
 *   outside is cut out of it, with the edge line across it.
 * - **Gaps.** When nothing closes, gaps are bridged by closing the edges (grown and shrunk back) by
 *   `gapRadii`; such a loop is not `closed` and its confidence drops by `gapFactor` per step.
 * - **Confidence** per loop: the share of its length lying on drawn edges, times the gap factor,
 *   times its size against the drawing's extent (a small box is no slab edge; under
 *   `minExtentShare` the edge is taken as not closing at all). High ≥ 0.8, medium ≥ 0.5.
 * - **The main loop** is the candidate of highest confidence, the larger share of the extent
 *   breaking ties: a heavy small core closing first never wins over the exterior a lighter line
 *   closes. Under medium confidence the result is `ambiguous` (needs review).
 *
 * Pure: linework (with paths) in, page millimetres out. The tool offers the same level's outline
 * from a linked sheet when this one does not close (`../agent/outline-framing-tools.ts`).
 */
import { type Point2, signedArea } from '../../geometry/vec2'
import { LINEWORK_HATCH, type PageLinework } from '../../integrations/pdf/linework'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import type { PdfTextRun } from '../../integrations/pdf/text'
import { padBox } from './frame'
import { crossingDiagonals } from './outlines'
import { cornersOf } from './polygon'
import { toSegment } from './region-callouts'
import { RegionRaster, ringArea } from './region-raster'
import { PageEdges, readOpeningsReport } from './regions'

/** Tuning, paper mm unless said otherwise. */
export const SLAB_OUTLINE = Object.freeze({
  /** Cells per side at most, and the smallest cell. */
  maxSide: 1000,
  minCellMm: 0.25,
  /** Free border around the area, so the outside surrounds everything. */
  marginMm: 4,
  /** A heavier set of edges stands when its enclosure holds this share of every solid line's. */
  substantialShare: 0.5,
  /** Under this share of the drawing's extent the edge is taken as not closing. */
  minExtentShare: 0.12,
  /** From this share of the extent on, the size no longer lowers the confidence. */
  fullExtentShare: 0.3,
  /** Walls (edges along the interior) thicker than this are not looked for. */
  maxWallMm: 8,
  /** Radii of the closings tried when nothing closes: real mm with a scale, else paper mm. */
  gapRadiiRealMm: Object.freeze([300, 600] as const),
  gapRadiiPaperMm: Object.freeze([1.5, 3] as const),
  /** The confidence per closing step. */
  gapFactor: 0.85,
  /** Samples along a loop for its support, this far apart. */
  sampleMm: 0.5,
  /** Parts left out smaller than this are not listed, paper mm². */
  minLeftOutMm2: 4,
  /** Line widths tried, heaviest first, at most (the lightest always last). */
  maxWidths: 6,
  /** Candidates listed at most. */
  maxCandidates: 3,
})

const FILL_EDGE = 1
const LINE_EDGE = 2

export interface SlabOutlineInput {
  /** Linework read with `paths: true`. */
  linework: PageLinework
  /** The page's text (the kinds of openings; none needed). */
  runs?: readonly PdfTextRun[]
  /** The area read (a plan view's box), page mm; the whole drawing without one. */
  box?: PdfBox
  /** Real mm per paper mm, for the gaps bridged; null without a scale. */
  ratio?: number | null
  /**
   * Boxes whose lines are no part of the drawing (schedules, notes tables, the title block), page
   * mm: segments with their middle inside one are neither edges nor counted in the extent (RY13).
   */
  excludeMm?: readonly PdfBox[]
}

export type SlabConfidenceLevel = 'high' | 'medium' | 'low'

/** One closed loop taken for the slab edge. */
export interface SlabLoop {
  /** Corners, page mm, counterclockwise. */
  outline: Point2[]
  areaMm2: number
  box: PdfBox
  /** 0 to 1 (see the module comment). */
  confidence: number
  level: SlabConfidenceLevel
  /** Closed by drawn edges alone (no gap bridged) and drawn along at least 95 %. */
  closed: boolean
  /** Share of its length on drawn edges, and on poché faces. */
  support: number
  pocheShare: number
  /** Its area against the box of the drawing's edges. */
  extentShare: number
  /** The radius of the closing that bridged its gaps, paper mm (0: none; gaps up to twice it). */
  bridgedGapMm: number
  /** The lightest line width taking part, paper mm; null: poché alone. */
  lineWidthMm: number | null
}

/** A part the loop leaves out of what every solid line encloses. */
export interface SlabLeftOut {
  outline: Point2[]
  areaMm2: number
  /** An enclosure outside the loop (a walled box, a wedge), or an X'd opening at its edge. */
  kind: 'enclosure' | 'opening'
}

export interface SlabOutlineResult {
  /** The loop taken for the slab edge, or null when the edge does not close. */
  main: SlabLoop | null
  /** Other loops the edges give (the main first), each with its confidence. */
  candidates: SlabLoop[]
  leftOut: SlabLeftOut[]
  /** The main loop is closed by drawn edges. */
  closed: boolean
  /** The main loop's confidence is under medium: it needs review (a core or a box may be taken). */
  ambiguous: boolean
  /** The box of the drawing's edges in the area, page mm. */
  extent: PdfBox | null
  notes: string[]
}

const levelOf = (confidence: number): SlabConfidenceLevel =>
  confidence >= 0.8 ? 'high' : confidence >= 0.5 ? 'medium' : 'low'

const boxArea = (b: PdfBox) => Math.max(0, b.maxX - b.minX) * Math.max(0, b.maxY - b.minY)

const isWhite = (color: string) => {
  const c = color.toLowerCase()
  return c === '#ffffff' || c === '#fff' || c === 'white'
}

/** Cells of a raster, the grid's shape and helpers over flat masks (1 set, 0 not). */
class Cells {
  readonly n: number
  private readonly queue: Int32Array
  constructor(
    readonly cols: number,
    readonly rows: number,
  ) {
    this.n = cols * rows
    this.queue = new Int32Array(this.n)
  }

  /**
   * Breadth-first distances (in steps) from the cells of `sources` through the cells of `pass`
   * (every cell when null), up to `cap` (−1 unreached; sources 0). `diagonal`: 8-neighbours (a
   * square's corner is as far as its sides).
   */
  distances(
    sources: Uint8Array,
    pass: Uint8Array | null,
    cap: number,
    diagonal = false,
  ): Int32Array {
    const { cols, rows, n, queue } = this
    const dist = new Int32Array(n).fill(-1)
    let head = 0
    let tail = 0
    for (let i = 0; i < n; i++)
      if (sources[i]) {
        dist[i] = 0
        queue[tail++] = i
      }
    while (head < tail) {
      const i = queue[head++]
      const d = dist[i] + 1
      if (d > cap) continue
      const c = i % cols
      const r = (i - c) / cols
      for (let dr = -1; dr <= 1; dr++) {
        const rr = r + dr
        if (rr < 0 || rr >= rows) continue
        for (let dc = -1; dc <= 1; dc++) {
          if ((!dr && !dc) || (!diagonal && dr && dc)) continue
          const cc = c + dc
          if (cc < 0 || cc >= cols) continue
          const k = rr * cols + cc
          if (dist[k] >= 0 || (pass && !pass[k])) continue
          dist[k] = d
          queue[tail++] = k
        }
      }
    }
    return dist
  }

  /** The cells of `free` reached from the border through `free` (4-neighbours). */
  fromBorder(free: Uint8Array): Uint8Array {
    const { cols, rows, n, queue } = this
    const out = new Uint8Array(n)
    let tail = 0
    const push = (i: number) => {
      if (!out[i] && free[i]) {
        out[i] = 1
        queue[tail++] = i
      }
    }
    for (let c = 0; c < cols; c++) {
      push(c)
      push(n - 1 - c)
    }
    for (let r = 0; r < rows; r++) {
      push(r * cols)
      push(r * cols + cols - 1)
    }
    let head = 0
    while (head < tail) {
      const i = queue[head++]
      const c = i % cols
      if (c > 0) push(i - 1)
      if (c < cols - 1) push(i + 1)
      if (i >= cols) push(i - cols)
      if (i + cols < n) push(i + cols)
    }
    return out
  }

  /** Components (4-connected) of the cells of `take`: labels (−1 elsewhere) and sizes. */
  label(take: Uint8Array): { labels: Int32Array; sizes: number[] } {
    const { cols, n, queue } = this
    const labels = new Int32Array(n).fill(-1)
    const sizes: number[] = []
    for (let start = 0; start < n; start++) {
      if (labels[start] >= 0 || !take[start]) continue
      const part = sizes.length
      labels[start] = part
      let head = 0
      let tail = 0
      queue[tail++] = start
      while (head < tail) {
        const i = queue[head++]
        const c = i % cols
        if (c > 0 && labels[i - 1] < 0 && take[i - 1]) {
          labels[i - 1] = part
          queue[tail++] = i - 1
        }
        if (c < cols - 1 && labels[i + 1] < 0 && take[i + 1]) {
          labels[i + 1] = part
          queue[tail++] = i + 1
        }
        if (i >= cols && labels[i - cols] < 0 && take[i - cols]) {
          labels[i - cols] = part
          queue[tail++] = i - cols
        }
        if (i + cols < n && labels[i + cols] < 0 && take[i + cols]) {
          labels[i + cols] = part
          queue[tail++] = i + cols
        }
      }
      sizes.push(tail)
    }
    return { labels, sizes }
  }

  /** A mask from a test per cell. */
  mask(test: (i: number) => boolean): Uint8Array {
    const out = new Uint8Array(this.n)
    for (let i = 0; i < this.n; i++) if (test(i)) out[i] = 1
    return out
  }

  /** The cells not in `mask`. */
  not(mask: Uint8Array): Uint8Array {
    const out = new Uint8Array(this.n)
    for (let i = 0; i < this.n; i++) out[i] = mask[i] ? 0 : 1
    return out
  }

  /** The largest component (4-connected) of `mask`. */
  largest(mask: Uint8Array): Uint8Array {
    const { labels, sizes } = this.label(mask)
    if (!sizes.length) return new Uint8Array(this.n)
    const best = sizes.indexOf(Math.max(...sizes))
    return this.mask((i) => labels[i] === best)
  }

  /** `mask` grown by `radius` cells (a square: rectilinear corners stay square). */
  dilate(mask: Uint8Array, radius: number): Uint8Array {
    if (radius <= 0) return mask
    const { cols, rows } = this
    const across = new Uint8Array(this.n)
    for (let r = 0; r < rows; r++) {
      let last = -Infinity
      // Nearest set cell to the left, then to the right.
      for (let c = 0; c < cols; c++) {
        if (mask[r * cols + c]) last = c
        if (c - last <= radius) across[r * cols + c] = 1
      }
      last = Infinity
      for (let c = cols - 1; c >= 0; c--) {
        if (mask[r * cols + c]) last = c
        if (last - c <= radius) across[r * cols + c] = 1
      }
    }
    const out = new Uint8Array(this.n)
    for (let c = 0; c < cols; c++) {
      let last = -Infinity
      for (let r = 0; r < rows; r++) {
        if (across[r * cols + c]) last = r
        if (r - last <= radius) out[r * cols + c] = 1
      }
      last = Infinity
      for (let r = rows - 1; r >= 0; r--) {
        if (across[r * cols + c]) last = r
        if (last - r <= radius) out[r * cols + c] = 1
      }
    }
    return out
  }

  /** `mask` shrunk by `radius` cells. */
  erode(mask: Uint8Array, radius: number): Uint8Array {
    if (radius <= 0) return mask
    const inverse = new Uint8Array(this.n)
    for (let i = 0; i < this.n; i++) inverse[i] = mask[i] ? 0 : 1
    const grown = this.dilate(inverse, radius)
    const out = new Uint8Array(this.n)
    for (let i = 0; i < this.n; i++) out[i] = grown[i] ? 0 : 1
    return out
  }
}

/** Fills the cells whose centres lie inside `rings` (even-odd) with 1. */
function fillRings(raster: RegionRaster, rings: readonly (readonly Point2[])[], into: Uint8Array) {
  let minY = Infinity
  let maxY = -Infinity
  for (const ring of rings)
    for (const p of ring) {
      minY = Math.min(minY, p.y)
      maxY = Math.max(maxY, p.y)
    }
  if (!Number.isFinite(minY)) return
  const r0 = Math.max(0, raster.row(minY))
  const r1 = Math.min(raster.rows - 1, raster.row(maxY))
  const xs: number[] = []
  for (let r = r0; r <= r1; r++) {
    const y = raster.box.minY + (r + 0.5) * raster.cell
    xs.length = 0
    for (const ring of rings)
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[j]
        const b = ring[i]
        if (a.y > y === b.y > y) continue
        xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y))
      }
    xs.sort((p, q) => p - q)
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.max(0, Math.ceil((xs[k] - raster.box.minX) / raster.cell - 0.5))
      const c1 = Math.min(
        raster.cols - 1,
        Math.floor((xs[k + 1] - raster.box.minX) / raster.cell - 0.5),
      )
      for (let c = c0; c <= c1; c++) into[r * raster.cols + c] = 1
    }
  }
}

/** A path's segments chained into rings (a new ring where a piece does not start at the last end). */
function pathRings(c: Float64Array, first: number, count: number): Point2[][] {
  const rings: Point2[][] = []
  let ring: Point2[] = []
  for (let s = first; s < first + count; s++) {
    const a = { x: c[4 * s], y: c[4 * s + 1] }
    const last = ring[ring.length - 1]
    if (!last || Math.hypot(last.x - a.x, last.y - a.y) > 1e-3) {
      if (ring.length >= 3) rings.push(ring)
      ring = [a]
    }
    ring.push({ x: c[4 * s + 2], y: c[4 * s + 3] })
  }
  if (ring.length >= 3) rings.push(ring)
  return rings
}

/** The segments drawing the X's of `openings` (point pairs), found on the page. */
function diagonalSegments(
  edges: PageEdges,
  diagonals: readonly { a: Point2; b: Point2 }[],
): Set<number> {
  const out = new Set<number>()
  const c = edges.linework.coords
  for (const d of diagonals) {
    const box = padBox(
      {
        minX: Math.min(d.a.x, d.b.x),
        minY: Math.min(d.a.y, d.b.y),
        maxX: Math.max(d.a.x, d.b.x),
        maxY: Math.max(d.a.y, d.b.y),
      },
      0.3,
    )
    for (const s of edges.index.query(box)) {
      const p = { x: c[4 * s], y: c[4 * s + 1] }
      const q = { x: c[4 * s + 2], y: c[4 * s + 3] }
      if (toSegment(p, d.a, d.b).d <= 0.2 && toSegment(q, d.a, d.b).d <= 0.2) out.add(s)
    }
  }
  return out
}

/**
 * Corners the raster cut short put back: a short side between two longer ones whose lines meet
 * within `limitMm` at a drawn corner (an end of a drawn edge) becomes that corner. The band of
 * edges is as thick as the walls, so the tip of an acute corner of a slanted wall lies beyond it.
 */
function completeCorners(
  outline: Point2[],
  edges: PageEdges,
  skip: ReadonlySet<number>,
  limitMm: number,
  reach: number,
): Point2[] {
  const c = edges.linework.coords
  // The nearest end of a drawn edge within `reach` of `q`, or null.
  const drawnCorner = (q: Point2): Point2 | null => {
    let best: Point2 | null = null
    let bestD = reach
    for (const s of edges.index.query(
      padBox({ minX: q.x, minY: q.y, maxX: q.x, maxY: q.y }, reach),
    )) {
      if (!edges.kind[s] || skip.has(s)) continue
      for (const k of [0, 2]) {
        const d = Math.hypot(c[4 * s + k] - q.x, c[4 * s + k + 1] - q.y)
        if (d <= bestD) {
          bestD = d
          best = { x: c[4 * s + k], y: c[4 * s + k + 1] }
        }
      }
    }
    return best
  }
  let points = outline
  for (let pass = 0; pass < 2 && points.length > 3; pass++) {
    const n = points.length
    const next = [...points]
    const drop = new Set<number>()
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      if (drop.has(i) || drop.has(j) || drop.has((i - 1 + n) % n)) continue
      const a = points[(i - 1 + n) % n]
      const p = points[i]
      const q = points[j]
      const b = points[(i + 2) % n]
      if (Math.hypot(q.x - p.x, q.y - p.y) > limitMm) continue
      const d1 = { x: p.x - a.x, y: p.y - a.y }
      const d2 = { x: b.x - q.x, y: b.y - q.y }
      const den = d1.x * d2.y - d1.y * d2.x
      if (Math.abs(den) < 1e-6 * Math.hypot(d1.x, d1.y) * Math.hypot(d2.x, d2.y)) continue
      const t = ((q.x - a.x) * d2.y - (q.y - a.y) * d2.x) / den
      const corner = { x: a.x + d1.x * t, y: a.y + d1.y * t }
      if (Math.hypot(corner.x - p.x, corner.y - p.y) > limitMm) continue
      if (Math.hypot(corner.x - q.x, corner.y - q.y) > limitMm) continue
      const drawn = drawnCorner(corner)
      if (!drawn) continue
      next[i] = drawn
      drop.add(j)
    }
    if (!drop.size) break
    points = next.filter((_, k) => !drop.has(k))
  }
  return points
}

/** The box of segments `list`, or null. */
/**
 * A table's box (the box of its cells' text) grown to the ruling around it (RY13): the box of the
 * horizontal and vertical lines crossing it no longer than twice its side and 20 mm, so its frame
 * and the rules beyond its last text are left out with it. Page mm.
 */
export function tableFrameMm(linework: PageLinework, box: PdfBox): PdfBox {
  const c = linework.coords
  const out = { ...box }
  const maxH = 2 * (box.maxX - box.minX) + 20
  const maxV = 2 * (box.maxY - box.minY) + 20
  for (let s = 0; s < linework.segmentCount; s++) {
    const ax = c[4 * s]
    const ay = c[4 * s + 1]
    const bx = c[4 * s + 2]
    const by = c[4 * s + 3]
    const horizontal = Math.abs(ay - by) <= 0.2 && Math.abs(bx - ax) <= maxH
    const vertical = Math.abs(ax - bx) <= 0.2 && Math.abs(by - ay) <= maxV
    if (!horizontal && !vertical) continue
    if (
      Math.max(ax, bx) < box.minX ||
      Math.min(ax, bx) > box.maxX ||
      Math.max(ay, by) < box.minY ||
      Math.min(ay, by) > box.maxY
    )
      continue
    out.minX = Math.min(out.minX, ax, bx)
    out.maxX = Math.max(out.maxX, ax, bx)
    out.minY = Math.min(out.minY, ay, by)
    out.maxY = Math.max(out.maxY, ay, by)
  }
  // Lines lying on the frame have their middle on its side: a hair more holds them.
  return padBox(out, 0.5)
}

function segmentsBox(c: Float64Array, list: readonly number[]): PdfBox | null {
  if (!list.length) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const s of list)
    for (const k of [0, 2]) {
      minX = Math.min(minX, c[4 * s + k])
      maxX = Math.max(maxX, c[4 * s + k])
      minY = Math.min(minY, c[4 * s + k + 1])
      maxY = Math.max(maxY, c[4 * s + k + 1])
    }
  return { minX, minY, maxX, maxY }
}

/** The slab edge of an area (see the module comment). */
export function readSlabOutline(input: SlabOutlineInput): SlabOutlineResult {
  const { linework } = input
  const empty = (note: string): SlabOutlineResult => ({
    main: null,
    candidates: [],
    leftOut: [],
    closed: false,
    ambiguous: false,
    extent: null,
    notes: [note],
  })
  if (linework.tooDense) return empty('The page is too dense to read its linework.')
  if (!linework.paths) return empty('The linework was read without paths.')
  const c = linework.coords
  const paths = linework.paths
  const { openings, truncated: openingsTruncated } = readOpeningsReport({
    runs: input.runs ?? [],
    linework,
    ...(input.box ? { box: input.box } : {}),
  })
  const edges = new PageEdges(linework, new Set())
  const notes: string[] = []
  if (openingsTruncated)
    notes.push(
      "The area has more X diagonals than are looked at: some X'd openings at the edge may not be cut out.",
    )
  const skip = new Set([
    ...crossingDiagonals(linework, edges.index, input.box),
    ...diagonalSegments(
      edges,
      openings.flatMap((o) => o.diagonals),
    ),
  ])
  // Per segment: its stroke width (0 outside a painted path).
  const width = new Float64Array(linework.segmentCount)
  for (let p = 0; p < paths.count; p++) {
    const w = paths.styles[paths.style[p]].widthMm
    for (let k = 0; k < paths.segmentCount[p]; k++) width[paths.firstSegment[p] + k] = w
  }
  const holds = (b: PdfBox, p: Point2) =>
    p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY
  // The drawing's extent: every edge (poché face or solid line) whose middle is in the area.
  const tol = 0.5
  const alongBoxSide = (b: PdfBox, s: number) => {
    const ax = c[4 * s]
    const ay = c[4 * s + 1]
    const bx = c[4 * s + 2]
    const by = c[4 * s + 3]
    const length = Math.hypot(bx - ax, by - ay)
    const vertical = (x: number) =>
      Math.abs(ax - x) <= tol && Math.abs(bx - x) <= tol && length >= 0.5 * (b.maxY - b.minY)
    const horizontal = (y: number) =>
      Math.abs(ay - y) <= tol && Math.abs(by - y) <= tol && length >= 0.5 * (b.maxX - b.minX)
    return vertical(b.minX) || vertical(b.maxX) || horizontal(b.minY) || horizontal(b.maxY)
  }
  const excluded = input.excludeMm ?? []
  const taken: number[] = []
  for (let s = 0; s < linework.segmentCount; s++) {
    const kind = edges.kind[s]
    if ((kind !== FILL_EDGE && kind !== LINE_EDGE) || skip.has(s)) continue
    const mid = { x: (c[4 * s] + c[4 * s + 2]) / 2, y: (c[4 * s + 1] + c[4 * s + 3]) / 2 }
    // RY13: a schedule's or the title block's rules are no edge and no part of the extent.
    if (excluded.some((b) => holds(b, mid))) {
      skip.add(s)
      continue
    }
    if (input.box && (!holds(input.box, mid) || alongBoxSide(input.box, s))) {
      // A line along the area's side is its frame (a sheet border the view's box runs along).
      if (input.box && holds(input.box, mid)) skip.add(s)
      continue
    }
    taken.push(s)
  }
  /** A painted path lying in an excluded box (its every segment's middle inside one). */
  const excludedPath = (first: number, count: number) => {
    for (let k = first; k < first + count; k++) {
      const mid = { x: (c[4 * k] + c[4 * k + 2]) / 2, y: (c[4 * k + 1] + c[4 * k + 3]) / 2 }
      if (!excluded.some((b) => holds(b, mid))) return false
    }
    return true
  }
  const extent = segmentsBox(c, taken)
  if (!extent) return { ...empty('No edges were found in the area.'), extent: null }
  const window = input.box
    ? {
        minX: Math.max(input.box.minX, extent.minX),
        minY: Math.max(input.box.minY, extent.minY),
        maxX: Math.min(input.box.maxX, extent.maxX),
        maxY: Math.min(input.box.maxY, extent.maxY),
      }
    : extent
  const ratio = input.ratio ?? null
  const gapRadiiMm = ratio
    ? SLAB_OUTLINE.gapRadiiRealMm.map((mm) => mm / ratio)
    : [...SLAB_OUTLINE.gapRadiiPaperMm]
  const span = Math.max(window.maxX - window.minX, window.maxY - window.minY)
  const margin = SLAB_OUTLINE.marginMm + Math.max(...gapRadiiMm)
  const cellMm = Math.max(SLAB_OUTLINE.minCellMm, (span + 2 * margin) / SLAB_OUTLINE.maxSide)
  const raster = new RegionRaster(padBox(window, margin), cellMm)
  const cells = new Cells(raster.cols, raster.rows)
  const cell = raster.cell
  const cellArea = cell * cell

  // Poché: the fills' interiors and faces.
  const fills = new Uint8Array(cells.n)
  for (let p = 0; p < paths.count; p++) {
    const style = paths.styles[paths.style[p]]
    if (!style.fill || style.fill === 'none' || isWhite(style.fill)) continue
    const first = paths.firstSegment[p]
    const count = paths.segmentCount[p]
    if (!count || linework.segmentFlags[first] & LINEWORK_HATCH) continue
    if (excluded.length && excludedPath(first, count)) continue
    fillRings(raster, pathRings(c, first, count), fills)
  }
  // Solid lines, by width: the heaviest first, the lightest bucket taking the rest.
  const lineWidths = [
    ...new Set(
      taken.filter((s) => edges.kind[s] === LINE_EDGE).map((s) => Math.round(width[s] * 100) / 100),
    ),
  ].sort((a, b) => b - a)
  const thresholds =
    lineWidths.length <= SLAB_OUTLINE.maxWidths
      ? lineWidths
      : [...lineWidths.slice(0, SLAB_OUTLINE.maxWidths - 1), lineWidths[lineWidths.length - 1]]
  const bucketOf = (w: number) => {
    const rounded = Math.round(w * 100) / 100
    for (let k = 0; k < thresholds.length; k++) if (rounded >= thresholds[k] - 1e-9) return k
    return thresholds.length - 1
  }
  const buckets = thresholds.map(() => new RegionRaster(raster.box, cellMm))
  const fillFaces = new RegionRaster(raster.box, cellMm)
  for (const s of edges.index.query(raster.box)) {
    const kind = edges.kind[s]
    if ((kind !== FILL_EDGE && kind !== LINE_EDGE) || skip.has(s)) continue
    const a = { x: c[4 * s], y: c[4 * s + 1] }
    const b = { x: c[4 * s + 2], y: c[4 * s + 3] }
    if (kind === FILL_EDGE) fillFaces.segment(a, b)
    else if (thresholds.length) buckets[bucketOf(width[s])].segment(a, b)
  }
  for (let i = 0; i < cells.n; i++) if (fillFaces.walls[i]) fills[i] = 1
  /** The edges of level `k` (−1: poché alone; k: poché and lines of `thresholds[0..k]`). */
  const wallsAt = (k: number, radius: number): Uint8Array => {
    const out = new Uint8Array(fills)
    for (let b = 0; b <= k; b++) {
      const walls = buckets[b].walls
      for (let i = 0; i < cells.n; i++) if (walls[i]) out[i] = 1
    }
    return cells.dilate(out, radius)
  }
  const extentCells = boxArea(extent) / cellArea
  const levels = [-1, ...thresholds.map((_, k) => k)]
  const radii = [0, ...gapRadiiMm.map((mm) => Math.max(1, Math.round(mm / cell)))]
  /** The size of the largest part not reached from outside (walls with what they enclose). */
  const enclosure = (walls: Uint8Array) => {
    const outside = cells.fromBorder(cells.not(walls))
    const { sizes } = cells.label(cells.not(outside))
    return { outside, size: sizes.length ? Math.max(...sizes) : 0 }
  }

  // What every solid line leaves outside, per closing radius (for the parts left out).
  const everyLine = new Map<number, Uint8Array>()
  const loops: SlabLoop[] = []
  const leftOuts: SlabLeftOut[][] = []
  let chosen: { gi: number; k: number } | null = null
  for (let gi = 0; gi < radii.length && !chosen; gi++) {
    const sizes = levels.map((k) => enclosure(wallsAt(k, radii[gi])).size)
    const reference = sizes[sizes.length - 1]
    if (reference < SLAB_OUTLINE.minExtentShare * extentCells) continue
    const standing = levels.filter(
      (_, j) =>
        sizes[j] >= SLAB_OUTLINE.substantialShare * reference &&
        sizes[j] >= SLAB_OUTLINE.minExtentShare * extentCells,
    )
    if (!standing.length) continue
    chosen = { gi, k: standing[0] }
    // Candidates: the strongest standing edges, then the next standing ones (lighter lines).
    for (const k of standing) {
      if (loops.length >= SLAB_OUTLINE.maxCandidates) break
      const built = loopOf(k, gi)
      if (!built) continue
      if (loops.some((loop) => Math.abs(loop.areaMm2 - built.loop.areaMm2) <= 0.03 * loop.areaMm2))
        continue
      leftOuts.push(built.leftOut)
      loops.push(built.loop)
    }
  }
  if (!chosen || !loops.length) {
    notes.push(
      'The slab edge does not close in this area, even with gaps bridged: offer the outline of the same level from a linked sheet, or give a view or region.',
    )
    return {
      main: null,
      candidates: [],
      leftOut: [],
      closed: false,
      ambiguous: false,
      extent,
      notes,
    }
  }
  // The main loop: the highest confidence, the larger share of the extent breaking ties.
  let best = 0
  for (let j = 1; j < loops.length; j++) {
    const d = loops[j].confidence - loops[best].confidence
    if (d > 1e-9 || (Math.abs(d) <= 1e-9 && loops[j].extentShare > loops[best].extentShare))
      best = j
  }
  const main = loops[best]
  const leftOut = leftOuts[best]
  const candidates = [main, ...loops.filter((_, j) => j !== best)]
  const ambiguous = main.level === 'low'
  if (!main.closed)
    notes.push(
      main.bridgedGapMm
        ? 'The slab edge closes only with gaps bridged: check the loop where it is not drawn.'
        : 'Parts of the loop are not drawn edges.',
    )
  if (main.extentShare < SLAB_OUTLINE.fullExtentShare)
    notes.push('The loop is small against the drawing: it may be a core or a box, not the slab.')
  if (ambiguous)
    notes.push(
      `The loop's confidence is low (${main.confidence}): review it against the drawing and the candidates before taking it off.`,
    )
  return { main, candidates, leftOut, closed: main.closed, ambiguous, extent, notes }

  /** The loop of edges level `k` with gap step `gi`, and what it leaves out. */
  function loopOf(k: number, gi: number): { loop: SlabLoop; leftOut: SlabLeftOut[] } | null {
    const radius = radii[gi]
    const walls = wallsAt(k, radius)
    const outside = cells.fromBorder(cells.not(walls))
    // The main interior: the largest free part not reached from outside.
    const free = cells.label(cells.mask((i) => !walls[i] && !outside[i]))
    if (!free.sizes.length) return null
    const largest = free.sizes.indexOf(Math.max(...free.sizes))
    const mainCells = cells.mask((i) => free.labels[i] === largest)
    const inMain = (i: number) => mainCells[i] === 1
    const cap = Math.max(2, Math.ceil(SLAB_OUTLINE.maxWallMm / cell) + 2 * radius)
    // Only the free cells against an edge start the distances (the others reach no edge first).
    const againstEdge = cells.dilate(walls, 1)
    const fromMain = cells.distances(
      cells.mask((i) => mainCells[i] === 1 && againstEdge[i] === 1),
      walls,
      cap,
      true,
    )
    const fromOther = cells.distances(
      cells.mask((i) => !walls[i] && !mainCells[i] && againstEdge[i] === 1),
      walls,
      cap,
      true,
    )
    // The thickness of the edges along the interior: across from each cell touching it.
    const samples: number[] = []
    for (let i = 0; i < cells.n; i++)
      if (fromMain[i] === 1 && fromOther[i] > 0) samples.push(fromOther[i])
    samples.sort((a, b) => a - b)
    const thickness = samples.length
      ? Math.min(cap, Math.max(2, samples[Math.floor(0.9 * (samples.length - 1))] + 1))
      : Math.ceil(cap / 2)
    const core = new Uint8Array(cells.n)
    for (let i = 0; i < cells.n; i++)
      if (inMain(i) || (fromMain[i] > 0 && fromMain[i] <= thickness)) core[i] = 1
    // Holes filled: what the outside does not reach around the core.
    const around = cells.fromBorder(cells.not(core))
    let mask: Uint8Array = new Uint8Array(cells.n)
    for (let i = 0; i < cells.n; i++) mask[i] = around[i] ? 0 : 1
    // Openings at the edge are notches.
    const lost: SlabLeftOut[] = []
    const cut = new Uint8Array(cells.n)
    if (openings.length) {
      const reach = thickness + 2
      const toOutside = cells.distances(cells.not(mask), null, reach)
      for (const opening of openings) {
        const cellsOf = new Uint8Array(cells.n)
        fillRings(raster, [opening.outline], cellsOf)
        // Inside the loop and away from its edge it is a hole, not the loop's business.
        let touching = false
        for (let i = 0; i < cells.n && !touching; i++)
          if (cellsOf[i] && toOutside[i] >= 0) touching = true
        if (!touching) continue
        const near = cells.distances(cellsOf, null, reach)
        for (let i = 0; i < cells.n; i++) {
          if (cellsOf[i]) cut[i] = 1
          if (cellsOf[i] || (near[i] >= 0 && toOutside[i] >= 0)) mask[i] = 0
        }
        lost.push({ outline: opening.outline, areaMm2: opening.areaMm2, kind: 'opening' })
      }
    }
    if (radius) mask = cells.erode(mask, radius)
    mask = cells.largest(cells.dilate(cells.erode(mask, 1), 1))
    const traced = raster.outline(mask)
    if (traced.length < 3) return null
    let outline = cornersOf(edges.snap(traced, cell, skip))
    if (outline.length < 3) outline = traced
    outline = completeCorners(outline, edges, skip, 1.5 * thickness * cell, 3 * cell + 0.1)
    if (signedArea(outline) < 0) outline.reverse()
    const areaMm2 = ringArea(outline)
    // Support: samples on drawn edges, and on poché faces.
    let samplesOn = 0
    let samplesPoche = 0
    let total = 0
    const near = 1.5 * cell + 0.15
    for (let i = 0; i < outline.length; i++) {
      const a = outline[i]
      const b = outline[(i + 1) % outline.length]
      const length = Math.hypot(b.x - a.x, b.y - a.y)
      const steps = Math.max(1, Math.round(length / SLAB_OUTLINE.sampleMm))
      for (let k2 = 0; k2 < steps; k2++) {
        const t = (k2 + 0.5) / steps
        const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
        total++
        let on = false
        let poche = false
        for (const s of edges.index.query(
          padBox({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, near),
        )) {
          const kind = edges.kind[s]
          if ((kind !== FILL_EDGE && kind !== LINE_EDGE) || skip.has(s)) continue
          const d = toSegment(
            p,
            { x: c[4 * s], y: c[4 * s + 1] },
            { x: c[4 * s + 2], y: c[4 * s + 3] },
          )
          if (d.d > near) continue
          on = true
          if (kind === FILL_EDGE) poche = true
          if (poche) break
        }
        if (on) samplesOn++
        if (poche) samplesPoche++
      }
    }
    const support = total ? samplesOn / total : 0
    const pocheShare = total ? samplesPoche / total : 0
    const extentShare = areaMm2 / Math.max(boxArea(extent!), 1e-9)
    const size = Math.min(1, extentShare / SLAB_OUTLINE.fullExtentShare)
    const confidence = Math.round(support * SLAB_OUTLINE.gapFactor ** gi * size * 100) / 100
    const box = {
      minX: Math.min(...outline.map((p) => p.x)),
      minY: Math.min(...outline.map((p) => p.y)),
      maxX: Math.max(...outline.map((p) => p.x)),
      maxY: Math.max(...outline.map((p) => p.y)),
    }
    const loop: SlabLoop = {
      outline,
      areaMm2,
      box,
      confidence,
      level: levelOf(confidence),
      closed: gi === 0 && support >= 0.95,
      support: Math.round(support * 100) / 100,
      pocheShare: Math.round(pocheShare * 100) / 100,
      extentShare: Math.round(extentShare * 100) / 100,
      bridgedGapMm: gi === 0 ? 0 : Math.round(radius * cell * 100) / 100,
      lineWidthMm: k < 0 ? null : thresholds[k],
    }
    // What every solid line encloses beyond the loop: enclosures outside it.
    let all = everyLine.get(radius)
    if (!all) {
      all = enclosure(wallsAt(thresholds.length - 1, radius)).outside
      everyLine.set(radius, all)
    }
    const grown = cells.dilate(mask, 1)
    const rest = cells.label(cells.mask((i) => !all[i] && !mask[i]))
    const minCells = SLAB_OUTLINE.minLeftOutMm2 / cellArea
    const parts: SlabLeftOut[] = []
    // Per part in one pass: its box, whether it touches the loop, its cells in cut openings.
    const count = rest.sizes.length
    const touches = new Uint8Array(count)
    const inOpening = new Int32Array(count)
    const minC = new Int32Array(count).fill(cells.cols)
    const maxC = new Int32Array(count).fill(-1)
    const minR = new Int32Array(count).fill(cells.rows)
    const maxR = new Int32Array(count).fill(-1)
    for (let i = 0; i < cells.n; i++) {
      const part = rest.labels[i]
      if (part < 0) continue
      if (grown[i]) touches[part] = 1
      if (cut[i]) inOpening[part]++
      const col = i % cells.cols
      const row = (i - col) / cells.cols
      if (col < minC[part]) minC[part] = col
      if (col > maxC[part]) maxC[part] = col
      if (row < minR[part]) minR[part] = row
      if (row > maxR[part]) maxR[part] = row
    }
    rest.sizes.forEach((size, part) => {
      if (size < minCells || !touches[part]) return
      const w = maxC[part] - minC[part] + 1
      const h = maxR[part] - minR[part] + 1
      // An opening cut out at the edge is listed as the opening; a sliver along the loop (half a
      // cell of a face) is no part.
      if (inOpening[part] >= 0.5 * size) return
      if (Math.min(w, h) < 3 || size < 0.2 * w * h) return
      const partMask = cells.mask((i) => rest.labels[i] === part)
      const ring = raster.outline(partMask)
      if (ring.length < 3) return
      const snapped = cornersOf(edges.snap(ring, cell, skip))
      const points = snapped.length >= 3 ? snapped : ring
      parts.push({ outline: points, areaMm2: ringArea(points), kind: 'enclosure' })
    })
    parts.sort((a, b) => b.areaMm2 - a.areaMm2)
    return { loop, leftOut: [...parts, ...lost] }
  }
}
