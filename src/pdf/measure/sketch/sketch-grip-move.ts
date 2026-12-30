/**
 * Moving the lines and nodes of a PDF sketch session by their grips: what the page shows of the
 * move the grip machine runs (`src/editor/sketch/grip-move.ts`), and how its badges, axis chip and
 * keys reach the machine. Pure; `./sketch-session.ts` runs the events.
 */
import type { SketchCoreMachine } from '../../../editor/sketch/core/machine'
import {
  type GripEditEvent,
  type GripEditState,
  type SketchSelection,
} from '../../../editor/sketch/grip-edit'
import {
  SKETCH_MOVE_AXIS_LABELS,
  sketchGripFollowing,
  type SketchGripMoveView,
  sketchGripMoveView,
  type SketchMoveAxis,
  sketchMoveGrips,
} from '../../../editor/sketch/grip-move'
import type { SketchHover } from '../../../editor/sketch/hover-look'
import type { SketchTypedValues } from '../../../editor/sketch/tool-types'
import type { SnapTargets } from '../../../editor/snap/inference'
import type { SketchChain } from '../../../geometry/sketch'
import type { Point2 } from '../../../geometry/vec2'
import type { TypedInput } from '../../../shell/tools/hosted-tool-traits'
import {
  PDF_CONTEXT_FIELD,
  PDF_KEY_FIELD,
  type PdfPagePointer,
  type PdfToolMeasurement,
  type PdfToolMoveAxis,
  type PdfToolMoveGrip,
} from '../../tools/common'
import { pageToStack } from '../../view/page-layout'

/** Typed-input fields of a move's badges and chip. `:length`: a typed digit opens the distance. */
export const SKETCH_GRIP_MOVE_FIELDS = Object.freeze({
  length: 'sketch-grip:length',
  angle: 'sketch-grip:angle',
  axis: 'sketch-grip:axis',
})

export const SKETCH_FOLLOW_PROMPT = 'Click the destination, or type a distance'

/** The chip options' accessible names and tooltips. */
const AXIS_NAMES: Readonly<Record<SketchMoveAxis, string>> = {
  normal: 'Move along the line’s normal; joined lines keep their angles',
  xy: 'Move freely; joined lines turn',
  x: 'Lock X axis',
  y: 'Lock Y axis',
}

/** The badges and the chip stand beside the base point, CSS px right and up, so they stay put. */
const DISTANCE_OFFSET_PX = { x: -82, y: 11 }
const ANGLE_OFFSET_PX = { x: -82, y: 34 }

type WithMachine = { machine: SketchCoreMachine }

/** Whether a clicked grip follows the pointer: the next click places it. */
export const pdfSketchFollowing = (state: WithMachine): boolean =>
  sketchGripFollowing(state.machine.grip)

/** The state with a following grip put back, its selection kept; itself when none follows. */
export function pdfSketchFollowCanceled<S extends WithMachine>(state: S): S {
  if (!pdfSketchFollowing(state)) return state
  const { grip } = state.machine
  return {
    ...state,
    machine: {
      ...state.machine,
      grip: { ...grip, drag: null, preview: null, inference: null, error: '' },
    },
    error: '',
  }
}

const MOVE_KEYS: readonly string[] = ['x', 'y']
const NO_KEYS: readonly string[] = []

/**
 * What a hosted tool with a sketch session takes while a clicked grip follows: `X` and `Y` for the
 * axis, and the right-click, which cancels the move instead of opening the menu.
 */
export const pdfSketchMoveSlots = <S>(sketchOf: (state: S) => WithMachine | null | undefined) => {
  const follows = (state: S) => {
    const sketch = sketchOf(state)
    return !!sketch && pdfSketchFollowing(sketch)
  }
  return {
    keys: (state: S): readonly string[] => (follows(state) ? MOVE_KEYS : NO_KEYS),
    takesContext: follows,
  }
}

/** Whether a typed event is the running move's own; any other cancels a following grip first. */
export const isSketchMoveInput = (field: string | null): boolean =>
  field === null ||
  field === PDF_KEY_FIELD ||
  field === PDF_CONTEXT_FIELD ||
  (Object.values(SKETCH_GRIP_MOVE_FIELDS) as string[]).includes(field)

/** The grip event of a move's typed input (badge, chip, key or right-click), or null. */
export function sketchMoveEventOf(grip: GripEditState, input: TypedInput): GripEditEvent | null {
  const move = grip.drag?.move
  if (!move) return null
  const { field, value } = input
  if (field === PDF_CONTEXT_FIELD) return { type: 'escape' }
  if (field === PDF_KEY_FIELD) {
    if (value !== 'x' && value !== 'y') return null
    return { type: 'axis', axis: move.axis === value ? 'xy' : value }
  }
  if (field === SKETCH_GRIP_MOVE_FIELDS.axis)
    return move.axes.includes(value as SketchMoveAxis)
      ? { type: 'axis', axis: value as SketchMoveAxis }
      : null
  // The badge's Escape frees what is held.
  if (field === null) return { type: 'type', values: {} }
  const key: keyof SketchTypedValues | null =
    field === SKETCH_GRIP_MOVE_FIELDS.length
      ? 'lengthMm'
      : field === SKETCH_GRIP_MOVE_FIELDS.angle
        ? 'angleDegrees'
        : null
  if (!key) return null
  const { [key]: _freed, ...others } = move.typed
  if (value === null) return { type: 'type', values: others }
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  return {
    type: 'type',
    values: { ...others, [key]: number },
    ...(input.commit ? { place: true } : {}),
  }
}

/** The badges and chip of a move, page mm; the lengths show in the scale under their points. */
export function sketchMoveHud(view: SketchGripMoveView): {
  measurements: PdfToolMeasurement[]
  axis: PdfToolMoveAxis
} {
  const { from, to, typed } = view
  const direction = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI
  return {
    measurements: [
      {
        field: SKETCH_GRIP_MOVE_FIELDS.length,
        label: 'Move distance',
        kind: 'length',
        value: typed.lengthMm ?? view.distanceMm,
        at: from,
        scalePoint: from,
        offsetPx: DISTANCE_OFFSET_PX,
        locked: typed.lengthMm !== undefined,
      },
      // A direction can be typed only where the move is free, and only with no button held.
      ...(view.axis === 'xy' && (view.following || typed.angleDegrees !== undefined)
        ? [
            {
              field: SKETCH_GRIP_MOVE_FIELDS.angle,
              label: 'Move angle',
              kind: 'angle' as const,
              value: typed.angleDegrees ?? direction,
              at: from,
              offsetPx: ANGLE_OFFSET_PX,
              locked: typed.angleDegrees !== undefined,
            },
          ]
        : []),
      ...view.lengths.map(
        ({ key, start, end, lengthMm }): PdfToolMeasurement => ({
          field: `sketch-grip:joined:${key}`,
          label: 'Line length',
          kind: 'length',
          value: lengthMm,
          at: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
          scalePoint: start,
          readOnly: true,
        }),
      ),
    ],
    axis: {
      field: SKETCH_GRIP_MOVE_FIELDS.axis,
      value: view.axis,
      options: view.axes.map((axis) => ({
        value: axis,
        label: SKETCH_MOVE_AXIS_LABELS[axis],
        name: AXIS_NAMES[axis],
        ...(axis === 'normal' && view.normalDisabled
          ? { disabledReason: view.normalDisabled }
          : {}),
      })),
      at: from,
      offsetPx: DISTANCE_OFFSET_PX,
    },
  }
}

/**
 * The move grips of the selected lines and of a hovered one (faint), and the halo of a moving node,
 * on the chains as drawn. At the host's live scale: a short line's grip stands beside it.
 */
export function sketchMoveGripMarks(
  chains: readonly SketchChain[],
  grip: GripEditState,
  hovered: SketchHover | null,
  mmPerPixel: number,
): PdfToolMoveGrip[] {
  const move = sketchGripMoveView(grip)
  const hover =
    hovered?.kind === 'segment' || hovered?.kind === 'move'
      ? { chainId: hovered.chainId, startVertexId: hovered.startVertexId }
      : null
  const marks = sketchMoveGrips(chains, grip.selection, { mmPerPixel, hover }).map(
    ({ chainId, startVertexId, point, faint }): PdfToolMoveGrip => ({
      at: point,
      state: faint
        ? 'faint'
        : move && move.kind !== 'node'
          ? 'active'
          : hovered?.kind === 'move' &&
              hovered.chainId === chainId &&
              hovered.startVertexId === startVertexId
            ? 'hover'
            : 'rest',
    }),
  )
  return move?.kind === 'node' ? [...marks, { at: move.to, state: 'node' }] : marks
}

/** The move grips a press can take: the selected lines', never a hovered line's faint one. */
export const pressableMoveGrips = (
  chains: readonly SketchChain[],
  selection: readonly SketchSelection[],
  mmPerPixel: number,
) => (selection.length ? sketchMoveGrips(chains, selection, { mmPerPixel }) : [])

/** Whether a page point is in what the page view shows; always, where the pointer does not say. */
export const inPageView = (
  sample: Pick<PdfPagePointer, 'page' | 'visible'>,
  point: Point2,
): boolean => {
  const { visible, page } = sample
  if (!visible) return true
  const at = pageToStack(page.slot, point)
  return (
    at.x >= visible.min.x && at.x <= visible.max.x && at.y >= visible.min.y && at.y <= visible.max.y
  )
}

/**
 * The session's own targets with the points outside the page view lining nothing up. The page's
 * targets carry no view scope, so this is done here rather than by the snap engine's.
 */
export function ownTargetsInView(
  targets: SnapTargets,
  sample: Pick<PdfPagePointer, 'page' | 'visible'>,
): SnapTargets {
  if (!sample.visible) return targets
  return {
    ...targets,
    points: targets.points.map((target) =>
      target.align && !inPageView(sample, target.point) ? { ...target, align: false } : target,
    ),
  }
}
