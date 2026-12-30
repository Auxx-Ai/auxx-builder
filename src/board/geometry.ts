/**
 * Clip geometry: the affine from a source page to the board, a clip's outline and bounds on the
 * board, hit tests, and the placement edits grips make (move, turn, zoom), and a new region keeping
 * the page in place (`withRegion`). The loops of a region are in `loops.ts`. Pure; board and page
 * mm, Y up, angles counterclockwise in degrees.
 *
 * A clip shows its region as the page is displayed (the page's `/Rotate`, clockwise, applied),
 * then its own `rotationDeg` on top, scaled by `zoom`, with the centre of the region's bounds at
 * `placement.x`, `y`:
 *
 *   board = P + R(rotationDeg − pageRotationCw) · zoom · (page − c)
 */
import { type Affine2, applyAffine, invertAffine } from '../geometry/affine2'
import { regionBounds, regionContains, regionRings } from './loops'
import type { BoardBox, BoardPlacement, BoardPoint, BoardRegion } from './model'
import { BOARD_ZOOM_MAX, BOARD_ZOOM_MIN } from './model'

export { regionBounds } from './loops'

export const boxCenter = (box: BoardBox): BoardPoint => ({
  x: box.x + box.width / 2,
  y: box.y + box.height / 2,
})

const DEG = Math.PI / 180

/**
 * The affine from page mm to board mm of a clip of `region` at `placement`, on a page turned
 * `pageRotationCw` degrees clockwise (its `/Rotate`).
 */
export function pageToBoard(
  region: BoardRegion,
  placement: BoardPlacement,
  pageRotationCw = 0,
): Affine2 {
  const c = boxCenter(regionBounds(region))
  const angle = (placement.rotationDeg - pageRotationCw) * DEG
  const cos = Math.cos(angle) * placement.zoom
  const sin = Math.sin(angle) * placement.zoom
  return [
    cos,
    sin,
    -sin,
    cos,
    placement.x - (cos * c.x - sin * c.y),
    placement.y - (sin * c.x + cos * c.y),
  ]
}

export const boardToPage = (
  region: BoardRegion,
  placement: BoardPlacement,
  pageRotationCw = 0,
): Affine2 => invertAffine(pageToBoard(region, placement, pageRotationCw))

/**
 * Every point of the clip's outline on the board (its region's loops, arcs flattened, through
 * `pageToBoard`), one list: for bounds. Draw or hit-test the loops with `clipOutlines`.
 */
export function clipOutline(
  region: BoardRegion,
  placement: BoardPlacement,
  pageRotationCw = 0,
): BoardPoint[] {
  return clipOutlines(region, placement, pageRotationCw).flat()
}

/** The clip's loops on the board, each a closed ring (arcs flattened), even-odd. */
export function clipOutlines(
  region: BoardRegion,
  placement: BoardPlacement,
  pageRotationCw = 0,
): BoardPoint[][] {
  const m = pageToBoard(region, placement, pageRotationCw)
  return regionRings(region).map((ring) => ring.map((p) => applyAffine(m, p)))
}

/**
 * The clip's own frame on the board, for grips: its region's bounds as displayed (turned by the
 * page rotation, scaled by zoom), centred on the placement, turned by `rotationDeg`. `width` and
 * `height` are board mm.
 */
export function clipFrame(
  region: BoardRegion,
  placement: BoardPlacement,
  pageRotationCw = 0,
): { center: BoardPoint; width: number; height: number; rotationDeg: number } {
  const bounds = regionBounds(region)
  const quarter = ((Math.round(pageRotationCw / 90) % 2) + 2) % 2 === 1
  return {
    center: { x: placement.x, y: placement.y },
    width: (quarter ? bounds.height : bounds.width) * placement.zoom,
    height: (quarter ? bounds.width : bounds.height) * placement.zoom,
    rotationDeg: placement.rotationDeg,
  }
}

/** Whether board point `p` lies on the clip (inside its region as placed; not in a hole). */
export function clipContains(
  region: BoardRegion,
  placement: BoardPlacement,
  p: BoardPoint,
  pageRotationCw = 0,
): boolean {
  return regionContains(region, applyAffine(boardToPage(region, placement, pageRotationCw), p))
}

/**
 * DB24: `clip` showing `region` instead, with its placement recomputed so the page stays where it
 * is on the board (`pageToBoard` unchanged): `x`, `y` move to where the centre of the new region's
 * bounds lands now; turn and zoom stay. Only what is revealed or hidden changes. A new clip; the
 * input is not changed. `pageRotationCw` is the page's `/Rotate`.
 */
export function withRegion<
  C extends { source: { region: BoardRegion }; placement: BoardPlacement },
>(clip: C, region: BoardRegion, pageRotationCw = 0): C {
  const now = pageToBoard(clip.source.region, clip.placement, pageRotationCw)
  const anchor = applyAffine(now, boxCenter(regionBounds(region)))
  return {
    ...clip,
    source: { ...clip.source, region: structuredClone(region) },
    placement: { ...clip.placement, x: anchor.x, y: anchor.y },
  }
}

/** Placement edits: a clip moved by `delta`. */
export const movedPlacement = (placement: BoardPlacement, delta: BoardPoint): BoardPlacement => ({
  ...placement,
  x: placement.x + delta.x,
  y: placement.y + delta.y,
})

/** An angle in degrees in [0, 360), rounded to 1e-9 so turning back lands on 0. */
export function normalizedDegrees(deg: number): number {
  const value = ((deg % 360) + 360) % 360
  const rounded = Math.round(value * 1e9) / 1e9
  return rounded === 360 ? 0 : rounded
}

/**
 * A clip turned about its centre so that the grip that started at `from` points at `to`
 * (degrees snapped to `snapDeg` when given).
 */
export function rotatedPlacement(
  placement: BoardPlacement,
  from: BoardPoint,
  to: BoardPoint,
  snapDeg?: number,
): BoardPlacement {
  const start = Math.atan2(from.y - placement.y, from.x - placement.x)
  const end = Math.atan2(to.y - placement.y, to.x - placement.x)
  let deg = placement.rotationDeg + (end - start) / DEG
  if (snapDeg) deg = Math.round(deg / snapDeg) * snapDeg
  return { ...placement, rotationDeg: normalizedDegrees(deg) }
}

export const clampZoom = (zoom: number) => Math.min(BOARD_ZOOM_MAX, Math.max(BOARD_ZOOM_MIN, zoom))

/**
 * A clip zoomed about `anchor` (the corner opposite the grip, board mm) so that the grip that
 * started at `from` follows `to` along the diagonal; the anchor stays where it is.
 */
export function zoomedPlacement(
  placement: BoardPlacement,
  anchor: BoardPoint,
  from: BoardPoint,
  to: BoardPoint,
): BoardPlacement {
  const before = Math.hypot(from.x - anchor.x, from.y - anchor.y)
  if (before <= 0) return placement
  const dx = from.x - anchor.x
  const dy = from.y - anchor.y
  // The pointer's distance along the diagonal, so a sideways drag does not zoom.
  const along = ((to.x - anchor.x) * dx + (to.y - anchor.y) * dy) / before
  const zoom = clampZoom((placement.zoom * Math.max(along, 1e-6)) / before)
  const factor = zoom / placement.zoom
  return {
    ...placement,
    zoom,
    x: anchor.x + (placement.x - anchor.x) * factor,
    y: anchor.y + (placement.y - anchor.y) * factor,
  }
}

/** The corners of a turned frame, counterclockwise from its lower left. */
export function frameCorners(frame: {
  center: BoardPoint
  width: number
  height: number
  rotationDeg: number
}): BoardPoint[] {
  const angle = frame.rotationDeg * DEG
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const hw = frame.width / 2
  const hh = frame.height / 2
  return [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ].map(([x, y]) => ({
    x: frame.center.x + cos * x - sin * y,
    y: frame.center.y + sin * x + cos * y,
  }))
}

/** A region with the title block box left out (DB3): the page box minus nothing it cannot cut. */
export function pageRegionWithoutTitleBlock(
  page: { widthMm: number; heightMm: number },
  titleBlock: BoardBox | null,
): BoardRegion {
  const full: BoardBox = { x: 0, y: 0, width: page.widthMm, height: page.heightMm }
  if (!titleBlock) return { kind: 'box', box: full }
  // A title block along an edge: the page box cut back to its inner side (the larger rest).
  const right = titleBlock.x
  const left = titleBlock.x + titleBlock.width
  const top = titleBlock.y
  const bottom = titleBlock.y + titleBlock.height
  const options: BoardBox[] = []
  if (right > 0) options.push({ x: 0, y: 0, width: right, height: page.heightMm })
  if (left < page.widthMm)
    options.push({ x: left, y: 0, width: page.widthMm - left, height: page.heightMm })
  if (top > 0) options.push({ x: 0, y: 0, width: page.widthMm, height: top })
  if (bottom < page.heightMm)
    options.push({ x: 0, y: bottom, width: page.widthMm, height: page.heightMm - bottom })
  const best = options.sort((a, b) => b.width * b.height - a.width * a.height)[0]
  return { kind: 'box', box: best && best.width > 0 && best.height > 0 ? best : full }
}
