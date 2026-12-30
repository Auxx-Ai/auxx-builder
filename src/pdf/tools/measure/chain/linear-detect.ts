/**
 * Detect on a Linear band: the pair of parallel lines under the cursor as the run's beam. A filter
 * in front of the sketch session: the running Line's next point and its last placed point are moved
 * onto the beam, so hover, clicks, Space and bends all draw with the session as it is. The path
 * lies on the line of the run's justification, so the band covers the beam whichever way it is
 * drawn. Pure but for the page cache and the memory.
 */
import { PDF_LINEAR_DETECT } from '../../../../config/pdf-policy'
import type { Point2 } from '../../../../geometry/vec2'
import {
  BEAM_SEARCH,
  type BeamLineSet,
  type BeamStrip,
  beamLineSet,
  beamObstaclesOf,
  beamStripAt,
} from '../../../drawing/beam-edges'
import { bandFaceOffsets } from '../../../measure/band'
import { formatMeasureLength } from '../../../measure/format'
import { fallbackMeasureFormat, scaleAt } from '../../../measure/scale'
import type { PdfDocument } from '../../../model/document'
import type { PdfBandJustification, PdfMeasurementType } from '../../../model/measurement-type'
import type { PdfSnapContent } from '../../../snap/content'
import type { PdfHostedTool, PdfToolStep } from '../../common'
import { DEFAULT_DETECT_FOLLOW_OPTION, type DetectFollowOption } from './detect-follow-option'

// ── The bar's switch and Detect's option, remembered for the session ─────────────────────────

export interface PdfLinearDetectMemory {
  get(): boolean
  set(on: boolean): void
  /** The last option used, shared by drawing and Edit sketch. */
  option(): DetectFollowOption
  setOption(option: DetectFollowOption): void
}

/** A Detect memory held in memory (on by default; the option Follow line, DO8). */
export function memoryLinearDetect(
  initial = true,
  initialOption: DetectFollowOption = DEFAULT_DETECT_FOLLOW_OPTION,
) {
  let held = initial
  let option = initialOption
  return {
    get: () => held,
    set: (on: boolean) => {
      held = on
    },
    option: () => option,
    setOption: (next: DetectFollowOption) => {
      option = next
    },
  } satisfies PdfLinearDetectMemory
}

/** The app's: for the session, as Count's Detect. */
export const appLinearDetectMemory: PdfLinearDetectMemory = memoryLinearDetect()

// ── The beam at a point ──────────────────────────────────────────────────────────────────────

export interface PdfLinearDetectQuery {
  content: PdfSnapContent | undefined
  pageId: string
  point: Point2
  mmPerPixel: number
  /** The band's paper width and the page's scale at the point (real mm per paper mm). */
  widthMm: number
  ratio: number
}

/** A beam found: `matches` when it is the condition's width. */
export interface PdfLinearHit {
  strip: BeamStrip
  matches: boolean
  /** Whether a column stands at a point of the page. */
  columnAt?: (point: Point2) => boolean
}

export type PdfLinearDetect = (query: PdfLinearDetectQuery) => PdfLinearHit | null

const pageSets = new WeakMap<object, BeamLineSet>()

/**
 * The lines of a page, read once per linework: a cursor asks at every move. Reading the columns
 * can take most of a second on a full sheet, so they follow after the move that asked; until
 * then a run ends where its lines do.
 */
function lineSetOf(linework: Parameters<typeof beamLineSet>[0]): BeamLineSet {
  let set = pageSets.get(linework)
  if (!set) {
    const lines = beamLineSet(linework)
    set = lines
    pageSets.set(linework, lines)
    setTimeout(() => pageSets.set(linework, beamObstaclesOf(linework, lines)), 0)
  }
  return set
}

/** A fill or closed outline over `p` at most a few beam widths across: not a wall's long fill. */
function columnAt(set: BeamLineSet, p: Point2, widthMm: number): boolean {
  const most = widthMm * BEAM_SEARCH.maxColumnWidths
  return set.obstacleIndex
    .query({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y })
    .map((i) => set.obstacles[i].box)
    .some(
      (box) =>
        p.x >= box.minX &&
        p.x <= box.maxX &&
        p.y >= box.minY &&
        p.y <= box.maxY &&
        box.maxX - box.minX <= most &&
        box.maxY - box.minY <= most,
    )
}

/** The beam within reach of the cursor at the condition's width, else one of another under it. */
export function beamHitIn(
  set: BeamLineSet,
  query: Pick<PdfLinearDetectQuery, 'point' | 'mmPerPixel' | 'widthMm' | 'ratio'>,
): PdfLinearHit | null {
  const { point, widthMm, ratio } = query
  const tolerance = Math.max(
    PDF_LINEAR_DETECT.minToleranceMm,
    widthMm * PDF_LINEAR_DETECT.widthTolerance,
  )
  const reach = PDF_LINEAR_DETECT.reachPx * query.mmPerPixel
  const range = { min: widthMm - tolerance, max: widthMm + tolerance, target: widthMm }
  const own = beamStripAt(set, point, range, reach)
  if (own) return { strip: own, matches: true, columnAt: (p) => columnAt(set, p, own.t1 - own.t0) }
  const [lo, hi] = PDF_LINEAR_DETECT.otherWidthRangeMm
  // On a plan nearly any two parallel lines are a beam's width apart: only the pair the cursor is
  // between, long for its width and crossed by a column.
  const other = beamStripAt(set, point, { min: lo / ratio, max: hi / ratio }, 0, {
    minWidths: PDF_LINEAR_DETECT.otherMinWidths,
  })
  return other ? { strip: other, matches: false } : null
}

/** Detect over the tab's shown linework; null while the page's is not ready. */
export const detectBeam: PdfLinearDetect = (query) => {
  const state = query.content?.linework?.(query.pageId) ?? null
  if (state?.status !== 'ready') return null
  return beamHitIn(lineSetOf(state.index.linework), query)
}

// ── On the beam ──────────────────────────────────────────────────────────────────────────────

export const alongStrip = (strip: BeamStrip, p: Point2): number =>
  (p.x - strip.o.x) * strip.u.x + (p.y - strip.o.y) * strip.u.y

export const acrossStrip = (strip: BeamStrip, p: Point2): number =>
  (p.x - strip.o.x) * strip.n.x + (p.y - strip.o.y) * strip.n.y

const stripPoint = (strip: BeamStrip, s: number, t: number): Point2 => ({
  x: strip.o.x + strip.u.x * s + strip.n.x * t,
  y: strip.o.y + strip.u.y * s + strip.n.y * t,
})

/** Whether two finds are one beam: one direction, one axis. */
export function sameStrip(a: BeamStrip, b: BeamStrip): boolean {
  const axis = stripPoint(b, 0, (b.t0 + b.t1) / 2)
  return (
    Math.abs(a.u.x * b.u.y - a.u.y * b.u.x) < 1e-6 &&
    Math.abs(acrossStrip(a, axis) - (a.t0 + a.t1) / 2) < 1e-6
  )
}

/**
 * The offset across the frame of the path drawn along `sign` (+1 along `u`) whose band of `widthMm`
 * stands centered on the beam, whatever width the beam is drawn.
 */
function pathOffset(
  strip: BeamStrip,
  widthMm: number,
  justification: PdfBandJustification,
  sign: number,
): number {
  const faces = bandFaceOffsets(widthMm, justification)
  return (strip.t0 + strip.t1) / 2 - (sign * (faces.left - faces.right)) / 2
}

/** The position along the beam: a run's end within `endPx`, else the cursor's. */
export function stoppedAlong(strip: BeamStrip, s: number, mmPerPixel: number): number {
  let best = s
  let distance = PDF_LINEAR_DETECT.endPx * mmPerPixel
  for (const stop of strip.stops)
    if (Math.abs(stop - s) <= distance) {
      best = stop
      distance = Math.abs(stop - s)
    }
  return best
}

/** The point at `s` on the path's line. */
export const pathPoint = (
  strip: BeamStrip,
  s: number,
  widthMm: number,
  justification: PdfBandJustification,
  sign: number,
): Point2 => stripPoint(strip, s, pathOffset(strip, widthMm, justification, sign))

/**
 * The last placed point moved onto the path's line: where the segment before it crosses the line
 * at a bend, else straight across. Null when that is too far to be the same joint.
 */
export function seatedPoint(input: {
  strip: BeamStrip
  anchor: Point2
  before: Point2 | null
  widthMm: number
  justification: PdfBandJustification
  sign: number
  mmPerPixel: number
}): Point2 | null {
  const { strip, anchor, before } = input
  const offset = pathOffset(strip, input.widthMm, input.justification, input.sign)
  let seat = stripPoint(strip, alongStrip(strip, anchor), offset)
  if (before) {
    const dx = anchor.x - before.x
    const dy = anchor.y - before.y
    const length = Math.hypot(dx, dy)
    const rise = dx * strip.n.x + dy * strip.n.y
    if (length > 0) {
      const turn = Math.abs(rise) / length
      if (turn >= Math.sin((PDF_LINEAR_DETECT.turnDeg * Math.PI) / 180)) {
        const crossing = (offset - acrossStrip(strip, before)) / rise
        seat = { x: before.x + dx * crossing, y: before.y + dy * crossing }
      }
    }
  }
  const reach = Math.max(
    (strip.t1 - strip.t0) * PDF_LINEAR_DETECT.seatWidths,
    PDF_LINEAR_DETECT.seatPx * input.mmPerPixel,
  )
  return Math.hypot(seat.x - anchor.x, seat.y - anchor.y) <= reach ? seat : null
}

/**
 * The beam the run is on at a cursor: a locked one stays until the cursor stands in another beam
 * and out of it, or goes `releasePx` off its axis. `hit` is set when the beam is a new find.
 */
export function heldStrip(
  held: BeamStrip | null,
  hit: PdfLinearHit | null,
  point: Point2,
  mmPerPixel: number,
): { strip: BeamStrip; hit: PdfLinearHit | null } | null {
  if (!held) return hit ? { strip: hit.strip, hit } : null
  const inside = (strip: BeamStrip) => {
    const t = acrossStrip(strip, point)
    return t >= strip.t0 && t <= strip.t1
  }
  if (hit && !sameStrip(held, hit.strip) && inside(hit.strip) && !inside(held))
    return { strip: hit.strip, hit }
  const off = Math.abs(acrossStrip(held, point) - (held.t0 + held.t1) / 2)
  if (off <= (held.t1 - held.t0) / 2 + PDF_LINEAR_DETECT.releasePx * mmPerPixel)
    return { strip: held, hit: null }
  return hit ? { strip: hit.strip, hit } : null
}

/** The run holding `s`, or the nearest one to it (`s` on a column). */
export function stripRun(strip: BeamStrip, s: number): { from: number; to: number } {
  const offRun = (run: { s0: number; s1: number }) =>
    s < run.s0 ? run.s0 - s : s > run.s1 ? s - run.s1 : 0
  const run = strip.runs.reduce((best, item) => (offRun(item) < offRun(best) ? item : best))
  return { from: run.s0, to: run.s1 }
}

/** The run around `s` at the band's width, centered on the beam: the hover's ring. */
export function stripRing(strip: BeamStrip, s: number, widthMm: number): Point2[] {
  const { from, to } = stripRun(strip, s)
  const mid = (strip.t0 + strip.t1) / 2
  const low = mid - widthMm / 2
  const high = mid + widthMm / 2
  return [
    stripPoint(strip, from, low),
    stripPoint(strip, to, low),
    stripPoint(strip, to, high),
    stripPoint(strip, from, high),
  ]
}

// ── A beam of another width than the condition's ─────────────────────────────────────────────

/** A run saved by a click, as it was saved. */
export interface PdfLinearSavedRun {
  pageId: string
  points: Point2[]
  strip: BeamStrip
  from: number
  to: number
  justification: PdfBandJustification
  /** Real mm per paper mm where it lies. */
  ratio: number
}

export interface PdfLinearMismatch {
  seq: number
  /** The beam's real width, mm. */
  widthMm: number
  activeTypeId: string
  /** The band condition of that width, or null: Create condition is offered. */
  matchTypeId: string | null
  /** The run a click saved: the answer moves that Linear to the condition chosen. */
  saved?: PdfLinearSavedRun
  message: string
  actionLabel: string
  newName: string
}

/** The prompt of a beam `widthMm` wide placed with `active`, or null when it is its width. */
export function linearMismatchOf(input: {
  document: PdfDocument
  pageId: string
  at: Point2
  active: PdfMeasurementType
  widthMm: number
  ratio: number
  seq: number
}): PdfLinearMismatch | null {
  const { document, active, widthMm } = input
  const own = active.thicknessMm ?? 0
  const tolerance = Math.max(
    PDF_LINEAR_DETECT.minToleranceMm * input.ratio,
    own * PDF_LINEAR_DETECT.widthTolerance,
  )
  if (Math.abs(own - widthMm) <= tolerance) return null
  const format =
    scaleAt(document, input.pageId, input.at)?.format ?? fallbackMeasureFormat(document)
  const length = (mm: number) => formatMeasureLength(mm, format)
  const match = document.records.measurementTypes.find(
    (type) =>
      type.kind === 'measure-polylength' &&
      type.id !== active.id &&
      type.drawAs === 'band' &&
      type.thicknessMm !== undefined &&
      Math.abs(type.thicknessMm - widthMm) <= tolerance,
  )
  const newName = `${active.name} ${length(widthMm)}`
  return {
    seq: input.seq,
    widthMm,
    activeTypeId: active.id,
    matchTypeId: match?.id ?? null,
    message: `The beam is ${length(widthMm)} wide; ${active.name} is ${length(own)}.`,
    actionLabel: match ? `Use ${match.name} – ${length(match.thicknessMm!)}` : 'Create condition',
    newName,
  }
}

/** What the Linear tool hands to the app (`withLinearRequests`). */
export type PdfLinearRequest =
  | { kind: 'mismatch'; mismatch: PdfLinearMismatch }
  | { kind: 'mismatch-gone' }

export interface PdfLinearToolStep<S> extends PdfToolStep<S> {
  linearRequest?: PdfLinearRequest
}

/** The Linear tool as the app hosts it: every step's request goes to `onRequest`. */
export function withLinearRequests<S>(
  tool: PdfHostedTool<S>,
  onRequest: (request: PdfLinearRequest) => void,
): PdfHostedTool<S> {
  return {
    ...tool,
    reduce: (state, event, context) => {
      const step = tool.reduce(state, event, context) as PdfLinearToolStep<S>
      if (step.linearRequest) onRequest(step.linearRequest)
      return step
    },
  }
}
