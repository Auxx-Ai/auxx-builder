/**
 * Side slope: the drawn loop is the flat bottom, and each edge's slope generates a face out to the
 * top. The faces, their miters and the deepest-wins rule are the slab engine's soffit regions
 * (`src/geometry/slab-soffit.ts`); this file reads which edge has what, integrates the result and
 * says where it does not hold. Pure.
 *
 * The object's own Area stays the drawn loop. What the slope adds reaches every volume through
 * `[Solid area]`, so `[Solid area] * [Thickness]` is the whole solid and no formula needs to know
 * (VF19). Real mm from here on, but for what is drawn (page mm).
 */
import {
  deepenCells,
  soffitDepthAt,
  soffitRegionPieces,
  type SoffitDepth,
  type SoffitPiece,
  VERTICAL_RUN_MM,
} from '../../geometry/slab-soffit'
import type { Point2 } from '../../geometry/vec2'
import { SIDE_SLOPE_FIELD_ID } from '../../project-records/fixed-fields'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasureAreaGeometry, PdfMeasureVertex } from '../model/measurement'
import { conditionNumberOf, type PdfMeasurementType } from '../model/measurement-type'
import { flattenVertices, pointInPolygon } from '../model/polygon'
import { regionAnalysis } from '../model/region'
import type { RealQuantities } from './quantities'
import { arrowPlane } from './varying-arrow'
import { varyingDepthFieldOf } from './varying-read'
import { sideSlopeRegionInput, varyingNumber } from './varying-surface-input'

export const SIDE_SLOPE_TEXTS = Object.freeze({
  ownDepthVaries:
    'Side slope left out: this object’s Thickness varies. Adjust with an add or deduct.',
  baseDepthVaries:
    'Side slope runs into an object whose Thickness varies, so its volume is approximate. Adjust with an add or deduct.',
})

/** A line of the generated solid, page mm: the outer edge, or a miter from a corner to it. */
export interface SideSlopeLine {
  kind: 'outer' | 'miter'
  a: Point2
  b: Point2
}

export interface SideSlopeSurface {
  /** The sloped sides' volume, beyond the flat bottom × Depth (real mm³). */
  addedVolumeMm3: number
  /** The sloped faces' true area (real mm²). */
  addedBottomAreaMm2: number
  /** The object's Depth, the slope's height (real mm). */
  depthMm: number
  /** Where the slope lies past the flat bottom, as convex pieces (page mm). */
  faces: Point2[][]
  lines: SideSlopeLine[]
}

/** Whether a piece is the engine's step for a vertical edge: a wall, which adds no volume here. */
const isStep = (depth: SoffitDepth, dropMm: number) =>
  Math.hypot(depth.a, depth.b) * VERTICAL_RUN_MM >= dropMm * 0.99

const depthAt = (depth: SoffitDepth, p: Point2) => depth.a * p.x + depth.b * p.y + depth.c

/** The filled parts' outlines: the loops at even depth (a hole's edges stay vertical). */
const filledLoopIndexes = (loops: readonly (readonly PdfMeasureVertex[])[]): number[] =>
  regionAnalysis(loops).loops.flatMap((entry, index) => (entry.depth % 2 === 0 ? [index] : []))

/**
 * The solid of `loops` at `dropMm` with `runOfEdge`'s slope per edge (run per unit of rise; none or 0:
 * vertical). `ratio`: real mm per page mm. Null when nothing slopes.
 */
export function sideSlopeSurface(
  loops: readonly (readonly PdfMeasureVertex[])[],
  dropMm: number,
  ratio: number,
  runOfEdge: (loop: number, index: number) => number | undefined,
): SideSlopeSurface | null {
  if (!(dropMm > 0) || !(ratio > 0)) return null
  const pieces: SoffitPiece[] = filledLoopIndexes(loops)
    .flatMap((at) =>
      soffitRegionPieces(
        sideSlopeRegionInput(loops[at], dropMm, ratio, (index) => runOfEdge(at, index)),
      ),
    )
    .filter((piece) => !isStep(piece.depth, dropMm))
  if (!pieces.some((piece) => piece.depth.a !== 0 || piece.depth.b !== 0)) return null
  const xs = pieces.flatMap((piece) => piece.polygon.map((p) => p.x))
  const ys = pieces.flatMap((piece) => piece.polygon.map((p) => p.y))
  const [x0, x1, y0, y1] = [
    Math.min(...xs) - 1,
    Math.max(...xs) + 1,
    Math.min(...ys) - 1,
    Math.max(...ys) + 1,
  ]
  const cells = deepenCells(
    [
      {
        polygon: [
          { x: x0, y: y0 },
          { x: x1, y: y0 },
          { x: x1, y: y1 },
          { x: x0, y: y1 },
        ],
        depth: { a: 0, b: 0, c: 0 },
        data: null,
      },
    ],
    pieces,
  ).filter(({ depth }) => depth.a !== 0 || depth.b !== 0)
  const page = (p: Point2): Point2 => ({ x: p.x / ratio, y: p.y / ratio })
  let addedVolumeMm3 = 0
  let addedBottomAreaMm2 = 0
  const lines: SideSlopeLine[] = []
  for (const { polygon, depth } of cells) {
    const stretch = Math.hypot(1, depth.a, depth.b)
    const [first] = polygon
    for (let i = 1; i + 1 < polygon.length; i++) {
      const b = polygon[i]
      const c = polygon[i + 1]
      const area = ((b.x - first.x) * (c.y - first.y) - (c.x - first.x) * (b.y - first.y)) / 2
      addedVolumeMm3 += (area * (depthAt(depth, first) + depthAt(depth, b) + depthAt(depth, c))) / 3
      addedBottomAreaMm2 += area * stretch
    }
    polygon.forEach((a, i) => {
      const b = polygon[(i + 1) % polygon.length]
      const length = Math.hypot(b.x - a.x, b.y - a.y)
      if (length < 1e-6) return
      const [from, to] = [depthAt(depth, a), depthAt(depth, b)]
      const onBottom = Math.abs(from - dropMm) < 1e-6 && Math.abs(to - dropMm) < 1e-6
      if (onBottom) return
      // A cut through one face (the engine's cells) is no line: the face goes on across it.
      const across = {
        x: (a.x + b.x) / 2 + ((b.y - a.y) / length) * 0.5,
        y: (a.y + b.y) / 2 - ((b.x - a.x) / length) * 0.5,
      }
      const beyond = soffitDepthAt(pieces, across)
      if (Math.abs(beyond - depthAt(depth, across)) < 1e-6) return
      const outer = Math.abs(from) < 1e-6 && Math.abs(to) < 1e-6
      lines.push({ kind: outer ? 'outer' : 'miter', a: page(a), b: page(b) })
    })
  }
  return {
    addedVolumeMm3,
    addedBottomAreaMm2,
    depthMm: dropMm,
    faces: cells.map((cell) => cell.polygon.map(page)),
    lines,
  }
}

const runValue = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : undefined

/**
 * What every edge of the object takes without its own: the object's value, else the condition's and
 * the family's defaults. Zones do not set Side slope: it shapes the object.
 */
export function objectSideSlopeRun(
  document: Pick<PdfDocument, 'records'>,
  markup: Pick<PdfMeasurementMarkup, 'fields'>,
  type: Pick<PdfMeasurementType, 'fieldDefaults'> & { folderId?: string },
): number | undefined {
  return (
    runValue(markup.fields?.[SIDE_SLOPE_FIELD_ID]) ??
    runValue(conditionNumberOf(type, SIDE_SLOPE_FIELD_ID, document.records))
  )
}

/** An edge's run: its own value (0: vertical, whatever the object says), else `fallback`. */
export const edgeSideSlopeRun = (
  vertex: Pick<PdfMeasureVertex, 'fields' | 'seamEdge'>,
  fallback: number | undefined,
): number | undefined =>
  vertex.seamEdge ? undefined : (runValue(vertex.fields?.[SIDE_SLOPE_FIELD_ID]) ?? fallback)

type AreaMarkup = Extract<PdfMarkup, { kind: 'measure-area' }>

/** Whether an area has a Side slope on any edge. */
function hasSideSlope(
  document: Pick<PdfDocument, 'records'>,
  markup: AreaMarkup,
  type: Pick<PdfMeasurementType, 'fieldDefaults'> & { folderId?: string },
): boolean {
  const fallback = objectSideSlopeRun(document, markup, type)
  return markup.geometry.loops.some((loop) =>
    loop.some((vertex) => (edgeSideSlopeRun(vertex, fallback) ?? 0) > 0),
  )
}

/** A filled loop's edge as a badge shows it. */
export interface SideSlopeEdge {
  loop: number
  index: number
  /** Its chord's middle and the middle of its loop, which the badge stands away from (page mm). */
  middle: Point2
  center: Point2
  run: number | undefined
}

/** The edges of an area with a Side slope on any edge; empty otherwise, or where its Depth varies. */
export function sideSlopeEdges(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  type: Pick<PdfMeasurementType, 'fieldDefaults'> & { folderId?: string },
): SideSlopeEdge[] {
  if (markup.kind !== 'measure-area') return []
  const area = markup as AreaMarkup
  if (varyingDepthFieldOf(document, area) || !hasSideSlope(document, area, type)) return []
  const fallback = objectSideSlopeRun(document, area, type)
  return filledLoopIndexes(area.geometry.loops).flatMap((loop) => {
    const vertices = area.geometry.loops[loop]
    const center = {
      x: vertices.reduce((sum, p) => sum + p.x, 0) / vertices.length,
      y: vertices.reduce((sum, p) => sum + p.y, 0) / vertices.length,
    }
    return vertices.flatMap((vertex, index) => {
      if (vertex.seamEdge) return []
      const next = vertices[(index + 1) % vertices.length]
      return [
        {
          loop,
          index,
          center,
          middle: { x: (vertex.x + next.x) / 2, y: (vertex.y + next.y) / 2 },
          run: edgeSideSlopeRun(vertex, fallback),
        },
      ]
    })
  })
}

/** A run as its badge writes it: Vertical or 1:n. */
export const formatSideSlope = (run: number | undefined): string =>
  run ? `1:${Number(run.toFixed(3))}` : 'Vertical'

/**
 * What a badge's text means, as a run: `1:2` and `2:1` are both a run of 2 (the side that is 1 is the
 * rise), `2` the same, `a:b` otherwise rise a to run b, `V`, `Vertical` or 0 vertical. Null: it does
 * not read.
 */
export function parseSideSlope(text: string): number | null {
  const typed = text.trim().toLowerCase()
  if (/^v(ert(ical)?)?$/.test(typed)) return 0
  const pair = /^(\d*\.?\d+)\s*:\s*(\d*\.?\d+)$/.exec(typed)
  if (pair) {
    const [rise, run] = [Number(pair[1]), Number(pair[2])]
    if (run === 1 && rise !== 1) return rise
    return rise > 0 ? run / rise : null
  }
  return /^\d*\.?\d+$/.test(typed) ? Number(typed) : null
}

const CACHE = new WeakMap<object, { key: string; surface: SideSlopeSurface | null }>()

/**
 * The generated solid of an area, or null: not an area, nothing slopes, no Depth or no scale, or its
 * Depth varies (the engine's soffit regions need a flat base, VF24; `sideSlopeIssues` says so).
 */
export function sideSlopeOfMarkup(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMeasurementMarkup,
  type: Pick<PdfMeasurementType, 'fieldDefaults'> & { folderId?: string },
  depthMm: number | undefined,
  ratio: number | undefined,
): SideSlopeSurface | null {
  if (markup.kind !== 'measure-area' || !depthMm || !ratio) return null
  const area = markup as AreaMarkup
  if (varyingDepthFieldOf(document, area)) return null
  const fallback = objectSideSlopeRun(document, area, type)
  const runs = area.geometry.loops.map((loop) =>
    loop.map((vertex) => edgeSideSlopeRun(vertex, fallback)),
  )
  if (!runs.some((loop) => loop.some((run) => (run ?? 0) > 0))) return null
  const key = JSON.stringify([depthMm, ratio, runs])
  const kept = CACHE.get(area.geometry)
  if (kept?.key === key) return kept.surface
  const surface = sideSlopeSurface(
    area.geometry.loops,
    depthMm,
    ratio,
    (loop, index) => runs[loop]?.[index],
  )
  CACHE.set(area.geometry, { key, surface })
  return surface
}

/**
 * `real` with the sloped sides in, before Counts as (`countedQuantities`). `[Area]` stays the flat
 * bottom; the volume, `[Solid area]` and `[Bottom area]` grow. `[Solid area]` takes volume ÷ Depth, so
 * `[Solid area] * [Thickness]` is the whole solid.
 */
export function withSideSlope(
  real: RealQuantities,
  surface: SideSlopeSurface | null,
): RealQuantities {
  if (surface) {
    if (real.volumeMm3 !== undefined) real.volumeMm3 += surface.addedVolumeMm3
    if (real.solidAreaMm2 !== undefined)
      real.solidAreaMm2 += surface.addedVolumeMm3 / surface.depthMm
    if (real.bottomAreaMm2 !== undefined) real.bottomAreaMm2 += surface.addedBottomAreaMm2
  }
  return real
}

/**
 * A zone part's share of the sloped sides, by its share of the flat bottom, so the parts sum to the
 * object. The sides lie outside the drawn loop, where the zones do not cut it.
 */
export const partOfSideSlope = (
  surface: SideSlopeSurface | null,
  share: number,
): SideSlopeSurface | null =>
  surface && {
    ...surface,
    addedVolumeMm3: surface.addedVolumeMm3 * share,
    addedBottomAreaMm2: surface.addedBottomAreaMm2 * share,
  }

/** Whether a convex face and the filled part of `loops` share any place. */
function faceOverDrawn(face: readonly Point2[], loops: readonly (readonly Point2[])[]): boolean {
  const filled = (p: Point2) =>
    loops.reduce((count, loop) => count + (pointInPolygon(p, loop) === 'inside' ? 1 : 0), 0) % 2 ===
    1
  const middle = {
    x: face.reduce((sum, p) => sum + p.x, 0) / face.length,
    y: face.reduce((sum, p) => sum + p.y, 0) / face.length,
  }
  return (
    [middle, ...face].some(filled) ||
    loops.some((loop) => loop.some((p) => pointInPolygon(p, face) === 'inside'))
  )
}

/** The values of a varying Depth on an area differ. */
function depthChanges(geometry: PdfMeasureAreaGeometry, fieldId: string): boolean {
  const arrow = geometry.varyingArrows?.[fieldId]
  if (arrow) {
    const plane = arrowPlane(arrow)
    return !!plane && (plane.a !== 0 || plane.b !== 0)
  }
  const values = geometry.loops.flatMap((loop) =>
    loop.flatMap((vertex) => varyingNumber(vertex.varying?.[fieldId]) ?? []),
  )
  return values.length > 1 && Math.max(...values) - Math.min(...values) > 0.01
}

/**
 * VF24: a Side slope where a depth varies. On the object itself nothing is generated, as the engine
 * needs a flat base; under another area on the page whose Depth varies, the solid is kept and flagged.
 */
export function sideSlopeIssues(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMeasurementMarkup,
  type: Pick<PdfMeasurementType, 'fieldDefaults'> & { folderId?: string },
  depthMm: number | undefined,
  ratio: number | undefined,
): { code: 'side-slope-varying'; message: string }[] {
  if (markup.kind !== 'measure-area') return []
  const area = markup as AreaMarkup
  if (!hasSideSlope(document, area, type)) return []
  if (varyingDepthFieldOf(document, area))
    return [{ code: 'side-slope-varying', message: SIDE_SLOPE_TEXTS.ownDepthVaries }]
  const surface = sideSlopeOfMarkup(document, markup, type, depthMm, ratio)
  if (!surface) return []
  const under = document.records.markups.some((other) => {
    if (other.id === markup.id || other.kind !== 'measure-area') return false
    if (other.pageId !== markup.pageId) return false
    const { geometry } = other as AreaMarkup
    const depth = varyingDepthFieldOf(document, other)
    if (!depth || !depthChanges(geometry, depth)) return false
    const loops = geometry.loops.map((loop) => flattenVertices(loop, true))
    return surface.faces.some((face) => faceOverDrawn(face, loops))
  })
  return under ? [{ code: 'side-slope-varying', message: SIDE_SLOPE_TEXTS.baseDepthVaries }] : []
}
