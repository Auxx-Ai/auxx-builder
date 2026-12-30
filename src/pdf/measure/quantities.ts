/**
 * The quantities of measurement markups, as pure functions: paper geometry first (page mm, bulged
 * chains and loops), then the real quantities from a ratio and the effective quantity settings.
 * Real values are millimeters, square millimeters and cubic millimeters; angles radians.
 */
import { distance, type Point2 } from '../../geometry/vec2'
import type { CountsAsKey } from '../../project-records/fixed-fields'
import type { PdfFieldValues } from '../model/field'
import type {
  PdfMeasureAreaGeometry,
  PdfMeasurementGeometryOf,
  PdfMeasurementKind,
  PdfMeasurePolylengthGeometry,
  PdfMeasureVertex,
} from '../model/measurement'
import {
  defaultPerimeterFrom,
  MEASUREMENT_QUANTITY_KINDS,
  type PdfFormulaQuantity,
  type PdfMeasurementQuantities,
  type PdfPerimeterFrom,
} from '../model/measurement-type'
import { isOuterLoop, regionAnalysis, regionFilledArea } from '../model/region'
import { seamNotchesOf } from '../model/seam-item'
import type { CountFootprintMeasure } from './count-footprint'
import { type SideSlopeSurface, withSideSlope } from './side-slope'

const EPSILON = 1e-12

/** Sweep of a bulged segment, radians, positive counterclockwise (`bulge = tan(sweep / 4)`). */
export const bulgeSweep = (bulge: number): number => 4 * Math.atan(bulge)

/** Length of the segment from `a` to `b` bent by `bulge` (0: straight). */
export function bulgedSegmentLength(a: Point2, b: Point2, bulge = 0): number {
  const chord = distance(a, b)
  if (!bulge || chord <= EPSILON) return chord
  const sweep = Math.abs(bulgeSweep(bulge))
  const radius = chord / (2 * Math.sin(sweep / 2))
  return radius * sweep
}

/**
 * Signed area between a bulged segment's arc and its chord, counterclockwise positive in the sense
 * that adding it to the shoelace area of a loop gives the loop's signed area with the arc.
 */
function bulgedSegmentArea(a: Point2, b: Point2, bulge = 0): number {
  const chord = distance(a, b)
  if (!bulge || chord <= EPSILON) return 0
  const sweep = Math.abs(bulgeSweep(bulge))
  const radius = chord / (2 * Math.sin(sweep / 2))
  return Math.sign(bulge) * ((radius * radius) / 2) * (sweep - Math.sin(sweep))
}

/**
 * A polylength as it is measured, never saved: a band's centerline (`bandMeasuredMarkup`) with
 * `steps`, its segments (by the index of their first vertex) that are the square step of a joint
 * between two justifications. A step is neither length nor a segment (B15).
 */
export interface MeasuredPolylengthGeometry extends PdfMeasurePolylengthGeometry {
  steps?: readonly number[]
}

const NO_STEPS: readonly number[] = []

/** The segments of a measured polylength that are not length (`MeasuredPolylengthGeometry`). */
export const polylengthSteps = (geometry: PdfMeasurePolylengthGeometry): readonly number[] =>
  (geometry as MeasuredPolylengthGeometry).steps ?? NO_STEPS

/**
 * Length of a chain of vertices with bulges; `closed` adds the segment back to the first. The
 * segments `skip` (by the index of their first vertex) are left out.
 */
export function chainLength(
  vertices: readonly PdfMeasureVertex[],
  closed: boolean,
  skip: readonly number[] = NO_STEPS,
): number {
  let sum = 0
  const count = vertices.length
  const segments = closed ? count : count - 1
  for (let i = 0; i < segments; i++) {
    if (skip.includes(i)) continue
    const a = vertices[i]
    sum += bulgedSegmentLength(a, vertices[(i + 1) % count], a.bulge)
  }
  return sum
}

/** Signed area of a closed loop with bulges, counterclockwise positive. */
export function loopSignedArea(vertices: readonly PdfMeasureVertex[]): number {
  let twice = 0
  let arcs = 0
  const count = vertices.length
  for (let i = 0; i < count; i++) {
    const a = vertices[i]
    const b = vertices[(i + 1) % count]
    twice += a.x * b.y - a.y * b.x
    arcs += bulgedSegmentArea(a, b, a.bulge)
  }
  return twice / 2 + arcs
}

/** The loop lengths of a filled region (A6), in one length unit. */
export interface PdfLoopLengths {
  /** Loops bounding filled parts from outside (even depth). */
  outerMm: number
  /** Hole boundaries (odd depth). */
  innerMm: number
  /** Every loop. */
  totalMm: number
}

/**
 * The loop lengths of a filled region, Outer, Inner and Total (A6). `segmentLength` measures one
 * segment (default: its paper length; `scale.ts` passes one at the scale under its midpoint). A cut
 * along a seam (`seamEdge`) is no real edge of the shape and counts in none of them; a hole's edge
 * a cut opened (`seamHole`) stays an Inner length.
 */
export function regionLoopLengths(
  loops: readonly (readonly PdfMeasureVertex[])[],
  segmentLength: (a: PdfMeasureVertex, b: PdfMeasureVertex) => number = (a, b) =>
    bulgedSegmentLength(a, b, a.bulge),
): PdfLoopLengths {
  const out: PdfLoopLengths = { outerMm: 0, innerMm: 0, totalMm: 0 }
  loops.forEach((loop, index) => {
    const outer = isOuterLoop(loops, index)
    // Summed by loop, then added: a saved shape keeps its number to the last bit.
    let outerMm = 0
    let innerMm = 0
    for (let i = 0; i < loop.length; i++) {
      if (loop[i].seamEdge) continue
      const length = segmentLength(loop[i], loop[(i + 1) % loop.length])
      if (outer && !loop[i].seamHole) outerMm += length
      else innerMm += length
    }
    out.outerMm += outerMm
    out.innerMm += innerMm
    out.totalMm += outerMm + innerMm
  })
  return out
}

/** The loop length a Perimeter from setting picks (A6). */
export const perimeterOf = (lengths: PdfLoopLengths, from: PdfPerimeterFrom): number =>
  from === 'outer' ? lengths.outerMm : from === 'inner' ? lengths.innerMm : lengths.totalMm

/**
 * The measure of an area or a perimeter from its filled area and loop lengths (in one unit pair:
 * paper mm and mm², or real ones): an area's Area and Perimeter, a perimeter's Length and Enclosed
 * area, both with the three loop lengths.
 */
export function regionPaperMeasure(
  kind: 'measure-area' | 'measure-perimeter',
  areaMm2: number,
  loopLengths: PdfLoopLengths,
  perimeterFrom: PdfPerimeterFrom,
): PaperMeasure {
  const perimeter = perimeterOf(loopLengths, perimeterFrom)
  return kind === 'measure-area'
    ? { areaMm2, perimeterMm: perimeter, loopLengths }
    : { lengthMm: perimeter, enclosedAreaMm2: areaMm2, loopLengths }
}

/** The unsigned angle between the rays vertex → a and vertex → b, radians in [0, π]. */
export function rayAngle(vertex: Point2, a: Point2, b: Point2): number {
  const ux = a.x - vertex.x
  const uy = a.y - vertex.y
  const vx = b.x - vertex.x
  const vy = b.y - vertex.y
  return Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy))
}

/** Length of an arc of `radiusMm` sweeping `sweepDeg` degrees (sign ignored). */
export const arcLength = (radiusMm: number, sweepDeg: number): number =>
  radiusMm * Math.abs((sweepDeg * Math.PI) / 180)

/** Whether a quantity setting applies to a kind (`MEASUREMENT_QUANTITY_KINDS`). */
export const quantityApplies = (
  quantity: keyof PdfMeasurementQuantities,
  kind: PdfMeasurementKind,
): boolean => MEASUREMENT_QUANTITY_KINDS[quantity].includes(kind)

/** Slope correction: a value along the plan becomes the value along the slope (÷ cos θ). */
export const slopeFactor = (slopeRad: number | undefined): number =>
  slopeRad && slopeRad > 0 && slopeRad < Math.PI / 2 ? 1 / Math.cos(slopeRad) : 1

/** Waste, applied last: × (1 + waste %). */
export const wasteFactor = (wastePercent: number | undefined): number =>
  wastePercent && wastePercent > 0 ? 1 + wastePercent / 100 : 1

/**
 * A neat quantity with waste: × (1 + waste %); a count rounded up to whole items. The "with waste"
 * columns of the Summary and the Markups List.
 */
export const withWaste = (value: number, count: boolean, wastePercent: number | undefined) =>
  count ? countWithWaste(value, wastePercent) : value * wasteFactor(wastePercent)

/** A count with waste, rounded up to whole items (a float error below 1e-9 does not round up). */
export const countWithWaste = (count: number, wastePercent: number | undefined): number => {
  const value = count * wasteFactor(wastePercent)
  return Math.ceil(value - 1e-9)
}

/** What a kind measures on paper, before the scale. */
export interface PaperMeasure {
  /** Length kinds and perimeter: paper mm. */
  lengthMm?: number
  /** Area: the filled paper mm² (even-odd). */
  areaMm2?: number
  /** Count: points. */
  count?: number
  /** Angle: radians (not scaled). */
  angleRad?: number
  /** Area (takeoff Quantity 2): the loop length its Perimeter from picks. */
  perimeterMm?: number
  /** Perimeter (takeoff Quantity 2): the enclosed (filled) area. */
  enclosedAreaMm2?: number
  /** Area and perimeter (A6): the Outer, Inner and Total loop lengths. */
  loopLengths?: PdfLoopLengths
  /** Length and polylength (takeoff Quantity 3): segments (1 for a length). */
  segmentCount?: number
  /** Area: each hole with its own values; absent for other kinds. */
  holes?: PaperHole[]
  /**
   * A part of an area with varying fields: where it lies, page mm, as even-odd rings, so it reads
   * its own exact average. Absent: the whole area, or nothing varies.
   */
  partRings?: Point2[][]
}

/**
 * A hole of an area, in the unit pair of its measure (paper mm and mm², or real ones once scaled).
 */
export interface PaperHole {
  /** The hole's loop, by index in `loops` (and `holeFields`); below 0: a notch, no loop of its own. */
  loop: number
  /** What the hole takes out of the filled area: its loop's area less the islands inside it. */
  areaMm2: number
  /** Its loop's length (the edge a blockout is formed along). */
  perimeterMm: number
  /** Its own values of holes fields (`holeFields`, a notch's on `seamHole`; HF6). Absent: none. */
  fields?: PdfFieldValues
  /** A point of the hole (its outline's centroid, page mm): the zone it lies in takes it. */
  center: Point2
  /**
   * Part of a hole a seam cut open (`seamNotchesOf`): its share of the whole hole, so the pieces
   * count one hole between them. Absent: a whole hole.
   */
  share?: number
}

/** The centroid of a loop's vertices as a polygon (bulges ignored), page mm. */
function loopCentroid(loop: readonly PdfMeasureVertex[]): Point2 {
  let twice = 0
  let cx = 0
  let cy = 0
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i]
    const b = loop[(i + 1) % loop.length]
    const cross = a.x * b.y - b.x * a.y
    twice += cross
    cx += (a.x + b.x) * cross
    cy += (a.y + b.y) * cross
  }
  if (Math.abs(twice) <= EPSILON) {
    const n = Math.max(1, loop.length)
    return {
      x: loop.reduce((sum, v) => sum + v.x, 0) / n,
      y: loop.reduce((sum, v) => sum + v.y, 0) / n,
    }
  }
  return { x: cx / (3 * twice), y: cy / (3 * twice) }
}

/**
 * The holes of an area's region (odd-depth loops, A5) on paper: each one's area (its loop's less
 * the islands directly inside it), its outline's length and its own values (`holeFields`).
 */
export function regionHoles(geometry: PdfMeasureAreaGeometry): PaperHole[] {
  const loops = geometry.loops
  const entries = regionAnalysis(loops).loops
  const holes: PaperHole[] = []
  entries.forEach((entry, index) => {
    if (entry.depth % 2 === 0) return
    const islands = entries.reduce(
      (sum, child) => (child.parentLoopId === entry.loop.id ? sum + child.area : sum),
      0,
    )
    holes.push({
      loop: index,
      areaMm2: Math.max(0, entry.area - islands),
      perimeterMm: chainLength(loops[index], true),
      ...(geometry.holeFields?.[index] ? { fields: geometry.holeFields[index] } : {}),
      center: loopCentroid(loops[index]),
    })
  })
  for (const loop of loops)
    for (const notch of seamNotchesOf(loop))
      holes.push({
        loop: -1 - holes.length,
        areaMm2: notch.areaMm2,
        perimeterMm: chainLength(notch.vertices, false),
        ...(notch.fields ? { fields: notch.fields } : {}),
        center: loopCentroid(notch.vertices),
        share: notch.share,
      })
  return holes
}

/** A hole with its real sizes and its own values (`RealQuantities.holes`). */
export interface RealHole {
  loop: number
  /** Real mm², with slope. */
  areaMm2: number
  /** Real mm, with slope. */
  perimeterMm: number
  /** Its own values of holes fields (HF6). Absent: none. */
  fields?: PdfFieldValues
  /** The part of one hole this is (`PaperHole.share`); absent: all of it. */
  share?: number
}

/**
 * What a measurement measures on paper (page mm), from its kind and geometry; `perimeterFrom` is
 * the perimeter's (and an area's Perimeter quantity's) effective setting (type chain; default the
 * kind's, `defaultPerimeterFrom`).
 */
export function paperMeasure(
  measurement: PdfMeasurementGeometryOf,
  perimeterFrom: PdfPerimeterFrom = defaultPerimeterFrom(measurement.kind),
): PaperMeasure {
  switch (measurement.kind) {
    case 'measure-length':
      return {
        lengthMm: distance(measurement.geometry.a, measurement.geometry.b),
        segmentCount: 1,
      }
    case 'measure-polylength': {
      const steps = polylengthSteps(measurement.geometry)
      return {
        lengthMm: chainLength(measurement.geometry.points, false, steps),
        segmentCount: Math.max(0, measurement.geometry.points.length - 1 - steps.length),
      }
    }
    case 'measure-area':
      return {
        ...regionPaperMeasure(
          measurement.kind,
          regionFilledArea(measurement.geometry.loops),
          regionLoopLengths(measurement.geometry.loops),
          perimeterFrom,
        ),
        holes: regionHoles(measurement.geometry),
      }
    case 'measure-perimeter':
      return regionPaperMeasure(
        measurement.kind,
        regionFilledArea(measurement.geometry.loops),
        regionLoopLengths(measurement.geometry.loops),
        perimeterFrom,
      )
    case 'measure-count':
      return { count: measurement.geometry.points.length }
    case 'measure-angle':
      return {
        angleRad: rayAngle(
          measurement.geometry.vertex,
          measurement.geometry.a,
          measurement.geometry.b,
        ),
      }
    case 'measure-radius':
      return { lengthMm: measurement.geometry.radiusMm }
    case 'measure-diameter':
      return { lengthMm: 2 * measurement.geometry.radiusMm }
    case 'measure-arc-length':
      return {
        lengthMm: arcLength(measurement.geometry.radiusMm, measurement.geometry.sweepDeg),
      }
  }
}

/**
 * The real quantities of one measurement (M10), each with slope applied as the plan's table, all
 * neat: since `ST-3` waste shows only in the "with waste" columns (`withWaste`).
 */
export interface RealQuantities {
  /** Length kinds, perimeter, radius, diameter: real mm. */
  lengthMm?: number
  /** Area: real mm², filled (even-odd). */
  areaMm2?: number
  /** Length, polylength and perimeter with a Height: real mm², net of Deduct. */
  wallAreaMm2?: number
  /** Area with a Depth, or a Linear band with a Height: real mm³. */
  volumeMm3?: number
  /** A Linear band: the sloped length × thickness, real mm². */
  planAreaMm2?: number
  /**
   * What a volume sits on, real mm²: an area's Area (net of holes, with slope), a band's length ×
   * thickness, a sized count's count × section area. A formula reads it through `solidAreaOf`, for
   * a size that a field holds.
   */
  solidAreaMm2?: number
  /** Area (VF12): the true area of the bottom, real mm²; the plain Area until `VF-1`. */
  bottomAreaMm2?: number
  /** Area (VF21): depth along every edge, real mm²; the Total perimeter × Depth until `VF-1`. */
  sideAreaMm2?: number
  /** Count. */
  count?: number
  /**
   * Area (VF12): what `[Footprint area]` reads, plan area net of holes with no slope, whatever Counts
   * as says. Not `footprintAreaMm2`, which the lists show as a sized count's column.
   */
  drawnAreaMm2?: number
  /** Area (VF12): what `[Footprint perimeter]` reads, its Perimeter with no slope. */
  drawnPerimeterMm?: number
  /**
   * Set under Volume only or Void (VF3, `countedQuantities`); absent: Area and volume. The measures
   * then read 0, so a Linear's and a count's `[Solid area]` keep their drawn size here.
   */
  countsAs?: Exclude<CountsAsKey, 'areaAndVolume'>
  /** A Linear under Volume only or Void: the length `lengthMm` no longer holds. */
  drawnLengthMm?: number
  /** A count under Volume only or Void: the count `count` no longer holds. */
  drawnCount?: number
  /** A sized count: count × plan area, real mm². */
  footprintAreaMm2?: number
  /** A sized count: count × perimeter, real mm. */
  footprintPerimeterMm?: number
  /**
   * A sized count with a Height: count × perimeter × height (the forming area), real mm²; with
   * attached faces (TF1) the perimeter less the faces against the wall.
   */
  contactAreaMm2?: number
  /**
   * A sized count with attached faces and a Height (TF3): count × attached faces' length × height,
   * real mm², the area of the wall's forms behind it, to deduct on the wall by hand.
   */
  wallDeductAreaMm2?: number
  /** Angle, radians (never scaled, no waste). */
  angleRad?: number
  /** Area: real outline length (takeoff Quantity 2), with slope. */
  perimeterMm?: number
  /** Perimeter: real enclosed area (takeoff Quantity 2), with slope. */
  enclosedAreaMm2?: number
  /** Length and polylength: segments (takeoff Quantity 3), never scaled, no waste. */
  segmentCount?: number
  /** Area and perimeter (A6): real Outer, Inner and Total loop lengths, with slope. */
  loopLengths?: PdfLoopLengths
  /** Area: each hole with its real sizes and its own values. */
  holes?: RealHole[]
  /** Area: every hole (HF10), whatever it holds: their number and area (real mm²). */
  holeCount?: number
  holeAreaMm2?: number
  /** The condition's formulas with a value, by name (`applyConditionFormulas`). */
  formulas?: Record<string, number>
  /** What each formula a condition adds (no preset) holds, by name, to write it. */
  formulaQuantities?: Record<string, PdfFormulaQuantity>
}

/**
 * What `[Solid area]` reads. A Linear's Width and a count's Section area may be a field's rather than
 * the drawing's (F61), and the presets read them by name before they read `[Solid area]`, so these
 * keep what they gave: `size` is what `[Width]` or `[Section area]` reads for the object. Without one,
 * the drawing's. Under Void it is negative (VF3), whichever way it is worked out.
 */
export function solidAreaOf(
  kind: PdfMeasurementKind,
  real: RealQuantities,
  size: number | string | undefined,
): number | undefined {
  if (typeof size === 'number') {
    const sign = real.countsAs === 'void' ? -1 : 1
    const length = real.drawnLengthMm ?? real.lengthMm
    const count = real.drawnCount ?? real.count
    if (kind === 'measure-polylength' && length !== undefined) return sign * length * size
    if (kind === 'measure-count' && count !== undefined) return sign * count * size
  }
  return real.solidAreaMm2
}

/**
 * `real` under Counts as, before any formula runs, so a formula just reads the result: under Volume
 * only and Void every measure but the volume ones reads 0 and what is worked out from them follows;
 * `[Footprint area]`, `[Footprint perimeter]` and the sizes stay as drawn. Under Void `[Solid
 * area]` and the fixed volume are negative. `real` is changed; the result is the same object.
 */
export function countedQuantities(real: RealQuantities, countsAs: CountsAsKey): RealQuantities {
  if (countsAs === 'areaAndVolume') return real
  real.countsAs = countsAs
  if (real.lengthMm !== undefined) real.drawnLengthMm = real.lengthMm
  if (real.count !== undefined) real.drawnCount = real.count
  for (const key of [
    'lengthMm',
    'areaMm2',
    'wallAreaMm2',
    'planAreaMm2',
    'bottomAreaMm2',
    'sideAreaMm2',
    'count',
    'contactAreaMm2',
    'wallDeductAreaMm2',
    'perimeterMm',
    'enclosedAreaMm2',
    'segmentCount',
    'holeCount',
    'holeAreaMm2',
  ] as const)
    if (real[key] !== undefined) real[key] = 0
  if (real.loopLengths) real.loopLengths = { outerMm: 0, innerMm: 0, totalMm: 0 }
  if (real.holes) real.holes = []
  if (countsAs === 'void') {
    if (real.solidAreaMm2 !== undefined) real.solidAreaMm2 = -real.solidAreaMm2
    if (real.volumeMm3 !== undefined) real.volumeMm3 = -real.volumeMm3
  }
  return real
}

/**
 * A Volume typed over by hand (VF13) as it counts: a Void deducts what was typed, with either sign,
 * as a Void's worked out volume does.
 */
export const countedTypedVolume = <V>(value: V, countsAs: CountsAsKey): V =>
  countsAs === 'void' && typeof value === 'number' ? (-Math.abs(value) as V) : value

/** Whether a field of this name is the Volume a typed value stands in for (VF13). */
export const isVolumeFieldName = (name: string): boolean => name.trim().toLowerCase() === 'volume'

/** The name of what a kind's `[Solid area]` multiplies by, read by name (`solidAreaOf`). */
export const solidAreaSizeName = (kind: PdfMeasurementKind): string | undefined =>
  kind === 'measure-polylength' ? 'Width' : kind === 'measure-count' ? 'Section area' : undefined

/**
 * The real quantities from a paper measure, the scale's ratio (real mm per paper mm) and the
 * effective quantity settings. Slope corrects lengths and areas of the kinds it applies to; wall
 * area is the sloped length × height, volume the sloped area × depth; count and angle ignore the
 * ratio. Every value is neat: waste is not applied here (`withWaste`). The takeoff quantities: an
 * area's perimeter and a perimeter's enclosed area take slope as lengths and areas do; a segment
 * count does not. A Linear band (`band`) adds its plan area (length × thickness) and, with a
 * Height, its volume (length × thickness × height), slope as the length's. A sized count
 * (`footprint`: one point's real plan area and perimeter) adds its footprint area and perimeter
 * and, with a Height, its contact area and volume; they are real sizes, so the ratio does not
 * apply. With attached faces the contact area is (perimeter − the attached faces' length) × height
 * and the faces' area is the wall deduction (`wallDeductAreaMm2`). A Deduct is taken off the Height
 * for wall area, contact area and volume (never below 0). An area's holes are listed with their
 * sizes and counted; `[Area]` stays net of every hole. An area's Side slope (`sideSlope`) adds its
 * sloped sides to the volume, `[Solid area]` and `[Bottom area]`; `[Area]` stays the flat bottom.
 */
export function realQuantities(
  kind: PdfMeasurementKind,
  paper: PaperMeasure,
  ratio: number,
  settings: PdfMeasurementQuantities,
  band?: { thicknessMm: number } | null,
  footprint?: CountFootprintMeasure | null,
  sideSlope?: SideSlopeSurface | null,
): RealQuantities {
  const slope = quantityApplies('slopeRad', kind) ? slopeFactor(settings.slopeRad) : 1
  const deduct = quantityApplies('deductMm', kind) ? (settings.deductMm ?? 0) : 0
  const out: RealQuantities = {}
  if (paper.lengthMm !== undefined) {
    const length = paper.lengthMm * ratio * slope
    out.lengthMm = length
    const height = settings.heightMm
    const hasHeight = quantityApplies('heightMm', kind) && height !== undefined && height > 0
    const net = hasHeight ? Math.max(0, height - deduct) : 0
    if (hasHeight) out.wallAreaMm2 = length * net
    // A band: plan area = length × thickness; volume with a height.
    if (band && band.thicknessMm > 0) {
      out.planAreaMm2 = length * band.thicknessMm
      out.solidAreaMm2 = out.planAreaMm2
      if (hasHeight) out.volumeMm3 = length * band.thicknessMm * net
    }
  }
  if (paper.areaMm2 !== undefined) {
    const area = paper.areaMm2 * ratio * ratio * slope
    out.areaMm2 = area
    const depth = settings.depthMm
    if (quantityApplies('depthMm', kind) && depth !== undefined && depth > 0)
      out.volumeMm3 = area * depth
    if (kind === 'measure-area') {
      out.solidAreaMm2 = area
      out.bottomAreaMm2 = area
      out.drawnAreaMm2 = paper.areaMm2 * ratio * ratio
      if (paper.perimeterMm !== undefined) out.drawnPerimeterMm = paper.perimeterMm * ratio
      if (paper.loopLengths && depth !== undefined && depth > 0)
        out.sideAreaMm2 = paper.loopLengths.totalMm * ratio * slope * depth
    }
  }
  if (paper.count !== undefined) out.count = paper.count
  if (paper.count !== undefined && footprint) {
    const count = paper.count
    out.footprintAreaMm2 = count * footprint.areaMm2
    out.solidAreaMm2 = out.footprintAreaMm2
    out.footprintPerimeterMm = count * footprint.perimeterMm
    const height = settings.heightMm
    if (quantityApplies('heightMm', kind) && height !== undefined && height > 0) {
      const net = Math.max(0, height - deduct)
      // TF1: the faces against a wall form no contact area; TF3: they are the wall's deduction.
      const attached = footprint.attachedMm ?? 0
      out.contactAreaMm2 = count * Math.max(0, footprint.perimeterMm - attached) * net
      out.volumeMm3 = count * footprint.areaMm2 * net
      if (attached > 0) out.wallDeductAreaMm2 = count * attached * net
    }
  }
  if (paper.angleRad !== undefined) out.angleRad = paper.angleRad
  if (paper.perimeterMm !== undefined) out.perimeterMm = paper.perimeterMm * ratio * slope
  if (paper.enclosedAreaMm2 !== undefined)
    out.enclosedAreaMm2 = paper.enclosedAreaMm2 * ratio * ratio * slope
  if (paper.segmentCount !== undefined) out.segmentCount = paper.segmentCount
  if (paper.loopLengths) {
    const factor = ratio * slope
    out.loopLengths = {
      outerMm: paper.loopLengths.outerMm * factor,
      innerMm: paper.loopLengths.innerMm * factor,
      totalMm: paper.loopLengths.totalMm * factor,
    }
  }
  if (kind === 'measure-area' && paper.holes && out.areaMm2 !== undefined) {
    const holes = paper.holes.map((hole): RealHole => {
      const areaMm2 = hole.areaMm2 * ratio * ratio * slope
      return {
        loop: hole.loop,
        areaMm2,
        perimeterMm: hole.perimeterMm * ratio * slope,
        ...(hole.fields ? { fields: hole.fields } : {}),
        ...(hole.share === undefined ? {} : { share: hole.share }),
      }
    })
    out.holes = holes
    out.holeCount = holes.reduce((total, hole) => total + (hole.share ?? 1), 0)
    out.holeAreaMm2 = holes.reduce((total, hole) => total + hole.areaMm2, 0)
  }
  return withSideSlope(out, sideSlope ?? null)
}
