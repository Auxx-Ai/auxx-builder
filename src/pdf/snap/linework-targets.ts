/**
 * Snap targets of a page's linework near the cursor (PDF-3 plan): only the segments the grid index
 * finds within the query radius (`LineworkIndex.nearestSegments`), so a sheet of 500,000 segments
 * costs a few dozen targets per pointer event.
 *
 * - **Straight segments:** nearest point, midpoint, construction lines and crossings; their ends
 *   are endpoints where they are vertices of their path.
 * - **Flattened curves** that are no circle: their pieces give the nearest point and crossings
 *   only (no midpoint, no construction lines); the curve's own ends are endpoints.
 * - **Recognized arcs:** one curve target per arc (in pieces of at most a half circle): nearest on
 *   the curve, tangent from the drawing start, quadrants and the midpoint of an arc up to π; the
 *   flattened pieces stay for crossings. An arc's center is offered when it lies near the cursor,
 *   wherever the arc is (a scan of the page's shown arcs, which are few).
 *
 * - **Joined lines** (decisions L1 and L6): with Join dashed lines on, the pieces of a joined line
 *   (dashes, touching pieces) are one straight target over the whole line, gaps included
 *   (`LineworkIndex.nearestLines`): nearest, midpoint, construction lines and crossings, its two
 *   ends as endpoints where they are path vertices; the ends of its inner pieces are no endpoints.
 *   Its reference is the whole line. Off: every segment on its own.
 * - **Hatching** (L3, L4): with Snap to hatching off, hatch segments and lines offer nothing, not
 *   even nearest (the index is built without them, and they are skipped here too).
 *
 * - **Relevance** (`./relevance.ts`), with `relevance` given: each joined line, segment and arc is
 *   weighed by its snap class (the page's classes, or `unknown` without them), the tool's role and
 *   the zoom, and by its length on screen (a joined line by its whole length, an arc by its arc
 *   length, a flattened curve by its run of pieces). Off targets, targets the zoom leaves out and
 *   tiny strokes offer nothing; short strokes their nearest point only (no ends, midpoint,
 *   crossings, quadrants, center or construction lines); the fallback tier (Normal zoomed out, Low
 *   at mid zoom) only when no target offered outright lies within the radius. Every target carries
 *   its prominence as `weight` for the engine's tie-break. `unfiltered`: as without relevance
 *   (Tab's demoted candidates, R5).
 *
 * The cap `maxSegments` counts targets taken from the index (joined lines and segments alone) that
 * are offered: what relevance leaves out does not take a place.
 * Keys are stable per page and item (`lw<page>:s<segment>`, `lw<page>:l<line>`, `lw<page>:a<arc>`),
 * so release hysteresis and acquired points hold between events.
 */
import {
  LINEWORK_CURVE,
  LINEWORK_END_VERTEX,
  LINEWORK_HATCH,
  LINEWORK_START_VERTEX,
  type LineworkIndex,
  lineworkLine,
  lineworkSegment,
  type PageLinework,
} from '../view/linework-cache'
import { PDF_SNAP_RELEVANCE } from '../../config/pdf-policy'
import type { Point2 } from '../../geometry/vec2'
import {
  PROMINENCE_WEIGHT,
  type PdfSnapRelevanceMode,
  type PdfStrokeOffer,
  pdfSnapZoom,
  snapProminence,
  strokeOffer,
  zoomOffers,
} from './relevance'
import { DEFAULT_PDF_LINEWORK_SNAP_OPTIONS, type PdfLineworkSnapOptions } from './settings'
import { addArc, addArcCenter, addStraight, newSink, type PdfTargetSink } from './sink'
import { SNAP_CLASS, type SnapToolRole } from './snap-class'

/** Linework segments taken near the cursor at most (nearest first); bounds the crossing pairs. */
export const PDF_SNAP_NEAR_SEGMENTS = 64

/** Positions within this distance give one endpoint (shared path vertices), mm. */
const VERTEX_GRID_MM = 1e-4

const vertexKey = (prefix: string, p: Point2) =>
  `${prefix}:p${Math.round(p.x / VERTEX_GRID_MM)},${Math.round(p.y / VERTEX_GRID_MM)}`

/** How the linework near the cursor is weighed (see the file comment). */
export interface PdfLineworkRelevance {
  /** Page mm per CSS pixel (the zoom; stroke lengths on screen). */
  mmPerPixel: number
  /** The attraction radius, mm: the mid-zoom fallback looks for better targets within it. */
  radiusMm: number
  /** The page's snap classes (`PdfSnapContent.snapClasses`), or null: every segment `unknown`. */
  classes?: Uint8Array | null
  role?: SnapToolRole
  mode?: PdfSnapRelevanceMode
  /** Everything as without relevance (Tab's demoted candidates, R5). */
  unfiltered?: boolean
}

/** Per page linework: the first segment of each joined line (its class stands for the line's). */
const lineSegments = new WeakMap<PageLinework, Int32Array>()

function firstSegmentOfLine(linework: PageLinework, line: number): number {
  let first = lineSegments.get(linework)
  if (!first) {
    first = new Int32Array(linework.lineCount).fill(-1)
    for (let s = 0; s < linework.segmentCount; s++) {
      const l = linework.segmentLines[s]
      if (l >= 0 && first[l] < 0) first[l] = s
    }
    lineSegments.set(linework, first)
  }
  return first[line] ?? -1
}

/** Per page linework: the run length of each flattened curve piece, mm (NaN: not measured yet). */
const curveRuns = new WeakMap<PageLinework, Float32Array>()

const segmentLength = (linework: PageLinework, s: number) => {
  const c = linework.coords
  return Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1])
}

/** Whether piece `t` continues piece `s` of one flattened curve (its start at `s`'s end). */
function continues(linework: PageLinework, s: number, t: number): boolean {
  if (t < 0 || t >= linework.segmentCount) return false
  if (!(linework.segmentFlags[t] & LINEWORK_CURVE) || linework.segmentArcs[t] >= 0) return false
  const c = linework.coords
  return Math.abs(c[4 * s + 2] - c[4 * t]) < 1e-6 && Math.abs(c[4 * s + 3] - c[4 * t + 1]) < 1e-6
}

/** The length of the flattened curve piece `s` belongs to (its neighbours end to end), mm. */
function curveRunLength(linework: PageLinework, s: number): number {
  let runs = curveRuns.get(linework)
  if (!runs) {
    runs = new Float32Array(linework.segmentCount).fill(Number.NaN)
    curveRuns.set(linework, runs)
  }
  if (!Number.isNaN(runs[s])) return runs[s]
  const max = PDF_SNAP_RELEVANCE.curveRunMaxPieces
  let length = segmentLength(linework, s)
  for (let k = s, n = 0; n < max && continues(linework, k - 1, k); k--, n++)
    length += segmentLength(linework, k - 1)
  for (let k = s, n = 0; n < max && continues(linework, k, k + 1); k++, n++)
    length += segmentLength(linework, k + 1)
  runs[s] = length
  return length
}

/** The linework targets within `radiusMm` of `point`. */
export function lineworkTargetSink(
  index: LineworkIndex,
  point: Point2,
  radiusMm: number,
  maxSegments: number = PDF_SNAP_NEAR_SEGMENTS,
  options: PdfLineworkSnapOptions = DEFAULT_PDF_LINEWORK_SNAP_OPTIONS,
  relevance?: PdfLineworkRelevance,
): PdfTargetSink {
  const sink = newSink()
  if (!(radiusMm > 0)) return sink
  const { linework } = index
  const prefix = `lw${index.pageIndex}`
  const vertices = new Map<string, { weight?: number }>()
  const arcs = new Set<number>()
  const hatch = options.snapHatching
  const weighed = relevance && !relevance.unfiltered ? relevance : null
  // Unfiltered (a Tab choice, R5) still names the classes (R8's status suffix), weighing nothing.
  const named =
    relevance?.classes && relevance.classes.length === linework.segmentCount
      ? relevance.classes
      : null
  const classes = weighed ? named : null
  if (named) sink.classes = new Map()
  const addVertex = (p: Point2, weight: number, snapClass: number) => {
    const key = vertexKey(prefix, p)
    const held = vertices.get(key)
    if (held) {
      // A shared vertex weighs as its most prominent stroke.
      if (weight > (held.weight ?? 0)) {
        held.weight = weight
        if (sink.classes && snapClass) sink.classes.set(key, snapClass)
      }
      return
    }
    const target = { key, point: p, ...(weight ? { weight } : {}) }
    vertices.set(key, target)
    sink.points.push(target)
    if (sink.classes && snapClass) sink.classes.set(key, snapClass)
  }
  // Nearest first: joined lines and the segments in none, or every segment (Join dashed lines off).
  type Near = { line: number; segment: number; distanceMm: number }
  const near: Near[] = []
  if (options.joinDashed) {
    for (const hit of index.nearestLines(point, radiusMm))
      if (hatch || !(linework.lineFlags[hit.line] & LINEWORK_HATCH))
        near.push({ line: hit.line, segment: -1, distanceMm: hit.distanceMm })
  }
  for (const hit of index.nearestSegments(point, radiusMm, { alone: options.joinDashed }))
    if (hatch || !(linework.segmentFlags[hit.segment] & LINEWORK_HATCH))
      near.push({ line: -1, segment: hit.segment, distanceMm: hit.distanceMm })
  if (options.joinDashed) near.sort((a, b) => a.distanceMm - b.distanceMm)

  /** A hit as offered: what it offers, its weight and class. */
  type Offered = Near & { offer: PdfStrokeOffer; weight: number; snapClass: number }
  let offered: Offered[]
  const zoom = weighed ? pdfSnapZoom(weighed.mmPerPixel) : 'in'
  const prominenceOptions = {
    ...(weighed?.role ? { role: weighed.role } : {}),
    ...(weighed?.mode ? { mode: weighed.mode } : {}),
    snapHatching: hatch,
  }
  if (!weighed)
    offered = near.slice(0, Math.max(0, maxSegments)).map((hit) => {
      const segment = hit.line >= 0 ? firstSegmentOfLine(linework, hit.line) : hit.segment
      const snapClass = named && segment >= 0 ? named[segment] : SNAP_CLASS.unknown
      return { ...hit, offer: 'all' as const, weight: 0, snapClass }
    })
  else {
    const kept: (Offered & { fallback: boolean })[] = []
    let better = false
    for (const hit of near) {
      const segment = hit.line >= 0 ? firstSegmentOfLine(linework, hit.line) : hit.segment
      const snapClass = classes && segment >= 0 ? classes[segment] : SNAP_CLASS.unknown
      const prominence = snapProminence(snapClass, prominenceOptions)
      const zoomed = zoomOffers(prominence, zoom, !!classes)
      if (zoomed === false) continue
      const offer = strokeOffer(hitLength(linework, hit), weighed.mmPerPixel)
      if (offer === 'none') continue
      if (zoomed === true && hit.distanceMm <= weighed.radiusMm) better = true
      kept.push({
        ...hit,
        offer,
        weight: PROMINENCE_WEIGHT[prominence.prominence],
        snapClass,
        fallback: zoomed === 'fallback',
      })
    }
    // The fallback tier (Normal zoomed out, Low at mid zoom) only when nothing better is within the radius.
    offered = (better ? kept.filter((hit) => !hit.fallback) : kept).slice(
      0,
      Math.max(0, maxSegments),
    )
  }

  const classOf = (key: string, snapClass: number) => {
    if (sink.classes && snapClass) sink.classes.set(key, snapClass)
  }
  for (const hit of offered) {
    const all = hit.offer === 'all'
    const weight = hit.weight ? { weight: hit.weight } : {}
    /** A short stroke: its nearest point only. */
    const nearestOnly = all
      ? weight
      : {
          ...weight,
          midpoint: false,
          projections: false,
          equalSpan: false as const,
          parallelGuide: false,
          crossings: false,
        }
    if (hit.line >= 0) {
      const line = lineworkLine(linework, hit.line)
      if (all && line.flags & LINEWORK_START_VERTEX) addVertex(line.a, hit.weight, hit.snapClass)
      if (all && line.flags & LINEWORK_END_VERTEX) addVertex(line.b, hit.weight, hit.snapClass)
      const key = `${prefix}:l${hit.line}`
      addStraight(sink, key, line.a, line.b, 'linework', nearestOnly)
      classOf(key, hit.snapClass)
      continue
    }
    const segment = lineworkSegment(linework, hit.segment)
    if (all && segment.flags & LINEWORK_START_VERTEX)
      addVertex(segment.a, hit.weight, hit.snapClass)
    if (all && segment.flags & LINEWORK_END_VERTEX) addVertex(segment.b, hit.weight, hit.snapClass)
    const key = `${prefix}:s${hit.segment}`
    classOf(key, hit.snapClass)
    const curved = (segment.flags & LINEWORK_CURVE) !== 0
    if (!curved) {
      addStraight(sink, key, segment.a, segment.b, 'linework', nearestOnly)
      continue
    }
    sink.segments.push({
      key,
      sourceId: key,
      start: segment.a,
      end: segment.b,
      midpoint: false,
      projections: false,
      equalSpan: false,
      parallelGuide: false,
      ...weight,
      ...(all ? {} : { crossings: false }),
    })
    if (segment.arc >= 0 && !arcs.has(segment.arc)) {
      arcs.add(segment.arc)
      const arc = linework.arcs[segment.arc]
      const arcKey = `${prefix}:a${segment.arc}`
      addArc(sink, arcKey, arc, 'linework', {
        center: false,
        ...(all ? {} : { points: false }),
        ...weight,
      })
      // The pieces of an arc pick it, not a flattened piece.
      for (let s = arc.firstSegment; s < arc.firstSegment + arc.segmentCount; s++)
        sink.references.set(`${prefix}:s${s}`, sink.references.get(`${arcKey}:k0`)!)
      if (sink.classes && hit.snapClass)
        for (const target of [...sink.segments, ...sink.points])
          if (target.key.startsWith(`${arcKey}:`)) sink.classes.set(target.key, hit.snapClass)
    }
  }
  // Arc centers near the cursor, wherever the arc is: weighed as the arc (short arcs offer none).
  const fallbackCenters: { i: number; weight: number; snapClass: number }[] = []
  let betterCenter = false
  for (const i of index.visibleArcs) {
    const arc = linework.arcs[i]
    const d = Math.hypot(arc.center.x - point.x, arc.center.y - point.y)
    if (d > radiusMm) continue
    if (!weighed) {
      addArcCenter(sink, `${prefix}:a${i}`, arc, 'linework')
      continue
    }
    const snapClass = classes ? classes[arc.firstSegment] : SNAP_CLASS.unknown
    const prominence = snapProminence(snapClass, prominenceOptions)
    const zoomed = zoomOffers(prominence, zoom, !!classes)
    if (zoomed === false) continue
    if (strokeOffer(arcLength(arc), weighed.mmPerPixel) !== 'all') continue
    const weight = PROMINENCE_WEIGHT[prominence.prominence]
    if (zoomed === 'fallback') {
      fallbackCenters.push({ i, weight, snapClass })
      continue
    }
    if (d <= weighed.radiusMm) betterCenter = true
    addArcCenter(sink, `${prefix}:a${i}`, arc, 'linework', weight || undefined)
    classOf(`${prefix}:a${i}:c`, snapClass)
  }
  const betterAnywhere =
    betterCenter ||
    offered.some((hit) => hit.distanceMm <= (weighed?.radiusMm ?? 0) && hit.weight >= 0)
  if (!betterAnywhere)
    for (const { i, weight, snapClass } of fallbackCenters) {
      addArcCenter(sink, `${prefix}:a${i}`, linework.arcs[i], 'linework', weight || undefined)
      classOf(`${prefix}:a${i}:c`, snapClass)
    }
  return sink
}

const arcLength = (arc: { radiusMm: number; sweep: number }) => Math.abs(arc.sweep) * arc.radiusMm

/** The length a hit is judged by: a joined line whole, an arc's arc, a curve's run, mm. */
function hitLength(linework: PageLinework, hit: { line: number; segment: number }): number {
  if (hit.line >= 0) {
    const c = linework.lines
    const l = 4 * hit.line
    return Math.hypot(c[l + 2] - c[l], c[l + 3] - c[l + 1])
  }
  const s = hit.segment
  const arc = linework.segmentArcs[s]
  if (arc >= 0) return arcLength(linework.arcs[arc])
  if (linework.segmentFlags[s] & LINEWORK_CURVE) return curveRunLength(linework, s)
  return segmentLength(linework, s)
}
