/**
 * The sketch session core: working chains with session-local undo and redo, live validation by the
 * consumer's `SketchPolicy`, the session's sketch dimensions carried through every step, joining an
 * Arc output to the chain it continues, and Accept and Cancel. It knows no design record: what a
 * consumer keeps beside the chains (the builder's lock intents and slope edges, `../session.ts`) is
 * a **layer** (`SketchSessionLayer`) whose hooks the core calls at every step, undo, redo, Accept
 * and dirty check. A layer may refuse a step (`refusedStep`); the session is then as before it.
 *
 * The PDF's Edit sketch runs this core with no layer (`PLAIN_SKETCH_LAYER`); the builder runs it
 * with its design layer. Nothing here imports `src/model/types`, slope edges, lock or edge intents
 * (a `pnpm boundaries` rule guards the folder).
 */
import { NUMERIC_TOLERANCE_MM } from '../../../config/editor-policy'
import {
  type IdGenerator,
  joinChains,
  type SketchChain,
  SketchEditError,
} from '../../../geometry/sketch'
import { followSketchDimensions, pruneSketchDimensions } from '../../../geometry/sketch/dimensions'
import { distance } from '../../../geometry/vec2'
import type { SketchDimension, SketchLoop, SketchSegmentRef } from '../../../model/sketch'
import {
  type SketchIssue,
  type SketchPolicy,
  type SketchValidation,
  validateSketch,
} from '../policy'
import type { SketchToolOutput } from '../tool-types'

/** A step a layer refused: at least the step as it was asked for. */
export interface SketchCoreRefusedStep {
  readonly chains: readonly SketchChain[]
  readonly lastPickChainId: string | null
  readonly dimensions?: readonly SketchDimension[]
}

/** What every session holds; a layer adds its own fields beside these. */
export interface SketchCoreSession {
  /** The last step, when a layer refused it; absent after any step that is taken, Undo and Redo. */
  readonly refusedStep?: SketchCoreRefusedStep
  readonly policy: SketchPolicy
  /** Chains at session start (Cancel restores them). */
  readonly original: readonly SketchChain[]
  readonly chains: readonly SketchChain[]
  readonly past: readonly (readonly SketchChain[])[]
  readonly future: readonly (readonly SketchChain[])[]
  readonly validation: SketchValidation
  /** ID of the chain the last Pick lines output created (continuing picks replace it). */
  readonly lastPickChainId: string | null
  /** Sketch dimensions of the working chains; empty without any. */
  readonly dimensions: readonly SketchDimension[]
  /** Sketch dimensions at session start. */
  readonly originalDimensions: readonly SketchDimension[]
  /** Sketch dimensions of each `past` / `future` entry (same order). */
  readonly dimensionPast: readonly (readonly SketchDimension[])[]
  readonly dimensionFuture: readonly (readonly SketchDimension[])[]
}

/** The core fields of a session (what a layer's hooks may not set). */
type CoreKeys = keyof SketchCoreSession

/** A layer's own fields of session `S`. */
export type SketchLayerFields<S extends SketchCoreSession> = Omit<S, CoreKeys>

/** What a step asks for, as a layer's `step` hook sees it. */
export interface SketchStepRequest {
  readonly lastPickChainId: string | null
  /** The dimensions the step sets; absent: the current ones follow the chains. */
  readonly dimensions?: readonly SketchDimension[]
}

/** A layer's verdict on a step: its fields after it, or the refusal. */
export type SketchLayerStep<S extends SketchCoreSession> =
  | { readonly fields: Partial<SketchLayerFields<S>> }
  | { readonly refused: NonNullable<S['refusedStep']> }

/**
 * What a consumer keeps beside the chains (the builder's lock intents and slope edges), as hooks
 * the core calls: `X` is what a caller hands a step for the layer (its intents, its edges).
 * - `create`: the layer's fields of a new session on `chains` (`seed` as given to it).
 * - `step` (`afterStep`): after the core has the next chains, before anything is taken: the
 *   layer's fields after the step, or a refusal.
 * - `undo` / `redo`: the layer's fields one step back or forward.
 * - `output`: the layer's part of an added tool output (`dropped`: the vertex ids of a chain the
 *   output replaces); absent: none.
 * - `accept` (`onFinish`): the layer's fields of the Accept result on the assembled loops.
 * - `dirty`: whether the layer's fields differ from the session start.
 */
export interface SketchSessionLayer<S extends SketchCoreSession, X, A = object> {
  create(chains: readonly SketchChain[], seed: X | undefined): SketchLayerFields<S>
  step(
    session: S,
    next: readonly SketchChain[],
    extra: X | undefined,
    request: SketchStepRequest,
  ): SketchLayerStep<S>
  undo(session: S): Partial<SketchLayerFields<S>>
  redo(session: S): Partial<SketchLayerFields<S>>
  output?(session: S, output: SketchToolOutput, dropped: ReadonlySet<string>): X | undefined
  accept(
    session: S,
    loops: readonly SketchLoop[],
    sources: Record<string, Record<string, SketchSegmentRef>>,
  ): A
  dirty(session: S): boolean
}

/** No layer: a session of chains and sketch dimensions only (the PDF's Edit sketch). */
export const PLAIN_SKETCH_LAYER: SketchSessionLayer<SketchCoreSession, never> = Object.freeze({
  create: () => ({}),
  step: () => ({ fields: {} }),
  undo: () => ({}),
  redo: () => ({}),
  accept: () => ({}),
  dirty: () => false,
})

export type SketchCoreAcceptResult<A = object> =
  | ({
      status: 'accepted'
      chains: SketchChain[]
      /** Assembled, normalized loops (closed-loop policies). */
      loops: SketchLoop[]
      /** Per loop: loop segment key → originating chain segment (re-key segment styles). */
      segmentSources: Record<string, Record<string, SketchSegmentRef>>
      /**
       * The session's sketch dimensions on what the consumer commits: their references on the
       * assembled `loops` where the policy assembles them (a chain joined into a loop of another
       * id, a merged end), else on `chains` as they are. The consumer prunes them against the
       * record it writes.
       */
      dimensions: SketchDimension[]
      validation: SketchValidation
    } & A)
  | {
      status: 'blocked'
      message: string
      issues: SketchIssue[]
      validation: SketchValidation
    }

export const copySketchChains = (chains: readonly SketchChain[]): SketchChain[] =>
  chains.map((chain) => ({
    ...chain,
    vertices: chain.vertices.map((v) => ({ ...v })),
    ...(chain.segmentStyles
      ? {
          segmentStyles: Object.fromEntries(
            Object.entries(chain.segmentStyles).map(([key, style]) => [key, { ...style }]),
          ),
        }
      : {}),
  }))

/** Vertex ids that start a segment of `chains`. */
export function segmentStarts(chains: readonly SketchChain[]): Set<string> {
  const starts = new Set<string>()
  for (const chain of chains)
    for (const vertex of chain.closed ? chain.vertices : chain.vertices.slice(0, -1))
      starts.add(vertex.id)
  return starts
}

/**
 * The dimensions whose references `chains` still hold (the same array when all do). With `before`
 * (the chains before the edit), two segments of a string that shared a lost vertex or segment merge
 * into one across it (decision 7 of continuous dimensions). The session holds no outside resolver,
 * so a string anchored on an outside line does not merge; its segment on the lost witness goes.
 */
function heldDimensions(
  dimensions: readonly SketchDimension[],
  chains: readonly SketchChain[],
  before?: readonly SketchChain[],
): readonly SketchDimension[] {
  if (!dimensions.length) return dimensions
  const pruned = pruneSketchDimensions(dimensions, chains, before)
  return pruned.removed.length ? pruned.dimensions : dimensions
}

/** A new session on `initial` with its saved `dimensions` (on the chain ids of `initial`). */
export function createCoreSession<S extends SketchCoreSession, X>(
  layer: SketchSessionLayer<S, X, unknown>,
  policy: SketchPolicy,
  initial: readonly SketchChain[] = [],
  dimensions: readonly SketchDimension[] = [],
  seed?: X,
): S {
  const chains = copySketchChains(initial)
  const kept = heldDimensions(structuredClone(dimensions) as SketchDimension[], chains)
  return {
    policy,
    original: copySketchChains(initial),
    chains,
    past: [],
    future: [],
    validation: validateSketch(policy, chains),
    lastPickChainId: null,
    ...layer.create(chains, seed),
    dimensions: kept,
    originalDimensions: kept,
    dimensionPast: [],
    dimensionFuture: [],
  } as unknown as S
}

/**
 * Replaces the working chains as one session-local undo step. Sketch dimensions: `dimensions`
 * when given; otherwise the current ones follow their vertices into the new chains. Either way
 * those on a vertex or segment the new chains do not hold are dropped in this step, and two
 * segments of a string that shared it merge into one across it. The layer's `step` runs first and
 * may refuse the step (the session is returned without it, with `refusedStep` set).
 */
export function coreSessionApply<S extends SketchCoreSession, X>(
  layer: SketchSessionLayer<S, X, unknown>,
  session: S,
  chains: readonly SketchChain[],
  lastPickChainId: string | null = null,
  dimensions?: readonly SketchDimension[],
  extra?: X,
): S {
  const next = copySketchChains(chains)
  const { refusedStep: _refused, ...settled } = session
  const verdict = layer.step(session, next, extra, {
    lastPickChainId,
    ...(dimensions ? { dimensions } : {}),
  })
  if ('refused' in verdict) return { ...settled, refusedStep: verdict.refused } as S
  const followedDimensions =
    dimensions ??
    (session.dimensions.length
      ? followSketchDimensions(session.dimensions, session.chains, next)
      : session.dimensions)
  return {
    ...settled,
    chains: next,
    past: [...session.past, session.chains],
    future: [],
    validation: validateSketch(session.policy, next),
    lastPickChainId,
    ...verdict.fields,
    dimensions: heldDimensions(followedDimensions, next, session.chains),
    dimensionPast: [...session.dimensionPast, session.dimensions],
    dimensionFuture: [],
  } as unknown as S
}

/**
 * Replaces the sketch dimensions as one session undo step (a placed, flipped, moved or deleted
 * dimension); the chains are unchanged. Dimensions with a reference the chains do not hold are
 * dropped. `extra`: what the layer keeps unchanged through the step.
 */
export function coreSessionSetDimensions<S extends SketchCoreSession, X>(
  layer: SketchSessionLayer<S, X, unknown>,
  session: S,
  dimensions: readonly SketchDimension[],
  extra?: X,
): S {
  return coreSessionApply(
    layer,
    session,
    session.chains,
    session.lastPickChainId,
    dimensions,
    extra,
  )
}

/**
 * Whether a Line run (`chain` tool) extends the open chains it starts or ends on: in sessions that
 * draw open lines or single outlines (detail lines, PDF polylines, Linear, polygons and clouds;
 * not the closed-loop policies, which assemble loops from lines joined end to end on their own).
 * Owner, October 23: "a polyline in sketch mode, we can't add additional lines to the ends".
 */
const lineRunsExtend = (session: SketchCoreSession, output: SketchToolOutput): boolean =>
  output.tool === 'chain' &&
  !output.closed &&
  !output.axis &&
  (session.policy.openChains || !session.policy.closedLoopsRequired)

/**
 * The open session chain an end of `output` lies on (`end` 'first' or 'last' of the output), the
 * chain's end within tolerance; for an Arc (`joins`) only its first point on a chain's last.
 */
function chainEndAt(
  session: SketchCoreSession,
  chains: readonly SketchChain[],
  point: { x: number; y: number },
  anyEnd: boolean,
  skip?: SketchChain,
): SketchChain | null {
  const tolerance = session.policy.toleranceMm ?? NUMERIC_TOLERANCE_MM
  const axisId = session.policy.axis?.chainId
  for (let index = chains.length - 1; index >= 0; index--) {
    const chain = chains[index]
    const first = chain.vertices[0]
    const last = chain.vertices.at(-1)
    if (chain === skip || chain.closed || chain.id === axisId || chain.vertices.length < 2) continue
    if (last && distance(last, point) <= tolerance) return chain
    if (anyEnd && first && distance(first, point) <= tolerance) return chain
  }
  return null
}

/**
 * The session's chains with `output` joined onto the open chains its ends lie on, or null when it
 * touches none (or cannot be joined). A Line run from one end of an open chain extends it; one that
 * also ends on another open chain's end joins the two; one that ends on the same chain's other end
 * closes it.
 */
function chainsJoinedBy(
  session: SketchCoreSession,
  output: SketchToolOutput,
): SketchChain[] | null {
  const extend = lineRunsExtend(session, output)
  if (!output.joins && !extend) return null
  const first = output.vertices[0]
  const last = output.vertices.at(-1)
  if (!first || !last || output.closed || output.vertices.length < 2) return null
  const tolerance = session.policy.toleranceMm ?? NUMERIC_TOLERANCE_MM
  const drawn: SketchChain = {
    id: 'output',
    vertices: output.vertices.map((v) => ({ ...v })),
    closed: false,
  }
  let chains = [...session.chains]
  const startOn = chainEndAt(session, chains, first, extend)
  const endOn = extend ? chainEndAt(session, chains, last, true, startOn ?? undefined) : null
  const host = startOn ?? endOn
  if (!host) return null
  try {
    let joined = joinChains(host, drawn, undefined, tolerance).chain
    const other = startOn && endOn ? endOn : null
    if (other) joined = joinChains(joined, other, undefined, tolerance).chain
    chains = chains
      .filter((chain) => chain !== other)
      .map((chain) => (chain === host ? joined : chain))
    // Back on the chain's own other end: the line closes it.
    const a = joined.vertices[0]
    const z = joined.vertices.at(-1)!
    if (extend && joined.vertices.length > 3 && distance(a, z) <= tolerance) {
      const closed = { ...joined, vertices: joined.vertices.slice(0, -1), closed: true }
      chains = chains.map((chain) => (chain === joined ? closed : chain))
    }
    return chains
  } catch (error) {
    if (!(error instanceof SketchEditError)) throw error
    return null // Not joinable (a vertex id clash): added as a chain of its own.
  }
}

/**
 * Adds a tool output as a chain; continuing picks replace the chain from the previous pick, and
 * an axis output the session's axis line. An Arc output (`joins`) that starts at the open end of
 * a session chain is joined to that chain (it continues the chain, as the plan's "inside a Line
 * chain it continues the chain"); so is a Line run from or to an open end in a session of open
 * lines or single outlines (`lineRunsExtend`). The layer's part of the output (`output` hook)
 * rides on the step.
 */
export function coreSessionAddOutput<S extends SketchCoreSession, X>(
  layer: SketchSessionLayer<S, X, unknown>,
  session: S,
  output: SketchToolOutput,
  newChainId: IdGenerator,
): S {
  const joined = chainsJoinedBy(session, output)
  if (joined) return coreSessionApply(layer, session, joined)
  // The axis line has one id: a new one replaces the previous (`SketchPolicy.axis`).
  const axisId = output.axis ? session.policy.axis?.chainId : undefined
  const replaceId = axisId ?? (output.continues ? session.lastPickChainId : null)
  const id = replaceId ?? newChainId()
  const chain: SketchChain = {
    id,
    vertices: output.vertices.map((v) => ({ ...v })),
    closed: output.closed,
  }
  const replaced = replaceId ? session.chains.find((existing) => existing.id === replaceId) : null
  const chains = replaced
    ? session.chains.map((existing) => (existing === replaced ? chain : existing))
    : [...session.chains, chain]
  const dropped = new Set(replaced?.vertices.map((vertex) => vertex.id))
  return coreSessionApply(
    layer,
    session,
    chains,
    output.tool === 'pick' && !output.closed && !axisId ? id : null,
    undefined,
    layer.output?.(session, output, dropped),
  )
}

/** The session without its refused step (the notice was dismissed; another step follows). */
export function coreSessionDismissRefusal<S extends SketchCoreSession>(session: S): S {
  if (!session.refusedStep) return session
  const { refusedStep: _refused, ...settled } = session
  return settled as S
}

export const canUndoSketchSession = (session: SketchCoreSession) => session.past.length > 0
export const canRedoSketchSession = (session: SketchCoreSession) => session.future.length > 0

export function coreSessionUndo<S extends SketchCoreSession, X>(
  layer: SketchSessionLayer<S, X, unknown>,
  session: S,
): S {
  session = coreSessionDismissRefusal(session)
  if (!session.past.length) return session
  const chains = session.past[session.past.length - 1]
  return {
    ...session,
    chains,
    past: session.past.slice(0, -1),
    future: [session.chains, ...session.future],
    validation: validateSketch(session.policy, chains),
    lastPickChainId: null,
    ...layer.undo(session),
    dimensions: session.dimensionPast[session.dimensionPast.length - 1] ?? [],
    dimensionPast: session.dimensionPast.slice(0, -1),
    dimensionFuture: [session.dimensions, ...session.dimensionFuture],
  }
}

export function coreSessionRedo<S extends SketchCoreSession, X>(
  layer: SketchSessionLayer<S, X, unknown>,
  session: S,
): S {
  session = coreSessionDismissRefusal(session)
  if (!session.future.length) return session
  const chains = session.future[0]
  return {
    ...session,
    chains,
    past: [...session.past, session.chains],
    future: session.future.slice(1),
    validation: validateSketch(session.policy, chains),
    lastPickChainId: null,
    ...layer.redo(session),
    dimensions: session.dimensionFuture[0] ?? [],
    dimensionPast: [...session.dimensionPast, session.dimensions],
    dimensionFuture: session.dimensionFuture.slice(1),
  }
}

/**
 * Session dimensions (on the working chains) re-keyed to the assembled loops: a reference follows
 * its vertex or segment into the loop that holds it, also where the loop walks against the chain
 * or kept another chain's vertex at a merged end. The axis line is no loop and keeps its
 * references. Without loops (detail lines) they are returned as held.
 */
function loopDimensions(
  session: SketchCoreSession,
  loops: readonly SketchLoop[],
): SketchDimension[] {
  if (!loops.length || !session.dimensions.length) return structuredClone([...session.dimensions])
  const axisId = session.policy.axis?.chainId
  return structuredClone(
    followSketchDimensions(
      session.dimensions,
      session.chains,
      [
        ...loops.map((loop) => ({ ...loop, closed: true })),
        ...session.chains.filter((chain) => chain.id === axisId),
      ],
      session.policy.toleranceMm ?? NUMERIC_TOLERANCE_MM,
    ),
  )
}

/** Accept: the consumer commits `chains`/`loops` as one command; blocked while invalid. */
export function coreSessionAccept<S extends SketchCoreSession, X, A>(
  layer: SketchSessionLayer<S, X, A>,
  session: S,
): SketchCoreAcceptResult<A> {
  const validation = validateSketch(session.policy, session.chains)
  if (!validation.valid)
    return {
      status: 'blocked',
      message: validation.issues[0]?.message ?? 'The sketch is not valid',
      issues: validation.issues,
      validation,
    }
  const loops = (validation.analysis?.loops ?? []).map((entry) => ({
    id: entry.loop.id,
    vertices: entry.loop.vertices.map((v) => ({ ...v })),
  }))
  const segmentSources = validation.analysis?.segmentSources ?? {}
  return {
    status: 'accepted',
    chains: copySketchChains(session.chains),
    loops,
    segmentSources,
    ...layer.accept(session, loops, segmentSources),
    dimensions: loopDimensions(session, loops),
    validation,
  } as SketchCoreAcceptResult<A>
}

/** Cancel: the untouched original chains (nothing was ever written anywhere). */
export const coreSessionCancel = (session: SketchCoreSession): SketchChain[] =>
  copySketchChains(session.original)

/** True when the working chains, their dimensions or the layer's fields differ from the start. */
export const coreSessionDirty = <S extends SketchCoreSession, X>(
  layer: SketchSessionLayer<S, X, unknown>,
  session: S,
) =>
  JSON.stringify(session.chains) !== JSON.stringify(session.original) ||
  layer.dirty(session) ||
  JSON.stringify(session.dimensions) !== JSON.stringify(session.originalDimensions)
