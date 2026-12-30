/**
 * Moving sketch lines and nodes by their grips (SMG): the axis a move keeps to, the move grips a
 * selection shows, and what a moving grip measures. Pure; the grip machine (`./grip-edit.ts`) runs
 * the move, the builder's overlay and the PDF's preview draw it.
 */
import { INTERACTION_DEFAULTS } from '../../config/editor-policy'
import {
  chainSegments,
  curveMidpoint,
  type ChainSegment,
  type SketchChain,
} from '../../geometry/sketch'
import {
  addScaled,
  distance,
  dot,
  perpendicular,
  sub,
  unit,
  type Point2,
} from '../../geometry/vec2'
import { type GripEditState, sketchCircle, sketchMoveBase, type SketchSelection } from './grip-edit'
import type { SketchTypedValues } from './tool-types'

/**
 * `normal`: a single straight line moves along its normal and its joined lines keep their
 * directions (SMG9); `xy`: free in the sketch plane; `x`, `y`: along one sketch axis.
 */
export type SketchMoveAxis = 'normal' | 'xy' | 'x' | 'y'

/** The axis chip's labels and accessible names (SMG10). */
export const SKETCH_MOVE_AXIS_LABELS: Readonly<Record<SketchMoveAxis, string>> = {
  normal: 'Normal',
  xy: 'XY',
  x: 'X',
  y: 'Y',
}

/** The move of a line, a node or several items that a grip drag carries (`GripEditState.drag.move`). */
export interface SketchGripMove {
  kind: 'line' | 'node' | 'items'
  axis: SketchMoveAxis
  /** The chip's options, in order: `normal` only for one straight line (SMG9, SMG10). */
  axes: readonly SketchMoveAxis[]
  /** Why `normal` is offered but cannot be chosen here; absent: it can. */
  normalDisabled?: string
  /** The typed distance (`lengthMm`) and, under `xy`, direction (`angleDegrees`). */
  typed: SketchTypedValues
}

/** A selected (or, `faint`, hovered) line's move grip (SMG2, SMG4, SMG5). */
export interface SketchMoveGrip {
  chainId: string
  startVertexId: string
  /** Where the grip is drawn and hit: beside the line when it is short on screen. */
  point: Point2
  faint: boolean
}

export interface SketchMoveGripOptions {
  mmPerPixel: number
  /** The hovered line, shown faintly when it is not selected. */
  hover?: { chainId: string; startVertexId: string } | null
  /** Chains that stay one straight line and show no middle grip (`hitSketchGrip`'s `lines`). */
  lines?: readonly string[]
}

/**
 * How far beside its base point a grip is drawn that would cover a node or another handle, px:
 * clear of a node's hit radius.
 */
const BESIDE_PX = 18

/**
 * Where a line's move grip is drawn and hit: at its base point (`sketchMoveBase`), or beside it on
 * a line that is short on screen (SMG5) and on a curve whose own middle handle would lie under it.
 * The side is fixed by the shape: away from a curve, above a straight line (right of a vertical one).
 */
function gripPoint(chain: SketchChain, segment: ChainSegment, mmPerPixel: number): Point2 {
  const base = sketchMoveBase(chain, segment)
  const beside = BESIDE_PX * mmPerPixel
  const size = distance(segment.start, segment.end)
  const circle = sketchCircle(chain)
  const handle = segment.curve && !circle ? curveMidpoint(segment) : null
  if (
    size >= INTERACTION_DEFAULTS.sketchMoveGripMinLinePx * mmPerPixel &&
    !(handle && distance(handle, base) < beside)
  )
    return base
  const normal = unit(perpendicular(sub(segment.end, segment.start)))
  if (!normal) return base
  const away = handle ? dot(normal, sub(base, handle)) : 0
  const up = away || (Math.abs(normal.y) > 1e-9 ? normal.y : normal.x)
  return addScaled(base, normal, Math.sign(up) * (beside + (circle?.radius ?? 0)))
}

/** The move grips `selection` shows on `chains`. */
export function sketchMoveGrips(
  chains: readonly SketchChain[],
  selection: readonly SketchSelection[],
  options: SketchMoveGripOptions,
): SketchMoveGrip[] {
  const grips: SketchMoveGrip[] = []
  const add = (item: { chainId: string; startVertexId: string }, faint: boolean) => {
    const chain = chains.find((entry) => entry.id === item.chainId)
    if (!chain || options.lines?.includes(chain.id)) return
    const segment = chainSegments(chain).find((entry) => entry.startVertexId === item.startVertexId)
    if (!segment) return
    // A circle's two arcs have one grip, at its center.
    const shown = grips.some(
      (grip) =>
        grip.chainId === chain.id &&
        (grip.startVertexId === item.startVertexId || sketchCircle(chain) !== null),
    )
    if (shown) return
    grips.push({
      chainId: chain.id,
      startVertexId: item.startVertexId,
      point: gripPoint(chain, segment, options.mmPerPixel),
      faint,
    })
  }
  for (const item of selection) if (item.kind === 'segment') add(item, false)
  if (options.hover) add(options.hover, true)
  return grips
}

/** What a moving grip shows: its badges, its travel line and the chip. */
export interface SketchGripMoveView extends SketchGripMove {
  /** The base point, and where the move has taken it (typed and axis applied). */
  from: Point2
  to: Point2
  distanceMm: number
  /** True after a click: the next click places. False while a button holds the drag. */
  following: boolean
  /** A moving node's joined straight lines as they would lie, for the read-only length badges. */
  lengths: readonly {
    key: string
    start: Point2
    end: Point2
    lengthMm: number
  }[]
}

/** The view of the move `grip` carries; null when it carries none, or has not passed the threshold. */
export function sketchGripMoveView(grip: GripEditState): SketchGripMoveView | null {
  const { drag } = grip
  if (!drag?.move || !(drag.moved || drag.following)) return null
  const from = drag.origin
  const to = drag.to ?? from
  const chain =
    drag.move.kind === 'node'
      ? (grip.preview ?? drag.base).find((entry) => entry.id === drag.chainId)
      : undefined
  return {
    ...drag.move,
    from: { ...from },
    to: { ...to },
    distanceMm: distance(from, to),
    following: !!drag.following,
    lengths: (chain ? chainSegments(chain) : [])
      .filter(
        (segment) =>
          !segment.curve &&
          (segment.startVertexId === drag.vertexId || segment.endVertexId === drag.vertexId),
      )
      .map(({ startVertexId, start, end }) => ({
        key: `${drag.chainId}:${startVertexId}`,
        start: { x: start.x, y: start.y },
        end: { x: end.x, y: end.y },
        lengthMm: distance(start, end),
      })),
  }
}

/** Whether a clicked grip follows the pointer (the next click places it). */
export const sketchGripFollowing = (grip: GripEditState): boolean => !!grip.drag?.following
