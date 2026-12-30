/**
 * The smooth seams of a roof's round eaves as its solids carry them (`SlabMesh.smooth`,
 * `JoinSource.smooth`): the plan directions of the two faces at each seam. A boolean cut or a join
 * rebuilds a mesh's vertices and triangles but keeps its face normals, so a seam is told by the
 * normals that meet at an edge, never by a position or a face id.
 */
import { isSmoothFacePair } from '../model/slope'
import { slabFaceLines, type SlabSurfaceInput } from './slab-surface'
import { signedArea } from './vec2'

/** Per seam the unit plan directions its two faces slope down to: x, y, x, y. Plain numbers. */
export type SmoothSeams = readonly (readonly [number, number, number, number])[]

type Normal = readonly number[]

/** Directions this close (cosine, about 1°) are one face's; facets turn by more than 5°. */
const SAME_DIRECTION = Math.cos((1 * Math.PI) / 180)
const SAME_TILT = 0.02

const seamsOfInput = new WeakMap<SlabSurfaceInput, SmoothSeams>()
const NO_SEAMS: SmoothSeams = []

/** The seams of a slab with `smoothPairs`, once per input; none for any other slab. */
export function smoothSeamsOf(input: SlabSurfaceInput): SmoothSeams {
  if (!input.smoothPairs?.size) return NO_SEAMS
  let seams = seamsOfInput.get(input)
  if (!seams) {
    // A sloped edge's face falls away square to the edge, out of the outline or into a courtyard,
    // below and above a break alike (`e3`, `h0.3`, and with `ABOVE_MARK`).
    const direction = (faceId: string): [number, number] => {
      const [, hole, edge] = /^(?:e|h(\d+)\.)(\d+)/.exec(faceId)!
      const ring = hole === undefined ? input.outer : input.holes![Number(hole)],
        outward = signedArea(ring) >= 0 === (hole === undefined) ? 1 : -1
      const i = Number(edge),
        a = ring[i],
        b = ring[(i + 1) % ring.length],
        length = Math.hypot(b.x - a.x, b.y - a.y) || 1
      const round = (value: number) => Math.round((value / length) * outward * 1e6) / 1e6
      return [round(b.y - a.y), round(a.x - b.x)]
    }
    const found = new Map<string, readonly [number, number, number, number]>()
    for (const surface of ['top', 'underside'] as const)
      for (const { faces } of slabFaceLines(input, surface))
        if (faces.length === 2 && isSmoothFacePair(input.smoothPairs, faces[0], faces[1])) {
          // The two slopes of a round eave face the same ways: one seam tells both.
          const seam = [...direction(faces[0]), ...direction(faces[1])] as const
          found.set(seam.join(), seam)
        }
    seamsOfInput.set(input, (seams = [...found.values()]))
  }
  return seams
}

/**
 * Whether faces with unit normals `a` and `b` meet at one of `seams`: on the top, the underside or
 * the fascia (plumb or square) of the two faces of a seam, which all tilt alike and look along the
 * faces' directions, or against them from below.
 */
export function meetSmoothly(seams: SmoothSeams | undefined, a: Normal, b: Normal): boolean {
  if (!seams?.length || Math.abs(a[2] - b[2]) > SAME_TILT) return false
  const la = Math.hypot(a[0], a[1]),
    lb = Math.hypot(b[0], b[1])
  if (la < 1e-3 || lb < 1e-3) return false
  const along = (n: Normal, length: number, x: number, y: number) => {
    const dot = (n[0] * x + n[1] * y) / length
    return dot >= SAME_DIRECTION ? 1 : dot <= -SAME_DIRECTION ? -1 : 0
  }
  return seams.some(([px, py, qx, qy]) => {
    const ap = along(a, la, px, py)
    if (ap && ap === along(b, lb, qx, qy)) return true
    const aq = along(a, la, qx, qy)
    return aq !== 0 && aq === along(b, lb, px, py)
  })
}
