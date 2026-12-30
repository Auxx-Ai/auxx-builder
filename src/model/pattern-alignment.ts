/**
 * Model pattern placement. CONTRACT written by the coordinator; `PT-1` added the saved field and
 * its validation (`patternAlignmentsErrors`), `PT-6` implements the bodies, the Align pattern
 * command and its UI, `PT-2` draws with `modelPatternFrame`.
 *
 * A model pattern starts at its element (a wall's start point along its direction; a floor's,
 * roof's or ceiling's first sketch point along +X), never at the camera, so it never moves when
 * the view changes. Align pattern saves, per face, an offset (model mm, in the face's frame) and a
 * turn on top of that start. Drafting patterns ignore both: they keep their paper frame.
 */

/** One face's saved alignment: an offset along and across the face's frame, and a turn. */
export interface PatternAlignment {
  offsetXMm: number
  offsetYMm: number
  angleRad: number
}

/**
 * The face an alignment belongs to. Walls: `'cut'` (plan and section cut), `'exterior'`,
 * `'interior'`, `'top'`; floors, roofs and ceilings: `'top'`, `'bottom'`, `'cut'`.
 */
export type PatternFaceKey = 'cut' | 'exterior' | 'interior' | 'top' | 'bottom'

export const PATTERN_FACE_KEYS: readonly PatternFaceKey[] = [
  'cut',
  'exterior',
  'interior',
  'top',
  'bottom',
]

/**
 * Saved on walls, floors, roofs and ceilings (`patternAlignments?`, schema `PATTERN_REFS_SCHEMA`);
 * absent faces use the element's start alone.
 */
export type PatternAlignments = Partial<Record<PatternFaceKey, PatternAlignment>>

const ALIGNMENT_KEYS: readonly string[] = ['offsetXMm', 'offsetYMm', 'angleRad']

/**
 * Problems of a saved `patternAlignments` (`PATTERN_REFS_SCHEMA`): a plain object keyed by known
 * face keys, each an alignment of exactly finite `offsetXMm`, `offsetYMm` and `angleRad`.
 */
export function patternAlignmentsErrors(value: unknown): string[] {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return ['invalid pattern alignments']
  const errors: string[] = []
  for (const [face, alignment] of Object.entries(value)) {
    if (!(PATTERN_FACE_KEYS as readonly string[]).includes(face)) {
      errors.push(`invalid pattern alignment face ${face}`)
      continue
    }
    if (
      alignment === null ||
      typeof alignment !== 'object' ||
      Array.isArray(alignment) ||
      Object.keys(alignment).some((key) => !ALIGNMENT_KEYS.includes(key)) ||
      ALIGNMENT_KEYS.some((key) => !Number.isFinite((alignment as Record<string, unknown>)[key]))
    )
      errors.push(`invalid pattern alignment of face ${face}`)
  }
  return errors
}

/**
 * Where a model pattern's origin sits and how it is turned on a face, in plan model mm and
 * radians: the element's start (`anchor`, `angleRad` of its direction) plus the face's saved
 * alignment.
 */
export interface ModelPatternFrame {
  originMm: { x: number; y: number }
  angleRad: number
}

/** The frame of a model pattern on `face` of an element starting at `anchor` along `angleRad`. */
export function modelPatternFrame(
  anchor: { x: number; y: number },
  angleRad: number,
  alignment: PatternAlignment | undefined,
): ModelPatternFrame {
  if (!alignment) return { originMm: { x: anchor.x, y: anchor.y }, angleRad }
  const c = Math.cos(angleRad)
  const s = Math.sin(angleRad)
  return {
    originMm: {
      x: anchor.x + alignment.offsetXMm * c - alignment.offsetYMm * s,
      y: anchor.y + alignment.offsetXMm * s + alignment.offsetYMm * c,
    },
    angleRad: angleRad + alignment.angleRad,
  }
}

/** Faces an alignment may be saved on, per element kind (PT13): walls, and slabs (floors, roofs, ceilings). */
export const WALL_PATTERN_FACES: readonly PatternFaceKey[] = ['cut', 'exterior', 'interior', 'top']
export const SLAB_PATTERN_FACES: readonly PatternFaceKey[] = ['top', 'bottom', 'cut']

/** No offset and no turn: the same as an absent face. */
export const IDENTITY_PATTERN_ALIGNMENT: PatternAlignment = Object.freeze({
  offsetXMm: 0,
  offsetYMm: 0,
  angleRad: 0,
})

/** Saved alignment angles are kept in [−π, π). */
export function normalizeAlignmentAngle(rad: number): number {
  if (rad >= -Math.PI && rad < Math.PI) return rad === 0 ? 0 : rad
  const turn = 2 * Math.PI
  const wrapped = ((((rad + Math.PI) % turn) + turn) % turn) - Math.PI
  return Object.is(wrapped, -0) ? 0 : wrapped
}

/** Whether `alignment` changes nothing (zero offsets, no turn modulo a full turn). */
export function isIdentityPatternAlignment(alignment: PatternAlignment): boolean {
  return (
    alignment.offsetXMm === 0 &&
    alignment.offsetYMm === 0 &&
    normalizeAlignmentAngle(alignment.angleRad) === 0
  )
}

/**
 * The alignment that puts a model pattern at `frame` on an element starting at `anchor` along
 * `angleRad`: the inverse of `modelPatternFrame`.
 */
export function alignmentFromFrame(
  anchor: { x: number; y: number },
  angleRad: number,
  frame: ModelPatternFrame,
): PatternAlignment {
  const c = Math.cos(angleRad)
  const s = Math.sin(angleRad)
  const dx = frame.originMm.x - anchor.x
  const dy = frame.originMm.y - anchor.y
  return {
    offsetXMm: dx * c + dy * s,
    offsetYMm: -dx * s + dy * c,
    angleRad: normalizeAlignmentAngle(frame.angleRad - angleRad),
  }
}

/** A straight line between two plan points (model mm). */
export interface PlanLine {
  start: { x: number; y: number }
  end: { x: number; y: number }
}

export const DEGENERATE_ALIGN_LINE = 'Pick a pattern line and an edge that have a length.'

/**
 * Revit Align on a model pattern: the frame after the picked pattern line (`pickedLine`, plan mm,
 * drawn by `frame`) is turned parallel to `target` by the smaller turn (lines have no direction,
 * so at most a quarter turn either way) about its start, then moved across onto `target`'s line.
 * Throws `DEGENERATE_ALIGN_LINE` for a line without length.
 */
export function alignedPatternFrame(
  frame: ModelPatternFrame,
  pickedLine: PlanLine,
  target: PlanLine,
): ModelPatternFrame {
  const px = pickedLine.end.x - pickedLine.start.x
  const py = pickedLine.end.y - pickedLine.start.y
  const tx = target.end.x - target.start.x
  const ty = target.end.y - target.start.y
  const targetLength = Math.hypot(tx, ty)
  if (Math.hypot(px, py) === 0 || targetLength === 0) throw new Error(DEGENERATE_ALIGN_LINE)
  let turn = normalizeAlignmentAngle(Math.atan2(ty, tx) - Math.atan2(py, px))
  if (turn >= Math.PI / 2) turn -= Math.PI
  else if (turn < -Math.PI / 2) turn += Math.PI
  const c = Math.cos(turn)
  const s = Math.sin(turn)
  const pivot = pickedLine.start
  const ox = frame.originMm.x - pivot.x
  const oy = frame.originMm.y - pivot.y
  // The turned line passes through `pivot`; move it across by its distance to the target line.
  const nx = -ty / targetLength
  const ny = tx / targetLength
  const across = (target.start.x - pivot.x) * nx + (target.start.y - pivot.y) * ny
  return {
    originMm: {
      x: pivot.x + ox * c - oy * s + across * nx,
      y: pivot.y + ox * s + oy * c + across * ny,
    },
    angleRad: frame.angleRad + turn,
  }
}

/**
 * The alignment of Align pattern (PT13) on an element starting at `element.anchor` along
 * `element.angleRad`, whose pattern is now drawn at `frame`: the picked pattern line comes to lie
 * on the target edge, parallel to it (`alignedPatternFrame`, `alignmentFromFrame`).
 */
export function alignmentFromPick(
  frame: ModelPatternFrame,
  pickedLine: PlanLine,
  target: PlanLine,
  element: { anchor: { x: number; y: number }; angleRad: number },
): PatternAlignment {
  return alignmentFromFrame(
    element.anchor,
    element.angleRad,
    alignedPatternFrame(frame, pickedLine, target),
  )
}
