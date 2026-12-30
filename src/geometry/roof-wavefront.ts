/**
 * The roof over an outline with inside corners, as convex plan cells that each lie on the plane of
 * one edge. Pure; millimeters, X/Y plan, Z up.
 *
 * Method. The level line of the roof starts on the eaves and rises. Every sloped edge's piece of it
 * moves inward at the rate its pitch gives, and an edge without a slope stands still. Between two
 * events the corners run on straight lines: hips at outside corners, valleys at inside corners. An
 * event is the height where a piece shrinks to nothing or an inside corner reaches another piece.
 * Everything within `SNAP_MM` of happening there happens at once, since right-angled buildings
 * close several corners at the same height: coincident corners become one node, pieces are split at
 * nodes on them, pieces running back on each other cancel (a ridge), and what is left is traced
 * into loops. Each loop then goes on by itself. A piece leaves one cell per stretch between two
 * changes of its corners, so the cells share every corner and every point on a side by
 * construction. At a roof's break the level line changes speed: each side goes on with its slope
 * above.
 *
 * The caller checks the cells (`slab-inside-corners.ts`); this module refuses only what it cannot
 * start or finish.
 */
import { ringPerimeter } from './slab-plan-polygons'
import {
  add,
  addScaled,
  classifySegments,
  cross,
  distance,
  dot,
  length,
  locatePointInPolygon,
  perpendicular,
  samePoint,
  scale,
  signedArea,
  sub,
  unit,
  type Point2,
} from './vec2'

/** An edge of the outline the roof covers, overhang included, with the roof's outline on its line. */
export interface WavefrontEdge {
  a: Point2
  b: Point2
  /** The edge of the drawn outline, for messages; -1 for the step between two overhangs. */
  edge: number
  /** A slope: the caller's plane, its height along the edge and its rise per plan millimeter. */
  slope?: { plane: number; eaveMm: number; rise: number }
  /**
   * From the height `breakMm` on the edge rises at this slope instead, on this plane; without `slope`
   * it stands still up to there. The two planes meet at that height.
   */
  above?: { plane: number; breakMm: number; rise: number }
}

/** A cell, counterclockwise, with the caller's plane it lies on; null on the flat strip. */
export interface WavefrontCell {
  plane: number | null
  polygon: Point2[]
}

/** Why an outline gives no roof, with the drawn edge at fault. */
export interface WavefrontProblem {
  /**
   * 'vanishes' and 'crosses': brought to one height (ICR3) the edge has no length left, or meets
   * another one; 'covered': another edge's slope covers it; 'unresolved': no surface was found.
   */
  reason: 'vanishes' | 'crosses' | 'covered' | 'unresolved'
  edge: number
  /** Loop index when the edge at fault belongs to a hole loop (1-based); absent for the outer loop. */
  loop?: number
}

/**
 * What lies closer than this at an event is in one place, in millimeters. Far above rounding (the
 * work is done near the origin) and far below what a drawn outline is off square: a building turned
 * and rounded closes its corners one after another, and each has to be followed. A wider snap would
 * move corners that run along an almost level ridge by meters.
 */
const SNAP_MM = 1e-8
/** Events closer together in height are one. */
const SAME_MM = 1e-11
/** Eaves closer together in height are level. */
const LEVEL_MM = 1e-6
/** Two directions with a smaller sine are parallel. */
const PARALLEL = 1e-12

/** The line a piece runs on; it moves by `speed` along `inward` per millimeter of height. */
interface Line {
  edge: number
  plane: number | null
  direction: Point2
  inward: Point2
  speed: number
  /** What the line goes on as at height `breakMm`. */
  above?: { line: Line; breakMm: number }
}

/** A corner of the level line. */
interface Corner {
  from: Point2
  fromMm: number
  velocity: Point2
  /** An inside corner, which can run into another piece. */
  reflex: boolean
  /** Where a cell on either side ends, from `from` inward: both sides take these points in. */
  path: Point2[]
}

interface Piece {
  line: Line
  /** The cell's lower side, along the line's direction. */
  base: Point2[]
  start: Corner
  end: Corner
  /** Where in the corners' paths the cell starts. */
  startAt: number
  endAt: number
}

/**
 * One CCW outer loop and any CW hole loops contained inside it; in each loop
 * `pieces[i].end === pieces[(i + 1) % n].start`.
 */
interface RegionFront {
  loops: Piece[][]
  mm: number
}

/** A traced side: the old piece it lies on (absent in the first front) and its nodes. */
interface Side {
  line: Line
  old: Piece | null
  points: Point2[]
}

const cornerAt = (corner: Corner, mm: number): Point2 =>
  addScaled(corner.from, corner.velocity, mm - corner.fromMm)

function makeCorner(before: Line, after: Line, at: Point2, mm: number): Corner {
  // Lines side by side the same way are one piece by now; the other way round they close a strip,
  // whose end runs to the far side at once.
  const turning = cross(before.inward, after.inward),
    det = Math.abs(turning) < PARALLEL ? PARALLEL : turning
  // Built on the first line, so that on an almost level ridge, where the corner runs thousands of
  // times faster than its lines, rounding moves it along the ridge and not off it.
  const along = (before.speed * dot(before.inward, after.inward) - after.speed) / det
  return {
    from: at,
    fromMm: mm,
    velocity: add(scale(before.inward, before.speed), scale(before.direction, along)),
    reflex: det < 0,
    path: [at],
  }
}

/**
 * Pieces of one loop from traced sides. Neighbors on one line become one piece: the faster one
 * carries on, as the lower of two planes does (an edge without a slope beside an eave is swept
 * over). `kept` names the corners that go on unchanged.
 */
function makePieces(
  sides: readonly Side[],
  mm: number,
  kept: (before: Side, after: Side) => Corner | null,
): Piece[] | null {
  let runs = sides.map((side) => ({ ...side, points: [...side.points] }))
  for (let index = 0; runs.length > 1 && index < runs.length; ) {
    const run = runs[index],
      next = runs[(index + 1) % runs.length]
    const sameWay =
      Math.abs(cross(run.line.direction, next.line.direction)) < PARALLEL &&
      dot(run.line.direction, next.line.direction) > 0
    if (!sameWay) {
      index += 1
      continue
    }
    const nextWins =
      Math.abs(next.line.speed - run.line.speed) > 1e-9
        ? next.line.speed > run.line.speed
        : next.line.edge >= 0 && next.line.edge < run.line.edge
    const merged = {
      line: nextWins ? next.line : run.line,
      old: null,
      points: [...run.points, ...next.points.slice(1)],
    }
    const rest = runs.filter((other) => other !== run && other !== next)
    // The merged run takes the first one's place; a pair over the list's end starts it.
    runs =
      index + 1 < runs.length
        ? [...rest.slice(0, index), merged, ...rest.slice(index)]
        : [merged, ...rest]
    if (index >= runs.length) index = 0
  }
  if (runs.length < 3) return null
  const corners: Corner[] = []
  for (let index = 0; index < runs.length; index += 1) {
    const before = runs[(index + runs.length - 1) % runs.length],
      after = runs[index]
    corners.push(kept(before, after) ?? makeCorner(before.line, after.line, after.points[0], mm))
  }
  return runs.map((run, index): Piece => {
    const start = corners[index],
      end = corners[(index + 1) % runs.length]
    if (run.old && run.old.start === start && run.old.end === end) return run.old
    return {
      line: run.line,
      base: run.points,
      start,
      end,
      startAt: start.path.length - 1,
      endAt: end.path.length - 1,
    }
  })
}

/** Flat view of a region front's pieces with per-loop adjacency indices. */
function flattenFront(front: RegionFront): {
  pieces: Piece[]
  loopOf: number[]
  nextOf: number[]
  prevOf: number[]
} {
  const pieces: Piece[] = [],
    loopOf: number[] = [],
    nextOf: number[] = [],
    prevOf: number[] = []
  front.loops.forEach((loop, loopIndex) => {
    const base = pieces.length,
      n = loop.length
    for (let i = 0; i < n; i += 1) {
      pieces.push(loop[i])
      loopOf.push(loopIndex)
      nextOf.push(base + ((i + 1) % n))
      prevOf.push(base + ((i + n - 1) % n))
    }
  })
  return { pieces, loopOf, nextOf, prevOf }
}

/** What happens to a front next: pieces that vanish and corners that reach another piece. */
interface FrontEvent {
  mm: number
  /** Indices of pieces whose two corners meet. */
  vanish: number[]
  /** `[corner, piece]`: the corner starting piece `corner` lies on piece `piece`. */
  hits: [number, number][]
}

function nextEvent(front: RegionFront): FrontEvent {
  const { mm } = front
  const { pieces, loopOf, nextOf } = flattenFront(front)
  const found: { at: number; piece: number; corner?: number }[] = []
  let next = Infinity
  const take = (at: number, piece: number, corner?: number) => {
    if (at > next + SAME_MM) return
    next = Math.min(next, at)
    found.push({ at, piece, corner })
  }
  const positions = pieces.map((piece) => cornerAt(piece.start, mm))
  const count = pieces.length
  for (let index = 0; index < count; index += 1) {
    const { line, start, end } = pieces[index]
    const growth = dot(sub(end.velocity, start.velocity), line.direction)
    if (growth > -1e-12) continue
    const len = dot(sub(positions[nextOf[index]], positions[index]), line.direction)
    take(mm + Math.max(0, len) / -growth, index)
  }
  for (let index = 0; index < count; index += 1) {
    const corner = pieces[index].start
    for (let other = 0; other < count; other += 1) {
      const sameLoop = loopOf[other] === loopOf[index]
      if (sameLoop) {
        if (!corner.reflex) continue
        if (other === index || nextOf[other] === index) continue
      }
      const { line, start, end } = pieces[other]
      const closing = line.speed - dot(corner.velocity, line.inward)
      if (closing < 1e-12) continue
      const away = dot(sub(positions[index], positions[other]), line.inward)
      if (away < -SNAP_MM) continue
      const at = mm + Math.max(0, away) / closing
      if (at > next + SAME_MM) continue
      const along = (p: Point2) => dot(sub(p, cornerAt(start, at)), line.direction)
      const station = along(cornerAt(corner, at))
      // A corner on an almost level ridge runs fast: its place is as uncertain as the height.
      const reach =
        SNAP_MM +
        SAME_MM * (length(start.velocity) + length(end.velocity) + length(corner.velocity))
      if (station >= -reach && station <= along(cornerAt(end, at)) + reach) take(at, other, index)
    }
  }
  const now = found.filter(({ at }) => at <= next + SAME_MM)
  return {
    mm: next,
    vanish: now.flatMap(({ piece, corner }) => (corner === undefined ? [piece] : [])),
    hits: now.flatMap(({ piece, corner }): [number, number][] =>
      corner === undefined ? [] : [[corner, piece]],
    ),
  }
}

/** The loops left of directed sides after the ones running back on each other cancel, or null. */
function traceLoops<T extends { from: number; to: number }>(
  points: readonly Point2[],
  segments: readonly T[],
): T[][] | null {
  const bySide = new Map<string, T>()
  for (const segment of segments)
    if (!bySide.delete(`${segment.to}:${segment.from}`))
      bySide.set(`${segment.from}:${segment.to}`, segment)
  const open = [...bySide.values()]
  const angle = (from: number, to: number) =>
    Math.atan2(points[to].y - points[from].y, points[to].x - points[from].x)
  const loops: T[][] = []
  while (open.length) {
    const loop = [open.shift() as T]
    for (;;) {
      const last = loop[loop.length - 1]
      // Where the front touches itself the sharpest left turn keeps the two parts apart.
      const back = angle(last.to, last.from)
      let best = -1,
        least = Infinity
      const candidates = open.flatMap((side, at) => (side.from === last.to ? [at] : []))
      if (loop[0].from === last.to) candidates.push(-1)
      if (!candidates.length) return null
      for (const at of candidates) {
        const side = at < 0 ? loop[0] : open[at]
        let opening = (back - angle(side.from, side.to)) % (2 * Math.PI)
        if (opening < 0) opening += 2 * Math.PI
        // Straight back is a strip that has just closed, not a slit in the roof.
        if (opening > 2 * Math.PI - 1e-6) opening = 0
        if (opening < least) {
          least = opening
          best = at
        }
      }
      if (best < 0) break
      loop.push(open.splice(best, 1)[0])
    }
    loops.push(loop)
  }
  return loops
}

/** Whether `outerRing` (CCW) contains `holeRing` (CW). */
function containsHole(outerRing: readonly Point2[], holeRing: readonly Point2[]): boolean {
  for (let i = 0; i < holeRing.length; i += 1) {
    const a = holeRing[i],
      b = holeRing[(i + 1) % holeRing.length]
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const loc = locatePointInPolygon(mid, outerRing)
    if (loc === 'inside') return true
    if (loc === 'outside') return false
  }
  return locatePointInPolygon(holeRing[0], outerRing) !== 'outside'
}

/**
 * Brings the front to height `mm`: the cells of the pieces that end there go to `cells`, and the
 * fronts left are returned. With `last` every piece ends, and the rest is the flat strip.
 */
/** `line` at height `mm`: what it goes on as once its break is reached. */
const lineAt = (line: Line, mm: number): Line =>
  line.above && line.above.breakMm <= mm + SAME_MM ? line.above.line : line

/** The lowest height still ahead at which a line of `front` changes speed. */
const nextBreakMm = (front: RegionFront): number =>
  Math.max(
    front.mm,
    front.loops.reduce(
      (least, loop) =>
        loop.reduce((mm, { line }) => Math.min(mm, line.above?.breakMm ?? Infinity), least),
      Infinity,
    ),
  )

function advance(
  front: RegionFront,
  { mm, vanish, hits }: FrontEvent,
  cells: WavefrontCell[],
  last: boolean,
): RegionFront[] | null {
  const { pieces, nextOf, prevOf } = flattenFront(front),
    count = pieces.length
  const at = pieces.map((piece) => cornerAt(piece.start, mm))
  // Coincident corners are one node, named and placed by its slowest corner.
  const nodeOf = pieces.map((_, index) => index)
  const join = (i: number, j: number) => {
    const p = nodeOf[i],
      q = nodeOf[j]
    if (p === q) return
    const slower = length(pieces[p].start.velocity) <= length(pieces[q].start.velocity) ? p : q
    nodeOf.forEach((node, index) => {
      if (node === p || node === q) nodeOf[index] = slower
    })
  }
  for (const piece of vanish) join(piece, nextOf[piece])
  for (let i = 0; i < count; i += 1)
    for (let j = i + 1; j < count; j += 1) if (samePoint(at[i], at[j], SNAP_MM)) join(i, j)
  const stationOn = (piece: number, node: number): number =>
    dot(
      sub(at[node], at[nodeOf[piece]]),
      unit(sub(at[nodeOf[nextOf[piece]]], at[nodeOf[piece]])) ?? pieces[piece].line.direction,
    )
  for (const [corner, piece] of hits) {
    const station = stationOn(piece, nodeOf[corner]),
      end = nextOf[piece]
    if (station <= SNAP_MM) join(corner, piece)
    else if (station >= stationOn(piece, nodeOf[end]) - SNAP_MM) join(corner, end)
  }
  const nodes = at,
    corners = nodes.map((_, node) => nodeOf.filter((other) => other === node).length)
  // Pieces, split at the nodes on them.
  const tops: number[][] = pieces.map((_, index) => {
    const u = nodeOf[index],
      v = nodeOf[nextOf[index]]
    if (u === v) return [u]
    const along = unit(sub(nodes[v], nodes[u])) as Point2,
      reach = distance(nodes[u], nodes[v])
    const hit = new Set(
      hits.flatMap(([corner, piece]) => (piece === index ? [nodeOf[corner]] : [])),
    )
    const between = nodes.flatMap((node, id) => {
      if (nodeOf[id] !== id || id === u || id === v) return []
      const station = dot(sub(node, nodes[u]), along)
      const on = hit.has(id) || Math.abs(cross(along, sub(node, nodes[u]))) <= SNAP_MM
      return on && station > 0 && station < reach ? [{ id, station }] : []
    })
    between.sort((p, q) => p.station - q.station)
    return [u, ...between.map(({ id }) => id), v]
  })
  const segments = tops.flatMap((top, piece) =>
    top.slice(1).map((to, at) => ({ from: top[at], to, piece })),
  )
  const loops = traceLoops(nodes, segments)
  if (!loops) return null

  const outerLoops: { pieces: Piece[]; ring: Point2[] }[] = [],
    holeLoops: { pieces: Piece[]; ring: Point2[] }[] = [],
    going = new Set<Piece>()
  for (const loop of loops) {
    const sides: (Side & { piece: number })[] = []
    for (const { from, to, piece } of loop) {
      const before = sides[sides.length - 1]
      if (before?.piece === piece) before.points.push(nodes[to])
      else {
        const old = pieces[piece],
          line = lineAt(old.line, mm)
        // A side that changes speed here starts a new cell.
        sides.push({
          line,
          old: line === old.line ? old : null,
          points: [nodes[from], nodes[to]],
          piece,
        })
      }
    }
    const first = sides[0],
      end = sides[sides.length - 1]
    if (sides.length > 1 && first.piece === end.piece) {
      first.points = [...end.points, ...first.points.slice(1)]
      sides.pop()
    }
    const ring = sides.flatMap((side) => side.points.slice(1))
    if (last) {
      cells.push({ plane: null, polygon: ring })
      continue
    }
    const area = signedArea(ring)
    if (area >= 0 && area <= SNAP_MM * ringPerimeter(ring)) {
      // A sliver: too narrow to go on, and level within the tolerance.
      const widest = sides.reduce((a, b) => (b.line.speed > a.line.speed ? b : a))
      if (area > 0) cells.push({ plane: widest.line.plane, polygon: ring })
      continue
    }
    const next = makePieces(sides, mm, (before, after) => {
      if (!before.old || !after.old) return null
      const index = pieces.indexOf(after.old)
      const alone =
        corners[index] === 1 &&
        pieces[prevOf[index]] === before.old &&
        after.points[0] === nodes[nodeOf[index]] &&
        tops.every((top) => !top.slice(1, -1).includes(nodeOf[index]))
      return alone ? after.old.start : null
    })
    if (!next) return null
    if (area > 0) outerLoops.push({ pieces: next, ring })
    else holeLoops.push({ pieces: next, ring })
    for (const piece of next) going.add(piece)
  }

  if (outerLoops.length === 0 && holeLoops.length > 0) return null
  const fronts: RegionFront[] = outerLoops.map((outer) => ({ loops: [outer.pieces], mm }))
  for (const hole of holeLoops) {
    const owner =
      fronts.length === 1 ? 0 : outerLoops.findIndex((outer) => containsHole(outer.ring, hole.ring))
    if (owner < 0) return null
    fronts[owner].loops.push(hole.pieces)
  }
  for (const next of fronts)
    if (!next.loops.some((loop) => loop.some((piece) => piece.line.speed > 0))) return null

  // The cells of the pieces that end here. A corner that goes on remembers where they end.
  const ending = pieces.flatMap((piece, index) => (going.has(piece) ? [] : [index]))
  const marked = new Map<Corner, { before: number; at: Point2 }>()
  const mark = (corner: Corner, at: Point2) => {
    if (marked.has(corner)) return
    marked.set(corner, { before: corner.path.length, at })
    corner.path.push(at)
  }
  for (const index of ending) {
    const piece = pieces[index]
    mark(piece.start, nodes[nodeOf[index]])
    mark(piece.end, nodes[nodeOf[nextOf[index]]])
  }
  for (const index of ending) {
    const { line, base, start, end, startAt, endAt } = pieces[index]
    if (line.plane === null) continue
    const polygon = [
      ...base,
      ...end.path.slice(endAt + 1, marked.get(end)?.before),
      ...tops[index].map((id) => nodes[id]).reverse(),
      ...start.path.slice(startAt + 1, marked.get(start)?.before).reverse(),
    ]
    cells.push({ plane: line.plane, polygon })
  }
  // New pieces beside a corner that goes on start at the height just marked.
  for (const next of fronts)
    for (const loop of next.loops)
      for (const piece of loop) {
        if (pieces.includes(piece)) continue
        piece.startAt = piece.start.path.length - 1
        piece.endAt = piece.end.path.length - 1
      }
  return fronts
}

/** The loops with every eave at one height (ICR3), as the first region front. */
function firstFront(
  rawLoops: readonly (readonly WavefrontEdge[])[],
): RegionFront | WavefrontProblem {
  const problem = (
    reason: WavefrontProblem['reason'],
    edge: number,
    loopIndex: number,
  ): WavefrontProblem => ({
    reason,
    edge,
    ...(loopIndex > 0 ? { loop: loopIndex } : {}),
  })
  const loopEdges = rawLoops.map((outline) =>
    outline.flatMap((entry) => {
      const direction = unit(sub(entry.b, entry.a), SNAP_MM)
      // A step between two overhangs is put back where one is needed.
      return direction && entry.edge >= 0
        ? [{ ...entry, direction, inward: perpendicular(direction) }]
        : []
    }),
  )
  let mm = Infinity
  for (let loopIndex = 0; loopIndex < loopEdges.length; loopIndex += 1) {
    const edges = loopEdges[loopIndex],
      count = edges.length
    const sameWay = (i: number, j: number) =>
      Math.abs(cross(edges[i].direction, edges[j].direction)) < PARALLEL &&
      dot(edges[i].direction, edges[j].direction) > 0
    for (let index = 0; index < count; index += 1) {
      const { slope, a, inward } = edges[index]
      if (!slope) continue
      mm = Math.min(mm, slope.eaveMm)
      for (const other of [(index + 1) % count, (index + count - 1) % count]) {
        if (other === index || !sameWay(index, other)) continue
        // An edge without a slope on this line may overhang more: the slope carries on over it.
        const out = dot(sub(a, edges[other].a), inward),
          beside = edges[other].slope
        if (!beside) mm = Math.min(mm, slope.eaveMm - Math.max(0, out) * slope.rise)
        else {
          const there = slope.eaveMm - out * slope.rise
          if (
            Math.abs(beside.rise - slope.rise) > 1e-9 ||
            Math.abs(there - beside.eaveMm) > SNAP_MM
          )
            return problem(
              'covered',
              edges[
                there > beside.eaveMm || (there === beside.eaveMm && slope.rise > beside.rise)
                  ? index
                  : other
              ].edge,
              loopIndex,
            )
        }
      }
    }
  }
  if (!Number.isFinite(mm)) return problem('unresolved', loopEdges[0]?.[0]?.edge ?? 0, 0)

  interface Placed {
    line: Line
    on: Point2
  }
  const allLoopSides: Side[][] = []
  const allPieces: Piece[][] = []
  for (let loopIndex = 0; loopIndex < loopEdges.length; loopIndex += 1) {
    const edges = loopEdges[loopIndex],
      count = edges.length
    if (count < 3) return problem('unresolved', edges[0]?.edge ?? 0, loopIndex)
    const placed = edges.map(
      ({ a, edge, slope, above, direction, inward }): Placed => ({
        line: {
          edge,
          plane: slope ? slope.plane : null,
          direction,
          inward,
          speed: slope ? 1 / slope.rise : 0,
          ...(above && {
            above: {
              breakMm: above.breakMm,
              line: { edge, plane: above.plane, direction, inward, speed: 1 / above.rise },
            },
          }),
        },
        on: slope ? addScaled(a, inward, (mm - slope.eaveMm) / slope.rise) : a,
      }),
    )
    // Corners: where neighboring lines meet, with a step between two lines that run side by side.
    const sides: Side[] = placed.map(({ line }) => ({ line, old: null, points: [] }))
    const steps = new Map<number, Side>()
    for (let index = 0; index < count; index += 1) {
      const next = (index + 1) % count,
        before = placed[index],
        after = placed[next]
      const det = cross(before.line.direction, after.line.direction)
      if (Math.abs(det) >= PARALLEL) {
        const t = cross(sub(after.on, before.on), after.line.direction) / det
        const corner = addScaled(before.on, before.line.direction, t)
        sides[index].points[1] = corner
        sides[next].points[0] = corner
        continue
      }
      if (dot(before.line.direction, after.line.direction) < 0)
        return problem('unresolved', before.line.edge, loopIndex)
      const onto = ({ line, on }: Placed) =>
        addScaled(on, line.direction, dot(sub(edges[index].b, on), line.direction))
      const from = onto(before),
        to = onto(after)
      sides[index].points[1] = from
      const direction = unit(sub(to, from), SNAP_MM)
      sides[next].points[0] = direction ? to : from
      if (direction)
        steps.set(index, {
          line: { edge: -1, plane: null, direction, inward: perpendicular(direction), speed: 0 },
          old: null,
          points: [from, to],
        })
    }
    for (const { line, points } of sides)
      if (dot(sub(points[1], points[0]), line.direction) <= SNAP_MM)
        return problem('vanishes', line.edge, loopIndex)
    const all = sides.flatMap((side, index) => [
      side,
      ...(steps.has(index) ? [steps.get(index)!] : []),
    ])
    for (let i = 0; i < all.length; i += 1)
      for (let j = i + 2; j < all.length; j += 1) {
        if (i === 0 && j === all.length - 1) continue
        const [a, b] = all[i].points,
          [c, d] = all[j].points
        if (classifySegments(a, b, c, d, SNAP_MM).kind !== 'disjoint')
          return problem('crosses', Math.max(all[i].line.edge, all[j].line.edge), loopIndex)
      }
    const pieces = makePieces(all, mm, () => null)
    if (!pieces) return problem('unresolved', edges[0].edge, loopIndex)
    allLoopSides.push(all)
    allPieces.push(pieces)
  }
  // Check crossings between different loops.
  for (let a = 0; a < allLoopSides.length; a += 1)
    for (let b = a + 1; b < allLoopSides.length; b += 1)
      for (const sa of allLoopSides[a])
        for (const sb of allLoopSides[b])
          if (
            classifySegments(sa.points[0], sa.points[1], sb.points[0], sb.points[1], SNAP_MM)
              .kind !== 'disjoint'
          )
            return problem('crosses', sb.line.edge >= 0 ? sb.line.edge : sa.line.edge, b)
  return { loops: allPieces, mm }
}

/**
 * The cells of the roof over `outline` (counterclockwise, or `[outer, ...holes]` with CW holes),
 * or why there is none. The cells cover the outline with every eave brought down to the lowest one,
 * so where eaves lie at different heights they reach past it (the caller cuts them back). At
 * `flatMm` the roof is cut off level. Cells that share a point share the object.
 */
export function roofWavefront(
  outline: readonly WavefrontEdge[] | readonly (readonly WavefrontEdge[])[],
  flatMm = Infinity,
): WavefrontCell[] | WavefrontProblem {
  if (!outline.length) return { reason: 'unresolved', edge: 0 }
  const rawLoops: readonly (readonly WavefrontEdge[])[] = Array.isArray(outline[0])
    ? (outline as readonly (readonly WavefrontEdge[])[])
    : [outline as readonly WavefrontEdge[]]
  if (!rawLoops[0]?.length) return { reason: 'unresolved', edge: 0 }
  const origin = rawLoops[0][0].a
  // Heights are counted from the lowest eave; eaves level within rounding are level.
  const baseMm = Math.min(
    ...rawLoops.flatMap((loop) => loop.flatMap(({ slope }) => (slope ? [slope.eaveMm] : []))),
  )
  const first = firstFront(
    rawLoops.map((loop) =>
      loop.map(({ a, b, edge, slope, above }) => {
        const eaveMm = slope && slope.eaveMm - baseMm
        return {
          a: sub(a, origin),
          b: sub(b, origin),
          edge,
          ...(above && { above: { ...above, breakMm: above.breakMm - baseMm } }),
          ...(slope && { slope: { ...slope, eaveMm: eaveMm! > LEVEL_MM ? eaveMm! : 0 } }),
        }
      }),
    ),
  )
  if (!('loops' in first)) return first
  const unresolved = (front: RegionFront): WavefrontProblem => ({
    reason: 'unresolved',
    edge: front.loops.flat().find(({ line }) => line.edge >= 0)?.line.edge ?? 0,
  })
  const totalEdges = rawLoops.reduce((sum, loop) => sum + loop.length, 0)
  const cells: WavefrontCell[] = [],
    open: RegionFront[] = [first]
  // Each event ends a piece or splits a front; far more of them means it does not settle.
  for (let left = 40 * totalEdges + 50; open.length; left -= 1) {
    const front = open.pop() as RegionFront
    if (left <= 0) return unresolved(front)
    const breakMm = nextBreakMm(front),
      found = nextEvent(front)
    const next = breakMm < found.mm - SAME_MM ? { mm: breakMm, vanish: [], hits: [] } : found,
      last = flatMm - baseMm < next.mm - SAME_MM
    const event = last ? { mm: Math.max(flatMm - baseMm, front.mm), vanish: [], hits: [] } : next
    if (!Number.isFinite(event.mm)) return unresolved(front)
    const rest = advance(front, event, cells, last || flatMm - baseMm <= event.mm)
    if (!rest) return unresolved(front)
    open.push(...rest)
  }
  const placed = new Map<Point2, Point2>()
  const place = (p: Point2): Point2 => {
    const known = placed.get(p) ?? add(p, origin)
    placed.set(p, known)
    return known
  }
  return cells.map(({ plane, polygon }) => ({ plane, polygon: polygon.map(place) }))
}
