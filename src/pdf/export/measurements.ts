/**
 * Measurement keys of the export (plan "Export" with the P3-d research note; brief P3-m): ISO
 * 32000-1 measure dictionaries (rectilinear `/Measure` with number formats), the measurement
 * annotations' geometry and intents (§12.5.6.7 and .9), the text a measurement writes to
 * `/Contents`, the page's `/VP` viewports from its page scale and scale regions, and the few keys
 * of Bluebeam's own that real Revu files show (`/PolyLineAngle`, `/MeasurementTypes`, `/Label`).
 *
 * Every measurement carries its own `/Measure` from the scale at its first point (`measureValue`),
 * so its value in a reader does not depend on the viewports. An uncalibrated measurement writes no
 * `/Measure` and "Not calibrated" in `/Contents`. Counts have no measure key in ISO 32000.
 */
import {
  type PDFArray,
  type PDFDict,
  type PDFDocument,
  PDFHexString,
  PDFName,
  type PDFPage,
  PDFString,
} from 'pdf-lib'
import type { Point2 } from '../../geometry/vec2'
import { MM2_PER_AREA_UNIT } from '../../units/area'
import { MM_PER_FOOT, MM_PER_INCH, MM_PER_US_SURVEY_FOOT, unitFamily } from '../../units/length'
import type { PdfAreaUnit, PdfCalibration } from '../model/calibration'
import type { PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasureEndMark, PdfMeasurementKind } from '../model/measurement'
import { arcBulges, flattenVertices } from '../model/polygon'
import { largestLoopIndex, REGION_LOOP_BULGES_KEY, REGION_LOOPS_KEY } from '../model/region'
import { measureLengthFormat, pdfScaleLabel } from '../measure/format'
import type { PdfMeasureValue } from '../measure/scale'
import { labelPrefixText } from '../model/label-text'
import { rgbOf } from './appearance'
import { arcPoints, MEASURE_EXPORT_DRAWING } from './measurement-drawing'
import type { PageSpace } from './page-space'

/** A text string: PDFDocEncoding when it fits, UTF-16 otherwise. */
export const pdfText = (value: string): PDFString | PDFHexString =>
  /^[\x20-\x7e]*$/.test(value) ? PDFString.of(value) : PDFHexString.fromText(value)

/** `/LE` names of the dimension end marks (the builder's terminators). */
export const PDF_END_MARK_NAMES: Readonly<Record<PdfMeasureEndMark, string>> = Object.freeze({
  arrow: 'ClosedArrow',
  tick: 'Slash',
  dot: 'Circle',
  none: 'None',
})

/** Unit labels of the area formats in `/A` (ASCII, as Acrobat writes them). */
const AREA_UNIT_TEXT: Readonly<Record<PdfAreaUnit, string>> = Object.freeze({
  ft2: 'sq ft',
  in2: 'sq in',
  yd2: 'sq yd',
  m2: 'sq m',
  cm2: 'sq cm',
  mm2: 'sq mm',
})

/** Name of the page scale's viewport. */
export const PAGE_SCALE_VIEWPORT_NAME = 'Page scale'

/** One ISO 32000 number format (table 263) before it is written. */
export interface PdfNumberFormat {
  /** The unit label. */
  U: string
  /** Conversion factor from the previous element's units (the first: from user space). */
  C: number
  /** `D` decimal, `F` fraction, `T` truncate to whole units. */
  F: 'D' | 'F' | 'T'
  /** Decimal: 10 to the number of places; fraction: the denominator. */
  D: number
}

/** The number formats of a scale's measure dictionary (`/X` and `/D` equal, `/A`, `/T`). */
export interface PdfMeasureFormats {
  /** The scale text (`1/4″ = 1′-0″`). */
  R: string
  X: PdfNumberFormat[]
  A: PdfNumberFormat[]
  T: PdfNumberFormat[]
}

const decimalsPrecision = (places: number | undefined) => 10 ** Math.max(0, Math.round(places ?? 0))

/**
 * The number formats of `calibration` for a page whose user space has `unitsPerMm` units per
 * paper mm: a real length per user unit of `ratio / unitsPerMm` mm, written in the scale's
 * length, area and angle formats.
 */
export function measureFormats(calibration: PdfCalibration, unitsPerMm: number): PdfMeasureFormats {
  const format = calibration.format
  const length = measureLengthFormat(format)
  const realMmPerUnit = calibration.ratio / unitsPerMm
  let X: PdfNumberFormat[]
  switch (length.displayUnits) {
    case 'imperial':
      X = [
        { U: 'ft', C: realMmPerUnit / MM_PER_FOOT, F: 'T', D: 1 },
        { U: 'in', C: 12, F: 'F', D: length.imperialDenominator ?? 16 },
      ]
      break
    case 'inches':
      X = [
        {
          U: 'in',
          C: realMmPerUnit / MM_PER_INCH,
          F: 'F',
          D: length.imperialDenominator ?? 16,
        },
      ]
      break
    case 'decimal-inches':
      X = [
        {
          U: 'in',
          C: realMmPerUnit / MM_PER_INCH,
          F: 'D',
          D: decimalsPrecision(length.decimalPlaces),
        },
      ]
      break
    case 'feet':
      X = [
        {
          U: 'ft',
          C: realMmPerUnit / MM_PER_FOOT,
          F: 'D',
          D: decimalsPrecision(length.decimalPlaces),
        },
      ]
      break
    case 'survey-feet':
      X = [
        {
          U: 'ft',
          C: realMmPerUnit / MM_PER_US_SURVEY_FOOT,
          F: 'D',
          D: decimalsPrecision(length.decimalPlaces),
        },
      ]
      break
    case 'meters':
      X = [{ U: 'm', C: realMmPerUnit / 1000, F: 'D', D: decimalsPrecision(length.decimalPlaces) }]
      break
    case 'metric': {
      const step = length.metricIncrementMm ?? 1
      const places = step >= 1 ? 0 : Math.ceil(-Math.log10(step) - 1e-9)
      X = [{ U: 'mm', C: realMmPerUnit, F: 'D', D: decimalsPrecision(places) }]
      break
    }
  }
  return {
    R: pdfScaleLabel(calibration.ratio, unitFamily(length.displayUnits)),
    X,
    A: [
      {
        U: AREA_UNIT_TEXT[format.areaUnit],
        C: (realMmPerUnit * realMmPerUnit) / MM2_PER_AREA_UNIT[format.areaUnit],
        F: 'D',
        D: decimalsPrecision(format.areaDecimals),
      },
    ],
    T: [{ U: '°', C: 1, F: 'D', D: decimalsPrecision(format.angleDecimals) }],
  }
}

/** The rectilinear measure dictionary (`/Type /Measure /Subtype /RL`) of a scale. */
export function measureDictionary(
  doc: PDFDocument,
  calibration: PdfCalibration,
  space: PageSpace,
): PDFDict {
  const formats = measureFormats(calibration, space.unitsPerMm)
  const array = (list: PdfNumberFormat[]) =>
    list.map((f) =>
      doc.context.obj({ Type: 'NumberFormat', U: pdfText(f.U), C: f.C, F: f.F, D: f.D }),
    )
  return doc.context.obj({
    Type: 'Measure',
    Subtype: 'RL',
    R: pdfText(formats.R),
    X: array(formats.X),
    D: array(formats.X),
    A: array(formats.A),
    T: array(formats.T),
  })
}

/** Labels of the quantities in `/Contents`, in order. */
const CONTENT_QUANTITIES = [
  ['length', 'Length'],
  ['area', 'Area'],
  ['wallArea', 'Wall area'],
  ['planArea', 'Plan area'],
  ['volume', 'Volume'],
  ['count', 'Count'],
  ['footprintArea', 'Footprint area'],
  ['footprintPerimeter', 'Perimeter'],
  ['contactArea', 'Contact area'],
  ['angle', 'Angle'],
  ['slope', 'Slope'],
  ['waste', 'Waste'],
] as const

/** The line a count's first point adds to `/Contents` for its own mark. */
export const COUNT_MARK_PREFIX = 'Mark: '

/** The names `/Contents` writes its quantity lines under, in order (read back by Import). */
export const CONTENT_QUANTITY_NAMES: readonly string[] = CONTENT_QUANTITIES.map(([, name]) => name)

/**
 * What a measurement writes to `/Contents`: its label's lines as shown (the main value when the
 * label is empty), each quantity on its own line, then the scale used. An uncalibrated measurement
 * writes its label only ("Not calibrated"). The quantities keep the measured value under a
 * dimension label without `[value]`.
 */
export function measurementContents(value: PdfMeasureValue): string {
  const lines = value.text.lines.length ? [...value.text.lines] : [value.text.main]
  if (value.scaled && !value.scale) return lines.join('\n')
  for (const [key, name] of CONTENT_QUANTITIES) {
    const text = value.text[key]
    if (text) lines.push(`${name}: ${text}`)
  }
  if (value.scale) lines.push(`Scale: ${value.text.scale}`)
  return lines.join('\n')
}

const flat = (points: readonly Point2[], space: PageSpace): number[] =>
  points.flatMap((p) => {
    const u = space.toUser(p)
    return [u.x, u.y]
  })

const polar = (center: Point2, radius: number, degrees: number): Point2 => {
  const t = (degrees * Math.PI) / 180
  return { x: center.x + radius * Math.cos(t), y: center.y + radius * Math.sin(t) }
}

/**
 * Bluebeam's `/MeasurementTypes` per kind, only where real Revu files show the value (PDF-4 plan;
 * read as bit flags: 128 a measurement, 1 area, 2 length, 1024 angle). Perimeter, radius, diameter,
 * arc length and count write none: no sample shows theirs, and a perimeter polygon carrying the
 * area value would read as an area.
 */
export const BLUEBEAM_MEASUREMENT_TYPES: Readonly<Partial<Record<PdfMeasurementKind, number>>> =
  Object.freeze({
    'measure-length': 130,
    'measure-polylength': 130,
    'measure-area': 129,
    'measure-angle': 1152,
  })

/** Bluebeam's own keys: `/MeasurementTypes` (above) and the label as `/Label` when there is one. */
function bluebeamEntries(
  markup: PdfMeasurementMarkup,
  value: PdfMeasureValue,
): Record<string, unknown> {
  const types = BLUEBEAM_MEASUREMENT_TYPES[markup.kind]
  // Bluebeam's `/Label`: the literal text before the value on the label's first line, without a
  // closing colon (`Wall: [value]` → `Wall`), so Revu shows `Wall: 12′-6″` as we do; none when the
  // first line does not start with text and then the value (no value, or the value first).
  // `/Contents` carries every line as shown (DE14).
  const label = labelPrefixText(value.settings.labelText)
  return {
    ...(types !== undefined ? { MeasurementTypes: types } : {}),
    ...(label ? { Label: pdfText(label) } : {}),
  }
}

/**
 * A measurement annotation's own keys (geometry, intent, end marks, `/Measure`, Bluebeam's
 * `/MeasurementTypes` and `/Label`), apart from the border and review keys `annotations.ts` writes
 * for every markup. Not for counts.
 */
export function measurementKindEntries(
  doc: PDFDocument,
  markup: PdfMeasurementMarkup,
  value: PdfMeasureValue,
  space: PageSpace,
): Record<string, unknown> {
  const u = space.unitsPerMm
  const mark = PDF_END_MARK_NAMES[value.settings.lineEnds]
  const measure = {
    ...(value.scale ? { Measure: measureDictionary(doc, value.scale, space) } : {}),
    ...bluebeamEntries(markup, value),
  }
  const interiorOf = (hex: string | null) => (hex ? { IC: rgbOf(hex) } : {})
  switch (markup.kind) {
    case 'measure-length': {
      const { a, b, offsetMm } = markup.geometry
      const gap = MEASURE_EXPORT_DRAWING.witnessGapMm
      return {
        L: flat([a, b], space),
        // Positive `/LL` is to the left of a → b, as Acrobat and PDFBox draw it (our offset's sign).
        LL: offsetMm * u,
        LLE: MEASURE_EXPORT_DRAWING.witnessExtensionMm * u,
        ...(Math.abs(offsetMm) > gap ? { LLO: gap * u } : {}),
        Cap: true,
        CP: 'Top',
        LE: [mark, mark],
        IT: 'LineDimension',
        ...interiorOf(markup.style.strokeColor),
        ...measure,
      }
    }
    case 'measure-polylength':
      return {
        Vertices: flat(flattenVertices(markup.geometry.points, false), space),
        ...arcBulges(markup.geometry.points),
        IT: 'PolyLineDimension',
        ...measure,
      }
    case 'measure-area':
    case 'measure-perimeter': {
      // A10: one annotation; `/Vertices` the largest outline, the other loops in our private keys
      // (read back by Import), every loop in the appearance, the whole markup's value.
      const loops = markup.geometry.loops
      const largest = largestLoopIndex(loops)
      const others = loops.filter((_, index) => index !== largest)
      return {
        Vertices: flat(flattenVertices(loops[largest], true), space),
        ...arcBulges(loops[largest]),
        ...(others.length
          ? {
              [REGION_LOOPS_KEY]: others.map((loop) => flat(flattenVertices(loop, true), space)),
              [REGION_LOOP_BULGES_KEY]: others.map((loop) => loop.map((v) => v.bulge ?? 0)),
            }
          : {}),
        IT: 'PolygonDimension',
        ...(markup.kind === 'measure-area' ? interiorOf(markup.style.fillColor) : {}),
        ...measure,
      }
    }
    case 'measure-angle': {
      const { vertex, a, b } = markup.geometry
      // Bluebeam's angle intent (not in ISO 32000): arm, vertex, arm.
      return { Vertices: flat([a, vertex, b], space), IT: 'PolyLineAngle', ...measure }
    }
    case 'measure-radius': {
      const { center, radiusMm, angleDeg } = markup.geometry
      return {
        L: flat([center, polar(center, radiusMm, angleDeg)], space),
        LE: ['None', mark],
        ...interiorOf(markup.style.strokeColor),
        ...measure,
      }
    }
    case 'measure-diameter': {
      const { center, radiusMm, angleDeg } = markup.geometry
      return {
        L: flat(
          [polar(center, radiusMm, angleDeg + 180), polar(center, radiusMm, angleDeg)],
          space,
        ),
        LE: [mark, mark],
        ...interiorOf(markup.style.strokeColor),
        ...measure,
      }
    }
    case 'measure-arc-length': {
      const { center, radiusMm, startDeg, sweepDeg } = markup.geometry
      const arc = arcPoints(
        center,
        radiusMm,
        (startDeg * Math.PI) / 180,
        (sweepDeg * Math.PI) / 180,
      )
      return { Vertices: flat(arc, space), ...measure }
    }
    case 'measure-count':
      return {}
  }
}

/** The page's `/MediaBox` as `[x0, y0, x1, y1]`. */
function mediaBox(page: PDFPage): [number, number, number, number] {
  const { x, y, width, height } = page.getMediaBox()
  return [
    Math.min(x, x + width),
    Math.min(y, y + height),
    Math.max(x, x + width),
    Math.max(y, y + height),
  ]
}

/**
 * Writes the page's `/VP` from its calibrations (ISO 32000 §12.9.2): the page scale first as a
 * viewport over the media box, then each scale region as its outline's bounding box (viewports are
 * rectangles: a polygon region exports as its box, plan known limit). Readers take the last
 * viewport holding a point, so regions win over the page scale. Nothing is written for a page
 * without calibrations (a `/VP` of the source file stays); with calibrations, ours replace it.
 */
export function writePageViewports(
  doc: PDFDocument,
  page: PDFPage,
  calibrations: readonly PdfCalibration[],
  space: PageSpace,
): PDFArray | null {
  if (!calibrations.length) return null
  const ordered = [
    ...calibrations.filter((c) => !c.region),
    ...calibrations.filter((c) => c.region),
  ]
  const viewports = ordered.map((calibration) => {
    let bbox: number[]
    if (calibration.region) {
      const xs = calibration.region.outline.map((p) => p.x)
      const ys = calibration.region.outline.map((p) => p.y)
      bbox = space.rectOf({
        minX: Math.min(...xs),
        minY: Math.min(...ys),
        maxX: Math.max(...xs),
        maxY: Math.max(...ys),
      })
    } else bbox = mediaBox(page)
    return doc.context.obj({
      Type: 'Viewport',
      BBox: bbox,
      Name: pdfText(calibration.region?.name ?? PAGE_SCALE_VIEWPORT_NAME),
      Measure: measureDictionary(doc, calibration, space),
    })
  })
  const array = doc.context.obj(viewports)
  page.node.set(PDFName.of('VP'), array)
  return array
}
