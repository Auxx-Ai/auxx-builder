/**
 * Add and Subtract in sketch sessions: a closed shape drawn in a session of a closed-loop policy is
 * merged with the session's loops (Add) or taken out of them (Subtract), exactly, through the
 * shared loop boolean (`src/geometry/sketch/region-cut.ts`). Pure and record-free: the machine core
 * (`./machine.ts`) calls `sketchRegionStep` when a drawing tool's closed shape is about to join the
 * session, and applies its chains as one session undo step.
 *
 * - **Which loops:** the session's closed chains (not the axis line), even-odd; open chains stay as
 *   they are. A policy with `regions: 'per-chain'` (Edit soffit: every chain a region of its own)
 *   subtracts from each chain alone and never merges (its regions may overlap).
 * - **Separate:** the shape joins as a chain of its own, as before `SB-1` (`append`). Under a
 *   policy with `notchHoles` (floors) a shape that touches or crosses an outer outline is
 *   subtracted from it instead, a notch (`notchIntoOutline`); one that would split the outline in
 *   two is refused with the reason.
 * - **Add:** a shape whose outline meets a loop is merged with it (`addLoops`); one that meets none
 *   (wholly inside a filled part: a hole by even-odd; wholly outside: a new loop) joins as today.
 * - **Subtract:** the loops minus the shape (`subtractLoops`); the shape itself is not kept. A shape
 *   that takes no area away is refused (`SKETCH_REGION_NO_OVERLAP_MESSAGE`).
 * - **The policy judges:** a merge or subtraction that leaves chains the policy refuses (a floor's
 *   second outer outline, a hole in a hole, a nested wall profile) is refused with the policy's
 *   own message. Today's appended shape is never refused here; Accept judges it as before.
 * - **Provenance:** `carried` maps each result segment that comes from a session segment (keyed by
 *   its start vertex) to the start vertex of that segment, so a layer can carry what it keys by
 *   vertex (the builder's lock intents and edge model) onto the pieces. Segment styles travel on
 *   the chains themselves (`segmentStyles`).
 */
import {
  addLoops,
  isInputSource,
  type RegionBooleanOutcome,
  type RegionLoopInput,
  type SketchChain,
  subtractLoops,
} from '../../../geometry/sketch'
import { NOTCH_MESSAGES, notchIntoOutline } from '../../../geometry/sketch/notch'
import { CLOSED_LOOP_POLICY, type SketchPolicy, validateSketch } from '../policy'
import type { SketchToolOutput } from '../tool-types'

/**
 * The session bar's Mode: what a closed shape does to the session's loops (a dropdown Separate ·
 * Add · Subtract, Separate by default).
 * - `separate`: the shape stays a loop of its own, as before `SB-1` (inside a filled part a hole by
 *   even-odd; an overlap or crossing is the live check's refusal, nothing merges).
 * - `add`: merged with a loop it overlaps (`addLoops`).
 * - `subtract`: cut out of the loops (`subtractLoops`).
 */
export type SketchRegionMode = 'separate' | 'add' | 'subtract'

export const SKETCH_REGION_MODES = [
  'separate',
  'add',
  'subtract',
] as const satisfies readonly SketchRegionMode[]

/** The Mode every new session starts in (held for the session, never remembered). */
export const DEFAULT_SKETCH_REGION_MODE: SketchRegionMode = 'separate'

export const SKETCH_REGION_MODE_LABELS: Readonly<Record<SketchRegionMode, string>> = Object.freeze({
  separate: 'Separate',
  add: 'Add',
  subtract: 'Subtract',
})

export const SKETCH_REGION_MODE_TOOLTIPS: Readonly<Record<SketchRegionMode, string>> =
  Object.freeze({
    separate:
      'Separate: a closed shape stays an outline of its own; inside a filled part it is a hole (⌘/Ctrl while it closes: Subtract)',
    add: 'Add: a closed shape joins the sketch, merged with an outline it overlaps (⌘/Ctrl while it closes: Subtract)',
    subtract:
      'Subtract: a closed shape is cut out of the sketch’s filled area and not kept (⌘/Ctrl while it closes: Separate)',
  })

/**
 * The mode ⌘/Ctrl held while a shape closes gives: Subtract from Separate or Add, Separate from
 * Subtract.
 */
export const flippedSketchRegionMode = (mode: SketchRegionMode): SketchRegionMode =>
  mode === 'subtract' ? 'separate' : 'subtract'

export const SKETCH_REGION_NO_OVERLAP_MESSAGE = 'The shape overlaps no filled area'
export const SKETCH_REGION_INVALID_MESSAGE =
  'The sketch’s outlines cross or touch; fix them before subtracting'
export const SKETCH_REGION_SHAPE_MESSAGE = 'The shape crosses itself'
export const SKETCH_REGION_HALF_ELLIPSE_MESSAGE =
  'The shape crosses an ellipse; convert the ellipse to arcs first'
export const SKETCH_REGION_TOO_SMALL_MESSAGE = 'The result would leave a piece with no area'
export const SKETCH_REGION_RESULT_MESSAGE =
  'The result would leave outlines that touch at a point; draw the shape a little larger or smaller'
export const SKETCH_REGION_HOLE_MESSAGE =
  'Each outline here is a region of its own; the shape would leave a hole in one'

const REFUSAL_MESSAGES: Readonly<Record<string, string>> = {
  'no-overlap': SKETCH_REGION_NO_OVERLAP_MESSAGE,
  'invalid-loops': SKETCH_REGION_INVALID_MESSAGE,
  'invalid-shape': SKETCH_REGION_SHAPE_MESSAGE,
  'half-ellipse': SKETCH_REGION_HALF_ELLIPSE_MESSAGE,
  'too-small': SKETCH_REGION_TOO_SMALL_MESSAGE,
  'invalid-result': SKETCH_REGION_RESULT_MESSAGE,
}

/**
 * Whether a session of `policy` offers the Mode field: closed loops only (regions, floors, roofs,
 * shafts, framing regions, soffits, profiles, PDF areas and perimeters). Open chains (detail lines,
 * polylengths, Linear) and outlines without loop assembly (PDF polygons and clouds) have none.
 */
export const sketchRegionModeOffered = (policy: SketchPolicy): boolean =>
  policy.closedLoopsRequired && !policy.openChains

/**
 * Whether a drawing tool's output is a closed shape the Mode applies to: Line closing its loop,
 * Rectangle, Circle, Ellipse and a closed Spline. Never an axis line, Pick lines or Pick walls
 * (their edges copy what is there), nor Arc (it never closes).
 */
export const isSketchRegionShape = (output: SketchToolOutput): boolean =>
  output.closed &&
  !output.axis &&
  (output.tool === 'chain' ||
    output.tool === 'rectangle' ||
    output.tool === 'circle' ||
    output.tool === 'ellipse' ||
    output.tool === 'spline')

/** What a closed shape does to the session (`sketchRegionStep`). */
export type SketchRegionStep =
  /** Join as a chain of its own, as before Mode (`sessionAddOutput`). */
  | { readonly kind: 'append' }
  /** Replace the working chains (one session undo step); `carried`: result start → session start. */
  | {
      readonly kind: 'apply'
      readonly chains: SketchChain[]
      readonly carried: Readonly<Record<string, string>>
    }
  /** Refused: nothing changes; `message` says why. */
  | { readonly kind: 'refused'; readonly message: string }

const refusedOf = (outcome: Extract<RegionBooleanOutcome, { ok: false }>): SketchRegionStep => ({
  kind: 'refused',
  message: REFUSAL_MESSAGES[outcome.key] ?? SKETCH_REGION_RESULT_MESSAGE,
})

/** Result start vertex → session start vertex of every result segment that comes from the session. */
function carriedOf(
  result: Extract<RegionBooleanOutcome, { ok: true }>,
  carried: Record<string, string> = {},
): Record<string, string> {
  for (const [start, source] of Object.entries(result.segmentSources))
    if (isInputSource(source)) carried[start] = source.startVertexId
  return carried
}

/**
 * What the closed shape `output` (a drawing tool's, Draw offset applied) does to the session's
 * `chains` in `mode` under `policy`. `newId` names new vertices and loops.
 */
export function sketchRegionStep(
  policy: SketchPolicy,
  chains: readonly SketchChain[],
  output: SketchToolOutput,
  mode: SketchRegionMode,
  newId: () => string,
): SketchRegionStep {
  if (!sketchRegionModeOffered(policy) || !isSketchRegionShape(output)) return { kind: 'append' }
  // A hole drawn over the outline of a floor is cut from it as a notch, in Separate mode too.
  if (mode === 'separate' && !policy.notchHoles) return { kind: 'append' }
  const axisId = policy.axis?.chainId
  const isRegion = (chain: SketchChain) => chain.closed && chain.id !== axisId
  const assembled = policy.regions === 'per-chain' ? null : assembledRegions(chains, axisId)
  const regions = assembled?.loops ?? chains.filter(isRegion)
  const others = assembled
    ? chains.filter((chain) => chain.id === axisId)
    : chains.filter((chain) => !isRegion(chain))
  if (mode === 'separate') {
    const notch = policy.notchHoles!
    const outcome = notchIntoOutline(
      regions,
      { id: newId(), vertices: output.vertices.map((vertex) => ({ ...vertex })), closed: true },
      { newId, ...(policy.toleranceMm ? { toleranceMm: policy.toleranceMm } : {}) },
    )
    if (outcome.kind === 'none') return { kind: 'append' }
    if (outcome.kind === 'refused') return refusedOf(outcome.outcome)
    if (outcome.kind !== 'notched')
      return { kind: 'refused', message: NOTCH_MESSAGES[outcome.kind](notch.noun) }
    return appliedBoolean(policy, chains, regions, others, assembled, outcome.result)
  }
  if (!regions.length)
    return mode === 'add'
      ? { kind: 'append' }
      : { kind: 'refused', message: SKETCH_REGION_NO_OVERLAP_MESSAGE }
  const shape: RegionLoopInput = {
    id: newId(),
    vertices: output.vertices.map((vertex) => ({ ...vertex })),
    closed: true,
  }
  const options = { newId, ...(policy.toleranceMm ? { toleranceMm: policy.toleranceMm } : {}) }
  if (policy.regions === 'per-chain') {
    // Every chain is a region of its own (they may overlap): Add never merges, Subtract cuts each.
    if (mode === 'add') return { kind: 'append' }
    const next: SketchChain[] = []
    const carried: Record<string, string> = {}
    let changed = false
    for (const chain of chains) {
      if (!isRegion(chain)) {
        next.push(chain)
        continue
      }
      const result = subtractLoops([chain], shape, options)
      if (!result.ok) {
        if (result.key === 'no-overlap') {
          next.push(chain)
          for (const vertex of chain.vertices) carried[vertex.id] = vertex.id
          continue
        }
        return refusedOf(result)
      }
      // A shape inside the region would leave a hole, which here would read as a region.
      const holes = validateSketch(CLOSED_LOOP_POLICY, result.loops).analysis?.loops.some(
        (entry) => entry.depth > 0,
      )
      if (holes) return { kind: 'refused', message: SKETCH_REGION_HOLE_MESSAGE }
      changed = true
      carriedOf(result, carried)
      next.push(...result.loops)
    }
    if (!changed) return { kind: 'refused', message: SKETCH_REGION_NO_OVERLAP_MESSAGE }
    return judged(policy, chains.filter(isRegion), next, carried)
  }
  const result =
    mode === 'add' ? addLoops(regions, shape, options) : subtractLoops(regions, shape, options)
  if (!result.ok) {
    // Add over a sketch that is no loop set yet (or a shape that crosses itself) joins as before;
    // the live check shows the problem.
    if (mode === 'add' && (result.key === 'invalid-loops' || result.key === 'invalid-shape'))
      return { kind: 'append' }
    return refusedOf(result)
  }
  if (mode === 'add' && !result.merged) return { kind: 'append' }
  return appliedBoolean(policy, chains, regions, others, assembled, result)
}

/** The session's chains after the boolean `result` on `regions`, judged by the policy. */
function appliedBoolean(
  policy: SketchPolicy,
  chains: readonly SketchChain[],
  regions: readonly SketchChain[],
  others: readonly SketchChain[],
  assembled: ReturnType<typeof assembledRegions>,
  result: Extract<RegionBooleanOutcome, { ok: true }>,
): SketchRegionStep {
  const axisId = policy.axis?.chainId
  const carried = carriedOf(result)
  // Through assembled loops: back to the session chain segment each loop segment came from.
  if (assembled)
    for (const [start, vertexId] of Object.entries(carried)) {
      const source = result.segmentSources[start]
      const loop = isInputSource(source) ? regions[source.loopIndex] : undefined
      carried[start] = (loop && assembled.sources[loop.id]?.[vertexId]?.startVertexId) ?? vertexId
    }
  return judged(
    policy,
    assembled ? chains.filter((chain) => chain.id !== axisId) : regions,
    [...others, ...result.loops],
    carried,
  )
}

/**
 * The session's outlines as loops when some of them are still open chains that join end to end
 * (a filled region drawn as separate lines): the assembled loops (`analyzeChains`, by way of the
 * closed-loop validation) with their segments' styles, and where each loop segment comes from.
 * Null when every outline is a closed chain already, or the chains make no valid loop set.
 */
function assembledRegions(
  chains: readonly SketchChain[],
  axisId: string | undefined,
): {
  loops: SketchChain[]
  sources: Record<string, Record<string, { chainId: string; startVertexId: string }>>
} | null {
  const outlines = chains.filter((chain) => chain.id !== axisId)
  if (outlines.every((chain) => chain.closed)) return null
  const analysis = validateSketch(CLOSED_LOOP_POLICY, outlines).analysis
  if (!analysis?.valid) return null
  const byId = new Map(outlines.map((chain) => [chain.id, chain]))
  const loops = analysis.loops.map(({ loop }): SketchChain => {
    const styles: Record<string, NonNullable<SketchChain['segmentStyles']>[string]> = {}
    for (const vertex of loop.vertices) {
      const source = analysis.segmentSources[loop.id]?.[vertex.id]
      const style = source && byId.get(source.chainId)?.segmentStyles?.[source.startVertexId]
      if (style) styles[vertex.id] = style
    }
    return {
      id: loop.id,
      vertices: loop.vertices.map((vertex) => ({ ...vertex })),
      closed: true,
      ...(Object.keys(styles).length ? { segmentStyles: styles } : {}),
    }
  })
  return { loops, sources: analysis.segmentSources }
}

/**
 * The step from `before` (the outlines it read) to `chains`, or the policy's refusal of what it
 * would leave. Judged only
 * when the sketch passes the policy before the step (a problem it already has is the live check's,
 * not this step's), and never when the step leaves no outline (everything subtracted).
 */
function judged(
  policy: SketchPolicy,
  before: readonly SketchChain[],
  chains: SketchChain[],
  carried: Record<string, string>,
): SketchRegionStep {
  const axisId = policy.axis?.chainId
  // Open chains still being drawn are no part of what the step leaves (their issue is their own).
  const after = chains.filter((chain) => chain.closed || chain.id === axisId)
  if (!after.some((chain) => chain.id !== axisId)) return { kind: 'apply', chains, carried }
  if (!validateSketch(policy, before).valid) return { kind: 'apply', chains, carried }
  const validation = validateSketch(policy, after)
  if (!validation.valid)
    return {
      kind: 'refused',
      message: validation.issues[0]?.message ?? SKETCH_REGION_RESULT_MESSAGE,
    }
  return { kind: 'apply', chains, carried }
}
