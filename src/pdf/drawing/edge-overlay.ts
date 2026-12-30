/**
 * What the Edges overlay draws: each segment of a page read for regions by its class, the counts
 * per class (`detect_regions`), and the line under a click (Not an edge, S9). Pure, page mm.
 *
 * A segment of an edge class that the page's readers set aside (`RegionPage.excluded`: dimension
 * lines, gridlines, arrows, leaders, the X's diagonals) is shown as annotation, since it is no edge.
 */
import { type Point2, pointSegmentDistance } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import { EDGE_CLASS, EDGE_CLASS_NAMES, type EdgeClassName } from './edge-classes'
import type { PageEdges, RegionPage } from './regions'

/** How near a right-click › Not an edge takes a line, page mm (the menu knows no zoom). */
export const NOT_AN_EDGE_CONTEXT_MM = 1.5

/** A straight piece of a line, page mm. */
export interface EdgeOverlayLine {
  a: Point2
  b: Point2
}

/** Classes that bound faces (the others are shown so the user sees why they do not). */
const EDGE_CLASSES = new Set<number>([
  EDGE_CLASS.line,
  EDGE_CLASS.wall,
  EDGE_CLASS.dashed,
  EDGE_CLASS.structuralDashed,
  EDGE_CLASS.match,
  EDGE_CLASS.step,
])

/** The class segment `s` is shown in (see the file comment). */
export function overlayClassOf(
  edges: PageEdges,
  excluded: ReadonlySet<number> | null,
  s: number,
): number {
  const cls = edges.classes[s]
  return excluded?.has(s) && EDGE_CLASSES.has(cls) ? EDGE_CLASS.annotation : cls
}

/** The segments per class name (none left out), every one or those meeting `window`. */
export function edgeOverlayLines(
  read: Pick<RegionPage, 'edges' | 'excluded' | 'input'>,
  window: PdfBox | null = null,
): Map<EdgeClassName, EdgeOverlayLine[]> {
  const out = new Map<EdgeClassName, EdgeOverlayLine[]>()
  const linework = read.input.linework
  if (!linework) return out
  const c = linework.coords
  const n = read.edges.classes.length
  for (let s = 0; s < n; s++) {
    const cls = overlayClassOf(read.edges, read.excluded, s)
    if (cls === EDGE_CLASS.none) continue
    const ax = c[4 * s]
    const ay = c[4 * s + 1]
    const bx = c[4 * s + 2]
    const by = c[4 * s + 3]
    if (
      window &&
      (Math.max(ax, bx) < window.minX ||
        Math.min(ax, bx) > window.maxX ||
        Math.max(ay, by) < window.minY ||
        Math.min(ay, by) > window.maxY)
    )
      continue
    const name = EDGE_CLASS_NAMES[cls]
    const list = out.get(name)
    const line = { a: { x: ax, y: ay }, b: { x: bx, y: by } }
    if (list) list.push(line)
    else out.set(name, [line])
  }
  return out
}

/** The number of segments per class name (none left out), as the overlay shows them. */
export function edgeClassCounts(
  edges: PageEdges,
  excluded: ReadonlySet<number> | null = null,
): Partial<Record<EdgeClassName, number>> {
  const counts: Partial<Record<EdgeClassName, number>> = {}
  for (let s = 0; s < edges.classes.length; s++) {
    const cls = overlayClassOf(edges, excluded, s)
    if (cls === EDGE_CLASS.none) continue
    const name = EDGE_CLASS_NAMES[cls]
    counts[name] = (counts[name] ?? 0) + 1
  }
  return counts
}

/**
 * The segment Not an edge takes at `at`: the nearest within `toleranceMm` that is drawn (any
 * class but none and ignored), or null.
 */
export function edgeSegmentAt(
  read: Pick<RegionPage, 'edges' | 'input'>,
  at: Point2,
  toleranceMm: number,
): number | null {
  const linework = read.input.linework
  if (!linework) return null
  const box = {
    minX: at.x - toleranceMm,
    minY: at.y - toleranceMm,
    maxX: at.x + toleranceMm,
    maxY: at.y + toleranceMm,
  }
  const c = linework.coords
  let best: number | null = null
  let bestDistance = toleranceMm
  for (const s of read.edges.index.query(box)) {
    const cls = read.edges.classes[s]
    if (cls === EDGE_CLASS.none || cls === EDGE_CLASS.ignored) continue
    const d = pointSegmentDistance(
      at,
      { x: c[4 * s], y: c[4 * s + 1] },
      { x: c[4 * s + 2], y: c[4 * s + 3] },
    )
    if (d <= bestDistance) {
      bestDistance = d
      best = s
    }
  }
  return best
}

/**
 * What Not an edge ignores for the line at segment `s`: a small cluster's segments (a symbol, a
 * frame: its shape signature), else the line itself (its joined line, the dashes of a dashed line;
 * never the walls it runs into), and the signature Ignore similar matches.
 */
export function notAnEdgeTarget(
  read: Pick<RegionPage, 'edges' | 'input'>,
  s: number,
): { segments: number[]; signature: string; className: EdgeClassName } {
  const { edges } = read
  const signature = edges.signatureOf(s)
  const linework = read.input.linework
  let segments: number[]
  if (signature.startsWith('shape:')) segments = [...edges.clusterSegments(s)]
  else {
    const line = linework?.segmentLines[s] ?? -1
    segments = [s]
    if (line >= 0 && linework)
      for (let k = 0; k < linework.segmentCount; k++)
        if (k !== s && linework.segmentLines[k] === line) segments.push(k)
  }
  return {
    segments: segments.sort((a, b) => a - b),
    signature,
    className: EDGE_CLASS_NAMES[edges.classes[s]],
  }
}
