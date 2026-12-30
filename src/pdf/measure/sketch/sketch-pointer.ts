/**
 * The pointer of a PDF sketch session: what it snaps to, and the point, move grip, line or
 * dimension under it. Pure; `./sketch-session.ts` runs the events.
 */
import type { SnapSketchPointer } from '../../../editor/sketch/chain-tool'
import type { SketchCoreSession } from '../../../editor/sketch/core/session'
import { sketchDimensionLine } from '../../../editor/sketch/dimensions'
import type { SketchGripHit, SketchSelection } from '../../../editor/sketch/grip-edit'
import type { SnapTargets } from '../../../editor/snap/inference'
import { chainSnapTargets, mergeSnapTargets } from '../../../editor/snap/targets'
import { arcLengthDimensionArc } from '../../../geometry/measures'
import { chainSegments, type SketchChain } from '../../../geometry/sketch'
import { closestPointOnCurve } from '../../../geometry/sketch/curves'
import {
  isSketchArcLengthMeasure,
  isSketchRadiusMeasure,
  isSketchSpanMeasure,
  measureSketchDimension,
  sketchRadiusLeader,
} from '../../../geometry/sketch/dimensions'
import { distance, type Point2 } from '../../../geometry/vec2'
import type { SketchDimension } from '../../../model/sketch'
import type { PdfPagePointer } from '../../tools/common'
import { sketchPointerOf } from '../../tools/shapes/sketch-bridge'
import { inPageView, ownTargetsInView, pressableMoveGrips } from './sketch-grip-move'
import type { PdfSketchState } from './sketch-session'

/**
 * How close a press must be to a vertex, a move grip or a line to take it, CSS px. Kept at 8, not the
 * builder's 10 (`INTERACTION_DEFAULTS.handleHitRadiusPx`): the session's lines are hit before its
 * dimensions, and at 10 a line steals the press on a nearby dimension's arc.
 */
export const SKETCH_HIT_PX = 8

/** The targets without those of markup `markupId` (the session draws it from its chains). */
function withoutMarkup(targets: SnapTargets, markupId: string | null): SnapTargets {
  if (!markupId) return targets
  const own = `markup:${markupId}`
  const keep = (key: string) => key !== own && !key.startsWith(`${own}:`)
  return {
    ...targets,
    points: targets.points.filter((target) => keep(target.key)),
    segments: targets.segments.filter((target) => keep(target.key) && keep(target.sourceId)),
  }
}

/** The sketch pointer of a sample: the page's targets, the session's chains among them. */
export function sketchPointer(state: PdfSketchState, sample: PdfPagePointer): SnapSketchPointer {
  const base = sketchPointerOf(sample)
  const page = withoutMarkup(base.targets, state.markupId)
  const pick = state.machine.toolState?.tool === 'pick'
  const targets = mergeSnapTargets(
    pick
      ? { ...page, segments: page.segments.map((segment) => ({ ...segment, pickable: true })) }
      : page,
    // The sketch's own nodes line up at any distance on screen, and none off it.
    ownTargetsInView(
      chainSnapTargets(state.machine.session!.chains, {
        prefix: 'session',
        pickable: false,
        reach: 'view',
      }),
      sample,
    ),
  )
  // ⌘/Ctrl of the sample: the Mode a shape that closes now takes.
  return {
    ...base,
    targets,
    // The grips add the session's nodes again themselves: the same rule holds for those.
    ...(sample.visible ? { ownInView: (point: Point2) => inPageView(sample, point) } : {}),
    ...(sample.mod ? { mod: true } : {}),
  }
}

/**
 * The vertex, move grip or line of `chains` under `point` (within `SKETCH_HIT_PX`), in that order;
 * null over nothing. `selection`: its lines offer their move grips; left out, none does.
 */
export function pdfSketchHitAt(
  chains: readonly SketchChain[],
  point: Point2,
  mmPerPixel: number,
  selection: readonly SketchSelection[] = [],
): SketchGripHit | null {
  const reach = SKETCH_HIT_PX * mmPerPixel
  let best: { hit: SketchGripHit; distance: number } | null = null
  const take = (hit: SketchGripHit, d: number) => {
    if (d <= reach && (!best || d < best.distance)) best = { hit, distance: d }
  }
  for (const chain of chains)
    for (const vertex of chain.vertices)
      take(
        {
          kind: 'vertex',
          chainId: chain.id,
          vertexId: vertex.id,
          point: { x: vertex.x, y: vertex.y },
        },
        distance(vertex, point),
      )
  if (best) return (best as { hit: SketchGripHit }).hit
  for (const grip of pressableMoveGrips(chains, selection, mmPerPixel))
    take(
      {
        kind: 'move',
        chainId: grip.chainId,
        startVertexId: grip.startVertexId,
        point: grip.point,
      },
      distance(grip.point, point),
    )
  if (best) return (best as { hit: SketchGripHit }).hit
  for (const chain of chains)
    for (const segment of chainSegments(chain)) {
      const near = closestPointOnCurve(
        {
          start: segment.start,
          end: segment.end,
          ...(segment.curve ? { curve: segment.curve } : {}),
        },
        point,
      )
      take(
        {
          kind: 'segment',
          chainId: chain.id,
          startVertexId: segment.startVertexId,
          point: near.point,
        },
        near.distance,
      )
    }
  return best ? (best as { hit: SketchGripHit }).hit : null
}

/** The sketch dimension whose line, leader or arc passes under `point`, or null. */
export function pdfSketchDimensionAt(
  session: SketchCoreSession,
  point: Point2,
  mmPerPixel: number,
): string | null {
  const reach = SKETCH_HIT_PX * mmPerPixel
  let best: { id: string; distance: number } | null = null
  for (const dimension of session.dimensions) {
    const path = dimensionPathOf(dimension, session.chains)
    if (!path) continue
    for (let i = 1; i < path.length; i += 1) {
      const d = closestPointOnCurve({ start: path[i - 1], end: path[i] }, point).distance
      if (d <= reach && (!best || d < best.distance)) best = { id: dimension.id, distance: d }
    }
  }
  return best ? (best as { id: string }).id : null
}

/** Points along an arc about `center` from angle `start` by `sweep` (radians). */
function arcPath(center: Point2, radius: number, start: number, sweep: number): Point2[] {
  const steps = Math.max(2, Math.ceil(Math.abs(sweep) / (Math.PI / 32)))
  return Array.from({ length: steps + 1 }, (_, i) => {
    const angle = start + (sweep * i) / steps
    return { x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) }
  })
}

/** An angular dimension's arc radius: its placement, or a fallback where it holds none. */
export const angularRadius = (placementMm: number) =>
  Math.abs(placementMm) > 1e-6 ? Math.abs(placementMm) : 10

/**
 * The drawn path of a dimension (what a click picks): a span's dimension line, a radius's leader,
 * an angular dimension's arc between its rays, an arc length's dimension arc; null when it has no
 * value.
 */
export function dimensionPathOf(
  dimension: SketchDimension,
  chains: readonly SketchChain[],
): Point2[] | null {
  const measure = measureSketchDimension(dimension, chains)
  if (isSketchSpanMeasure(measure)) {
    const line = sketchDimensionLine(measure, dimension.placementMm)
    return [line.start, line.end]
  }
  if (isSketchRadiusMeasure(measure)) {
    return [measure.center, sketchRadiusLeader(measure, dimension.placementMm).point]
  }
  if (isSketchArcLengthMeasure(measure)) {
    const arc = arcLengthDimensionArc(measure, dimension.placementMm)
    return arc ? arcPath(measure.center, arc.radiusMm, arc.startAngle, arc.sweep) : null
  }
  if (measure.status === 'ok' && measure.kind === 'angular') {
    const from = Math.atan2(measure.fromDirection.y, measure.fromDirection.x)
    const turn =
      measure.fromDirection.x * measure.toDirection.y -
        measure.fromDirection.y * measure.toDirection.x <
      0
        ? -1
        : 1
    return arcPath(
      measure.center,
      angularRadius(dimension.placementMm),
      from,
      turn * measure.valueRad,
    )
  }
  return null
}
