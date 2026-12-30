/**
 * Generated outlines come clean: the paint bucket, region and room detection, the agent's area
 * tools and the overlay results (Combine with gaps, Subtract) run the shared safe cleanup on the
 * loops they make, at `PDF_SIMPLIFY`'s safe tolerances. Only doubled nodes and nodes on a straight
 * line go; arcs stay, a loop keeps at least three nodes, and two edges with different data (edge
 * tags, fields, justification) are not merged.
 */
import { PDF_SIMPLIFY } from '../../config/pdf-policy'
import { simplifyChain } from '../../geometry/sketch/simplify'
import type { Point2 } from '../../geometry/vec2'

type EdgeData = { bulge?: number; edgeTags?: unknown; fields?: unknown; justification?: unknown }

const sameData = (a: EdgeData, b: EdgeData) =>
  JSON.stringify([a.edgeTags, a.fields, a.justification]) ===
  JSON.stringify([b.edgeTags, b.fields, b.justification])

/** `vertices` (a closed loop, in page mm) without doubled nodes and nodes on a straight line. */
export function cleanGeneratedLoop<V extends Point2>(vertices: readonly V[]): V[] {
  if (vertices.length <= 3) return [...vertices]
  return simplifyChain(
    { vertices, closed: true },
    {
      deviationMm: PDF_SIMPLIFY.safeDeviationMm,
      mergeDistanceMm: PDF_SIMPLIFY.mergeDistanceMm,
      canMerge: (before, node) =>
        sameData(vertices[before] as EdgeData, vertices[node] as EdgeData),
    },
  ).chain.vertices
}
