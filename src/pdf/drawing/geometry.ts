/**
 * A page's geometry by kind (improvement plan IM-6, IL-19/IL-39 `get_page_geometry`): filled shapes
 * as polygons grouped by fill (poché walls, columns), hatched areas, lines grouped by style (width,
 * color, dash: dash-dot grids, heavy cut lines, dashed overhead) and closed outlines (slab edges,
 * shafts), single-path rings and loops closed across styles and fills (`./outlines.ts`), with
 * X-crossed rectangles as openings. Pure: linework read with `paths: true` in, page millimetres
 * out. Every list is capped (largest first) and pages by `offset`, each on its own limit and offset
 * when asked, and the result names the lists it cut.
 *
 * Fills of every color are read, whether under a hatch or pattern or inside a form XObject; a
 * filled path left out is counted in `skipped` with why (too small, wholly clipped, transparent, or
 * not asked for by the filters). Shadings and images are not linework: their counts come from the
 * reading's stats.
 */
import { type Point2, pointInPolygon, polygonArea } from '../../geometry/vec2'
import { LINEWORK_CURVE, LINEWORK_HATCH, type PageLinework } from '../../integrations/pdf/linework'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import type { PdfTextRun } from '../../integrations/pdf/text'
import { boxCenter, boxContains, boxesOverlap, padBox } from './frame'
import { crossedRectangles, crossingDiagonals, outlinesAcrossStyles } from './outlines'
import { type OpeningKind, readOpeningsReport, type SuggestedHoleKind } from './regions'
import { type DrawnPolygon, drawnPolygon, SAME_POINT, samePolygon } from './polygon'
import { segmentIndex } from './segment-index'

export { type DrawnPolygon, MAX_VERTICES } from './polygon'

export interface FillGroup {
  /** The fill as the PDF gives it (`#rrggbb`, `pattern`). */
  fill: string
  count: number
  /** Paper mm². */
  totalAreaMm2: number
  shapes: DrawnPolygon[]
}

export interface HatchRegion {
  box: PdfBox
  /** Directions of its hatch lines, degrees in [0, 180). */
  anglesDeg: number[]
  segmentCount: number
}

export interface LineStyleGroup {
  widthMm: number
  color: string | null
  /** A dash array is set, or its lines bridge gaps (drawn as dashes). */
  dashed: boolean
  segmentCount: number
  /** Total paper length of its pieces, mm. */
  lengthMm: number
  /** Its longest lines (joined dashes as one), page mm. */
  lines: { a: Point2; b: Point2; lengthMm: number }[]
}

/** Why a filled path is not among the fills. */
export type SkippedFillReason = 'small' | 'clipped' | 'transparent' | 'filtered'

/**
 * The lists `pageGeometry` caps: fill groups, the shapes of each fill, hatched areas, line style
 * groups, the lines of each style, closed outlines and openings.
 */
export const PAGE_GEOMETRY_LISTS = [
  'fills',
  'shapes',
  'hatches',
  'lineStyles',
  'lines',
  'outlines',
  'openings',
] as const
export type PageGeometryList = (typeof PAGE_GEOMETRY_LISTS)[number]

/** The lists the shared `offset` pages; the groups and hatches start at 0 unless named. */
const SHARED_OFFSET_LISTS: readonly PageGeometryList[] = ['shapes', 'lines', 'outlines', 'openings']

/** A list cut at its limit: how much of it came and the offset of the next part. */
export interface PageGeometryCut {
  list: PageGeometryList
  /** Items given (for shapes and lines: over every fill or style). */
  shown: number
  /** Items in the list (for shapes and lines: over every fill or style given). */
  total: number
  /** The offset this part started at. */
  offset: number
  /** The offset of the next part. */
  nextOffset: number
  /** Shapes and lines: the fills or line styles whose list was cut. */
  groups?: number
}

export interface PageGeometry {
  fills: FillGroup[]
  hatches: HatchRegion[]
  lineStyles: LineStyleGroup[]
  /** Closed outlines: rings of one path and loops closed across paths; no circles. */
  outlines: DrawnPolygon[]
  /**
   * Faces with an X across them: shafts and floor openings, largest first. Any outline (L-shaped,
   * stepped, a trapezoid along a slanted wall), with its kind from the text inside (void, infill,
   * unknown) and what it suggests the hole is; `rectangle` when it is one.
   */
  openings: PageOpening[]
  /**
   * The X's looked at reached the per-page budget (`OPENING_SEARCH.maxPairs`): openings may be
   * missing; read a view or region for the rest.
   */
  openingsTruncated?: true
  /** Some list was cut at the limit. */
  truncated: boolean
  /**
   * The `offset` that reads the next part of the cut lists paged by the shared offset (shapes,
   * lines, outlines, openings), or null when none was cut or their next parts differ (see `cut`).
   */
  nextOffset: number | null
  /** The lists cut at their limit, in `PAGE_GEOMETRY_LISTS` order. */
  cut: PageGeometryCut[]
  /** Filled paths in the area left out, by reason (none listed when none). */
  skipped: { reason: SkippedFillReason; count: number }[]
}

/** An X'd opening of a page. */
export type PageOpening = DrawnPolygon & { kind: OpeningKind; holeKind: SuggestedHoleKind }

export interface PageGeometryInput {
  /** Linework read with `paths: true`. */
  linework: PageLinework
  /** The page's text: an opening's kind is read from the text inside it (none: void or unknown). */
  runs?: readonly PdfTextRun[]
  /** Only paths whose box centre lies in this box (page mm). */
  box?: PdfBox
  /**
   * Only paths and outlines whose box meets this box (page mm), before any limit: what crosses a
   * window with its centre outside. Unlike `box` it searches the rest of the page unchanged.
   */
  meets?: PdfBox
  /**
   * Only fills and hatch, or only line styles and outlines; both by default. Openings come with
   * either.
   */
  group?: 'fill' | 'style'
  /** False leaves the openings out: their search reads the whole page however little is wanted. */
  openings?: boolean
  /** 1 per segment left out, its path with it: the set's sheet furniture. */
  skip?: Uint8Array
  /** Items per list at most (default 50). */
  limit?: number
  /** Items at most of the lists named, over `limit`. */
  limits?: Partial<Record<PageGeometryList, number>>
  /** Items skipped from the start of the lists named, over `offset`. */
  offsets?: Partial<Record<PageGeometryList, number>>
  /** Shapes and outlines smaller than this paper area are left out, mm² (default 1). */
  minAreaMm2?: number
  /**
   * Items skipped from the start of the shapes, lines, outlines and openings (largest first;
   * default 0): the next part.
   */
  offset?: number
  /** Only fills of these colors (`#c0c0c0`, `pattern`; case ignored). */
  fills?: readonly string[]
  /** Only filled shapes whose shorter side (a rectangle's width, else its box's) lies within, paper mm. */
  sideMm?: { min?: number; max?: number }
}

/** A shape's shorter side: its rectangle's width, else the shorter side of its box, paper mm. */
export const shorterSideMm = (shape: DrawnPolygon): number =>
  shape.rectangle
    ? shape.rectangle.widthMm
    : Math.min(shape.box.maxX - shape.box.minX, shape.box.maxY - shape.box.minY)

/** The page's geometry by kind (see the module comment). */
export function pageGeometry(input: PageGeometryInput): PageGeometry {
  const { linework } = input
  const paths = linework.paths
  const sharedLimit = input.limit ?? 50
  const sharedOffset = Math.max(0, input.offset ?? 0)
  const limitOf = (list: PageGeometryList) => Math.max(1, input.limits?.[list] ?? sharedLimit)
  const offsetOf = (list: PageGeometryList) =>
    Math.max(0, input.offsets?.[list] ?? (SHARED_OFFSET_LISTS.includes(list) ? sharedOffset : 0))
  const minArea = input.minAreaMm2 ?? 1
  const result: PageGeometry = {
    fills: [],
    hatches: [],
    lineStyles: [],
    outlines: [],
    openings: [],
    truncated: false,
    nextOffset: null,
    cut: [],
    skipped: [],
  }
  if (!paths) return result
  const skipped = new Map<SkippedFillReason, number>()
  const skip = (reason: SkippedFillReason, count = 1) =>
    skipped.set(reason, (skipped.get(reason) ?? 0) + count)
  const wantedFills = input.fills?.length
    ? new Set(input.fills.map((fill) => fill.toLowerCase()))
    : null
  const sideOk = (shape: DrawnPolygon) => {
    if (!input.sideMm) return true
    const side = shorterSideMm(shape)
    return side >= (input.sideMm.min ?? 0) && side <= (input.sideMm.max ?? Number.POSITIVE_INFINITY)
  }
  const cuts = new Map<PageGeometryList, PageGeometryCut>()
  /**
   * `items` of list `name` from its offset, at most its limit; a cut is noted when more follow. A
   * list of a group (a fill's shapes, a style's lines) adds to the one entry of its kind.
   */
  const page = <T>(name: PageGeometryList, items: T[]): T[] => {
    const offset = offsetOf(name)
    const limit = limitOf(name)
    const shown = items.slice(offset, offset + limit)
    const grouped = name === 'shapes' || name === 'lines'
    const entry = cuts.get(name)
    const cutHere = items.length > offset + limit
    if (entry) {
      entry.shown += shown.length
      entry.total += items.length
      if (cutHere) entry.groups = (entry.groups ?? 0) + 1
    } else if (cutHere || grouped)
      cuts.set(name, {
        list: name,
        shown: shown.length,
        total: items.length,
        offset,
        nextOffset: offset + limit,
        ...(grouped ? { groups: cutHere ? 1 : 0 } : {}),
      })
    return shown
  }
  const index = segmentIndex(linework, input.box ? { box: padBox(input.box, 50) } : {})
  const wantOpenings = input.openings !== false
  const crossed =
    wantOpenings || input.group !== 'fill'
      ? crossedRectangles(linework, index, input.box)
      : { openings: [], diagonals: new Set<number>() }
  const c = linework.coords
  const fills = new Map<string, FillGroup>()
  const styles = new Map<number, LineStyleGroup & { lineIds: Set<number> }>()
  const hatchPaths: { box: PdfBox; style: number; segments: number[] }[] = []
  const outlines: DrawnPolygon[] = []
  const wantFill = input.group !== 'style'
  const wantStyle = input.group !== 'fill'
  const gapped = wantStyle ? gappedLines(linework) : new Uint8Array(0)
  for (let p = 0; p < paths.count; p++) {
    const n = paths.segmentCount[p]
    if (n === 0) {
      // A filled path the clip removed whole.
      const fill = paths.styles[paths.style[p]].fill
      if (wantFill && fill !== null && fill !== 'none') skip('clipped')
      continue
    }
    const first = paths.firstSegment[p]
    if (input.skip?.[first]) continue
    const box = segmentsBox(c, first, n)
    if (input.box && !boxContains(input.box, boxCenter(box))) continue
    if (input.meets && !boxesOverlap(box, input.meets)) continue
    const style = paths.styles[paths.style[p]]
    if (style.fill === 'none' && wantFill) skip('transparent')
    const filled = style.fill !== null && style.fill !== 'none'
    if (filled) {
      if (!wantFill) continue
      const all = polygonsOf(ringsOf(c, first, n), true)
      const large = all.filter((s) => s.areaMm2 >= minArea)
      if (large.length < all.length) skip('small', all.length - large.length)
      const key = style.fill!
      const shapes = wantedFills && !wantedFills.has(key.toLowerCase()) ? [] : large.filter(sideOk)
      if (shapes.length < large.length) skip('filtered', large.length - shapes.length)
      if (shapes.length === 0) continue
      let group = fills.get(key)
      if (!group) {
        group = { fill: key, count: 0, totalAreaMm2: 0, shapes: [] }
        fills.set(key, group)
      }
      for (const shape of shapes) {
        group.count++
        group.totalAreaMm2 += shape.areaMm2
        group.shapes.push(shape)
      }
      continue
    }
    if (linework.segmentFlags[first] & LINEWORK_HATCH) {
      if (wantFill) {
        const segments = Array.from({ length: n }, (_, k) => first + k).filter(
          (s) => linework.segmentFlags[s] & LINEWORK_HATCH,
        )
        hatchPaths.push({ box, style: paths.style[p], segments })
      }
      continue
    }
    if (!wantStyle || style.stroke === 'none') continue
    for (let s = first; s < first + n; s++) {
      const len = Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1])
      const line = linework.segmentLines[s]
      const dashed = style.dashed || (line >= 0 && gapped[line] === 1)
      const key = paths.style[p] * 2 + (dashed ? 1 : 0)
      let group = styles.get(key)
      if (!group) {
        group = {
          widthMm: style.widthMm,
          color: style.stroke,
          dashed,
          segmentCount: 0,
          lengthMm: 0,
          lines: [],
          lineIds: new Set(),
        }
        styles.set(key, group)
      }
      group.segmentCount++
      group.lengthMm += len
      if (line >= 0) {
        if (!group.lineIds.has(line)) {
          group.lineIds.add(line)
          const a = { x: linework.lines[4 * line], y: linework.lines[4 * line + 1] }
          const b = { x: linework.lines[4 * line + 2], y: linework.lines[4 * line + 3] }
          group.lines.push({ a, b, lengthMm: Math.hypot(b.x - a.x, b.y - a.y) })
        }
      } else
        group.lines.push({
          a: { x: c[4 * s], y: c[4 * s + 1] },
          b: { x: c[4 * s + 2], y: c[4 * s + 3] },
          lengthMm: len,
        })
    }
    // A circle (a grid bubble, a mark) is no outline.
    if (isCircle(linework, first, n)) continue
    for (const ring of ringsOf(c, first, n)) {
      if (!ring.closed || ring.points.length < 3) continue
      const [shape] = polygonsOf([ring], false)
      if (shape && shape.areaMm2 >= minArea) outlines.push(shape)
    }
  }
  // Fills, largest total area first, each with its largest shapes.
  result.fills = page(
    'fills',
    [...fills.values()].sort((a, b) => b.totalAreaMm2 - a.totalAreaMm2),
  )
  for (const group of result.fills) {
    group.shapes.sort((a, b) => b.areaMm2 - a.areaMm2)
    group.shapes = page('shapes', group.shapes)
  }
  const hatches = hatchRegions(linework, hatchPaths)
  if (hatches.length > limitOf('hatches') || offsetOf('hatches') > 0)
    hatches.sort((a, b) => boxArea(b.box) - boxArea(a.box))
  result.hatches = page('hatches', hatches)
  const styleList = [...styles.values()].sort((a, b) => b.lengthMm - a.lengthMm)
  result.lineStyles = page('lineStyles', styleList).map(({ lineIds: _ids, ...group }) => {
    group.lines.sort((a, b) => b.lengthMm - a.lengthMm)
    return { ...group, lines: page('lines', group.lines) }
  })
  if (wantStyle) {
    // Loops closed across styles and fills, once each: not a single path's ring, a fill or an opening.
    const known = [
      ...outlines,
      ...crossed.openings,
      ...[...fills.values()].flatMap((g) => g.shapes),
    ]
    // No loop closes with a diagonal across an opening, sides drawn or not.
    const diagonals = new Set([
      ...crossed.diagonals,
      ...crossingDiagonals(linework, index, input.box),
    ])
    if (input.skip) for (let s = 0; s < input.skip.length; s++) if (input.skip[s]) diagonals.add(s)
    for (const loop of outlinesAcrossStyles(linework, index, {
      box: input.box,
      skip: diagonals,
    }))
      if (
        loop.areaMm2 >= minArea &&
        (!input.meets || boxesOverlap(loop.box, input.meets)) &&
        !known.some((k) => samePolygon(k, loop))
      )
        outlines.push(loop)
  }
  outlines.sort((a, b) => b.areaMm2 - a.areaMm2)
  result.outlines = page('outlines', outlines)
  // X'd faces of any outline; a crossed rectangle the face finder did not find is kept.
  const report = wantOpenings
    ? readOpeningsReport({
        runs: input.runs ?? [],
        linework,
        ...(input.box ? { box: input.box } : {}),
      })
    : { openings: [], truncated: false }
  if (report.truncated) result.openingsTruncated = true
  const found: PageOpening[] = report.openings.map((opening) => ({
    ...drawnPolygon(opening.outline, opening.areaMm2, 0),
    kind: opening.kind,
    holeKind: opening.holeKind,
  }))
  for (const rectangle of crossed.openings)
    if (!found.some((o) => boxesMeet(o.box, rectangle.box, 0.5)))
      found.push({ ...rectangle, kind: input.runs ? 'unknown' : 'void', holeKind: null })
  const openings = found.filter((o) => o.areaMm2 >= minArea).sort((a, b) => b.areaMm2 - a.areaMm2)
  result.openings = page('openings', openings)
  result.cut = PAGE_GEOMETRY_LISTS.flatMap((name) => {
    const entry = cuts.get(name)
    return entry && (entry.groups === undefined || entry.groups > 0) ? [entry] : []
  })
  result.truncated = result.cut.length > 0
  const next = new Set(
    result.cut.filter((c) => SHARED_OFFSET_LISTS.includes(c.list)).map((c) => c.nextOffset),
  )
  if (next.size === 1) result.nextOffset = [...next][0]
  result.skipped = [...skipped].map(([reason, count]) => ({ reason, count }))
  return result
}

/** Whether a path is only curve pieces with a small box (a bubble, a mark, a tag's circle). */
function isCircle(linework: PageLinework, first: number, n: number): boolean {
  for (let s = first; s < first + n; s++)
    if (!(linework.segmentFlags[s] & LINEWORK_CURVE)) return false
  const b = segmentsBox(linework.coords, first, n)
  return Math.max(b.maxX - b.minX, b.maxY - b.minY) <= 40
}

/** Per joined line: 1 when it is longer than its pieces together (drawn as dashes). */
function gappedLines(linework: PageLinework): Uint8Array {
  const pieces = new Float64Array(linework.lineCount)
  const c = linework.coords
  for (let s = 0; s < linework.segmentCount; s++) {
    const line = linework.segmentLines[s]
    if (line >= 0) pieces[line] += Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1])
  }
  const out = new Uint8Array(linework.lineCount)
  const l = linework.lines
  for (let k = 0; k < linework.lineCount; k++) {
    const len = Math.hypot(l[4 * k + 2] - l[4 * k], l[4 * k + 3] - l[4 * k + 1])
    out[k] = len > pieces[k] * 1.05 ? 1 : 0
  }
  return out
}

const boxArea = (b: PdfBox) => (b.maxX - b.minX) * (b.maxY - b.minY)

function segmentsBox(c: Float64Array, first: number, n: number): PdfBox {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let s = first; s < first + n; s++)
    for (const k of [0, 2]) {
      minX = Math.min(minX, c[4 * s + k])
      maxX = Math.max(maxX, c[4 * s + k])
      minY = Math.min(minY, c[4 * s + k + 1])
      maxY = Math.max(maxY, c[4 * s + k + 1])
    }
  return { minX, minY, maxX, maxY }
}

interface Ring {
  points: Point2[]
  closed: boolean
}

/** A path's segments chained into rings: a new ring wherever a segment does not start at the last end. */
function ringsOf(c: Float64Array, first: number, n: number): Ring[] {
  const rings: Ring[] = []
  let ring: Point2[] = []
  const close = () => {
    if (ring.length < 2) {
      ring = []
      return
    }
    const a = ring[0]
    const z = ring[ring.length - 1]
    const closed = Math.hypot(a.x - z.x, a.y - z.y) < SAME_POINT
    if (closed) ring.pop()
    rings.push({ points: ring, closed })
    ring = []
  }
  for (let s = first; s < first + n; s++) {
    const a = { x: c[4 * s], y: c[4 * s + 1] }
    const b = { x: c[4 * s + 2], y: c[4 * s + 3] }
    const last = ring[ring.length - 1]
    if (!last || Math.hypot(last.x - a.x, last.y - a.y) > SAME_POINT) {
      close()
      ring.push(a)
    }
    ring.push(b)
  }
  close()
  return rings
}

/**
 * Rings as polygons. Filled: every ring is closed, and a ring inside another of the same path is its
 * hole (checked for paths of at most 50 rings).
 */
function polygonsOf(rings: readonly Ring[], filled: boolean): DrawnPolygon[] {
  const usable = rings.filter((r) => r.points.length >= 3 && (filled || r.closed))
  const areas = usable.map((r) => polygonArea(r.points))
  const holeOf = new Array<number>(usable.length).fill(-1)
  if (filled && usable.length > 1 && usable.length <= 50)
    usable.forEach((ring, i) => {
      let best = -1
      usable.forEach((other, k) => {
        if (k === i || areas[k] <= areas[i]) return
        if (pointInPolygon(ring.points[0], other.points) && (best < 0 || areas[k] < areas[best]))
          best = k
      })
      holeOf[i] = best
    })
  const shapes: DrawnPolygon[] = []
  usable.forEach((ring, i) => {
    if (holeOf[i] >= 0) return
    const holes = usable.filter((_, k) => holeOf[k] === i)
    const area = areas[i] - holes.reduce((sum, h) => sum + polygonArea(h.points), 0)
    shapes.push(drawnPolygon(ring.points, area, holes.length))
  })
  return shapes
}

/** Hatch paths merged into regions where their boxes touch (same style). */
function hatchRegions(
  linework: PageLinework,
  paths: readonly { box: PdfBox; style: number; segments: number[] }[],
): HatchRegion[] {
  const regions: { box: PdfBox; style: number; segments: number[] }[] = []
  const touches = (r: { box: PdfBox; style: number }, path: { box: PdfBox; style: number }) =>
    r.style === path.style &&
    r.box.minX <= path.box.maxX + 1 &&
    path.box.minX <= r.box.maxX + 1 &&
    r.box.minY <= path.box.maxY + 1 &&
    path.box.minY <= r.box.maxY + 1
  for (const path of paths) {
    // Hatch drawn one path per line: the region before it, without a scan.
    const last = regions.at(-1)
    if (last && touches(last, path)) {
      last.box = {
        minX: Math.min(last.box.minX, path.box.minX),
        minY: Math.min(last.box.minY, path.box.minY),
        maxX: Math.max(last.box.maxX, path.box.maxX),
        maxY: Math.max(last.box.maxY, path.box.maxY),
      }
      last.segments.push(...path.segments)
      continue
    }
    const touching = regions.filter((r) => touches(r, path))
    const merged = { box: { ...path.box }, style: path.style, segments: [...path.segments] }
    for (const r of touching) {
      merged.box = {
        minX: Math.min(merged.box.minX, r.box.minX),
        minY: Math.min(merged.box.minY, r.box.minY),
        maxX: Math.max(merged.box.maxX, r.box.maxX),
        maxY: Math.max(merged.box.maxY, r.box.maxY),
      }
      merged.segments.push(...r.segments)
      regions.splice(regions.indexOf(r), 1)
    }
    regions.push(merged)
  }
  const c = linework.coords
  return regions.map((r) => {
    const angles = new Set<number>()
    for (const s of r.segments) {
      let a = (Math.atan2(c[4 * s + 3] - c[4 * s + 1], c[4 * s + 2] - c[4 * s]) * 180) / Math.PI
      a = ((Math.round(a) % 180) + 180) % 180
      angles.add(a)
    }
    return {
      box: r.box,
      anglesDeg: [...angles].sort((a, b) => a - b).slice(0, 4),
      segmentCount: r.segments.length,
    }
  })
}

/** Whether two boxes are the same within `tolerance` on every side. */
const boxesMeet = (a: PdfBox, b: PdfBox, tolerance: number) =>
  Math.abs(a.minX - b.minX) <= tolerance &&
  Math.abs(a.minY - b.minY) <= tolerance &&
  Math.abs(a.maxX - b.maxX) <= tolerance &&
  Math.abs(a.maxY - b.maxY) <= tolerance
