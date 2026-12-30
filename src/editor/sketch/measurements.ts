/**
 * Live length/angle (chain), width/height (rectangle), radius (circle, arc) and axis (ellipse)
 * badges, expressed as the shared transient
 * `CanvasMeasurement` descriptors so the existing measurement badge components render and parse
 * them exactly like wall creation. Anchors are world points from the sketch-plane adapter.
 */
import { addScaled, distance, length, type Point2 } from '../../geometry/vec2'
import type { CanvasMeasurement, MeasurementPoint } from '../measurement-types'
import { chainSegmentMeasure } from './chain-tool'
import type { SketchPlane } from './plane-types'
import type { SketchToolState } from './tools'
import type { SketchTypedValues } from './tool-types'
import {
  isSketchModifyTool,
  modifyRotationDegrees,
  modifyScaleFactor,
  type SketchModifyState,
} from './modify-tools'
import { formatScaleFactor } from '../actions/tools/scale-machine'
import { arcToolRadius } from './arc-tool'
import { ellipseToolSecondAxis } from './ellipse-tool'
import { degToRad, normalizeDegrees } from '../../units/angle'

/** IDs end in `:length` where the editor's digit hand-off should open that badge first. */
export const SKETCH_MEASUREMENT_IDS = {
  length: 'sketch:length',
  angle: 'sketch:angle',
  width: 'sketch-rectangle:length',
  height: 'sketch-rectangle:height',
  /** Rotate's angle inside a session; `:typed` lets digits open it (measurement badge hand-off). */
  rotation: 'sketch-rotate:typed',
  /** Scale's factor inside a session; `:typed` lets digits open it, as Rotate's angle. */
  scale: 'sketch-scale:typed',
  /** Circle and Arc: the radius; `:length` lets digits open it. */
  radius: 'sketch-radius:length',
  /** Ellipse: the second semi-axis; `:length` lets digits open it. */
  secondAxis: 'sketch-ellipse-axis:length',
} as const

const OFFSET_PX = 22
const ARC_PX = 36

/**
 * Sketch-frame angle ↔ displayed angle (counterclockwise from the viewer's horizontal). A mirrored
 * plane (flipped section, whose sketch +x points to the viewer's left) reflects the angle; the
 * mapping is its own inverse.
 */
export function sketchDisplayAngle(
  angleDegrees: number,
  plane?: Pick<SketchPlane, 'mirrored'> | null,
) {
  return plane?.mirrored ? normalizeDegrees(540 - angleDegrees) : angleDegrees
}

/** Length and angle badges of one segment; the ids default to the sketch chain's. */
export interface SegmentMeasurementIds {
  length: string
  angle: string
}

/**
 * Length and angle badges from `start` towards `live` (chain drawing; Move, Copy and Array in a
 * session and in the editor): the length on an offset dimension line with extension lines, the
 * angle on an arc from the viewer's horizontal at `start`. `typed` holds the values shown locked.
 * Angles in `typed` are in the sketch frame; the badge shows them from the viewer's horizontal.
 */
export function segmentMeasurements(
  start: Point2,
  live: Point2 | null,
  typed: Pick<SketchTypedValues, 'lengthMm' | 'angleDegrees'>,
  mmPerPixel: number,
  plane: SketchPlane,
  labels: { length: string; angle: string },
  ids: SegmentMeasurementIds = SKETCH_MEASUREMENT_IDS,
  hints: { length: string; angle: string } = {
    length: 'Type a length; Tab to the angle; Enter places the point.',
    angle: 'Angle from the view horizontal, counterclockwise.',
  },
  /** 1: the dimension line on the left of `start` → `live`; −1: on its right. */
  side: 1 | -1 = 1,
): CanvasMeasurement[] {
  const world = (p: Point2): MeasurementPoint => plane.toWorld(p)
  // Viewer-right in sketch x: −1 on a mirrored (flipped-section) plane.
  const right = plane.mirrored ? -1 : 1
  const end = live ?? { x: start.x + right * 100 * mmPerPixel, y: start.y }
  const measured = chainSegmentMeasure(start, end)
  const lengthMm = measured.lengthMm,
    angleDegrees = sketchDisplayAngle(measured.angleDegrees, plane)
  const ux = lengthMm ? (end.x - start.x) / lengthMm : right,
    uy = lengthMm ? (end.y - start.y) / lengthMm : 0
  const offset = side * OFFSET_PX * mmPerPixel
  const a = { x: start.x - uy * offset, y: start.y + ux * offset },
    b = { x: end.x - uy * offset, y: end.y + ux * offset }
  const radius = Math.max(ARC_PX * mmPerPixel, Math.min(lengthMm / 4, ARC_PX * 2 * mmPerPixel))
  const arc: MeasurementPoint[] = []
  for (let i = 0; i <= 16; i++) {
    const t = (degToRad(angleDegrees) * i) / 16
    arc.push(
      world({ x: start.x + right * radius * Math.cos(t), y: start.y + radius * Math.sin(t) }),
    )
  }
  const half = (angleDegrees * Math.PI) / 360
  return [
    {
      id: ids.length,
      label: labels.length,
      kind: 'length',
      value: typed.lengthMm ?? lengthMm,
      locked: typed.lengthMm !== undefined,
      minimum: 0,
      anchor: world({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }),
      lines: [
        [world(a), world(b)],
        [world(start), world(a)],
        [world(end), world(b)],
      ],
      hint: hints.length,
    },
    {
      id: ids.angle,
      label: labels.angle,
      kind: 'angle',
      value:
        typed.angleDegrees !== undefined
          ? sketchDisplayAngle(typed.angleDegrees, plane)
          : angleDegrees,
      locked: typed.angleDegrees !== undefined,
      anchor: world({
        x: start.x + right * radius * 1.4 * Math.cos(half),
        y: start.y + radius * 1.4 * Math.sin(half),
      }),
      lines: [arc, [world(start), world({ x: start.x + right * radius, y: start.y })]],
      hint: hints.angle,
    },
  ]
}

/**
 * One length badge of a curve tool (a radius, a semi-axis): beside `anchor` (offset up and right
 * on screen), with `line` drawn as its dimension line when given.
 */
function lengthBadge(
  id: string,
  label: string,
  typed: number | undefined,
  measured: number,
  where: {
    line: [Point2, Point2] | null
    anchor: Point2
    mmPerPixel: number
    plane: SketchPlane
    hint: string
  },
): CanvasMeasurement {
  const world = (p: Point2): MeasurementPoint => where.plane.toWorld(p)
  const offset = OFFSET_PX * where.mmPerPixel
  const right = where.plane.mirrored ? -1 : 1
  const anchor = where.line
    ? {
        x: (where.line[0].x + where.line[1].x) / 2,
        y: (where.line[0].y + where.line[1].y) / 2 + offset,
      }
    : { x: where.anchor.x + right * offset * 1.5, y: where.anchor.y + offset }
  return {
    id,
    label,
    kind: 'length',
    value: typed ?? measured,
    locked: typed !== undefined,
    minimum: 0,
    anchor: world(anchor),
    lines: where.line ? [[world(where.line[0]), world(where.line[1])]] : [],
    hint: where.hint,
  }
}

/** Rotate's angle badge beside the origin: the rotation shown counterclockwise on screen. */
function rotationBadge(
  state: SketchModifyState,
  mmPerPixel: number,
  plane: SketchPlane,
): CanvasMeasurement[] {
  const origin = state.base
  if (!origin || (state.phase !== 'reference' && state.phase !== 'angle')) return []
  const world = (p: Point2): MeasurementPoint => plane.toWorld(p)
  const turned = modifyRotationDegrees(state)
  const shown = plane.mirrored ? (360 - turned) % 360 : turned
  const offset = OFFSET_PX * 2 * mmPerPixel
  return [
    {
      id: SKETCH_MEASUREMENT_IDS.rotation,
      label: 'Rotation angle',
      kind: 'angle',
      value: shown,
      locked: state.typed.angleDegrees !== undefined,
      anchor: world({ x: origin.x + offset, y: origin.y - offset }),
      lines: [],
      hint: 'Rotation, counterclockwise; Enter rotates.',
    },
  ]
}

/**
 * Scale's factor badge beside the origin: the held factor, else the pointer's ratio of new length
 * to reference length (1 until the reference length is set). Typed text is a number or a
 * percentage (`parseScaleFactor`, the badge editor's).
 */
function scaleBadge(
  state: SketchModifyState,
  mmPerPixel: number,
  plane: SketchPlane,
): CanvasMeasurement[] {
  const origin = state.base
  if (!origin || (state.phase !== 'reference' && state.phase !== 'factor')) return []
  const factor = modifyScaleFactor(state)
  const offset = OFFSET_PX * 2 * mmPerPixel
  return [
    {
      id: SKETCH_MEASUREMENT_IDS.scale,
      label: 'Scale factor',
      kind: 'factor',
      value: factor,
      displayText: formatScaleFactor(factor),
      locked: state.typed.factor !== undefined,
      anchor: plane.toWorld({ x: origin.x + offset, y: origin.y - offset }),
      lines: [],
      hint: 'A number or a percentage; Enter scales.',
    },
  ]
}

/**
 * Offset's distance badge (Graphical, second step): from the picked line to the cursor point, the
 * typed distance when one is held. Its id is the length id, so a typed value is `lengthMm`.
 */
function offsetBadge(state: SketchModifyState, plane: SketchPlane): CanvasMeasurement[] {
  const first = state.first,
    live = state.live
  if (state.phase !== 'second' || !first || !live) return []
  const world = (p: Point2): MeasurementPoint => plane.toWorld(p)
  const along = { x: first.end.x - first.start.x, y: first.end.y - first.start.y }
  const size = length(along) || 1
  const t = ((live.x - first.start.x) * along.x + (live.y - first.start.y) * along.y) / size ** 2
  const foot = addScaled(first.start, along, t)
  return [
    {
      id: SKETCH_MEASUREMENT_IDS.length,
      label: 'Offset distance',
      kind: 'length',
      value: state.typed.lengthMm ?? distance(live, foot),
      locked: state.typed.lengthMm !== undefined,
      minimum: 0,
      anchor: world({ x: (foot.x + live.x) / 2, y: (foot.y + live.y) / 2 }),
      lines: [[world(foot), world(live)]],
      hint: 'Type the offset distance; Enter places it on the cursor side.',
    },
  ]
}

export function sketchMeasurements(
  state: SketchToolState | SketchModifyState,
  plane: SketchPlane,
  /** A modify tool's screen scale, where the host draws at a newer one than the last pointer's. */
  liveMmPerPixel?: number,
): CanvasMeasurement[] {
  if (isSketchModifyTool(state.tool)) {
    const modify = state as SketchModifyState
    const mmPerPixel = liveMmPerPixel ?? modify.pointer?.mmPerPixel ?? 1
    if (modify.tool === 'rotate') return rotationBadge(modify, mmPerPixel, plane)
    if (modify.tool === 'scale') return scaleBadge(modify, mmPerPixel, plane)
    if (modify.tool === 'offset') return offsetBadge(modify, plane)
    if (modify.phase !== 'destination' || !modify.base) return []
    return segmentMeasurements(modify.base, modify.live, modify.typed, mmPerPixel, plane, {
      length: 'Move distance',
      angle: 'Move angle',
    })
  }
  const drawing = state as SketchToolState
  const mmPerPixel = drawing.tool === 'pick' ? 1 : (drawing.pointer?.mmPerPixel ?? 1)
  const world = (p: Point2): MeasurementPoint => plane.toWorld(p)
  if (drawing.tool === 'chain') {
    const start = drawing.vertices.at(-1)
    if (!start) return []
    return segmentMeasurements(start, drawing.live, drawing.typed, mmPerPixel, plane, {
      length: 'Segment length',
      angle: 'Segment angle',
    })
  }
  if (drawing.tool === 'circle') {
    const { center, live } = drawing
    if (!center) return []
    const radius = live ? distance(live, center) : 0
    return [
      lengthBadge(SKETCH_MEASUREMENT_IDS.radius, 'Radius', drawing.typed.radiusMm, radius, {
        line: live ? [center, live] : null,
        anchor: live ?? center,
        mmPerPixel,
        plane,
        hint: 'Type the radius; Enter places the circle.',
      }),
    ]
  }
  if (drawing.tool === 'arc') {
    const { start, end, live } = drawing
    if (!start) return []
    if (!end)
      return segmentMeasurements(
        start,
        live,
        drawing.typed,
        mmPerPixel,
        plane,
        { length: 'Chord length', angle: 'Chord angle' },
        SKETCH_MEASUREMENT_IDS,
        {
          length: 'Type the distance to the end; Tab to the angle; Enter places the end.',
          angle: 'Angle from the view horizontal, counterclockwise.',
        },
      )
    return [
      lengthBadge(
        SKETCH_MEASUREMENT_IDS.radius,
        'Radius',
        drawing.typed.radiusMm,
        arcToolRadius(drawing) ?? 0,
        {
          line: null,
          anchor: live ?? { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
          mmPerPixel,
          plane,
          hint: 'Type the radius (at least half the distance between the ends); Enter places the arc on the cursor side.',
        },
      ),
    ]
  }
  if (drawing.tool === 'ellipse') {
    const { center, axisEnd, live } = drawing
    if (!center) return []
    if (!axisEnd)
      return segmentMeasurements(
        center,
        live,
        drawing.typed,
        mmPerPixel,
        plane,
        { length: 'First semi-axis', angle: 'Axis angle' },
        SKETCH_MEASUREMENT_IDS,
        {
          length: 'Type half the first axis; Tab to its angle; Enter places the axis end.',
          angle: 'Angle from the view horizontal, counterclockwise.',
        },
      )
    return [
      lengthBadge(
        SKETCH_MEASUREMENT_IDS.secondAxis,
        'Second semi-axis',
        drawing.typed.secondAxisMm,
        ellipseToolSecondAxis(drawing) ?? 0,
        {
          line: null,
          anchor: live ?? center,
          mmPerPixel,
          plane,
          hint: 'Type half the second axis; Enter places the ellipse.',
        },
      ),
    ]
  }
  if (drawing.tool === 'rectangle') {
    const state = drawing
    const first = state.first,
      corner = state.live
    if (!first || !corner) return []
    const offset = OFFSET_PX * mmPerPixel
    const below = Math.min(first.y, corner.y) - offset,
      left = Math.min(first.x, corner.x) - offset
    const minX = Math.min(first.x, corner.x),
      maxX = Math.max(first.x, corner.x),
      minY = Math.min(first.y, corner.y),
      maxY = Math.max(first.y, corner.y)
    return [
      {
        id: SKETCH_MEASUREMENT_IDS.width,
        label: 'Rectangle width',
        kind: 'length',
        dimensionPrefix: 'w',
        value: state.typed.widthMm ?? maxX - minX,
        locked: state.typed.widthMm !== undefined,
        minimum: 0,
        anchor: world({ x: (minX + maxX) / 2, y: below }),
        lines: [[world({ x: minX, y: below }), world({ x: maxX, y: below })]],
        hint: 'Horizontal size; Tab to the height.',
      },
      {
        id: SKETCH_MEASUREMENT_IDS.height,
        label: 'Rectangle height',
        kind: 'length',
        dimensionPrefix: 'h',
        value: state.typed.heightMm ?? maxY - minY,
        locked: state.typed.heightMm !== undefined,
        minimum: 0,
        anchor: world({ x: left, y: (minY + maxY) / 2 }),
        lines: [[world({ x: left, y: minY }), world({ x: left, y: maxY })]],
        hint: 'Vertical size; Enter places the rectangle once both are typed.',
      },
    ]
  }
  return []
}

/**
 * Typed values after applying `value` to measurement `id`. Pass the drawing `plane` so a typed
 * angle (shown counterclockwise from the viewer's horizontal) maps back into the sketch frame.
 */
export function typedWithMeasurement(
  typed: SketchTypedValues,
  id: string,
  value: number,
  plane?: Pick<SketchPlane, 'mirrored'> | null,
): SketchTypedValues {
  switch (id) {
    case SKETCH_MEASUREMENT_IDS.length:
      return { ...typed, lengthMm: value }
    case SKETCH_MEASUREMENT_IDS.angle:
      return { ...typed, angleDegrees: sketchDisplayAngle(value, plane) }
    case SKETCH_MEASUREMENT_IDS.width:
      return { ...typed, widthMm: value }
    case SKETCH_MEASUREMENT_IDS.height:
      return { ...typed, heightMm: value }
    case SKETCH_MEASUREMENT_IDS.radius:
      return { ...typed, radiusMm: value }
    case SKETCH_MEASUREMENT_IDS.secondAxis:
      return { ...typed, secondAxisMm: value }
    case SKETCH_MEASUREMENT_IDS.rotation:
      // Shown counterclockwise on screen; a mirrored plane turns the other way in the sketch frame.
      return { ...typed, angleDegrees: plane?.mirrored ? (360 - value) % 360 : value }
    case SKETCH_MEASUREMENT_IDS.scale:
      return { ...typed, factor: value }
    default:
      return typed
  }
}

/** Typed values after releasing measurement `id` (badge lock click). */
export function typedWithoutMeasurement(typed: SketchTypedValues, id: string): SketchTypedValues {
  const next = { ...typed }
  if (id === SKETCH_MEASUREMENT_IDS.length) delete next.lengthMm
  if (id === SKETCH_MEASUREMENT_IDS.angle) delete next.angleDegrees
  if (id === SKETCH_MEASUREMENT_IDS.width) delete next.widthMm
  if (id === SKETCH_MEASUREMENT_IDS.height) delete next.heightMm
  if (id === SKETCH_MEASUREMENT_IDS.rotation) delete next.angleDegrees
  if (id === SKETCH_MEASUREMENT_IDS.scale) delete next.factor
  if (id === SKETCH_MEASUREMENT_IDS.radius) delete next.radiusMm
  if (id === SKETCH_MEASUREMENT_IDS.secondAxis) delete next.secondAxisMm
  return next
}
