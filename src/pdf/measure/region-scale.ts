/**
 * Quantities at the scale under each part (A1 follow-up agreed with the owner in `AR-1`, built in
 * `AR-3`): a chain measurement across scale regions is no longer measured at the one scale under
 * its first point. Each segment's length is taken at the scale under its midpoint, and an area's
 * filled region is clipped by the page's scale regions, each piece at its region's scale and the
 * rest at the page scale. Where no scale lies under a part, the measurement's own scale (the one
 * under its first point) is used.
 *
 * The result is the measurement's measure with the scales applied (real mm and mm²), for
 * `realQuantities` with a ratio of 1. A measurement on a page without scale regions, or with a
 * scale of its own (`ownScale`), keeps one ratio. Pure; cached per geometry and calibration list.
 */
import Coordinate from 'jsts/org/locationtech/jts/geom/Coordinate.js'
import GeometryFactory from 'jsts/org/locationtech/jts/geom/GeometryFactory.js'
import OverlayOp from 'jsts/org/locationtech/jts/operation/overlay/OverlayOp.js'
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf'
import { boxesOverlap, boxOfPoints } from '../drawing/frame'
import type { PdfCalibration } from '../model/calibration'
import type { PdfMeasureVertex } from '../model/measurement'
import { flattenVertices } from '../model/polygon'
import { regionFilledParts } from '../model/region'
import {
  bulgedSegmentLength,
  type PaperHole,
  type PaperMeasure,
  type PdfLoopLengths,
  polylengthSteps,
  regionLoopLengths,
} from './quantities'

/** A paper measure with one ratio applied: lengths × ratio, areas × ratio². */
export function ratioApplied(paper: PaperMeasure, ratio: number): PaperMeasure {
  const out: PaperMeasure = { ...paper }
  if (paper.lengthMm !== undefined) out.lengthMm = paper.lengthMm * ratio
  if (paper.areaMm2 !== undefined) out.areaMm2 = paper.areaMm2 * ratio * ratio
  if (paper.perimeterMm !== undefined) out.perimeterMm = paper.perimeterMm * ratio
  if (paper.enclosedAreaMm2 !== undefined)
    out.enclosedAreaMm2 = paper.enclosedAreaMm2 * ratio * ratio
  if (paper.loopLengths)
    out.loopLengths = {
      outerMm: paper.loopLengths.outerMm * ratio,
      innerMm: paper.loopLengths.innerMm * ratio,
      totalMm: paper.loopLengths.totalMm * ratio,
    }
  if (paper.holes) out.holes = holesAtRatio(paper.holes, () => ratio)
  return out
}

/** An area's holes with the ratio at each hole's center applied. */
export const holesAtRatio = (holes: readonly PaperHole[], ratioAt: PdfRatioAt): PaperHole[] =>
  holes.map((hole) => {
    const ratio = ratioAt(hole.center)
    return {
      ...hole,
      areaMm2: hole.areaMm2 * ratio * ratio,
      perimeterMm: hole.perimeterMm * ratio,
    }
  })

/** The point halfway along a segment from `a` to `b` bent by `bulge` (on the arc). */
export function segmentMidpoint(a: Point2, b: Point2, bulge = 0): Point2 {
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  if (!bulge) return mid
  // The sagitta is bulge × chord / 2, to the right of a → b for a positive (counterclockwise) bulge.
  return {
    x: mid.x + ((b.y - a.y) * bulge) / 2,
    y: mid.y - ((b.x - a.x) * bulge) / 2,
  }
}

/** The ratio at a point: the scale under it, else `fallback`'s. */
export type PdfRatioAt = (point: Point2) => number

/**
 * A chain's real length, each segment at the ratio under its midpoint; the segments `skip` (a
 * band's square steps, `polylengthSteps`) are left out.
 */
export function scaledChainLength(
  vertices: readonly PdfMeasureVertex[],
  closed: boolean,
  ratioAt: PdfRatioAt,
  skip: readonly number[] = [],
): number {
  let sum = 0
  const n = vertices.length
  const segments = closed ? n : n - 1
  for (let i = 0; i < segments; i++) {
    if (skip.includes(i)) continue
    const a = vertices[i]
    const b = vertices[(i + 1) % n]
    sum += bulgedSegmentLength(a, b, a.bulge) * ratioAt(segmentMidpoint(a, b, a.bulge))
  }
  return sum
}

/** A filled region's real loop lengths, each segment at the ratio under its midpoint. */
export const scaledLoopLengths = (
  loops: readonly (readonly PdfMeasureVertex[])[],
  ratioAt: PdfRatioAt,
): PdfLoopLengths =>
  regionLoopLengths(
    loops,
    (a, b) => bulgedSegmentLength(a, b, a.bulge) * ratioAt(segmentMidpoint(a, b, a.bulge)),
  )

// ── Areas ───────────────────────────────────────────────────────────────────────────────────

const factory = new GeometryFactory()
const ring = (points: readonly Point2[]) =>
  factory.createLinearRing([...points, points[0]].map((p) => new Coordinate(p.x, p.y)))

/** Whether the box meets the box of `points`; a list with no points has no box and meets nothing. */
const meetsBoxOf = (box: PdfBox, points: readonly Point2[]) => {
  const other = boxOfPoints(points)
  return other !== null && boxesOverlap(box, other)
}

/**
 * The mean squared ratio of a filled region over the scale regions of its page: Σ (share of the
 * filled area in a region × its ratio²), the rest at `restRatio`. The exact paper area × this is the
 * real area. A region the overlay cannot clip takes the share its first point says.
 */
export function regionAreaRatio2(
  loops: readonly (readonly PdfMeasureVertex[])[],
  regions: readonly PdfCalibration[],
  restRatio: number,
): number {
  const flat = loops.map((loop) => flattenVertices(loop, true))
  const box = boxOfPoints(flat.flat())
  const near = regions.filter((r) => box && r.region && meetsBoxOf(box, r.region.outline))
  if (!near.length) return restRatio * restRatio
  // The filled parts are disjoint: each is clipped on its own and the pieces add up.
  const parts = regionFilledParts(loops).map((part) =>
    factory.createPolygon(
      ring(flat[part.outer]),
      part.holes.map((hole) => ring(flat[hole])),
    ),
  )
  const total = parts.reduce((sum, part) => sum + part.getArea(), 0)
  if (!(total > 0)) return restRatio * restRatio
  let weighted = 0
  let inside = 0
  for (const calibration of near) {
    const clip = factory.createPolygon(ring(calibration.region!.outline), [])
    let area = 0
    for (const part of parts) {
      try {
        area += (OverlayOp.intersection(part, clip) as { getArea(): number }).getArea()
      } catch {
        // An overlay jsts cannot node: that piece counts at the rest's scale.
      }
    }
    weighted += (area / total) * calibration.ratio * calibration.ratio
    inside += area
  }
  const rest = Math.max(0, total - inside) / total
  return weighted + rest * restRatio * restRatio
}

// ── Cache ───────────────────────────────────────────────────────────────────────────────────

interface Cached {
  calibrations: readonly PdfCalibration[]
  ratio: number
  value: {
    lengths: PdfLoopLengths | null
    chainMm: number | null
    areaRatio2: number | null
  }
}
const cache = new WeakMap<object, Cached>()

/**
 * The per-part measure of a chain measurement's geometry (`loops` of an area or perimeter, `points`
 * of a polylength) against the page's calibrations: its real loop lengths or chain length and its
 * area's mean squared ratio. `fallback`: the measurement's own scale.
 */
export function regionScaledParts(
  geometry: { loops: PdfMeasureVertex[][] } | { points: PdfMeasureVertex[] },
  pageCalibrations: readonly PdfCalibration[],
  calibrations: readonly PdfCalibration[],
  fallback: PdfCalibration,
  scaleAt: (point: Point2) => PdfCalibration | null,
): Cached['value'] {
  const hit = cache.get(geometry)
  if (hit && hit.calibrations === calibrations && hit.ratio === fallback.ratio) return hit.value
  const ratioAt: PdfRatioAt = (point) => (scaleAt(point) ?? fallback).ratio
  const regions = pageCalibrations.filter((c) => c.region)
  const rest = pageCalibrations.find((c) => !c.region) ?? fallback
  const value: Cached['value'] =
    'loops' in geometry
      ? {
          lengths: scaledLoopLengths(geometry.loops, ratioAt),
          chainMm: null,
          areaRatio2: regionAreaRatio2(geometry.loops, regions, rest.ratio),
        }
      : {
          lengths: null,
          chainMm: scaledChainLength(geometry.points, false, ratioAt, polylengthSteps(geometry)),
          areaRatio2: null,
        }
  cache.set(geometry, { calibrations, ratio: fallback.ratio, value })
  return value
}
