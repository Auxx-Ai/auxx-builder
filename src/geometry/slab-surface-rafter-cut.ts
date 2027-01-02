/**
 * Rafter cuts of a roof's eaves (`SlabSurfaceInput.rafterCut`): the eave cuts, the partitions the
 * solid reads where they change a side, the mesh welding they need and the cut face each eave line
 * carries. Split from `slab-surface.ts`, whose prepared slab and partitions they read.
 */
import { EPS, ringPoints, splitConvex } from './slab-plan-polygons'
import { eavePlane, flatPlane, isSlope, planeZ } from './slab-edge-planes'
import {
  fannedPartition,
  HEIGHT_EPS,
  partitionOf,
  sideOf,
  weldCells,
  type Partition,
  type PlaneDef,
  type Prepared,
  type Side,
  type SlabMesh,
  type SlabRafterCut,
  type SlabSegment3,
  type SlabSurfaceInput,
} from './slab-surface'
import { hasSquareEdges, isSquareEdge } from './slab-surface-square-edges'
import { addScaled, dot, sub, type Point2 } from './vec2'
import type { Vec3 } from './vec3'

/**
 * The rafter cut of one eave, in the whole roof's terms (a layer's input carries the thickness of
 * the layers above and below it). In a section square to the eave, with `d` the plan distance
 * inward from the eave's outline: the cut face runs from the top at the outline (`topMm`) down to
 * the soffit (`soffitMm`), vertically on a plumb cut, square to the roof on a square cut (ending
 * at `d` = `depthMm` · sin); the soffit then runs level inward until it meets the underside.
 */
export interface EaveCut {
  edge: number
  /** 'plumb' also for a two-cut whose depth reaches the underside (nothing to cut). */
  kind: SlabRafterCut
  /** A point on the eave's outline (overhang included) and the unit plan normal into the slab. */
  anchor: Point2
  inward: Point2
  tan: number
  sin: number
  cos: number
  /** The slab's own top plane on this eave and how far above it the whole roof's top lies. */
  top: PlaneDef
  topAboveMm: number
  /** The cut face's length (vertical on a plumb cut, square to the roof on a square cut). */
  depthMm: number
  topMm: number
  soffitMm: number
}

const RAFTER_CUTS: readonly SlabRafterCut[] = ['plumb', 'two-cut-plumb', 'two-cut-square']

const positiveMm = (value: number | undefined): number =>
  value !== undefined && Number.isFinite(value) && value > 0 ? value : 0

/** Whether two planes are the same slope of the same outer edge, on either side of the slab. */
const sameSlope = (p: PlaneDef, q: PlaneDef): boolean =>
  p.edge === q.edge && p.hole === undefined && q.hole === undefined && p.above === q.above

/** The eave of every sloped outer edge with its rafter cut, by edge index; built once per slab. */
export function eaveCuts(prepared: Prepared, input: SlabSurfaceInput): Map<number, EaveCut> {
  if (prepared.eaves) return prepared.eaves
  const eaves = new Map<number, EaveCut>()
  prepared.eaves = eaves
  if (!prepared.usable || input.shape) return eaves
  const ofRoof =
    input.rafterCut && RAFTER_CUTS.includes(input.rafterCut) ? input.rafterCut : 'plumb'
  const above = positiveMm(input.rafterCutAboveMm)
  const thickness = positiveMm(input.thicknessMm) + above + positiveMm(input.rafterCutBelowMm)
  const topPlanes = prepared.planes[sideOf(prepared, 'top')]
  for (const segment of prepared.boundary) {
    const { loop, edge } = segment
    if (loop !== 'outer' || edge < 0 || eaves.has(edge)) continue
    const under = eavePlane(prepared.planes[sideOf(prepared, 'underside')], segment)
    if (!under?.downSlope || !isSlope(under.slopeRadians)) continue
    const top = topPlanes.find((plane) => sameSlope(plane, under))
    if (!top) continue
    const sin = Math.sin(under.slopeRadians),
      cos = Math.cos(under.slopeRadians)
    // An edge's own square cut goes before the roof's, over the whole thickness.
    const own = isSquareEdge(input, edge),
      requested = own ? 'two-cut-square' : ofRoof
    const square = requested === 'two-cut-square'
    const full = square ? thickness : thickness / cos
    const given = own ? 0 : positiveMm(input.fasciaDepthMm)
    const depthMm = requested === 'plumb' ? full : Math.min(given > 0 ? given : full, full)
    // A plumb two-cut as deep as the plumb height leaves no soffit: it is a plumb cut.
    const kind = requested === 'two-cut-plumb' && depthMm >= full - HEIGHT_EPS ? 'plumb' : requested
    const topAboveMm = above / cos
    const topMm = planeZ(top, segment.a) + topAboveMm
    eaves.set(edge, {
      edge,
      kind,
      anchor: segment.a,
      inward: { x: -under.downSlope.x + 0, y: -under.downSlope.y + 0 },
      tan: sin / cos,
      sin,
      cos,
      top,
      topAboveMm,
      depthMm: kind === 'plumb' ? full : depthMm,
      topMm,
      soffitMm: topMm - (square ? depthMm * cos : kind === 'plumb' ? full : depthMm),
    })
  }
  return eaves
}

/** The eaves a rafter cut changes; none for a plumb cut (the solid is then built as before). */
export function activeEaveCuts(prepared: Prepared, input: SlabSurfaceInput): EaveCut[] {
  if (input.shape || input.soffit) return []
  if ((!input.rafterCut || input.rafterCut === 'plumb') && !hasSquareEdges(input)) return []
  return [...eaveCuts(prepared, input).values()].filter((cut) => cut.kind !== 'plumb')
}

/**
 * The partition of `side` the solid reads: the side itself, or, where rafter cuts change it, the
 * side raised to the cut (`cutPartition`). The underside is cut; a layer's top is cut too when
 * layers lie above it (the cut may reach into it).
 */
export function solidPartition(prepared: Prepared, input: SlabSurfaceInput, side: Side): Partition {
  const cuts = activeEaveCuts(prepared, input)
  const cutSide =
    cuts.length &&
    (side === sideOf(prepared, 'underside') || positiveMm(input.rafterCutAboveMm) > 0)
  if (!cutSide) return partitionOf(prepared, side)
  prepared.cutPartitions ??= {}
  let partition = prepared.cutPartitions[side]
  if (!partition) {
    partition = cutPartition(prepared, side, cuts)
    prepared.cutPartitions[side] = partition
  }
  return partition
}

/**
 * `side` raised to the rafter cuts of its eaves: on each cell of an eave's plane the surface
 * becomes the higher of the plane and the cut (the cut face, then the soffit), split where they
 * cross. A layer's two sides are split at the same places (both crossings), so where the cut
 * removes a layer whole its two sides meet on the same cells.
 */
function cutPartition(prepared: Prepared, side: Side, cuts: readonly EaveCut[]): Partition {
  const base = partitionOf(prepared, side)
  const byEdge = new Map(cuts.map((cut) => [cut.edge, cut]))
  const planes = [...base.planes]
  const added = new Map<string, number>()
  const planeOf = (key: string, make: () => PlaneDef): number => {
    let index = added.get(key)
    if (index === undefined) {
      index = planes.push(make()) - 1
      added.set(key, index)
    }
    return index
  }
  const otherPlanes =
    side === sideOf(prepared, 'underside')
      ? prepared.planes[sideOf(prepared, 'top')]
      : prepared.planes[sideOf(prepared, 'underside')]
  const pieces: { plane: number; polygon: Point2[] }[] = []
  for (const cell of base.cells) {
    const plane = base.planes[cell.plane],
      polygon = ringPoints(base.points, cell.ring)
    const cut = typeof plane.edge === 'number' ? byEdge.get(plane.edge) : undefined
    if (!cut || !sameSlope(plane, cut.top)) {
      pieces.push({ plane: cell.plane, polygon })
      continue
    }
    const square = cut.kind === 'two-cut-square'
    const inward = (p: Point2): number => dot(sub(p, cut.anchor), cut.inward)
    const faceAt = (d: number): number => cut.topMm - d / cut.tan
    const cutAt = (d: number): number => (square ? Math.max(faceAt(d), cut.soffitMm) : cut.soffitMm)
    const own = planeZ(plane, cut.anchor)
    // Where each side's plane crosses the soffit and the square face, and where they meet.
    const breaks: number[] = []
    const other = otherPlanes.find((entry) => sameSlope(entry, plane))
    for (const start of other ? [own, planeZ(other, cut.anchor)] : [own]) {
      breaks.push((cut.soffitMm - start) / cut.tan)
      if (square) breaks.push((cut.topMm - start) / (cut.tan + 1 / cut.tan))
    }
    if (square) breaks.push(cut.depthMm * cut.sin)
    const choose = (piece: Point2[]): number => {
      let low = Infinity,
        high = -Infinity
      for (const p of piece) {
        const d = inward(p)
        low = Math.min(low, d)
        high = Math.max(high, d)
      }
      const d = (low + high) / 2
      if (cutAt(d) <= own + d * cut.tan + HEIGHT_EPS) return cell.plane
      if (square && faceAt(d) > cut.soffitMm)
        return planeOf(`f${cut.edge}`, () => ({
          a: -cut.inward.x / cut.tan + 0,
          b: -cut.inward.y / cut.tan + 0,
          c: cut.topMm + dot(cut.anchor, cut.inward) / cut.tan,
          edge: cut.edge,
          slopeRadians: Math.PI / 2 - Math.atan(cut.tan),
          downSlope: { x: cut.inward.x, y: cut.inward.y },
          eaveDirection: null,
        }))
      return planeOf(`s${cut.edge}`, () => flatPlane(cut.soffitMm))
    }
    let rest = polygon
    for (const at of [...new Set(breaks)].filter((d) => d > EPS).sort((p, q) => p - q)) {
      const [before, after] = splitConvex(rest, (p) => inward(p) - at)
      if (before.length >= 3) pieces.push({ plane: choose(before), polygon: before })
      rest = after
      if (rest.length < 3) break
    }
    if (rest.length >= 3) pieces.push({ plane: choose(rest), polygon: rest })
  }
  return fannedPartition(weldCells(prepared, pieces, planes), planes)
}

/** Grid of `weldMesh`: vertices closer than this (in every axis) are one. */
const MESH_WELD_MM = 1e-6

/**
 * A mesh with its coincident vertices made one and the triangles that collapse, or that cancel a
 * twin facing the other way, left out: a square rafter cut meets the top at the outline, so the
 * eave's side there has no height. Stays closed: every dropped triangle's edges pair up anyway.
 */
export function weldMesh(mesh: SlabMesh): SlabMesh {
  const positions: number[] = [],
    remap: number[] = [],
    grid = new Map<string, number[]>()
  const cell = (value: number) => Math.round(value / (4 * MESH_WELD_MM))
  const p = mesh.positions
  for (let i = 0; i < p.length; i += 3) {
    const [x, y, z] = [p[i], p[i + 1], p[i + 2]]
    const cx = cell(x),
      cy = cell(y),
      cz = cell(z)
    let found = -1
    search: for (let gx = cx - 1; gx <= cx + 1; gx += 1)
      for (let gy = cy - 1; gy <= cy + 1; gy += 1)
        for (let gz = cz - 1; gz <= cz + 1; gz += 1)
          for (const id of grid.get(`${gx},${gy},${gz}`) ?? []) {
            const q = 3 * id
            if (
              Math.abs(positions[q] - x) <= MESH_WELD_MM &&
              Math.abs(positions[q + 1] - y) <= MESH_WELD_MM &&
              Math.abs(positions[q + 2] - z) <= MESH_WELD_MM
            ) {
              found = id
              break search
            }
          }
    if (found < 0) {
      found = positions.push(x, y, z) / 3 - 1
      const key = `${cx},${cy},${cz}`
      const bucket = grid.get(key)
      if (bucket) bucket.push(found)
      else grid.set(key, [found])
    }
    remap.push(found)
  }
  const kept: [number, number, number][] = [],
    open = new Map<string, number>()
  for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
    const i = remap[mesh.indices[t]],
      j = remap[mesh.indices[t + 1]],
      k = remap[mesh.indices[t + 2]]
    if (i === j || j === k || k === i) continue
    // The same three vertices facing the other way: the two cancel.
    const sorted = [i, j, k].sort((u, v) => u - v).join(':')
    const twin = open.get(sorted)
    if (twin !== undefined && kept[twin] && !sameTurn(kept[twin], [i, j, k])) {
      kept[twin] = undefined as unknown as [number, number, number]
      open.delete(sorted)
      continue
    }
    open.set(sorted, kept.push([i, j, k]) - 1)
  }
  const indices: number[] = []
  for (const triangle of kept) if (triangle) indices.push(...triangle)
  return { positions, indices }
}

/** Whether two triangles of the same vertices turn the same way. */
function sameTurn(a: readonly number[], b: readonly number[]): boolean {
  const start = b.indexOf(a[0])
  return b[(start + 1) % 3] === a[1]
}

/** The cut face of an eave over its outline from `a` to `b` (`SlabFaceLine.cutFace`). */
export function cutFaceOf(
  eave: EaveCut,
  a: Point2,
  b: Point2,
): { top: SlabSegment3; bottom: SlabSegment3 } {
  const topOf = (p: Point2): Vec3 => [p.x, p.y, planeZ(eave.top, p) + eave.topAboveMm]
  const bottomOf = (p: Point2): Vec3 => {
    const z = planeZ(eave.top, p) + eave.topAboveMm
    if (eave.kind !== 'two-cut-square') return [p.x, p.y, z - eave.depthMm]
    const q = addScaled(p, eave.inward, eave.depthMm * eave.sin)
    return [q.x, q.y, z - eave.depthMm * eave.cos]
  }
  return {
    top: { a: topOf(a), b: topOf(b) },
    bottom: { a: bottomOf(a), b: bottomOf(b) },
  }
}
