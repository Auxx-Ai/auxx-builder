/**
 * The takeoff outputs of a floor plan beside its rooms (every output Togal has). Pure: a page read
 * for regions (`regionPage`, the input the face map uses) in, page mm and real units at each view's
 * scale out, structured-cloneable, per plan view:
 *
 * - **Wall centerline runs.** The wall bodies of `RM-3` (`PageEdges.wallBodies()`, straight), less
 *   stacks of more than `wallMaxStack` bodies sharing faces (stair treads), joined into polylines:
 *   an end reaching a crossing wall's centerline within the half thicknesses (plus slack) is moved
 *   onto it (an L corner, or a T that splits the through wall), bodies in line join across gaps up
 *   to `wallJoinShare` of their thickness, and **a door's opening is bridged**: the door's jamb line
 *   moved onto its host wall's centerline is a piece of the run, so a partition's length runs
 *   through its doors (as estimators measure a wall, the door taken off by area), with the openings'
 *   length kept apart (`openingLengthRealMm`). At a node two pieces carry one run on when they turn
 *   at most `wallStraightDeg` (a T's through wall) or the node is a corner of two, and their
 *   thicknesses agree; a run therefore has one thickness. No curved walls: wall bodies are straight.
 * - **Wall faces (wall perimeter).** Togal traces "along wall faces/edges", both sides: the runs
 *   (openings left out) drawn as bands of their thickness, corners filled, and the band mask's
 *   boundary traced (`maskRings`). Each ring is a face loop: `outer` the outside of a connected
 *   group of walls (a building's exterior face), the rest inside faces (rooms' sides). The ends of
 *   walls at openings (jamb returns) are part of the loops.
 * - **Doors.** Per door of `PageEdges.doors`: the door centerline (Togal's Doors Centerline, a line
 *   across the opening at its wall's centre, as long as the door is wide: hinge to where the leaf
 *   closes, or hinge to hinge), its area (width × `doorHeightRealMm`, 7'-0" until a door says
 *   otherwise) and counts by kind and width (to the inch).
 * - **Footprint.** `read_slab_outline` looks for the heaviest closed loop of poché and lines; on
 *   Block 6's architectural plans it returns a wall group or core (2,000 sf of A2.51's ~6,600), so
 *   the footprint comes from the face map instead, as the union of rooms and walls: the view's face
 *   map the rooms pass reads (`prepareRoomPlan`: the request's gap and neck settings, so rooms open
 *   through a storefront are cut off the outside), its closed faces outside the plan's extent or
 *   mostly in an aside (a table, the title block, notes, a legend) left out as the rooms pass
 *   leaves them out; those faces opened by `footprintOpenRealMm` (planter and curb strips drawn
 *   along the façade are closed faces too; closets and cavities go with them), closed by
 *   `footprintCloseRealMm` across the walls between the rooms kept (bringing those back), the edges
 *   and wall bands within `footprintWallRealMm` taken in (the exterior walls), spurs cut off, parts
 *   under `footprintMinM2` dropped. Outer rings only: every hole is filled, as nothing on the
 *   drawing yet says a walled courtyard or shaft is open to the sky (a room name could, later).
 */
import { PDF_PLAN_EXTENT, PDF_ROOM_OUTPUTS } from '../../config/pdf-policy'
import { cross, distance, dot, midpoint, sub, type Point2 } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import type { PageDoor } from './doors'
import { type RoomPlan, type RoomPlanView, prepareRoomPlan } from './detect-rooms'
import { faceMapView } from './face-map'
import { shareInside } from './plan-extent'
import { type CellGrid, maskRings, ringArea } from './region-raster'
import type { RegionPage } from './regions'
import type { WallBody } from './wall-bodies'

const O = PDF_ROOM_OUTPUTS

/** One wall centerline run: a polyline of one thickness, page mm. */
export interface WallRun {
  points: Point2[]
  /** The run is a loop (its last point joins its first). */
  closed: boolean
  /** Along the centerline, door openings included, real mm. */
  lengthRealMm: number
  /** Of which across door openings, real mm. */
  openingLengthRealMm: number
  thicknessMm: number
  thicknessRealMm: number
  /** Doors bridged by the run. */
  doors: number
}

/** One loop of wall faces (wall perimeter), page mm. */
export interface WallFaceLoop {
  points: Point2[]
  lengthRealMm: number
  /** The outside of a connected group of walls; else an inside face (a room's side). */
  outer: boolean
}

/** One door's outputs, page mm. */
export interface DoorOutput {
  kind: 'single' | 'double'
  /** Across the opening at the wall's centre (at the jamb without a host wall), as long as the width. */
  centerline: { a: Point2; b: Point2 }
  widthRealMm: number
  heightRealMm: number
  /** Width × height, m² real. */
  areaM2: number
  /** The wall it stands in, real mm; null when no wall body holds it. */
  wallThicknessRealMm: number | null
}

/** Doors counted by kind and width. */
export interface DoorCount {
  kind: 'single' | 'double'
  /** The width to `doorWidthStepRealMm`, real mm. */
  widthRealMm: number
  count: number
}

/** The building's outline in a view, page mm. */
export interface Footprint {
  parts: { outer: Point2[]; holes: Point2[][]; areaM2: number }[]
  areaM2: number
  /** The outer rings' length, real mm. */
  perimeterRealMm: number
}

export interface RoomOutputsView {
  /** The view's index in the page's views; −1 for the page without its title block. */
  viewIndex: number
  window: PdfBox
  /** Real mm per paper mm. */
  ratio: number
  wallRuns: WallRun[]
  wallFaces: WallFaceLoop[]
  doors: DoorOutput[]
  doorCounts: DoorCount[]
  footprint: Footprint | null
  totals: {
    wallCenterlineRealMm: number
    wallOpeningsRealMm: number
    wallFacesRealMm: number
    wallOuterFacesRealMm: number
    doorsAreaM2: number
    footprintM2: number
  }
}

/** The outputs of a page (structured-cloneable). */
export interface RoomOutputs {
  pageId: string
  views: RoomOutputsView[]
}

export interface RoomOutputsOptions {
  pageId: string
  /** Leave out the footprint (it costs a face map per view). */
  footprint?: boolean
  /** Only these views (indices into the page's views; −1 the page); absent: every view. */
  viewIndices?: readonly number[]
  /**
   * The views as the rooms pass prepared them (`prepareRoomPlan`: face map, plan extent, asides),
   * which the footprint reads. Absent: prepared here with the rooms pass's defaults.
   */
  plan?: RoomPlan
}

/** The page's outputs per view with a scale (see the file comment). */
export function roomOutputs(read: RegionPage, options: RoomOutputsOptions): RoomOutputs {
  const views = read.input.views ?? []
  const ratioAt = read.input.ratioAt
  const out: RoomOutputsView[] = []
  const bodies = dropStacks(read.edges.wallBodies())
  const doors = read.edges.doors
  const windows: { viewIndex: number; window: PdfBox; at: Point2 | null }[] = views.length
    ? views.map((view, i) => ({
        viewIndex: i,
        window: view.boxMm,
        at: pointOnlyIn(views, i),
      }))
    : [{ viewIndex: -1, window: read.page, at: null }]
  const only = options.viewIndices ? new Set(options.viewIndices) : null
  let plan = options.plan ?? null
  const planOf = (viewIndex: number): RoomPlanView | null => {
    plan ??= prepareRoomPlan({
      pageId: options.pageId,
      read,
      ...(options.viewIndices ? { viewIndices: options.viewIndices } : {}),
    })
    return plan.views.find((view) => view.viewIndex === viewIndex) ?? null
  }
  for (const { viewIndex, window, at } of windows) {
    if (views.length && !at) continue
    if (only && !only.has(viewIndex)) continue
    const centre = at ?? { x: (window.minX + window.maxX) / 2, y: (window.minY + window.maxY) / 2 }
    const ratio = ratioAt?.(centre) ?? null
    if (!ratio || ratio <= 0) continue
    const mine = (p: Point2) => (views.length ? faceMapView(views, p) === viewIndex : true)
    const viewBodies = bodies.filter((body) =>
      mine(midpoint(body.centerline[0], body.centerline[1])),
    )
    const viewDoors = doors.filter((door) => mine(midpoint(door.jamb.a, door.jamb.b)))
    const view = viewOutputs(viewBodies, viewDoors, window, ratio)
    if (options.footprint !== false) {
      view.footprint = footprintOf(planOf(viewIndex), ratio, view.wallMask)
      view.totals.footprintM2 = view.footprint?.areaM2 ?? 0
    }
    const { wallMask: _mask, viewIndex: _none, ...rest } = view
    out.push({ viewIndex, ...rest })
  }
  return { pageId: options.pageId, views: out }
}

/** A point of view `i` inside no smaller view (its centre, else a little inside a corner). */
function pointOnlyIn(views: readonly { boxMm: PdfBox }[], i: number): Point2 | null {
  const b = views[i].boxMm
  const inset = 0.02
  const w = b.maxX - b.minX
  const h = b.maxY - b.minY
  const tries = [
    { x: b.minX + w / 2, y: b.minY + h / 2 },
    { x: b.minX + w * inset, y: b.minY + h * inset },
    { x: b.maxX - w * inset, y: b.minY + h * inset },
    { x: b.minX + w * inset, y: b.maxY - h * inset },
    { x: b.maxX - w * inset, y: b.maxY - h * inset },
  ]
  return tries.find((p) => faceMapView(views, p) === i) ?? null
}

const unit = (a: Point2, b: Point2) => {
  const l = distance(a, b) || 1
  return { x: (b.x - a.x) / l, y: (b.y - a.y) / l }
}
const rad = (deg: number) => (deg * Math.PI) / 180

/**
 * Bodies stacked more than `wallMaxStack` deep (each sharing a face segment with a parallel
 * neighbour: stair treads, hatch) are dropped.
 */
function dropStacks(bodies: readonly WallBody[]): WallBody[] {
  const parent = bodies.map((_, i) => i)
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])))
  const bySegment = new Map<number, number[]>()
  bodies.forEach((body, i) => {
    for (const s of body.segments) {
      const list = bySegment.get(s)
      if (list) list.push(i)
      else bySegment.set(s, [i])
    }
  })
  for (const list of bySegment.values())
    for (let k = 1; k < list.length; k++) parent[root(list[k])] = root(list[0])
  const size = new Map<number, number>()
  bodies.forEach((_, i) => size.set(root(i), (size.get(root(i)) ?? 0) + 1))
  return bodies.filter((_, i) => (size.get(root(i)) ?? 0) <= O.wallMaxStack)
}

/** A straight piece of wall centerline before joining: a body, or a door's opening. */
interface Piece {
  a: Point2
  b: Point2
  /** Paper mm. */
  thickness: number
  /** The door it bridges, or −1. */
  door: number
}

/** The host body of a door and its centerline across the opening (page mm). */
function doorOnWall(
  door: PageDoor,
  bodies: readonly WallBody[],
): {
  centerline: { a: Point2; b: Point2 }
  span: { a: Point2; b: Point2 } | null
  body: WallBody
} | null {
  const { a, b } = door.jamb
  const u = unit(a, b)
  const cosHost = Math.cos(rad(O.doorHostDeg))
  let best: { body: WallBody; off: number } | null = null
  for (const body of bodies) {
    const [p, q] = body.centerline
    const v = unit(p, q)
    if (Math.abs(dot(u, v)) < cosHost) continue
    const n = { x: -v.y, y: v.x }
    const off = Math.abs(dot(sub(midpoint(a, b), p), n))
    if (off > body.thicknessMm * (0.5 + O.doorHostSlack)) continue
    // An end of the body near one of the jamb's ends (the wall stops at the opening).
    const ta = dot(sub(a, p), v)
    const tb = dot(sub(b, p), v)
    const len = distance(p, q)
    const lo = Math.min(ta, tb)
    const hi = Math.max(ta, tb)
    const reach = O.doorHostReach * door.widthMm
    const touches = Math.abs(hi) <= reach || Math.abs(lo - len) <= reach
    const inside = lo >= -reach && hi <= len + reach
    if (!touches && !inside) continue
    if (!best || off < best.off) best = { body, off }
  }
  if (!best) return null
  const [p, q] = best.body.centerline
  const v = unit(p, q)
  const onto = (x: Point2) => {
    const t = dot(sub(x, p), v)
    return { x: p.x + v.x * t, y: p.y + v.y * t }
  }
  const across = acrossOf(door)
  // A wall drawn on across its door (faces unbroken) already holds the opening: no piece of its own.
  const ta = dot(sub(a, p), v)
  const tb = dot(sub(b, p), v)
  const overlap = Math.min(Math.max(ta, tb), distance(p, q)) - Math.max(Math.min(ta, tb), 0)
  return {
    centerline: { a: onto(across.a), b: onto(across.b) },
    span: overlap > 0.5 * Math.abs(tb - ta) ? null : { a: onto(a), b: onto(b) },
    body: best.body,
  }
}

/** The opening from hinge to where the leaf closes (a double door: hinge to hinge). */
function acrossOf(door: PageDoor): { a: Point2; b: Point2 } {
  if (door.kind === 'double' && door.leaves.length >= 2)
    return { a: door.leaves[0].hinge, b: door.leaves[1].hinge }
  const leaf = door.leaves[0]
  return leaf ? { a: leaf.hinge, b: leaf.closed } : door.jamb
}

type ViewDraft = RoomOutputsView & { wallMask: { grid: CellGrid; mask: Uint8Array } | null }

/** The wall and door outputs of one view's bodies and doors at `ratio`. */
function viewOutputs(
  bodies: readonly WallBody[],
  doors: readonly PageDoor[],
  window: PdfBox,
  ratio: number,
): ViewDraft {
  const doorOut: DoorOutput[] = []
  const pieces: Piece[] = bodies.map((body) => ({
    a: body.centerline[0],
    b: body.centerline[body.centerline.length - 1],
    thickness: body.thicknessMm,
    door: -1,
  }))
  for (const door of doors) {
    const host = doorOnWall(door, bodies)
    const widthRealMm = door.widthRealMm ?? Math.round(door.widthMm * ratio)
    const centerline = host?.centerline ?? acrossOf(door)
    doorOut.push({
      kind: door.kind,
      centerline,
      widthRealMm,
      heightRealMm: O.doorHeightRealMm,
      areaM2: (widthRealMm * O.doorHeightRealMm) / 1e6,
      wallThicknessRealMm: host ? Math.round(host.body.thicknessMm * ratio) : null,
    })
    if (host?.span)
      pieces.push({
        a: host.span.a,
        b: host.span.b,
        thickness: host.body.thicknessMm,
        door: doorOut.length - 1,
      })
  }
  const graph = joinPieces(pieces)
  const wallRuns = runsOf(graph, ratio)
  const wallMask = bandMask(graph, window)
  const wallFaces: WallFaceLoop[] = []
  if (wallMask)
    for (const part of maskRings(wallMask.grid, wallMask.mask)) {
      wallFaces.push({
        points: part.outer,
        lengthRealMm: ringLength(part.outer) * ratio,
        outer: true,
      })
      for (const hole of part.holes)
        wallFaces.push({ points: hole, lengthRealMm: ringLength(hole) * ratio, outer: false })
    }
  const counts = new Map<string, DoorCount>()
  for (const door of doorOut) {
    const w = Math.round(door.widthRealMm / O.doorWidthStepRealMm) * O.doorWidthStepRealMm
    const key = `${door.kind}:${w}`
    const known = counts.get(key)
    if (known) known.count++
    else counts.set(key, { kind: door.kind, widthRealMm: Math.round(w), count: 1 })
  }
  const sum = (list: number[]) => list.reduce((s, x) => s + x, 0)
  return {
    viewIndex: -1,
    window,
    ratio,
    wallRuns,
    wallFaces,
    doors: doorOut,
    doorCounts: [...counts.values()].sort(
      (a, b) => a.kind.localeCompare(b.kind) || a.widthRealMm - b.widthRealMm,
    ),
    footprint: null,
    totals: {
      wallCenterlineRealMm: sum(wallRuns.map((run) => run.lengthRealMm)),
      wallOpeningsRealMm: sum(wallRuns.map((run) => run.openingLengthRealMm)),
      wallFacesRealMm: sum(wallFaces.map((face) => face.lengthRealMm)),
      wallOuterFacesRealMm: sum(wallFaces.filter((f) => f.outer).map((f) => f.lengthRealMm)),
      doorsAreaM2: sum(doorOut.map((door) => door.areaM2)),
      footprintM2: 0,
    },
    wallMask,
  }
}

const ringLength = (ring: readonly Point2[]) =>
  ring.reduce((s, p, i) => s + distance(p, ring[(i + 1) % ring.length]), 0)

/** The joined centerline: nodes and the pieces between them. */
interface Graph {
  nodes: Point2[]
  edges: { from: number; to: number; thickness: number; door: number }[]
}

/**
 * The pieces joined (see the file comment): ends moved onto crossing centerlines (L, T) or onto
 * the end of a piece in line, through walls split at T's, ends within a hair one node.
 */
function joinPieces(pieces: readonly Piece[]): Graph {
  const n = pieces.length
  const ends: Point2[][] = pieces.map((p) => [p.a, p.b])
  const splits: Point2[][] = pieces.map(() => [])
  const sinLine = Math.sin(rad(O.wallLineDeg))
  for (let i = 0; i < n; i++) {
    const pi = pieces[i]
    const len = distance(pi.a, pi.b)
    if (len < 1e-6) continue
    const v = unit(pi.a, pi.b)
    for (let e = 0; e < 2; e++) {
      const p = e === 0 ? pi.a : pi.b
      const d = e === 0 ? { x: -v.x, y: -v.y } : v
      let best: { at: Point2; cost: number; j: number; split: boolean; jEnd: number } | null = null
      for (let j = 0; j < n; j++) {
        if (j === i) continue
        const pj = pieces[j]
        const lj = distance(pj.a, pj.b)
        if (lj < 1e-6) continue
        const w = unit(pj.a, pj.b)
        const big = Math.max(pi.thickness, pj.thickness)
        const s = cross(d, w)
        if (Math.abs(s) <= sinLine) {
          // In line: the lateral offset small, the nearer end of j ahead within the join gap.
          const nrm = { x: -d.y, y: d.x }
          if (Math.abs(dot(sub(pj.a, p), nrm)) > 0.25 * big + 0.05) continue
          const ga = dot(sub(pj.a, p), d)
          const gb = dot(sub(pj.b, p), d)
          const [g, k] = Math.abs(ga) <= Math.abs(gb) ? [ga, 0] : [gb, 1]
          // j must lie ahead (its far end further on).
          if (Math.max(ga, gb) <= 0) continue
          const gapMax = pi.door >= 0 || pj.door >= 0 ? big : O.wallJoinShare * big
          if (g < -0.25 * big || g > gapMax) continue
          const cost = Math.abs(g)
          if (!best || cost < best.cost)
            best = { at: k === 0 ? pj.a : pj.b, cost, j, split: false, jEnd: k }
          continue
        }
        // Crossing: where the lines meet, ahead of p within the half thicknesses and slack.
        const t = cross(sub(pj.a, p), w) / s
        const reach = pj.thickness / 2 + O.wallJunctionSlack * big
        if (t < -(pj.thickness / 2 + 0.25 * big) || t > reach) continue
        const at = { x: p.x + d.x * t, y: p.y + d.y * t }
        const along = dot(sub(at, pj.a), w)
        const slack = pi.thickness / 2 + O.wallJunctionSlack * big
        if (along < -slack || along > lj + slack) continue
        const interior = along > slack && along < lj - slack
        const cost = Math.abs(t)
        if (!best || cost < best.cost)
          best = {
            at,
            cost,
            j,
            split: interior,
            jEnd: interior ? -1 : along < lj / 2 ? 0 : 1,
          }
      }
      if (!best) continue
      ends[i][e] = best.at
      if (best.split) splits[best.j].push(best.at)
      else if (best.jEnd >= 0) {
        // An L or a join in line: j's end comes to the same point when it is near.
        const q = ends[best.j][best.jEnd]
        const pj = pieces[best.j]
        if (distance(q, best.at) <= Math.max(pi.thickness, pj.thickness) * 2)
          ends[best.j][best.jEnd] = best.at
      }
    }
  }
  // Nodes: points within a hair are one.
  const nodes: Point2[] = []
  const nodeOf = (p: Point2) => {
    const k = nodes.findIndex((q) => distance(p, q) < 0.05)
    if (k >= 0) return k
    nodes.push(p)
    return nodes.length - 1
  }
  const edges: Graph['edges'] = []
  for (let i = 0; i < n; i++) {
    const [a, b] = ends[i]
    const v = unit(a, b)
    const len = distance(a, b)
    const cuts = splits[i]
      .map((p) => dot(sub(p, a), v))
      .filter((t) => t > 0.05 && t < len - 0.05)
      .sort((x, y) => x - y)
    const stops = [a, ...cuts.map((t) => ({ x: a.x + v.x * t, y: a.y + v.y * t })), b]
    for (let k = 1; k < stops.length; k++) {
      if (distance(stops[k - 1], stops[k]) < 1e-3) continue
      edges.push({
        from: nodeOf(stops[k - 1]),
        to: nodeOf(stops[k]),
        thickness: pieces[i].thickness,
        door: pieces[i].door,
      })
    }
  }
  return { nodes, edges }
}

/** The graph's runs: pieces carried on at nodes (see the file comment). */
function runsOf(graph: Graph, ratio: number): WallRun[] {
  const { nodes, edges } = graph
  const at = nodes.map(() => [] as number[])
  edges.forEach((edge, k) => {
    at[edge.from].push(k)
    at[edge.to].push(k)
  })
  // Per edge end (0 from, 1 to): the edge it carries on to.
  const link = edges.map(() => [-1, -1])
  const away = (k: number, node: number) => {
    const e = edges[k]
    const other = e.from === node ? e.to : e.from
    return unit(nodes[node], nodes[other])
  }
  const same = (k: number, m: number) => {
    const a = edges[k].thickness
    const b = edges[m].thickness
    return Math.abs(a - b) <= O.wallSameThickness * Math.max(a, b)
  }
  const cosStraight = Math.cos(rad(180 - O.wallStraightDeg))
  at.forEach((list, node) => {
    if (list.length < 2) return
    const pairs: { k: number; m: number; cos: number }[] = []
    for (let x = 0; x < list.length; x++)
      for (let y = x + 1; y < list.length; y++) {
        const k = list[x]
        const m = list[y]
        if (k === m || !same(k, m)) continue
        const cos = dot(away(k, node), away(m, node))
        // Straight on (any node), or a corner of two (an L).
        if (cos <= cosStraight || (list.length === 2 && cos < 0.9)) pairs.push({ k, m, cos })
      }
    pairs.sort((p, q) => p.cos - q.cos)
    const used = new Set<number>()
    for (const { k, m } of pairs) {
      if (used.has(k) || used.has(m)) continue
      used.add(k)
      used.add(m)
      link[k][edges[k].from === node ? 0 : 1] = m
      link[m][edges[m].from === node ? 0 : 1] = k
    }
  })
  const done = new Uint8Array(edges.length)
  const runs: WallRun[] = []
  const walk = (start: number, startNode: number) => {
    const points = [nodes[startNode]]
    let k = start
    let node = startNode
    let length = 0
    let opening = 0
    let weighted = 0
    let doors = 0
    let closed = false
    while (k >= 0 && !done[k]) {
      done[k] = 1
      const e = edges[k]
      const next = e.from === node ? e.to : e.from
      const l = distance(nodes[node], nodes[next])
      length += l
      weighted += l * e.thickness
      if (e.door >= 0) {
        opening += l
        doors++
      }
      points.push(nodes[next])
      const end = e.from === node ? 1 : 0
      node = next
      k = link[k][end]
      if (k >= 0 && done[k]) closed = node === startNode
    }
    if (closed) points.pop()
    const thickness = length > 0 ? weighted / length : 0
    runs.push({
      points: simplifyLine(points, closed),
      closed,
      lengthRealMm: length * ratio,
      openingLengthRealMm: opening * ratio,
      thicknessMm: thickness,
      thicknessRealMm: Math.round(thickness * ratio),
      doors,
    })
  }
  // Open runs from their free ends, then loops.
  edges.forEach((e, k) => {
    if (done[k]) return
    if (link[k][0] < 0) walk(k, e.from)
    else if (link[k][1] < 0) walk(k, e.to)
  })
  edges.forEach((e, k) => {
    if (!done[k]) walk(k, e.from)
  })
  // A run of doors alone (a door with no wall left either side) is no wall.
  return runs.filter((run) => run.lengthRealMm > run.openingLengthRealMm + 1e-6)
}

/** Points in line dropped (pieces of one wall split at T's and doors). */
function simplifyLine(points: Point2[], closed: boolean): Point2[] {
  if (points.length < 3) return points
  const out: Point2[] = []
  const m = points.length
  for (let i = 0; i < m; i++) {
    if (!closed && (i === 0 || i === m - 1)) {
      out.push(points[i])
      continue
    }
    const p = points[(i - 1 + m) % m]
    const q = points[i]
    const r = points[(i + 1) % m]
    if (Math.abs(cross(unit(p, q), unit(q, r))) < 1e-3 && dot(unit(p, q), unit(q, r)) > 0) continue
    out.push(q)
  }
  return out
}

/** The raster grid of a window for the wall bands and footprint. */
function gridOf(window: PdfBox): CellGrid {
  const w = window.maxX - window.minX
  const h = window.maxY - window.minY
  const cell = Math.max(O.rasterMinCellMm, Math.max(w, h) / O.rasterMaxSide)
  return {
    box: window,
    cell,
    cols: Math.max(1, Math.ceil(w / cell)),
    rows: Math.max(1, Math.ceil(h / cell)),
  }
}

/**
 * The walls as bands of their thickness on a grid over the window (openings left out); each end at
 * a node with other walls carried on by half the thickest of them, so corners fill.
 */
function bandMask(graph: Graph, window: PdfBox): { grid: CellGrid; mask: Uint8Array } | null {
  const walls = graph.edges.filter((e) => e.door < 0)
  if (!walls.length) return null
  const grid = gridOf(window)
  const mask = new Uint8Array(grid.cols * grid.rows)
  const thickest = graph.nodes.map(() => 0)
  const count = graph.nodes.map(() => 0)
  for (const e of walls) {
    count[e.from]++
    count[e.to]++
  }
  for (const e of walls)
    for (const node of [e.from, e.to])
      if (count[node] > 1) thickest[node] = Math.max(thickest[node], e.thickness)
  for (const e of walls) {
    const a = graph.nodes[e.from]
    const b = graph.nodes[e.to]
    const v = unit(a, b)
    const ea = count[e.from] > 1 ? thickest[e.from] / 2 : 0
    const eb = count[e.to] > 1 ? thickest[e.to] / 2 : 0
    fillBand(
      grid,
      mask,
      { x: a.x - v.x * ea, y: a.y - v.y * ea },
      { x: b.x + v.x * eb, y: b.y + v.y * eb },
      e.thickness / 2,
    )
  }
  return { grid, mask }
}

/** Cells whose centres lie within `half` of segment a–b (a rectangle, square ends). */
function fillBand(grid: CellGrid, mask: Uint8Array, a: Point2, b: Point2, half: number): void {
  const v = unit(a, b)
  const len = distance(a, b)
  const n = { x: -v.y, y: v.x }
  const xs = [a.x + n.x * half, a.x - n.x * half, b.x + n.x * half, b.x - n.x * half]
  const ys = [a.y + n.y * half, a.y - n.y * half, b.y + n.y * half, b.y - n.y * half]
  const { box, cell, cols, rows } = grid
  const c0 = Math.max(0, Math.floor((Math.min(...xs) - box.minX) / cell))
  const c1 = Math.min(cols - 1, Math.floor((Math.max(...xs) - box.minX) / cell))
  const r0 = Math.max(0, Math.floor((Math.min(...ys) - box.minY) / cell))
  const r1 = Math.min(rows - 1, Math.floor((Math.max(...ys) - box.minY) / cell))
  for (let r = r0; r <= r1; r++)
    for (let c = c0; c <= c1; c++) {
      const p = { x: box.minX + (c + 0.5) * cell - a.x, y: box.minY + (r + 0.5) * cell - a.y }
      const t = dot(p, v)
      if (t < 0 || t > len || Math.abs(dot(p, n)) > half) continue
      mask[r * cols + c] = 1
    }
}

/**
 * The footprint of a view from its prepared plan (see the file comment): the rooms pass's face map,
 * without the faces outside the plan's extent or in its asides. Null without a map (a view the
 * rooms pass does not read).
 */
function footprintOf(
  plan: RoomPlanView | null,
  ratio: number,
  walls: { grid: CellGrid; mask: Uint8Array } | null,
): Footprint | null {
  const map = plan?.map
  if (!plan || !map) return null
  const extent = plan.extent?.box ?? null
  const share = PDF_PLAN_EXTENT.asideFaceShare
  const left = (box: PdfBox) =>
    (extent !== null && shareInside(box, extent) < share) ||
    plan.asides.some((aside) => shareInside(box, aside.box) >= share)
  const kept = map.faces.map((face) => !face.open && !left(face.box))
  const asideCell = (i: number) => {
    const p = {
      x: map.box.minX + ((i % map.cols) + 0.5) * map.cell,
      y: map.box.minY + (Math.floor(i / map.cols) + 0.5) * map.cell,
    }
    return plan.asides.some(
      (aside) =>
        p.x >= aside.box.minX &&
        p.x <= aside.box.maxX &&
        p.y >= aside.box.minY &&
        p.y <= aside.box.maxY,
    )
  }
  const grid: CellGrid = { box: map.box, cell: map.cell, cols: map.cols, rows: map.rows }
  const { cols } = grid
  const n = cols * grid.rows
  // The closed faces, and the edges with the wall bands.
  const faces = new Uint8Array(n)
  const edges = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    const label = map.labels[i]
    // A table's or legend's lines are no exterior wall either.
    if (label < 0) edges[i] = plan.asides.length && asideCell(i) ? 0 : 1
    else if (kept[label]) faces[i] = 1
  }
  if (walls) {
    const g = walls.grid
    for (let r = 0; r < g.rows; r++)
      for (let c = 0; c < g.cols; c++) {
        if (!walls.mask[r * g.cols + c]) continue
        const cc = Math.floor((g.box.minX + (c + 0.5) * g.cell - grid.box.minX) / grid.cell)
        const rr = Math.floor((g.box.minY + (r + 0.5) * g.cell - grid.box.minY) / grid.cell)
        if (cc >= 0 && rr >= 0 && cc < cols && rr < grid.rows) edges[rr * cols + cc] = 1
      }
  }
  const rows = grid.rows
  const cellsOf = (realMm: number) => realMm / ratio / grid.cell
  // Faces narrower than twice the opening radius off (planter and curb strips along the façade;
  // closets and wall cavities too, which the closing brings back).
  const openR = cellsOf(O.footprintOpenRealMm)
  const notFace = new Uint8Array(n)
  for (let i = 0; i < n; i++) notFace[i] = faces[i] ? 0 : 1
  const fromNotFace = chessboard(notFace, cols, rows, true)
  const core = new Uint8Array(n)
  for (let i = 0; i < n; i++) core[i] = fromNotFace[i] > openR ? 1 : 0
  const fromCore = chessboard(core, cols, rows, false)
  const opened = new Uint8Array(n)
  for (let i = 0; i < n; i++) opened[i] = faces[i] && fromCore[i] <= openR ? 1 : 0
  // Closed across the walls between the rooms kept: grown, then shrunk back.
  const closeR = cellsOf(O.footprintCloseRealMm)
  const mask = closeMask(opened, cols, rows, closeR)
  // The exterior walls: edges and wall bands within a wall's thickness of it.
  const reach = cellsOf(O.footprintWallRealMm)
  const fromMask = chessboard(mask, cols, rows, false)
  for (let i = 0; i < n; i++) if (edges[i] && fromMask[i] <= reach) mask[i] = 1
  // Lines poking out of it (mullions, a curb's end) off: opened by a few cells.
  const spur = O.footprintSpurCells
  const notMask = new Uint8Array(n)
  for (let i = 0; i < n; i++) notMask[i] = mask[i] ? 0 : 1
  const fromNotMask = chessboard(notMask, cols, rows, true)
  const body = new Uint8Array(n)
  for (let i = 0; i < n; i++) body[i] = fromNotMask[i] > spur ? 1 : 0
  const fromBody = chessboard(body, cols, rows, false)
  for (let i = 0; i < n; i++) if (fromBody[i] > spur) mask[i] = 0
  const m2 = (mm2: number) => (mm2 * ratio * ratio) / 1e6
  const parts: Footprint['parts'] = []
  // Traced within a few cells: the walls taken in make the outline ragged at the cell scale.
  for (const part of maskRings(grid, mask, O.footprintToleranceCells)) {
    const areaM2 = m2(Math.abs(ringArea(part.outer)))
    if (areaM2 < O.footprintMinM2) continue
    parts.push({ outer: part.outer, holes: [], areaM2 })
  }
  if (!parts.length) return null
  return {
    parts,
    areaM2: parts.reduce((s, part) => s + part.areaM2, 0),
    perimeterRealMm: parts.reduce((s, part) => s + ringLength(part.outer) * ratio, 0),
  }
}

/**
 * `mask` closed by `r` cells (grown, then shrunk back), on a grid padded by the radius so that what
 * grows past the window's border shrinks back too.
 */
function closeMask(mask: Uint8Array, cols: number, rows: number, r: number): Uint8Array {
  const pad = Math.ceil(r) + 1
  const pc = cols + 2 * pad
  const pr = rows + 2 * pad
  const padded = new Uint8Array(pc * pr)
  for (let y = 0; y < rows; y++)
    padded.set(mask.subarray(y * cols, (y + 1) * cols), (y + pad) * pc + pad)
  const fromMask = chessboard(padded, pc, pr, false)
  const notGrown = new Uint8Array(pc * pr)
  for (let i = 0; i < notGrown.length; i++) notGrown[i] = fromMask[i] <= r ? 0 : 1
  const fromNotGrown = chessboard(notGrown, pc, pr, true)
  const out = new Uint8Array(cols * rows)
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++)
      out[y * cols + x] = mask[y * cols + x] || fromNotGrown[(y + pad) * pc + x + pad] > r ? 1 : 0
  return out
}

/** Chessboard distance of every cell to the nearest set cell (and the border, with `border`), cells. */
function chessboard(set: Uint8Array, cols: number, rows: number, border: boolean): Float32Array {
  const big = 1e9
  const d = new Float32Array(set.length)
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x
      d[i] = set[i] ? 0 : border ? Math.min(x + 1, y + 1, cols - x, rows - y) : big
    }
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x
      let v = d[i]
      if (x > 0) v = Math.min(v, d[i - 1] + 1)
      if (y > 0) {
        v = Math.min(v, d[i - cols] + 1)
        if (x > 0) v = Math.min(v, d[i - cols - 1] + 1)
        if (x < cols - 1) v = Math.min(v, d[i - cols + 1] + 1)
      }
      d[i] = v
    }
  for (let y = rows - 1; y >= 0; y--)
    for (let x = cols - 1; x >= 0; x--) {
      const i = y * cols + x
      let v = d[i]
      if (x < cols - 1) v = Math.min(v, d[i + 1] + 1)
      if (y < rows - 1) {
        v = Math.min(v, d[i + cols] + 1)
        if (x < cols - 1) v = Math.min(v, d[i + cols + 1] + 1)
        if (x > 0) v = Math.min(v, d[i + cols - 1] + 1)
      }
      d[i] = v
    }
  return d
}
