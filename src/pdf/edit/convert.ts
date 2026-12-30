/**
 * Duplicate as and Convert to: which kinds a markup can become (D1) and its geometry as that kind.
 * Pure, page millimetres throughout; nothing depends on the view. The command
 * (`../commands/convert.ts`) builds the markups from these.
 *
 * - **Open paths:** line, arrow, polyline, length, polylength. Two-point paths become each other;
 *   a polyline or polylength becomes a two-point kind only with exactly two vertices.
 * - **Closed shapes:** rectangle, ellipse, polygon, cloud, area, perimeter. Each becomes polygon,
 *   cloud, area or perimeter; a rectangle only from a loop that is one (within
 *   `PDF_CONVERT.rectangleToleranceMm`). No kind becomes an ellipse.
 * - **Closed → open**, Duplicate as only: polyline or polylength along the outline, closed by
 *   repeating its first vertex. Open → closed is offered only for a path that ends on its start
 *   (within `PDF_CONVERT.closedEndsMm`, `closedChainLoop`): its loop is the path without the repeated
 *   vertex, so no segment is invented. Any other open path stays open.
 * - **Text:** text box and callout become each other: one geometry, so only the kind changes,
 *   leaders kept.
 */
import { distance, type Point2, sub } from '../../geometry/vec2'
import { boxCorners, boxToPage } from '../markups/geometry/box'
import type { PdfMarkup, PdfMarkupBox, PdfMarkupKind, PdfTextFrameGeometry } from '../model/markup'
import type { PdfMeasureRegionGeometry, PdfMeasureVertex } from '../model/measurement'
import { copyLoops, largestLoopIndex } from '../model/region'

/** Adjustable constants of the conversions. */
export const PDF_CONVERT = Object.freeze({
  /** Flattening of arcs for kinds that hold no arcs (polyline, polygon, cloud): chord error, mm. */
  arcChordMm: 0.25,
  /** An ellipse that is not a circle as bulged arcs: largest distance from the ellipse, mm. */
  ellipseToleranceMm: 0.1,
  /** A loop counts as a rectangle when its corners are this close to square, mm. */
  rectangleToleranceMm: 0.01,
  /** At most this many arcs per ellipse (the fit stops refining there). */
  maxEllipseArcs: 256,
  /** An open path whose last vertex is this close to its first is a closed loop, mm. */
  closedEndsMm: 0.01,
})

export type PdfConvertMode = 'convert' | 'duplicate'

/**
 * The kinds a markup can be converted to or duplicated as: shapes, paths, measurements (the menus'
 * headings), each in the toolbar's order.
 */
export const PDF_CONVERT_TARGETS = [
  'cloud',
  'polygon',
  'rectangle',
  'line',
  'arrow',
  'polyline',
  'measure-length',
  'measure-polylength',
  'measure-area',
  'measure-perimeter',
  'text-box',
  'callout',
] as const satisfies readonly PdfMarkupKind[]
export type PdfConvertTarget = (typeof PDF_CONVERT_TARGETS)[number]

export const isConvertTarget = (kind: string): kind is PdfConvertTarget =>
  (PDF_CONVERT_TARGETS as readonly string[]).includes(kind)

/** The menus' headings over the targets (plan, "Interface"). */
export type PdfConvertHeading = 'Shapes' | 'Paths' | 'Measurements' | 'Text'
export const PDF_CONVERT_HEADING: Readonly<Record<PdfConvertTarget, PdfConvertHeading>> =
  Object.freeze({
    cloud: 'Shapes',
    polygon: 'Shapes',
    rectangle: 'Shapes',
    line: 'Paths',
    arrow: 'Paths',
    polyline: 'Paths',
    'measure-length': 'Measurements',
    'measure-polylength': 'Measurements',
    'measure-area': 'Measurements',
    'measure-perimeter': 'Measurements',
    'text-box': 'Text',
    callout: 'Text',
  })

/** The submenus' titles (the menus, the selection bar). */
export const PDF_CONVERT_TITLES: Record<PdfConvertMode, string> = {
  convert: 'Convert to',
  duplicate: 'Duplicate as',
}

/** The action id of a target in a mode (`convert-to-measure-area`, `duplicate-as-line`). */
export const pdfConvertActionId = (mode: PdfConvertMode, target: PdfConvertTarget): string =>
  `${mode === 'convert' ? 'convert-to' : 'duplicate-as'}-${target}`

/** Every action id of a mode, in the menus' order. */
export const pdfConvertActionIds = (mode: PdfConvertMode): string[] =>
  PDF_CONVERT_TARGETS.map((target) => pdfConvertActionId(mode, target))

/** The target of a Convert to or Duplicate as action id, or undefined for another action. */
export function pdfConvertTargetOf(id: string): PdfConvertTarget | undefined {
  const match = /^(?:convert-to|duplicate-as)-(.+)$/.exec(id)
  return match && isConvertTarget(match[1]) ? match[1] : undefined
}

const TWO_POINT: readonly PdfConvertTarget[] = ['line', 'arrow', 'measure-length']
const CHAIN: readonly PdfConvertTarget[] = ['polyline', 'measure-polylength']
const LOOP: readonly PdfConvertTarget[] = ['polygon', 'cloud', 'measure-area', 'measure-perimeter']
const TEXT: readonly PdfConvertTarget[] = ['text-box', 'callout']

// ── Vector helpers ───────────────────────────────────────────────────────────────────────────

const point = (vertex: Point2): Point2 => ({ x: vertex.x, y: vertex.y })
const vertexOf = (p: Point2, bulge?: number): PdfMeasureVertex =>
  bulge ? { x: p.x, y: p.y, bulge } : { x: p.x, y: p.y }
/**
 * A vertex with its bulge and its edge's tags and field values (Convert carries them).
 */
const carried = (v: PdfMeasureVertex): PdfMeasureVertex => ({
  ...vertexOf(v, v.bulge),
  ...(v.edgeTags ? { edgeTags: v.edgeTags } : {}),
  ...(v.fields ? { fields: structuredClone(v.fields) } : {}),
  ...(v.segment ? { segment: structuredClone(v.segment) } : {}),
})

/** `carried` for a kind that holds no segment values (only a Linear does). */
const carriedEdge = (v: PdfMeasureVertex): PdfMeasureVertex => {
  const { segment: _, ...rest } = carried(v)
  return rest
}

/** The circle through three points, or null when they lie on a line. */
function circleThrough(a: Point2, b: Point2, c: Point2): { center: Point2; radius: number } | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y))
  if (Math.abs(d) < 1e-12) return null
  const a2 = a.x * a.x + a.y * a.y
  const b2 = b.x * b.x + b.y * b.y
  const c2 = c.x * c.x + c.y * c.y
  const center = {
    x: (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d,
    y: (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d,
  }
  return { center, radius: distance(center, a) }
}

/** The bulge (`tan(sweep / 4)`) of the arc from `a` through `m` to `b`; 0 when they are in line. */
export function bulgeThrough(a: Point2, m: Point2, b: Point2): number {
  const circle = circleThrough(a, m, b)
  if (!circle) return 0
  const { center } = circle
  const start = Math.atan2(a.y - center.y, a.x - center.x)
  const end = Math.atan2(b.y - center.y, b.x - center.x)
  // Counter-clockwise when a → m → b turns left.
  const u = sub(m, a)
  const v = sub(b, m)
  let sweep = end - start
  if (u.x * v.y - u.y * v.x > 0) {
    while (sweep <= 0) sweep += 2 * Math.PI
  } else {
    while (sweep >= 0) sweep -= 2 * Math.PI
  }
  return Math.tan(sweep / 4)
}

/**
 * A chain or loop of bulged vertices as points, each arc flattened so no chord is farther than
 * `PDF_CONVERT.arcChordMm` from it. A loop does not repeat its first point.
 */
export function flattenBulged(vertices: readonly PdfMeasureVertex[], closed: boolean): Point2[] {
  const out: Point2[] = []
  const count = vertices.length
  for (let i = 0; i < count; i++) {
    const a = vertices[i]
    out.push(point(a))
    if (i === count - 1 && !closed) break
    const b = vertices[(i + 1) % count]
    const bulge = a.bulge ?? 0
    const chord = distance(a, b)
    if (!bulge || chord < 1e-9) continue
    const sweep = 4 * Math.atan(bulge)
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const normal = { x: -(b.y - a.y) / chord, y: (b.x - a.x) / chord }
    const h = chord / 2 / Math.tan(sweep / 2)
    const center = { x: mid.x + normal.x * h, y: mid.y + normal.y * h }
    const radius = distance(a, center)
    // Sagitta of a piece of angle θ: r (1 − cos(θ / 2)).
    const tolerance = Math.min(PDF_CONVERT.arcChordMm, radius)
    const step = 2 * Math.acos(1 - tolerance / radius)
    const pieces = Math.max(2, Math.ceil(Math.abs(sweep) / step))
    const start = Math.atan2(a.y - center.y, a.x - center.x)
    for (let k = 1; k < pieces; k++) {
      const t = start + (sweep * k) / pieces
      out.push({ x: center.x + radius * Math.cos(t), y: center.y + radius * Math.sin(t) })
    }
  }
  return out
}

// ── Outlines of the sources ──────────────────────────────────────────────────────────────────

/**
 * An ellipse as bulged vertices, counter-clockwise from the box-local +x axis: four quarter arcs
 * for a circle (exact); otherwise eight arcs through points of the ellipse, each split until it lies
 * within `PDF_CONVERT.ellipseToleranceMm` of the ellipse.
 */
export function ellipseVertices(box: PdfMarkupBox): PdfMeasureVertex[] {
  const rx = box.widthMm / 2
  const ry = box.heightMm / 2
  const at = (t: number) => boxToPage(box, { x: rx * Math.cos(t), y: ry * Math.sin(t) })
  const circle = Math.abs(rx - ry) < 1e-9
  const tolerance = PDF_CONVERT.ellipseToleranceMm
  /** Largest distance between the ellipse on [t0, t1] and the arc through its ends and middle. */
  const error = (t0: number, t1: number): number => {
    const fit = circleThrough(at(t0), at((t0 + t1) / 2), at(t1))
    if (!fit) return 0
    let worst = 0
    for (const f of [0.125, 0.25, 0.375, 0.625, 0.75, 0.875]) {
      const p = at(t0 + (t1 - t0) * f)
      worst = Math.max(worst, Math.abs(distance(p, fit.center) - fit.radius))
    }
    return worst
  }
  let spans: [number, number][] = []
  const first = circle ? 4 : 8
  for (let i = 0; i < first; i++)
    spans.push([(2 * Math.PI * i) / first, (2 * Math.PI * (i + 1)) / first])
  if (!circle)
    for (let pass = 0; pass < 8 && spans.length < PDF_CONVERT.maxEllipseArcs; pass++) {
      if (spans.every(([t0, t1]) => error(t0, t1) <= tolerance)) break
      spans = spans.flatMap(([t0, t1]): [number, number][] =>
        error(t0, t1) <= tolerance
          ? [[t0, t1]]
          : [
              [t0, (t0 + t1) / 2],
              [(t0 + t1) / 2, t1],
            ],
      )
    }
  return spans.map(([t0, t1]) => vertexOf(at(t0), bulgeThrough(at(t0), at((t0 + t1) / 2), at(t1))))
}

/** The vertices of an open path markup, or null when it is not one. */
export function openPathVertices(markup: PdfMarkup): PdfMeasureVertex[] | null {
  switch (markup.kind) {
    case 'line':
    case 'arrow':
      return [vertexOf(markup.geometry.start), vertexOf(markup.geometry.end)]
    case 'measure-length':
      return [vertexOf(markup.geometry.a), vertexOf(markup.geometry.b)]
    case 'polyline':
      return markup.geometry.points.map((p) => vertexOf(p))
    case 'measure-polylength':
      return structuredClone(markup.geometry.points)
    default:
      return null
  }
}

/**
 * The loop of an open chain that ends on its start (within `PDF_CONVERT.closedEndsMm`): the chain
 * without its repeated last vertex, bulges and edge tags kept. Null for a chain that does not close
 * or encloses nothing (fewer than three corners, unless an edge bends).
 */
export function closedChainLoop(vertices: readonly PdfMeasureVertex[]): PdfMeasureVertex[] | null {
  if (vertices.length < 3) return null
  if (distance(vertices[0], vertices[vertices.length - 1]) > PDF_CONVERT.closedEndsMm) return null
  const loop = vertices.slice(0, -1).map(carried)
  if (loop.length < 3 && !loop.some((v) => v.bulge)) return null
  return loop
}

/**
 * The outline of a closed shape markup as bulged vertices (an area's or perimeter's largest loop),
 * or null when it is not one.
 */
export function closedOutline(markup: PdfMarkup): PdfMeasureVertex[] | null {
  switch (markup.kind) {
    case 'rectangle':
      return boxCorners(markup.geometry.box).map((p) => vertexOf(p))
    case 'ellipse':
      return ellipseVertices(markup.geometry.box)
    case 'polygon':
    case 'cloud':
      return markup.geometry.points.map((p) => vertexOf(p))
    case 'measure-area':
    case 'measure-perimeter':
      return structuredClone(markup.geometry.loops[largestLoopIndex(markup.geometry.loops)])
    default:
      return null
  }
}

/**
 * The box of a loop that is a rectangle (four straight sides at right angles within
 * `PDF_CONVERT.rectangleToleranceMm`), its width along the first side; null otherwise.
 */
export function loopRectangle(vertices: readonly PdfMeasureVertex[]): PdfMarkupBox | null {
  if (vertices.length !== 4 || vertices.some((v) => v.bulge)) return null
  const [a, b, c, d] = vertices
  const tolerance = PDF_CONVERT.rectangleToleranceMm
  // A parallelogram (diagonals bisect each other) with equal diagonals is a rectangle.
  const m1 = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 }
  const m2 = { x: (b.x + d.x) / 2, y: (b.y + d.y) / 2 }
  if (distance(m1, m2) > tolerance || Math.abs(distance(a, c) - distance(b, d)) > tolerance)
    return null
  const width = distance(a, b)
  const height = distance(b, c)
  if (width <= tolerance || height <= tolerance) return null
  const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI
  return {
    center: { x: (m1.x + m2.x) / 2, y: (m1.y + m2.y) / 2 },
    widthMm: width,
    heightMm: height,
    rotationDeg: ((angle % 360) + 360) % 360,
  }
}

// ── Targets (D1) ─────────────────────────────────────────────────────────────────────────────

/** The kinds `markup` can become (its own kind included, where it is a target). */
export function markupConvertTargets(
  markup: PdfMarkup,
  mode: PdfConvertMode,
): Set<PdfConvertTarget> {
  if (markup.kind === 'text-box' || markup.kind === 'callout') return new Set(TEXT)
  const open = openPathVertices(markup)
  if (open) {
    const targets = new Set<PdfConvertTarget>(CHAIN)
    if (open.length === 2) for (const kind of TWO_POINT) targets.add(kind)
    // A path that ends on its start already is a loop: it becomes a closed shape as well.
    const loop = closedChainLoop(open)
    if (loop) {
      for (const kind of LOOP) targets.add(kind)
      if (loopRectangle(loop)) targets.add('rectangle')
    }
    return targets
  }
  const outline = closedOutline(markup)
  if (!outline) return new Set()
  // A region of several loops (A5) converts between area and perimeter only: a shape would lose
  // every outline but one.
  if (
    (markup.kind === 'measure-area' || markup.kind === 'measure-perimeter') &&
    markup.geometry.loops.length > 1
  )
    return new Set<PdfConvertTarget>(['measure-area', 'measure-perimeter'])
  const targets = new Set<PdfConvertTarget>(LOOP)
  if (markup.kind === 'rectangle' || loopRectangle(outline)) targets.add('rectangle')
  if (mode === 'duplicate') for (const kind of CHAIN) targets.add(kind)
  return targets
}

/**
 * The targets valid for every one of `markups` (D1), in `PDF_CONVERT_TARGETS` order, without a kind that
 * every one of them already is. Empty when nothing is selected.
 */
export function convertTargets(
  markups: readonly PdfMarkup[],
  mode: PdfConvertMode,
): PdfConvertTarget[] {
  if (!markups.length) return []
  const sets = markups.map((markup) => markupConvertTargets(markup, mode))
  return PDF_CONVERT_TARGETS.filter(
    (kind) =>
      sets.every((set) => set.has(kind)) && !markups.every((markup) => markup.kind === kind),
  )
}

// ── Geometry (the plan's mapping) ────────────────────────────────────────────────────────────

/** The geometry of each target kind, without what the target's tool adds (line ends, arcs). */
export type PdfConvertedGeometry =
  | { kind: 'line' | 'arrow'; start: Point2; end: Point2 }
  | { kind: 'measure-length'; a: Point2; b: Point2 }
  | { kind: 'polyline' | 'polygon' | 'cloud'; points: Point2[] }
  | { kind: 'measure-polylength'; points: PdfMeasureVertex[] }
  | { kind: 'measure-area' | 'measure-perimeter'; loops: PdfMeasureRegionGeometry }
  | { kind: 'rectangle'; box: PdfMarkupBox }
  | { kind: 'text-box' | 'callout'; frame: PdfTextFrameGeometry }

/** The two ends of a two-vertex path. */
const ends = (vertices: readonly PdfMeasureVertex[]): [Point2, Point2] => [
  point(vertices[0]),
  point(vertices[vertices.length - 1]),
]

/** An open chain of bulged vertices: the last one never bends (nor starts a tagged edge). */
const openChain = (vertices: readonly PdfMeasureVertex[]): PdfMeasureVertex[] =>
  vertices.map((v, i) => (i === vertices.length - 1 ? vertexOf(v) : carried(v)))

/**
 * `markup`'s geometry as `target`, or null when `target` is not one of its targets in `mode`. The
 * points are not yet on the saved grid (the command rounds the whole markup).
 */
export function convertedGeometry(
  markup: PdfMarkup,
  target: PdfConvertTarget,
  mode: PdfConvertMode,
): PdfConvertedGeometry | null {
  if (!markupConvertTargets(markup, mode).has(target) && markup.kind !== target) return null
  if (markup.kind === 'text-box' || markup.kind === 'callout')
    return target === 'text-box' || target === 'callout'
      ? { kind: target, frame: structuredClone(markup.geometry) }
      : null
  const open = openPathVertices(markup)
  if (open) {
    switch (target) {
      case 'line':
      case 'arrow': {
        const [start, end] = ends(open)
        return { kind: target, start, end }
      }
      case 'measure-length': {
        const [a, b] = ends(open)
        return { kind: target, a, b }
      }
      case 'polyline':
        return { kind: target, points: flattenBulged(open, false) }
      case 'measure-polylength':
        return { kind: target, points: openChain(open) }
    }
  }
  // A closed shape's outline, or the loop of a path that ends on its start.
  const outline = open ? closedChainLoop(open) : closedOutline(markup)
  if (!outline) return null
  switch (target) {
    case 'polygon':
    case 'cloud':
      return { kind: target, points: flattenBulged(outline, true) }
    case 'measure-area':
    case 'measure-perimeter':
      return {
        kind: target,
        loops: {
          loops:
            markup.kind === 'measure-area' || markup.kind === 'measure-perimeter'
              ? copyLoops(markup.geometry.loops)
              : [outline.map(carriedEdge)],
        },
      }
    case 'rectangle': {
      const box = markup.kind === 'rectangle' ? markup.geometry.box : loopRectangle(outline)
      return box ? { kind: target, box: structuredClone(box) } : null
    }
    case 'polyline': {
      const points = flattenBulged(outline, true)
      return { kind: target, points: [...points, points[0]] }
    }
    case 'measure-polylength': {
      const closed = outline.map(carried)
      return { kind: target, points: [...closed, vertexOf(outline[0])] }
    }
    default:
      return null
  }
}
