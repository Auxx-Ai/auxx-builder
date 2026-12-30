/**
 * What a measurement draws in the exported file (brief P3-m), in page mm: the plan's "drawn like"
 * column (the builder's `DI` kinds, chains, loops with cutouts, count symbols) with the formatted
 * value written beside it, so every viewer shows the number. The appearance streams
 * (`measurement-appearance.ts`) and the flattened export draw this description.
 *
 * Colors are resolved here: the measurement's style for lines and fills, the type chain's text
 * color for values. Arcs and bulges are flattened into chords (`ARC_CHORD_DEG`).
 */
import { loadFontMetrics } from '../../geometry/text-fonts'
import { layoutStackedFraction } from '../../geometry/dimension-label-layout'
import type { Point2 } from '../../geometry/vec2'
import { MM_PER_POINT } from '../../units/paper'
import type { PdfFillPattern, PdfMarkupStyle, PdfMeasurementMarkup } from '../model/markup'
import type { PdfCountSymbol, PdfMeasureEndMark, PdfMeasureVertex } from '../model/measurement'
import { flattenVertices } from '../model/polygon'
import { largestLoopIndex } from '../model/region'
import { lineEndShape, lineEndSizeMm, type MarkupTextPlacement } from '../markups/geometry'
import { scaledBand } from '../measure/band'
import type { CountFootprintOutline } from '../measure/count-footprint'
import { outlineRing, type PaperCountOutlines } from '../measure/count-outlines'
import { lengthWitnessStarts } from '../measure/length-witness'
import { fractionsFrom, type PdfMeasureValue, type StackedFractions } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import {
  LABEL_PLACE,
  type LabelBox,
  type LabelLeader,
  type LabelPlace,
  labelDirection,
  labelTextRotation,
  pageLevelRad,
  labelLeader,
  labelPlaceOf,
  labelPoint,
} from '../markups/label-place'
import { MEASURE_DRAWING } from '../markups/render/measurements'
import {
  plainMarkupLabel,
  plainMarkupLabelLeader,
  plainLabelBackgroundRing,
  plainLabelLook,
} from '../markups/render/plain-labels'

/** Drawing constants of exported measurements, page mm. */
export const MEASURE_EXPORT_DRAWING = Object.freeze({
  /** Gap between the measured point and a witness line. */
  witnessGapMm: 1,
  /** Witness lines run past the dimension line by this much (`/LLE`). */
  witnessExtensionMm: 1.5,
  /** Gap between a dimension line and its value. */
  textGapMm: 0.8,
  /** Largest angle one chord of a flattened arc spans, degrees. */
  arcChordDeg: 5,
  /** Size of the center mark of radius and diameter. */
  centerMarkMm: 1.5,
})

export interface MeasureFill {
  /** Closed rings; the first is the outline, the others holes (filled even-odd). */
  rings: Point2[][]
  color: string
  /** Painted in the line color (an end mark): at the line's opacity, not the fill's (FO3). */
  line?: true
  /** Part of the label (its box, a leader's dot): drawn over the rest at full opacity (LB27). */
  label?: true
}

export interface MeasureStroke {
  points: Point2[]
  closed: boolean
  widthMm: number
  /** Drawn with the style's line pattern (end marks and symbols are solid). */
  patterned: boolean
  color: string
  /** Part of the label (a leader, the arc sign): drawn over the rest at full opacity (LB27). */
  label?: true
}

/** A fill pattern over closed rings, drawn over the fills. */
export interface MeasurePattern {
  /** Every loop of the shape, filled even-odd (holes stay open). */
  rings: Point2[][]
  pattern: PdfFillPattern
}

export interface MeasureDrawing {
  fills: MeasureFill[]
  /** Drawn after `fills`, before `strokes`; absent: none. */
  patterns?: MeasurePattern[]
  strokes: MeasureStroke[]
  /** Always the label's: drawn last, at full opacity (LB27). */
  texts: MarkupTextPlacement[]
}

const add = (a: Point2, b: Point2): Point2 => ({ x: a.x + b.x, y: a.y + b.y })
const sub = (a: Point2, b: Point2): Point2 => ({ x: a.x - b.x, y: a.y - b.y })
const scale = (a: Point2, k: number): Point2 => ({ x: a.x * k, y: a.y * k })
const unit = (a: Point2): Point2 => {
  const length = Math.hypot(a.x, a.y)
  return length > 0 ? { x: a.x / length, y: a.y / length } : { x: 1, y: 0 }
}
const left = (a: Point2): Point2 => ({ x: -a.y, y: a.x })
const polar = (center: Point2, radius: number, radians: number): Point2 => ({
  x: center.x + radius * Math.cos(radians),
  y: center.y + radius * Math.sin(radians),
})
const rad = (degrees: number) => (degrees * Math.PI) / 180

/** Points of an arc, from `start` sweeping `sweep` radians (signed). */
export function arcPoints(center: Point2, radius: number, start: number, sweep: number): Point2[] {
  const steps = Math.max(2, Math.ceil(Math.abs(sweep) / rad(MEASURE_EXPORT_DRAWING.arcChordDeg)))
  return Array.from({ length: steps + 1 }, (_, i) =>
    polar(center, radius, start + (sweep * i) / steps),
  )
}

/**
 * The text lines a measurement draws: its label's resolved lines, as the canvas draws them; none
 * for an empty label. The other quantities (Wall area, Volume) are written in `/Contents` only, no
 * longer drawn under the label (the label says what is drawn; `[q:2]` and `[q:3]` put them in the
 * label).
 */
export function measurementTextLines(value: PdfMeasureValue): string[] {
  return value.text.lines.map(drawnPrefixes)
}

/**
 * The value text as the embedded Inter subset can draw it: the diameter sign as `Ø`, and the arc
 * length's `⌒` left out (drawn as an arc over the value, `arcOverText`). `/Contents` keeps both.
 */
export const drawnPrefixes = (text: string): string => text.replace(/⌀/g, 'Ø').replace(/⌒\s?/g, '')

/**
 * The label's stacked fractions (`PdfMeasureText.fractions`) in `measurementTextLines`, in a block
 * of them from line `first` on: their characters moved by what `drawnPrefixes` leaves out before
 * them.
 */
export function drawnFractions(value: PdfMeasureValue, first = 0): StackedFractions | null {
  const fractions = value.text.fractions
  if (!fractions) return null
  const spans = fractions.spans.flatMap((span) => {
    const line = value.text.lines[span.line]
    if (line === undefined) return []
    const start = drawnPrefixes(line.slice(0, span.start)).length
    return [{ line: span.line, start, end: start + (span.end - span.start) }]
  })
  return fractionsFrom({ format: fractions.format, spans }, first)
}

type Anchor = 'top' | 'middle' | 'bottom'

/** A polyline's point and direction at half its length. */
function pathMiddle(points: readonly Point2[]): { at: Point2; direction: Point2 } {
  let total = 0
  for (let i = 1; i < points.length; i++) {
    const d = sub(points[i], points[i - 1])
    total += Math.hypot(d.x, d.y)
  }
  let run = total / 2
  for (let i = 1; i < points.length; i++) {
    const d = sub(points[i], points[i - 1])
    const length = Math.hypot(d.x, d.y)
    if (run <= length || i === points.length - 1) {
      const t = length > 0 ? Math.min(1, run / length) : 0
      return { at: add(points[i - 1], scale(d, t)), direction: unit(d) }
    }
    run -= length
  }
  return { at: points[0], direction: { x: 1, y: 0 } }
}

/** The area-weighted centroid of a ring (its vertex mean when degenerate). */
export function ringCentroid(ring: readonly Point2[]): Point2 {
  let a2 = 0
  let cx = 0
  let cy = 0
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]
    const q = ring[(i + 1) % ring.length]
    const c = p.x * q.y - q.x * p.y
    a2 += c
    cx += (p.x + q.x) * c
    cy += (p.y + q.y) * c
  }
  if (Math.abs(a2) < 1e-9) {
    const n = Math.max(1, ring.length)
    return {
      x: ring.reduce((s, p) => s + p.x, 0) / n,
      y: ring.reduce((s, p) => s + p.y, 0) / n,
    }
  }
  return { x: cx / (3 * a2), y: cy / (3 * a2) }
}

/**
 * Builds the drawing of one measurement from its value (`measureValue`). A sized count draws each
 * point with an outline in `countOutlines` (`countPointOutlines`) as that outline, stroked and
 * filled with the fill color when it has one; its other points, and every point without
 * `countOutlines`, as the symbol.
 */
export function measurementDrawing(
  markup: PdfMeasurementMarkup,
  value: PdfMeasureValue,
  countOutlines: PaperCountOutlines | null = null,
): MeasureDrawing {
  const { settings } = value
  const style: PdfMarkupStyle = markup.style
  const width = style.lineWidthMm
  const strokeColor = style.strokeColor
  const fills: MeasureFill[] = []
  const patterns: MeasurePattern[] = []
  const strokes: MeasureStroke[] = []
  const texts: MarkupTextPlacement[] = []
  const textHeight = settings.textSizePt * MM_PER_POINT
  const gap = MEASURE_EXPORT_DRAWING.textGapMm

  const stroke = (points: Point2[], closed = false, patterned = true) => {
    if (strokeColor && width > 0 && points.length >= 2)
      strokes.push({ points, closed, widthMm: width, patterned, color: strokeColor })
  }
  const text = (
    lines: string[],
    at: Point2,
    rotationRad: number,
    anchor: Anchor,
    /** The index of `lines[0]` in the label's lines (where its stacked fractions are). */
    first = 0,
  ) => {
    if (!lines.length) return
    const fractions = drawnFractions(value, first)
    const layout = layoutStackedFraction(
      {
        text: lines.join('\n'),
        heightMm: textHeight,
        weight: settings.textBold ? 'bold' : 'regular',
        italic: settings.textItalic,
        align: 'center',
        anchor,
        ...labelFamily(settings),
      },
      fractions?.spans ?? [],
      fractions?.format ?? 'inline',
    )
    texts.push({ layout, at, rotationRad, color: settings.textColor })
  }
  const lines = measurementTextLines(value)
  const offset = markup.labelOffset
  /** The label's turn along `directionRad`, as the canvas's (LB28). */
  const reading = (directionRad: number) =>
    labelTextRotation(directionRad, value.pageRotationDeg, markup.labelRotationDeg)
  // The label's place, as the canvas reads it; only a moved label needs it (a Count's is
  // `countLabelDrawing`'s).
  const place: LabelPlace | null =
    offset && markup.kind !== 'measure-count'
      ? labelPlaceOf(markup, { textHeightMm: textHeight })
      : null
  /**
   * The label beside a line through `at` along `direction`, on the side of `side` (LB11): the
   * lines up to `value.text.above` there, the rest on the other side (a dimension's below its
   * dimension line; other kinds have every line above). A moved label stands where the canvas
   * draws it (`label-place.ts`, LB17), its leader added after the switch.
   */
  const textBeside = (home: Point2, direction: Point2, side: Point2) => {
    const at = offset && place ? labelPoint(place, offset) : home
    const rotation = reading(Math.atan2(direction.y, direction.x))
    const up = { x: -Math.sin(rotation), y: Math.cos(rotation) }
    const anchor: Anchor = up.x * side.x + up.y * side.y >= 0 ? 'bottom' : 'top'
    const above = Math.min(lines.length, Math.max(0, value.text.above ?? lines.length))
    text(lines.slice(0, above), add(at, scale(side, gap)), rotation, anchor)
    text(
      lines.slice(above),
      sub(at, scale(side, gap)),
      rotation,
      anchor === 'bottom' ? 'top' : 'bottom',
      above,
    )
  }
  // A set end mark size (ES6) is the arrow's length, the tick and the dot's diameter in the
  // canvas's proportion to it (`MEASURE_DRAWING`); Auto keeps the export's own sizes from the line
  // width.
  const setSize = settings.endMarkSizeMm
  const endMark = (mark: PdfMeasureEndMark, tip: Point2, from: Point2) => {
    if (!strokeColor || mark === 'none') return
    if (mark === 'tick') {
      // The builder's tick: a short stroke at 45° through the end.
      const u = unit(sub(tip, from))
      const tick =
        setSize !== null
          ? (setSize * MEASURE_DRAWING.tick) / MEASURE_DRAWING.arrow
          : lineEndSizeMm(width)
      const d = scale(unit(add(u, left(u))), tick / 2)
      strokes.push({
        points: [sub(tip, d), add(tip, d)],
        closed: false,
        widthMm: width * 1.5,
        patterned: false,
        color: strokeColor,
      })
      return
    }
    const shape =
      mark === 'arrow'
        ? lineEndShape('closed', tip, from, width, setSize)
        : lineEndShape(
            'circle',
            tip,
            from,
            width,
            setSize !== null ? (2 * setSize * MEASURE_DRAWING.dot) / MEASURE_DRAWING.arrow : null,
          )
    if (!shape) return
    fills.push({ rings: [shape.points], color: strokeColor, line: true })
    strokes.push({
      points: shape.points,
      closed: true,
      widthMm: width,
      patterned: false,
      color: strokeColor,
    })
  }
  const chain = (vertices: readonly PdfMeasureVertex[], closed: boolean) =>
    flattenVertices(vertices, closed)

  const labelStart = texts.length
  switch (markup.kind) {
    case 'measure-length': {
      const { a, b, offsetMm, witnessAMm = 0, witnessBMm = 0 } = markup.geometry
      const u = unit(sub(b, a))
      const n = left(u)
      const side = offsetMm < 0 ? scale(n, -1) : n
      const a2 = add(a, scale(n, offsetMm))
      const b2 = add(b, scale(n, offsetMm))
      // From its start to past the dimension line, which a start may lie beyond.
      const witness = (start: Point2, across: number) => {
        const reach = Math.abs(across)
        if (reach <= MEASURE_EXPORT_DRAWING.witnessGapMm) return
        const toward = across < 0 ? scale(n, -1) : n
        const g = scale(toward, MEASURE_EXPORT_DRAWING.witnessGapMm)
        const e = scale(toward, reach + MEASURE_EXPORT_DRAWING.witnessExtensionMm)
        stroke([add(start, g), add(start, e)], false, false)
      }
      const starts = lengthWitnessStarts(markup.geometry)
      witness(starts.a, offsetMm - witnessAMm)
      witness(starts.b, offsetMm - witnessBMm)
      stroke([a2, b2])
      endMark(settings.lineEnds, a2, b2)
      endMark(settings.lineEnds, b2, a2)
      textBeside(scale(add(a2, b2), 0.5), u, side)
      break
    }
    case 'measure-polylength': {
      const points = chain(markup.geometry.points, false)
      // A band: the band filled, its outline stroked; `/Vertices` keep the path. The written value
      // is the centerline's, from `value`.
      const band = scaledBand(
        markup.geometry.points,
        settings.type,
        value.scale?.ratio ?? null,
        markup.overrides,
      )
      if (band) {
        if (style.fillColor)
          for (const ring of band.pieces) fills.push({ rings: [ring], color: style.fillColor })
        stroke(band.outline, true)
      } else stroke(points)
      // A Linear's moved label travels along its path (LB6), turning with it.
      if (offset && place) {
        const direction = labelDirection(place, offset)
        text(lines, labelPoint(place, offset), reading(direction), 'middle')
      } else {
        const middle = pathMiddle(points)
        textBeside(middle.at, middle.direction, left(middle.direction))
      }
      break
    }
    case 'measure-area':
    case 'measure-perimeter': {
      // Every loop (A10), filled even-odd: holes stay open, islands in them filled again.
      const loops = markup.geometry.loops
      const rings = loops.map((loop) => chain(loop, true))
      if (markup.kind === 'measure-area' && style.fillColor)
        fills.push({ rings, color: style.fillColor })
      // The Area's fill pattern over every loop (holes stay open), as the page draws it.
      if (markup.kind === 'measure-area' && style.fillPattern)
        patterns.push({ rings, pattern: style.fillPattern })
      for (const ring of rings) stroke(ring, true)
      // From the largest loop's centroid, moved by `labelOffset` (LB17).
      const centroid = ringCentroid(rings[largestLoopIndex(loops)])
      text(
        lines,
        offset && place ? labelPoint(place, offset) : centroid,
        reading(pageLevelRad(value.pageRotationDeg)),
        'middle',
      )
      break
    }
    case 'measure-count': {
      let reach = settings.countSizeMm / 2
      markup.geometry.points.forEach((point, index) => {
        const outline = countOutlines?.outlines[index]
        if (outline) {
          const own = countOutlineDrawing(outline, style)
          fills.push(...own.drawing.fills)
          patterns.push(...(own.drawing.patterns ?? []))
          strokes.push(...own.drawing.strokes)
          if (index === 0) reach = countOutlineReach(own.ring, point)
          return
        }
        const symbol = countSymbolDrawing(point, settings.countSymbol, settings.countSizeMm, style)
        fills.push(...symbol.fills)
        strokes.push(...symbol.strokes)
      })
      if (lines.length) {
        const label = countLabelDrawing(markup, value, reach)
        texts.push(...label.texts)
        strokes.push(...label.strokes)
        fills.push(...label.fills)
      }
      break
    }
    case 'measure-angle': {
      const { vertex, a, b, radiusMm } = markup.geometry
      const ua = unit(sub(a, vertex))
      const ub = unit(sub(b, vertex))
      const start = Math.atan2(ua.y, ua.x)
      const sweep = Math.atan2(ua.x * ub.y - ua.y * ub.x, ua.x * ub.x + ua.y * ub.y)
      const reachA = Math.max(Math.hypot(a.x - vertex.x, a.y - vertex.y), radiusMm)
      const reachB = Math.max(Math.hypot(b.x - vertex.x, b.y - vertex.y), radiusMm)
      stroke([vertex, add(vertex, scale(ua, reachA))], false, false)
      stroke([vertex, add(vertex, scale(ub, reachB))], false, false)
      const arc = arcPoints(vertex, radiusMm, start, sweep)
      stroke(arc)
      endMark(settings.lineEnds, arc[0], arc[1])
      endMark(settings.lineEnds, arc[arc.length - 1], arc[arc.length - 2])
      const mid = start + sweep / 2
      const out = { x: Math.cos(mid), y: Math.sin(mid) }
      textBeside(polar(vertex, radiusMm, mid), left(out), out)
      break
    }
    case 'measure-radius':
    case 'measure-diameter': {
      const { center, radiusMm, angleDeg } = markup.geometry
      const t = rad(angleDeg)
      const tip = polar(center, radiusMm, t)
      const tail =
        markup.kind === 'measure-diameter' ? polar(center, radiusMm, t + Math.PI) : center
      const c = MEASURE_EXPORT_DRAWING.centerMarkMm
      stroke([add(center, { x: -c, y: 0 }), add(center, { x: c, y: 0 })], false, false)
      stroke([add(center, { x: 0, y: -c }), add(center, { x: 0, y: c })], false, false)
      stroke([tail, tip])
      endMark(settings.lineEnds, tip, tail)
      if (markup.kind === 'measure-diameter') endMark(settings.lineEnds, tail, tip)
      const u = { x: Math.cos(t), y: Math.sin(t) }
      const at =
        markup.kind === 'measure-diameter'
          ? polar(center, radiusMm / 2, t)
          : scale(add(center, tip), 0.5)
      textBeside(at, u, left(u))
      break
    }
    case 'measure-arc-length': {
      const { center, radiusMm, startDeg, sweepDeg, offsetMm } = markup.geometry
      const start = rad(startDeg)
      const sweep = rad(sweepDeg)
      const r2 = Math.max(0, radiusMm + offsetMm)
      const outward = offsetMm >= 0 ? 1 : -1
      const witness = (angle: number) => {
        const u = { x: Math.cos(angle), y: Math.sin(angle) }
        const from = radiusMm + outward * MEASURE_EXPORT_DRAWING.witnessGapMm
        const to = r2 + outward * MEASURE_EXPORT_DRAWING.witnessExtensionMm
        if (Math.abs(offsetMm) > MEASURE_EXPORT_DRAWING.witnessGapMm)
          stroke([add(center, scale(u, from)), add(center, scale(u, to))], false, false)
      }
      witness(start)
      witness(start + sweep)
      const arc = arcPoints(center, r2, start, sweep)
      stroke(arc)
      endMark(settings.lineEnds, arc[0], arc[1])
      endMark(settings.lineEnds, arc[arc.length - 1], arc[arc.length - 2])
      const mid = start + sweep / 2
      const out = scale({ x: Math.cos(mid), y: Math.sin(mid) }, outward)
      const first = texts.length
      textBeside(polar(center, r2, mid), left(out), out)
      const placed = texts[first]
      if (placed && value.text.label.includes('⌒')) {
        const color = settings.textColor
        strokes.push({
          points: arcOverText(placed),
          closed: false,
          widthMm: textHeight / 14,
          patterned: false,
          color,
          label: true,
        })
      }
      break
    }
  }
  // A moved label's leader (LB5, LB7, LB19), by the canvas's rule.
  if (place && offset && markup.kind !== 'measure-count' && texts.length > labelStart) {
    const box = placementsBox(texts.slice(labelStart))
    const leader = labelLeader(place, offset, {
      heightMm: 2 * box.halfHeightMm,
      leader: markup.labelLeader ?? settings.labelLeader ?? 'away',
      box,
      textHeightMm: textHeight,
    })
    // Extend line (DLB13): the dimension line run on to the label, as the canvas draws it.
    if (leader?.extendsLine) stroke(leader.points)
    else if (leader) {
      const drawn = labelLeaderDrawing(leader, settings.textColor)
      strokes.push(...drawn.strokes)
      fills.push(...drawn.fills)
    }
  }
  return {
    fills: [...labelBackgrounds(settings, texts), ...fills],
    ...(patterns.length ? { patterns } : {}),
    strokes,
    texts,
  }
}

/** The layout family of a measurement's label (schema 56): absent for Inter. */
const labelFamily = (settings: PdfMeasureValue['settings']) =>
  settings.textFamily !== 'inter' ? { family: settings.textFamily } : {}

/** The background boxes behind a measurement's placed label texts (schema 56), as the canvas's. */
function labelBackgrounds(
  settings: PdfMeasureValue['settings'],
  texts: readonly MarkupTextPlacement[],
): MeasureFill[] {
  const background = settings.textBackground
  if (!background) return []
  const textHeightMm = settings.textSizePt * MM_PER_POINT
  return texts.map((placed) => ({
    rings: [plainLabelBackgroundRing(placed, { textHeightMm })],
    color: background,
    label: true,
  }))
}

/**
 * Loads the metrics of a measurement label's family before the export lays it out (as
 * `loadedPlainLabelDrawing`), so it is never written in Inter meanwhile.
 */
export async function loadMeasurementLabelFont(value: PdfMeasureValue): Promise<void> {
  const family = value.settings.textFamily
  if (family !== 'inter') await loadFontMetrics(family)
}

/** The box around placed texts, page mm, in the first one's turn (a label's lines and blocks). */
export function placementsBox(texts: readonly MarkupTextPlacement[]): LabelBox {
  const r = texts[0]?.rotationRad ?? 0
  const c = Math.cos(r)
  const s = Math.sin(r)
  const origin = texts[0]?.at ?? { x: 0, y: 0 }
  let minU = Infinity
  let minV = Infinity
  let maxU = -Infinity
  let maxV = -Infinity
  for (const text of texts) {
    const { box } = text.layout
    const tc = Math.cos(text.rotationRad)
    const ts = Math.sin(text.rotationRad)
    for (const [x, y] of [
      [box.minX, box.minY],
      [box.maxX, box.minY],
      [box.maxX, box.maxY],
      [box.minX, box.maxY],
    ]) {
      const p = {
        x: text.at.x + x * tc - y * ts - origin.x,
        y: text.at.y + x * ts + y * tc - origin.y,
      }
      const u = p.x * c + p.y * s
      const v = -p.x * s + p.y * c
      minU = Math.min(minU, u)
      maxU = Math.max(maxU, u)
      minV = Math.min(minV, v)
      maxV = Math.max(maxV, v)
    }
  }
  if (!Number.isFinite(minU))
    return { center: origin, halfWidthMm: 0, halfHeightMm: 0, rotationRad: r }
  const cu = (minU + maxU) / 2
  const cv = (minV + maxV) / 2
  return {
    center: { x: origin.x + cu * c - cv * s, y: origin.y + cu * s + cv * c },
    halfWidthMm: (maxU - minU) / 2,
    halfHeightMm: (maxV - minV) / 2,
    rotationRad: r,
  }
}

/** A leader drawn: a thin solid line, a filled dot at its end where it ends in one (LB7). */
export function labelLeaderDrawing(
  leader: LabelLeader,
  color: string,
): Pick<MeasureDrawing, 'fills' | 'strokes'> {
  const strokes: MeasureStroke[] = [
    {
      points: leader.points,
      closed: false,
      widthMm: LABEL_PLACE.leaderWidthMm,
      patterned: false,
      color,
      label: true,
    },
  ]
  const fills: MeasureFill[] =
    leader.end === 'dot'
      ? [
          {
            rings: [arcPoints(leader.to, leader.dotRadiusMm, 0, 2 * Math.PI).slice(0, -1)],
            color,
            label: true,
          },
        ]
      : []
  return { fills, strokes }
}

/**
 * A plain markup's label as exported: its text where the canvas draws it (`plainMarkupLabel`) and
 * its leader when moved away (`plainMarkupLabelLeader`), in the label's color, over its background
 * box when it has one, never faded by the markup's opacity (LB27). Null without a label.
 */
export function plainLabelDrawing(document: PdfDocument, markup: PdfMarkup): MeasureDrawing | null {
  const placed = plainMarkupLabel(document, markup)
  if (!placed) return null
  const look = plainLabelLook(markup)
  const { color } = look
  const leader = plainMarkupLabelLeader(document, markup)
  const drawn = leader ? labelLeaderDrawing(leader, color) : { fills: [], strokes: [] }
  // A label background (schema 54) under the leader's dot and the text.
  const fills = look.background
    ? [
        {
          rings: [plainLabelBackgroundRing(placed, look)],
          color: look.background,
          label: true as const,
        },
        ...drawn.fills,
      ]
    : drawn.fills
  return { ...drawn, fills, texts: [{ ...placed, color }] }
}

/**
 * `plainLabelDrawing` with its label font's family loaded first, so the export lays it out in the
 * family's own metrics, never in Inter meanwhile.
 */
export async function loadedPlainLabelDrawing(
  document: PdfDocument,
  markup: PdfMarkup,
): Promise<MeasureDrawing | null> {
  const family = markup.labelText ? markup.labelFont?.family : undefined
  if (family && family !== 'inter') await loadFontMetrics(family)
  return plainLabelDrawing(document, markup)
}

/** The arc sign over the first line of a placed value (the arc length's `⌒`), page mm. */
export function arcOverText(placed: MarkupTextPlacement): Point2[] {
  const { layout, at, rotationRad } = placed
  const line = layout.lines[0]
  const width = Math.max(layout.heightMm, line?.widthMm ?? 0)
  const x0 = line ? line.x : layout.box.minX
  const base = (line ? line.y : layout.box.minY) + layout.heightMm * 0.85
  const half = width / 2
  const cx = x0 + width / 2
  const rise = layout.heightMm * 0.25
  const c = Math.cos(rotationRad)
  const s = Math.sin(rotationRad)
  return Array.from({ length: 9 }, (_, i) => {
    const t = -1 + (2 * i) / 8
    const x = cx + t * half
    const y = base + rise * (1 - t * t)
    return { x: at.x + x * c - y * s, y: at.y + x * s + y * c }
  })
}

/** The count's number (and label) beside its first point. */
export function countTextPlacement(
  markup: Extract<PdfMeasurementMarkup, { kind: 'measure-count' }>,
  value: PdfMeasureValue,
  /** How far right of the first point its drawing reaches; default half the symbol. */
  reachMm = value.settings.countSizeMm / 2,
): MarkupTextPlacement {
  const first = markup.geometry.points[0]
  const fractions = drawnFractions(value)
  const layout = layoutStackedFraction(
    {
      text: measurementTextLines(value).join('\n'),
      heightMm: value.settings.textSizePt * MM_PER_POINT,
      weight: value.settings.textBold ? 'bold' : 'regular',
      italic: value.settings.textItalic,
      align: 'left',
      anchor: 'middle',
      ...labelFamily(value.settings),
    },
    fractions?.spans ?? [],
    fractions?.format ?? 'inline',
  )
  // At its default place; `measurementDrawing` moves it by `labelOffset` (LB17).
  const level = pageLevelRad(value.pageRotationDeg)
  return {
    layout,
    at: polar(first, reachMm + MEASURE_EXPORT_DRAWING.textGapMm, level),
    rotationRad: labelTextRotation(level, value.pageRotationDeg, markup.labelRotationDeg),
    color: value.settings.textColor,
  }
}

/**
 * A count's label as exported: its text beside the first point (`countTextPlacement`), moved by
 * `labelOffset` where the canvas draws it (LB17), with its leader when moved away (LB5, LB7).
 */
export function countLabelDrawing(
  markup: Extract<PdfMeasurementMarkup, { kind: 'measure-count' }>,
  value: PdfMeasureValue,
  reachMm = value.settings.countSizeMm / 2,
): Pick<MeasureDrawing, 'fills' | 'strokes' | 'texts'> {
  const placed = countTextPlacement(markup, value, reachMm)
  const offset = markup.labelOffset
  const textHeightMm = value.settings.textSizePt * MM_PER_POINT
  const place = offset ? labelPlaceOf(markup, { textHeightMm, countReachMm: reachMm }) : null
  if (!offset || !place)
    return { fills: labelBackgrounds(value.settings, [placed]), strokes: [], texts: [placed] }
  const moved = { ...placed, at: labelPoint(place, offset) }
  const box = placementsBox([moved])
  const leader = labelLeader(place, offset, {
    heightMm: 2 * box.halfHeightMm,
    leader: markup.labelLeader ?? value.settings.labelLeader ?? 'away',
    box,
    textHeightMm,
  })
  const drawn = leader
    ? labelLeaderDrawing(leader, value.settings.textColor)
    : { fills: [], strokes: [] }
  return {
    ...drawn,
    fills: [...labelBackgrounds(value.settings, [moved]), ...drawn.fills],
    texts: [moved],
  }
}

/** A sized count point's outline as a closed ring, page mm (a circle sampled as the export's arcs). */
export const countOutlineDrawnRing = (outline: CountFootprintOutline): Point2[] =>
  outline.kind === 'circle'
    ? arcPoints(outline.center, outline.radiusMm, 0, 2 * Math.PI).slice(0, -1)
    : outlineRing(outline)

/**
 * One sized count point drawn as its outline: stroked with the style's pen, filled only with a fill
 * color (never the on-screen tint). Also its ring.
 */
export function countOutlineDrawing(
  outline: CountFootprintOutline,
  style: PdfMarkupStyle,
): { drawing: MeasureDrawing; ring: Point2[] } {
  const ring = countOutlineDrawnRing(outline)
  const fills: MeasureFill[] = style.fillColor ? [{ rings: [ring], color: style.fillColor }] : []
  // The footprint's fill pattern, with or without a fill color.
  const patterns: MeasurePattern[] = style.fillPattern
    ? [{ rings: [ring], pattern: style.fillPattern }]
    : []
  const strokes: MeasureStroke[] =
    style.strokeColor && style.lineWidthMm > 0
      ? [
          {
            points: ring,
            closed: true,
            widthMm: style.lineWidthMm,
            patterned: true,
            color: style.strokeColor,
          },
        ]
      : []
  return {
    drawing: { fills, ...(patterns.length ? { patterns } : {}), strokes, texts: [] },
    ring,
  }
}

/** How far right of `point` an outline's ring reaches (where the count's label starts), mm. */
export const countOutlineReach = (ring: readonly Point2[], point: Point2): number =>
  Math.max(0, ...ring.map((p) => p.x - point.x))

/** One count symbol centered on `point`: filled with the fill color, else the stroke color. */
export function countSymbolDrawing(
  point: Point2,
  symbol: PdfCountSymbol,
  sizeMm: number,
  style: PdfMarkupStyle,
): MeasureDrawing {
  const h = sizeMm / 2
  const stroke = style.strokeColor
  const fill = style.fillColor ?? stroke
  const width = style.lineWidthMm
  const at = (x: number, y: number): Point2 => ({ x: point.x + x * h, y: point.y + y * h })
  const fills: MeasureFill[] = []
  const strokes: MeasureStroke[] = []
  const shape = (ring: Point2[]) => {
    // At the line's opacity whatever its color, as the canvas draws it (`drawCount`).
    if (fill) fills.push({ rings: [ring], color: fill, line: true })
    if (stroke && width > 0)
      strokes.push({ points: ring, closed: true, widthMm: width, patterned: false, color: stroke })
  }
  const lines = (...paths: Point2[][]) => {
    const color = stroke ?? fill
    if (!color) return
    for (const points of paths)
      strokes.push({
        points,
        closed: false,
        widthMm: Math.max(width, sizeMm / 8),
        patterned: false,
        color,
      })
  }
  switch (symbol) {
    case 'circle':
      shape(arcPoints(point, h, 0, 2 * Math.PI).slice(0, -1))
      break
    case 'square':
      shape([at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)])
      break
    case 'diamond':
      shape([at(0, -1), at(1, 0), at(0, 1), at(-1, 0)])
      break
    case 'triangle':
      shape([at(-1, -0.866), at(1, -0.866), at(0, 1)])
      break
    case 'check':
      lines([at(-1, 0), at(-0.3, -0.8), at(1, 0.9)])
      break
    case 'cross':
      lines([at(-1, -1), at(1, 1)], [at(-1, 1), at(1, -1)])
      break
  }
  return { fills, strokes, texts: [] }
}
