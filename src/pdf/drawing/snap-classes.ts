/**
 * Snap classes of a page's linework: one byte per `PageLinework` segment (`SNAP_CLASS`,
 * `../snap/snap-class.ts`), read by the PDF snap provider to rank and filter its targets. Pure and
 * worker-safe: the `pdf.snap-classes` job (`../jobs/snap-classes.ts`) runs it in a worker for any
 * drawing page, not only the regions pass's.
 *
 * It is the edge classes of slab region detection (`./edge-classes.ts` and `PageEdges` of
 * `./regions.ts`: page weights, hatch patches and fields, wall ticks, label frames, structural dashed
 * lines, match lines, steps, doors, floating and repeated clusters, annotation layers, the project's
 * ignores) without the region work (no callouts, faces, chords or extensions), with what those
 * readers claim kept apart:
 *
 * - **Dimensions** (`notEdgeParts`): dimension lines, their ticks and witness lines, and the leaders of
 *   spot elevations (`./spot-elevations.ts`) are `dimension`, so R2 switches them per tool.
 * - **Gridlines** (`./grids.ts`, read here unless given): their strokes are `structure`, their bubbles
 *   `symbol`.
 * - **Heads and tags:** a small closed cluster with a circle or arc holding text (a section or
 *   detail head, a tag bubble drawn at the structure weight, which `PageEdges` keeps as structure) is
 *   `symbol`; small filled triangles (arrowheads) are `annotation`, not filled outlines.
 * - **Invisible strokes:** white strokes (MTEXT masks) and paths neither stroked nor filled visibly
 *   are `ignored` (Off): nothing drawn to snap to. Halftone (thin grey) strokes and curves that are
 *   no arc stay `line`.
 * - **Tessellated fills:** a filled path cut into triangles (some exporters write a wide polyline as
 *   a strip of filled triangles: Binding 3A's riser diagrams draw their heavy break and dash-dot
 *   lines so, 37,500 of 45,000 segments on p140) is no filled outline: its triangles up to
 *   `TESSELLATION_TILE_MAX_MM` are `line`, with no structure points along the strip. Larger
 *   triangles and a lone filled triangle (an arrowhead, below) keep their class.
 * - **SHX text**: `input.shx` names segments recognized as SHX strokes, `input.shxBoxed` those of
 *   them inside AutoCAD's SHX annotation boxes; they are `shx` unless ignored, or, for the
 *   detector's strokes only, taken by a pattern fill (R16).
 * - **Pattern fills** (`./pattern-fills.ts`): concrete stipple, gravel, earth and basket weave and
 *   batt insulation's loops, which `LWS-3`'s hatch misses, are `hatch` where they came out `line`,
 *   `symbol` or `annotation`. A fill wins over the geometric SHX detector (gravel read as text
 *   stays `hatch`), not over the annotation boxes or `ignored`.
 *
 * - **Sheet furniture** (`./sheet-furniture.ts`): `input.furniture` names the ink the set repeats;
 *   it is `furniture` whatever it read as here, but for gridlines and their bubbles, which a plan
 *   needs and which stacked plans repeat near the page's edge.
 *
 * Mapping of the edge classes: `wall` (filled outlines), structure-weight `line`, `structuralDashed`,
 * `match` and `step` are `structure`; other `line`, `dashed` and doors `line`; `annotation`
 * (arrows, leaders, label frames, dash-dot lines, annotation layers) `annotation`; `symbol` `symbol`;
 * `hatch` (the reader's flag or a patch, field or wall ticks) `hatch`; `ignored` `ignored`.
 */
import { PDF_REGION_SYMBOLS } from '../../config/pdf-policy'
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import {
  LINEWORK_CURVE,
  LINEWORK_HATCH,
  type LineworkPathStyle,
  type PageLinework,
} from '../../integrations/pdf/linework'
import { SNAP_CLASS, type SnapClass } from '../snap/snap-class'
import { padBox } from './frame'
import { EDGE_CLASS, type EdgeIgnores, heavy, preparePage } from './edge-classes'
import { readGrids } from './grids'
import { readMatchLines } from './match-lines'
import { LineGrid, strokesOf, toSegment } from './region-callouts'
import { applyPatternFills } from './pattern-fills'
import { notEdgeParts, PageEdges, type RegionsInput } from './regions'
import { segmentIndex } from './segment-index'
import { readSpotElevations } from './spot-elevations'
import { textPhrases } from './text-phrases'

/** What the classes are read with besides the linework (all optional but the text). */
export interface SnapClassesInput {
  /** The page's text runs (label frames, dimensions, spot elevations, gridline labels, heads). */
  runs: readonly PdfTextRun[]
  /** The page's gridlines, page mm; absent: read here (`readGrids` over the whole page). */
  gridLines?: readonly { a: Point2; b: Point2 }[]
  /** S8: annotation layer names (default `PDF_REGION_SYMBOLS.annotationLayerNames`). */
  annotationLayers?: readonly string[]
  layerNames?: RegionsInput['layerNames']
  /** S9, R7: what the project ignores on the page (`regionEdgeInputFor`). */
  ignore?: EdgeIgnores
  /** Real mm per paper mm at a point (doors and furniture by real size); absent: unknown. */
  ratioAt?: (p: Point2) => number | null
  /**
   * `SR-4`'s seam: segment indices recognized as SHX text strokes (a list, or a mask with one
   * non-zero byte per SHX segment). Absent: none.
   */
  shx?: ArrayLike<number> | ReadonlySet<number>
  /**
   * Of `shx`, the strokes inside AutoCAD's SHX annotation boxes (`ShxText.boxed`, same forms).
   * These stay `shx` inside a pattern fill; the rest of `shx` (the geometric detector's) become
   * `hatch` there (R16). Absent: none.
   */
  shxBoxed?: ArrayLike<number> | ReadonlySet<number>
  /** 1 per segment of the set's sheet furniture (`furnitureMask`). Absent: none. */
  furniture?: Uint8Array
}

const holds = (box: PdfBox, p: Point2) =>
  p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY

const isWhite = (color: string) => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color)
  return !!m && [m[1], m[2], m[3]].every((h) => Number.parseInt(h, 16) >= 0xf0)
}

/**
 * Nothing visible drawn: a white stroke (a mask), or neither a visible stroke nor fill. A stroke of
 * width 0 is the thinnest line the device draws (a hairline), not an invisible one: TOWER2's
 * logistics plans draw everything so.
 */
export function invisible(style: LineworkPathStyle | null): boolean {
  if (!style) return false
  const stroke =
    !!style.stroke && style.stroke !== 'none' && style.widthMm >= 0 && !isWhite(style.stroke)
  const fill = !!style.fill && style.fill !== 'none' && !isWhite(style.fill)
  return !stroke && !fill
}

/** Arrowheads at most this large are no filled outlines (mm, paper). */
const ARROWHEAD_MAX_MM = 5
/**
 * Triangles of a tessellated fill at most this large are tiles of a strip, not filled outlines (mm,
 * paper; Binding 3A's tiles are 0.76 mm across and up to 3 mm long).
 */
export const TESSELLATION_TILE_MAX_MM = 3
/**
 * Arrow shafts longer than this are no leaders for snapping (mm, paper): their strokes keep their
 * edge class (a slope arrow across a bay becomes a line, which is acceptable).
 */
export const ARROW_SHAFT_MAX_MM = 60
/** Strokes within this of a gridline or a spot elevation's leader lie on it (mm, paper). */
const ON_LINE_MM = 0.3

/** The segments of `linework` lying along the polyline or line a→b (both ends within reach). */
function segmentsAlong(
  grid: LineGrid,
  a: Point2,
  b: Point2,
  out: Set<number> | Uint8Array,
  value = 1,
): void {
  const box = padBox(
    {
      minX: Math.min(a.x, b.x),
      minY: Math.min(a.y, b.y),
      maxX: Math.max(a.x, b.x),
      maxY: Math.max(a.y, b.y),
    },
    ON_LINE_MM + 0.2,
  )
  for (const k of grid.query(box)) {
    const stroke = grid.lines[k] as ReturnType<typeof strokesOf>[number]
    if (toSegment(stroke.a, a, b).d >= ON_LINE_MM || toSegment(stroke.b, a, b).d >= ON_LINE_MM)
      continue
    for (const s of stroke.segments) {
      if (out instanceof Set) out.add(s)
      else out[s] = value
    }
  }
}

/** The page's snap classes (see the file comment); all `unknown` on a page too dense to read. */
export function snapClassesOf(linework: PageLinework, input: SnapClassesInput): Uint8Array {
  const n = linework.segmentCount
  const out = new Uint8Array(n)
  if (linework.tooDense || n === 0) return out
  const { runs } = input
  const phrases = textPhrases(runs)
  const index = segmentIndex(linework, { curves: true })
  const prep = preparePage(linework, index, phrases)
  const strokes = strokesOf(linework)
  const strokeGrid = new LineGrid(strokes)
  // Arrows and dimensions as region detection finds them (gridlines below, by the grids read).
  const parts = notEdgeParts(linework, strokes, runs, [], prep)
  const dimension = parts.dimensions
  // Spot elevations' leaders are dimension too.
  try {
    const spots = readSpotElevations({ runs, linework, bare: 'metres-to-mm' })
    for (const spot of spots.spots)
      for (let i = 1; i < spot.leader.length; i++)
        segmentsAlong(strokeGrid, spot.leader[i - 1], spot.leader[i], dimension)
  } catch {
    // A page whose spot elevations cannot be read keeps its lines.
  }
  // Arrow shafts as region detection finds them, but no stroke longer than a leader: a drawing
  // line meeting short strokes at an end reads as a shaft (TOWER1 S p33's beam lines, 464 mm;
  // TOWER2's logistics lines, 1,208 long segments on p3), and snapping keeps it a line.
  // Nor the edge of a filled shape (TOWER2's filled zones, whose sides meet short strokes).
  const filledSegment = filledSegments(linework)
  const excluded = new Set<number>(dimension)
  for (const stroke of strokes) {
    if (!stroke.segments.some((s) => parts.arrows.has(s))) continue
    if (Math.hypot(stroke.b.x - stroke.a.x, stroke.b.y - stroke.a.y) > ARROW_SHAFT_MAX_MM) continue
    for (const s of stroke.segments) if (parts.arrows.has(s) && !filledSegment[s]) excluded.add(s)
  }
  // Gridlines: given, or read with the page's dimensions; their bubbles are symbols.
  const gridline = new Uint8Array(n)
  const bubbles: { center: Point2; radiusMm: number }[] = []
  let gridLines = input.gridLines
  if (!gridLines) {
    try {
      const read = readGrids({ runs, linework, dimensions: parts.readings })
      gridLines = read.grids.map((grid) => ({ a: grid.start, b: grid.end }))
      for (const grid of read.grids)
        for (const center of grid.bubbleCentres)
          bubbles.push({ center, radiusMm: grid.bubbleRadiusMm })
    } catch {
      gridLines = []
    }
  }
  for (const line of gridLines) segmentsAlong(strokeGrid, line.a, line.b, gridline)
  const edges = new PageEdges(linework, excluded, readMatchLines(linework, runs), {
    prep,
    phrases,
    index,
    ...(input.annotationLayers ? { annotationLayers: input.annotationLayers } : {}),
    ...(input.layerNames ? { layerNames: input.layerNames } : {}),
    ...(input.ignore ? { ignore: input.ignore } : {}),
    ...(input.ratioAt ? { ratioAt: input.ratioAt } : {}),
  })
  const cls = edges.classes
  const heads = headSymbols(linework, edges, phrases)
  const arrowheads = smallTriangles(linework)
  const tiles = tessellationTiles(linework)
  const bubble = new Uint8Array(n)
  for (const { center, radiusMm } of bubbles) {
    const reach = radiusMm * 1.15 + 0.1
    for (const s of index.query(
      padBox({ minX: center.x, minY: center.y, maxX: center.x, maxY: center.y }, reach),
    )) {
      const c = linework.coords
      const a = Math.hypot(c[4 * s] - center.x, c[4 * s + 1] - center.y)
      const b = Math.hypot(c[4 * s + 2] - center.x, c[4 * s + 3] - center.y)
      if (a <= reach && b <= reach) bubble[s] = 1
    }
  }
  const styles = prep.styles
  for (let s = 0; s < n; s++) {
    const edge = cls[s]
    let snap: SnapClass
    // Ignored, or nothing visible drawn whatever the readers claimed (a white mask read as a shaft).
    if (edge === EDGE_CLASS.ignored || invisible(styles[s])) snap = SNAP_CLASS.ignored
    else if (edge === EDGE_CLASS.hatch || linework.segmentFlags[s] & LINEWORK_HATCH)
      snap = SNAP_CLASS.hatch
    else if (bubble[s] || heads[s]) snap = SNAP_CLASS.symbol
    else if (gridline[s] && edge !== EDGE_CLASS.symbol) snap = SNAP_CLASS.structure
    else if (dimension.has(s) && edge === EDGE_CLASS.annotation) snap = SNAP_CLASS.dimension
    else
      switch (edge) {
        case EDGE_CLASS.wall:
          snap = arrowheads[s]
            ? SNAP_CLASS.annotation
            : tiles[s]
              ? SNAP_CLASS.line
              : SNAP_CLASS.structure
          break
        case EDGE_CLASS.line:
          snap = heavy(prep, s) ? SNAP_CLASS.structure : SNAP_CLASS.line
          break
        case EDGE_CLASS.structuralDashed:
        case EDGE_CLASS.match:
        case EDGE_CLASS.step:
          snap = SNAP_CLASS.structure
          break
        case EDGE_CLASS.dashed:
        case EDGE_CLASS.door:
          snap = SNAP_CLASS.line
          break
        case EDGE_CLASS.annotation:
          snap = SNAP_CLASS.annotation
          break
        case EDGE_CLASS.symbol:
          snap = SNAP_CLASS.symbol
          break
        default:
          // None: white or unpainted (nothing to snap to), else halftone or a curve no arc.
          snap = invisible(styles[s]) ? SNAP_CLASS.ignored : SNAP_CLASS.line
      }
    out[s] = snap
  }
  // Irregular pattern fills (stipple, gravel, earth, batt) are hatch. The annotation boxes' SHX
  // and ignored still win; the detector's SHX does not (R16): its strokes take part in finding
  // the fields, and those a field takes stay hatch.
  const filled = applyPatternFills(linework, out, input.shxBoxed, runs)
  applyShx(out, input.shx, filled)
  if (input.furniture)
    for (let s = 0; s < n; s++)
      if (input.furniture[s] && !gridline[s] && !bubble[s]) out[s] = SNAP_CLASS.furniture
  return out
}

/** Per segment whether its path is filled with a visible color. */
function filledSegments(linework: PageLinework): Uint8Array {
  const out = new Uint8Array(linework.segmentCount)
  const paths = linework.paths
  if (!paths) return out
  for (let p = 0; p < paths.count; p++) {
    const style = paths.styles[paths.style[p]]
    if (!style?.fill || style.fill === 'none' || isWhite(style.fill)) continue
    out.fill(1, paths.firstSegment[p], paths.firstSegment[p] + paths.segmentCount[p])
  }
  return out
}

/**
 * SHX strokes are `shx` unless the project ignores them or a pattern fill took them (`filled`, 1
 * per segment `applyPatternFills` made `hatch`; never a box's stroke, R16).
 */
function applyShx(out: Uint8Array, shx: SnapClassesInput['shx'], filled: Uint8Array): void {
  if (!shx) return
  const mark = (s: number) => {
    if (s >= 0 && s < out.length && out[s] !== SNAP_CLASS.ignored && !filled[s])
      out[s] = SNAP_CLASS.shx
  }
  if (shx instanceof Uint8Array && shx.length === out.length) {
    for (let s = 0; s < out.length; s++) if (shx[s]) mark(s)
    return
  }
  if (shx instanceof Set) {
    for (const s of shx) mark(s)
    return
  }
  const list = shx as ArrayLike<number>
  for (let i = 0; i < list.length; i++) mark(list[i])
}

/**
 * Heads and tags (`symbol`): small closed clusters holding a recognized arc (a circle) and the
 * centre of a phrase, touching no fill. `PageEdges` keeps those drawn mostly at the structure
 * weight as structure; for snapping they are symbols whatever their weight.
 */
function headSymbols(
  linework: PageLinework,
  edges: PageEdges,
  phrases: readonly { box: PdfBox }[],
): Uint8Array {
  const out = new Uint8Array(linework.segmentCount)
  const max = PDF_REGION_SYMBOLS.symbolMaxPaperMm
  const cell = 10
  const cells = new Map<string, Point2[]>()
  for (const phrase of phrases) {
    const p = {
      x: (phrase.box.minX + phrase.box.maxX) / 2,
      y: (phrase.box.minY + phrase.box.maxY) / 2,
    }
    const key = `${Math.floor(p.x / cell)},${Math.floor(p.y / cell)}`
    const list = cells.get(key)
    if (list) list.push(p)
    else cells.set(key, [p])
  }
  const textIn = (box: PdfBox) => {
    for (let cx = Math.floor(box.minX / cell); cx <= Math.floor(box.maxX / cell); cx++)
      for (let cy = Math.floor(box.minY / cell); cy <= Math.floor(box.maxY / cell); cy++)
        for (const p of cells.get(`${cx},${cy}`) ?? []) if (holds(box, p)) return true
    return false
  }
  for (const cluster of edges.clusters) {
    if (cluster.touchesFill || cluster.freeEnds > 0) continue
    const b = cluster.box
    if (Math.max(b.maxX - b.minX, b.maxY - b.minY) > max) continue
    if (cluster.segments.every((s) => edges.classes[s] === EDGE_CLASS.symbol)) continue
    if (!cluster.segments.some((s) => linework.segmentArcs[s] >= 0)) continue
    if (!textIn(b)) continue
    for (const s of cluster.segments)
      if (edges.classes[s] === EDGE_CLASS.line || edges.classes[s] === EDGE_CLASS.symbol) out[s] = 1
  }
  return out
}

/** The segments of small filled triangles (arrowheads; `ARROWHEAD_MAX_MM`). */
function smallTriangles(linework: PageLinework): Uint8Array {
  const out = new Uint8Array(linework.segmentCount)
  const paths = linework.paths
  if (!paths) return out
  const c = linework.coords
  for (let p = 0; p < paths.count; p++) {
    const style = paths.styles[paths.style[p]]
    if (!style?.fill || style.fill === 'none' || isWhite(style.fill)) continue
    const first = paths.firstSegment[p]
    const count = paths.segmentCount[p]
    if (count < 2 || count > 4) continue
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    const corners = new Set<string>()
    for (let k = first; k < first + count; k++) {
      if (linework.segmentFlags[k] & LINEWORK_CURVE) {
        minX = Infinity
        break
      }
      for (const e of [0, 2]) {
        const x = c[4 * k + e]
        const y = c[4 * k + e + 1]
        minX = Math.min(minX, x)
        maxX = Math.max(maxX, x)
        minY = Math.min(minY, y)
        maxY = Math.max(maxY, y)
        corners.add(`${Math.round(x * 50)},${Math.round(y * 50)}`)
      }
    }
    if (!(maxX >= minX) || corners.size !== 3) continue
    if (Math.max(maxX - minX, maxY - minY) > ARROWHEAD_MAX_MM) continue
    for (let k = first; k < first + count; k++) out[k] = 1
  }
  return out
}

/**
 * The segments of small triangles in tessellated fills: a filled path holding at least two closed
 * three-segment loops (triangles), each loop no larger than `TESSELLATION_TILE_MAX_MM`.
 */
export function tessellationTiles(linework: PageLinework): Uint8Array {
  const out = new Uint8Array(linework.segmentCount)
  const paths = linework.paths
  if (!paths) return out
  const c = linework.coords
  const EPS = 1e-3
  const joins = (j: number, k: number) =>
    Math.abs(c[4 * j + 2] - c[4 * k]) < EPS && Math.abs(c[4 * j + 3] - c[4 * k + 1]) < EPS
  const small: number[] = []
  for (let p = 0; p < paths.count; p++) {
    const style = paths.styles[paths.style[p]]
    if (!style?.fill || style.fill === 'none' || isWhite(style.fill)) continue
    const first = paths.firstSegment[p]
    const end = first + paths.segmentCount[p]
    if (end - first < 6) continue
    let triangles = 0
    small.length = 0
    for (let k = first; k < end; ) {
      let j = k
      // A loop ends where it closes, even when the next one starts at the same corner.
      while (j + 1 < end && !joins(j, k) && joins(j, j + 1)) j++
      if (j - k === 2 && joins(j, k) && !(linework.segmentFlags[k] & LINEWORK_CURVE)) {
        triangles++
        let minX = Infinity
        let minY = Infinity
        let maxX = -Infinity
        let maxY = -Infinity
        for (let m = k; m <= j; m++) {
          minX = Math.min(minX, c[4 * m], c[4 * m + 2])
          maxX = Math.max(maxX, c[4 * m], c[4 * m + 2])
          minY = Math.min(minY, c[4 * m + 1], c[4 * m + 3])
          maxY = Math.max(maxY, c[4 * m + 1], c[4 * m + 3])
        }
        if (Math.max(maxX - minX, maxY - minY) <= TESSELLATION_TILE_MAX_MM) small.push(k)
      }
      k = j + 1
    }
    if (triangles < 2) continue
    for (const k of small) out.fill(1, k, k + 3)
  }
  return out
}

/** Per-segment stroke style bits (`strokeStyleBits`): for `SR-4`'s `noText` mask in wave 2. */
export const STROKE_BITS = Object.freeze({ dashed: 1, noStroke: 2, white: 4 })

/**
 * Per segment its path's stroke bits (`STROKE_BITS`: dashed, not stroked, near-white stroke with
 * every channel at least 0xF0); all 0 when the linework was read without paths. A segment with any
 * bit set is what `shxNoTextMask` (`./shx-text.ts`) marks.
 */
export function strokeStyleBits(linework: PageLinework): Uint8Array {
  const out = new Uint8Array(linework.segmentCount)
  const paths = linework.paths
  if (!paths) return out
  for (let p = 0; p < paths.count; p++) {
    const style = paths.styles[paths.style[p]]
    let bits = 0
    if (style?.dashed) bits |= STROKE_BITS.dashed
    if (!style?.stroke || style.stroke === 'none' || !(style.widthMm > 0))
      bits |= STROKE_BITS.noStroke
    else if (isWhite(style.stroke)) bits |= STROKE_BITS.white
    if (!bits) continue
    out.fill(bits, paths.firstSegment[p], paths.firstSegment[p] + paths.segmentCount[p])
  }
  return out
}

/** The names of the snap classes, by value. */
export const SNAP_CLASS_NAMES: readonly string[] = (
  Object.entries(SNAP_CLASS) as [string, number][]
)
  .sort((a, b) => a[1] - b[1])
  .map(([name]) => name)

/** Segments per snap class (for surveys and diagnostics). */
export function snapClassCounts(classes: Uint8Array): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const value of classes) {
    const name = SNAP_CLASS_NAMES[value] ?? String(value)
    counts[name] = (counts[name] ?? 0) + 1
  }
  return counts
}
