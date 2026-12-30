/**
 * The rulers of a page tile, pure. No React, no store: the component (`rulers.tsx`) and the
 * guide-line badges read these.
 *
 * **Readings.** A ruler reads a page in paper mm from the page's ruler origin (RG3; absent: the
 * page's top left as shown), along the screen: the top ruler grows to the right, the left ruler
 * downwards, whatever the page's and the view's rotation (`rulerFrame`, `rulerReading`).
 *
 * **Scale.** What the numbers are in (RG2, `rulerScaleAt`): real units of the calibration under the
 * cursor (a scale region inside its outline, else the page scale) unless the page's rulers are set to
 * Paper; paper units (the frame's mm or in) where nothing is calibrated. A real reading is the paper
 * reading times the calibration's ratio, so the origin stays where it is when the scale changes.
 *
 * **Ticks.** `rulerTicks` lays out the ticks of one ruler for the zoom: the labelled step is the
 * smallest of 1, 2, 5 × 10ⁿ units (feet and inches: 1/16″ … 6″, 1′, 2′, 5′, 10′ …) whose labels are
 * at least `RULER_LABEL_MIN_PX` apart, with minor ticks in between where they are at least
 * `RULER_MINOR_MIN_PX` apart.
 *
 * **API for other packages:** `formatRulerDistance(paperMm, scale)` writes a page-mm distance in
 * the rulers' current units (the guide lines' location badges), with `rulerScaleAt` to get the
 * scale and `rulerFrame` / `rulerReading` for the distance from the origin. For guide lines, at the
 * end of this file: `rulerPartAt(clientX, clientY)` (which ruler part is under a point: a guide
 * line dropped back on a ruler is deleted, RG7) and `pdfRulerExtents.set(presentationId, owner,
 * extents | null)` (intervals shown on the rulers: a dragged item's extent, a selected guide line's
 * mark; per owner key; selected markups are shown by the rulers themselves). The press that starts
 * a guide-line drag reaches `PdfPaneRulers.onRulerDragStart` (`rulers-overlay.tsx`).
 */
import { type Point2, sub } from '../../geometry/vec2'
import {
  type LengthUnits,
  MM_PER_FOOT,
  MM_PER_INCH,
  MM_PER_US_SURVEY_FOOT,
} from '../../units/length'
import type { PdfDisplayUnits } from '../app/format'
import { formatPdfLength } from '../app/format'
import { calibrationsOnPage } from '../measure/calibrations-on-page'
import { formatMeasureLength, measureLengthFormat } from '../measure/format'
import type { PdfCalibration } from '../model/calibration'
import type { PdfDocument, PdfPage } from '../model/document'
import { pageRulerOrigin, pageRulerUnits } from '../model/guide-line'
import { pointInPolygon } from '../model/polygon'
import type { PdfCamera } from '../workspace/contracts'
import {
  cssPxPerMm,
  type PageFrameOf,
  type PageSlot,
  type PageStack,
  pageIndexAt,
  screenToStack,
  stackToPageMm,
  type ViewportSize,
} from './page-layout'

/** The rulers' thickness, CSS px: the canvas is inset by it on the top and the left. */
export const RULER_SIZE_PX = 18
/** Labelled ticks are at least this far apart, CSS px. */
export const RULER_LABEL_MIN_PX = 56
/** Minor ticks are at least this far apart, CSS px (else none between the labelled ones). */
export const RULER_MINOR_MIN_PX = 6
/** At most this many ticks per ruler (a guard against a degenerate scale). */
const RULER_TICKS_MAX = 2000

// ── Units ────────────────────────────────────────────────────────────────────────────────────────

/** How a ruler writes its numbers: a decimal unit, or feet and inches. */
export type RulerUnitSpec =
  | { kind: 'decimal'; mmPerUnit: number; suffix: string }
  | { kind: 'feet-inches' }

const DECIMAL_SPECS: Readonly<Record<Exclude<LengthUnits, 'imperial'>, RulerUnitSpec>> = {
  inches: { kind: 'decimal', mmPerUnit: MM_PER_INCH, suffix: 'in' },
  'decimal-inches': { kind: 'decimal', mmPerUnit: MM_PER_INCH, suffix: 'in' },
  metric: { kind: 'decimal', mmPerUnit: 1, suffix: 'mm' },
  meters: { kind: 'decimal', mmPerUnit: 1000, suffix: 'm' },
  feet: { kind: 'decimal', mmPerUnit: MM_PER_FOOT, suffix: 'ft' },
  'survey-feet': { kind: 'decimal', mmPerUnit: MM_PER_US_SURVEY_FOOT, suffix: 'usft' },
}

/** The ruler units of a calibration's length units. */
export const rulerUnitSpec = (units: LengthUnits): RulerUnitSpec =>
  units === 'imperial' ? { kind: 'feet-inches' } : DECIMAL_SPECS[units]

/** The ruler units of the frame's paper units. */
export const paperRulerUnitSpec = (units: PdfDisplayUnits): RulerUnitSpec =>
  units === 'mm'
    ? { kind: 'decimal', mmPerUnit: 1, suffix: 'mm' }
    : { kind: 'decimal', mmPerUnit: MM_PER_INCH, suffix: 'in' }

/** The short unit name shown in the corner square ("ft-in", "mm", "in"…). */
export const rulerUnitName = (spec: RulerUnitSpec): string =>
  spec.kind === 'feet-inches' ? 'ft-in' : spec.suffix

// ── Scale ────────────────────────────────────────────────────────────────────────────────────────

/** What a page's rulers read now (RG2). */
export type RulerScale =
  | { kind: 'paper'; units: PdfDisplayUnits }
  | { kind: 'real'; calibration: PdfCalibration }

/** Real mm per paper mm of a scale (1 on paper). */
export const rulerScaleRatio = (scale: RulerScale): number =>
  scale.kind === 'real' ? scale.calibration.ratio : 1

/** The units a scale's numbers are written in. */
export const rulerScaleSpec = (scale: RulerScale): RulerUnitSpec =>
  scale.kind === 'real'
    ? rulerUnitSpec(measureLengthFormat(scale.calibration.format).displayUnits)
    : paperRulerUnitSpec(scale.units)

/**
 * The calibration the rulers read at `point` of page `pageId` (page mm): the scale region whose
 * outline holds it, else the page scale; with no point the page scale. Null: not calibrated.
 */
export function rulerCalibrationAt(
  calibrations: readonly PdfCalibration[],
  pageId: string,
  point: Point2 | null,
): PdfCalibration | null {
  let pageScale: PdfCalibration | null = null
  for (const calibration of calibrationsOnPage(calibrations, pageId)) {
    if (!calibration.region) pageScale ??= calibration
    else if (point && pointInPolygon(point, calibration.region.outline) !== 'outside')
      return calibration
  }
  return pageScale
}

/**
 * What the rulers of `page` read at `point` (RG2): Paper when the page's rulers are set to paper or
 * nothing is calibrated there, else the calibration's real units.
 */
export function rulerScaleAt(
  document: Pick<PdfDocument, 'records'>,
  page: Pick<PdfPage, 'id' | 'rulerUnits'>,
  point: Point2 | null,
  paperUnits: PdfDisplayUnits,
): RulerScale {
  if (pageRulerUnits(page) === 'paper') return { kind: 'paper', units: paperUnits }
  const calibration = rulerCalibrationAt(document.records.calibrations, page.id, point)
  return calibration ? { kind: 'real', calibration } : { kind: 'paper', units: paperUnits }
}

/**
 * A distance in page (paper) mm as the rulers read it with `scale`: real lengths in the
 * calibration's format (`24′-0″`), paper lengths in the frame's units (`12.5 mm`, `0.49 in`). Signed.
 */
export function formatRulerDistance(paperMm: number, scale: RulerScale): string {
  return scale.kind === 'real'
    ? formatMeasureLength(paperMm * scale.calibration.ratio, scale.calibration.format)
    : formatPdfLength(paperMm, scale.units)
}

// ── Steps and ticks ──────────────────────────────────────────────────────────────────────────────

/** A ruler's labelled and minor step, in the ruler's value mm (real mm, or paper mm on paper). */
export interface RulerStep {
  majorMm: number
  minorMm: number
}

/** The divisions of a decimal step by its mantissa (1, 2 or 5), the finest first. */
const DECIMAL_DIVISIONS: Readonly<Record<1 | 2 | 5, readonly number[]>> = {
  1: [10, 5, 2],
  2: [4, 2],
  5: [5],
}

/** Feet-and-inches steps below 10′, in inches, with their divisions (the finest first). */
const FEET_INCH_STEPS: readonly { inches: number; divisions: readonly number[] }[] = [
  { inches: 1 / 16, divisions: [] },
  { inches: 1 / 8, divisions: [2] },
  { inches: 1 / 4, divisions: [2] },
  { inches: 1 / 2, divisions: [2] },
  { inches: 1, divisions: [16, 8, 4, 2] },
  { inches: 2, divisions: [2] },
  { inches: 3, divisions: [3] },
  { inches: 6, divisions: [6, 2] },
  { inches: 12, divisions: [12, 4, 2] },
  { inches: 24, divisions: [2] },
  { inches: 60, divisions: [5] },
]

function withMinor(
  majorMm: number,
  divisions: readonly number[],
  pxPerMm: number,
  minorMinPx: number,
) {
  const division = divisions.find((n) => (majorMm / n) * pxPerMm >= minorMinPx)
  return { majorMm, minorMm: division ? majorMm / division : majorMm }
}

/**
 * The step of a ruler at `pxPerMm` (CSS px per value mm): the smallest labelled step at least
 * `labelMinPx` apart, and the finest division of it at least `minorMinPx` apart.
 */
export function rulerStep(
  spec: RulerUnitSpec,
  pxPerMm: number,
  labelMinPx = RULER_LABEL_MIN_PX,
  minorMinPx = RULER_MINOR_MIN_PX,
): RulerStep {
  if (!(pxPerMm > 0) || !Number.isFinite(pxPerMm)) return { majorMm: 1, minorMm: 1 }
  if (spec.kind === 'feet-inches') {
    for (const step of FEET_INCH_STEPS) {
      const mm = step.inches * MM_PER_INCH
      if (mm * pxPerMm >= labelMinPx) return withMinor(mm, step.divisions, pxPerMm, minorMinPx)
    }
    // From 10′: 1, 2, 5 × 10ⁿ feet.
    return decimalStep(MM_PER_FOOT, pxPerMm, labelMinPx, minorMinPx, 1)
  }
  return decimalStep(spec.mmPerUnit, pxPerMm, labelMinPx, minorMinPx)
}

function decimalStep(
  mmPerUnit: number,
  pxPerMm: number,
  labelMinPx: number,
  minorMinPx: number,
  minExponent = Number.NEGATIVE_INFINITY,
): RulerStep {
  const unitsAtLabel = labelMinPx / (pxPerMm * mmPerUnit)
  let exponent = Math.max(minExponent, Math.floor(Math.log10(unitsAtLabel)))
  for (;;) {
    for (const mantissa of [1, 2, 5] as const) {
      const units = mantissa * 10 ** exponent
      const mm = units * mmPerUnit
      if (mm * pxPerMm >= labelMinPx * (1 - 1e-9))
        return withMinor(mm, DECIMAL_DIVISIONS[mantissa], pxPerMm, minorMinPx)
    }
    exponent += 1
  }
}

/** One tick of a ruler: its place along the ruler (CSS px from its start) and its label. */
export interface RulerTick {
  px: number
  major: boolean
  /** The labelled ticks' text; null on minor ticks. */
  label: string | null
}

/**
 * The ticks of a ruler `lengthPx` long whose start reads `valueAtStart` (value mm) and that shows
 * `pxPerMm` CSS px per value mm, values growing along the ruler.
 */
export function rulerTicks(input: {
  spec: RulerUnitSpec
  valueAtStart: number
  pxPerMm: number
  lengthPx: number
  labelMinPx?: number
  minorMinPx?: number
}): RulerTick[] {
  const { spec, valueAtStart, pxPerMm, lengthPx } = input
  if (!(pxPerMm > 0) || !Number.isFinite(valueAtStart) || !(lengthPx > 0)) return []
  const step = rulerStep(spec, pxPerMm, input.labelMinPx, input.minorMinPx)
  const ticks: RulerTick[] = []
  const first = Math.floor(valueAtStart / step.minorMm)
  const last = Math.ceil((valueAtStart + lengthPx / pxPerMm) / step.minorMm)
  for (let k = first; k <= last && ticks.length < RULER_TICKS_MAX; k++) {
    const value = k * step.minorMm
    const px = (value - valueAtStart) * pxPerMm
    if (px < -0.5 || px > lengthPx + 0.5) continue
    const ratio = value / step.majorMm
    const major = Math.abs(ratio - Math.round(ratio)) < 1e-6
    ticks.push({
      px,
      major,
      label: major ? formatRulerLabel(spec, Math.round(ratio) * step.majorMm, step.majorMm) : null,
    })
  }
  return ticks
}

const trimmed = (value: number, digits: number) => {
  const text = value.toFixed(Math.max(0, Math.min(10, digits)))
  return text.includes('.') ? text.replace(/\.?0+$/, '') : text
}

/** A labelled tick's text: bare numbers in a decimal unit, `10′`, `5′-6″`, `1/2″` in feet and inches. */
export function formatRulerLabel(spec: RulerUnitSpec, valueMm: number, stepMm: number): string {
  if (spec.kind === 'decimal') {
    const stepUnits = stepMm / spec.mmPerUnit
    const digits = Math.max(0, Math.ceil(-Math.log10(stepUnits) - 1e-9))
    const text = trimmed(valueMm / spec.mmPerUnit, digits)
    return text === '-0' ? '0' : text
  }
  const sixteenths = Math.round((Math.abs(valueMm) / MM_PER_INCH) * 16)
  if (sixteenths === 0) return '0'
  const sign = valueMm < 0 ? '-' : ''
  const feet = Math.floor(sixteenths / (12 * 16))
  const rest = sixteenths % (12 * 16)
  const inches = Math.floor(rest / 16)
  const fraction = fractionText(rest % 16)
  const inchText = `${inches || !fraction ? inches : ''}${inches && fraction ? ' ' : ''}${fraction}″`
  if (!feet) return `${sign}${inchText}`
  if (!rest) return `${sign}${feet}′`
  return `${sign}${feet}′-${inchText}`
}

function fractionText(sixteenths: number): string {
  if (!sixteenths) return ''
  let numerator = sixteenths
  let denominator = 16
  while (numerator % 2 === 0) {
    numerator /= 2
    denominator /= 2
  }
  return `${numerator}/${denominator}`
}

// ── The page the rulers read and its frame ───────────────────────────────────────────────────────

/** A page's ruler frame: its origin and the page-mm directions of screen right and down. */
export interface RulerFrame {
  pageId: string
  slot: PageFrameOf
  /** The ruler origin, page mm (the saved one, else the page's top left as shown). */
  origin: Point2
  /** Unit vector in page mm pointing to the screen's right (the top ruler's direction). */
  right: Point2
  /** Unit vector in page mm pointing down the screen (the left ruler's direction). */
  down: Point2
}

/** The page's top left as shown (the default ruler origin, RG3), page mm. */
export const rulerDefaultOrigin = (slot: PageFrameOf): Point2 =>
  stackToPageMm(slot, { x: slot.left, y: slot.top })

/** The ruler frame of the page in `slot` with its saved origin (`pageRulerOrigin`), or the default. */
export function rulerFrame(
  slot: PageFrameOf & { pageId: string },
  page?: Pick<PdfPage, 'rulerOrigin'> | null,
): RulerFrame {
  const at = (x: number, y: number) => stackToPageMm(slot, { x: slot.left + x, y: slot.top - y })
  const zero = at(0, 0)
  return {
    pageId: slot.pageId,
    slot,
    origin: (page && pageRulerOrigin(page)) ?? zero,
    right: sub(at(1, 0), zero),
    down: sub(at(0, 1), zero),
  }
}

/** Where a page point reads on the rulers: paper mm from the origin, along screen right and down. */
export function rulerReading(frame: RulerFrame, point: Point2): Point2 {
  const d = sub(point, frame.origin)
  return {
    x: d.x * frame.right.x + d.y * frame.right.y,
    y: d.x * frame.down.x + d.y * frame.down.y,
  }
}

/** The page point (page mm) at a ruler reading: `rulerReading`'s inverse. */
export function pagePointAtReading(frame: RulerFrame, reading: Point2): Point2 {
  return {
    x: frame.origin.x + reading.x * frame.right.x + reading.y * frame.down.x,
    y: frame.origin.y + reading.x * frame.right.y + reading.y * frame.down.y,
  }
}

/** A pane pixel (origin the canvas's top left) in page mm of the frame's page. */
export function rulerPagePoint(
  frame: RulerFrame,
  camera: PdfCamera,
  viewport: ViewportSize,
  pixel: { x: number; y: number },
): Point2 {
  return stackToPageMm(frame.slot, screenToStack(camera, viewport, pixel))
}

/**
 * What the rulers show of the pane, paper mm: the reading at the canvas's left edge (`x0`, top
 * ruler) and top edge (`y0`, left ruler), and CSS px per paper mm.
 */
export interface RulerAxes {
  x0: number
  y0: number
  pxPerMm: number
}

export function rulerAxes(frame: RulerFrame, camera: PdfCamera, viewport: ViewportSize): RulerAxes {
  const reading = rulerReading(frame, rulerPagePoint(frame, camera, viewport, { x: 0, y: 0 }))
  return { x0: reading.x, y0: reading.y, pxPerMm: cssPxPerMm(camera.zoom) }
}

/** A reading as a pane pixel (origin the canvas's top left). */
export const readingToPane = (axes: RulerAxes, reading: Point2): { x: number; y: number } => ({
  x: (reading.x - axes.x0) * axes.pxPerMm,
  y: (reading.y - axes.y0) * axes.pxPerMm,
})

/**
 * Something shown on the rulers (RG4): an interval along the page's x and / or y axis, page mm
 * (unrotated page). A selection's bounds give both; a vertical guide line only `x` (a mark on the
 * ruler that runs along page x), a horizontal one only `y`.
 */
export interface RulerExtent {
  pageId: string
  x?: readonly [number, number]
  y?: readonly [number, number]
}

/**
 * Where an extent lies on the two rulers, as readings (`top` along screen right, `left` along screen
 * down); null on a ruler that its intervals do not cross (a page axis the ruler does not run along).
 */
export function rulerExtentReadings(
  frame: RulerFrame,
  extent: Pick<RulerExtent, 'x' | 'y'>,
): { top: [number, number] | null; left: [number, number] | null } {
  const along = (direction: Point2): [number, number] | null => {
    // Each ruler runs along one page axis (rotations are quarter turns).
    const onX = Math.abs(direction.x) > 0.5
    const interval = onX ? extent.x : extent.y
    if (!interval) return null
    const sign = onX ? Math.sign(direction.x) : Math.sign(direction.y)
    const base = onX ? frame.origin.x : frame.origin.y
    const a = (interval[0] - base) * sign
    const b = (interval[1] - base) * sign
    return [Math.min(a, b) + 0, Math.max(a, b) + 0]
  }
  return { top: along(frame.right), left: along(frame.down) }
}

/**
 * The page the rulers measure (RG1): the page under `cursor` (a pane pixel) when given, else the
 * page `currentPageId` names, else the first shown page; null without pages.
 */
export function rulerPageAt(
  stack: PageStack,
  camera: PdfCamera,
  viewport: ViewportSize,
  cursor: { x: number; y: number } | null,
  currentPageId: string | null,
): PageSlot | null {
  if (cursor) {
    const slot = stack.slots[pageIndexAt(stack, screenToStack(camera, viewport, cursor))]
    if (slot) return slot
  }
  return (
    (currentPageId !== null ? stack.byId.get(currentPageId) : undefined) ?? stack.slots[0] ?? null
  )
}

// ── Interface for guide lines ────────────────────────────────────────────────────────── Not pure:
// a DOM lookup and a small store shared with the rulers overlay (`rulers-overlay.tsx`).

/** A ruler strip: the top one (horizontal guide lines) or the left one (vertical ones). */
export type PdfRulerEdge = 'top' | 'left'
/** A part of the rulers under a point. */
export type PdfRulerPart = PdfRulerEdge | 'corner'

/** The attribute every ruler part carries, with its part as the value. */
export const PDF_RULER_ATTRIBUTE = 'data-pdf-ruler'

/**
 * Which ruler part is under a client point of `doc` (the pointer event's document), or null
 * (`elementsFromPoint`).
 */
export function rulerPartAt(doc: Document, clientX: number, clientY: number): PdfRulerPart | null {
  if (!doc.elementsFromPoint) return null
  for (const element of doc.elementsFromPoint(clientX, clientY)) {
    const part = element.closest(`[${PDF_RULER_ATTRIBUTE}]`)?.getAttribute(PDF_RULER_ATTRIBUTE)
    if (part === 'top' || part === 'left' || part === 'corner') return part
  }
  return null
}

// ── Extents shown on the rulers (RG4) ────────────────────────────────────────────────────────────

/** Extents shown on a presentation's rulers, per owner; read by the rulers without rendering. */
export interface PdfRulerExtents {
  set(presentationId: string, owner: string, extents: readonly RulerExtent[] | null): void
  get(presentationId: string): readonly RulerExtent[]
  subscribe(presentationId: string, listener: () => void): () => void
}

export function createPdfRulerExtents(): PdfRulerExtents {
  const byPresentation = new Map<string, Map<string, readonly RulerExtent[]>>()
  const listeners = new Map<string, Set<() => void>>()
  return {
    set(presentationId, owner, extents) {
      let owners = byPresentation.get(presentationId)
      if (!extents?.length) {
        if (!owners?.delete(owner)) return
        if (!owners.size) byPresentation.delete(presentationId)
      } else {
        owners ??= new Map()
        byPresentation.set(presentationId, owners)
        if (owners.get(owner) === extents) return
        owners.set(owner, extents)
      }
      for (const listener of [...(listeners.get(presentationId) ?? [])]) listener()
    },
    get(presentationId) {
      const owners = byPresentation.get(presentationId)
      return owners ? [...owners.values()].flat() : []
    },
    subscribe(presentationId, listener) {
      let set = listeners.get(presentationId)
      if (!set) {
        set = new Set()
        listeners.set(presentationId, set)
      }
      set.add(listener)
      return () => {
        set.delete(listener)
        if (!set.size && listeners.get(presentationId) === set) listeners.delete(presentationId)
      }
    },
  }
}

/** The app's ruler extents. */
export const pdfRulerExtents = createPdfRulerExtents()
