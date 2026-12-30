/**
 * Several slabs read as one (the same-level join): the highest surface at a point and the valleys
 * where two slabs' surfaces cross. Split from `slab-surface.ts`, which re-exports it.
 */
import { cellBoxes } from './slab-cell-boxes'
import {
  boxesApart,
  clipConvex,
  EPS,
  lineInConvex,
  mergeCollinear,
  ringPoints,
} from './slab-plan-polygons'
import { faceId, planeZ } from './slab-edge-planes'
import {
  FLAT_GRADIENT,
  HEIGHT_EPS,
  partitionOf,
  prepare,
  sideOf,
  slabFaceAt,
  slabSurfaceAt,
  type SlabFace,
  type SlabSegment3,
  type SlabSurface,
  type SlabSurfaceInput,
} from './slab-surface'
import type { Point2 } from './vec2'

export interface JoinedFace {
  /** Index of the slab in the list given. */
  index: number
  face: SlabFace
  elevationMm: number
}

export interface JoinedValleyLine extends SlabSegment3 {
  id: string
  kind: 'valley'
  /** Indices of the two slabs that meet. */
  slabs: [number, number]
  /** Face ids, one per slab, in the order of `slabs`. */
  faces: [string, string]
}

/** The highest value of a surface among the slabs covering the point; null when none covers it. */
export function joinedSurfaceAt(
  inputs: readonly SlabSurfaceInput[],
  surface: SlabSurface,
  p: Point2,
): number | null {
  let best: number | null = null
  for (const input of inputs) {
    const z = slabSurfaceAt(input, surface, p)
    if (z !== null && (best === null || z > best)) best = z
  }
  return best
}

/** The slab whose surface is highest at the point (the first of equals) and its face there. */
export function joinedFaceAt(
  inputs: readonly SlabSurfaceInput[],
  surface: SlabSurface,
  p: Point2,
): JoinedFace | null {
  let best: JoinedFace | null = null
  for (let index = 0; index < inputs.length; index += 1) {
    const elevationMm = slabSurfaceAt(inputs[index], surface, p)
    if (elevationMm === null || (best && elevationMm <= best.elevationMm + HEIGHT_EPS)) continue
    const face = slabFaceAt(inputs[index], p, surface)
    if (face) best = { index, face, elevationMm }
  }
  return best
}

/**
 * The valleys of a join: where the surfaces of two slabs cross and both are the highest of all.
 * Ids are `<slab>.<face>|<slab>.<face>` with `#n` for further separate pieces.
 */
export function joinedValleyLines(
  inputs: readonly SlabSurfaceInput[],
  surface: SlabSurface,
): JoinedValleyLine[] {
  // Every roof of a group asks for the group's valleys: kept per group (member by member) and
  // surface, keyed by the first slab, whose object is the same while it reads the same.
  const head = inputs[0]
  if (!head) return []
  let known = valleyCache.get(head)
  if (!known) valleyCache.set(head, (known = []))
  const hit = known.find(
    (entry) =>
      entry.surface === surface &&
      entry.inputs.length === inputs.length &&
      entry.inputs.every((input, i) => input === inputs[i]),
  )
  if (hit) return hit.lines.slice()
  const lines = valleyLines(inputs, surface)
  if (known.length >= VALLEY_GROUPS_KEPT) known.shift()
  known.push({ surface, inputs: [...inputs], lines })
  return lines.slice()
}

const valleyCache = new WeakMap<
  SlabSurfaceInput,
  { surface: SlabSurface; inputs: SlabSurfaceInput[]; lines: JoinedValleyLine[] }[]
>()
/** How many groups (and surfaces) one first slab keeps valleys for. */
const VALLEY_GROUPS_KEPT = 6

function valleyLines(
  inputs: readonly SlabSurfaceInput[],
  surface: SlabSurface,
): JoinedValleyLine[] {
  const prepared = inputs.map(prepare),
    partitions = prepared.map((entry) =>
      entry.usable ? partitionOf(entry, sideOf(entry, surface)) : null,
    ),
    boxes = partitions.map((partition) => (partition ? cellBoxes(partition) : null)),
    lines: JoinedValleyLine[] = []
  for (let i = 0; i < inputs.length; i += 1)
    for (let j = i + 1; j < inputs.length; j += 1) {
      const first = partitions[i],
        second = partitions[j],
        firstBoxes = boxes[i],
        secondBoxes = boxes[j]
      if (!first || !second || !firstBoxes || !secondBoxes) continue
      // A cell of the first clipped to a cell of the second keeps only points of both (the second
      // grown by `EPS`): slabs or cells whose boxes lie apart share nothing (`shared` is empty).
      if (boxesApart(firstBoxes.ownAll, 0, secondBoxes.grownAll, 0)) continue
      const groups = new Map<
        string,
        { faces: [string, string]; segments: { a: Point2; b: Point2 }[] }
      >()
      for (let ci = 0; ci < first.cells.length; ci += 1) {
        const cell = first.cells[ci]
        if (boxesApart(firstBoxes.own, ci, secondBoxes.grownAll, 0)) continue
        for (let oi = 0; oi < second.cells.length; oi += 1) {
          if (boxesApart(firstBoxes.own, ci, secondBoxes.grown, oi)) continue
          const other = second.cells[oi]
          const p = first.planes[cell.plane],
            q = second.planes[other.plane],
            a = p.a - q.a,
            b = p.b - q.b,
            c = p.c - q.c,
            gradient = Math.hypot(a, b)
          if (gradient < FLAT_GRADIENT) continue
          const shared = clipConvex(
            ringPoints(first.points, cell.ring),
            ringPoints(second.points, other.ring),
          )
          if (shared.length < 3) continue
          const hit = lineInConvex(shared, (point) => (a * point.x + b * point.y + c) / gradient)
          if (!hit) continue
          const middle = { x: (hit[0].x + hit[1].x) / 2, y: (hit[0].y + hit[1].y) / 2 },
            highest = joinedSurfaceAt(inputs, surface, middle)
          if (highest === null || Math.abs(highest - planeZ(p, middle)) > EPS) continue
          const faces: [string, string] = [faceId(p), faceId(q)],
            key = `${i}.${faces[0]}|${j}.${faces[1]}`,
            group = groups.get(key)
          if (group) group.segments.push({ a: hit[0], b: hit[1] })
          else groups.set(key, { faces, segments: [{ a: hit[0], b: hit[1] }] })
        }
      }
      for (const [key, group] of groups)
        mergeCollinear(group.segments).forEach((segment, piece) => {
          const z = (point: Point2) => joinedSurfaceAt(inputs, surface, point) ?? 0
          lines.push({
            id: piece === 0 ? key : `${key}#${piece}`,
            kind: 'valley',
            a: [segment.a.x, segment.a.y, z(segment.a)],
            b: [segment.b.x, segment.b.y, z(segment.b)],
            slabs: [i, j],
            faces: group.faces,
          })
        })
    }
  return lines
}
