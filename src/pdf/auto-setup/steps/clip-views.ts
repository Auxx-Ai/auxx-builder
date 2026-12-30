/**
 * Clipping of Auto-setup's scale regions: views in reading order, each one's box minus the outlines
 * before it (earlier views' regions and the regions already on the page) as a polygon difference.
 * When the difference falls apart into pieces, or keeps a hole (a view wrapped around an earlier
 * one), the largest simple piece is kept; a piece under `minShare` of the view's box is dropped.
 *
 * Outlines are clipped and kept on the 0.01 mm grid regions are saved on (`roundCalibrationPoints`),
 * without repeated points and straight-through corners: rounding after clipping could collapse a
 * step or sliver narrower than the grid into an outline that is no longer simple, which the
 * document refuses on Apply. A piece that is not simple on the grid is dropped.
 *
 * Pure geometry in page mm; the polygon difference is the builder's (`subtractRegions`, JSTS).
 */
import { intersectRegion, subtractRegions } from '../../../geometry/regions'
import type { Region } from '../../../geometry/topology'
import type { Point2 } from '../../../geometry/vec2'
import type { PdfBox } from '../../../integrations/pdf'
import { roundMarkupCoordinate } from '../../model/markup'
import { isSimplePolygon, polygonsOverlap, signedArea2 } from '../../model/polygon'

/** An outline already on the page, or an earlier view's kept region; `label` names it in notes. */
export interface ClipObstacle {
  label: string
  outline: readonly Point2[]
}

export interface ClipInput {
  /** The view's own outline (its box). */
  outline: readonly Point2[]
  /** Names it to later views' notes ("3"). */
  label: string
}

export interface ClipResult {
  /** The kept outline, or null when under `minShare` of the box. */
  outline: Point2[] | null
  /** The obstacles that cut it, by label, in order. */
  clippedBy: string[]
  /** The difference fell apart (or had a hole) and only the largest piece is kept. */
  split: boolean
  /** The kept area over the box's area (0 when nothing remains). */
  share: number
}

export const polygonAreaMm2 = (outline: readonly Point2[]): number =>
  Math.abs(signedArea2(outline)) / 2

/** The box as a counterclockwise outline. */
export const boxOutline = (box: PdfBox): Point2[] => [
  { x: box.minX, y: box.minY },
  { x: box.maxX, y: box.minY },
  { x: box.maxX, y: box.maxY },
  { x: box.minX, y: box.maxY },
]

const region = (shell: readonly Point2[]): Region => ({
  shell: shell.map((p) => ({ x: p.x, y: p.y })),
  holes: [],
  areaMm2: polygonAreaMm2(shell),
})

/** `points` without a repeated closing point (outlines are implicitly closed). */
const openRing = (points: readonly Point2[]): Point2[] => {
  const out = points.map((p) => ({ x: p.x, y: p.y }))
  const first = out[0]
  const last = out.at(-1)
  if (out.length > 1 && first && last && first.x === last.x && first.y === last.y) out.pop()
  return out
}

const onGrid = (points: readonly Point2[]): Point2[] =>
  points.map((p) => ({ x: roundMarkupCoordinate(p.x), y: roundMarkupCoordinate(p.y) }))

/** Collinear within float noise of grid coordinates. */
const straight = (a: Point2, b: Point2, c: Point2): boolean =>
  Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) <= 1e-9

/**
 * `points` on the grid without repeated points and straight-through (or folded back) corners, or
 * null when that is not a simple polygon.
 */
export function gridOutline(points: readonly Point2[]): Point2[] | null {
  let out = onGrid(points)
  for (let changed = true; changed && out.length >= 3; ) {
    changed = false
    for (let i = 0; i < out.length && out.length >= 3; i++) {
      const prev = out[(i - 1 + out.length) % out.length]
      const next = out[(i + 1) % out.length]
      const same = prev.x === out[i].x && prev.y === out[i].y
      if (same || straight(prev, out[i], next)) {
        out = out.filter((_, k) => k !== i)
        changed = true
        i--
      }
    }
  }
  return out.length >= 3 && isSimplePolygon(out) ? out : null
}

const boundsOf = (points: readonly Point2[]) => ({
  minX: Math.min(...points.map((p) => p.x)),
  maxX: Math.max(...points.map((p) => p.x)),
  minY: Math.min(...points.map((p) => p.y)),
  maxY: Math.max(...points.map((p) => p.y)),
})

/** `piece` cut into pieces without holes: split by a vertical line through each hole. */
function withoutHoles(piece: Region, depth = 0): Region[] {
  if (!piece.holes.length) return [piece]
  if (depth > 16) return []
  const hole = boundsOf(piece.holes[0])
  const outer = boundsOf(piece.shell)
  const x = (hole.minX + hole.maxX) / 2
  const pad = 1
  const left = boxOutline({
    minX: outer.minX - pad,
    minY: outer.minY - pad,
    maxX: x,
    maxY: outer.maxY + pad,
  })
  const right = boxOutline({
    minX: x,
    minY: outer.minY - pad,
    maxX: outer.maxX + pad,
    maxY: outer.maxY + pad,
  })
  return [...intersectRegion(piece, left), ...intersectRegion(piece, right)].flatMap((part) =>
    withoutHoles(part, depth + 1),
  )
}

/** `outline` minus `obstacles` (see the file comment). */
export function clipOutline(
  outline: readonly Point2[],
  obstacles: readonly ClipObstacle[],
  minShare: number,
): ClipResult {
  const full = polygonAreaMm2(outline)
  const own = gridOutline(outline)
  if (!own) return { outline: null, clippedBy: [], split: false, share: 0 }
  const cutting = obstacles
    .map((obstacle) => ({ ...obstacle, outline: onGrid(obstacle.outline) }))
    .filter((obstacle) => polygonsOverlap(obstacle.outline, own))
  if (!cutting.length) return { outline: own, clippedBy: [], split: false, share: 1 }
  const raw = subtractRegions(
    [region(own)],
    cutting.map((obstacle) => region(obstacle.outline)),
  )
  const pieces = raw.flatMap((piece) => withoutHoles(piece))
  const sized = pieces
    .flatMap((piece) => {
      const shell = gridOutline(openRing(piece.shell))
      return shell && !cutting.some((obstacle) => polygonsOverlap(obstacle.outline, shell))
        ? [{ shell, area: polygonAreaMm2(shell) }]
        : []
    })
    .sort((a, b) => b.area - a.area)
  const clippedBy = cutting.map((obstacle) => obstacle.label)
  const best = sized[0]
  const share = best && full > 0 ? best.area / full : 0
  const split = raw.length > 1 || raw.some((piece) => piece.holes.length > 0)
  if (!best || share < minShare) return { outline: null, clippedBy, split, share }
  return { outline: best.shell.map((p) => ({ x: p.x, y: p.y })), clippedBy, split, share }
}

/**
 * Each of `items` in order minus `fixed` and the kept outlines of the items before it (AS7). A
 * dropped item clips nothing after it.
 */
export function clipInReadingOrder(
  items: readonly ClipInput[],
  fixed: readonly ClipObstacle[],
  minShare: number,
): ClipResult[] {
  const obstacles: ClipObstacle[] = [...fixed]
  return items.map((item) => {
    const result = clipOutline(item.outline, obstacles, minShare)
    if (result.outline) obstacles.push({ label: item.label, outline: result.outline })
    return result
  })
}
