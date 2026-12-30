/**
 * The refusals of the `Z` toggle of Move, Copy and Array, record-free so the sketch-session target
 * (`session-move-target.ts`) reads them without the design layer.
 */
import type { MoveAxis } from './tools/move-destination'

export type { MoveAxis }

/**
 * `'z'` moves the model vertically in Floor and Ceiling plans and the Isometric view only: a
 * Section, a 2D or drafting view, the definition workspace and a family or object edit session
 * refuse it.
 */
export const MOVE_Z_VIEW_REASON = 'Move along Z works in plans and the Isometric view.'

/** 2D items (detail lines, regions, annotations, dimensions) have no height to move along Z. */
export const MOVE_Z_2D_REASON = '2D items cannot move along Z.'

/**
 * Walls on one level may not overlap in plan, whatever their heights (the wall network nodes them
 * in plan), so a copy straight above them is refused; moving them along Z is not.
 */
export const MOVE_Z_WALL_COPY_REASON =
  'Walls cannot be copied straight above themselves on the same level. Use Copy to Level, or move them along Z.'

/** All Move, Copy and Array axis lock modes. */
export const MOVE_AXIS_MODES = ['xy', 'x', 'y', 'z', '3d'] as const

/** Whether `value` is a valid `MoveAxis` mode. */
export const isMoveAxis = (value: unknown): value is MoveAxis =>
  typeof value === 'string' && (MOVE_AXIS_MODES as readonly string[]).includes(value)

/** Whether the axis is the vertical one. */
export const isZAxis = (axis: MoveAxis | undefined): axis is 'z' => axis === 'z'

/** Whether the axis locks horizontal motion to a single plan axis (`'x'` or `'y'`). */
export const isPlanAxisLock = (axis: MoveAxis | undefined): axis is 'x' | 'y' =>
  axis === 'x' || axis === 'y'

/** Whether the axis is true 3D vector mode (`'3d'`). */
export const is3DAxis = (axis: MoveAxis | undefined): axis is '3d' => axis === '3d'

/** Whether the axis can change elevation (`'z'` or `'3d'`). */
export const moveAxisUsesZ = (axis: MoveAxis | undefined): axis is 'z' | '3d' =>
  axis === 'z' || axis === '3d'
