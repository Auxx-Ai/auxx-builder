/**
 * Framing read from a plan (improvement log IL-70, `read_framing`): the beams DI-12 places from
 * their tags (`./beam-edges.ts`) with the columns at their ends or along them. A column is a
 * filled shape or a small closed rectangle (the obstacles `beamLinesOf` reads) that the beam's
 * strip runs into at an end, or that touches the strip between its ends (a beam running past or
 * over a column). A long narrow shape is a wall, listed too (a beam framing into a wall). Pure,
 * page millimetres.
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import type { BeamObstacle, PlacedBeam } from './beam-edges'

/** Tolerances, paper mm unless said otherwise. */
export const FRAMING_SEARCH = Object.freeze({
  /** A shape this close past a beam's end (plus a quarter of its width) is at that end. */
  endMm: 0.6,
  /** A shape this close beside the strip touches it along the beam. */
  besideMm: 0.4,
  /** Longer than this many times its width, a shape is a wall, not a column. */
  wallElongation: 4,
  /** Shapes larger than this (real mm, longer side) are no columns or walls of the beam. */
  maxRealMm: 12_000,
})

/** A column or wall at a beam. */
export interface FramingSupport {
  /** At the beam's start or end (its centre line's ends), or touching it between them. */
  at: 'start' | 'end' | 'along'
  kind: 'column' | 'wall'
  centre: Point2
  box: PdfBox
  /** Sides of its box in the beam's frame: across and along it, paper mm. */
  acrossMm: number
  alongMm: number
  /** Index into the obstacles given. */
  obstacle: number
}

/** The beam's frame: origin at `from`, `u` along to `to`, `n` across. */
function frameOf(beam: PlacedBeam) {
  const dx = beam.to.x - beam.from.x
  const dy = beam.to.y - beam.from.y
  const length = Math.hypot(dx, dy)
  const u = length > 1e-9 ? { x: dx / length, y: dy / length } : { x: 1, y: 0 }
  return { o: beam.from, u, n: { x: -u.y, y: u.x }, length }
}

/**
 * The columns and walls at `beam`'s ends or along it, among `obstacles` (filled shapes and closed
 * rectangles of the page). `ratio` (real mm per paper mm) leaves out shapes too large to be one.
 */
export function supportsOfBeam(
  beam: PlacedBeam,
  obstacles: readonly BeamObstacle[],
  ratio: number | null = null,
): FramingSupport[] {
  const f = frameOf(beam)
  const half = beam.widthPaperMm / 2
  const endReach = FRAMING_SEARCH.endMm + beam.widthPaperMm / 4
  const beside = FRAMING_SEARCH.besideMm
  const reach = endReach + half
  const box = {
    minX: Math.min(beam.from.x, beam.to.x) - reach,
    minY: Math.min(beam.from.y, beam.to.y) - reach,
    maxX: Math.max(beam.from.x, beam.to.x) + reach,
    maxY: Math.max(beam.from.y, beam.to.y) + reach,
  }
  const out: FramingSupport[] = []
  obstacles.forEach((obstacle, k) => {
    const b = obstacle.box
    if (b.maxX < box.minX || b.minX > box.maxX || b.maxY < box.minY || b.minY > box.maxY) return
    let s0 = Infinity
    let s1 = -Infinity
    let t0 = Infinity
    let t1 = -Infinity
    for (const p of obstacle.points) {
      const dx = p.x - f.o.x
      const dy = p.y - f.o.y
      const s = dx * f.u.x + dy * f.u.y
      const t = dx * f.n.x + dy * f.n.y
      s0 = Math.min(s0, s)
      s1 = Math.max(s1, s)
      t0 = Math.min(t0, t)
      t1 = Math.max(t1, t)
    }
    const alongMm = s1 - s0
    const acrossMm = t1 - t0
    const longer = Math.max(alongMm, acrossMm)
    if (ratio && longer * ratio > FRAMING_SEARCH.maxRealMm) return
    // The shape must overlap the strip across (or lie within `beside` of an edge).
    if (t1 < -half - beside || t0 > half + beside) return
    // A shape no wider across than the strip and lying along it is the beam's own fill.
    if (t0 >= -half - 0.05 && t1 <= half + 0.05 && s0 <= 0.05 && s1 >= f.length - 0.05) return
    // At an end: it reaches that end and not the other (a shape running the beam's length beside
    // it is along it); between them: anything touching the strip.
    const atStart = s1 >= -endReach && s0 <= endReach
    const atEnd = s0 <= f.length + endReach && s1 >= f.length - endReach
    if (s1 < -endReach || s0 > f.length + endReach) return
    const at: FramingSupport['at'] =
      atStart && !atEnd ? 'start' : atEnd && !atStart ? 'end' : 'along'
    const shorter = Math.min(alongMm, acrossMm)
    const kind =
      shorter > 1e-9 && longer / shorter > FRAMING_SEARCH.wallElongation ? 'wall' : 'column'
    out.push({
      at,
      kind,
      centre: { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 },
      box: b,
      acrossMm,
      alongMm,
      obstacle: k,
    })
  })
  const order = { start: 0, along: 1, end: 2 } as const
  return out.sort((a, b) => order[a.at] - order[b.at])
}
