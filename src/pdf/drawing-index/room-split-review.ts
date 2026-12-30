/**
 * Split in the review of Detect rooms and walls: one proposed room becomes two at its narrowest
 * place, Merge's opposite. Pure, page mm.
 *
 * - **The cut** (`narrowestCut`): a straight line inside the outline from a corner to another corner
 *   or square to an edge, the shortest for the area it takes off (length over the smaller part), so
 *   a doorway between two halves wins over the mouth of a closet. Both parts hold at least
 *   `splitMinM2` and `splitMinShare` of the room; a room with several tags is cut between them. A
 *   line through a hole (a column) is not taken.
 * - Net and Gross area are cut together: the net outline's cut, drawn on to the gross one.
 * - Each part is named by the tag in it; the room's own name stays where it stands.
 */
import { PDF_ROOM_WALLS } from '../../config/pdf-rooms-policy'
import type { Point2 } from '../../geometry/vec2'
import type { FaceSegment } from '../drawing/face-map'
import { ringArea, ringHolds } from '../drawing/region-raster'
import {
  labelClearOf,
  METRIC_ROOM_FORMAT,
  regionM2,
  type RoomProposal,
  type RoomTextFormat,
  UNNAMED_ROOM,
} from './room-review'

type Region = { outer: Point2[]; holes: Point2[][] }

const EPS = 1e-6
const cross = (o: Point2, a: Point2, b: Point2) =>
  (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y)

/** Whether segments pq and ab cross at a point inside both. */
const crosses = (p: Point2, q: Point2, a: Point2, b: Point2) =>
  cross(p, q, a) * cross(p, q, b) < -EPS && cross(a, b, p) * cross(a, b, q) < -EPS

/** The ring cut from `a` on edge `i` to `b` on edge `j` (`i` ≤ `j`), as its two rings. */
function cutRing(ring: readonly Point2[], i: number, a: Point2, j: number, b: Point2) {
  const tidy = (points: Point2[]) =>
    points.filter((p, k) => distance(p, points[(k + 1) % points.length]) > 1e-4)
  return [
    tidy([a, ...ring.slice(i + 1, j + 1), b]),
    tidy([b, ...ring.slice(j + 1), ...ring.slice(0, i + 1), a]),
  ] as const
}

/** The cut of `region` (see the file comment), or null when it narrows nowhere. */
export function narrowestCut(
  region: Region,
  ratio: number,
  tags: readonly Point2[] = [],
): FaceSegment | null {
  const ring = region.outer
  const n = ring.length
  const turn = ringArea(ring) > 0 ? 1 : -1
  const total = regionM2(region, ratio)
  const least = Math.max(PDF_ROOM_WALLS.splitMinM2, PDF_ROOM_WALLS.splitMinShare * total)
  const all = [ring, ...region.holes]
  let best: { a: Point2; b: Point2; score: number } | null = null
  const consider = (i: number, j: number, b: Point2) => {
    const a = ring[i]
    const length = distance(a, b)
    if (length < EPS) return
    // Even with half the room each side it is no better.
    if (best && length / (total / 2) >= best.score) return
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    if (!ringHolds(ring, middle) || region.holes.some((hole) => ringHolds(hole, middle))) return
    for (const loop of all)
      for (let k = 0; k < loop.length; k++)
        if (crosses(a, b, loop[k], loop[(k + 1) % loop.length])) return
    const [p, q] = i <= j ? cutRing(ring, i, a, j, b) : cutRing(ring, j, b, i, a)
    if (p.length < 3 || q.length < 3) return
    const holesIn = (outer: Point2[]) => region.holes.filter((hole) => ringHolds(outer, hole[0]))
    const smaller = Math.min(
      regionM2({ outer: p, holes: holesIn(p) }, ratio),
      regionM2({ outer: q, holes: holesIn(q) }, ratio),
    )
    if (smaller < least) return
    if (tags.length > 1) {
      const inP = tags.filter((tag) => ringHolds(p, tag)).length
      if (!inP || inP === tags.length) return
    }
    const score = length / smaller
    if (!best || score < best.score) best = { a, b, score }
  }
  for (let i = 0; i < n; i++) {
    // From inner corners only: a narrow place has one on at least one side.
    if (cross(ring[(i + n - 1) % n], ring[i], ring[(i + 1) % n]) * turn >= -EPS) continue
    for (let j = 0; j < n; j++) {
      if (j === i || j === (i + n - 1) % n) continue
      const a = ring[j]
      const b = ring[(j + 1) % n]
      const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2
      if (l2 < EPS) continue
      const t = ((ring[i].x - a.x) * (b.x - a.x) + (ring[i].y - a.y) * (b.y - a.y)) / l2
      if (t > 0 && t < 1) consider(i, j, { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) })
      consider(i, j, a)
    }
  }
  return best && { a: (best as FaceSegment).a, b: (best as FaceSegment).b }
}

/** `region` cut along `cut`, drawn on to its outline; null when that makes no two parts. */
export function splitRegion(region: Region, cut: FaceSegment): [Region, Region] | null {
  const ring = region.outer
  const length = distance(cut.a, cut.b)
  if (length < EPS) return null
  const u = { x: (cut.b.x - cut.a.x) / length, y: (cut.b.y - cut.a.y) / length }
  // The outline's crossings of the cut's line: the nearest to each of its ends.
  const hits: { at: Point2; edge: number; t: number }[] = []
  for (let k = 0; k < ring.length; k++) {
    const p = ring[k]
    const q = ring[(k + 1) % ring.length]
    const dp = (p.x - cut.a.x) * u.y - (p.y - cut.a.y) * u.x
    const dq = (q.x - cut.a.x) * u.y - (q.y - cut.a.y) * u.x
    if (Math.abs(dp - dq) < EPS || dp * dq > EPS) continue
    const s = Math.min(1, Math.max(0, dp / (dp - dq)))
    const at = { x: p.x + s * (q.x - p.x), y: p.y + s * (q.y - p.y) }
    hits.push({ at, edge: k, t: (at.x - cut.a.x) * u.x + (at.y - cut.a.y) * u.y })
  }
  const middle = length / 2
  const from = hits.filter((hit) => hit.t < middle).sort((a, b) => b.t - a.t)[0]
  const to = hits.filter((hit) => hit.t > middle).sort((a, b) => a.t - b.t)[0]
  if (!from || !to) return null
  const [first, last] = from.edge <= to.edge ? [from, to] : [to, from]
  const [p, q] = cutRing(ring, first.edge, first.at, last.edge, last.at)
  if (p.length < 3 || q.length < 3) return null
  const ccw = (points: Point2[]) => (ringArea(points) > 0 ? points : [...points].reverse())
  return [p, q].map((outer) => ({
    outer: ccw(outer),
    holes: region.holes.filter((hole) => ringHolds(outer, hole[0])),
  })) as [Region, Region]
}

export type RoomSplit =
  | { proposals: RoomProposal[]; replaced: string[]; parts: string[] }
  | { refusal: string }

/** The proposals with the room of `id` cut in two, in Net and Gross area alike. */
export function splitRoomProposal(
  proposals: readonly RoomProposal[],
  id: string,
  format: RoomTextFormat = METRIC_ROOM_FORMAT,
): RoomSplit {
  const refusal = 'This room narrows nowhere, so there is no place to split it.'
  const picked = proposals.find((proposal) => proposal.id === id)
  if (picked?.geometry.kind !== 'areas' || !picked.roomIds)
    return { refusal: 'Select a room to split.' }
  const rooms = new Set(picked.roomIds)
  const same = proposals.filter((proposal) => proposal.roomIds?.some((room) => rooms.has(room)))
  const inner = same.find((proposal) => proposal.output === 'net') ?? picked
  if (inner.geometry.kind !== 'areas') return { refusal }
  const tags = inner.tags ?? []
  const [region] = inner.geometry.regions
  const cut = narrowestCut(region, inner.ratio, tags) ?? null
  if (!cut) return { refusal }
  const side = (p: Point2) => Math.sign(cross(cut.a, cut.b, p)) || 1
  const replaced = new Map<string, RoomProposal[]>()
  for (const proposal of same) {
    if (proposal.geometry.kind !== 'areas') return { refusal }
    const parts = splitRegion(proposal.geometry.regions[0], cut)
    if (!parts) return { refusal }
    // The same part first in every output: the one left of the cut where it is made.
    const at = { x: (cut.a.x + cut.b.x) / 2, y: (cut.a.y + cut.b.y) / 2 }
    const step = 0.05 / distance(cut.a, cut.b)
    const left = {
      x: at.x - (cut.b.y - cut.a.y) * step,
      y: at.y + (cut.b.x - cut.a.x) * step,
    }
    if (side(left) > 0 !== ringHolds(parts[0].outer, left)) parts.reverse()
    replaced.set(
      proposal.id,
      parts.map((part, k) => {
        const inside = tags.filter((tag) => ringHolds(part.outer, tag))
        const holdsName = proposal.nameAt && ringHolds(part.outer, proposal.nameAt)
        const subject = holdsName ? proposal.subject : (inside[0]?.text ?? null)
        const nameAt = holdsName ? proposal.nameAt : inside[0]
        const m2 = regionM2(part, proposal.ratio)
        const roomId = `${proposal.roomIds!.join('+')}/${k + 1}`
        const {
          labelAt: _label,
          tags: _tags,
          nameAt: _name,
          mergedFrom: _merged,
          ...rest
        } = proposal
        return {
          ...rest,
          id: `${proposal.output}|${roomId}`,
          text: `${subject ?? UNNAMED_ROOM} · ${format.area(m2)}`,
          subject,
          // Cut by the user.
          level: 'medium' as const,
          reasons: [],
          geometry: { kind: 'areas' as const, regions: [part] },
          quantity: m2,
          roomIds: [roomId],
          touching: [`${proposal.roomIds!.join('+')}/${2 - k}`, ...(proposal.touching ?? [])],
          openings: { virtualDoors: [cut], chords: [], doors: [] },
          passRooms: proposal.passRooms ?? proposal.roomIds,
          ...labelClearOf(part.outer, nameAt),
          ...(nameAt ? { nameAt: { x: nameAt.x, y: nameAt.y } } : {}),
          ...(inside.length > 1 ? { tags: inside } : {}),
        }
      }),
    )
  }
  return {
    proposals: proposals.flatMap((proposal) => replaced.get(proposal.id) ?? [proposal]),
    replaced: [...replaced.keys()],
    parts: [...replaced.values()].flat().map((proposal) => proposal.id),
  }
}
