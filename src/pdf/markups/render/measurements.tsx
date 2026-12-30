/**
 * Measurement markups as batch primitives (PDF-3 brief, P3-n, column "Drawn like"): each kind
 * written into a `BatchItemWriter` as the builder's `DI` draws its dimensions. Length is `DI`
 * Linear (witness lines, dimension line, end marks, value text); polylength a polyline with the
 * value at its middle segment (a Linear band, its filled band with an optional outline); area a
 * filled region (A5: every loop, filled even-odd, holes hatched) with the value at the largest
 * loop's centroid; perimeter its loops with the value; count a symbol per point with the count
 * beside the first, a sized count each point's footprint outline at the scale under it, filled and
 * stroked, or its symbol where it has no scale or would be smaller than `PDF_SIZED_COUNT.minDrawPx`
 * on screen; angle `DI` Angular; radius and diameter `DI` leaders; arc length `DI` Arc length.
 * Bulges draw as arcs. Values are SDF text from `measureValue` (live, M2), "Not calibrated" where
 * the page or region has no scale.
 *
 * WIRING for `P3-o`: `<MarkupLayer drawMarkup={measurementDrawer(document)} … />`. The drawer
 * falls back to `drawMarkupBatch` for the PDF-2 kinds. `measurementDrawer` returns the same drawer
 * while the document's calibrations and measurement types are unchanged, so the cached batch items
 * of the other revisions are reused; it is a new drawer when either changes (values follow live).
 */
import { isFieldNames } from '../../model/field'
import { PDF_SIZED_COUNT } from '../../../config/pdf-policy'
import { loadFontMetrics, type TextFamily } from '../../../geometry/text-fonts'
import { layoutStackedFraction } from '../../../geometry/dimension-label-layout'
import { add, length as len, type Point2, scale, sub } from '../../../geometry/vec2'
import { MM_PER_POINT } from '../../../units/paper'
import { type PaperBand, paperBand } from '../../measure/band'
import {
  outlineMinExtent,
  outlineRing,
  type PaperCountOutlines,
  paperCountOutlines,
} from '../../measure/count-outlines'
import { isDimensionMeasurementKind } from '../../measure/chain'
import { lengthWitnessStarts } from '../../measure/length-witness'
import { pageGridsVersion } from '../../measure/page-grids'
import {
  fractionsFrom,
  isMeasurementMarkup,
  measureValue,
  type StackedFractions,
} from '../../measure/scale'
import { type PdfDocument, pageRotationOf } from '../../model/document'
import {
  type PdfFillPattern,
  type PdfMarkup,
  type PdfMeasurementMarkup,
  takesFillPattern,
} from '../../model/markup'
import type { PdfCountSymbol, PdfMeasureEndMark } from '../../model/measurement'
import { flattenVertices, signedArea2 } from '../../model/polygon'
import {
  isOuterLoop,
  largestLoopIndex,
  regionFilledParts,
  regionParentIndex,
} from '../../model/region'
import { edgeChainsOf, hasEdgeTags, type PdfEdgeTagMarkup } from '../../model/edge-tags'
import { categoryKey, ZONE_COLORS } from '../../model/zone'
import type { PdfFieldValues } from '../../model/field'
import { edgeSegmentPoints } from '../geometry/edge-hits'
import { markupDashMm } from '../geometry/dash'
import { countItemGroupOf } from '../../model/count-geometry'
import type { BatchItemWriter, BatchPaint, BatchPen } from './batch-model'
import { drawMarkupBatch, type MarkupBatchDrawer } from './markup-batch-drawing'
import { writeFillPattern } from './fill-pattern-batch'
import { ringTriangles } from './ring-triangles'
import {
  endMarkArrowMm,
  endMarkDotRadiusMm,
  endMarkTickMm,
  MEASURE_DRAWING,
} from './measure-drawing'
import { drawZoneBatch } from './zones'
import { resolveZoneLabel } from '../../measure/label'
import {
  plainLabelBackgroundRing,
  plainLabelLook,
  plainMarkupLabelLeader,
  writePlainMarkupLabel,
} from './plain-labels'
import { fieldSplit } from '../../takeoff/field-values'
import { fieldOf } from '../../takeoff/field-list'
import { zoneDrawColor } from '../../takeoff/zones'
import { isTakeoffKind } from '../../model/takeoff'
import type { PdfLabelLeader } from '../../model/label-text'
import {
  LABEL_PLACE,
  type LabelPlace,
  labelDirection,
  labelLeader,
  leaderSegments,
  labelPlaceOf,
  labelPoint,
  labelTextRotation,
  pageLevelRad,
  readableRotation,
  ringCentroid,
  segmentMiddle,
} from '../label-place'

export { ringTriangles }
export { readableRotation, ringCentroid, segmentMiddle }

export { endMarkArrowMm, MEASURE_DRAWING }

// ── Small vector helpers ─────────────────────────────────────────────────────────────────────

const unit = (a: Point2): Point2 => {
  const l = len(a)
  return l > 0 ? { x: a.x / l, y: a.y / l } : { x: 1, y: 0 }
}
/** The left normal of a direction. */
const left = (d: Point2): Point2 => ({ x: -d.y, y: d.x })
const polar = (center: Point2, radius: number, radians: number): Point2 => ({
  x: center.x + radius * Math.cos(radians),
  y: center.y + radius * Math.sin(radians),
})
const DEG = Math.PI / 180

/** Points of an arc from `start` sweeping `sweep` radians (signed), both ends included. */
export function arcPoints(center: Point2, radius: number, start: number, sweep: number): Point2[] {
  const steps = Math.max(
    2,
    Math.ceil((Math.abs(sweep) / (Math.PI / 2)) * MEASURE_DRAWING.arcSegmentsPerQuarter),
  )
  return Array.from({ length: steps + 1 }, (_, i) =>
    polar(center, radius, start + (sweep * i) / steps),
  )
}

// ── What a drawing needs of one measurement ──────────────────────────────────────────────────

/** The resolved look and text of one measurement, independent of how its value was found. */
export interface MeasurementLook {
  /**
   * The lines the label shows (`Wall: 24′-0″`, `Not calibrated`): none for an empty label. A
   * dimension draws `above` of them over its dimension line and the rest below it; the other kinds
   * stack them all at the label's place.
   */
  lines: readonly string[]
  /** How many of `lines` a dimension draws above its dimension line; absent: all. */
  above?: number
  /** The label's fractions drawn stacked (`PdfMeasureText.fractions`); absent: inline. */
  fractions?: StackedFractions
  /** When a moved label draws its leader; absent: `away`. */
  labelLeader?: PdfLabelLeader
  strokeColor: string | null
  fillColor: string | null
  /** Drawn over the fill of an Area and of sized count footprints. */
  fillPattern?: PdfFillPattern
  /** The line's, and what is painted in the line color (end marks, a count's symbols). */
  opacity: number
  /** The fill color's and the fill pattern's. */
  fillOpacity: number
  lineWidthMm: number
  /** Dash of the main lines; witness lines and end marks are solid. */
  dash: readonly number[] | null
  lineEnds: PdfMeasureEndMark
  /**
   * The end marks' size, paper mm, the arrow's length (ES6; tick and dot in proportion); absent or
   * null: Auto, sized by `textHeightMm` (`endMarkArrowMm`).
   */
  endMarkSizeMm?: number | null
  textHeightMm: number
  textColor: string
  /** The label's face; absent: regular, upright. */
  textBold?: boolean
  textItalic?: boolean
  /** The label's typeface (schema 56); absent: Inter. */
  textFamily?: TextFamily
  /** A box of this color behind each block of the label (schema 56); absent: none. */
  textBackground?: string
  /** The clockwise rotation its page is shown at, which Auto reads against (LB28); absent: 0. */
  pageRotationDeg?: number
  /** The label's own turn (`labelRotationDeg`, LB28); absent: Auto. */
  labelRotationDeg?: number
  countSymbol: PdfCountSymbol
  countSizeMm: number
  /** A Linear band's paper geometry; absent or null: the path draws as a line. */
  band?: PaperBand | null
  /** A sized count's outlines; absent or null: every point its symbol. */
  countOutlines?: PaperCountOutlines | null
  /** Outlines whose smaller extent is under this, paper mm, draw as the symbol; default 0. */
  minFootprintMm?: number
  /**
   * View › Show edge tags: each tagged edge's stripes, one per tag in its value's color; absent:
   * none drawn.
   */
  edgeStripes?: EdgeStripeLook
}

/** How tagged edges draw their stripes (`edgeTagStripes`). */
export interface EdgeStripeLook {
  /** The colors of an edge's tags (its tags fields' values), in field then choice order. */
  colors(values: PdfFieldValues): string[]
  /** One stripe's width, paper mm. */
  widthMm: number
  opacity: number
}

/** The stripes of tagged edges (ET9): width against the label's text height and the line width. */
export const EDGE_TAG_STRIPES = Object.freeze({
  /** A stripe's width as a fraction of the value text's height. */
  textFraction: 0.3,
  /** At least this many line widths. */
  lineWidths: 2,
  opacity: 0.85,
})

/**
 * The swatch of choice `name` of field `fieldId` (as a category value's): its own color, else the
 * zone palette by its place in the field's choices; the first palette color for a name the field
 * lacks.
 */
export function fieldChoiceColor(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
  name: string,
): string {
  const choices = fieldOf(document, fieldId)?.choices ?? []
  const index = choices.findIndex((choice) => categoryKey(choice.name) === categoryKey(name))
  if (index < 0) return ZONE_COLORS[0]
  return choices[index].color ?? ZONE_COLORS[index % ZONE_COLORS.length]
}

/**
 * The colors of an edge's tags (the values of its fields that apply to edges in tags mode) in the
 * list's field order, each choice in its field's choice order.
 */
export function edgeTagColors(document: PdfDocument, values: PdfFieldValues): string[] {
  return [...(document.records.fields ?? [])]
    .filter(
      (field) =>
        field.kind === 'choice' &&
        field.several === 'tags' &&
        (field.appliesTo === 'edges' || field.appliesTo === 'both'),
    )
    .sort((a, b) => a.order - b.order)
    .flatMap((field) => {
      const held = values[field.id]
      const names = isFieldNames(held) ? held : typeof held === 'string' ? [held] : []
      if (!names.length) return []
      const keys = new Set(names.map(categoryKey))
      return (field.choices ?? []).flatMap((choice, index) =>
        keys.has(categoryKey(choice.name))
          ? [choice.color ?? ZONE_COLORS[index % ZONE_COLORS.length]]
          : [],
      )
    })
}

/**
 * The stripes of `markup`'s tagged edges (ET9), page mm: per edge, a band per tag along it, the
 * first on the edge and the next stacked further in. An area's or perimeter's band lies inside
 * the filled region (an outer loop's inside, a hole's outside); a Linear's on the left of its path.
 * Arcs are followed by their chords; corners are not mitred.
 */
export function edgeTagStripes(
  markup: PdfEdgeTagMarkup,
  look: Pick<EdgeStripeLook, 'colors' | 'widthMm'>,
): { color: string; rings: Point2[][] }[] {
  const byColor = new Map<string, Point2[][]>()
  const loops = markup.kind === 'measure-polylength' ? null : markup.geometry.loops
  edgeChainsOf(markup).forEach((chain, loop) => {
    const { vertices, closed } = chain
    if (!vertices.some((vertex) => vertex.fields)) return
    // The filled side: left of a counterclockwise outer loop or a clockwise hole.
    const side = loops
      ? signedArea2(flattenVertices(vertices, true)) > 0 === isOuterLoop(loops, loop)
        ? 1
        : -1
      : 1
    const count = closed ? vertices.length : vertices.length - 1
    for (let index = 0; index < count; index++) {
      const values = vertices[index].fields
      if (!values) continue
      const colors = look.colors(values)
      if (!colors.length) continue
      const points = edgeSegmentPoints(vertices[index], vertices[(index + 1) % vertices.length])
      colors.forEach((color, k) => {
        const rings = byColor.get(color) ?? []
        for (let i = 0; i + 1 < points.length; i++) {
          const p = points[i]
          const q = points[i + 1]
          const d = sub(q, p)
          if (!(len(d) > 0)) continue
          const n = scale(left(unit(d)), side * look.widthMm)
          const near = scale(n, k)
          const far = scale(n, k + 1)
          rings.push([add(p, near), add(q, near), add(q, far), add(p, far)])
        }
        byColor.set(color, rings)
      })
    }
  })
  return [...byColor].map(([color, rings]) => ({ color, rings }))
}

function writeEdgeStripes(
  markup: PdfEdgeTagMarkup,
  look: MeasurementLook,
  out: BatchItemWriter,
): void {
  const stripes = look.edgeStripes
  if (!stripes) return
  for (const { color, rings } of edgeTagStripes(markup, stripes))
    out.fill(rings, { color, opacity: stripes.opacity })
}

/** Color by's color of a takeoff object without a value in the set (TK10, TK17). */
export const COLOR_BY_NO_VALUE = '#868e96'

/**
 * A takeoff object's value of choice field `fieldId` that colors or hatches it: the largest part's
 * when zones split it (`fieldSplit`); null for "(No value)", a field that does not reach its family
 * (U5) and a field that is not a choice. Several values (F11) read as the first.
 */
export function choiceOfLargestPart(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
  fieldId: string,
): string | null {
  if (fieldOf(document, fieldId)?.kind !== 'choice') return null
  const parts = fieldSplit(document, markup, [fieldId])
  let best: (typeof parts)[number] | undefined
  for (const part of parts) if (!best || part.share > best.share) best = part
  const resolved = best?.values[fieldId]
  if (!resolved || resolved.notUsed) return null
  const value = resolved.value
  const name = Array.isArray(value) ? value[0] : value
  return typeof name === 'string' && name ? name : null
}

/**
 * A takeoff object's color by choice field `fieldId` (Color by any choice field): the swatch of its
 * value (the largest part's when it lies in several zones), else `COLOR_BY_NO_VALUE`; null for
 * other measurements.
 */
export function colorByColor(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
  fieldId: string,
): string | null {
  if (!isTakeoffKind(markup.kind)) return null
  const name = choiceOfLargestPart(document, markup, fieldId)
  return name ? fieldChoiceColor(document, fieldId, name) : COLOR_BY_NO_VALUE
}

/**
 * A takeoff object's hatch by choice field `fieldId` (View › Pattern by): the pattern of its choice
 * (the largest part's when it lies in several zones), when its kind takes a pattern and the choice
 * has one; null otherwise (no value, a choice without a pattern, a kind without a fill pattern): it
 * keeps its own.
 */
export function patternByPattern(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
  fieldId: string,
): PdfFillPattern | null {
  if (!isTakeoffKind(markup.kind) || !takesFillPattern(markup.kind)) return null
  const name = choiceOfLargestPart(document, markup, fieldId)
  if (!name) return null
  const choice = fieldOf(document, fieldId)?.choices?.find(
    (entry) => categoryKey(entry.name) === categoryKey(name),
  )
  return choice?.fillPattern ?? null
}

/** How a drawer draws measurements (per tab, not saved). */
export interface MeasurementDrawOptions {
  /** View › Hide measurement values: no value text is drawn. */
  hideValues?: boolean
  /**
   * View › Color by: a choice field's id; takeoff objects draw in their value's swatch
   * (`COLOR_BY_NO_VALUE` without one). Absent: by condition, as saved.
   */
  colorBy?: string
  /**
   * View › Pattern by: a choice field's id; takeoff objects that take a pattern draw their value's
   * hatch (`patternByPattern`) over their fill instead of their own; one without a value (or whose
   * value has none) keeps its own. Independent of `colorBy`.
   */
  patternBy?: string
  /**
   * Sized count footprints smaller than this, paper mm, draw as their symbol (`footprintMinPaperMm`
   * of the camera's zoom); absent: every footprint as its outline.
   */
  minFootprintMm?: number
  /** View › Show edge tags, or an edge-taggable markup selected. */
  showEdgeTags?: boolean
  /**
   * Keeps `measurementDrawer`'s entry apart where two views of one document id draw side by side (a
   * Sheets tab's scroll and one neighbour's sheet), so they do not replace each other's drawer at
   * each render. Changes nothing drawn.
   */
  scope?: string
}

/** The look of `markup` in `document`: its type chain and `measureValue`'s drawn label. */
export function measurementLook(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
  options: MeasurementDrawOptions = {},
): MeasurementLook {
  const value = measureValue(document, markup)
  const { style, lineEnds, textSizePt, textColor, textBold, textItalic, countSymbol, countSizeMm } =
    value.settings
  const swatch = options.colorBy ? colorByColor(document, markup, options.colorBy) : null
  const strokeColor = swatch ?? style.strokeColor
  const fillColor = swatch && style.fillColor !== null ? swatch : style.fillColor
  const { textFamily, textBackground, textFollowsLine } = value.settings
  const fillPattern =
    (options.patternBy ? patternByPattern(document, markup, options.patternBy) : null) ??
    style.fillPattern
  return {
    lines: options.hideValues ? [] : value.text.lines,
    above: value.text.above,
    ...(!options.hideValues && value.text.fractions ? { fractions: value.text.fractions } : {}),
    labelLeader: markup.labelLeader ?? value.settings.labelLeader,
    band: markup.kind === 'measure-polylength' ? paperBand(document, markup) : null,
    strokeColor,
    fillColor,
    ...(fillPattern ? { fillPattern } : {}),
    opacity: style.opacity,
    fillOpacity: style.fillOpacity,
    lineWidthMm: style.lineWidthMm,
    dash: markupDashMm(style.linePattern, style.lineWidthMm),
    lineEnds,
    ...(value.settings.endMarkSizeMm !== null
      ? { endMarkSizeMm: value.settings.endMarkSizeMm }
      : {}),
    textHeightMm: textSizePt * MM_PER_POINT,
    // Follow line (schema 56): the line as drawn, a Color by swatch included.
    textColor: textFollowsLine ? (strokeColor ?? fillColor ?? textColor) : textColor,
    textBold,
    textItalic,
    ...(textFamily !== 'inter' ? { textFamily } : {}),
    ...(textBackground ? { textBackground } : {}),
    pageRotationDeg: value.pageRotationDeg,
    ...(markup.labelRotationDeg !== undefined ? { labelRotationDeg: markup.labelRotationDeg } : {}),
    countSymbol,
    countSizeMm,
    countOutlines:
      markup.kind === 'measure-count' ? paperCountOutlines(document, markup, countSizeMm) : null,
    ...(options.minFootprintMm ? { minFootprintMm: options.minFootprintMm } : {}),
    ...(options.showEdgeTags && hasEdgeTags(markup)
      ? {
          edgeStripes: {
            colors: (values: PdfFieldValues) => edgeTagColors(document, values),
            widthMm: Math.max(
              textSizePt * MM_PER_POINT * EDGE_TAG_STRIPES.textFraction,
              style.lineWidthMm * EDGE_TAG_STRIPES.lineWidths,
            ),
            opacity: EDGE_TAG_STRIPES.opacity,
          },
        }
      : {}),
  }
}

interface Pens {
  main: BatchPen | null
  solid: BatchPen | null
  paint: BatchPaint | null
}

const pensOf = (look: MeasurementLook): Pens => {
  const solid = look.strokeColor
    ? { widthMm: look.lineWidthMm, color: look.strokeColor, opacity: look.opacity }
    : null
  return {
    solid,
    main: solid && { ...solid, dash: look.dash },
    paint: look.strokeColor ? { color: look.strokeColor, opacity: look.opacity } : null,
  }
}

/** Where a value text stands: its point, the direction it runs along and its anchor. */
interface TextSpot {
  at: Point2
  directionRad: number
  anchor?: 'bottom' | 'middle' | 'top'
  align?: 'center' | 'left'
}

/**
 * The laid-out `lines` at `spot`: their layout (with `fractions`, in `lines`, stacked), the point
 * they are written at and their rotation.
 */
function placeText(
  look: MeasurementLook,
  spot: TextSpot,
  lines: readonly string[],
  fractions: StackedFractions | null,
) {
  const rotationRad = labelTextRotation(
    spot.directionRad,
    look.pageRotationDeg,
    look.labelRotationDeg,
  )
  const anchor = spot.anchor ?? 'bottom'
  const gap =
    anchor === 'middle'
      ? 0
      : (anchor === 'bottom' ? 1 : -1) * MEASURE_DRAWING.gap * look.textHeightMm
  const up = { x: -Math.sin(rotationRad), y: Math.cos(rotationRad) }
  const layout = layoutStackedFraction(
    {
      text: lines.join('\n'),
      heightMm: look.textHeightMm,
      weight: look.textBold ? 'bold' : 'regular',
      italic: !!look.textItalic,
      align: spot.align ?? 'center',
      anchor,
      ...(look.textFamily ? { family: look.textFamily } : {}),
    },
    fractions?.spans ?? [],
    fractions?.format ?? 'inline',
  )
  // Laid out in Inter while the family loads: the drawer draws it again once it has.
  if (layout.pendingFamily) loadFontMetrics(layout.pendingFamily).catch(() => {})
  return { layout, at: add(spot.at, scale(up, gap)), rotationRad }
}

type PlacedText = ReturnType<typeof placeText>

/**
 * The blocks a label is drawn in at `spot`: with `split` (a dimension) the lines up to `look.above`
 * on the spot's side of the dimension line and the rest on the other side; otherwise every line
 * stacked in one block. Empty for an empty label.
 */
function labelBlocks(look: MeasurementLook, spot: TextSpot, split: boolean): PlacedText[] {
  const lines = look.lines
  if (!lines.length) return []
  const above = split ? Math.min(lines.length, look.above ?? lines.length) : lines.length
  const blocks = [placeText(look, spot, lines.slice(0, above), fractionsFrom(look.fractions, 0))]
  if (above < lines.length) {
    const flipped = (spot.anchor ?? 'bottom') === 'top' ? 'bottom' : 'top'
    blocks.push(
      placeText(
        look,
        { ...spot, anchor: flipped },
        lines.slice(above),
        fractionsFrom(look.fractions, above),
      ),
    )
  }
  return blocks
}

/**
 * An end mark at `tip` of a line arriving along `direction` (unit, pointing at the tip from the
 * line's inside): the builder's dimension terminators (tick: a 45° slash through the tip; arrow:
 * a filled narrow arrowhead; dot: a filled dot; none).
 */
export function writeEndMark(
  out: BatchItemWriter,
  look: MeasurementLook,
  pens: Pens,
  tip: Point2,
  direction: Point2,
): void {
  const d = unit(direction)
  const n = left(d)
  switch (look.lineEnds) {
    case 'none':
      return
    case 'tick': {
      if (!pens.solid) return
      const half = endMarkTickMm(look) / 2
      const slash = scale(unit(add(d, n)), half)
      out.segments([sub(tip, slash), add(tip, slash)], pens.solid)
      return
    }
    case 'arrow': {
      if (!pens.paint) return
      const length = endMarkArrowMm(look)
      const spread = length * Math.tan(MEASURE_DRAWING.arrowHalfAngleRad)
      const base = sub(tip, scale(d, length))
      out.fill([[tip, add(base, scale(n, spread)), sub(base, scale(n, spread))]], pens.paint)
      return
    }
    case 'dot': {
      if (!pens.paint) return
      out.fill([arcPoints(tip, endMarkDotRadiusMm(look), 0, 2 * Math.PI).slice(0, -1)], pens.paint)
      return
    }
  }
}

/** A line with its halo path. */
function writeLine(
  out: BatchItemWriter,
  look: MeasurementLook,
  points: readonly Point2[],
  closed: boolean,
  pen: BatchPen | null,
): void {
  if (pen) out.line(points, closed, pen)
  out.outline(points, closed, look.lineWidthMm)
}

// ── The kinds ────────────────────────────────────────────────────────────────────────────────

/**
 * A witness (extension) line from near `from` along `normal` to past the point `distance` away; a
 * negative `distance` runs against `normal`.
 */
function writeWitness(
  out: BatchItemWriter,
  look: MeasurementLook,
  pens: Pens,
  from: Point2,
  normal: Point2,
  distance: number,
): void {
  const h = look.textHeightMm
  const gap = MEASURE_DRAWING.referenceGap * h
  const sign = Math.sign(distance)
  if (!sign || Math.abs(distance) <= gap || !pens.solid) return
  const start = add(from, scale(normal, sign * gap))
  const end = add(from, scale(normal, distance + sign * MEASURE_DRAWING.extensionOverrun * h))
  out.segments([start, end], pens.solid)
}

function drawLength(
  markup: Extract<PdfMeasurementMarkup, { kind: 'measure-length' }>,
  look: MeasurementLook,
  out: BatchItemWriter,
): void {
  const pens = pensOf(look)
  const { a, b, offsetMm, witnessAMm = 0, witnessBMm = 0 } = markup.geometry
  const d = unit(sub(b, a))
  const n = left(d)
  const a1 = add(a, scale(n, offsetMm))
  const b1 = add(b, scale(n, offsetMm))
  const starts = lengthWitnessStarts(markup.geometry)
  writeWitness(out, look, pens, starts.a, n, offsetMm - witnessAMm)
  writeWitness(out, look, pens, starts.b, n, offsetMm - witnessBMm)
  writeLine(out, look, [a1, b1], false, pens.main)
  writeEndMark(out, look, pens, a1, scale(d, -1))
  writeEndMark(out, look, pens, b1, d)
  writeLabel(out, look, markup)
}

function drawPolylength(
  markup: Extract<PdfMeasurementMarkup, { kind: 'measure-polylength' }>,
  look: MeasurementLook,
  out: BatchItemWriter,
): void {
  const pens = pensOf(look)
  const vertices = markup.geometry.points
  const band = look.band
  if (band) {
    // A band: its fill at its own opacity, the line as its border. No fill: the border.
    if (look.fillColor) out.fill(band.pieces, { color: look.fillColor, opacity: look.fillOpacity })
    if (pens.main && look.lineWidthMm > 0) out.line(band.outline, true, pens.main)
    out.outline(band.outline, true, look.lineWidthMm)
  } else writeLine(out, look, flattenVertices(vertices, false), false, pens.main)
  writeEdgeStripes(markup, look, out)
  writeLabel(out, look, markup)
}

/** 45° hatch segments clipped to `ring` (pairs), every `spacing` mm. */
export const hatchSegments = (ring: readonly Point2[], spacing: number): Point2[] =>
  hatchRingsSegments([ring], spacing)

/** 45° hatch segments inside `rings` by the even-odd rule (pairs), every `spacing` mm. */
export function hatchRingsSegments(
  rings: readonly (readonly Point2[])[],
  spacing: number,
): Point2[] {
  const used = rings.filter((ring) => ring.length >= 3)
  if (!used.length || !(spacing > 0)) return []
  // Lines p · m = c with m the hatch normal, run along d.
  const d = { x: Math.SQRT1_2, y: Math.SQRT1_2 }
  const m = { x: -Math.SQRT1_2, y: Math.SQRT1_2 }
  const dot = (p: Point2, v: Point2) => p.x * v.x + p.y * v.y
  const css = used.map((ring) => ring.map((p) => dot(p, m)))
  const min = Math.min(...css.flat())
  const max = Math.max(...css.flat())
  const out: Point2[] = []
  for (let c = Math.ceil(min / spacing) * spacing; c < max; c += spacing) {
    const hits: number[] = []
    used.forEach((ring, r) => {
      const cs = css[r]
      for (let i = 0; i < ring.length; i++) {
        const c0 = cs[i]
        const c1 = cs[(i + 1) % ring.length]
        if (c0 === c1 || c < Math.min(c0, c1) || c >= Math.max(c0, c1)) continue
        const t = (c - c0) / (c1 - c0)
        const p = ring[i]
        const q = ring[(i + 1) % ring.length]
        hits.push(dot({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }, d))
      }
    })
    hits.sort((x, y) => x - y)
    for (let i = 0; i + 1 < hits.length; i += 2)
      out.push(add(scale(d, hits[i]), scale(m, c)), add(scale(d, hits[i + 1]), scale(m, c)))
  }
  return out
}

function drawLoop(
  markup: Extract<PdfMeasurementMarkup, { kind: 'measure-area' | 'measure-perimeter' }>,
  look: MeasurementLook,
  out: BatchItemWriter,
): void {
  const pens = pensOf(look)
  const loops = markup.geometry.loops
  const rings = loops.map((loop) => flattenVertices(loop, true))
  // A5: each filled part (an outer loop with the holes directly inside it) filled; holes hatched
  // (an island inside a hole is a filled part of its own, so the hatch leaves it out).
  const parts = regionFilledParts(loops)
  const triangles = () =>
    parts.flatMap((part) =>
      ringTriangles(
        rings[part.outer],
        part.holes.map((hole) => rings[hole]),
      ),
    )
  if (markup.kind === 'measure-area' && look.fillColor)
    out.fill(triangles(), { color: look.fillColor, opacity: look.fillOpacity })
  // The Area's fill pattern over its fill, clipped to every loop (holes stay open).
  if (markup.kind === 'measure-area' && look.fillPattern)
    writeFillPattern(out, rings, look.fillPattern, look.fillOpacity, { tintRings: triangles() })
  rings.forEach((ring) => writeLine(out, look, ring, true, pens.main))
  if (markup.kind === 'measure-area' && pens.solid)
    for (const part of parts)
      for (const hole of part.holes) {
        const islands = parts.filter((island) => regionParentIndex(loops, island.outer) === hole)
        out.segments(
          hatchRingsSegments(
            [rings[hole], ...islands.map((island) => rings[island.outer])],
            MEASURE_DRAWING.hatchSpacingMm,
          ),
          { ...pens.solid, widthMm: look.lineWidthMm / 2 },
        )
      }
  writeEdgeStripes(markup, look, out)
  writeLabel(out, look, markup)
}

/** The outline of a count symbol at `p` of overall `size`; `filled` shapes are filled. */
export function countSymbolShape(
  symbol: PdfCountSymbol,
  p: Point2,
  size: number,
): { rings: Point2[][]; strokes: Point2[][]; filled: boolean } {
  const r = size / 2
  const at = (x: number, y: number): Point2 => ({ x: p.x + x * r, y: p.y + y * r })
  switch (symbol) {
    case 'circle':
      return { rings: [arcPoints(p, r, 0, 2 * Math.PI).slice(0, -1)], strokes: [], filled: true }
    case 'square':
      return { rings: [[at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)]], strokes: [], filled: true }
    case 'triangle':
      return {
        rings: [[at(0, 1), at(-Math.sqrt(3) / 2, -0.5), at(Math.sqrt(3) / 2, -0.5)]],
        strokes: [],
        filled: true,
      }
    case 'diamond':
      return { rings: [[at(0, 1), at(-1, 0), at(0, -1), at(1, 0)]], strokes: [], filled: true }
    case 'check':
      return { rings: [], strokes: [[at(-0.8, 0), at(-0.25, -0.6), at(0.8, 0.7)]], filled: false }
    case 'cross':
      return {
        rings: [],
        strokes: [
          [at(-0.75, -0.75), at(0.75, 0.75)],
          [at(-0.75, 0.75), at(0.75, -0.75)],
        ],
        filled: false,
      }
  }
}

/**
 * The ring a sized count's point draws as (page mm), or null where it draws its symbol: no scale
 * under the point, or smaller on screen than `look.minFootprintMm`.
 */
export function drawnFootprintRing(look: MeasurementLook, index: number): Point2[] | null {
  const outline = look.countOutlines?.outlines[index]
  if (!outline || outlineMinExtent(outline) < (look.minFootprintMm ?? 0)) return null
  if (outline.kind === 'polygon') return outlineRing(outline)
  return arcPoints(outline.center, outline.radiusMm, 0, 2 * Math.PI).slice(0, -1)
}

/**
 * The disc marking an item with values of its own, at the upper right inside what the item draws:
 * its footprint's `ring`, else its symbol at `point`, so it stays through the zoomed-out fallback
 * to the symbol. On screen only: exports write `/Contents`.
 */
export function countItemMarkerDisc(
  look: Pick<MeasurementLook, 'countSizeMm'>,
  point: Point2,
  ring: readonly Point2[] | null,
): { center: Point2; radiusMm: number } {
  const half = look.countSizeMm / 2
  const right = ring ? Math.max(...ring.map((p) => p.x)) : point.x + half
  const top = ring ? Math.max(...ring.map((p) => p.y)) : point.y + half
  const extent = ring ? Math.min(right - Math.min(...ring.map((p) => p.x)), 2 * half) : 2 * half
  const radiusMm = Math.min(look.countSizeMm * MEASURE_DRAWING.countItemMarker, extent / 4)
  return { center: { x: right - radiusMm, y: top - radiusMm }, radiusMm }
}

/** Writes an item marker's disc: `paint` over a light rim (a count's item, a Linear's segment). */
export function writeCountItemMarker(
  out: BatchItemWriter,
  { center, radiusMm }: { center: Point2; radiusMm: number },
  paint: BatchPaint,
): void {
  const disc = (radius: number) => arcPoints(center, radius, 0, 2 * Math.PI).slice(0, -1)
  const rim = radiusMm * (1 + MEASURE_DRAWING.countItemMarkerRim)
  out.fill([disc(rim)], { color: '#ffffff', opacity: paint.opacity })
  out.fill([disc(radiusMm)], paint)
}

function drawCount(
  markup: Extract<PdfMeasurementMarkup, { kind: 'measure-count' }>,
  look: MeasurementLook,
  out: BatchItemWriter,
): void {
  const size = look.countSizeMm
  const color = look.strokeColor ?? look.textColor
  const paint = { color, opacity: look.opacity }
  const pen = { widthMm: size * MEASURE_DRAWING.countStroke, color, opacity: look.opacity }
  const pens = pensOf(look)
  // A footprint is filled with the fill color, else the line color faintly.
  const footprintPaint = look.fillColor
    ? { color: look.fillColor, opacity: look.fillOpacity }
    : { color, opacity: look.opacity * PDF_SIZED_COUNT.outlineFillShare }
  markup.geometry.points.forEach((point, index) => {
    const ring = drawnFootprintRing(look, index)
    const marker = countItemGroupOf(markup.geometry, index)
      ? countItemMarkerDisc(look, point, ring)
      : null
    if (ring) {
      out.fill([ring], footprintPaint)
      writeFillPattern(out, [ring], look.fillPattern, look.fillOpacity)
      writeLine(out, look, ring, true, pens.main)
      if (marker) writeCountItemMarker(out, marker, paint)
      return
    }
    const shape = countSymbolShape(look.countSymbol, point, size)
    if (shape.rings.length) out.fill(shape.rings, paint)
    for (const stroke of shape.strokes) out.line(stroke, false, pen)
    for (const ring of shape.rings) out.outline(ring, true, look.lineWidthMm)
    for (const stroke of shape.strokes) out.outline(stroke, false, pen.widthMm)
    if (marker) writeCountItemMarker(out, marker, paint)
  })
  writeLabel(out, look, markup)
}

/** How far right of a Count's first point its drawing reaches (the label goes beyond it). */
function countFirstReach(
  markup: Extract<PdfMeasurementMarkup, { kind: 'measure-count' }>,
  look: MeasurementLook,
): number {
  const first = markup.geometry.points[0]
  const ring = first ? drawnFootprintRing(look, 0) : null
  return ring ? Math.max(0, ...ring.map((p) => p.x - first.x)) : look.countSizeMm / 2
}

/** The signed sweep from ray `a` to ray `b` around `vertex` the short way, radians. */
const shortSweep = (vertex: Point2, a: Point2, b: Point2) => {
  const ta = Math.atan2(a.y - vertex.y, a.x - vertex.x)
  const tb = Math.atan2(b.y - vertex.y, b.x - vertex.x)
  return { start: ta, sweep: Math.atan2(Math.sin(tb - ta), Math.cos(tb - ta)) }
}

/**
 * The dimension arc of an angle or arc length with witness lines from `references` (distance of
 * the measured thing along each end's radial direction) and end marks tangent at its ends.
 */
function writeDimensionArc(
  out: BatchItemWriter,
  look: MeasurementLook,
  pens: Pens,
  center: Point2,
  radius: number,
  start: number,
  sweep: number,
  references: readonly [number, number],
): void {
  if (!(radius > 0) || !sweep) return
  const ends = [start, start + sweep]
  ends.forEach((t, i) => {
    const radial = { x: Math.cos(t), y: Math.sin(t) }
    writeWitness(
      out,
      look,
      pens,
      add(center, scale(radial, references[i])),
      radial,
      radius - references[i],
    )
  })
  writeLine(out, look, arcPoints(center, radius, start, sweep), false, pens.main)
  const turn = Math.sign(sweep)
  // Tangents pointing out of the arc at each end.
  const tangent = (t: number, outward: number) =>
    scale(left({ x: Math.cos(t), y: Math.sin(t) }), outward)
  writeEndMark(out, look, pens, polar(center, radius, ends[0]), tangent(ends[0], -turn))
  writeEndMark(out, look, pens, polar(center, radius, ends[1]), tangent(ends[1], turn))
}

/** The value text of a dimension arc: outside the arc (away from the center), along its tangent. */
function arcTextSpot(
  center: Point2,
  radius: number,
  start: number,
  sweep: number,
  look: Pick<MeasurementLook, 'pageRotationDeg' | 'labelRotationDeg'>,
): TextSpot & { anchor: 'bottom' | 'top' } {
  const middle = start + sweep / 2
  const tangentRad = middle + Math.PI / 2
  const rotation = labelTextRotation(tangentRad, look.pageRotationDeg, look.labelRotationDeg)
  const up = { x: -Math.sin(rotation), y: Math.cos(rotation) }
  const outward = up.x * Math.cos(middle) + up.y * Math.sin(middle) >= 0
  return {
    at: polar(center, radius, middle),
    directionRad: tangentRad,
    anchor: outward ? 'bottom' : 'top',
  }
}

function drawAngle(
  markup: Extract<PdfMeasurementMarkup, { kind: 'measure-angle' }>,
  look: MeasurementLook,
  out: BatchItemWriter,
): void {
  const { vertex, a, b, radiusMm } = markup.geometry
  const { start, sweep } = shortSweep(vertex, a, b)
  writeDimensionArc(out, look, pensOf(look), vertex, radiusMm, start, sweep, [
    len(sub(a, vertex)),
    len(sub(b, vertex)),
  ])
  writeLabel(out, look, markup)
}

function drawRadius(
  markup: Extract<PdfMeasurementMarkup, { kind: 'measure-radius' | 'measure-diameter' }>,
  look: MeasurementLook,
  out: BatchItemWriter,
): void {
  const pens = pensOf(look)
  const { center, radiusMm, angleDeg } = markup.geometry
  const t = angleDeg * DEG
  const d = { x: Math.cos(t), y: Math.sin(t) }
  const tip = polar(center, radiusMm, t)
  const from = markup.kind === 'measure-diameter' ? polar(center, radiusMm, t + Math.PI) : center
  writeLine(out, look, [from, tip], false, pens.main)
  writeEndMark(out, look, pens, tip, d)
  if (markup.kind === 'measure-diameter') writeEndMark(out, look, pens, from, scale(d, -1))
  else if (pens.solid) {
    // A small center cross, as the builder's radius dimension marks its center.
    const c = endMarkTickMm(look) * 0.5
    out.segments(
      [
        add(center, { x: -c, y: 0 }),
        add(center, { x: c, y: 0 }),
        add(center, { x: 0, y: -c }),
        add(center, { x: 0, y: c }),
      ],
      pens.solid,
    )
  }
  writeLabel(out, look, markup)
}

function drawArcLength(
  markup: Extract<PdfMeasurementMarkup, { kind: 'measure-arc-length' }>,
  look: MeasurementLook,
  out: BatchItemWriter,
): void {
  const { center, radiusMm, startDeg, sweepDeg, offsetMm } = markup.geometry
  writeDimensionArc(
    out,
    look,
    pensOf(look),
    center,
    radiusMm + offsetMm,
    startDeg * DEG,
    sweepDeg * DEG,
    [radiusMm, radiusMm],
  )
  writeLabel(out, look, markup)
}

/** Writes one measurement with a resolved look (pure: no document). */
export function drawMeasurementBatch(
  markup: PdfMeasurementMarkup,
  look: MeasurementLook,
  out: BatchItemWriter,
): void {
  switch (markup.kind) {
    case 'measure-length':
      drawLength(markup, look, out)
      return
    case 'measure-polylength':
      drawPolylength(markup, look, out)
      return
    case 'measure-area':
    case 'measure-perimeter':
      drawLoop(markup, look, out)
      return
    case 'measure-count':
      drawCount(markup, look, out)
      return
    case 'measure-angle':
      drawAngle(markup, look, out)
      return
    case 'measure-radius':
    case 'measure-diameter':
      drawRadius(markup, look, out)
      return
    case 'measure-arc-length':
      drawArcLength(markup, look, out)
      return
  }
}

/** The label's default spot of a measurement, as its drawing writes it; null where none is written. */
function labelHomeSpot(markup: PdfMeasurementMarkup, look: MeasurementLook): TextSpot | null {
  const level = pageLevelRad(look.pageRotationDeg)
  switch (markup.kind) {
    case 'measure-length': {
      const { a, b, offsetMm } = markup.geometry
      const d = unit(sub(b, a))
      const n = scale(left(d), offsetMm)
      return { at: scale(add(add(a, n), add(b, n)), 0.5), directionRad: Math.atan2(d.y, d.x) }
    }
    case 'measure-angle': {
      const { vertex, a, b, radiusMm } = markup.geometry
      const { start, sweep } = shortSweep(vertex, a, b)
      return radiusMm > 0 && sweep ? arcTextSpot(vertex, radiusMm, start, sweep, look) : null
    }
    case 'measure-radius':
    case 'measure-diameter': {
      const { center, radiusMm, angleDeg } = markup.geometry
      const t = angleDeg * DEG
      const tip = polar(center, radiusMm, t)
      const from =
        markup.kind === 'measure-diameter' ? polar(center, radiusMm, t + Math.PI) : center
      return { at: scale(add(from, tip), 0.5), directionRad: t }
    }
    case 'measure-arc-length': {
      const { center, radiusMm, startDeg, sweepDeg, offsetMm } = markup.geometry
      const radius = radiusMm + offsetMm
      return radius > 0 && sweepDeg
        ? arcTextSpot(center, radius, startDeg * DEG, sweepDeg * DEG, look)
        : null
    }
    case 'measure-polylength': {
      const vertices = markup.geometry.points
      if (vertices.length < 2) return null
      const middle = Math.floor((vertices.length - 2) / 2)
      return segmentMiddle(vertices[middle], vertices[middle + 1])
    }
    case 'measure-area':
    case 'measure-perimeter': {
      const loops = markup.geometry.loops
      if (!loops.length) return null
      const ring = flattenVertices(loops[largestLoopIndex(loops)], true)
      return { at: ringCentroid(ring), directionRad: level, anchor: 'middle' }
    }
    case 'measure-count': {
      const first = markup.geometry.points[0]
      if (!first) return null
      const reach = countFirstReach(markup, look) + MEASURE_DRAWING.gap * look.textHeightMm
      return {
        at: polar(first, reach, level),
        directionRad: level,
        anchor: 'middle',
        align: 'left',
      }
    }
  }
}

/** Where a measurement's label is drawn: its spot (moved by `labelOffset`) and its place. */
interface LabelSpot {
  spot: TextSpot
  /** A dimension: its lines split above and below the dimension line (LB11). */
  split: boolean
  /** The label's place when it was moved; absent: at its default spot. */
  place?: LabelPlace
}

/** The place of a measurement's label drawn with `look`; null without one. */
export function measurementLabelPlace(
  markup: PdfMeasurementMarkup,
  look: MeasurementLook,
): LabelPlace | null {
  return labelPlaceOf(markup, {
    textHeightMm: look.textHeightMm,
    ...(markup.kind === 'measure-count' ? { countReachMm: countFirstReach(markup, look) } : {}),
  })
}

/** The spot `markup`'s label is drawn at with `look`: its default, or where it was moved to. */
function labelSpotOf(markup: PdfMeasurementMarkup, look: MeasurementLook): LabelSpot | null {
  const home = labelHomeSpot(markup, look)
  if (!home) return null
  const split = isDimensionMeasurementKind(markup.kind)
  const offset = markup.labelOffset
  if (!offset) return { spot: home, split }
  const place = measurementLabelPlace(markup, look)
  if (!place) return { spot: home, split }
  // A Linear's label turns with its path where it was moved to (LB6); the others keep their turn.
  const directionRad =
    place.frame.kind === 'path' ? labelDirection(place, offset) : home.directionRad
  return { spot: { ...home, at: labelPoint(place, offset), directionRad }, split, place }
}

/** The box around every block of a label (they share one rotation). */
function blocksBox(blocks: readonly PlacedText[]): MeasurementLabelBox {
  const [first] = blocks
  const cos = Math.cos(first.rotationRad)
  const sin = Math.sin(first.rotationRad)
  // Every block's corners in the first block's frame.
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (const block of blocks) {
    const dx = block.at.x - first.at.x
    const dy = block.at.y - first.at.y
    const ox = dx * cos + dy * sin
    const oy = -dx * sin + dy * cos
    const b = block.layout.box
    box.minX = Math.min(box.minX, b.minX + ox)
    box.maxX = Math.max(box.maxX, b.maxX + ox)
    box.minY = Math.min(box.minY, b.minY + oy)
    box.maxY = Math.max(box.maxY, b.maxY + oy)
  }
  return pageBox(first, box)
}

/** A moved label's leader (LB5, LB7, LB32): a thin line in the label's color, a dot at its end. */
export function writeLabelLeader(
  out: BatchItemWriter,
  leader: NonNullable<ReturnType<typeof labelLeader>>,
  color: string,
): void {
  out.segments(leaderSegments(leader), {
    widthMm: LABEL_PLACE.leaderWidthMm,
    color,
    opacity: 1,
    minPx: 1,
  })
  if (leader.end === 'dot')
    out.fill([arcPoints(leader.to, leader.dotRadiusMm, 0, 2 * Math.PI).slice(0, -1)], {
      color,
      opacity: 1,
    })
}

/**
 * The label of `markup` where it stands, with its leader when moved away (LB5, LB19), at full
 * opacity whatever the markup's (LB27).
 */
function writeLabel(
  out: BatchItemWriter,
  look: MeasurementLook,
  markup: PdfMeasurementMarkup,
): void {
  const placed = labelSpotOf(markup, look)
  if (!placed) return
  const blocks = labelBlocks(look, placed.spot, placed.split)
  for (const block of blocks) {
    // A label background (schema 56) behind each block, as a plain label's.
    if (look.textBackground)
      out.fill([plainLabelBackgroundRing(block, look)], {
        color: look.textBackground,
        opacity: 1,
      })
    out.text({
      layout: block.layout,
      at: block.at,
      rotationRad: block.rotationRad,
      color: look.textColor,
    })
  }
  if (!placed.place || !blocks.length) return
  const box = blocksBox(blocks)
  const leader = labelLeader(placed.place, markup.labelOffset, {
    heightMm: 2 * box.halfHeightMm,
    leader: look.labelLeader ?? 'away',
    box,
    textHeightMm: look.textHeightMm,
  })
  // Extend line (DLB13): the dimension line run on to the label, in its own pen.
  if (leader?.extendsLine) writeLine(out, look, leader.points, false, pensOf(look).main)
  else if (leader) writeLabelLeader(out, leader, look.textColor)
}

/** The box of a dimension's drawn value text, page mm: its center, half sizes and rotation. */
export interface MeasurementLabelBox {
  center: Point2
  halfWidthMm: number
  halfHeightMm: number
  rotationRad: number
}

/** A box of a placed block's layout (layout mm, before rotation) on the page. */
function pageBox(
  placed: PlacedText,
  box: { minX: number; minY: number; maxX: number; maxY: number },
): MeasurementLabelBox {
  const cx = (box.minX + box.maxX) / 2
  const cy = (box.minY + box.maxY) / 2
  const cos = Math.cos(placed.rotationRad)
  const sin = Math.sin(placed.rotationRad)
  return {
    center: { x: placed.at.x + cx * cos - cy * sin, y: placed.at.y + cx * sin + cy * cos },
    halfWidthMm: (box.maxX - box.minX) / 2,
    halfHeightMm: (box.maxY - box.minY) / 2,
    rotationRad: placed.rotationRad,
  }
}

/**
 * The box the value line of a DI dimension's label (Linear, Angle, Radius, Diameter, Arc length) is
 * drawn in with `look` (a double-click there opens its value: the line with `[value]`, else the
 * first, so the last line above the dimension line). Null for other kinds and where no text is
 * drawn.
 */
export function measurementLabelBox(
  markup: PdfMeasurementMarkup,
  look: MeasurementLook,
): MeasurementLabelBox | null {
  if (!look.lines.length || !isDimensionMeasurementKind(markup.kind)) return null
  const placed = labelSpotOf(markup, look)
  if (!placed) return null
  const [block] = labelBlocks(look, placed.spot, true)
  const above = Math.min(look.lines.length, look.above ?? look.lines.length)
  const index = Math.min(above, block.layout.lines.length) - 1
  const line = block.layout.lines[index]
  const top = block.layout.box.maxY - index * block.layout.lineHeightMm
  return pageBox(block, {
    minX: line.x,
    maxX: line.x + line.widthMm,
    minY: top - block.layout.lineHeightMm,
    maxY: top,
  })
}

/**
 * The box around a measurement's whole label where it stands (a dimension's lines above and below
 * its dimension line; the text grip of `LB-3` and `LB-4`, the T button past it), in the label's
 * frame; null where no text is drawn.
 */
export function measurementWholeLabelBox(
  markup: PdfMeasurementMarkup,
  look: MeasurementLook,
): MeasurementLabelBox | null {
  if (!look.lines.length) return null
  const placed = labelSpotOf(markup, look)
  if (!placed) return null
  return blocksBox(labelBlocks(look, placed.spot, placed.split))
}

/** The page point a measurement's label stands at (its spot, moved or not); null without one. */
export function measurementLabelAnchor(
  markup: PdfMeasurementMarkup,
  look: MeasurementLook,
): Point2 | null {
  return labelSpotOf(markup, look)?.spot.at ?? null
}

/** Whether `point` lies in `box` grown by `padMm` on every side. */
export function inMeasurementLabelBox(box: MeasurementLabelBox, point: Point2, padMm = 0): boolean {
  const d = sub(point, box.center)
  const cos = Math.cos(box.rotationRad)
  const sin = Math.sin(box.rotationRad)
  const u = d.x * cos + d.y * sin
  const v = -d.x * sin + d.y * cos
  return Math.abs(u) <= box.halfWidthMm + padMm && Math.abs(v) <= box.halfHeightMm + padMm
}

/**
 * A drawer of `document`'s markups: measurements with their live values (scales and types of
 * `document`), every other kind as `drawMarkupBatch`.
 */
export function createMeasurementDrawer(
  document: PdfDocument,
  options: MeasurementDrawOptions = {},
): MarkupBatchDrawer {
  return (markup: PdfMarkup, out: BatchItemWriter) => {
    if (isMeasurementMarkup(markup))
      drawMeasurementBatch(markup, measurementLook(document, markup, options), out)
    // A zone's label: its name, or its text with its set's properties.
    else if (markup.kind === 'zone')
      drawZoneBatch(
        markup,
        out,
        resolveZoneLabel(document, markup).lines.join('\n'),
        pageRotationOf(document, markup.pageId),
        zoneDrawColor(document, markup),
      )
    else {
      drawMarkupBatch(markup, out)
      // A plain markup's label over its drawing.
      writePlainMarkupLabel(out, document, markup)
      const leader = plainMarkupLabelLeader(document, markup)
      if (leader) writeLabelLeader(out, leader, plainLabelLook(markup).color)
    }
  }
}

/**
 * The zones as a field's values read them (name, values and shape), for the drawer's key: those
 * giving `fieldId`, or (absent) every zone (a value a choice brings, F7, can come from any of them).
 */
function zonesSignature(document: PdfDocument, fieldId?: string): string {
  return JSON.stringify(
    document.records.markups.flatMap((markup) =>
      markup.kind === 'zone' &&
      (fieldId === undefined || markup.zoneFields?.[fieldId] !== undefined)
        ? [[markup.id, markup.pageId, markup.zoneFields ?? null, markup.geometry.loops]]
        : [],
    ),
  )
}

/**
 * What labels read besides the markups, for the drawer's key: the custom columns, statuses, layers
 * and page labels, and when a label names a field (`[field:…]`, or `[zone:…]` and `[list:…]`
 * written before fields) every zone, since the one order reads them.
 */
function labelSourcesSignature(document: PdfDocument): string {
  const records = document.records
  let readsFields = false
  const scan = (text: string | undefined) => {
    if (text && /\[(field|zone|list):/.test(text)) readsFields = true
  }
  for (const type of records.measurementTypes) scan(type.labelText)
  for (const markup of records.markups) if (isMeasurementMarkup(markup)) scan(markup.labelText)
  return JSON.stringify([
    records.markupsList.customColumns,
    document.markupStatuses,
    document.layers,
    document.pages.map((page) => page.label),
    readsFields ? zonesSignature(document) : null,
  ])
}

const drawers = new Map<string, { key: string; drawer: MarkupBatchDrawer }>()

/**
 * `createMeasurementDrawer` kept while what it reads besides the markups (the calibrations and
 * measurement types) stays the same, compared by value: a new document revision that changes
 * neither reuses the drawer and with it the cached batch items (one entry per document id).
 */
export function measurementDrawer(
  document: PdfDocument,
  options: MeasurementDrawOptions = {},
): MarkupBatchDrawer {
  const key = JSON.stringify([
    document.records.calibrations,
    document.records.measurementTypes,
    // The fields: their names, choices (swatches, patterns, what they bring) and defaults.
    document.records.fields ?? null,
    // A page's rotation turns its labels (LB28).
    document.pages.map((page) => page.rotation),
    labelSourcesSignature(document),
    // A page's grid rounds its dimensions; it arrives when the page is read.
    pageGridsVersion(),
    !!options.hideValues,
    options.minFootprintMm ?? 0,
    !!options.showEdgeTags,
    // Color by (TK17): the values come from the zones and the hand values, so the zones are part
    // of the key (a markup's own `fields` change the markup, so its batch item). Every zone, since
    // a choice another zone gives may bring the field (F7).
    options.colorBy ?? null,
    options.colorBy || options.patternBy ? zonesSignature(document) : null,
    // Pattern by reads the same values; the choices' patterns are in the fields above.
    options.patternBy ?? null,
  ])
  // One entry per document, Hide measurement values and Color by, so tabs that differ keep theirs.
  // Show edge tags too, so turning it on and off reuses both drawers' cached items. And whether a
  // footprint applies (not its size, which follows the zoom): the page view's and a thumbnail's
  // drawers of one document must not replace each other at each render.
  const entry = `${document.documentId}\u0000${options.hideValues ? 'hide' : 'show'}\u0000${options.colorBy ?? ''}\u0000${options.patternBy ?? ''}\u0000${options.showEdgeTags ? 'edges' : ''}\u0000${options.minFootprintMm ? 'footprint' : ''}\u0000${options.scope ?? ''}`
  const cached = drawers.get(entry)
  if (cached?.key === key) return cached.drawer
  const drawer = createMeasurementDrawer(document, options)
  drawers.set(entry, { key, drawer })
  return drawer
}
