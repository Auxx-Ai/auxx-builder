/**
 * The ready-made adapters of Detect's shared layer (`detect-host.ts`).
 *
 * - **`sessionDetectHost`:** a run in a sketch session (`reducePdfSketch`): Linear, Area, Perimeter,
 *   Draw zone, and Edit sketch and Polygon. The running line is the session's Line tool.
 * - **`clickRunDetectHost`:** a run drawn click by click on the sketch engine's Line tool
 *   (`ChainToolState`): a Continue run (`ChainDrawState.line`), and polylines and clouds
 *   (`ChainShapeState.sketch`). `placedOnChainTool` is the plain way to put points on such a tool.
 */
import { drawOffsetActive } from '../../../editor/sketch/draw-offset'
import type { ChainToolState } from '../../../editor/sketch/chain-tool'
import { EMPTY_SNAP_HOLD } from '../../../editor/sketch/sketch-inference'
import { hasTyped } from '../../../editor/sketch/tool-types'
import type { Point2 } from '../../../geometry/vec2'
import {
  type PdfSketchState,
  pdfSketchLineRuns,
  reducePdfSketch,
} from '../../measure/sketch/sketch-session'
import type { PdfToolContext } from '../common'
import type { DetectHost, DetectLine } from './detect-host'
import { detectClickPointer, detectSessionPointer } from './detect-reduce'

/** The parts of an adapter every host gives as they are. */
type DetectHostBase<S> = Pick<
  DetectHost<S>,
  | 'detection'
  | 'withDetection'
  | 'outline'
  | 'style'
  | 'stopPoints'
  | 'follow'
  | 'memory'
  | 'rehearsal'
  | 'reduce'
>

/** What a sketch-session host writes. */
export interface DetectSessionConfig<S> extends DetectHostBase<S> {
  /** The host's session; null: none now. */
  session(state: S): PdfSketchState | null
  /** The state with its session replaced, and its error when one is given. */
  withSession(state: S, sketch: PdfSketchState, error?: string): S
  /** The running Line follows a beam pair; the width and justification come from `band` (DF36). */
  beam?: DetectHost<S>['beam']
  /** Whether a take ends the line (Linear's Chain off); absent: never. */
  endsAfterTake?: DetectHost<S>['endsAfterTake']
}

/** The session's running Line, whatever it holds; null in another tool. */
function sessionDetectLine(sketch: PdfSketchState | null): DetectLine | null {
  const tool = sketch?.machine.toolState
  return sketch && tool?.tool === 'chain'
    ? { vertices: tool.vertices, pageId: sketch.pageId }
    : null
}

/** Whether the session's Line takes a route now: no Axis, typed value or Draw offset. */
function sessionDetectFollows(sketch: PdfSketchState | null): boolean {
  const tool = sketch?.machine.toolState
  return (
    !!sketch &&
    tool?.tool === 'chain' &&
    !tool.axis &&
    !Object.keys(tool.typed).length &&
    !drawOffsetActive(sketch.machine.drawOffset, 'chain')
  )
}

/** The session with its running Line's last point at `point`. */
function withLastSessionPoint(sketch: PdfSketchState, point: Point2): PdfSketchState {
  const tool = sketch.machine.toolState
  if (tool?.tool !== 'chain' || !tool.vertices.length) return sketch
  const last = tool.vertices.at(-1)!
  if (last.x === point.x && last.y === point.y) return sketch
  const vertices = [...tool.vertices.slice(0, -1), { ...last, x: point.x, y: point.y }]
  return { ...sketch, machine: { ...sketch.machine, toolState: { ...tool, vertices } } }
}

let vertexCounter = 0
const newIdOf = (context: PdfToolContext): (() => string) =>
  context.newId ?? (() => `dt${++vertexCounter}`)

/** A Line tool with `points` placed as new vertices, its held values gone. */
export function placedOnChainTool<T extends ChainToolState>(
  tool: T,
  points: readonly Point2[],
  newId: () => string,
): T {
  return {
    ...tool,
    vertices: [...tool.vertices, ...points.map((p) => ({ id: newId(), x: p.x, y: p.y }))],
    typed: {},
    hold: EMPTY_SNAP_HOLD,
    error: '',
  }
}

/** The adapter of a run in a sketch session. */
export function sessionDetectHost<S>(config: DetectSessionConfig<S>): DetectHost<S> {
  const { session, withSession, ...base } = config
  const host: DetectHost<S> = {
    ...base,
    line: (state) => sessionDetectLine(session(state)),
    follows: (state) => sessionDetectFollows(session(state)),
    closesByClick: () => true,
    place: (state, points, context) => {
      const sketch = session(state)
      const tool = sketch?.machine.toolState
      if (!sketch || tool?.tool !== 'chain') return state
      const placed = placedOnChainTool(tool, points, newIdOf(context))
      return withSession(state, {
        ...sketch,
        machine: { ...sketch.machine, toolState: placed },
      })
    },
    pointer: (state, event, context) => detectSessionPointer(host, state, event, context),
    stepBack: (state, context) => {
      const sketch = session(state)
      if (!sketch || !pdfSketchLineRuns(sketch)) return null
      const stepped = reducePdfSketch(sketch, { type: 'step-back' }, context).state
      return { state: withSession(state, stepped, '') }
    },
    moveLast: (state, point) => {
      const sketch = session(state)
      return sketch ? withSession(state, withLastSessionPoint(sketch, point)) : state
    },
    takeEnded: (step) => !!step.commit,
  }
  return host
}

/** What a click-by-click host writes. */
export interface DetectClickRunConfig<S> extends DetectHostBase<S> {
  /** The Line tool holding the placed chain (`ChainDrawState.line`, `ChainShapeState.sketch`). */
  chain(state: S): ChainToolState
  /** The page of the first point; null before it. */
  pageId(state: S): string | null
  /** The next segment is a line: not an Arc or Rectangle mode. */
  drawsLine(state: S): boolean
  /** The state with `points` on the chain (`placedOnChainTool`, and what the host notes per point). */
  place: DetectHost<S>['place']
  /** One point back, the host's own step (`step-back`). */
  stepBack: DetectHost<S>['stepBack']
  /**
   * An outline closes through `reduce` with a click on its first point (polygon, cloud). Absent:
   * the first point is placed again as any other, and the host closes it (Continue is a Linear).
   */
  closesByClick?: boolean
}

/** Whether a run drawn click by click takes a route now: a line, no typed value. */
const clickRunDetectFollows = (chain: ChainToolState, drawsLine: boolean): boolean =>
  drawsLine && !hasTyped(chain.typed)

/** The adapter of a run drawn click by click. */
export function clickRunDetectHost<S>(config: DetectClickRunConfig<S>): DetectHost<S> {
  const { chain, pageId, drawsLine, stepBack, closesByClick, ...base } = config
  const follows = (state: S) => clickRunDetectFollows(chain(state), drawsLine(state))
  const host: DetectHost<S> = {
    ...base,
    line: (state) => ({ vertices: chain(state).vertices, pageId: pageId(state) }),
    follows,
    closesByClick: () => !!closesByClick,
    pointer: (state, event, context) => detectClickPointer(host, state, event, context),
    // A held typed value goes first, as the host's own step (B5).
    stepBack: (state, context) => (follows(state) ? stepBack(state, context) : null),
    takeEnded: (step) => !!step.commit || !!step.edits || !!step.error,
  }
  return host
}
