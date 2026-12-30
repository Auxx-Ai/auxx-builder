/**
 * Consumer policy and live validation for sketch tools and edit sessions. The engine knows no
 * record types: each consumer (detail lines, filled regions, later floors/walls) declares what it
 * allows and how its geometry is validated; highlights and messages are shared.
 */
import { NUMERIC_TOLERANCE_MM } from '../../config/editor-policy'
import type { Point2 } from '../../geometry/vec2'
import type { SketchLoop, SketchSegmentRef } from '../../model/sketch'
import {
  analyzeChains,
  chainMinimumVertexCount,
  chainSegments,
  filledPolygons,
  type LoopAnalysis,
  type SketchChain,
  type SketchError,
  type SketchErrorKind,
  zeroLengthSegments,
} from '../../geometry/sketch'

/**
 * The drawing tools: Line (`chain`), Rectangle, Circle, Arc, Ellipse (sketch curves), Spline and
 * Pick lines. The Axis tools are Line and Pick in their axis mode, and stay straight.
 */
export type SketchToolKind =
  | 'chain'
  | 'rectangle'
  | 'circle'
  | 'arc'
  | 'ellipse'
  | 'spline'
  | 'pick'

/**
 * The drawing tools that draw circular and elliptical curves (sketch curves): offered by every
 * consumer that offers curves, family profiles included. Spline is not one of them: family geometry
 * holds no splines (SPLB2) and the PDF app's sketch has none.
 */
export const SKETCH_CURVE_TOOLS = [
  'circle',
  'arc',
  'ellipse',
] as const satisfies readonly SketchToolKind[]
/** A curve drawing tool an editor action starts (`SKETCH_CURVE_ACTIONS`): the curves and Spline. */
export type SketchCurveToolKind = (typeof SKETCH_CURVE_TOOLS)[number] | 'spline'

/**
 * The editor actions (menu, command search) that start a curve tool: `sketch-<kind>`. Inside a
 * sketch session they switch the session's tool; elsewhere they start Detail line with it.
 */
export const SKETCH_CURVE_ACTIONS: Readonly<Record<string, SketchCurveToolKind>> = Object.freeze({
  'sketch-circle': 'circle',
  'sketch-arc': 'arc',
  'sketch-ellipse': 'ellipse',
  'sketch-spline': 'spline',
})

/** The drawing tools' names on buttons, menus and command search. */
export const SKETCH_TOOL_LABELS: Readonly<Record<SketchToolKind, string>> = Object.freeze({
  chain: 'Line',
  rectangle: 'Rectangle',
  circle: 'Circle',
  arc: 'Arc',
  ellipse: 'Ellipse',
  spline: 'Spline',
  pick: 'Pick lines',
})

/**
 * The drawing tools without Spline, in toolbar order: Line, Rectangle, the curves, Pick lines. The
 * PDF app's sketch takes these (it has no splines).
 */
export const SKETCH_DRAWING_TOOLS = [
  'chain',
  'rectangle',
  ...SKETCH_CURVE_TOOLS,
  'pick',
] as const satisfies readonly SketchToolKind[]

/**
 * The builder's model and annotation sketches' drawing tools (detail lines, filled regions,
 * floors, roofs, ceilings, joist systems, soffits): Line, Rectangle, the curves, Spline after
 * Ellipse (SPL9), Pick lines.
 */
export const MODEL_SKETCH_DRAWING_TOOLS = [
  'chain',
  'rectangle',
  ...SKETCH_CURVE_TOOLS,
  'spline',
  'pick',
] as const satisfies readonly SketchToolKind[]

export type SketchIssueKind = SketchErrorKind | 'nested' | 'open-not-allowed' | 'zero-length'

export interface SketchIssue {
  kind: SketchIssueKind
  segments: SketchSegmentRef[]
  points: Point2[]
  message: string
}

export interface SketchValidation {
  valid: boolean
  /** Ordered; the first issue is the one to show in the viewport error overlay. */
  issues: SketchIssue[]
  /** Deduplicated offending segments across all issues (for error-colored highlights). */
  offending: SketchSegmentRef[]
  /** Loose open-chain ends (marker positions). */
  looseEnds: Point2[]
  /** Loop analysis when the policy assembles loops. */
  analysis?: LoopAnalysis & { segmentSources: Record<string, Record<string, SketchSegmentRef>> }
  /** Best-effort fill of the currently valid loops (empty when nothing can be filled safely). */
  fill: { shell: Point2[]; holes: Point2[][] }[]
}

export interface SketchPolicy {
  /** Tools offered while this consumer is active; the first is the default. */
  tools: readonly SketchToolKind[]
  /**
   * Pick walls is offered beside Pick lines (floors and joist systems): the pick tool's walls mode,
   * whose edges are locked to the picked wall. Needs 'pick' in `tools`. `'copy'` (Edit crop): the
   * picked wall faces are plain copies, without lock intents.
   */
  pickWalls?: boolean | 'copy'
  /**
   * The session has one axis line beside its geometry (a revolve): the chain of this id. The Axis
   * tools (the Line and Pick tools in their axis mode) write it, replacing the previous one.
   */
  axis?: { chainId: string }
  /**
   * Sketch dimensions (DI inside the session: the dimension tool, their selection and the typed
   * value that moves the geometry). On when absent; false turns the tool off for a consumer.
   */
  dimensions?: boolean
  /** Finished geometry may contain open chains (detail lines). */
  openChains: boolean
  /** Every chain must assemble into closed loops (regions, floors). */
  closedLoopsRequired: boolean
  /** Loops may nest (even-odd cutouts); when false any contained loop is an issue. */
  nesting: boolean
  /** Numeric tolerance for validation (never a screen snap distance). */
  toleranceMm?: number
  /**
   * How the session's Mode (Add, Subtract; `./core/shape-mode.ts`) reads the closed chains:
   * `even-odd` (absent) as one loop set; `per-chain` each chain a region of its own (Edit soffit),
   * so Subtract cuts each and Add never merges.
   */
  regions?: 'even-odd' | 'per-chain'
  /** Optional replacement for the default validation. */
  validate?: (chains: readonly SketchChain[]) => SketchValidation
  /**
   * A closed shape drawn in Separate mode that touches or crosses an outer outline is subtracted
   * from it as a notch (floors: a stair hole at the edge; `./core/shape-mode.ts`); `noun` words the
   * refusal of a hole that would split the outline ("floor").
   */
  notchHoles?: { noun: string }
  /**
   * Roof sketch lines: Outline, Opening, Courtyard, Wall line, Break replace Separate/Add/Subtract.
   */
  roofLines?: true
  /**
   * A form sketch (Extrusion, Revolve, Blend, Sweep path and profile): in 3D views, 3D snaps at any
   * distance from the sketch plane are projected onto it. Absent (floors, roofs, openings and every
   * other sketch): 3D snaps take only geometry on the sketch plane itself.
   */
  projectOffPlaneSnaps?: true
}

/** Detail-line style policy: open or closed chains, no loop assembly. */
export const OPEN_CHAIN_POLICY: SketchPolicy = Object.freeze({
  tools: MODEL_SKETCH_DRAWING_TOOLS,
  openChains: true,
  closedLoopsRequired: false,
  nesting: true,
})

/** Region/floor style policy: closed loops with even-odd nesting. */
export const CLOSED_LOOP_POLICY: SketchPolicy = Object.freeze({
  tools: MODEL_SKETCH_DRAWING_TOOLS,
  openChains: false,
  closedLoopsRequired: true,
  nesting: true,
})

const refKey = (ref: SketchSegmentRef) => `${ref.chainId}\u0000${ref.startVertexId}`

function finish(issues: SketchIssue[], extra: Partial<SketchValidation> = {}): SketchValidation {
  const offending = new Map<string, SketchSegmentRef>()
  for (const issue of issues) for (const ref of issue.segments) offending.set(refKey(ref), ref)
  return {
    valid: issues.length === 0,
    issues,
    offending: [...offending.values()],
    looseEnds: extra.looseEnds ?? [],
    analysis: extra.analysis,
    fill: extra.fill ?? [],
  }
}

const fromError = (error: SketchError): SketchIssue => ({
  kind: error.kind,
  segments: error.segments,
  points: error.points,
  message: error.message,
})

/** Validates chains under a policy (the policy's own `validate` wins when supplied). */
export function validateSketch(
  policy: SketchPolicy,
  chains: readonly SketchChain[],
): SketchValidation {
  if (policy.validate) return policy.validate(chains)
  const tolerance = policy.toleranceMm ?? NUMERIC_TOLERANCE_MM
  if (!policy.closedLoopsRequired) {
    const issues: SketchIssue[] = []
    const zero = chains.flatMap((chain) =>
      zeroLengthSegments(chain, tolerance).map((startVertexId) => ({
        chainId: chain.id,
        startVertexId,
      })),
    )
    if (zero.length)
      issues.push({
        kind: 'zero-length',
        segments: zero,
        points: [],
        message: 'Zero-length segments are not allowed',
      })
    const short = chains.filter((chain) => chain.vertices.length < chainMinimumVertexCount(chain))
    if (short.length)
      issues.push({
        kind: 'too-few-vertices',
        segments: short.flatMap((chain) =>
          chainSegments(chain).map((s) => ({ chainId: chain.id, startVertexId: s.startVertexId })),
        ),
        points: short.flatMap((chain) => chain.vertices.slice(0, 1)),
        message: 'A line needs at least two points',
      })
    const open = policy.openChains ? [] : chains.filter((chain) => !chain.closed)
    if (open.length)
      issues.push({
        kind: 'open-not-allowed',
        segments: open.flatMap((chain) =>
          chainSegments(chain).map((s) => ({ chainId: chain.id, startVertexId: s.startVertexId })),
        ),
        points: open.flatMap((chain) => [chain.vertices[0], chain.vertices.at(-1)!]),
        message: 'Lines must be closed',
      })
    return finish(issues, {
      looseEnds: open.flatMap((chain) => [
        { x: chain.vertices[0].x, y: chain.vertices[0].y },
        { x: chain.vertices.at(-1)!.x, y: chain.vertices.at(-1)!.y },
      ]),
    })
  }
  const analysis = analyzeChains(
    chains.map((chain) => ({ id: chain.id, vertices: chain.vertices, closed: chain.closed })),
    tolerance,
  )
  const issues = analysis.errors.map(fromError)
  if (!policy.nesting && analysis.valid) {
    const nested = analysis.loops.filter((loop) => loop.depth > 0)
    if (nested.length)
      issues.push({
        kind: 'nested',
        segments: nested.flatMap((entry) => loopRefs(entry.loop, analysis.segmentSources)),
        points: [],
        message: 'Loops cannot be placed inside other loops',
      })
  }
  const looseEnds = analysis.errors
    .filter((error) => error.kind === 'open-chain')
    .flatMap((error) => error.points)
  return finish(issues, {
    looseEnds,
    analysis,
    fill: bestEffortFill(analysis, chains, tolerance),
  })
}

/** The segment refs of `loop`: each vertex's source segment, else its own chain and vertex. */
export function loopRefs(
  loop: SketchLoop,
  sources: Record<string, Record<string, SketchSegmentRef>>,
): SketchSegmentRef[] {
  return loop.vertices.map(
    (vertex) => sources[loop.id]?.[vertex.id] ?? { chainId: loop.id, startVertexId: vertex.id },
  )
}

/**
 * Fill preview: the full even-odd fill when valid; otherwise the fill of closed loops that have
 * no issue of their own, analyzed on their own (cheap; it never hides the error highlights).
 */
function bestEffortFill(
  analysis: LoopAnalysis,
  chains: readonly SketchChain[],
  tolerance: number,
): SketchValidation['fill'] {
  if (analysis.valid) return filledPolygons(analysis)
  const offending = new Set(
    analysis.errors.flatMap((error) => error.segments.map((ref) => ref.chainId)),
  )
  const clean = chains.filter((chain) => chain.closed && !offending.has(chain.id))
  if (!clean.length) return []
  const partial = analyzeChains(
    clean.map((chain) => ({ id: chain.id, vertices: chain.vertices, closed: true })),
    tolerance,
  )
  return filledPolygons(partial)
}
