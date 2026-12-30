/**
 * Connector geometry: where a connector's ends lie on the board as its items are placed now, its
 * route (straight or orthogonal through its bends), its label, hits, and the chain of items a
 * hovered or selected item belongs to. Pure; board mm, Y up.
 *
 * - **Items' frames.** An end is resolved through its item's frame (`ItemFrame`): the affine from
 *   the item's own coordinates to the board and its outline. A clip's own coordinates are its
 *   page's mm (`pageToBoard`), so an anchor on a page follows the clip when it is moved, turned or
 *   zoomed. Strips, markups and frames have their own mm about their centre (unzoomed for a
 *   strip): `DB-5` and `DB-7` draw them; their frames are here so connectors to them resolve.
 * - **Source end** (`BoardSourceAnchor`): a callout's or a point's page point; an edge meets the
 *   line at the point of the edge nearest to the next point of the route.
 * - **Target end** (`BoardTargetAnchor`): `side` meets the target's outline at its point nearest to
 *   the previous point of the route (the last bend, else the source); `point` is a point of the
 *   item's own coordinates.
 * - **Routing.** `straight` joins the ends through the bends; `orthogonal` joins each pair of
 *   points with an elbow, the last leg square to the side it meets.
 */
import type { BoardDocument } from './document'
import { type Affine2, applyAffine } from '../geometry/affine2'
import { boundsOf, pointInPolygon, projectPointOnSegment } from '../geometry/vec2'
import { boxCenter, frameCorners, pageToBoard } from './geometry'
import { regionOuterRings } from './loops'
import type {
  BoardClip,
  BoardConnector,
  BoardItem,
  BoardMarkup,
  BoardPlacement,
  BoardPoint,
  BoardRouting,
  BoardSourceAnchor,
  BoardTargetAnchor,
} from './model'

const DEG = Math.PI / 180

/** An item as placed now: its own coordinates to the board, its outline and centre (board mm). */
export interface ItemFrame {
  toBoard: Affine2
  outline: BoardPoint[]
  center: BoardPoint
}

/** The frame of an item by id, as drawn now; null when the item is gone or cannot be placed. */
export type FrameOf = (itemId: string) => ItemFrame | null

/** A clip's frame at `placement` on a page turned `pageRotationCw` (its `/Rotate`). */
export function clipItemFrame(
  clip: BoardClip,
  placement: BoardPlacement = clip.placement,
  pageRotationCw = 0,
): ItemFrame {
  const toBoard = pageToBoard(clip.source.region, placement, pageRotationCw)
  // A clip of several pieces (DB22) is met at its largest outer loop.
  const ring = regionOuterRings(clip.source.region)[0] ?? []
  return {
    toBoard,
    outline: ring.map((p) => applyAffine(toBoard, p)),
    center: { x: placement.x, y: placement.y },
  }
}

/** A turned, scaled frame about `center` (own mm about the centre). */
function centredFrame(
  center: BoardPoint,
  width: number,
  height: number,
  rotationDeg: number,
  scale = 1,
): ItemFrame {
  const cos = Math.cos(rotationDeg * DEG) * scale
  const sin = Math.sin(rotationDeg * DEG) * scale
  return {
    toBoard: [cos, sin, -sin, cos, center.x, center.y],
    outline: frameCorners({
      center,
      width: width * scale,
      height: height * scale,
      rotationDeg,
    }),
    center: { ...center },
  }
}

/** The length of a chain of points (closed: back to the first). */
export function chainLength(chain: readonly BoardPoint[], closed = false): number {
  let length = 0
  for (let i = 1; i < chain.length; i++)
    length += Math.hypot(chain[i].x - chain[i - 1].x, chain[i].y - chain[i - 1].y)
  if (closed && chain.length > 2)
    length += Math.hypot(
      chain[0].x - chain[chain.length - 1].x,
      chain[0].y - chain[chain.length - 1].y,
    )
  return length
}

const isPoint = (value: unknown): value is BoardPoint =>
  typeof value === 'object' &&
  value !== null &&
  Number.isFinite((value as BoardPoint).x) &&
  Number.isFinite((value as BoardPoint).y)
const pointsOf = (value: unknown): BoardPoint[] =>
  Array.isArray(value) ? value.filter(isPoint) : []

/**
 * The box a board markup's frame is made from (BA1): a box kind's turned box (text box, callout,
 * rectangle, ellipse), else the bounds of its points (line and arrow ends, polyline, polygon and
 * cloud vertices, pen strokes), unturned. A text box or callout with leaders takes the unturned
 * bounds of its box's corners, its knees and its tips, so a connector to a callout ends on what it
 * draws, leader included. The markup's geometry is read by its shape, as `src/board` may not import
 * the PDF's markup geometry; null when it has no points.
 */
export function markupFrameBox(
  markup: BoardMarkup,
): { center: BoardPoint; width: number; height: number; rotationDeg: number } | null {
  const g = markup.geometry
  const box = g.box as
    | { center?: unknown; widthMm?: unknown; heightMm?: unknown; rotationDeg?: unknown }
    | undefined
  if (box && isPoint(box.center) && typeof box.widthMm === 'number') {
    const frame = {
      center: { x: box.center.x, y: box.center.y },
      width: box.widthMm,
      height: Number(box.heightMm) || 0,
      rotationDeg: Number(box.rotationDeg) || 0,
    }
    const leaders = Array.isArray(g.leaders) ? g.leaders : []
    const leaderPoints = leaders.flatMap((leader: unknown) => {
      const branch = leader as { knee?: unknown; tips?: unknown } | null
      return branch
        ? [...(isPoint(branch.knee) ? [branch.knee] : []), ...pointsOf(branch.tips)]
        : []
    })
    if (!leaderPoints.length) return frame
    const bounds = boundsOf([...frameCorners(frame), ...leaderPoints])
    return { center: boxCenter(bounds), width: bounds.width, height: bounds.height, rotationDeg: 0 }
  }
  const points = [
    ...(isPoint(g.start) ? [g.start] : []),
    ...(isPoint(g.end) ? [g.end] : []),
    ...pointsOf(g.points),
    ...(Array.isArray(g.strokes) ? g.strokes.flatMap(pointsOf) : []),
  ]
  if (!points.length) return null
  const bounds = boundsOf(points)
  return { center: boxCenter(bounds), width: bounds.width, height: bounds.height, rotationDeg: 0 }
}

/**
 * The frame of any item but a connector, as saved (a clip's page rotation given): clips by their
 * page, strips by their unrolled band, markups by their box or their points' bounds
 * (`markupFrameBox`), frames by their paper.
 */
export function boardItemFrame(item: BoardItem, pageRotationCw = 0): ItemFrame | null {
  switch (item.kind) {
    case 'clip':
      return clipItemFrame(item, item.placement, pageRotationCw)
    case 'strip':
      return centredFrame(
        item.placement,
        chainLength(item.chain, item.closed),
        item.heightMm / item.placement.zoom,
        item.placement.rotationDeg,
        item.placement.zoom,
      )
    case 'markup': {
      const frame = markupFrameBox(item.markup)
      return frame && centredFrame(frame.center, frame.width, frame.height, frame.rotationDeg)
    }
    case 'frame':
      return centredFrame(
        item.placement,
        item.paper.widthMm / item.scale,
        item.paper.heightMm / item.scale,
        item.placement.rotationDeg,
      )
    default:
      return null
  }
}

// Points and segments ---------------------------------------------------------------------------

/** The point of a closed outline nearest to `p`, and the index of the side it lies on. */
export function nearestOnOutline(
  outline: readonly BoardPoint[],
  p: BoardPoint,
): { point: BoardPoint; side: number } {
  let best = { point: outline[0] ? { ...outline[0] } : { ...p }, side: 0 }
  let bestDistance = Infinity
  for (let i = 0; i < outline.length; i++) {
    const { point: q, distance } = projectPointOnSegment(
      p,
      outline[i],
      outline[(i + 1) % outline.length],
    )
    if (distance < bestDistance - 1e-9) {
      bestDistance = distance
      best = { point: q, side: i }
    }
  }
  return best
}

// Routing ---------------------------------------------------------------------------------------

/** Which way the last leg of an orthogonal route runs: along X, along Y, or either. */
export type LegAxis = 'x' | 'y' | null

/** Consecutive equal points and points in line with their neighbours removed. */
function simplified(points: readonly BoardPoint[]): BoardPoint[] {
  const out: BoardPoint[] = []
  for (const p of points) {
    const last = out[out.length - 1]
    if (last && Math.abs(last.x - p.x) < 1e-9 && Math.abs(last.y - p.y) < 1e-9) continue
    const before = out[out.length - 2]
    if (
      before &&
      last &&
      Math.abs((last.x - before.x) * (p.y - before.y) - (last.y - before.y) * (p.x - before.x)) <
        1e-9 &&
      (last.x - before.x) * (p.x - last.x) + (last.y - before.y) * (p.y - last.y) >= 0
    )
      out[out.length - 1] = { ...p }
    else out.push({ ...p })
  }
  return out
}

/**
 * The route through `start`, the bends and `end`: straight, or orthogonal with an elbow between
 * each pair of points (the longer leg first; the last leg along `lastAxis` when given).
 */
export function routeConnector(
  start: BoardPoint,
  bends: readonly BoardPoint[],
  end: BoardPoint,
  routing: BoardRouting,
  lastAxis: LegAxis = null,
): BoardPoint[] {
  const waypoints = [start, ...bends, end]
  if (routing === 'straight') return waypoints.map((p) => ({ ...p }))
  const out: BoardPoint[] = [{ ...start }]
  for (let i = 1; i < waypoints.length; i++) {
    const a = waypoints[i - 1]
    const b = waypoints[i]
    const last = i === waypoints.length - 1
    const xFirst = last && lastAxis ? lastAxis === 'y' : Math.abs(b.x - a.x) >= Math.abs(b.y - a.y)
    out.push(xFirst ? { x: b.x, y: a.y } : { x: a.x, y: b.y }, { ...b })
  }
  return simplified(out)
}

// Ends ------------------------------------------------------------------------------------------

/** The label a connector shows at its target end: its own, else its callout's reference. */
export function connectorLabel(connector: BoardConnector): string | undefined {
  const own = connector.label?.trim()
  if (own) return own
  return connector.from.kind === 'callout' ? connector.from.reference || undefined : undefined
}

/** The board point an anchor's page point lands on; an edge's ends both. */
function sourceOnBoard(
  anchor: BoardSourceAnchor,
  frame: ItemFrame,
): { point: BoardPoint } | { edge: [BoardPoint, BoardPoint] } {
  if (anchor.kind === 'edge')
    return {
      edge: [applyAffine(frame.toBoard, anchor.start), applyAffine(frame.toBoard, anchor.end)],
    }
  return { point: applyAffine(frame.toBoard, anchor.point) }
}

function targetOnBoard(
  anchor: BoardTargetAnchor,
  frame: ItemFrame,
  from: BoardPoint,
): { point: BoardPoint; axis: LegAxis } {
  if (anchor.kind === 'point')
    return { point: applyAffine(frame.toBoard, anchor.point), axis: null }
  const { point, side } = nearestOnOutline(frame.outline, from)
  const a = frame.outline[side]
  const b = frame.outline[(side + 1) % frame.outline.length]
  // The last leg runs square to the side it meets (a side along Y takes a leg along X).
  const axis: LegAxis = !a || !b ? null : Math.abs(b.x - a.x) < Math.abs(b.y - a.y) ? 'x' : 'y'
  return { point, axis }
}

/** A connector as drawn now. */
export interface ResolvedConnector {
  id: string
  /** The route, from the source end to the target end (at least two points). */
  points: BoardPoint[]
  start: BoardPoint
  end: BoardPoint
  /** An edge source's two ends on the board (drawn over the clip). */
  edge?: [BoardPoint, BoardPoint]
  label?: string
}

/**
 * Where `connector` runs with its items placed as `frameOf` gives them; null when an end's item
 * cannot be placed. `bends` overrides the saved bends (a bend being dragged).
 */
export function resolveConnector(
  connector: BoardConnector,
  frameOf: FrameOf,
  bends: readonly BoardPoint[] = connector.bends,
): ResolvedConnector | null {
  const fromFrame = frameOf(connector.from.itemId)
  const toFrame = frameOf(connector.to.itemId)
  if (!fromFrame || !toFrame) return null
  const source = sourceOnBoard(connector.from, fromFrame)
  // The source as the target sees it: the first bend, else the source point (an edge's middle).
  const sourceGuess =
    'point' in source
      ? source.point
      : {
          x: (source.edge[0].x + source.edge[1].x) / 2,
          y: (source.edge[0].y + source.edge[1].y) / 2,
        }
  const target = targetOnBoard(connector.to, toFrame, bends[bends.length - 1] ?? sourceGuess)
  const start =
    'point' in source
      ? source.point
      : projectPointOnSegment(bends[0] ?? target.point, source.edge[0], source.edge[1]).point
  const points = routeConnector(start, bends, target.point, connector.routing, target.axis)
  if (points.length < 2) points.push({ ...points[0] })
  const label = connectorLabel(connector)
  return {
    id: connector.id,
    points,
    start,
    end: target.point,
    ...('edge' in source ? { edge: source.edge } : {}),
    ...(label ? { label } : {}),
  }
}

// Editing bends ---------------------------------------------------------------------------------

/** `bends` with `point` inserted at `index`. */
export const withBend = (
  bends: readonly BoardPoint[],
  index: number,
  point: BoardPoint,
): BoardPoint[] => [...bends.slice(0, index), { ...point }, ...bends.slice(index)]

/** The middle of each leg between waypoints (where a new bend is pulled out). */
export function legMiddles(
  start: BoardPoint,
  bends: readonly BoardPoint[],
  end: BoardPoint,
): { index: number; point: BoardPoint }[] {
  const waypoints = [start, ...bends, end]
  const out: { index: number; point: BoardPoint }[] = []
  for (let i = 1; i < waypoints.length; i++)
    out.push({
      index: i - 1,
      point: {
        x: (waypoints[i - 1].x + waypoints[i].x) / 2,
        y: (waypoints[i - 1].y + waypoints[i].y) / 2,
      },
    })
  return out
}

// Chains (DB10) ---------------------------------------------------------------------------------

/**
 * The chain of `ids` (DB10): the items themselves, their parents (items with a connector to them,
 * and their parents) and their children (items they connect to, and theirs), with the connectors
 * between them. A connector in `ids` brings its source's parents and its target's children.
 * Empty when `ids` is empty.
 */
export function connectorChain(items: readonly BoardItem[], ids: readonly string[]): Set<string> {
  const connectors = items.filter((item): item is BoardConnector => item.kind === 'connector')
  const chain = new Set<string>()
  const up: string[] = []
  const down: string[] = []
  const byId = new Map(items.map((item) => [item.id, item]))
  for (const id of ids) {
    const item = byId.get(id)
    if (!item) continue
    chain.add(id)
    if (item.kind === 'connector') {
      chain.add(item.from.itemId)
      chain.add(item.to.itemId)
      up.push(item.from.itemId)
      down.push(item.to.itemId)
    } else {
      up.push(id)
      down.push(id)
    }
  }
  const walk = (queue: string[], forward: boolean) => {
    const seen = new Set<string>()
    while (queue.length) {
      const id = queue.shift()!
      if (seen.has(id)) continue
      seen.add(id)
      for (const connector of connectors) {
        const [near, far] = forward
          ? [connector.from.itemId, connector.to.itemId]
          : [connector.to.itemId, connector.from.itemId]
        if (near !== id) continue
        chain.add(connector.id)
        chain.add(far)
        queue.push(far)
      }
    }
  }
  walk(up, false)
  walk(down, true)
  return chain
}

/** Whether a chain highlight applies: the chain holds a connector (else nothing is dimmed). */
export function chainHasConnector(
  board: Pick<BoardDocument, 'items'>,
  chain: Set<string>,
): boolean {
  return board.items.some((item) => item.kind === 'connector' && chain.has(item.id))
}

// Making connectors -----------------------------------------------------------------------------

/** A callout of a clip's page as the Connector tool snaps to it: its hotspot, page mm. */
export interface BoardCalloutSpot {
  id: string
  reference: string
  center: BoardPoint
  widthMm: number
  heightMm: number
  rotationDeg: number
}

/** The hotspot's corners, page mm. */
export function calloutSpotCorners(spot: BoardCalloutSpot): BoardPoint[] {
  return frameCorners({
    center: spot.center,
    width: spot.widthMm,
    height: spot.heightMm,
    rotationDeg: spot.rotationDeg,
  })
}

/**
 * The callout of `spots` at page point `p` (inside its hotspot, or within `toleranceMm` of it),
 * the nearest first; null when none is.
 */
export function calloutSpotAt(
  spots: readonly BoardCalloutSpot[],
  p: BoardPoint,
  toleranceMm: number,
): BoardCalloutSpot | null {
  let best: BoardCalloutSpot | null = null
  let bestDistance = Infinity
  for (const spot of spots) {
    const corners = calloutSpotCorners(spot)
    const distance = pointInPolygon(p, corners) ? 0 : nearestDistance(corners, p)
    if (distance <= toleranceMm && distance < bestDistance) {
      best = spot
      bestDistance = distance
    }
  }
  return best
}

const nearestDistance = (outline: readonly BoardPoint[], p: BoardPoint) => {
  const { point } = nearestOnOutline(outline, p)
  return Math.hypot(point.x - p.x, point.y - p.y)
}

/** A source anchor at page point `p` of item `itemId`: its callout there, else the point. */
export function sourceAnchorAt(
  itemId: string,
  p: BoardPoint,
  spots: readonly BoardCalloutSpot[],
  toleranceMm: number,
): BoardSourceAnchor {
  const spot = calloutSpotAt(spots, p, toleranceMm)
  return spot
    ? {
        kind: 'callout',
        itemId,
        calloutId: spot.id,
        reference: spot.reference,
        point: { ...spot.center },
      }
    : { kind: 'point', itemId, point: { ...p } }
}

/** A new connector with no bends, orthogonal, in the board's style (no own style). */
export function newConnector(
  from: BoardSourceAnchor,
  to: BoardTargetAnchor,
  options: { id?: string; automatic?: boolean; label?: string } = {},
): BoardConnector {
  return {
    kind: 'connector',
    id: options.id ?? crypto.randomUUID(),
    from: structuredClone(from),
    to: structuredClone(to),
    routing: 'orthogonal',
    bends: [],
    ...(options.label?.trim() ? { label: options.label.trim() } : {}),
    ...(options.automatic ? { automatic: true as const } : {}),
  }
}
