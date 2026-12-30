/**
 * The linework reader (PDF-3 plan; brief, P3-c): the vector drawing of a PDF page as segments and
 * recognized circular arcs in page millimetres, for snapping and measuring, with joined lines and
 * hatching recognized.
 *
 * - **Source:** pdf.js's operator list of the page (`page.getOperatorList()`, the display intent with
 *   the annotation appearances the page view draws), which the pdf.js worker produces off the main
 *   thread. Walking the list (transforms, flattening, arc fitting) runs on the main thread in chunks
 *   of `PDF_CONTENT_SNAP.operatorsPerChunk` operators with a yield between them, so a dense page does
 *   not block input; the signal is checked at every yield. pdf.js cannot cancel an operator list
 *   already asked for: an abort during it rejects as soon as it resolves, and the list is freed with
 *   the page (`PdfReader.releasePage`).
 * - **Read:** every painted path (stroke, fill or both) with the current transformation matrix, form
 *   XObject matrices and annotation transforms applied. A path only used as a clip (`W n`) is not
 *   read. Text is not read (glyphs are drawn from the fonts, not from path operators), nor are images
 *   and shadings.
 * - **Graphic state**, pushed and popped with `save`/`restore`, form XObjects and annotations: the
 *   line width in page mm, the stroke and fill colors, whether a dash array is set, and the clip.
 *   Each painted path gets a style (width, color, dash, paint) and a path number; they feed joined
 *   lines and hatching and are not kept on the result.
 * - **Clipping cuts what is read**: the clip is followed as a box in page mm, the intersection of
 *   every clip path (`W`/`W*`, pdf.js's `clip` op followed by the clipping path's `constructPath`)
 *   and form XObject `/BBox` since the last `restore`. A rectangular clip is exact; any other clip
 *   is its bounding box, and the paths under it are marked for hatching (`PATH_CLIP_NOT_RECT`).
 *   Straight segments and flattened curve pieces are trimmed to the box and dropped when wholly
 *   outside it; a trimmed end is no vertex. A recognized arc keeps its surviving pieces, split into
 *   one arc per contiguous run with its sweep trimmed.
 * - **Curves:** a cubic Bézier is flattened into segments no farther than
 *   `PDF_CONTENT_SNAP.curveFlatnessMm` from it (for nearest and intersection) and recognized as a
 *   circular arc when it lies within `PDF_CONTENT_SNAP.arcFitMm` of one; consecutive arcs of one path
 *   on the same circle merge (a circle drawn as four Béziers is one arc of sweep 2π).
 * - **Joined lines and hatching** (`./linework-analysis`): collinear dashes and touching pieces
 *   become joined lines (`lines`, `segmentLines`); hatch segments get `LINEWORK_HATCH`.
 * - **Optional content:** each segment and arc names the optional content it lies in (the stack of
 *   `/OC` marked content, form XObjects and annotations around it); `lineworkGroupVisible` decides it
 *   against a layer visibility, so the cache reads a page once and filters per tab.
 * - **Paths** (`ReadLineworkOptions.paths`, for reading drawings as data): each painted path's
 *   segments and style (width, stroke and fill color, dash) kept as `PageLinework.paths`. Off by
 *   default: snapping and the cache read without it and keep nothing more.
 * - **Ordinals** (`ReadLineworkOptions.ordinals`, for hiding drawing items on screen): the number
 *   of each path's and text's operator among the page's `constructPath`, `showText` and
 *   `showSpacedText` ops, in list order, with the paths and the painted text (`./linework-text`).
 *   The list read here is not the list pdf.js draws (its optimizer runs only on the second), so raw
 *   operator indices do not carry over; these ordinals do (`./hidden-ops.ts`). Only pdf.js's reader
 *   gives them: PDFium's list (`./pdfium/pdfium-page.ts`) is its own and is read without ordinals.
 * - **Annotations** (`ReadLineworkOptions.annotations`): read by default (snapping takes the
 *   markups and SHX text boxes the page view draws). The drawing analysis (the drawing index,
 *   region and room detection, `pdf/agent/drawing-source.ts`) reads with `annotations: false`:
 *   pdf.js's `annotationMode: DISABLE`, the page content only, as PDFium reads it.
 * - **Solid fills**: the segments of a path filled with a solid object color get `LINEWORK_FILLED`,
 *   the first of each such path `LINEWORK_FILL_START`, so a filled shape (a column's poché) is
 *   found from the snapping read without the paths (`pdf/measure/detect-fill`).
 * - **Cap:** a page with more than `PDF_CONTENT_SNAP.maxSegmentsPerPage` segments that are not hatch
 *   (counted after clipping) is `tooDense` and carries no segments; reading stops past
 *   `maxSegmentsRead` whatever the page holds. A scanned page yields none.
 *
 * Coordinates: page mm, origin at the lower-left corner of the unrotated page box, Y up (see
 * `./page-geometry`); angles in radians, 0 along +X, counterclockwise positive.
 */
import { PDF_CONTENT_SNAP } from '../../config/pdf-policy'
import { HATCH, PATH_CLIP_NOT_RECT, PATH_FILLED, analyzeLinework } from './linework-analysis'
import {
  BASE_TEXT,
  type LineworkTexts,
  TEXT_OPS,
  type TextState,
  createTextItems,
  textStep,
} from './linework-text'
import { type PdfPageFrame, mmPerUserUnit } from './page-geometry'

/** Sweep slack for merging curves into one full circle: PDFs often round path coordinates to 2-4 decimals. */
const FULL_CIRCLE_TOLERANCE_RAD = 1e-3

/** The status message of a page above the cap (plan, "Limits"). */
export const PDF_LINEWORK_TOO_DENSE_MESSAGE = 'This page is too dense to snap to its drawing.'

/** Optional content as pdf.js names it in a `beginMarkedContentProps` `OC` operator. */
export type PdfOptionalContent =
  | { type: 'OCG'; id: string }
  | {
      type: 'OCMD'
      /** Groups with `policy` (`AnyOn` when null), when there is no visibility expression. */
      ids?: readonly string[]
      id?: string
      policy?: string | null
      /** A visibility expression: `['And' | 'Or' | 'Not', ...ids or nested expressions]`. */
      expression?: PdfVisibilityExpression | null
    }

export type PdfVisibilityExpression = readonly (string | PdfVisibilityExpression)[]

/** The optional content a part of the drawing lies in: visible when every condition is. */
export interface LineworkGroup {
  conditions: readonly PdfOptionalContent[]
  /** Every optional content group the conditions name, for display and filtering. */
  layerIds: readonly string[]
}

/** Segment flag: the segment's start is a vertex of its path (not a point inside a curve). */
export const LINEWORK_START_VERTEX = 1
/** Segment flag: the segment's end is a vertex of its path. */
export const LINEWORK_END_VERTEX = 2
/** Segment flag: the segment is a piece of a flattened curve. */
export const LINEWORK_CURVE = 4
/** Segment flag (and joined-line flag): the segment is hatch. */
export const LINEWORK_HATCH = HATCH
/**
 * Segment flag: the segment belongs to a path filled with a solid color that is not a mask (not
 * white or nearly, not transparent, not a pattern): a column's poché, a pad.
 */
export const LINEWORK_FILLED = 16
/** Segment flag: the first segment kept of a `LINEWORK_FILLED` path (its segments follow it). */
export const LINEWORK_FILL_START = 32

/**
 * A fill color as `readLinework` names it that paints a drawn object: not transparent, not a
 * pattern, and not white or nearly (every channel at least 0xF0: a mask behind text).
 */
export function isSolidObjectFill(fill: string): boolean {
  if (!fill || fill === 'none' || fill === 'pattern') return false
  const hex = /^#([0-9a-f]{6})$/i.exec(fill.trim())?.[1]
  if (!hex) return true
  return ![0, 2, 4].every((i) => Number.parseInt(hex.slice(i, i + 2), 16) >= 0xf0)
}

/** A circular arc recognized in the drawing, in page mm. */
export interface LineworkArc {
  center: { x: number; y: number }
  radiusMm: number
  /** The angle of the arc's start point seen from the center, radians. */
  startAngle: number
  /** Signed sweep from the start, radians, counterclockwise positive; ±2π for a full circle. */
  sweep: number
  /** Index into `PageLinework.groups`, or -1 outside optional content. */
  group: number
  /** The flattened segments of the arc: `firstSegment` to `firstSegment + segmentCount - 1`. */
  firstSegment: number
  segmentCount: number
}

/**
 * One page's linework. Segments are stored in typed arrays (a dense sheet has hundreds of thousands):
 * segment `i` runs from (`coords[4i]`, `coords[4i+1]`) to (`coords[4i+2]`, `coords[4i+3]`).
 */
export interface PageLinework {
  pageIndex: number
  /** Number of segments (0 when `tooDense`). */
  segmentCount: number
  /** `[ax, ay, bx, by]` per segment, page mm. */
  coords: Float64Array
  /** Index into `groups` per segment, -1 outside optional content. */
  segmentGroups: Int32Array
  /** Index into `arcs` per segment, -1 when the segment is no part of a recognized arc. */
  segmentArcs: Int32Array
  /**
   * `LINEWORK_START_VERTEX | LINEWORK_END_VERTEX | LINEWORK_CURVE | LINEWORK_HATCH |
   * LINEWORK_FILLED | LINEWORK_FILL_START` per segment.
   */
  segmentFlags: Uint8Array
  arcs: readonly LineworkArc[]
  groups: readonly LineworkGroup[]
  /**
   * Joined lines: collinear dashes or touching pieces of one line, as one line from the first
   * piece's start to the last piece's end (gaps included). Line `l` runs from (`lines[4l]`,
   * `lines[4l+1]`) to (`lines[4l+2]`, `lines[4l+3]`), page mm.
   */
  lineCount: number
  lines: Float64Array
  /** Index into `groups` per joined line (that of its segments), -1 outside optional content. */
  lineGroups: Int32Array
  /**
   * Per joined line: `LINEWORK_HATCH` when its segments are hatch; `LINEWORK_START_VERTEX` and
   * `LINEWORK_END_VERTEX` when its start or end is a vertex of its path (not trimmed by a clip).
   */
  lineFlags: Uint8Array
  /** The joined line of each segment, -1 when the segment is alone on its line. */
  segmentLines: Int32Array
  /** More segments that are not hatch than `PDF_CONTENT_SNAP.maxSegmentsPerPage`: nothing is kept. */
  tooDense: boolean
  /** What the reading found (`LWS-0` diagnostics); absent on pages not from `readLinework`. */
  stats?: LineworkReadStats
  /** The painted paths, when read with `paths: true` or `ordinals: true` (`ReadLineworkOptions`). */
  paths?: LineworkPaths
  /**
   * The `constructPath`, `showText` and `showSpacedText` ops of the list read, the count the drawn
   * list must match (`./hidden-ops.ts`). Only when read with `ordinals: true`, and not on a page
   * `tooDense`.
   */
  ordinalCount?: number
  /** The painted text, when read with `ordinals: true`; not on a page `tooDense`. */
  texts?: LineworkTexts
}

/** The style of a painted path (`LineworkPaths`). */
export interface LineworkPathStyle {
  /** The stroke's width in page mm; 0 for a path only filled. */
  widthMm: number
  /**
   * The stroke and fill colors as the operator list gives them (`#rrggbb` for most), `pattern` for
   * a pattern (often hatch) and `none` for transparent; null when the path is not stroked or filled.
   */
  stroke: string | null
  fill: string | null
  dashed: boolean
}

/**
 * The painted paths of a page (`readLinework` with `paths: true`): path `p` holds the segments
 * `firstSegment[p]` to `firstSegment[p] + segmentCount[p] - 1` (none when a clip removed them all),
 * in drawing order, and its style `styles[style[p]]`.
 */
export interface LineworkPaths {
  count: number
  firstSegment: Int32Array
  segmentCount: Int32Array
  style: Int32Array
  styles: readonly LineworkPathStyle[]
  /**
   * The ordinal of each path's op when read with `ordinals: true` (`./hidden-ops.ts`); -1 for a
   * path that also sets a clip (`W f`): pdf.js sets the clip while it draws the path, so skipping
   * it would hand the clip to the next path. Such a path cannot be hidden.
   */
  ordinal?: Int32Array
}

/** Counts of one reading, for the diagnostics. */
export interface LineworkReadStats {
  /** Painted paths read. */
  paths: number
  /** Segments trimmed by a clip, and segments dropped as wholly outside one. */
  clippedSegments: number
  droppedSegments: number
  /** Distinct styles (width, color, dash, paint) of the painted paths. */
  styles: number
  /** Joined lines bridging at least one gap (dash-like runs). */
  dashedLines: number
  hatchSegments: number
  hatchFamilies: number
  /** Regular groups recognized as table rules (revision blocks, schedules) and so not hatch. */
  tableGroups: number
  /** Segments read before the cap (the hard limit `maxSegmentsRead` when the page stopped there). */
  segmentsRead: number
  /** Time spent on joined lines and hatching, ms. */
  analysisMs: number
  /** Shading fills (`sh`) and images painted on the page: not read as linework. */
  shadings: number
  images: number
}

/** A joined line of a `PageLinework` as plain values. */
export interface LineworkLine {
  a: { x: number; y: number }
  b: { x: number; y: number }
  group: number
  flags: number
}

export function lineworkLine(linework: PageLinework, index: number): LineworkLine {
  const c = linework.lines
  const i = index * 4
  return {
    a: { x: c[i], y: c[i + 1] },
    b: { x: c[i + 2], y: c[i + 3] },
    group: linework.lineGroups[index],
    flags: linework.lineFlags[index],
  }
}

/** The joined-line fields of a page without joined lines (fixtures written by hand). */
export function noJoinedLines(
  segmentCount: number,
): Pick<PageLinework, 'lineCount' | 'lines' | 'lineGroups' | 'lineFlags' | 'segmentLines'> {
  return {
    lineCount: 0,
    lines: new Float64Array(0),
    lineGroups: new Int32Array(0),
    lineFlags: new Uint8Array(0),
    segmentLines: new Int32Array(segmentCount).fill(-1),
  }
}

/** A segment of a `PageLinework` as plain values. */
export interface LineworkSegment {
  a: { x: number; y: number }
  b: { x: number; y: number }
  group: number
  arc: number
  flags: number
}

export function lineworkSegment(linework: PageLinework, index: number): LineworkSegment {
  const c = linework.coords
  const i = index * 4
  return {
    a: { x: c[i], y: c[i + 1] },
    b: { x: c[i + 2], y: c[i + 3] },
    group: linework.segmentGroups[index],
    arc: linework.segmentArcs[index],
    flags: linework.segmentFlags[index],
  }
}

/** pdf.js `AnnotationMode.DISABLE`: the page content without annotations (checked by a test). */
export const PDF_ANNOTATION_MODE_DISABLE = 0

/** What `readLinework` needs of a page: pdf.js `PDFPageProxy` fits. */
export interface LineworkPageSource {
  view: readonly number[]
  userUnit: number
  getOperatorList(params?: {
    annotationMode?: number
  }): Promise<{ fnArray: ArrayLike<number>; argsArray: readonly unknown[] }>
}

export interface ReadLineworkOptions {
  pageIndex?: number
  signal?: AbortSignal
  /** Overrides of `PDF_CONTENT_SNAP` (tests). */
  maxSegments?: number
  maxSegmentsRead?: number
  operatorsPerChunk?: number
  /** Keep each painted path's segments and style (`PageLinework.paths`); off for snapping. */
  paths?: boolean
  /**
   * Read the annotations' appearances with the page (default true). False for the drawing
   * analysis: the page content only (see the module comment).
   */
  annotations?: boolean
  /**
   * Read the ordinals (see the module comment): `PageLinework.ordinalCount`, `LineworkPaths.ordinal`
   * and `PageLinework.texts`. Implies `paths` and the annotations, which the drawn list holds.
   */
  ordinals?: boolean
}

/**
 * The operator numbers of pdf.js read here (`OPS` of pdfjs-dist 6; checked against the library in
 * the tests). Written out so this module does not load the library.
 */
export const LINEWORK_OPS = Object.freeze({
  setLineWidth: 2,
  setDash: 6,
  setGState: 9,
  save: 10,
  restore: 11,
  transform: 12,
  stroke: 20,
  closeStroke: 21,
  fill: 22,
  eoFill: 23,
  fillStroke: 24,
  eoFillStroke: 25,
  closeFillStroke: 26,
  closeEOFillStroke: 27,
  endPath: 28,
  clip: 29,
  eoClip: 30,
  setStrokeColor: 52,
  setStrokeColorN: 53,
  setFillColor: 54,
  setFillColorN: 55,
  setStrokeGray: 56,
  setFillGray: 57,
  setStrokeRGBColor: 58,
  setFillRGBColor: 59,
  setStrokeCMYKColor: 60,
  setFillCMYKColor: 61,
  beginMarkedContent: 69,
  beginMarkedContentProps: 70,
  endMarkedContent: 71,
  paintFormXObjectBegin: 74,
  paintFormXObjectEnd: 75,
  beginAnnotation: 80,
  endAnnotation: 81,
  constructPath: 91,
  setStrokeTransparent: 92,
  setFillTransparent: 93,
  // Counted only (what get_page_geometry cannot read).
  shadingFill: 62,
  paintImageMaskXObject: 83,
  paintImageXObject: 85,
  paintInlineImageXObject: 86,
  ...TEXT_OPS,
})

/** The path commands inside a `constructPath` buffer (pdf.js `DrawOPS`). */
const DRAW = { moveTo: 0, lineTo: 1, curveTo: 2, quadraticCurveTo: 3, closePath: 4 } as const

const PAINT_OPS = new Set<number>([
  LINEWORK_OPS.stroke,
  LINEWORK_OPS.closeStroke,
  LINEWORK_OPS.fill,
  LINEWORK_OPS.eoFill,
  LINEWORK_OPS.fillStroke,
  LINEWORK_OPS.eoFillStroke,
  LINEWORK_OPS.closeFillStroke,
  LINEWORK_OPS.closeEOFillStroke,
])

/** An affine matrix `[a, b, c, d, e, f]` as in PDF and canvas: x' = a x + c y + e, y' = b x + d y + f. */
export type Matrix = readonly [number, number, number, number, number, number]

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

/** `m ∘ n`: apply `n`, then `m` (canvas `transform`: the new matrix is applied first). */
export function compose(m: Matrix, n: ArrayLike<number>): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ]
}

export function isMatrix(value: unknown): value is ArrayLike<number> {
  return (
    value != null &&
    typeof value === 'object' &&
    typeof (value as ArrayLike<number>).length === 'number' &&
    (value as ArrayLike<number>).length >= 6
  )
}

class TooDense extends Error {}

/** A growing set of segments in typed arrays. */
class SegmentBuffer {
  count = 0
  coords = new Float64Array(4 * 1024)
  groups = new Int32Array(1024)
  arcs = new Int32Array(1024)
  flags = new Uint8Array(1024)
  /** The path number of each segment (for joined lines and hatching; not kept). */
  paths = new Int32Array(1024)
  constructor(private readonly max: number) {}

  push(
    ax: number,
    ay: number,
    bx: number,
    by: number,
    group: number,
    flags: number,
    path: number,
  ): void {
    if (ax === bx && ay === by) return
    if (this.count >= this.max) throw new TooDense()
    if (this.count === this.groups.length) this.grow()
    const i = this.count++
    this.coords[4 * i] = ax
    this.coords[4 * i + 1] = ay
    this.coords[4 * i + 2] = bx
    this.coords[4 * i + 3] = by
    this.groups[i] = group
    this.arcs[i] = -1
    this.flags[i] = flags
    this.paths[i] = path
  }

  /** Moves segments `[mid, to)` before `[from, mid)` (a clipped closed curve made contiguous). */
  rotate(from: number, mid: number, to: number): void {
    const order = (array: Float64Array | Int32Array | Uint8Array, width: number) => {
      const tail = array.slice(width * mid, width * to)
      array.copyWithin(width * (from + to - mid), width * from, width * mid)
      array.set(tail, width * from)
    }
    order(this.coords, 4)
    order(this.groups, 1)
    order(this.arcs, 1)
    order(this.flags, 1)
    order(this.paths, 1)
  }

  private grow(): void {
    const n = this.groups.length * 2
    const coords = new Float64Array(4 * n)
    coords.set(this.coords)
    this.coords = coords
    const groups = new Int32Array(n)
    groups.set(this.groups)
    this.groups = groups
    const arcs = new Int32Array(n)
    arcs.set(this.arcs)
    this.arcs = arcs
    const flags = new Uint8Array(n)
    flags.set(this.flags)
    this.flags = flags
    const paths = new Int32Array(n)
    paths.set(this.paths)
    this.paths = paths
  }
}

interface Point {
  x: number
  y: number
}

/** The point at `t` of the cubic Bézier `p0 p1 p2 p3`. */
function bezierPoint(p: readonly Point[], t: number): Point {
  const u = 1 - t
  const a = u * u * u
  const b = 3 * u * u * t
  const c = 3 * u * t * t
  const d = t * t * t
  return {
    x: a * p[0].x + b * p[1].x + c * p[2].x + d * p[3].x,
    y: a * p[0].y + b * p[1].y + c * p[2].y + d * p[3].y,
  }
}

/** The circle through three points, or null when they are (nearly) on one line. */
function circleThrough(a: Point, b: Point, c: Point): { x: number; y: number; r: number } | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y))
  const scale = Math.max(Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(c.x - a.x, c.y - a.y))
  if (!(Math.abs(d) > 1e-12 * scale * scale)) return null
  const a2 = a.x * a.x + a.y * a.y
  const b2 = b.x * b.x + b.y * b.y
  const c2 = c.x * c.x + c.y * c.y
  const x = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d
  const y = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d
  return { x, y, r: Math.hypot(a.x - x, a.y - y) }
}

/** An angle brought into (-π, π]. */
function wrap(angle: number): number {
  let a = angle % (2 * Math.PI)
  if (a <= -Math.PI) a += 2 * Math.PI
  else if (a > Math.PI) a -= 2 * Math.PI
  return a
}

/** Smallest sweep, radians, of an arc worth recognizing (shorter ones read as lines). */
const MIN_ARC_SWEEP = (0.5 * Math.PI) / 180

/** The circular arc a cubic Bézier in page mm draws, within `tolerance`, or null. */
export function fitBezierArc(
  p: readonly Point[],
  tolerance: number,
): { center: Point; radiusMm: number; startAngle: number; sweep: number } | null {
  const mid = bezierPoint(p, 0.5)
  const circle = circleThrough(p[0], mid, p[3])
  if (!circle) return null
  for (const t of [0.125, 0.25, 0.375, 0.625, 0.75, 0.875]) {
    const q = bezierPoint(p, t)
    if (Math.abs(Math.hypot(q.x - circle.x, q.y - circle.y) - circle.r) > tolerance) return null
  }
  const angle = (q: Point) => Math.atan2(q.y - circle.y, q.x - circle.x)
  const a0 = angle(p[0])
  const sweep = wrap(angle(mid) - a0) + wrap(angle(p[3]) - angle(mid))
  if (Math.abs(sweep) < MIN_ARC_SWEEP) return null
  return { center: { x: circle.x, y: circle.y }, radiusMm: circle.r, startAngle: a0, sweep }
}

/** Whether optional content is visible with `isGroupVisible` (pdf.js `OptionalContentConfig`). */
export function optionalContentVisible(
  content: PdfOptionalContent | null | undefined,
  isGroupVisible: (id: string) => boolean | undefined,
): boolean {
  if (!content) return true
  const group = (id: string) => isGroupVisible(id) ?? true
  const expression = (array: PdfVisibilityExpression): boolean => {
    if (array.length < 2) return true
    const operator = array[0]
    const states = array.slice(1).map((e) => (typeof e === 'string' ? group(e) : expression(e)))
    if (operator === 'Not') return !states[0]
    if (operator === 'Or') return states.some(Boolean)
    if (operator === 'And') return states.every(Boolean)
    return true
  }
  if (content.type === 'OCG') return group(content.id)
  if (content.type === 'OCMD') {
    if (content.expression && content.expression.length > 0) return expression(content.expression)
    const ids = content.ids ?? (content.id ? [content.id] : [])
    if (ids.length === 0) return true
    const states = ids.map(group)
    switch (content.policy) {
      case 'AllOn':
        return states.every(Boolean)
      case 'AnyOff':
        return states.some((s) => !s)
      case 'AllOff':
        return states.every((s) => !s)
      default:
        return states.some(Boolean)
    }
  }
  return true
}

/** Whether a linework group is visible: every condition around it is. */
export function lineworkGroupVisible(
  group: LineworkGroup | undefined,
  isGroupVisible: (id: string) => boolean | undefined,
): boolean {
  return !group || group.conditions.every((c) => optionalContentVisible(c, isGroupVisible))
}

function collectIds(content: PdfOptionalContent, into: Set<string>): void {
  if (content.type === 'OCG') {
    into.add(content.id)
    return
  }
  for (const id of content.ids ?? []) into.add(id)
  if (content.id) into.add(content.id)
  const walk = (e: PdfVisibilityExpression) => {
    for (const item of e.slice(1)) {
      if (typeof item === 'string') into.add(item)
      else walk(item)
    }
  }
  if (content.expression) walk(content.expression)
}

function asOptionalContent(value: unknown): PdfOptionalContent | null {
  if (!value || typeof value !== 'object') return null
  const type = (value as { type?: unknown }).type
  return type === 'OCG' || type === 'OCMD' ? (value as PdfOptionalContent) : null
}

function abortError(): Error {
  return new DOMException('Reading the drawing was canceled.', 'AbortError')
}

const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** An axis-aligned box in page mm. */
export interface Box {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** Slack around a clip box, mm: a line drawn on the clip's edge stays whole. */
const CLIP_SLACK_MM = 1e-3

/** The graphic state the reader follows. */
interface GraphicState {
  ctm: Matrix
  /** Line width in the user space of the stroke (scaled by the matrix at paint time). */
  lineWidth: number
  dashed: boolean
  /** Stroke and fill color as numbers interned per reading (`colorKey` values). */
  strokeColor: number
  fillColor: number
  /** The clip's box in page mm, or null when nothing clips. */
  clip: Box | null
  /** Some clip in force is no axis-aligned rectangle. */
  clipNotRect: boolean
  /** One number per distinct clip (box and shape), for hatch sources; 0 without clip. */
  clipId: number
  /** Followed only with `ReadLineworkOptions.ordinals`. */
  text: TextState
}

const BASE_STATE: GraphicState = {
  ctm: IDENTITY,
  lineWidth: 1,
  dashed: false,
  strokeColor: 0,
  fillColor: 0,
  clip: null,
  clipNotRect: false,
  clipId: 0,
  text: BASE_TEXT,
}

/** A color operator's arguments as one comparable value. */
function colorKey(fn: number, args: readonly unknown[] | null): string {
  if (fn === LINEWORK_OPS.setStrokeTransparent || fn === LINEWORK_OPS.setFillTransparent)
    return 'none'
  const first = args?.[0]
  const pattern = fn === LINEWORK_OPS.setStrokeColorN || fn === LINEWORK_OPS.setFillColorN
  // A pattern's IR starts with its type's name ("TilingPattern", "Shading"); a color is `#rrggbb`.
  if (typeof first === 'string') return pattern && !first.startsWith('#') ? 'pattern' : first
  if (pattern) return 'pattern'
  return args ? JSON.stringify(args) : ''
}

/** Whether a dash array (`setDash` or `/D`) draws dashes. */
function isDashed(array: unknown): boolean {
  return Array.isArray(array) && array.some((v) => typeof v === 'number' && v > 0)
}

/** The page-mm box of a path buffer under `m`, and whether it is an axis-aligned rectangle. */
export function clipShape(data: ArrayLike<number>, m: Matrix): { box: Box; rect: boolean } | null {
  const xs: number[] = []
  const ys: number[] = []
  let moves = 0
  let curves = false
  // Bounds kept as points arrive: a clip path can have more points than `Math.min(...xs)` can spread.
  const box: Box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  const add = (x: number, y: number) => {
    const px = m[0] * x + m[2] * y + m[4]
    const py = m[1] * x + m[3] * y + m[5]
    xs.push(px)
    ys.push(py)
    if (px < box.minX) box.minX = px
    if (px > box.maxX) box.maxX = px
    if (py < box.minY) box.minY = py
    if (py > box.maxY) box.maxY = py
  }
  for (let i = 0; i < data.length; ) {
    const command = data[i++]
    if (command === DRAW.moveTo) {
      moves++
      add(data[i++], data[i++])
    } else if (command === DRAW.lineTo) add(data[i++], data[i++])
    else if (command === DRAW.curveTo) {
      curves = true
      for (let k = 0; k < 3; k++) add(data[i++], data[i++])
    } else if (command === DRAW.quadraticCurveTo) {
      curves = true
      for (let k = 0; k < 2; k++) add(data[i++], data[i++])
    } else if (command !== DRAW.closePath) return null
  }
  if (xs.length === 0) return null
  let rect = !curves && moves === 1 && xs.length >= 4 && xs.length <= 5
  if (rect) {
    const eps = CLIP_SLACK_MM
    const corner = (k: number) =>
      (Math.abs(xs[k] - box.minX) < eps ? 0 : Math.abs(xs[k] - box.maxX) < eps ? 1 : -1) +
      (Math.abs(ys[k] - box.minY) < eps ? 0 : Math.abs(ys[k] - box.maxY) < eps ? 2 : -9)
    const corners = xs.map((_, k) => corner(k))
    const distinct = new Set(corners)
    // Four corners, each step changing one coordinate (x: 1, y: 2): the rectangle itself.
    rect = corners.every((k) => k >= 0) && distinct.size === 4
    for (let k = 1; rect && k < corners.length; k++) {
      const change = corners[k] ^ corners[k - 1]
      rect = change === 1 || change === 2 || change === 0
    }
  }
  return { box, rect }
}

/** The parameters `[t0, t1]` of the part of a segment inside a clip box (`clipSegment`). */
const clipped = { t0: 0, t1: 1 }

/**
 * The part of segment a→b inside `box`, as `clipped.t0` to `clipped.t1` (Liang–Barsky), or false
 * when the segment lies wholly outside. Inside and outside are decided with `CLIP_SLACK_MM` around
 * the box (a line on the clip's edge stays), the cut is at the box itself. No allocation: it runs
 * per segment.
 */
function clipSegment(box: Box, ax: number, ay: number, bx: number, by: number): boolean {
  const slack = CLIP_SLACK_MM
  if (
    ax >= box.minX - slack &&
    ax <= box.maxX + slack &&
    bx >= box.minX - slack &&
    bx <= box.maxX + slack &&
    ay >= box.minY - slack &&
    ay <= box.maxY + slack &&
    by >= box.minY - slack &&
    by <= box.maxY + slack
  ) {
    clipped.t0 = 0
    clipped.t1 = 1
    return true
  }
  if (!clipTo(box, slack, ax, ay, bx, by)) return false
  const t0 = clipped.t0
  const t1 = clipped.t1
  if (clipTo(box, 0, ax, ay, bx, by)) return true
  clipped.t0 = t0
  clipped.t1 = t1
  return true
}

/** Liang–Barsky against `box` grown by `slack`: `clipped`, or false when wholly outside. */
function clipTo(box: Box, slack: number, ax: number, ay: number, bx: number, by: number): boolean {
  clipped.t0 = 0
  clipped.t1 = 1
  const dx = bx - ax
  const dy = by - ay
  return (
    clipEdge(-dx, ax - (box.minX - slack)) &&
    clipEdge(dx, box.maxX + slack - ax) &&
    clipEdge(-dy, ay - (box.minY - slack)) &&
    clipEdge(dy, box.maxY + slack - ay) &&
    clipped.t0 < clipped.t1
  )
}

/** One Liang–Barsky edge test: narrows `clipped`, false when the segment is outside the edge. */
function clipEdge(p: number, q: number): boolean {
  if (p === 0) return q >= 0
  const r = q / p
  if (p < 0) {
    if (r > clipped.t1) return false
    if (r > clipped.t0) clipped.t0 = r
  } else {
    if (r < clipped.t0) return false
    if (r < clipped.t1) clipped.t1 = r
  }
  return true
}

/** The page's linework (see the module comment). Rejects with an `AbortError` when `signal` aborts. */
export async function readLinework(
  page: LineworkPageSource,
  options: ReadLineworkOptions = {},
): Promise<PageLinework> {
  const { signal } = options
  const pageIndex = options.pageIndex ?? 0
  const maxSegments = options.maxSegments ?? PDF_CONTENT_SNAP.maxSegmentsPerPage
  const maxRead = Math.max(maxSegments, options.maxSegmentsRead ?? PDF_CONTENT_SNAP.maxSegmentsRead)
  const chunk = Math.max(1, options.operatorsPerChunk ?? PDF_CONTENT_SNAP.operatorsPerChunk)
  const readOrdinals = options.ordinals === true
  const readPaths = options.paths === true || readOrdinals
  if (signal?.aborted) throw abortError()
  const list = await (options.annotations === false && !readOrdinals
    ? page.getOperatorList({ annotationMode: PDF_ANNOTATION_MODE_DISABLE })
    : page.getOperatorList())
  if (signal?.aborted) throw abortError()

  const frame: PdfPageFrame = { view: page.view, userUnit: page.userUnit || 1 }
  const mm = mmPerUserUnit(frame)
  const x0 = Math.min(frame.view[0], frame.view[2])
  const y0 = Math.min(frame.view[1], frame.view[3])
  /** User space to page mm. */
  const toPage: Matrix = [mm, 0, 0, mm, -x0 * mm, -y0 * mm]

  const buffer = new SegmentBuffer(maxRead)
  const arcs: LineworkArc[] = []
  const groups: LineworkGroup[] = []
  const groupIndex = new Map<string, number>()

  let state: GraphicState = BASE_STATE
  const saved: GraphicState[] = []
  /** Form XObjects and annotations: the state and save depth to return to. */
  const frames: { state: GraphicState; saved: number }[] = []
  /** Marked content: an optional content condition, or null for other marked content. */
  const marked: (PdfOptionalContent | null)[] = []
  let currentGroup = -1
  /** A `clip`/`eoClip` op waits for its path (the next `constructPath`). */
  let pendingClip = false
  const clipIds = new Map<string, number>()

  /** Per painted path: style, clip and `PATH_*` flags (`./linework-analysis`). */
  const pathStyles: number[] = []
  const pathClips: number[] = []
  const pathFlags: number[] = []
  /** Per painted path: its fill color id, -1 when not filled (`LINEWORK_FILLED`). */
  const pathFills: number[] = []
  /**
   * Styles by width (µm), stroke and fill color, dash and paint. Both colors count: a gray column
   * filled and outlined in black is not the white mask beside it.
   */
  const styleIndex = new Map<string, number>()
  /** The styles in index order, kept only with the paths. */
  const styleList: { widthMm: number; stroke: number; fill: number; dashed: boolean }[] = []
  /** Colors interned as numbers; 0 is black, the initial color. */
  const colors = new Map<string, number>([['#000000', 0]])
  const colorId = (fn: number, args: readonly unknown[] | null) => {
    const key = colorKey(fn, args)
    let id = colors.get(key)
    if (id === undefined) {
      id = colors.size
      colors.set(key, id)
    }
    return id
  }
  let pathNumber = -1
  /** The ordinal of the operator being read: every list counts them, it costs an integer. */
  let ordinal = -1
  /** Per painted path: its ordinal, -1 when it also clips; with `options.ordinals`. */
  const pathOrdinals: number[] = []
  const textItems = readOrdinals ? createTextItems() : null
  let shadings = 0
  let images = 0
  let clippedSegments = 0
  let droppedSegments = 0
  /** Counts trims and drops, so an arc knows whether the clip touched it. */
  let clipEvents = 0

  const updateGroup = () => {
    const conditions = marked.filter((c): c is PdfOptionalContent => c !== null)
    if (conditions.length === 0) {
      currentGroup = -1
      return
    }
    const key = JSON.stringify(conditions)
    let index = groupIndex.get(key)
    if (index === undefined) {
      const ids = new Set<string>()
      for (const c of conditions) collectIds(c, ids)
      index = groups.length
      groups.push({ conditions, layerIds: [...ids] })
      groupIndex.set(key, index)
    }
    currentGroup = index
  }

  /** Intersects the clip with a clipping shape in page mm. */
  const applyClip = (shape: { box: Box; rect: boolean }) => {
    const old = state.clip
    const box: Box = old
      ? {
          minX: Math.max(old.minX, shape.box.minX),
          minY: Math.max(old.minY, shape.box.minY),
          maxX: Math.min(old.maxX, shape.box.maxX),
          maxY: Math.min(old.maxY, shape.box.maxY),
        }
      : shape.box
    const notRect = state.clipNotRect || !shape.rect
    if (
      old &&
      notRect === state.clipNotRect &&
      box.minX === old.minX &&
      box.minY === old.minY &&
      box.maxX === old.maxX &&
      box.maxY === old.maxY
    )
      return
    const key = `${box.minX.toFixed(3)},${box.minY.toFixed(3)},${box.maxX.toFixed(3)},${box.maxY.toFixed(3)},${notRect}`
    let id = clipIds.get(key)
    if (id === undefined) {
      id = clipIds.size + 1
      clipIds.set(key, id)
    }
    state = { ...state, clip: box, clipNotRect: notRect, clipId: id }
  }

  /** Starts a painted path: its number, style, clip and flags. */
  const beginPath = (paint: number, m: Matrix) => {
    const stroked = paint !== LINEWORK_OPS.fill && paint !== LINEWORK_OPS.eoFill
    const filled = paint !== LINEWORK_OPS.stroke && paint !== LINEWORK_OPS.closeStroke
    const widthMm = stroked ? state.lineWidth * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) : 0
    const key = `${Math.round(widthMm * 1000)}|${stroked ? state.strokeColor : -1}|${filled ? state.fillColor : -1}|${stroked && state.dashed ? 1 : 0}`
    let style = styleIndex.get(key)
    if (style === undefined) {
      style = styleIndex.size
      styleIndex.set(key, style)
      if (readPaths)
        styleList.push({
          widthMm,
          stroke: stroked ? state.strokeColor : -1,
          fill: filled ? state.fillColor : -1,
          dashed: stroked && state.dashed,
        })
    }
    pathNumber++
    pathStyles.push(style)
    pathClips.push(state.clipId)
    pathFlags.push((filled ? PATH_FILLED : 0) | (state.clipNotRect ? PATH_CLIP_NOT_RECT : 0))
    pathFills.push(filled ? state.fillColor : -1)
  }

  /** Adds a segment trimmed to the clip; a trimmed end is no vertex. */
  const emit = (ax: number, ay: number, bx: number, by: number, flags: number) => {
    const box = state.clip
    if (box) {
      if (!clipSegment(box, ax, ay, bx, by)) {
        droppedSegments++
        clipEvents++
        return
      }
      const { t0, t1 } = clipped
      if (t0 > 0 || t1 < 1) {
        clippedSegments++
        clipEvents++
        const dx = bx - ax
        const dy = by - ay
        if (t1 < 1) {
          bx = ax + t1 * dx
          by = ay + t1 * dy
          flags &= ~LINEWORK_END_VERTEX
        }
        if (t0 > 0) {
          ax += t0 * dx
          ay += t0 * dy
          flags &= ~LINEWORK_START_VERTEX
        }
      }
    }
    buffer.push(ax, ay, bx, by, currentGroup, flags, pathNumber)
  }

  const tolerance = PDF_CONTENT_SNAP.arcFitMm
  const flatness = PDF_CONTENT_SNAP.curveFlatnessMm

  /** Reads one painted path buffer with the matrix `m` (path space to page mm). */
  const readPath = (data: ArrayLike<number>, m: Matrix) => {
    const tx = (x: number, y: number): Point => ({
      x: m[0] * x + m[2] * y + m[4],
      y: m[1] * x + m[3] * y + m[5],
    })
    let start: Point | null = null
    let current: Point | null = null
    /** The arc being extended along consecutive curves of this subpath. */
    let run: LineworkArc | null = null
    /** `clipEvents` when the run started. */
    let runClipMark = 0
    const endRun = () => {
      if (!run) return
      const r = run
      run = null
      if (clipEvents === runClipMark) {
        const index = arcs.length
        if (Math.abs(r.sweep) > 2 * Math.PI - FULL_CIRCLE_TOLERANCE_RAD)
          r.sweep = Math.sign(r.sweep) * 2 * Math.PI
        r.segmentCount = buffer.count - r.firstSegment
        if (r.segmentCount === 0) return
        arcs.push(r)
        for (let s = r.firstSegment; s < buffer.count; s++) buffer.arcs[s] = index
        return
      }
      // Clipped: one arc per contiguous run of surviving pieces, its sweep from the pieces.
      const c = buffer.coords
      const angle = (x: number, y: number) => Math.atan2(y - r.center.y, x - r.center.x)
      const joins = (e: number) =>
        c[4 * e] === c[4 * (e - 1) + 2] && c[4 * e + 1] === c[4 * (e - 1) + 3]
      // A closed curve cut across its start: its last run continues into its first.
      let lastStart = buffer.count - 1
      while (lastStart > r.firstSegment && joins(lastStart)) lastStart--
      if (
        lastStart > r.firstSegment &&
        c[4 * r.firstSegment] === c[4 * (buffer.count - 1) + 2] &&
        c[4 * r.firstSegment + 1] === c[4 * (buffer.count - 1) + 3]
      )
        buffer.rotate(r.firstSegment, lastStart, buffer.count)
      let k = r.firstSegment
      while (k < buffer.count) {
        let e = k + 1
        while (e < buffer.count && joins(e)) e++
        let sweep = 0
        for (let j = k; j < e; j++) {
          sweep += wrap(angle(c[4 * j + 2], c[4 * j + 3]) - angle(c[4 * j], c[4 * j + 1]))
        }
        if (Math.abs(sweep) >= MIN_ARC_SWEEP) {
          const index = arcs.length
          arcs.push({
            center: r.center,
            radiusMm: r.radiusMm,
            startAngle: angle(c[4 * k], c[4 * k + 1]),
            sweep,
            group: r.group,
            firstSegment: k,
            segmentCount: e - k,
          })
          for (let s = k; s < e; s++) buffer.arcs[s] = index
        }
        k = e
      }
    }
    const line = (to: Point) => {
      if (current)
        emit(current.x, current.y, to.x, to.y, LINEWORK_START_VERTEX | LINEWORK_END_VERTEX)
      current = to
    }
    const curve = (p1: Point, p2: Point, p3: Point) => {
      const from: Point = current ?? p1
      const points = [from, p1, p2, p3]
      const fit = fitBezierArc(points, tolerance)
      // Merge with the running arc when on the same circle and turning the same way.
      if (
        !fit ||
        !run ||
        Math.hypot(fit.center.x - run.center.x, fit.center.y - run.center.y) > tolerance ||
        Math.abs(fit.radiusMm - run.radiusMm) > tolerance ||
        Math.sign(fit.sweep) !== Math.sign(run.sweep) ||
        Math.abs(run.sweep + fit.sweep) > 2 * Math.PI + FULL_CIRCLE_TOLERANCE_RAD
      ) {
        endRun()
        if (fit) {
          run = { ...fit, group: currentGroup, firstSegment: buffer.count, segmentCount: 0 }
          runClipMark = clipEvents
        }
      } else {
        run.sweep += fit.sweep
      }
      // Flatten: enough pieces that the chord error, at most 3/4 of the largest second difference
      // over the square of the pieces, stays under the flatness.
      const dd = Math.hypot(from.x - 2 * p1.x + p2.x, from.y - 2 * p1.y + p2.y)
      const de = Math.hypot(p1.x - 2 * p2.x + p3.x, p1.y - 2 * p2.y + p3.y)
      const pieces = Math.min(
        256,
        Math.max(1, Math.ceil(Math.sqrt((3 * Math.max(dd, de)) / (4 * flatness)))),
      )
      let prev = from
      for (let k = 1; k <= pieces; k++) {
        const q = k === pieces ? p3 : bezierPoint(points, k / pieces)
        const flags =
          LINEWORK_CURVE |
          (k === 1 ? LINEWORK_START_VERTEX : 0) |
          (k === pieces ? LINEWORK_END_VERTEX : 0)
        emit(prev.x, prev.y, q.x, q.y, flags)
        prev = q
      }
      current = p3
    }
    for (let i = 0; i < data.length; ) {
      const command = data[i++]
      switch (command) {
        case DRAW.moveTo:
          endRun()
          current = tx(data[i++], data[i++])
          start = current
          break
        case DRAW.lineTo:
          endRun()
          line(tx(data[i++], data[i++]))
          break
        case DRAW.curveTo: {
          const p1 = tx(data[i++], data[i++])
          const p2 = tx(data[i++], data[i++])
          const p3 = tx(data[i++], data[i++])
          curve(p1, p2, p3)
          break
        }
        case DRAW.quadraticCurveTo: {
          const q1 = tx(data[i++], data[i++])
          const q2 = tx(data[i++], data[i++])
          const from: Point = current ?? q1
          curve(
            { x: from.x + (2 / 3) * (q1.x - from.x), y: from.y + (2 / 3) * (q1.y - from.y) },
            { x: q2.x + (2 / 3) * (q1.x - q2.x), y: q2.y + (2 / 3) * (q1.y - q2.y) },
            q2,
          )
          break
        }
        case DRAW.closePath:
          endRun()
          if (start && current) line(start)
          current = start
          break
        default:
          // An unknown command: the rest of the buffer cannot be read.
          endRun()
          return
      }
    }
    endRun()
  }

  /** Returns from a form XObject or annotation to the state before it. */
  const endFrame = () => {
    const back = frames.pop()
    if (back) {
      state = back.state
      saved.length = Math.min(saved.length, back.saved)
    }
  }

  const { fnArray, argsArray } = list
  let tooDense = false
  try {
    for (let i = 0; i < fnArray.length; i++) {
      if (i > 0 && i % chunk === 0) {
        await nextTask()
        if (signal?.aborted) throw abortError()
      }
      const fn = fnArray[i]
      const args = argsArray[i] as readonly unknown[] | null
      switch (fn) {
        case LINEWORK_OPS.save:
          saved.push(state)
          break
        case LINEWORK_OPS.restore:
          state = saved.pop() ?? state
          break
        case LINEWORK_OPS.transform:
          if (args && args.length >= 6)
            state = { ...state, ctm: compose(state.ctm, args as unknown as ArrayLike<number>) }
          break
        case LINEWORK_OPS.setLineWidth:
          if (typeof args?.[0] === 'number') state = { ...state, lineWidth: args[0] }
          break
        case LINEWORK_OPS.setDash:
          state = { ...state, dashed: isDashed(args?.[0]) }
          break
        case LINEWORK_OPS.setGState:
          for (const entry of (args?.[0] as readonly unknown[] | undefined) ?? []) {
            if (!Array.isArray(entry)) continue
            const [key, value] = entry as [unknown, unknown]
            if (key === 'LW' && typeof value === 'number') state = { ...state, lineWidth: value }
            else if (key === 'D' && Array.isArray(value))
              state = { ...state, dashed: isDashed(value[0]) }
          }
          break
        case LINEWORK_OPS.setStrokeColor:
        case LINEWORK_OPS.setStrokeColorN:
        case LINEWORK_OPS.setStrokeGray:
        case LINEWORK_OPS.setStrokeRGBColor:
        case LINEWORK_OPS.setStrokeCMYKColor:
        case LINEWORK_OPS.setStrokeTransparent:
          state = { ...state, strokeColor: colorId(fn, args) }
          break
        case LINEWORK_OPS.setFillColor:
        case LINEWORK_OPS.setFillColorN:
        case LINEWORK_OPS.setFillGray:
        case LINEWORK_OPS.setFillRGBColor:
        case LINEWORK_OPS.setFillCMYKColor:
        case LINEWORK_OPS.setFillTransparent:
          state = { ...state, fillColor: colorId(fn, args) }
          break
        case LINEWORK_OPS.clip:
        case LINEWORK_OPS.eoClip:
          pendingClip = true
          break
        case LINEWORK_OPS.paintFormXObjectBegin: {
          frames.push({ state, saved: saved.length })
          const matrix = args?.[0]
          if (isMatrix(matrix)) state = { ...state, ctm: compose(state.ctm, matrix) }
          // As pdf.js draws a form: clipped to its bounding box.
          const bbox = args?.[1] as ArrayLike<number> | null | undefined
          if (bbox && bbox.length >= 4) {
            const shape = clipShape(
              [
                0,
                bbox[0],
                bbox[1],
                1,
                bbox[2],
                bbox[1],
                1,
                bbox[2],
                bbox[3],
                1,
                bbox[0],
                bbox[3],
                4,
              ],
              compose(toPage, state.ctm),
            )
            if (shape) applyClip(shape)
          }
          break
        }
        case LINEWORK_OPS.paintFormXObjectEnd:
          endFrame()
          break
        case LINEWORK_OPS.beginAnnotation: {
          frames.push({ state, saved: saved.length })
          // As pdf.js draws it: the page's frame, then the annotation's transform and matrix.
          const transform = args?.[2]
          const matrix = args?.[3]
          let ctm = IDENTITY
          if (isMatrix(transform)) ctm = compose(ctm, transform)
          if (isMatrix(matrix)) ctm = compose(ctm, matrix)
          state = { ...BASE_STATE, ctm }
          break
        }
        case LINEWORK_OPS.endAnnotation:
          endFrame()
          break
        case LINEWORK_OPS.beginMarkedContent:
          marked.push(null)
          break
        case LINEWORK_OPS.beginMarkedContentProps:
          marked.push(args?.[0] === 'OC' ? (asOptionalContent(args[1]) ?? null) : null)
          updateGroup()
          break
        case LINEWORK_OPS.endMarkedContent:
          marked.pop()
          updateGroup()
          break
        case LINEWORK_OPS.shadingFill:
          shadings++
          break
        case LINEWORK_OPS.paintImageMaskXObject:
        case LINEWORK_OPS.paintImageXObject:
        case LINEWORK_OPS.paintInlineImageXObject:
          images++
          break
        case LINEWORK_OPS.beginText:
        case LINEWORK_OPS.setCharSpacing:
        case LINEWORK_OPS.setWordSpacing:
        case LINEWORK_OPS.setHScale:
        case LINEWORK_OPS.setLeading:
        case LINEWORK_OPS.setFont:
        case LINEWORK_OPS.setTextRenderingMode:
        case LINEWORK_OPS.setTextRise:
        case LINEWORK_OPS.moveText:
        case LINEWORK_OPS.setLeadingMoveText:
        case LINEWORK_OPS.setTextMatrix:
        case LINEWORK_OPS.nextLine:
          if (textItems) state = { ...state, text: textStep(state.text, fn, args) }
          break
        case LINEWORK_OPS.showText:
        case LINEWORK_OPS.showSpacedText:
          ordinal++
          if (textItems) {
            const text = textItems.show(
              state.text,
              (args?.[0] as readonly unknown[] | undefined) ?? [],
              compose(toPage, state.ctm),
              ordinal,
              currentGroup,
              state.fillColor,
            )
            state = { ...state, text }
          }
          break
        case LINEWORK_OPS.constructPath: {
          ordinal++
          const paint = args?.[0] as number
          const raw = (args?.[1] as readonly unknown[] | undefined)?.[0]
          const path =
            raw && typeof (raw as ArrayLike<number>).length === 'number'
              ? (raw as ArrayLike<number>)
              : null
          const m = compose(toPage, state.ctm)
          if (path && PAINT_OPS.has(paint)) {
            beginPath(paint, m)
            if (readOrdinals) pathOrdinals.push(pendingClip ? -1 : ordinal)
            readPath(path, m)
          }
          // The clip applies after the path is painted (`W f` fills, then clips).
          if (pendingClip) {
            pendingClip = false
            const shape = path ? clipShape(path, m) : null
            if (shape) applyClip(shape)
          }
          break
        }
      }
    }
  } catch (error) {
    if (!(error instanceof TooDense)) throw error
    tooDense = true
  }

  const stats: LineworkReadStats = {
    paths: pathNumber + 1,
    clippedSegments,
    droppedSegments,
    styles: styleIndex.size,
    dashedLines: 0,
    hatchSegments: 0,
    hatchFamilies: 0,
    tableGroups: 0,
    segmentsRead: buffer.count,
    analysisMs: 0,
    shadings,
    images,
  }
  const empty = (): PageLinework => ({
    pageIndex,
    segmentCount: 0,
    coords: new Float64Array(0),
    segmentGroups: new Int32Array(0),
    segmentArcs: new Int32Array(0),
    segmentFlags: new Uint8Array(0),
    arcs: [],
    groups: [],
    ...noJoinedLines(0),
    tooDense: true,
    stats,
  })
  if (tooDense) return empty()

  await nextTask()
  if (signal?.aborted) throw abortError()
  const n = buffer.count
  const coords = buffer.coords.slice(0, 4 * n)
  const segmentGroups = buffer.groups.slice(0, n)
  const segmentFlags = buffer.flags.slice(0, n)
  markSolidFills(segmentFlags, buffer.paths.subarray(0, n), pathFills, colors)
  const analysisStart = performance.now()
  const analysis = analyzeLinework({
    segmentCount: n,
    coords,
    segmentGroups,
    segmentFlags,
    segmentPaths: buffer.paths.subarray(0, n),
    pathStyles: Int32Array.from(pathStyles),
    pathClips: Int32Array.from(pathClips),
    pathFlags: Uint8Array.from(pathFlags),
  })
  stats.analysisMs = performance.now() - analysisStart
  stats.dashedLines = analysis.dashedLines
  stats.hatchSegments = analysis.hatchSegments
  stats.hatchFamilies = analysis.hatchFamilies
  stats.tableGroups = analysis.tableGroups
  if (n - analysis.hatchSegments > maxSegments) return empty()
  const paths = readPaths
    ? pathsOf(
        buffer.paths.subarray(0, n),
        pathStyles,
        styleList,
        colors,
        readOrdinals ? pathOrdinals : undefined,
      )
    : undefined
  return {
    pageIndex,
    segmentCount: n,
    coords,
    segmentGroups,
    segmentArcs: buffer.arcs.slice(0, n),
    segmentFlags,
    arcs,
    groups,
    lineCount: analysis.lineCount,
    lines: analysis.lines,
    lineGroups: analysis.lineGroups,
    lineFlags: analysis.lineFlags,
    segmentLines: analysis.segmentLines,
    tooDense: false,
    stats,
    ...(paths ? { paths } : {}),
    ...(textItems
      ? { ordinalCount: ordinal + 1, texts: textItems.finish(colorNames(colors)) }
      : {}),
  }
}

/** Names a color number of the reading. */
function colorNames(colors: ReadonlyMap<string, number>): (id: number) => string | null {
  const names: string[] = []
  for (const [key, id] of colors) names[id] = key
  return (id) => (id < 0 ? null : (names[id] ?? null))
}

/**
 * Sets `LINEWORK_FILLED` on the segments of paths filled with a solid object color
 * (`isSolidObjectFill`) and `LINEWORK_FILL_START` on the first of each.
 */
function markSolidFills(
  flags: Uint8Array,
  segmentPaths: Int32Array,
  pathFills: readonly number[],
  colors: ReadonlyMap<string, number>,
): void {
  const names: string[] = []
  for (const [key, id] of colors) names[id] = key
  const solid = new Map<number, boolean>()
  const isSolid = (id: number) => {
    if (id < 0) return false
    let known = solid.get(id)
    if (known === undefined) {
      known = isSolidObjectFill(names[id] ?? '')
      solid.set(id, known)
    }
    return known
  }
  let previous = -1
  for (let s = 0; s < segmentPaths.length; s++) {
    const p = segmentPaths[s]
    if (isSolid(pathFills[p] ?? -1))
      flags[s] |= LINEWORK_FILLED | (p !== previous ? LINEWORK_FILL_START : 0)
    previous = p
  }
}

/** The painted paths from the path number of each segment (never decreasing). */
function pathsOf(
  segmentPaths: Int32Array,
  pathStyles: readonly number[],
  styleList: readonly { widthMm: number; stroke: number; fill: number; dashed: boolean }[],
  colors: ReadonlyMap<string, number>,
  ordinals?: readonly number[],
): LineworkPaths {
  const count = pathStyles.length
  const firstSegment = new Int32Array(count).fill(-1)
  const segmentCount = new Int32Array(count)
  for (let s = 0; s < segmentPaths.length; s++) {
    const p = segmentPaths[s]
    if (firstSegment[p] < 0) firstSegment[p] = s
    segmentCount[p]++
  }
  for (let p = 0; p < count; p++) if (firstSegment[p] < 0) firstSegment[p] = 0
  const name = colorNames(colors)
  return {
    count,
    firstSegment,
    segmentCount,
    style: Int32Array.from(pathStyles),
    styles: styleList.map((s) => ({
      widthMm: s.widthMm,
      stroke: name(s.stroke),
      fill: name(s.fill),
      dashed: s.dashed,
    })),
    ...(ordinals ? { ordinal: Int32Array.from(ordinals) } : {}),
  }
}
