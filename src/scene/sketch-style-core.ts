import type { RegionPatternParams } from '../model/fill-patterns'
import { fillPatternDrawParams, type FillPatternContext } from './pattern-records'
import { SKETCH_CURVE_CHORD_TOLERANCE_MM } from '../config/editor-policy'
import { chainSegments } from '../geometry/sketch/chains'
import { flattenCurve, type CurveSegment } from '../geometry/sketch/curves'
import { analyzeLoops } from '../geometry/sketch/loops'
import { signedArea, type Point2 } from '../geometry/vec2'
import type { FillPatternRef } from '../model/pattern-refs'
import {
  SKETCH_COLOR_TOKENS,
  type LinePattern,
  type ResolvedLineStyle,
  type SketchColorToken,
  type SketchVertex,
} from '../model/sketch'

/**
 * Pure presentation helpers for sketch chains and loops, free of design records (no value import
 * of detail lines, filled regions or the record table): colours, dash patterns, display
 * flattening, style runs, hatch parameters and render orders. `sketch-style.ts` re-exports them
 * beside the record runs. Line weights are pens (paper mm, constant on screen through
 * `penScreenPx`); pattern spacing is paper mm (× the view's scale in the scene); dash patterns are
 * CSS pixels. None of it participates in geometry tolerances.
 */

/** Maps a saved token to the active palette; #rrggbb passes through; anything else falls back to ink. */
export function resolveSketchColor(
  color: string,
  palette: Readonly<Record<SketchColorToken, string>>,
): string {
  if ((SKETCH_COLOR_TOKENS as readonly string[]).includes(color))
    return palette[color as SketchColorToken]
  return /^#[0-9a-fA-F]{6}$/.test(color) ? color.toLowerCase() : palette.ink
}

/**
 * A screen dash pattern: [on, off, on, off] (a two-value pattern's second pair is zeros), or six
 * values [on, off, on, off, on, off] for `phantom` (a long dash and two short dashes).
 */
export type LineDashes =
  | [number, number, number, number]
  | [number, number, number, number, number, number]

/**
 * Screen-pixel dash pattern (`LineDashes`); null draws solid. Patterns scale gently with the
 * on-screen weight (`penScreenPx`) so heavy lines keep readable gaps; they never scale with zoom.
 */
export function linePatternDashes(pattern: LinePattern, screenWeightPx: number): LineDashes | null {
  const s = Math.max(1, screenWeightPx / 1.5)
  switch (pattern) {
    case 'dashed':
      return [9 * s, 5 * s, 0, 0]
    case 'hidden':
      return [4 * s, 3 * s, 0, 0]
    case 'dotted':
      return [1.5 * s, 3 * s, 0, 0]
    case 'dash-dot':
      return [12 * s, 3.5 * s, 1.5 * s, 3.5 * s]
    case 'phantom':
      return [18 * s, 3.5 * s, 3 * s, 3.5 * s, 3 * s, 3.5 * s]
    default:
      return null
  }
}

export const sameLineStyle = (a: ResolvedLineStyle, b: ResolvedLineStyle) =>
  a.weightMm === b.weightMm && a.color === b.color && a.patternId === b.patternId

/**
 * Display flattening, relative to the chord: a curve is drawn within this fraction of its chord
 * length (and never coarser than `SKETCH_CURVE_CHORD_TOLERANCE_MM`), so a curve of a few paper mm
 * in a symbol or on a sheet stays round as well as a model-scale arc. About 18 pieces per half
 * circle; `SKETCH_CURVE_MAX_PIECES` caps it. Presentation only: geometry uses `flattenChain`.
 */
const DISPLAY_CURVE_RELATIVE_TOLERANCE = 0.002

/**
 * The drawn points of one segment after its start (the end vertex last, exact). A straight segment
 * yields its end only.
 */
export function displayCurvePoints(segment: CurveSegment): Point2[] {
  const end = { x: segment.end.x, y: segment.end.y }
  if (!segment.curve) return [end]
  const chord = Math.hypot(segment.end.x - segment.start.x, segment.end.y - segment.start.y)
  const tolerance = Math.min(
    SKETCH_CURVE_CHORD_TOLERANCE_MM,
    chord * DISPLAY_CURVE_RELATIVE_TOLERANCE,
  )
  if (!(tolerance > 0)) return [end]
  const points = flattenCurve(segment, tolerance).map((p) => ({ x: p.x, y: p.y }))
  points[points.length - 1] = end
  return points
}

/**
 * The drawn polyline of a chain: its first vertex, then `displayCurvePoints` of each segment. A
 * closed chain ends back on its first vertex (`closeRing: true`) or without the closing duplicate.
 */
export function displayChainPoints(
  chain: { readonly vertices: readonly SketchVertex[]; readonly closed: boolean },
  closeRing = chain.closed,
): Point2[] {
  const { vertices, closed } = chain
  if (!vertices.length) return []
  const points: Point2[] = [{ x: vertices[0].x, y: vertices[0].y }]
  for (const segment of chainSegments({ vertices: [...vertices], closed }))
    points.push(...displayCurvePoints(segment))
  if (closed && !closeRing && points.length > 1) points.pop()
  return points
}

/**
 * Filled polygons of loops for drawing (`filledPolygons` with the display flattening): even
 * nesting depths fill, odd ones cut out. Invalid loops yield none.
 */
export function displayFilledPolygons(
  loops: readonly { id: string; vertices: readonly SketchVertex[] }[],
): { shell: Point2[]; holes: Point2[][] }[] {
  const analysis = analyzeLoops(loops.map(({ id, vertices }) => ({ id, vertices: [...vertices] })))
  if (!analysis.valid) return []
  const ring = (vertices: readonly SketchVertex[], counterclockwise: boolean) => {
    const points = displayChainPoints({ vertices, closed: true }, false)
    return signedArea(points) > 0 === counterclockwise ? points : points.reverse()
  }
  return analysis.loops
    .filter((entry) => entry.filled)
    .map((entry) => ({
      shell: ring(entry.loop.vertices, true),
      holes: analysis.loops
        .filter((child) => child.parentLoopId === entry.loop.id && !child.filled)
        .map((child) => ring(child.loop.vertices, false)),
    }))
}

/**
 * One continuous polyline sharing a resolved style; `startIds` are its segments' start vertices.
 * Curved segments are flattened into `points` (`displayCurvePoints`); segment k spans
 * `points[offsets[k]]` to `points[offsets[k + 1]]`, and `segments` keeps each segment with its
 * curve for consumers that draw true curves (the PDF).
 */
export interface StyleRun<S> {
  points: Point2[]
  style: S
  startIds: string[]
  offsets: number[]
  segments: CurveSegment[]
}

/** The points of segment `index` of a run (both ends included). */
export const runSegmentPoints = (run: StyleRun<unknown>, index: number): Point2[] =>
  run.points.slice(run.offsets[index], run.offsets[index + 1] + 1)

/**
 * Groups consecutive segments with an identical style into continuous polylines. A closed chain
 * whose segments all match yields one run returning to its first vertex; otherwise the run that
 * wraps past the last vertex is merged so patterns restart only at style boundaries. Curves stay
 * inside their run, so a line pattern runs on along a curve without restarting.
 */
export function styleRuns<S>(
  vertices: readonly SketchVertex[],
  closed: boolean,
  styleOf: (startVertexId: string) => S,
  same: (a: S, b: S) => boolean,
): StyleRun<S>[] {
  const segments = chainSegments({ vertices: [...vertices], closed })
  const n = segments.length
  if (!n) return []
  const styles = segments.map((segment) => styleOf(segment.startVertexId))
  let first = 0
  if (closed)
    first = Math.max(
      0,
      styles.findIndex((style, i) => !same(style, styles[(i - 1 + n) % n])),
    )
  const runs: StyleRun<S>[] = []
  for (let k = 0; k < n; k += 1) {
    const i = (first + k) % n
    const segment = segments[i]
    const piece: CurveSegment = { start: segment.start, end: segment.end }
    if (segment.curve) piece.curve = segment.curve
    const last = runs[runs.length - 1]
    if (last && same(last.style, styles[i])) {
      last.points.push(...displayCurvePoints(segment))
      last.startIds.push(segment.startVertexId)
      last.offsets.push(last.points.length - 1)
      last.segments.push(piece)
    } else {
      const points = [{ x: segment.start.x, y: segment.start.y }, ...displayCurvePoints(segment)]
      runs.push({
        points,
        style: styles[i],
        startIds: [segment.startVertexId],
        offsets: [0, points.length - 1],
        segments: [piece],
      })
    }
  }
  return runs
}

/**
 * Hatch description and parameters: shared with the PDF app in `model/fill-patterns.ts`;
 * re-exported here for the builder's drawing code.
 */
export type { RegionPatternParams }

/**
 * The description of a single-pattern fill: its `patternId` through the one resolver
 * (`fillPatternDrawParams`; `context` resolves design records and places model patterns).
 */
export const regionPatternParams = (
  fill: { readonly patternId: FillPatternRef },
  context?: FillPatternContext,
): RegionPatternParams => fillPatternDrawParams(fill.patternId, context)

/** `regionPatternParams` of one pattern layer of a two-layer region fill. */
export const fillLayerPatternParams = (
  layer: { readonly patternId: FillPatternRef },
  context?: FillPatternContext,
): RegionPatternParams => fillPatternDrawParams(layer.patternId, context)

/**
 * One drawn layer of a filled region's fill, bottom first: `mask` (opaque paper under a masking
 * region), `background` (its pattern or solid color at the background opacity), `foreground` (its
 * pattern or solid color, opaque). `color` is a saved token or #rrggbb; `opacity` multiplies the
 * pattern's coverage (a too-dense pattern draws as a tint of it).
 */
export interface DrawnFillLayer {
  role: 'mask' | 'background' | 'foreground'
  pattern: RegionPatternParams
  color: string
  opacity: number
}

/** What a fill's layers are drawn from (a filled region's `ResolvedRegionFill`). */
interface DrawnRegionFill {
  readonly foreground: { readonly patternId: FillPatternRef; readonly color: string }
  readonly background: { readonly patternId: FillPatternRef; readonly color: string }
  readonly backgroundOpacity: number
  readonly masking: boolean
}

/**
 * The layers a resolved region fill draws, bottom first: the paper mask of a masking region, then
 * the background, then the foreground. Layers that draw nothing (pattern `none`, zero opacity) are
 * left out. Screen, PNG and PDF read the same list. `records` (the design's pattern library) draws
 * layers' design pattern records.
 */
export function regionFillLayers(
  fill: DrawnRegionFill,
  records?: FillPatternContext,
): DrawnFillLayer[] {
  const layers: DrawnFillLayer[] = []
  if (fill.masking)
    layers.push({ role: 'mask', pattern: { kind: 'solid' }, color: 'paper', opacity: 1 })
  if (fill.background.patternId !== 'none' && fill.backgroundOpacity > 0)
    layers.push({
      role: 'background',
      pattern: fillLayerPatternParams(fill.background, records),
      color: fill.background.color,
      opacity: fill.backgroundOpacity,
    })
  if (fill.foreground.patternId !== 'none')
    layers.push({
      role: 'foreground',
      pattern: fillLayerPatternParams(fill.foreground, records),
      color: fill.foreground.color,
      opacity: 1,
    })
  return layers
}

/**
 * Global render-order band for committed sketch components. Ordinary model linework and
 * labels (≤ 20) draw below; measurement/edit helpers (24+) and dimensions (30+) draw above.
 * Each region occupies one slot (fill, pattern, edges) in ascending draw order.
 *
 * A view's detail components and foreground images take slots of the regions' band in the view's
 * one draw order (RRI1a, `raster-image-layers.ts`); a detail component's text draws at the text
 * notes' order. Detail drawings outside a view's draw order (symbols, family drawings) keep the
 * fixed orders: masks at `detailMask`, above every model line and label and below the view's
 * filled regions (decision 7); regions and lines in the symbol slots from `detailComponent`
 * (`DETAIL_COMPONENT_RENDER_ORDER`, `detail-component-runs.ts`).
 */
export const SKETCH_RENDER_ORDER = Object.freeze({
  detailMask: 20.5,
  regionBase: 21,
  regionSpan: 2.4,
  detailLine: 23.5,
  detailComponent: 23.55,
  highlight: 23.8,
})

/**
 * Render orders of annotations above the sketch band (workaround 21): text notes, and the text of
 * detail components, which draws with the view's text; dimension lines and their dots above both.
 * Computed notes keep their kind's own orders.
 */
export const ANNOTATION_RENDER_ORDER = Object.freeze({
  textNote: 24.5,
  dimension: 30,
})

/**
 * Render orders for the region at `index` of `count` regions sorted by draw order, one per drawn
 * fill layer (`regionFillLayers`) and the edges. Every region sits above model linework, labels
 * and underlays (≤ 20) and below detail lines, symbols, tags, text and dimensions, so a masking
 * region's paper (`mask`) hides the model and the lower regions of its view and nothing drawn as
 * an annotation.
 */
export function regionRenderOrders(index: number, count: number) {
  const slot = SKETCH_RENDER_ORDER.regionSpan / Math.max(1, count)
  const base = SKETCH_RENDER_ORDER.regionBase + index * slot
  return {
    mask: base,
    background: base + slot * 0.15,
    foreground: base + slot * 0.3,
    edges: base + slot * 0.6,
  } satisfies Record<DrawnFillLayer['role'] | 'edges', number>
}

/** Regions in ascending draw order (stable by ID for equal orders). */
export function sortRegions<T extends { readonly id: string; readonly drawOrder: number }>(
  regions: readonly T[],
): T[] {
  return [...regions].sort((a, b) => a.drawOrder - b.drawOrder || (a.id < b.id ? -1 : 1))
}
