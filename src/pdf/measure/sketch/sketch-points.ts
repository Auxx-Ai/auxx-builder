/**
 * Connect, Merge points and Close gaps in the PDF's sketch session: the shared core
 * (`src/editor/sketch/core/points.ts`, the machine's `machineConnectPoints`, `machineMergePoints`,
 * `machineCloseGaps`) on the session's chains in page mm, its messages in the PDF's word ("node",
 * SCM18), with the PDF's values per segment kept as its other steps keep them.
 *
 * - **Connect** (`J`, SCM1, SCM9 to SCM11): a straight line between the two selected nodes. While
 *   the Line tool holds points, `J` closes its chain onto its first point (the Line tool's `close`,
 *   SCM12) once two lines are drawn.
 * - **Merge points** (`⇧J`, SCM7, SCM14): the two selected nodes become one, at the first selected
 *   or (▾ Merge at center) at their middle. A node a varying area's values or a fold hold stays
 *   where it is and the other comes to it (`pdfSketchPinnedIds`, as Simplify keeps them).
 * - **Close gaps** (SCM8, SCM16): the loose ends of a region session (area, perimeter, zone) paired
 *   nearest first, merged under `SKETCH_POINTS.gapMergeMm` (page mm here) and joined by a line
 *   otherwise. The bar no longer offers it: Fix *n* issues after a refused Finish does, with the
 *   other fixes (`sketch-issues.ts`).
 *
 * Each command is one session step (its Undo), as the session's other steps. The lines Connect and
 * Close gaps add carry no values of their own (`withSketchSegmentsPlain`): no edge tags, fields or
 * justification of an edge that once ran between the same nodes. Merge keeps the values as Delete
 * node does (`segmentValuesBack`: the merged edges keep the union of their tags).
 *
 * Pure, and free of `sketch-session.ts`'s values (that module calls these): the session's live check
 * comes in as `check`.
 */
import {
  machineCloseGapsPlan,
  machineToolBusy,
  modifyToolState,
  PLAIN_SKETCH_MACHINE,
  type SketchMachineContext,
} from '../../../editor/sketch/core/machine'
import {
  type SketchGap,
  sketchConnectPlan,
  sketchMergePoints,
  sketchPointsMessages,
  selectedSketchPoints,
} from '../../../editor/sketch/core/points'
import type { Point2 } from '../../../geometry/vec2'
import { CLOSE_MINIMUM_MESSAGE } from '../../../editor/sketch/chain-tool'
import { chainSegments } from '../../../geometry/sketch'
import type { PdfSketchPointsStatusField, PdfToolContext } from '../../tools/common'
import { type PdfSketchCheck, type PdfSketchSegmentRef, withSketchSegmentsPlain } from './chains'
import { pdfSketchFollowing } from './sketch-grip-move'
import type { PdfSketchState, PdfSketchStep } from './sketch-session'
import { pdfSketchPinnedIds } from './sketch-simplify'

/** The session's typed field that runs a command (`PdfSketchPointsCommand`). */
export const SKETCH_POINTS_FIELD = 'sketch.points'
/** The typed field a button's hover sends: the command it previews, or null when it leaves. */
export const SKETCH_POINTS_HOVER_FIELD = 'sketch.pointsHover'

export const PDF_SKETCH_POINTS_COMMANDS = [
  'connect',
  'merge',
  'merge-center',
  'close-gaps',
] as const
export type PdfSketchPointsCommand = (typeof PDF_SKETCH_POINTS_COMMANDS)[number]

export const isPdfSketchPointsCommand = (value: unknown): value is PdfSketchPointsCommand =>
  (PDF_SKETCH_POINTS_COMMANDS as readonly unknown[]).includes(value)

/** The PDF's words for the core's refusals (SCM18: "nodes"). */
export const PDF_SKETCH_POINTS_MESSAGES = Object.freeze({
  ...sketchPointsMessages('node'),
  /** `J` in the Line tool before its chain could close (SCM12): the builder's message. */
  drawTwo: CLOSE_MINIMUM_MESSAGE,
  /** A modify tool, Fold or Slope arrow runs: its own steps come first. */
  busy: 'Finish the running tool first',
  noSession: 'Edit a sketch first',
})

/** The entries' and buttons' names (SCM17, SCM18). */
export const PDF_SKETCH_POINTS_LABELS: Readonly<Record<PdfSketchPointsCommand, string>> =
  Object.freeze({
    connect: 'Connect',
    merge: 'Merge points',
    'merge-center': 'Merge at center',
    'close-gaps': 'Close gaps',
  })

let idCounter = 0
const idsOf = (context: PdfToolContext) => {
  const newId = context.newId ?? (() => `sp${++idCounter}`)
  return { newVertexId: newId, newChainId: newId }
}

/** The Line tool runs with its own points (not the axis): `J` is its close (SCM12). */
export const pdfSketchLineToolRuns = (state: PdfSketchState) => !!lineTool(state)
const lineTool = (state: PdfSketchState) => {
  const tool = state.machine.toolState
  return tool?.tool === 'chain' && !tool.axis && tool.vertices.length > 0 ? tool : null
}

/** Something of the session's own runs that Connect and Merge would cut across. */
export const pdfSketchPointsBusy = (state: PdfSketchState): boolean =>
  !!state.foldTool ||
  !!state.arrowTool ||
  !!modifyToolState(state.machine) ||
  // A clicked node that follows the pointer goes back before the command runs.
  (!!state.machine.grip.drag && !pdfSketchFollowing(state)) ||
  (!!state.machine.toolState && machineToolBusy(state.machine))

/**
 * Why Connect and Merge points are greyed now (SCM10, SCM14), or null: exactly two selected nodes,
 * apart and not joined already for Connect. Connect is live while the Line tool holds points, where
 * `J` closes its chain.
 */
export function pdfSketchPointsReasons(state: PdfSketchState | null): {
  connect: string | null
  merge: string | null
} {
  const messages = PDF_SKETCH_POINTS_MESSAGES
  const session = state?.machine.session
  if (!state || !session) return { connect: messages.noSession, merge: messages.noSession }
  const closes = !!lineTool(state) && !state.foldTool && !state.arrowTool
  if (pdfSketchPointsBusy(state))
    return { connect: closes ? null : messages.busy, merge: messages.busy }
  const selection = state.machine.grip.selection
  const connect = sketchConnectPlan(session.chains, selection, session.policy, 'node')
  const merge = selectedSketchPoints(session.chains, selection, session.policy, 'node')
  return {
    connect: connect.ok ? null : connect.reason,
    merge: merge.ok ? null : merge.reason,
  }
}

/**
 * Close gaps' pairs while Finish is refused for loose ends (SCM16): a region session (closed loops
 * required) whose live check names loose ends, with no tool step under way. Empty otherwise.
 */
export function pdfSketchCloseGapsPlan(
  state: PdfSketchState,
  check: Pick<PdfSketchCheck, 'valid' | 'looseEnds'>,
): SketchGap[] {
  const session = state.machine.session
  if (!session?.policy.closedLoopsRequired || check.valid || !check.looseEnds.length) return []
  if (pdfSketchPointsBusy(state) || lineTool(state)) return []
  return machineCloseGapsPlan(state.machine)
}

/** The pinned rule of Merge points and Close gaps: the nodes a varying area's values hold. */
function pinnedRule(state: PdfSketchState) {
  const pins = pdfSketchPinnedIds(state)
  return pins.size ? (_chainId: string, vertexId: string) => pins.has(vertexId) : undefined
}

const refused = (state: PdfSketchState, error: string): PdfSketchStep => ({
  state: { ...state, error },
  error,
})

/** `state` on `machine`, with `sides` cleared for the new lines `refs` (no values of their own). */
function applied(
  state: PdfSketchState,
  machine: PdfSketchState['machine'],
  refs: readonly PdfSketchSegmentRef[],
): PdfSketchStep {
  const chains = machine.session?.chains ?? []
  const sides = refs.length ? withSketchSegmentsPlain(state.sides, chains, refs) : null
  return { state: { ...state, machine, error: '', ...(sides ? { sides } : {}) } }
}

/** `J` in the Line tool (SCM12): the Line tool's `close`, which ends the chain and stays in Line. */
function closeLine(state: PdfSketchState, context: PdfToolContext): PdfSketchStep {
  const tool = lineTool(state)!
  if (tool.vertices.length < 3) return refused(state, PDF_SKETCH_POINTS_MESSAGES.drawTwo)
  const session = state.machine.session!
  const machineContext: SketchMachineContext = {
    mode: 'session',
    policy: session.policy,
    ...idsOf(context),
    chains: [],
  }
  const step = PLAIN_SKETCH_MACHINE.machineToolEvent(
    state.machine,
    { type: 'close' },
    machineContext,
  )
  return step.error
    ? refused({ ...state, machine: step.machine }, step.error)
    : { state: { ...state, machine: step.machine, error: '' } }
}

/**
 * Command `command` as one session step: Connect (or the Line tool's close), Merge points (at the
 * first selected or the center), Close gaps. A refusal keeps the session and says why.
 */
export function pdfSketchPointsStep(
  state: PdfSketchState,
  command: PdfSketchPointsCommand,
  context: PdfToolContext,
  check: Pick<PdfSketchCheck, 'valid' | 'looseEnds'>,
): PdfSketchStep {
  const session = state.machine.session
  const cleared = state.pointsHover ? { ...state, pointsHover: null } : state
  if (!session) return { state: cleared }
  const messages = PDF_SKETCH_POINTS_MESSAGES
  if (command === 'connect' && lineTool(state) && !state.foldTool && !state.arrowTool)
    return closeLine(cleared, context)
  if (pdfSketchPointsBusy(state)) return refused(cleared, messages.busy)
  const ids = idsOf(context)
  const pinned = pinnedRule(state)
  if (command === 'connect') {
    const step = PLAIN_SKETCH_MACHINE.machineConnectPoints(state.machine, ids, 'node')
    if (step.error) return refused(cleared, step.error)
    if (step.machine.session?.chains === session.chains)
      return { state: { ...cleared, machine: step.machine } }
    const line = step.machine.grip.selection.flatMap((item) =>
      item.kind === 'segment' ? [{ chainId: item.chainId, startVertexId: item.startVertexId }] : [],
    )
    return applied(cleared, step.machine, line)
  }
  if (command === 'merge' || command === 'merge-center') {
    const step = PLAIN_SKETCH_MACHINE.machineMergePoints(
      state.machine,
      ids,
      { at: command === 'merge-center' ? 'center' : 'first', ...(pinned ? { pinned } : {}) },
      'node',
    )
    if (step.error) return refused(cleared, step.error)
    return applied(cleared, step.machine, [])
  }
  if (!pdfSketchCloseGapsPlan(state, check).length) return refused(cleared, messages.noGaps)
  const step = PLAIN_SKETCH_MACHINE.machineCloseGaps(state.machine, ids, pinned)
  if (!step.closed) return refused(cleared, messages.noGaps)
  const before = new Set(session.chains.map((chain) => chain.id))
  const lines = (step.machine.session?.chains ?? [])
    .filter((chain) => !before.has(chain.id))
    .flatMap((chain) =>
      chainSegments(chain).map((segment) => ({
        chainId: chain.id,
        startVertexId: segment.startVertexId,
      })),
    )
  return applied(cleared, step.machine, lines)
}

/** What a hovered command would do (SCM16, SCM17): its new lines (dashed) and where nodes land. */
export interface PdfSketchPointsPreview {
  lines: [Point2, Point2][]
  rings: Point2[]
}

/** The preview of `state.pointsHover`, or null (no hover, or the command cannot run). */
export function pdfSketchPointsPreview(
  state: PdfSketchState,
  check: Pick<PdfSketchCheck, 'valid' | 'looseEnds'>,
): PdfSketchPointsPreview | null {
  const hover = state.pointsHover
  const session = state.machine.session
  if (!hover || !session || pdfSketchPointsBusy(state)) return null
  const point = (p: Point2): Point2 => ({ x: p.x, y: p.y })
  if (hover === 'connect') {
    const plan = sketchConnectPlan(
      session.chains,
      state.machine.grip.selection,
      session.policy,
      'node',
    )
    return plan.ok ? { lines: [[point(plan.from), point(plan.to)]], rings: [] } : null
  }
  if (hover === 'merge' || hover === 'merge-center') {
    const pinned = pinnedRule(state)
    const merged = sketchMergePoints(session.chains, state.machine.grip.selection, session.policy, {
      at: hover === 'merge-center' ? 'center' : 'first',
      ...(pinned ? { pinned } : {}),
    })
    if (!merged.ok) return null
    const kept = merged.selection[0]
    const vertex =
      kept?.kind === 'vertex'
        ? merged.chains
            .find((chain) => chain.id === kept.chainId)
            ?.vertices.find((candidate) => candidate.id === kept.vertexId)
        : undefined
    return vertex ? { lines: [], rings: [point(vertex)] } : null
  }
  const gaps = pdfSketchCloseGapsPlan(state, check)
  if (!gaps.length) return null
  return {
    lines: gaps.flatMap((gap) =>
      gap.kind === 'connect' ? [[point(gap.a), point(gap.b)] as [Point2, Point2]] : [],
    ),
    rings: gaps.flatMap((gap) => (gap.kind === 'merge' ? [point(gap.a)] : [])),
  }
}

/**
 * Connect (`J`) and Merge points ▾ (`⇧J`) in the Edit sketch bar after Simplify (SCM17), greyed
 * with their reasons (`pdfSketchPointsReasons`). None while a modify tool, Fold or Slope arrow runs.
 */
export function pdfSketchPointsField(state: PdfSketchState): PdfSketchPointsStatusField[] {
  if (modifyToolState(state.machine) || state.foldTool || state.arrowTool) return []
  const reasons = pdfSketchPointsReasons(state)
  return [
    {
      kind: 'sketch-points',
      field: SKETCH_POINTS_FIELD,
      hoverField: SKETCH_POINTS_HOVER_FIELD,
      connect: reasons.connect,
      merge: reasons.merge,
    },
  ]
}
