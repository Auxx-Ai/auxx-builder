/**
 * The marks the transform tools draw on the canvas, as plain points: the origin's cross, the rays
 * and the angle arc, the same in the builder and the PDF app. Pure, and in the tool's own 2D frame:
 * the host maps the points to the world and picks the colors.
 *
 * Sizes are on screen, so a host computes these when it draws, with the live `mmPerPixel`; a preview
 * carries `TransformMarkInput` rather than the marks, which a zoom would leave stale.
 */
import { TRANSFORM_MARKS } from '../config/editor-policy'
import { addScaled, distance, type Point2 } from '../geometry/vec2'

export type TransformMarkInput =
  | {
      tool: 'rotate'
      /** The pivot; nothing is drawn before it is picked. */
      origin: Point2 | null
      /** Unit direction of the reference ray. */
      reference: Point2 | null
      /** Unit direction of the angle ray (`rotateShownDirection`). */
      direction: Point2 | null
      /** The pointer: the rays' length, and the rubber band while there is no angle ray. */
      pointer: Point2 | null
      /** Counterclockwise from the reference; the arc sweeps this way. */
      angleRadians: number
    }
  | {
      tool: 'scale'
      /** The origin; nothing is drawn before it is picked. */
      origin: Point2 | null
      /** The reference point: where the dashed line ends. */
      reference: Point2 | null
      /** Where the solid factor line ends (`scaleFactorEnd`). */
      factorEnd: Point2 | null
      /** The pointer: the rubber band before the reference. */
      pointer: Point2 | null
    }
  /** Move, Copy, Array and a drawn Mirror axis: the line from the base point to the cursor. */
  | { tool: 'line'; from: Point2 | null; to: Point2 | null }

/** What a stroke is, whatever color it takes. */
export type TransformMarkRole =
  | 'cross'
  | 'reference'
  | 'angle'
  | 'rubber-band'
  | 'factor'
  | 'pick-line'
  | 'arc'

/** The palette entry a stroke is drawn in. */
export type TransformMarkColor = 'pick' | 'moveGhost' | 'snap'

export interface TransformMarkStroke {
  role: TransformMarkRole
  color: TransformMarkColor
  /** Separate segments, as pairs of points. */
  points: Point2[]
  /** The dash in the frame's millimeters at this zoom, or null for a solid stroke. */
  dashMm: number | null
}

/** One stroke of a role at most, in the order they are drawn. */
export interface TransformMarks {
  crosses: TransformMarkStroke[]
  lines: TransformMarkStroke[]
  arcs: TransformMarkStroke[]
}

const crossAt = (origin: Point2, mmPerPixel: number): TransformMarkStroke => {
  const arm = TRANSFORM_MARKS.crossArmPx * mmPerPixel
  return {
    role: 'cross',
    color: 'pick',
    points: [
      { x: origin.x - arm, y: origin.y },
      { x: origin.x + arm, y: origin.y },
      { x: origin.x, y: origin.y - arm },
      { x: origin.x, y: origin.y + arm },
    ],
    dashMm: null,
  }
}

const solidLine = (role: TransformMarkRole, from: Point2, to: Point2): TransformMarkStroke => ({
  role,
  color: 'pick',
  points: [from, to],
  dashMm: null,
})

const dashedLine = (
  role: TransformMarkRole,
  from: Point2,
  to: Point2,
  mmPerPixel: number,
): TransformMarkStroke => ({
  role,
  color: 'moveGhost',
  points: [from, to],
  dashMm: TRANSFORM_MARKS.dashPx * mmPerPixel,
})

function rotateMarks(
  input: Extract<TransformMarkInput, { tool: 'rotate' }>,
  origin: Point2,
  mmPerPixel: number,
): TransformMarks {
  const { reference, direction, pointer, angleRadians } = input
  const length = Math.max(
    pointer ? distance(pointer, origin) : 0,
    TRANSFORM_MARKS.minRayPx * mmPerPixel,
  )
  const lines: TransformMarkStroke[] = []
  if (reference)
    lines.push(dashedLine('reference', origin, addScaled(origin, reference, length), mmPerPixel))
  if (direction) lines.push(solidLine('angle', origin, addScaled(origin, direction, length)))
  else if (pointer) lines.push(dashedLine('rubber-band', origin, pointer, mmPerPixel))
  const arcs: TransformMarkStroke[] = []
  if (reference && Math.abs(angleRadians) > TRANSFORM_MARKS.arcMinAngleRadians) {
    const radius = Math.min(
      length * TRANSFORM_MARKS.arcRadiusOfRay,
      TRANSFORM_MARKS.arcMaxRadiusPx * mmPerPixel,
    )
    const start = Math.atan2(reference.y, reference.x)
    const points: Point2[] = []
    for (let i = 0; i < TRANSFORM_MARKS.arcSegments; i++)
      for (const t of [i / TRANSFORM_MARKS.arcSegments, (i + 1) / TRANSFORM_MARKS.arcSegments]) {
        const a = start + angleRadians * t
        points.push(addScaled(origin, { x: Math.cos(a), y: Math.sin(a) }, radius))
      }
    arcs.push({ role: 'arc', color: 'snap', points, dashMm: null })
  }
  return { crosses: [crossAt(origin, mmPerPixel)], lines, arcs }
}

function scaleMarks(
  input: Extract<TransformMarkInput, { tool: 'scale' }>,
  origin: Point2,
  mmPerPixel: number,
): TransformMarks {
  const lines: TransformMarkStroke[] = []
  // Before the reference is set a dashed rubber band follows the pointer; then it is the reference.
  if (input.reference) lines.push(dashedLine('reference', origin, input.reference, mmPerPixel))
  else if (input.pointer) lines.push(dashedLine('rubber-band', origin, input.pointer, mmPerPixel))
  if (input.factorEnd) lines.push(solidLine('factor', origin, input.factorEnd))
  return { crosses: [crossAt(origin, mmPerPixel)], lines, arcs: [] }
}

/** The marks of `input` at this zoom; none before the origin or base point is picked. */
export function transformMarks(input: TransformMarkInput, mmPerPixel: number): TransformMarks {
  if (input.tool === 'line')
    return {
      crosses: [],
      lines: input.from && input.to ? [solidLine('pick-line', input.from, input.to)] : [],
      arcs: [],
    }
  if (!input.origin) return { crosses: [], lines: [], arcs: [] }
  return input.tool === 'rotate'
    ? rotateMarks(input, input.origin, mmPerPixel)
    : scaleMarks(input, input.origin, mmPerPixel)
}
