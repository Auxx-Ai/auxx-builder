/**
 * Placing sized counts: the rotation the next point of a Rectangular count takes, from the bar's
 * **Angle** (Space adds 90°) and, with **Align to linework** on, from the nearest straight PDF line
 * around the cursor (its angle modulo 90°, the Angle's quarter turn kept so Space still turns the
 * footprint on a skewed grid). The same alignment serves the turn grip of a placed point
 * (`countGripAlignment`).
 *
 * The bar's two values are remembered for the session (`appCountPlacementMemory`), as the other
 * tools' bar values, with the Detect switch. Detection plugs in as `PdfCountDetect`: given the
 * click, it supplies the point's center, angle and the size it found (`detectCountFootprint` over
 * the tab's linework). A size other than the condition's is a mismatch (SC9): the tool hands it to
 * the app (`withCountRequests`), which offers Use or Create condition. Pure but for the memory.
 */
import { PDF_CONTENT_SNAP, PDF_SIZED_COUNT } from '../../../../config/pdf-policy'
import type { Point2 } from '../../../../geometry/vec2'
import { normalizeRadians } from '../../../../units/angle'
import { measurementTypeOf } from '../../../measure/chain'
import {
  countFootprintOf,
  footprintMatch,
  type PdfCountFootprint,
} from '../../../measure/count-footprint'
import { detectFootprint, outlineFootprint } from '../../../measure/detect-footprint'
import { filledOutlineAt } from '../../../measure/detect-fill'
import { formatMeasureLength } from '../../../measure/format'
import { fallbackMeasureFormat, scaleAt } from '../../../measure/scale'
import type { PdfMeasureFormat } from '../../../model/calibration'
import type { PdfDocument } from '../../../model/document'
import type { PdfMarkup, PdfMeasurementMarkup } from '../../../model/markup'
import type { PdfMeasurementType } from '../../../model/measurement-type'
import type { PdfSnapContent } from '../../../snap/content'
import type { PdfHostedTool, PdfToolStep } from '../../common'
import { LINEWORK_CURVE, LINEWORK_HATCH, lineworkSegment } from '../../../view/linework-cache'

const QUARTER = Math.PI / 2

// ── The bar's values, remembered for the session ─────────────────────────────────────────────

/** The Count bar's placement values (SC8). */
export interface PdfCountPlacementValues {
  /** The Angle field, radians in [0, 2π); Space adds a quarter turn. */
  angleRad: number
  /** Align to linework. */
  align: boolean
  /** Detect from drawing: on by default. */
  detect: boolean
}

export interface PdfCountPlacementMemory {
  get(): PdfCountPlacementValues
  set(values: PdfCountPlacementValues): void
}

export const DEFAULT_COUNT_PLACEMENT: Readonly<PdfCountPlacementValues> = Object.freeze({
  angleRad: 0,
  align: false,
  detect: true,
})

/** A placement memory held in memory (`appCountPlacementMemory` is the app's, for the session). */
export function memoryCountPlacement(
  initial: Partial<PdfCountPlacementValues> = DEFAULT_COUNT_PLACEMENT,
): PdfCountPlacementMemory {
  let held = { ...DEFAULT_COUNT_PLACEMENT, ...initial }
  return {
    get: () => ({ ...held }),
    set: (values) => {
      held = { ...values }
    },
  }
}

/** The app's placement memory: the last Angle and Align of this session (not saved). */
export const appCountPlacementMemory: PdfCountPlacementMemory = memoryCountPlacement()

// ── Detection ────────────────────────────────────────────────────────────────────────

/** What a click asks the detection about. */
export interface PdfCountDetectQuery {
  document: PdfDocument
  content: PdfSnapContent | undefined
  pageId: string
  /** The clicked point (snapped), page mm. */
  point: Point2
  mmPerPixel: number
  /** The run's condition's footprint. */
  footprint: PdfCountFootprint
}

/** An outline found under a click: the point's center, its rotation and the real size found. */
export interface PdfCountDetection {
  center: Point2
  /** Radians; taken by a Rectangular count only. */
  rotationRad: number
  /** The real size found (SC9 compares it with the condition's). */
  footprint: PdfCountFootprint
  /** The outline found on the paper, page mm (the preview draws it); absent: not drawn. */
  outline?: Point2[]
}

/** Detect from drawing (SC8): an outline under the click, or null to place where clicked. */
export type PdfCountDetect = (query: PdfCountDetectQuery) => PdfCountDetection | null

/**
 * Detect from drawing over the tab's shown linework (`detectFootprint`, SC8, SC14): the smallest
 * closed circle or square-cornered quadrilateral under the click, segment ends joined within
 * `PDF_SIZED_COUNT.joinTolerancePx` on screen; a solid filled shape under the click counts too, and
 * one of the condition's size (either way round) within `PDF_SIZED_COUNT.fillReachPx` on screen
 * snaps the point when nothing is under it. Null while the page's linework is not ready.
 */
export const detectCountFootprint: PdfCountDetect = (query) => {
  const state = query.content?.linework?.(query.pageId) ?? null
  if (state?.status !== 'ready') return null
  const index = state.index
  return detectFootprint({
    document: query.document,
    pageId: query.pageId,
    index,
    point: query.point,
    joinToleranceMm: Math.max(
      PDF_CONTENT_SNAP.arcFitMm,
      PDF_SIZED_COUNT.joinTolerancePx * query.mmPerPixel,
    ),
    fill: (maxSizeMm, ratio) =>
      filledOutlineAt(index, query.point, {
        maxSizeMm,
        reachMm: PDF_SIZED_COUNT.fillReachPx * query.mmPerPixel,
        accept: (outline) => !!footprintMatch(outlineFootprint(outline, ratio), query.footprint),
      }),
  })
}

/**
 * The rotation a point on a detected outline takes for `footprint`: the outline's angle, turned
 * by 90° when the rectangle matches `footprint` the other way round (width and length swapped).
 * Null when the outline is no rectangle (the point then takes the bar's Angle).
 */
export function detectedRotation(
  detection: PdfCountDetection,
  footprint: PdfCountFootprint,
): number | null {
  if (detection.footprint.shape !== 'rectangular' || footprint.shape !== 'rectangular') return null
  return footprintMatch(detection.footprint, footprint) === 'turned'
    ? normalizeRadians(detection.rotationRad + QUARTER)
    : normalizeRadians(detection.rotationRad)
}

// ── A detected size the condition does not have (SC9) ────────────────────────────────────────

/** A point placed on an outline of another size than its condition's (SC9). */
export interface PdfCountMismatch {
  /** Which mismatch this is (the toast's choice names it; a newer one replaces it). */
  seq: number
  pageId: string
  /** The point's index in the run (always its last point while the mismatch holds). */
  pointIndex: number
  detection: PdfCountDetection
  /** The Count condition of that shape and size, or null: Create condition is offered. */
  matchTypeId: string | null
  /** The condition the point was placed with. */
  activeTypeId: string
  /** "The outline is …; <condition> is …." */
  message: string
  /** "Use C2 – 2′-0″ × 2′-0″" or "Create condition". */
  actionLabel: string
  /** The name Create condition gives the copy. */
  newName: string
}

/** The size of a footprint written in `format` (`Ø 1′-6″`, `1′-0″ × 2′-0″`). */
export function footprintSizeText(footprint: PdfCountFootprint, format: PdfMeasureFormat): string {
  const length = (mm: number) => formatMeasureLength(mm, format)
  return footprint.shape === 'round'
    ? `Ø ${length(footprint.diameterMm)}`
    : `${length(footprint.widthMm)} × ${length(footprint.lengthMm)}`
}

/** The first Count condition (in record order) other than `exceptId` whose footprint matches. */
export function countConditionMatching(
  document: PdfDocument,
  footprint: PdfCountFootprint,
  exceptId: string | null,
): PdfMeasurementType | null {
  for (const type of document.records.measurementTypes) {
    if (type.kind !== 'measure-count' || type.id === exceptId) continue
    const own = countFootprintOf(type)
    if (own && footprintMatch(footprint, own)) return type
  }
  return null
}

/**
 * The mismatch of a point placed on `detection` with condition `activeTypeId` (SC9), or null when
 * the outline matches the condition within `PDF_SIZED_COUNT.matchToleranceMm`.
 */
export function countMismatchOf(input: {
  document: PdfDocument
  pageId: string
  activeTypeId: string
  detection: PdfCountDetection
  pointIndex: number
  seq: number
}): PdfCountMismatch | null {
  const { document, detection } = input
  const active = document.records.measurementTypes.find((t) => t.id === input.activeTypeId)
  const own = active ? countFootprintOf(active) : null
  if (!active || !own || footprintMatch(detection.footprint, own)) return null
  const format =
    scaleAt(document, input.pageId, detection.center)?.format ?? fallbackMeasureFormat(document)
  const found = footprintSizeText(detection.footprint, format)
  const match = countConditionMatching(document, detection.footprint, active.id)
  const length = (mm: number) => formatMeasureLength(mm, format)
  const newName =
    detection.footprint.shape === 'round'
      ? `${length(detection.footprint.diameterMm)} round`
      : `${length(detection.footprint.widthMm)} × ${length(detection.footprint.lengthMm)} rectangular`
  const matchFootprint = match ? countFootprintOf(match) : null
  return {
    seq: input.seq,
    pageId: input.pageId,
    pointIndex: input.pointIndex,
    detection,
    matchTypeId: match?.id ?? null,
    activeTypeId: active.id,
    message: `The outline is ${found}; ${active.name} is ${footprintSizeText(own, format)}. The point has the condition’s size.`,
    actionLabel:
      match && matchFootprint
        ? `Use ${match.name} – ${footprintSizeText(matchFootprint, format)}`
        : 'Create condition',
    newName,
  }
}

/** What the Count tool hands to the app (`withCountRequests`). */
export type PdfCountRequest =
  /** A point was placed on an outline of another size: offer Use or Create condition (SC9). */
  | { kind: 'mismatch'; mismatch: PdfCountMismatch }
  /** The mismatch was answered, replaced or its run finished: its prompt goes. */
  | { kind: 'mismatch-gone' }

/** A step of the Count tool: a plain tool step that may carry a request for the app. */
export interface PdfCountToolStep<S> extends PdfToolStep<S> {
  request?: PdfCountRequest
}

/** The answer to a mismatch prompt as a typed value of `COUNT_CONDITION_FIELD`. */
export const countConditionChoice = (seq: number, typeId: string): string =>
  JSON.stringify({ seq, typeId })

/** The answer of a typed value, or null when it is none. */
export function parseCountConditionChoice(value: unknown): { seq: number; typeId: string } | null {
  if (typeof value !== 'string') return null
  try {
    const parsed = JSON.parse(value) as { seq?: unknown; typeId?: unknown }
    return typeof parsed.seq === 'number' && typeof parsed.typeId === 'string' && parsed.typeId
      ? { seq: parsed.seq, typeId: parsed.typeId }
      : null
  } catch {
    return null
  }
}

/**
 * The Count tool as the app hosts it: every step's request goes to `onRequest` (the app shows or
 * dismisses the mismatch prompt), the rest is unchanged.
 */
export function withCountRequests<S>(
  tool: PdfHostedTool<S>,
  onRequest: (request: PdfCountRequest) => void,
): PdfHostedTool<S> {
  return {
    ...tool,
    reduce: (state, event, context) => {
      const step = tool.reduce(state, event, context) as PdfCountToolStep<S>
      if (step.request) onRequest(step.request)
      return step
    },
  }
}

// ── Align to linework ────────────────────────────────────────────────────────────────────────

/**
 * The angle modulo 90° (radians in [0, π/2)) of the straight PDF line nearest `point` within
 * `radiusMm` on `pageId` (the shown linework, curves and hatching left out), or null when there is none or the
 * page's linework is not ready.
 */
export function lineworkAngleNear(
  content: PdfSnapContent | undefined,
  pageId: string,
  point: Point2,
  radiusMm: number,
): number | null {
  const state = content?.linework?.(pageId) ?? null
  if (state?.status !== 'ready' || !(radiusMm > 0)) return null
  const { index } = state
  for (const hit of index.nearestSegments(point, radiusMm)) {
    const segment = lineworkSegment(index.linework, hit.segment)
    // Hatching (a column's concrete pattern) never gives the angle: Detect leaves it out too.
    if (segment.flags & (LINEWORK_CURVE | LINEWORK_HATCH)) continue
    const dx = segment.b.x - segment.a.x
    const dy = segment.b.y - segment.a.y
    if (Math.hypot(dx, dy) < 1e-9) continue
    const angle = normalizeRadians(Math.atan2(dy, dx), QUARTER)
    return angle >= QUARTER - 1e-9 ? 0 : angle
  }
  return null
}

/**
 * How far from a point Align to linework looks, page mm: half the footprint's diagonal on the
 * paper at the scale under the point (a column's center lies that far from its own outline) or
 * `PDF_SIZED_COUNT.alignReachPx` on screen, whichever is larger.
 */
export function countAlignReachMm(
  document: PdfDocument,
  pageId: string,
  point: Point2,
  footprint: PdfCountFootprint,
  mmPerPixel: number,
): number {
  const screen = PDF_SIZED_COUNT.alignReachPx * mmPerPixel
  const scale = scaleAt(document, pageId, point)
  if (!scale || !(scale.ratio > 0)) return screen
  const realHalfDiagonal =
    footprint.shape === 'round'
      ? footprint.diameterMm / 2
      : Math.hypot(footprint.widthMm, footprint.lengthMm) / 2
  return Math.max(screen, (realHalfDiagonal / scale.ratio) * PDF_SIZED_COUNT.alignReachShare)
}

/** The line's angle (mod 90°) turned by the Angle's nearest quarter turn, in [0, 2π). */
export function alignedRotation(angleRad: number, lineRad: number): number {
  const quarters = ((Math.round(angleRad / QUARTER) % 4) + 4) % 4
  return normalizeRadians(lineRad + quarters * QUARTER)
}

/**
 * The rotation the next point of a run takes at `point` (SC8, SC13): 0 for a Round or Symbol
 * count; a Rectangular count's Angle, or with Align on the nearest line's angle (`alignedRotation`).
 */
export function nextCountRotation(input: {
  document: PdfDocument
  content: PdfSnapContent | undefined
  footprint: PdfCountFootprint | null
  values: PdfCountPlacementValues
  pageId: string
  point: Point2
  mmPerPixel: number
}): number {
  const { footprint, values } = input
  if (footprint?.shape !== 'rectangular') return 0
  const angle = normalizeRadians(values.angleRad)
  if (!values.align) return angle
  const reach = countAlignReachMm(
    input.document,
    input.pageId,
    input.point,
    footprint,
    input.mmPerPixel,
  )
  const line = lineworkAngleNear(input.content, input.pageId, input.point, reach)
  return line === null ? angle : alignedRotation(angle, line)
}

/**
 * Align to linework for a placed point's turn grip: the nearest line's angle (mod 90°) around
 * `center` of a Rectangular count, or null (another kind or shape, no line near).
 */
export function countGripAlignment(
  document: PdfDocument,
  content: PdfSnapContent | undefined,
  markup: PdfMarkup,
  center: Point2,
  mmPerPixel: number,
): number | null {
  if (markup.kind !== 'measure-count') return null
  const footprint = countFootprintOf(measurementTypeOf(document, markup as PdfMeasurementMarkup))
  if (footprint?.shape !== 'rectangular') return null
  const reach = countAlignReachMm(document, markup.pageId, center, footprint, mmPerPixel)
  return lineworkAngleNear(content, markup.pageId, center, reach)
}

/**
 * `radians` taken onto the nearest of `lineRad + k · 90°` when within
 * `PDF_SIZED_COUNT.alignGripSnapDeg` of it (the turn grip with Align on), else unchanged.
 */
export function snapToLineAngle(radians: number, lineRad: number): number {
  const offset = radians - lineRad
  const nearest = Math.round(offset / QUARTER) * QUARTER
  const tolerance = (PDF_SIZED_COUNT.alignGripSnapDeg * Math.PI) / 180
  return Math.abs(offset - nearest) <= tolerance ? lineRad + nearest : radians
}
