/**
 * An area's varying field as the slab surface engine's input: the one place saved points become a
 * `SlabSurfaceInput`. Pure; the engine (`src/geometry/slab-surface.ts`) does the triangles, folds
 * and volumes.
 *
 * The other surface is flat at `topMm`, and the reference surface hangs below it by the value: with
 * the deepest value `max`, `referenceMm` is `top - max`, `thicknessMm` is `max`, the layers lie above,
 * and each point's height over the reference is `max - value` (`variableLayer: 0`).
 */
import type { Point2 } from '../../geometry/vec2'
import type { SlabSoffitRegionInput } from '../../geometry/slab-soffit'
import type { SlabSurfaceInput } from '../../geometry/slab-surface'
import type {
  PdfMeasureAreaGeometry,
  PdfMeasureVertex,
  PdfVaryingValue,
} from '../model/measurement'
import { flattenVertices, pointInPolygon } from '../model/polygon'
import { regionAnalysis } from '../model/region'
import { bulgedSegmentLength } from './quantities'
import { arrowPlaneOver } from './varying-arrow'
import {
  isPlanarValues,
  planeOfValues,
  settledValue,
  type VaryingEdgePath,
  varyingTolerance,
} from './varying-surface'

/** A saved point value as a number (a link's last read value). */
export const varyingNumber = (value: PdfVaryingValue | undefined): number | undefined =>
  typeof value === 'object' ? value.valueMm : value

/**
 * A loop's points with a value each, its arcs flattened and their values read along the chord; on the
 * plane where the values have one (`planeAt`), as an arc's points lie off its chord.
 */
function flatLoop(
  loop: readonly PdfMeasureVertex[],
  valueAt: (vertex: PdfMeasureVertex) => number,
  planeAt?: (point: Point2) => number,
): { points: Point2[]; values: number[] } {
  const points: Point2[] = []
  const values: number[] = []
  loop.forEach((vertex, index) => {
    const next = loop[(index + 1) % loop.length]
    const from = valueAt(vertex)
    points.push({ x: vertex.x, y: vertex.y })
    values.push(from)
    if (!vertex.bulge) return
    const run = flattenVertices([vertex, next], false).slice(1, -1)
    const chord = Math.hypot(next.x - vertex.x, next.y - vertex.y)
    for (const point of run) {
      const across = Math.hypot(point.x - vertex.x, point.y - vertex.y) / (chord || 1)
      points.push(point)
      values.push(planeAt ? planeAt(point) : from + (valueAt(next) - from) * Math.min(1, across))
    }
  })
  return { points, values }
}

/** What the readers need of an area for one field: its loops and its slope arrows. */
type VaryingSource = Pick<PdfMeasureAreaGeometry, 'loops' | 'varyingArrows'>

/** A field on point values, before settling: each point's own, else from the plane of those set. */
function rawPointReader(
  loops: VaryingSource['loops'],
  fieldId: string,
): ((vertex: PdfMeasureVertex) => number) | null {
  const set = loops.flat().flatMap((vertex) => {
    const value = varyingNumber(vertex.varying?.[fieldId])
    return value === undefined ? [] : [{ x: vertex.x, y: vertex.y, value }]
  })
  if (!set.length) return null
  const unset = set.length < loops.reduce((sum, loop) => sum + loop.length, 0)
  const plane = unset ? planeOfValues(set) : null
  if (unset && !plane) return null
  return (vertex) =>
    varyingNumber(vertex.varying?.[fieldId]) ?? plane!.a * vertex.x + plane!.b * vertex.y + plane!.c
}

/**
 * What a field on point values reads before settling: its points, the plane they lie on if they do
 * (an arc's points read it), how far below zero still reads 0, and whether any value is past that.
 * Null with too few values.
 */
function pointReadings(loops: VaryingSource['loops'], fieldId: string) {
  const rawAt = rawPointReader(loops, fieldId)
  if (!rawAt) return null
  const every = loops.flat().map((vertex) => ({ x: vertex.x, y: vertex.y, value: rawAt(vertex) }))
  const plane = isPlanarValues(every) ? planeOfValues(every) : null
  const planeAt = plane ? (p: Point2) => plane.a * p.x + plane.b * p.y + plane.c : undefined
  const values = loops.flatMap((loop) => flatLoop(loop, rawAt, planeAt).values)
  const tolerance = varyingTolerance(values)
  return { rawAt, planeAt, tolerance, below: values.some((value) => value < -tolerance) }
}

/**
 * Whether a field on point values works out below zero, past `varyingTolerance` of its values (VF36):
 * at a point with no value, or on an arc's flattened points where the values have a plane. A saved
 * value is never below zero.
 */
export function varyingPointsBelowZero(geometry: VaryingSource, fieldId: string): boolean {
  if (geometry.varyingArrows?.[fieldId]) return false
  return pointReadings(geometry.loops, fieldId)?.below ?? false
}

/**
 * The value of varying field `fieldId` at each saved point: the plane of its slope arrow when it has
 * one (VF32), else its own, else from the plane of those set. Null when incomplete (VF29): no value at
 * all, or too few to define that plane; or an arrow that is blank; or a value that works out below
 * zero (VF36). `varyingRead` tells which.
 */
export function varyingValueReader(
  geometry: VaryingSource,
  fieldId: string,
): ((vertex: PdfMeasureVertex) => number) | null {
  const { loops, varyingArrows } = geometry
  const arrow = varyingArrows?.[fieldId]
  if (arrow) return arrowPlaneOver(arrow, loops)
  const read = pointReadings(loops, fieldId)
  if (!read || read.below) return null
  return (vertex) =>
    varyingNumber(vertex.varying?.[fieldId]) ?? settledValue(read.rawAt(vertex), read.tolerance)
}

/**
 * Whether the values of `fieldId` leave a filled part off one plane with no fold in it (VF4): the app
 * asks, and never picks where the surface folds. False while incomplete, and for an arrow's field,
 * whatever the outline (VF33): one plane cannot need a fold.
 */
export function varyingNeedsFold(
  geometry: Pick<PdfMeasureAreaGeometry, 'loops' | 'folds' | 'varyingArrows'>,
  fieldId: string,
): boolean {
  if (geometry.varyingArrows?.[fieldId]) return false
  const read = pointReadings(geometry.loops, fieldId)
  if (!read || read.below) return false
  const entries = regionAnalysis(geometry.loops).loops
  return entries.some((entry, index) => {
    if (entry.depth % 2 === 1) return false
    const outer = flattenVertices(geometry.loops[index], true)
    const folded = (geometry.folds ?? []).some(
      (fold) =>
        pointInPolygon({ x: (fold.a.x + fold.b.x) / 2, y: (fold.a.y + fold.b.y) / 2 }, outer) !==
        'outside',
    )
    if (folded) return false
    const holes = entries.flatMap((child, at) =>
      child.parentLoopId === entry.loop.id ? [geometry.loops[at]] : [],
    )
    return !isPlanarValues(
      [geometry.loops[index], ...holes]
        .flat()
        .map((vertex) => ({ x: vertex.x, y: vertex.y, value: read.rawAt(vertex) })),
    )
  })
}

/** The plane of `fieldId`'s arrow over the geometry's outline; null with none, or while blank. */
const arrowPlaneOf = (geometry: VaryingSource, fieldId: string) => {
  const arrow = geometry.varyingArrows?.[fieldId]
  return arrow ? arrowPlaneOver(arrow, geometry.loops) : null
}

/** The plane a field's flattened arc points read: its arrow's, else one its values all lie on. */
function planeOfField(
  geometry: VaryingSource,
  fieldId: string,
): ((point: Point2) => number) | undefined {
  const arrowAt = arrowPlaneOf(geometry, fieldId)
  if (arrowAt) return arrowAt
  const read = pointReadings(geometry.loops, fieldId)
  const planeAt = read?.planeAt
  return planeAt && ((p: Point2) => settledValue(planeAt(p), read.tolerance))
}

/** One edge of an area for a varying field: where it runs (page mm), with a value per point. */
export interface VaryingEdge extends VaryingEdgePath {
  loop: number
  index: number
  /** Its real length, mm, at `ratio`, no slope. */
  lengthMm: number
}

/** Every edge of an area with the values of `fieldId` along it (arcs flattened); null: incomplete. */
export function varyingEdges(
  geometry: VaryingSource,
  fieldId: string,
  ratio: number,
): VaryingEdge[] | null {
  const valueAt = varyingValueReader(geometry, fieldId)
  if (!valueAt) return null
  const arrowAt = arrowPlaneOf(geometry, fieldId)
  return geometry.loops.flatMap((loop, at) =>
    loop.flatMap((vertex, index) => {
      if (vertex.seamEdge) return []
      const next = loop[(index + 1) % loop.length]
      const from = valueAt(vertex)
      const to = valueAt(next)
      const points = flattenVertices([vertex, { x: next.x, y: next.y }], false)
      const chord = Math.hypot(next.x - vertex.x, next.y - vertex.y) || 1
      return [
        {
          loop: at,
          index,
          points,
          values: points.map((point, step) =>
            step === points.length - 1
              ? to
              : arrowAt
                ? arrowAt(point)
                : from +
                  (to - from) *
                    Math.min(1, Math.hypot(point.x - vertex.x, point.y - vertex.y) / chord),
          ),
          lengthMm: bulgedSegmentLength(vertex, next, vertex.bulge) * ratio,
        },
      ]
    }),
  )
}

/**
 * The engine's input for varying field `fieldId` of an area: one per filled part (an outer loop with
 * its holes), as the engine takes one outer loop. Null when incomplete (VF29): too few values to
 * define the surface, or a deepest value of 0. `ratio`: real mm per page mm; page geometry stays in
 * real mm from here on. A fold is kept by the part it lies in. A point with no value takes the plane
 * of the points that have one. Whether a fold is needed is `isPlanarValues`' question, not this one's.
 */
export function varyingSurfaceInputs(
  geometry: Pick<PdfMeasureAreaGeometry, 'loops' | 'folds' | 'varyingArrows'>,
  fieldId: string,
  ratio: number,
  topMm = 0,
): SlabSurfaceInput[] | null {
  const loops = geometry.loops
  const valueAt = varyingValueReader(geometry, fieldId)
  if (!valueAt) return null
  const planeAt = planeOfField(geometry, fieldId)
  const flat = loops.map((loop) => flatLoop(loop, valueAt, planeAt))
  // An arrow's field is one plane (VF33): another field's fold is no line of it.
  const folds = geometry.varyingArrows?.[fieldId] ? [] : (geometry.folds ?? [])
  const max = Math.max(...flat.flatMap((loop) => loop.values))
  if (!(max > 0)) return null
  const scaled = (points: readonly Point2[]) =>
    points.map((point) => ({ x: point.x * ratio, y: point.y * ratio }))
  const entries = regionAnalysis(loops).loops
  const out: SlabSurfaceInput[] = []
  entries.forEach((entry, index) => {
    if (entry.depth % 2 === 1) return
    const holes = entries.flatMap((child, at) => (child.parentLoopId === entry.loop.id ? [at] : []))
    const lines = folds
      .filter(
        (fold) =>
          pointInPolygon(
            { x: (fold.a.x + fold.b.x) / 2, y: (fold.a.y + fold.b.y) / 2 },
            flat[index].points,
          ) !== 'outside',
      )
      .map((fold) => {
        const [a, b] = scaled([fold.a, fold.b])
        return { a, b }
      })
    out.push({
      outer: scaled(flat[index].points),
      ...(holes.length ? { holes: holes.map((at) => scaled(flat[at].points)) } : {}),
      referenceMm: topMm - max,
      thicknessMm: max,
      layers: 'above',
      shape: {
        outerOffsetsMm: flat[index].values.map((value) => max - value),
        ...(holes.length
          ? { holeOffsetsMm: holes.map((at) => flat[at].values.map((value) => max - value)) }
          : {}),
        ...(lines.length ? { lines } : {}),
        variableLayer: 0,
      },
    })
  })
  return out
}

/**
 * Each loop's flattened points with field `fieldId`'s value there, real mm, as the surface takes them;
 * null when incomplete (VF29). The 3D tile's depths at its points.
 */
export function varyingLoopValues(
  geometry: VaryingSource,
  fieldId: string,
): { points: Point2[]; values: number[] }[] | null {
  const valueAt = varyingValueReader(geometry, fieldId)
  if (!valueAt) return null
  const planeAt = planeOfField(geometry, fieldId)
  return geometry.loops.map((loop) => flatLoop(loop, valueAt, planeAt))
}

/** Side slope's saved value (run per unit of rise; 0 or none: vertical) as the engine's angle. */
export const sideSlopeRadians = (run: number | undefined): number =>
  run !== undefined && run > 0 ? Math.atan2(1, run) : Math.PI / 2

/**
 * A flat bottom with a Side slope per edge as the engine's soffit region: the drawn loop is the
 * flat bottom, `dropMm` its depth, and each edge's slope comes from `runOfEdge`, its value on the
 * edge by the one order. Arcs are flattened, each part taking its edge's slope.
 */
export function sideSlopeRegionInput(
  loop: readonly PdfMeasureVertex[],
  dropMm: number,
  ratio: number,
  runOfEdge: (index: number) => number | undefined,
): SlabSoffitRegionInput {
  const points: Point2[] = []
  const edgeRadians: number[] = []
  loop.forEach((vertex, index) => {
    const next = loop[(index + 1) % loop.length]
    const run = flattenVertices([vertex, next], false).slice(0, -1)
    for (const point of run) {
      points.push({ x: point.x * ratio, y: point.y * ratio })
      edgeRadians.push(sideSlopeRadians(runOfEdge(index)))
    }
  })
  return { loop: points, dropMm, edgeRadians }
}
