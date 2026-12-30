/**
 * Guide lines and ruler settings of a PDF document (PDF schema 47). Named **guide lines**, never
 * "guides" (RG6: the takeoff guides own that word, `src/pdf/guides/`). Pure: no React, no store, no
 * editor imports.
 *
 * **Saved shape.** `PdfDocument.records.guideLines` (present only with at least one, as the other
 * optional record lists) holds `PdfGuideLine`s; each belongs to one page (RG9). A page may save
 * `rulerOrigin` (RG3) and `rulerUnits` (RG2), absent meaning "none" (the plan's `null`). All in page
 * mm of the unrotated page, origin lower left, Y up (`document.ts`): a guide line pulled from the top
 * ruler of a page shown turned 90° is saved vertical.
 *
 * **Direction.** `'horizontal'` (the line y = `point.y`), `'vertical'` (x = `point.x`) or
 * `{ angle }` (degrees counterclockwise from +X, in [0, 180); RGL-6, Guide from line, not created
 * yet: commands refuse an angled result with `GUIDE_LINE_ANGLED_MESSAGE` until then). A horizontal
 * or vertical line saves its point with the other coordinate 0 (`normalizedGuideLine`), so its
 * position is one number (`guideLinePosition`).
 *
 * **API for the later packages** (all pure):
 * - Types and constants: `PdfGuideLine`, `PdfGuideLineDirection`, `PdfRulerUnits`,
 *   `PDF_RULER_UNITS`, `GUIDE_LINE_NAME_MAX`, `GUIDE_LINE_TOLERANCE_MM`.
 * - Reading: `guideLinesOf(document)`, `guideLinesOnPage(document, pageId)`,
 *   `pageRulerOrigin(page)`, `pageRulerUnits(page)`, `isAxisGuideLine(line)`.
 * - Geometry: `guideLineAlong(direction)` (unit vector along), `guideLineNormal(direction)` (unit
 *   normal: +Y for horizontal, +X for vertical), `guideLinePosition(line)` (signed distance of the
 *   line from the page origin along its normal: y of a horizontal, x of a vertical),
 *   `guideLineOffset(line, point)` (signed distance of a point from the line along the normal),
 *   `guideLineFoot(line, point)` (the point of the line nearest a point),
 *   `guideLineSegment(line, page)` (the line clipped to the page box, or null when it misses it),
 *   `sameGuideLine(a, b)`.
 * - New lines: `createGuideLine(input)`, `normalizedGuideLine(line)`, `movedGuideLine(line,
 *   delta)`, `guideLineAtPosition(line, position)`, `turnedGuideLine(line, about, quarterTurns)`,
 *   `flippedGuideLine(line, about)`, `guideLinesCopiedToPages(lines, pageIds, newId, existing)`.
 * - Validation: `guideLineListErrors(list, pageIds)`, `rulerOriginErrors`, `rulerUnitsErrors`
 *   (called from `validation.ts`).
 *
 * Commands (create, move, copy, delete, lock, name and color, transform, flip, copy to pages, ruler
 * origin and units) are in `../commands/guide-lines.ts`.
 */
import type { Point2 } from '../../geometry/vec2'
import {
  isFiniteNumber,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../../model/validation'
import type { PdfDocument, PdfPage } from './document'
import { isMarkupColor } from './markup-validation'

/** Which way a guide line runs, in page space of the unrotated page (RG8). */
export type PdfGuideLineDirection =
  | 'horizontal'
  | 'vertical'
  /** Degrees counterclockwise from +X in [0, 180) (not created before it). */
  | { angle: number }

/** A guide line on one page (RG9): an infinite line drawn across its page, never printed (RG14). */
export interface PdfGuideLine {
  id: string
  pageId: string
  /** A point on the line, page mm. Horizontal and vertical lines save the other coordinate as 0. */
  point: Point2
  direction: PdfGuideLineDirection
  /** As a markup's lock (RG12): selected and snapped to, never changed but by unlocking. */
  locked: boolean
  /** Shown at the line's ruler end (RG14); null: none. */
  name: string | null
  /** `#rrggbb` lowercase; null: the guide-line color preference (RG14). */
  color: string | null
}

/** What the rulers of a page read (RG2): `real` units of the calibration under the cursor, or paper. */
export type PdfRulerUnits = 'real' | 'paper'
export const PDF_RULER_UNITS: readonly PdfRulerUnits[] = ['real', 'paper']

/** The longest name a guide line saves. */
export const GUIDE_LINE_NAME_MAX = 200

/** Two guide lines closer than this (mm) along their normal and parallel are the same line. */
export const GUIDE_LINE_TOLERANCE_MM = 0.005

const GUIDE_LINE_KEYS = keysOf<PdfGuideLine>()([
  'id',
  'pageId',
  'point',
  'direction',
  'locked',
  'name',
  'color',
])

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────

/** The document's guide lines (none: an empty list). */
export const guideLinesOf = (document: Pick<PdfDocument, 'records'>): readonly PdfGuideLine[] =>
  document.records.guideLines ?? []

/** The guide lines of one page, in the document's order. */
export const guideLinesOnPage = (
  document: Pick<PdfDocument, 'records'>,
  pageId: string,
): PdfGuideLine[] => guideLinesOf(document).filter((line) => line.pageId === pageId)

/** The page's ruler origin (RG3), page mm; null: the page's top left as shown (RGL-2 resolves it). */
export const pageRulerOrigin = (page: Pick<PdfPage, 'rulerOrigin'>): Point2 | null =>
  page.rulerOrigin ?? null

/** The page's ruler units (RG2); null: real where calibrated, else paper. */
export const pageRulerUnits = (page: Pick<PdfPage, 'rulerUnits'>): PdfRulerUnits | null =>
  page.rulerUnits ?? null

export const isAxisGuideLine = (line: Pick<PdfGuideLine, 'direction'>): boolean =>
  line.direction === 'horizontal' || line.direction === 'vertical'

// ── Geometry ────────────────────────────────────────────────────────────────────────────────────

const RAD = Math.PI / 180

/** An angle in degrees in [0, 180). */
const halfTurn = (degrees: number): number => {
  const a = ((degrees % 180) + 180) % 180
  return a >= 180 - 1e-9 ? 0 : a
}

/** The unit vector along a direction: +X for horizontal, +Y for vertical. */
export function guideLineAlong(direction: PdfGuideLineDirection): Point2 {
  if (direction === 'horizontal') return { x: 1, y: 0 }
  if (direction === 'vertical') return { x: 0, y: 1 }
  return { x: Math.cos(direction.angle * RAD), y: Math.sin(direction.angle * RAD) }
}

/**
 * The unit normal of a direction: +Y for horizontal, +X for vertical (so the position reads y and x),
 * else the along vector turned 90° counterclockwise.
 */
export function guideLineNormal(direction: PdfGuideLineDirection): Point2 {
  if (direction === 'horizontal') return { x: 0, y: 1 }
  if (direction === 'vertical') return { x: 1, y: 0 }
  const along = guideLineAlong(direction)
  return { x: -along.y, y: along.x }
}

/** The signed distance of `point` from the line along its normal, mm. */
export function guideLineOffset(line: Pick<PdfGuideLine, 'point' | 'direction'>, point: Point2) {
  const normal = guideLineNormal(line.direction)
  return (point.x - line.point.x) * normal.x + (point.y - line.point.y) * normal.y
}

/** The line's distance from the page origin along its normal: y of a horizontal, x of a vertical. */
export function guideLinePosition(line: Pick<PdfGuideLine, 'point' | 'direction'>): number {
  return -guideLineOffset(line, { x: 0, y: 0 })
}

/** The point of the line nearest `point`. */
export function guideLineFoot(
  line: Pick<PdfGuideLine, 'point' | 'direction'>,
  point: Point2,
): Point2 {
  const normal = guideLineNormal(line.direction)
  const offset = guideLineOffset(line, point)
  return { x: point.x - offset * normal.x, y: point.y - offset * normal.y }
}

/**
 * The line clipped to the page box [0, widthMm] × [0, heightMm] as a segment (from its low end along
 * the direction), or null when it misses the page. A line along an edge counts as on the page.
 */
export function guideLineSegment(
  line: Pick<PdfGuideLine, 'point' | 'direction'>,
  page: Pick<PdfPage, 'widthMm' | 'heightMm'>,
): { a: Point2; b: Point2 } | null {
  const d = guideLineAlong(line.direction)
  const p = line.point
  let low = Number.NEGATIVE_INFINITY
  let high = Number.POSITIVE_INFINITY
  const axes: [number, number, number][] = [
    [p.x, d.x, page.widthMm],
    [p.y, d.y, page.heightMm],
  ]
  for (const [start, step, size] of axes) {
    if (Math.abs(step) < 1e-12) {
      if (start < -GUIDE_LINE_TOLERANCE_MM || start > size + GUIDE_LINE_TOLERANCE_MM) return null
      continue
    }
    const t0 = (0 - start) / step
    const t1 = (size - start) / step
    low = Math.max(low, Math.min(t0, t1))
    high = Math.min(high, Math.max(t0, t1))
  }
  if (!(high >= low)) return null
  const at = (t: number): Point2 => ({ x: p.x + d.x * t, y: p.y + d.y * t })
  return { a: at(low), b: at(high) }
}

/** Whether two lines are parallel and within `GUIDE_LINE_TOLERANCE_MM` of each other. */
export function sameGuideLine(
  a: Pick<PdfGuideLine, 'point' | 'direction'>,
  b: Pick<PdfGuideLine, 'point' | 'direction'>,
): boolean {
  const na = guideLineNormal(a.direction)
  const nb = guideLineNormal(b.direction)
  const cross = na.x * nb.y - na.y * nb.x
  if (Math.abs(cross) > 1e-9) return false
  return Math.abs(guideLineOffset(a, b.point)) <= GUIDE_LINE_TOLERANCE_MM
}

// ── New lines ───────────────────────────────────────────────────────────────────────────────────

/** A direction as saved: an angle that is a whole quarter turn becomes horizontal or vertical. */
function normalizedDirection(direction: PdfGuideLineDirection): PdfGuideLineDirection {
  if (typeof direction === 'string') return direction
  const angle = halfTurn(direction.angle)
  if (Math.abs(angle) < 1e-9) return 'horizontal'
  if (Math.abs(angle - 90) < 1e-9) return 'vertical'
  return { angle }
}

/**
 * `line` as saved: an angle that is horizontal or vertical turned into the name, and the point of a
 * horizontal or vertical line with its other coordinate 0. A new object.
 */
export function normalizedGuideLine(line: PdfGuideLine): PdfGuideLine {
  const direction = normalizedDirection(line.direction)
  const point =
    direction === 'horizontal'
      ? { x: 0, y: line.point.y }
      : direction === 'vertical'
        ? { x: line.point.x, y: 0 }
        : { ...line.point }
  return { ...line, direction, point }
}

/** A new guide line (unlocked, unnamed, the preference color unless given), normalized. */
export function createGuideLine(input: {
  id: string
  pageId: string
  direction: PdfGuideLineDirection
  /** A point the line passes through, page mm. */
  point: Point2
  name?: string | null
  color?: string | null
  locked?: boolean
}): PdfGuideLine {
  return normalizedGuideLine({
    id: input.id,
    pageId: input.pageId,
    point: { ...input.point },
    direction: input.direction,
    locked: input.locked ?? false,
    name: input.name ?? null,
    color: input.color ?? null,
  })
}

/** The line moved by `delta` (only its normal part changes anything). */
export function movedGuideLine(line: PdfGuideLine, delta: Point2): PdfGuideLine {
  return normalizedGuideLine({
    ...line,
    point: { x: line.point.x + delta.x, y: line.point.y + delta.y },
  })
}

/** The line moved along its normal to `position` (`guideLinePosition`). */
export function guideLineAtPosition(line: PdfGuideLine, position: number): PdfGuideLine {
  const normal = guideLineNormal(line.direction)
  const by = position - guideLinePosition(line)
  return movedGuideLine(line, { x: normal.x * by, y: normal.y * by })
}

/** The line turned counterclockwise by `quarterTurns` × 90° about `about` (RG8: 90° steps only). */
export function turnedGuideLine(
  line: PdfGuideLine,
  about: Point2,
  quarterTurns: number,
): PdfGuideLine {
  const turns = ((Math.round(quarterTurns) % 4) + 4) % 4
  const cos = [1, 0, -1, 0][turns]
  const sin = [0, 1, 0, -1][turns]
  const dx = line.point.x - about.x
  const dy = line.point.y - about.y
  const point = { x: about.x + cos * dx - sin * dy, y: about.y + sin * dx + cos * dy }
  const angle =
    line.direction === 'horizontal' ? 0 : line.direction === 'vertical' ? 90 : line.direction.angle
  return normalizedGuideLine({ ...line, point, direction: { angle: angle + 90 * turns } })
}

/**
 * Flip orientation (RG8): the line turned 90° about the point of it nearest `about`, so a horizontal
 * line becomes the vertical line through that point and the other way round.
 */
export function flippedGuideLine(line: PdfGuideLine, about: Point2): PdfGuideLine {
  return turnedGuideLine(line, guideLineFoot(line, about), 1)
}

/**
 * Copies of `lines` on each of `pageIds` at the same page-mm place (RG9, Copy guide lines to pages…):
 * new ids, unlocked, name and color kept. A line is not copied onto its own page, nor onto a page
 * that already has the same line (`sameGuideLine`) among `existing` or the copies made so far.
 */
export function guideLinesCopiedToPages(
  lines: readonly PdfGuideLine[],
  pageIds: readonly string[],
  newId: () => string,
  existing: readonly PdfGuideLine[] = [],
): PdfGuideLine[] {
  const copies: PdfGuideLine[] = []
  for (const pageId of new Set(pageIds)) {
    const there = [...existing, ...lines].filter((line) => line.pageId === pageId)
    for (const line of lines) {
      if (line.pageId === pageId) continue
      if (there.some((other) => sameGuideLine(other, line))) continue
      const copy = { ...structuredClone(line), id: newId(), pageId, locked: false }
      copies.push(copy)
      there.push(copy)
    }
  }
  return copies
}

// ── Validation ──────────────────────────────────────────────────────────────────────────────────

const isPoint = (value: unknown): value is Point2 =>
  isPlainObject(value) &&
  isFiniteNumber(value.x) &&
  isFiniteNumber(value.y) &&
  !unsupportedKeys(value, ['x', 'y']).length

function directionErrors(value: unknown, where: string): string[] {
  if (value === 'horizontal' || value === 'vertical') return []
  if (
    isPlainObject(value) &&
    !unsupportedKeys(value, ['angle']).length &&
    isFiniteNumber(value.angle) &&
    value.angle >= 0 &&
    value.angle < 180
  )
    return []
  return [`${where} needs a direction: horizontal, vertical or an angle from 0 to 180 degrees.`]
}

/**
 * The errors of a document's guide line list (absent: none; present: at least one): ids unique,
 * every line on a page of the document (current or an earlier version), the fields as saved.
 */
export function guideLineListErrors(list: unknown, pageIds: ReadonlySet<string>): string[] {
  if (list === undefined) return []
  if (!Array.isArray(list) || !list.length)
    return ['A PDF document’s guide lines must be a non-empty list or none.']
  const errors: string[] = []
  const ids = new Set<string>()
  list.forEach((line: unknown, index) => {
    const where = `Guide line ${index + 1}`
    if (!isPlainObject(line)) {
      errors.push(`${where} must be an object.`)
      return
    }
    for (const key of unsupportedKeys(line, GUIDE_LINE_KEYS))
      errors.push(`${where} has an unsupported field "${key}".`)
    if (!isSafeId(line.id)) errors.push(`${where} needs a valid id.`)
    else if (ids.has(line.id)) errors.push(`${where} repeats the guide line id "${line.id}".`)
    else ids.add(line.id)
    if (!isSafeId(line.pageId) || !pageIds.has(line.pageId))
      errors.push(`${where} needs a page of the document.`)
    if (!isPoint(line.point)) errors.push(`${where} needs a point in page millimeters.`)
    errors.push(...directionErrors(line.direction, where))
    if (typeof line.locked !== 'boolean') errors.push(`${where} needs its lock.`)
    if (
      line.name !== null &&
      (typeof line.name !== 'string' || !line.name.trim() || line.name.length > GUIDE_LINE_NAME_MAX)
    )
      errors.push(`${where} needs a name of 1 to ${GUIDE_LINE_NAME_MAX} characters or none.`)
    if (line.color !== null && !isMarkupColor(line.color))
      errors.push(`${where} needs a color as #rrggbb or none.`)
  })
  return errors
}

/** The errors of a page's `rulerOrigin` (absent: none). */
export const rulerOriginErrors = (value: unknown, where: string): string[] =>
  value === undefined || isPoint(value) ? [] : [`${where} needs a ruler origin point or none.`]

/** The errors of a page's `rulerUnits` (absent: none). */
export const rulerUnitsErrors = (value: unknown, where: string): string[] =>
  value === undefined || PDF_RULER_UNITS.includes(value as PdfRulerUnits)
    ? []
    : [`${where} needs ruler units of real or paper, or none.`]
