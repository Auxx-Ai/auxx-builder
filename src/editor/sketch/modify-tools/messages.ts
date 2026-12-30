/**
 * The session modify tools' ids, labels and messages, in a leaf module: `modify-policy.ts` reads
 * them, and the tools read `modify-policy.ts` (TU-MOD-1), so they cannot live in `tools.ts`.
 * Re-exported from `tools.ts` under the same names.
 */
export const SKETCH_MODIFY_TOOLS = [
  'move',
  'copy',
  'array',
  'rotate',
  'scale',
  'align',
  'trim',
  'offset',
  'mirror',
  'mirror-draw',
  'split',
] as const
export type SketchModifyToolKind = (typeof SKETCH_MODIFY_TOOLS)[number]
export const isSketchModifyTool = (tool: unknown): tool is SketchModifyToolKind =>
  (SKETCH_MODIFY_TOOLS as readonly unknown[]).includes(tool)

/** Tool names for status text and the registry (the editor actions of the same ids). */
export const SKETCH_MODIFY_LABELS: Readonly<Record<SketchModifyToolKind, string>> = Object.freeze({
  move: 'Move',
  copy: 'Copy',
  array: 'Linear Array',
  rotate: 'Rotate',
  scale: 'Scale',
  align: 'Align',
  trim: 'Trim/Extend',
  offset: 'Offset',
  mirror: 'Mirror, pick axis',
  'mirror-draw': 'Mirror, draw axis',
  split: 'Split',
})

/** A zero turn, in every mode that says why (`RF-GATE-5`: one message in model and sketch tools). */
export const ZERO_ANGLE_MESSAGE = 'Turn by an angle other than zero.'
/** Rotate and Scale: a reference on the origin, model and sketch tools alike (`RF-GATE-5`). */
export const REFERENCE_AT_ORIGIN_MESSAGE = 'Pick a reference point away from the origin.'
/** Scale: a factor of 1, which changes nothing. */
export const SCALE_UNIT_FACTOR_MESSAGE = 'Scale by a factor other than 1.'
/** Scale: a factor that is zero, negative or not a number (also a new length picked on the origin). */
export const SCALE_INVALID_FACTOR_MESSAGE = 'Enter a factor greater than zero, such as 2 or 150%.'
export const ALIGN_TARGET_MESSAGE = 'Click a line to align to.'
export const ALIGN_SKETCH_LINE_MESSAGE = 'Click a sketch line to move onto it.'
export const ALIGN_PARALLEL_MESSAGE = 'Align needs parallel lines.'
export const ALIGN_SAME_LINE_MESSAGE = 'Pick a different line to align.'
export const ALIGNED_MESSAGE = 'The line is already aligned.'
/** Align (sketch curves, phase 1): a curved segment as either pick. */
export const ALIGN_CURVE_MESSAGE = 'Align works on straight lines only.'
/** Mirror (sketch curves, phase 1): a curved segment picked as the axis. */
export const MIRROR_CURVE_AXIS_MESSAGE = 'Click a straight line to mirror about.'
export const TRIM_SKETCH_LINE_MESSAGE = 'Click a sketch line on the part to keep.'
export const TRIM_SECOND_MESSAGE = 'Click a second line or a boundary on the part to keep.'
/** Trim/Extend Single: the first step's prompt, and a first click on nothing. */
export const TRIM_BOUNDARY_MESSAGE = 'Click the boundary.'
/** Trim/Extend Single: the second step's prompt, and a second click that is no sketch line. */
export const TRIM_ELEMENT_MESSAGE = 'Click the sketch line to trim or extend, on the part to keep.'
export const OFFSET_LINE_MESSAGE = 'Click a sketch line to offset.'
/** Mirror (TU-MOD-1): a pick that is not on a line, edge or face. */
export const MIRROR_PICK_AXIS_MESSAGE = 'Click a line to mirror about.'
/** Mirror (TU-MOD-1): the second axis point on the first, model and sketch tools alike (`RF-GATE-5`). */
export const MIRROR_ZERO_AXIS_MESSAGE = 'Pick a second point away from the first.'
/** Split (TU-MOD-5): the first step's prompt. */
export const SPLIT_FIRST_MESSAGE = 'Click a sketch line where it should split.'
/** Split (TU-MOD-5): the second step's prompt (a line a piece can be cut out of). */
export const SPLIT_SECOND_MESSAGE =
  'Click a second point on the same line to remove the piece between, or press Enter to split here.'
/** Split (TU-MOD-5): a second click on another line or on nothing; the first point stays. */
export const SPLIT_SECOND_PICK_MESSAGE =
  'Click a second point on the same line, or press Enter to split at the first point.'
/** Split (TU-MOD-5): a click on a vertex of a closed line, where there is nothing to insert. */
export const SPLIT_HAS_POINT_MESSAGE = 'The line already has a point here.'
/** Split (TU-MOD-5): the axis line of a revolve's profile session. */
export const SPLIT_AXIS_MESSAGE = 'The revolve axis cannot be split.'
