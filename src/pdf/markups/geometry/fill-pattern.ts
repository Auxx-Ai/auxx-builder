/**
 * A markup's fill pattern as geometry: the builder's drafting pattern (`model/fill-patterns.ts`)
 * over an outline in page mm, clipped to it by the even-odd rule (holes and islands included),
 * anchored at the page origin (H5) so adjacent markups with one hatch share their lines.
 * Renderer-free: the page layer and thumbnails draw it through the batch
 * (`render/fill-pattern-batch.ts`), and export can write the same segments into an appearance
 * stream.
 */
import {
  type FillPatternBox,
  fillPatternDotRadius,
  fillPatternElements,
  fillPatternParams,
} from '../../../model/fill-patterns'
import type { Point2 } from '../../../geometry/vec2'
import type { PdfFillPattern } from '../../model/markup'

/**
 * The drawn form of a fill pattern over an outline: nothing (no outline), a flat tint of the pattern
 * color at `coverage` (a pattern with more elements than the shared limit), or the clipped hatch.
 * `pairs` are segments `[a, b, a, b, …]`; `dots` dot centers of radius `dotRadiusMm`.
 */
export type FillPatternGeometry =
  | { kind: 'none' }
  | { kind: 'tint'; coverage: number }
  | {
      kind: 'hatch'
      pairs: Point2[]
      dots: Point2[]
      dotRadiusMm: number
      /** The pattern's spacing, page mm (what the too-dense rule reads on screen). */
      spacingMm: number
    }

/** The box around `rings`, or null when they hold no point. */
function ringsBox(rings: readonly (readonly Point2[])[]): FillPatternBox | null {
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const ring of rings)
    for (const p of ring) {
      if (p.x < minX) minX = p.x
      if (p.y < minY) minY = p.y
      if (p.x > maxX) maxX = p.x
      if (p.y > maxY) maxY = p.y
    }
  return minX <= maxX && minY <= maxY ? { minX, minY, maxX, maxY } : null
}

/**
 * The parameters along the line through `origin` in direction `dir` (unit) where it crosses the
 * rings' edges, sorted: between the 1st and 2nd, the 3rd and 4th, … the line runs inside by the
 * even-odd rule. Edges count half-open on the line's side, so a vertex on the line counts once.
 */
function lineCrossings(
  rings: readonly (readonly Point2[])[],
  origin: Point2,
  dir: Point2,
): number[] {
  const nx = -dir.y
  const ny = dir.x
  const out: number[] = []
  for (const ring of rings) {
    const n = ring.length
    if (n < 3) continue
    let p = ring[n - 1]
    let pu = (p.x - origin.x) * nx + (p.y - origin.y) * ny
    for (let i = 0; i < n; i++) {
      const q = ring[i]
      const qu = (q.x - origin.x) * nx + (q.y - origin.y) * ny
      if (pu > 0 !== qu > 0) {
        const t = pu / (pu - qu)
        const x = p.x + (q.x - p.x) * t
        const y = p.y + (q.y - p.y) * t
        out.push((x - origin.x) * dir.x + (y - origin.y) * dir.y)
      }
      p = q
      pu = qu
    }
  }
  return out.sort((a, b) => a - b)
}

/** Appends the parts of segment `a`–`b` inside the rings (even-odd) to `pairs`. */
function clipSegment(
  rings: readonly (readonly Point2[])[],
  a: Point2,
  b: Point2,
  pairs: Point2[],
): void {
  const length = Math.hypot(b.x - a.x, b.y - a.y)
  if (!(length > 0)) return
  const dir = { x: (b.x - a.x) / length, y: (b.y - a.y) / length }
  const crossings = lineCrossings(rings, a, dir)
  for (let i = 0; i + 1 < crossings.length; i += 2) {
    const t0 = Math.max(0, crossings[i])
    const t1 = Math.min(length, crossings[i + 1])
    if (t1 - t0 <= 1e-9) continue
    pairs.push(
      { x: a.x + dir.x * t0, y: a.y + dir.y * t0 },
      { x: a.x + dir.x * t1, y: a.y + dir.y * t1 },
    )
  }
}

/** Whether `p` lies inside the rings by the even-odd rule. */
function insideRings(rings: readonly (readonly Point2[])[], p: Point2): boolean {
  let inside = false
  for (const ring of rings) {
    const n = ring.length
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const a = ring[i]
      const b = ring[j]
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x)
        inside = !inside
    }
  }
  return inside
}

/**
 * `pattern` over the outline `rings` (closed, no repeated first point; every loop of the shape,
 * filled by the even-odd rule so holes stay open), in page mm. Line families are clipped per line
 * (exact, a few crossings each); motif strokes per stroke; dots kept when their center is inside.
 * Pure and deterministic: the same pattern gives the same lines wherever the outline lies, so two
 * outlines meeting along an edge show one continuous hatch.
 */
export function fillPatternGeometry(
  rings: readonly (readonly Point2[])[],
  pattern: Pick<PdfFillPattern, 'pattern' | 'spacingMm' | 'angleDeg'>,
): FillPatternGeometry {
  const box = ringsBox(rings)
  if (!box) return { kind: 'none' }
  const params = fillPatternParams(pattern.pattern, pattern.spacingMm, pattern.angleDeg)
  const elements = fillPatternElements(params, box)
  if (elements.kind === 'none') return { kind: 'none' }
  // Drafting patterns never describe `solid`; a solid paint would be the fill color's job.
  if (elements.kind === 'solid') return { kind: 'tint', coverage: 1 }
  if (elements.kind === 'tint') return elements
  const pairs: Point2[] = []
  for (const [a, b] of elements.lines) clipSegment(rings, a, b, pairs)
  return {
    kind: 'hatch',
    pairs,
    dots: elements.dots.filter((p) => insideRings(rings, p)),
    dotRadiusMm: fillPatternDotRadius(pattern.spacingMm),
    spacingMm: pattern.spacingMm,
  }
}
