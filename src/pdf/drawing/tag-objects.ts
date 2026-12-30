/**
 * Tags and what they point at (tags and shapes; improvement log IL-67; `locate_marks { attach:
 * 'fills' }`): each tag (a mark's text on a plan) with the symbol drawn around it (circle, hexagon,
 * diamond, box, triangle, other or none) and the nearest filled shape it tags (a column's poché, an
 * equipment pad), with the distance; and the shapes no tag claims among those like the claimed ones
 * (the untagged C3). Pure: page geometry (`./geometry.ts`) and linework in, page millimetres out.
 *
 * - **Symbol:** a full circle centred on the tag and a little larger than its text, else the
 *   smallest closed outline or small fill holding the tag's centre, named by its corners, else an
 *   oval drawn as arc pieces of several radii ringing the tag (door tags in ovals).
 * - **Object:** the nearest filled shape within `maxDistanceMm` of the tag's centre (to its edge),
 *   leaving out white and near-white fills (masks behind text), shapes holding the tag (its
 *   symbol, a room's fill) and shapes larger than `maxSideMm` (on paper; the caller converts
 *   `maxRealSideMm` with the view's scale). A second shape nearly as near (within `ambiguity`
 *   times the distance) makes it ambiguous. Only the tags that `claims` may claim a shape (weak
 *   tags, door and room numbers, get their symbol only).
 * - **Unclaimed:** shapes of a fill and form (rectangle, round, or the number of corners) some tag
 *   claimed, of a size like the claimed ones (shorter side within half and twice theirs), that no
 *   tag claims: a filled north arrow is not like the columns.
 */
import { type Point2, pointInPolygon, pointRingDistance } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import type { PageLinework } from '../../integrations/pdf/linework'
import { boxCenter } from './frame'
import { type DrawnPolygon, type PageGeometry, pageGeometry, shorterSideMm } from './geometry'
import { cornersOf } from './polygon'

export const TAG_SEARCH = Object.freeze({
  /** Paper mm from a tag's centre to a shape's edge, at most. */
  maxDistanceMm: 25,
  /** Shapes with a longer side than this (paper mm) are no tagged objects (walls, slabs). */
  maxSideMm: 40,
  /** The same in real mm, for a view of known scale: 4 m (about 40 mm at 1/8" = 1'-0"). */
  maxRealSideMm: 4000,
  /** The second nearest shape within this factor of the nearest makes the tag ambiguous. */
  ambiguity: 1.25,
  /** A symbol is at most this many times the tag's size across. */
  symbolShare: 4,
})

export type TagSymbol =
  | 'circle'
  | 'oval'
  | 'hexagon'
  | 'diamond'
  | 'box'
  | 'triangle'
  | 'other'
  | 'none'

export interface TagText {
  text: string
  boxMm: PdfBox
}

/** A filled shape a tag may point at. */
export interface TaggableShape {
  fill: string
  polygon: DrawnPolygon
}

export interface TagAttachment {
  symbol: TagSymbol
  /** The symbol's box, when one is drawn. */
  symbolBoxMm: PdfBox | null
  /** The index of the shape in the input list, or -1; its edge distance from the tag's centre. */
  shape: number
  distanceMm: number | null
  ambiguous: boolean
}

export interface TagObjects {
  /** One per tag, in order. */
  tags: TagAttachment[]
  /** Indices of the shapes no tag claims among those like the claimed ones. */
  unclaimed: number[]
}

const size = (box: PdfBox) => Math.max(box.maxX - box.minX, box.maxY - box.minY)
const area = (box: PdfBox) => (box.maxX - box.minX) * (box.maxY - box.minY)
const holds = (box: PdfBox, p: Point2) =>
  p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY

/** Cells per side at most (as `./segment-index.ts`). */
const MAX_CELLS_PER_SIDE = 512

/**
 * A uniform grid over boxes, as `./segment-index.ts` is over segments: `query(box)` gives the
 * indices of the boxes that may meet `box` (every one that does, maybe more), ascending, each once.
 * Callers test each candidate as they tested every box before, so the answers do not change.
 */
export function boxGrid(boxes: readonly PdfBox[], cellMm = 10): { query(box: PdfBox): number[] } {
  if (!boxes.length) return { query: () => [] }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const box of boxes) {
    minX = Math.min(minX, box.minX)
    minY = Math.min(minY, box.minY)
    maxX = Math.max(maxX, box.maxX)
    maxY = Math.max(maxY, box.maxY)
  }
  const cell = Math.max(
    cellMm,
    (maxX - minX) / MAX_CELLS_PER_SIDE,
    (maxY - minY) / MAX_CELLS_PER_SIDE,
    1e-6,
  )
  const cols = Math.max(1, Math.ceil((maxX - minX) / cell) + 1)
  const rows = Math.max(1, Math.ceil((maxY - minY) / cell) + 1)
  const col = (x: number) => Math.min(cols - 1, Math.max(0, Math.floor((x - minX) / cell)))
  const row = (y: number) => Math.min(rows - 1, Math.max(0, Math.floor((y - minY) / cell)))
  const cells = new Map<number, number[]>()
  boxes.forEach((box, i) => {
    for (let r = row(box.minY); r <= row(box.maxY); r++)
      for (let k = col(box.minX); k <= col(box.maxX); k++) {
        const list = cells.get(r * cols + k)
        if (list) list.push(i)
        else cells.set(r * cols + k, [i])
      }
  })
  return {
    query(box) {
      if (box.maxX < minX || box.minX > maxX || box.maxY < minY || box.minY > maxY) return []
      const found = new Set<number>()
      for (let r = row(box.minY); r <= row(box.maxY); r++)
        for (let k = col(box.minX); k <= col(box.maxX); k++)
          for (const i of cells.get(r * cols + k) ?? []) found.add(i)
      return [...found].sort((a, b) => a - b)
    },
  }
}

const squareAround = (p: Point2, d: number): PdfBox => ({
  minX: p.x - d,
  minY: p.y - d,
  maxX: p.x + d,
  maxY: p.y + d,
})

/** A fill white or nearly (every channel at least 0xF0): a mask behind text, not a drawn object. */
export function isMaskFill(fill: string): boolean {
  const hex = /^#?([0-9a-f]{6})$/i.exec(fill.trim())?.[1]
  if (!hex) return false
  return [0, 2, 4].every((i) => Number.parseInt(hex.slice(i, i + 2), 16) >= 0xf0)
}

/** A shape's form for likeness: a rectangle, round, or the number of its corners. */
export function formOf(polygon: DrawnPolygon): string {
  if (polygon.rectangle) return 'rectangle'
  const corners = cornersOf(polygon.points).length
  return corners >= 12 ? 'round' : `${corners}`
}

/** Distance from `p` to a polygon's edge; 0 inside. */
export function distanceToPolygon(p: Point2, points: readonly Point2[]): number {
  if (points.length >= 3 && pointInPolygon(p, points)) return 0
  return pointRingDistance(p, points)
}

/** The name of a closed outline by its corners. */
export function symbolOf(polygon: DrawnPolygon): TagSymbol {
  const corners = cornersOf(polygon.points)
  if (corners.length === 3) return 'triangle'
  if (corners.length === 4) {
    const turn = polygon.rectangle?.rotationRad
    if (turn !== undefined && Math.abs(turn - Math.PI / 4) < 0.1) return 'diamond'
    if (turn !== undefined) return 'box'
    // Four corners without right angles: a rhombus drawn as a diamond.
    return 'diamond'
  }
  if (corners.length === 6) return 'hexagon'
  if (corners.length >= 12) return 'circle'
  return 'other'
}

/** The symbols around `tags`: circles of the linework, else outlines and small fills. */
export function tagSymbols(
  tags: readonly TagText[],
  linework: PageLinework,
  outlines: readonly DrawnPolygon[],
  fills: readonly DrawnPolygon[] = [],
): { symbol: TagSymbol; boxMm: PdfBox | null }[] {
  const circles = linework.arcs.filter(
    (arc) => Math.abs(arc.sweep) >= 2 * Math.PI * 0.9 && arc.radiusMm > 0.3,
  )
  // Grids over the circles' centres and the outlines' boxes: each tag looks near itself only.
  const largest = Math.max(0, ...tags.map((tag) => TAG_SEARCH.symbolShare * size(tag.boxMm) + 2))
  const circleGrid = boxGrid(circles.map((arc) => squareAround(arc.center, 0)))
  // Arc pieces small enough to be part of a symbol, for ovals.
  const pieces = linework.arcs.filter(
    (arc) => Math.abs(arc.sweep) < 2 * Math.PI * 0.9 && 2 * arc.radiusMm <= 2 * largest,
  )
  const arcGrid = boxGrid(pieces.map((arc) => squareAround(arc.center, arc.radiusMm)))
  const polygons = [...outlines, ...fills]
  // No outline larger than the largest symbol can be one (the sheet's border, a room).
  const symbolSized = polygons.flatMap((polygon, i) => (size(polygon.box) <= largest ? [i] : []))
  const polygonGrid = boxGrid(symbolSized.map((i) => polygons[i].box))
  return tags.map((tag) => {
    const c = boxCenter(tag.boxMm)
    const across = size(tag.boxMm)
    const reach = Math.max(0.35 * ((TAG_SEARCH.symbolShare * across + 2) / 2), 0.6)
    const circle = circleGrid
      .query(squareAround(c, reach))
      .map((i) => circles[i])
      .filter(
        (arc) =>
          Math.hypot(arc.center.x - c.x, arc.center.y - c.y) <=
            Math.max(0.35 * arc.radiusMm, 0.6) &&
          2 * arc.radiusMm >= 0.8 * across &&
          2 * arc.radiusMm <= TAG_SEARCH.symbolShare * across + 2,
      )
      .sort((a, b) => a.radiusMm - b.radiusMm)[0]
    if (circle)
      return {
        symbol: 'circle' as const,
        boxMm: {
          minX: circle.center.x - circle.radiusMm,
          minY: circle.center.y - circle.radiusMm,
          maxX: circle.center.x + circle.radiusMm,
          maxY: circle.center.y + circle.radiusMm,
        },
      }
    const limit = TAG_SEARCH.symbolShare * across + 2
    const around = polygonGrid
      .query({ minX: c.x, minY: c.y, maxX: c.x, maxY: c.y })
      .map((i) => polygons[symbolSized[i]])
      .filter(
        (polygon) =>
          holds(polygon.box, c) &&
          size(polygon.box) <= limit &&
          area(polygon.box) >= 0.6 * area(tag.boxMm) &&
          pointInPolygon(c, polygon.points),
      )
      .sort((a, b) => a.areaMm2 - b.areaMm2)[0]
    if (around) return { symbol: symbolOf(around), boxMm: around.box }
    const oval = ovalAround(
      c,
      tag.boxMm,
      limit / 2,
      arcGrid.query(squareAround(c, limit / 2)).map((i) => pieces[i]),
    )
    return oval
      ? { symbol: 'oval' as const, boxMm: oval }
      : { symbol: 'none' as const, boxMm: null }
  })
}

/** Angle bins of an oval's ring; this many of them must hold a point of its arcs. */
const OVAL_BINS = 16
const OVAL_COVERED = 14

/**
 * An oval around a tag from arc pieces (CAD writes an ellipse as arcs of several radii): the
 * points of the arcs within `reach` of the tag's centre, outside its text, ring it on nearly every
 * side. Returns the ring's box, or null.
 */
function ovalAround(
  c: Point2,
  text: PdfBox,
  reach: number,
  arcs: readonly PageLinework['arcs'][number][],
): PdfBox | null {
  if (arcs.length < 2) return null
  const halfW = (text.maxX - text.minX) / 2
  const halfH = (text.maxY - text.minY) / 2
  const covered = new Set<number>()
  let box: PdfBox | null = null
  for (const arc of arcs) {
    const steps = Math.max(2, Math.ceil(Math.abs(arc.sweep) / 0.1))
    const points: Point2[] = []
    for (let k = 0; k <= steps; k++) {
      const a = arc.startAngle + (arc.sweep * k) / steps
      points.push({
        x: arc.center.x + arc.radiusMm * Math.cos(a),
        y: arc.center.y + arc.radiusMm * Math.sin(a),
      })
    }
    // Every point of the piece near the tag and outside its text, or the piece is no part of it.
    const ring = points.every((p) => {
      const d = Math.hypot(p.x - c.x, p.y - c.y)
      const outsideText = Math.abs(p.x - c.x) > 0.8 * halfW || Math.abs(p.y - c.y) > 0.8 * halfH
      return d <= reach && outsideText
    })
    if (!ring) continue
    for (const p of points) {
      const angle = Math.atan2(p.y - c.y, p.x - c.x) + Math.PI
      covered.add(Math.min(OVAL_BINS - 1, Math.floor((angle / (2 * Math.PI)) * OVAL_BINS)))
      box = box
        ? {
            minX: Math.min(box.minX, p.x),
            minY: Math.min(box.minY, p.y),
            maxX: Math.max(box.maxX, p.x),
            maxY: Math.max(box.maxY, p.y),
          }
        : { minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }
    }
  }
  return covered.size >= OVAL_COVERED ? box : null
}

/** Each tag's symbol and nearest shape, and the shapes no tag claims (see the file comment). */
export function attachTags(
  tags: readonly TagText[],
  shapes: readonly TaggableShape[],
  symbols: readonly { symbol: TagSymbol; boxMm: PdfBox | null }[],
  options: TagSearchOptions = {},
): TagObjects {
  const maxDistance = options.maxDistanceMm ?? TAG_SEARCH.maxDistanceMm
  const maxSide = maxSideOf(options)
  const usable = shapes
    .map((shape, index) => ({ shape, index }))
    .filter(
      ({ shape }) =>
        !isMaskFill(shape.fill) && size(shape.polygon.box) <= maxSide(shape.polygon.box),
    )
  const claimed = new Set<number>()
  // A grid over the usable shapes' boxes: each tag looks within its reach only.
  const grid = boxGrid(usable.map(({ shape }) => shape.polygon.box))
  const out: TagAttachment[] = tags.map((tag, t) => {
    const symbol = symbols[t] ?? { symbol: 'none' as const, boxMm: null }
    if (options.claims && !options.claims[t])
      return {
        symbol: symbol.symbol,
        symbolBoxMm: symbol.boxMm,
        shape: -1,
        distanceMm: null,
        ambiguous: false,
      }
    const c = boxCenter(tag.boxMm)
    const near = grid
      .query(squareAround(c, maxDistance))
      .map((i) => usable[i])
      .filter(({ shape }) => {
        const box = shape.polygon.box
        if (
          c.x < box.minX - maxDistance ||
          c.x > box.maxX + maxDistance ||
          c.y < box.minY - maxDistance ||
          c.y > box.maxY + maxDistance
        )
          return false
        // A shape holding the tag is its background or symbol, not what it tags.
        return !pointInPolygon(c, shape.polygon.points)
      })
      .map(({ shape, index }) => ({ index, distance: distanceToPolygon(c, shape.polygon.points) }))
      .filter((item) => item.distance <= maxDistance)
      // The symbol's own fill is no object.
      .filter((item) => !symbol.boxMm || !samebox(symbol.boxMm, shapes[item.index].polygon.box))
      .sort((a, b) => a.distance - b.distance)
    const nearest = near[0]
    if (nearest) claimed.add(nearest.index)
    return {
      symbol: symbol.symbol,
      symbolBoxMm: symbol.boxMm,
      shape: nearest?.index ?? -1,
      distanceMm: nearest ? nearest.distance : null,
      ambiguous:
        !!nearest &&
        near.length > 1 &&
        near[1].distance < TAG_SEARCH.ambiguity * Math.max(nearest.distance, 0.5),
    }
  })
  // Unclaimed: shapes like the claimed ones (same fill and form, similar size) no tag claims.
  const forms = new Map<number, string>()
  const formAt = (index: number) => {
    let form = forms.get(index)
    if (form === undefined) {
      form = formOf(shapes[index].polygon)
      forms.set(index, form)
    }
    return form
  }
  const sides = new Map<string, number[]>()
  for (const index of claimed) {
    const shape = shapes[index]
    const key = `${shape.fill}|${formAt(index)}`
    const list = sides.get(key) ?? []
    list.push(shorterSideMm(shape.polygon))
    sides.set(key, list)
  }
  // The claimed fills first: a shape of another fill needs no form.
  const fills = new Set([...claimed].map((index) => shapes[index].fill))
  const unclaimed: number[] = []
  for (const { shape, index } of usable) {
    if (claimed.has(index) || !fills.has(shape.fill)) continue
    const list = sides.get(`${shape.fill}|${formAt(index)}`)
    if (!list) continue
    const side = shorterSideMm(shape.polygon)
    if (side >= 0.5 * Math.min(...list) && side <= 2 * Math.max(...list)) unclaimed.push(index)
  }
  return { tags: out, unclaimed }
}

/** How tags look for their objects (see the file comment). */
export interface TagSearchOptions {
  maxDistanceMm?: number
  /** Paper mm, or per shape box (the scale of the view it is in). */
  maxSideMm?: number | ((box: PdfBox) => number)
  /** Per tag, whether it may claim a shape (default all). */
  claims?: readonly boolean[]
}

const maxSideOf = (options: TagSearchOptions): ((box: PdfBox) => number) => {
  const value = options.maxSideMm ?? TAG_SEARCH.maxSideMm
  return typeof value === 'number' ? () => value : value
}

const samebox = (a: PdfBox, b: PdfBox) =>
  Math.abs(a.minX - b.minX) < 0.2 &&
  Math.abs(a.minY - b.minY) < 0.2 &&
  Math.abs(a.maxX - b.maxX) < 0.2 &&
  Math.abs(a.maxY - b.maxY) < 0.2

/** The tags of a page read against its geometry: shapes, symbols, attachments and unclaimed. */
export function readTagObjects(
  linework: PageLinework,
  tags: readonly TagText[],
  options: TagSearchOptions & { box?: PdfBox } = {},
): TagObjects & { shapes: TaggableShape[]; skipped: PageGeometry['skipped'] } {
  const geometry = pageGeometry({
    linework,
    ...(options.box ? { box: options.box } : {}),
    limit: Number.MAX_SAFE_INTEGER,
  })
  const shapes = geometry.fills.flatMap((group) =>
    group.shapes.map((polygon) => ({ fill: group.fill, polygon })),
  )
  const symbols = tagSymbols(
    tags,
    linework,
    geometry.outlines,
    shapes.map((shape) => shape.polygon),
  )
  return { shapes, skipped: geometry.skipped, ...attachTags(tags, shapes, symbols, options) }
}
