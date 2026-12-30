import { SNAP_GLYPH_STYLE, SNAP_TRACKING } from '../config/editor-policy'
import { degToRad, FULL_TURN_RADIANS } from '../units/angle'
import type { Point2 } from '../geometry/vec2'
import {
  FREE_MOVE_POINT_KEY,
  type MovePoint,
  verticalMoveWorld,
} from '../editor/actions/tools/move-destination'
import { ACQUIRED_LINE_KEY_PREFIX, type AcquiredPoint, type SnapGlyph } from '../editor/snap'

import { displayCurvePoints } from './sketch-style-core'
import { isPointLockGuide } from '../editor/snap/drag/policy'

/** World position in scene millimetres (X/Y plan, Z up). */
export type GuideVec3 = [number, number, number]

/**
 * How a guide line reads: `inference` is a dashed construction line (parallel, perpendicular,
 * endpoint, equal-span, alignment and direction inferences of every drawing tool), `alignment` a
 * solid full-extent axis line with an optional label, `edge` the solid highlight of the edge or
 * face a point snapped to.
 */
type SnapGuideStyle = 'inference' | 'alignment' | 'edge'

export interface SnapGuideLine {
  start: GuideVec3
  end: GuideVec3
  style: SnapGuideStyle
  label?: { text: string; at: GuideVec3 }
}

/**
 * Meaning of a snap marker, which picks its colour: `start` the first picked point, `snapped` a
 * snap candidate, `free` a point that snapped to nothing, `pick` the plain cursor, `invalid` a
 * point that cannot be used, `edit` an unsnapped sketch cursor or a sketch vertex, `selected` a
 * selected sketch vertex (the selection colour).
 */
/** `hover` / `selection-hover`: a sketch node under the pointer (unselected / selected). */
export type SnapMarkerRole =
  | 'start'
  | 'snapped'
  | 'free'
  | 'pick'
  | 'invalid'
  | 'edit'
  | 'selected'
  | 'hover'
  | 'selection-hover'

export interface SnapMarker {
  at: GuideVec3
  role: SnapMarkerRole
  /**
   * `dot`: screen-sized sphere; `handle`: the round edit handle of sketch sessions; `midpoint`: a
   * sketch session's midpoint grip (the white diamond).
   */
  shape?: 'dot' | 'handle' | 'midpoint'
  /**
   * What the point snapped to (`snapGlyphPaths`). With a glyph, the glyph and a small centre dot
   * replace the dot or handle.
   */
  glyph?: SnapGlyph | null
  label?: string
}

/** Half the width of a snap glyph in CSS pixels (a 12 px square); a small dot marks its centre. */
export const SNAP_GLYPH_RADIUS_PX = SNAP_GLYPH_STYLE.radiusPx

/**
 * Outline of a snap glyph as polylines in CSS pixels around the snapped point (y up), in the
 * Revit/AutoCAD vocabulary: endpoint square, midpoint triangle, intersection cross, center circle,
 * nearest hourglass, perpendicular right-angle mark.
 */
export function snapGlyphPaths(glyph: SnapGlyph): [number, number][][] {
  const r = SNAP_GLYPH_RADIUS_PX
  switch (glyph) {
    case 'endpoint':
      return [
        [
          [-r, -r],
          [r, -r],
          [r, r],
          [-r, r],
          [-r, -r],
        ],
      ]
    case 'midpoint': {
      // Equilateral, centred on the point (its centroid); slightly larger to read as big as the square.
      const t = r * 1.3
      const corner = (deg: number): [number, number] => [
        t * Math.cos(degToRad(deg)),
        t * Math.sin(degToRad(deg)),
      ]
      return [[corner(90), corner(210), corner(330), corner(90)]]
    }
    case 'intersection': {
      const x = r * 0.8
      return [
        [
          [-x, -x],
          [x, x],
        ],
        [
          [-x, x],
          [x, -x],
        ],
      ]
    }
    case 'center': {
      const steps = 32
      return [
        Array.from({ length: steps + 1 }, (_, i): [number, number] => [
          r * Math.cos((FULL_TURN_RADIANS * i) / steps),
          r * Math.sin((FULL_TURN_RADIANS * i) / steps),
        ]),
      ]
    }
    case 'nearest':
      return [
        [
          [-r, r],
          [r, r],
          [-r, -r],
          [r, -r],
          [-r, r],
        ],
      ]
    case 'perpendicular': {
      const m = r * 0.45
      return [
        [
          [-r, r],
          [-r, -r],
          [r, -r],
        ],
        [
          [-r, -r + m],
          [-r + m, -r + m],
          [-r + m, -r],
        ],
      ]
    }
    case 'quadrant':
      return [
        [
          [0, r],
          [r, 0],
          [0, -r],
          [-r, 0],
          [0, r],
        ],
      ]
    case 'tangent': {
      // A circle with a line touching its top, as AutoCAD draws it.
      const steps = 24,
        c = r * 0.7
      return [
        Array.from({ length: steps + 1 }, (_, i): [number, number] => [
          c * Math.cos((FULL_TURN_RADIANS * i) / steps),
          c * Math.sin((FULL_TURN_RADIANS * i) / steps) - (r - c),
        ]),
        [
          [-r, 2 * c - r],
          [r, 2 * c - r],
        ],
      ]
    }
  }
}

/**
 * The `+` of an acquired tracking point (snap tracking) as polylines in CSS pixels around the
 * point: a horizontal and a vertical stroke `sizePx` long.
 */
export function acquiredMarkPaths(sizePx: number = SNAP_TRACKING.markerPx): [number, number][][] {
  const r = sizePx / 2
  return [
    [
      [-r, 0],
      [r, 0],
    ],
    [
      [0, -r],
      [0, r],
    ],
  ]
}

/**
 * Inference guides of the wall and sketch tools, mapped to world positions. Every kind (the
 * Extension snap's `extension` too) draws as the same dashed line. With `acquired`, a guide whose
 * `sourceId` names an acquired point (`acquired:<key>`) begins at that point's `+`.
 */
export function inferenceGuideLines(
  guides: readonly { start: Point2; end: Point2; sourceId?: string }[] | undefined,
  world: (point: Point2) => GuideVec3,
  acquired?: readonly Pick<AcquiredPoint, 'key' | 'point'>[],
): SnapGuideLine[] {
  const startOf = (guide: { start: Point2; sourceId?: string }) => {
    if (!acquired?.length || !guide.sourceId?.startsWith(ACQUIRED_LINE_KEY_PREFIX))
      return guide.start
    const key = guide.sourceId.slice(ACQUIRED_LINE_KEY_PREFIX.length)
    return acquired.find((point) => point.key === key)?.point ?? guide.start
  }
  return (guides ?? []).map((guide) => ({
    start: world(startOf(guide)),
    end: world(guide.end),
    style: 'inference',
  }))
}

/** Axis alignment guides drawn across twice the scene span on each side of its centre. */
export function alignmentGuideLines(
  guides: readonly { axis: 'x' | 'y'; coordinateMm: number; label?: string }[] | undefined,
  center: Point2,
  span: number,
  z = 100,
  labelZ = 150,
): SnapGuideLine[] {
  return (guides ?? []).map((guide) => ({
    start:
      guide.axis === 'x'
        ? [guide.coordinateMm, center.y - span * 2, z]
        : [center.x - span * 2, guide.coordinateMm, z],
    end:
      guide.axis === 'x'
        ? [guide.coordinateMm, center.y + span * 2, z]
        : [center.x + span * 2, guide.coordinateMm, z],
    style: 'alignment',
    ...(guide.label
      ? {
          label: {
            text: guide.label,
            at: [
              guide.axis === 'x' ? guide.coordinateMm : center.x,
              guide.axis === 'y' ? guide.coordinateMm : center.y,
              labelZ,
            ] as GuideVec3,
          },
        }
      : {}),
  }))
}

/** Snapped edge or face highlight at a fixed elevation. */
export function edgeGuideLine(edge: { start: Point2; end: Point2 }, z: number): SnapGuideLine {
  return { start: [edge.start.x, edge.start.y, z], end: [edge.end.x, edge.end.y, z], style: 'edge' }
}

/** Plan points: physical XY at the point's elevation. */
const planWorld = (point: Point2, z: number): GuideVec3 => [point.x, point.y, z]

/**
 * Markers and snapped-edge highlights of the two Move points (start, then destination), the points
 * of Move, Copy, Array and Rotate's origin, then the live point's help lines (`MovePoint.guides`,
 * TU-SNAP-1). `world` maps a point and elevation to the scene: plan XY by default, the section's
 * sketch plane in Sections, where the points are view-plane u/Z.
 */
export function movePointGuides(
  start: MovePoint | null | undefined,
  point: MovePoint | null | undefined,
  world: (point: Point2, z: number) => GuideVec3 = planWorld,
): { guides: SnapGuideLine[]; markers: SnapMarker[] } {
  const guides: SnapGuideLine[] = [],
    markers: SnapMarker[] = []
  ;[start, point].forEach((entry, i) => {
    if (!entry) return
    // A point picked vertically (levels in the Isometric view) is drawn at its model position.
    const vertical = verticalMoveWorld(entry, start)
    // A curved edge is highlighted along its curve (one piece per drawn piece), not as its chord.
    if (entry.edge && !vertical) {
      const edge = entry.edge
      const points = [edge.start, ...displayCurvePoints(edge)]
      for (let index = 1; index < points.length; index += 1)
        guides.push({
          start: world(points[index - 1], entry.z),
          end: world(points[index], entry.z),
          style: 'edge',
        })
    }
    markers.push({
      at: vertical ?? world(entry.point, entry.z),
      role: i === 0 ? 'start' : entry.key === FREE_MOVE_POINT_KEY ? 'free' : 'snapped',
      // Only the live point shows what it snapped to; the picked start is settled.
      ...(i === 1 && entry.kind ? { glyph: entry.kind } : {}),
      label: i === 0 ? 'Start' : entry.label,
    })
    // The live point's help lines (TU-SNAP-1), in the engine style at its elevation.
    if (i === 1) guides.push(...inferenceGuideLines(entry.guides, (p) => world(p, entry.z)))
  })
  return { guides, markers }
}

/**
 * A drag's placement guides (`InferenceGuide`s) as the guide layer draws them: dashed lines, and
 * a point lock (`pointLockGuide`: a zero-length guide) as the snapped point's glyph, the marker the
 * point tools draw.
 */
export function placementGuideDrawing(
  guides: readonly { start: Point2; end: Point2; kind?: string; sourceId?: string }[] | undefined,
  world: (point: Point2) => GuideVec3,
): { lines: SnapGuideLine[]; markers: SnapMarker[] } {
  const all = guides ?? []
  const locks = all.filter(isPointLockGuide)
  return {
    lines: inferenceGuideLines(
      locks.length ? all.filter((guide) => !isPointLockGuide(guide)) : all,
      world,
    ),
    markers: locks.map((guide) => ({
      at: world(guide.start),
      role: 'snapped' as const,
      glyph: 'endpoint' as const,
    })),
  }
}
