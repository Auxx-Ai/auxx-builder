/**
 * Areas and perimeters as filled regions (schema 16), as pure functions over
 * `PdfMeasureRegionGeometry.loops`: the builder's loop analysis (`analyzeLoops`,
 * `src/geometry/sketch/loops.ts`, the filled region's and the floor's) decides validity and
 * nesting, so a PDF area follows the same rules as a filled region:
 *
 * - every loop closed (implicitly), three points at least (two with an arc), a nonzero area, not
 *   crossing itself;
 * - no two loops crossing, overlapping, sharing a segment or touching;
 * - nesting by depth with the even-odd rule: a loop inside an even number of loops bounds a filled
 *   part from outside (**outer**), one inside an odd number bounds a hole (**inner**); neither the
 *   order of the loops nor their winding matters.
 *
 * Page mm. The analysis of a loops array is cached by its identity (saved geometry is never changed
 * in place).
 */
import { analyzeLoops, type LoopAnalysis, type SketchErrorKind } from '../../geometry/sketch/loops'
import type { SketchLoop, SketchVertex } from '../../model/sketch'
import type { PdfMeasureVertex } from './measurement'

/**
 * The private annotation keys Export writes beside `/Vertices` (the largest outline, A10) for the
 * other loops of an area or perimeter, read back by Import: the loops as `/Vertices` writes points
 * (arcs as chords), and one bulge per saved vertex of each (`ARC_BULGES_KEY`'s convention). Other
 * readers ignore them.
 */
export const REGION_LOOPS_KEY = 'AuxxLoops'
export const REGION_LOOP_BULGES_KEY = 'AuxxLoopBulges'

/** The tolerance of the region analysis, page mm (validation only, never a snap distance). */
export const REGION_TOLERANCE_MM = 1e-6

export const REGION_EMPTY_MESSAGE = 'Draw an outline first.'
export const REGION_TOO_FEW_MESSAGE = 'An outline needs at least three points.'
export const REGION_CROSSING_MESSAGE = 'Outlines cannot cross themselves or each other.'
export const REGION_OVERLAP_MESSAGE = 'Outlines cannot overlap or share a segment.'
export const REGION_TOUCHING_MESSAGE = 'Outlines cannot touch.'
export const REGION_ZERO_AREA_MESSAGE = 'An outline needs an area.'

/** The PDF wording of each analysis error. */
const MESSAGES: Readonly<Record<SketchErrorKind, string>> = Object.freeze({
  empty: REGION_EMPTY_MESSAGE,
  'open-chain': REGION_TOO_FEW_MESSAGE,
  branch: REGION_CROSSING_MESSAGE,
  'too-few-vertices': REGION_TOO_FEW_MESSAGE,
  crossing: REGION_CROSSING_MESSAGE,
  overlap: REGION_OVERLAP_MESSAGE,
  touching: REGION_TOUCHING_MESSAGE,
  'zero-area': REGION_ZERO_AREA_MESSAGE,
})

const sketchLoopOf = (loop: readonly PdfMeasureVertex[], index: number): SketchLoop => ({
  id: `loop-${index}`,
  vertices: loop.map(
    (v, i): SketchVertex => ({
      id: `${index}:${i}`,
      x: v.x,
      y: v.y,
      ...(v.bulge ? { curve: { kind: 'arc' as const, bulge: v.bulge } } : {}),
    }),
  ),
})

const analyses = new WeakMap<readonly (readonly PdfMeasureVertex[])[], LoopAnalysis>()

/** The builder's analysis of the loops (cached by the array's identity). */
export function regionAnalysis(loops: readonly (readonly PdfMeasureVertex[])[]): LoopAnalysis {
  let analysis = analyses.get(loops)
  if (!analysis) {
    analysis = analyzeLoops(loops.map(sketchLoopOf), REGION_TOLERANCE_MM)
    analyses.set(loops, analysis)
  }
  return analysis
}

/** Why the loops are no filled region (the first problem of each kind, in the builder's order). */
export function regionIssues(loops: readonly (readonly PdfMeasureVertex[])[]): string[] {
  const analysis = regionAnalysis(loops)
  if (analysis.valid) return []
  const issues: string[] = []
  for (const error of analysis.errors) {
    const message = MESSAGES[error.kind]
    if (!issues.includes(message)) issues.push(message)
  }
  return issues
}

/** Each loop's depth: how many loops lie around it (even: outer, odd: inner). */
export const regionDepths = (loops: readonly (readonly PdfMeasureVertex[])[]): number[] =>
  regionAnalysis(loops).loops.map((loop) => loop.depth)

/** Whether loop `index` bounds a filled part from outside (even depth). */
export const isOuterLoop = (
  loops: readonly (readonly PdfMeasureVertex[])[],
  index: number,
): boolean => (regionAnalysis(loops).loops[index]?.depth ?? 0) % 2 === 0

/** The index of the loop directly around loop `index` (depth one less), or null at depth 0. */
export function regionParentIndex(
  loops: readonly (readonly PdfMeasureVertex[])[],
  index: number,
): number | null {
  const entries = regionAnalysis(loops).loops
  const parent = entries[index]?.parentLoopId
  if (!parent) return null
  const at = entries.findIndex((entry) => entry.loop.id === parent)
  return at < 0 ? null : at
}

/** The filled area (even-odd), page mm², never below 0. */
export function regionFilledArea(loops: readonly (readonly PdfMeasureVertex[])[]): number {
  return Math.max(0, regionAnalysis(loops).netArea)
}

/** The index of the loop with the largest area (Export's `/Vertices`, labels); 0 when empty. */
export function largestLoopIndex(loops: readonly (readonly PdfMeasureVertex[])[]): number {
  const entries = regionAnalysis(loops).loops
  let best = 0
  for (let i = 1; i < entries.length; i += 1) if (entries[i].area > entries[best].area) best = i
  return best
}

/**
 * The filled parts: each outer loop with the inner loops directly inside it (its holes), by index.
 * An island inside a hole is a filled part of its own.
 */
export function regionFilledParts(
  loops: readonly (readonly PdfMeasureVertex[])[],
): { outer: number; holes: number[] }[] {
  const entries = regionAnalysis(loops).loops
  const indexById = new Map(entries.map((entry, index) => [entry.loop.id, index]))
  return entries.flatMap((entry, index) =>
    entry.depth % 2 === 0
      ? [
          {
            outer: index,
            holes: entries.flatMap((child, childIndex) =>
              child.depth % 2 === 1 &&
              child.parentLoopId !== null &&
              indexById.get(child.parentLoopId) === index
                ? [childIndex]
                : [],
            ),
          },
        ]
      : [],
  )
}

/** Copies of loops (bulges kept), for writers. */
export const copyLoops = (loops: readonly (readonly PdfMeasureVertex[])[]): PdfMeasureVertex[][] =>
  loops.map((loop) => loop.map((v) => ({ ...v })))
