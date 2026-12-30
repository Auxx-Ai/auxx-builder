/**
 * The PDF Inspector's field models over one or several markups (PDF-2 brief, P2-k): which fields
 * apply to the selection and what each shows: one value, or Mixed when the markups it applies to
 * differ. A field none of the selected markups has is `null` (not shown). Edits are
 * `PdfMarkupPatch`es written by `updateMarkupsMutation`, which writes only the fields present, so
 * an untouched Mixed field stays mixed.
 */
import { MM_PER_POINT } from '../../units/paper'
import type { PdfMarkupPatch } from '../commands/markups'
import type { PdfDocument } from '../model/document'
import { lineEndSizeMm } from '../markups/geometry/line-ends'
import {
  FILL_PATTERN_MARKUP_KINDS,
  FILLED_MARKUP_KINDS,
  leaderEndOf,
  LINE_END_LABELS,
  lineEndSizesOf,
  LINE_PATTERN_MARKUP_KINDS,
  LINE_WIDTH_MARKUP_KINDS,
  type PdfEndSize,
  type PdfLineEnd,
  type PdfMarkup,
  type PdfMarkupFont,
  type PdfFontFamily,
  type PdfMarkupKind,
  type PdfTextAlign,
  type PdfTextFit,
  type PdfTextMarkupVariant,
  type PdfTextVerticalAlign,
  oneOpacity,
} from '../model/markup'
import { RICH_TEXT_LIMITS } from '../../model/rich-text'
import { stampTakesFrame } from '../model/stamp'
import { fillPatternFieldState, type PdfFillPatternFieldState } from '../model/fill-pattern-edit'
import type { PdfLinePattern } from '../../model/sketch'

/** One field over the markups it applies to: their common value, or Mixed. */
export interface PdfFieldState<V> {
  /** Undefined while `mixed`. */
  value: V | undefined
  mixed: boolean
}

// The kind rules live beside the markup model, where the tools read them too (BP2).
export {
  FILL_PATTERN_MARKUP_KINDS,
  FILLED_MARKUP_KINDS,
  LINE_END_LABELS,
  LINE_PATTERN_MARKUP_KINDS,
  LINE_WIDTH_MARKUP_KINDS,
}

/**
 * A snapshot stamp takes the Line row and Fill of a rectangle: it joins the filled, line-width and
 * line-pattern kinds. Other stamps and images do not.
 */
export const markupTakesFrame = (markup: PdfMarkup): boolean =>
  markup.kind === 'stamp' && stampTakesFrame(markup.geometry.source)

/**
 * Kinds whose markup Type shows Line and Fill beside the sets above: a stamp Type's apply to the
 * snapshots that follow it only.
 */
export const FRAMED_TYPE_KINDS: ReadonlySet<PdfMarkupKind> = new Set(['stamp'])

/** Whether `markup` is of `kinds`, or a framed snapshot. */
const ofKindsOrFrame = (kinds: ReadonlySet<PdfMarkupKind>, markup: PdfMarkup): boolean =>
  kinds.has(markup.kind) || markupTakesFrame(markup)

/**
 * The field state over `markups`: `read` returns undefined for a markup the field does not apply
 * to. Null when it applies to none.
 */
export function fieldState<V>(
  markups: readonly PdfMarkup[],
  read: (markup: PdfMarkup) => V | undefined,
): PdfFieldState<V> | null {
  let found = false
  let value: V | undefined
  for (const markup of markups) {
    const next = read(markup)
    if (next === undefined) continue
    if (!found) {
      found = true
      value = next
    } else if (!Object.is(value, next)) return { value: undefined, mixed: true }
  }
  return found ? { value, mixed: false } : null
}

const fontOf = (markup: PdfMarkup): PdfMarkupFont | undefined => markup.style.font

/** A text box's or callout's text frame (its fitting fields). */
const textFrame = (markup: PdfMarkup) =>
  markup.kind === 'text-box' || markup.kind === 'callout' ? markup.geometry : undefined

/** A markup's arc length when it is drawn as a cloud (clouds, and cloudy rectangles and ellipses). */
function cloudArcLength(markup: PdfMarkup): number | undefined {
  if (markup.kind === 'cloud') return markup.geometry.arcLengthMm
  if ((markup.kind === 'rectangle' || markup.kind === 'ellipse') && markup.geometry.cloudy)
    return markup.geometry.arcLengthMm
  return undefined
}

function lineEnds(markup: PdfMarkup): [PdfLineEnd, PdfLineEnd] | undefined {
  return markup.kind === 'line' || markup.kind === 'arrow' ? markup.geometry.lineEnds : undefined
}

/**
 * The shape at a markup's last point: a line's or arrow's end, the leader tips of a text box or
 * callout that has leaders (L5); none for one without.
 */
function lastLineEnd(markup: PdfMarkup): PdfLineEnd | undefined {
  if (markup.kind === 'text-box' || markup.kind === 'callout')
    return markup.geometry.leaders.length ? leaderEndOf(markup.geometry) : undefined
  return lineEnds(markup)?.[1]
}

/** A line's or arrow's start size (null: Auto); undefined for the other kinds. */
const lineStartSize = (markup: PdfMarkup): PdfEndSize | undefined =>
  markup.kind === 'line' || markup.kind === 'arrow' ? lineEndSizesOf(markup.geometry)[0] : undefined

/** The size at a markup's last point, as `lastLineEnd`: a line's End, the leaders' shared end. */
function lastLineEndSize(markup: PdfMarkup): PdfEndSize | undefined {
  if (markup.kind === 'text-box' || markup.kind === 'callout')
    return markup.geometry.leaders.length ? (markup.geometry.leaderEndSizeMm ?? null) : undefined
  return markup.kind === 'line' || markup.kind === 'arrow'
    ? lineEndSizesOf(markup.geometry)[1]
    : undefined
}

/**
 * What Auto draws at the ends of `markups` that have them (ES7), where the Size slider rests:
 * `lineEndSizeMm` of their line width; over Mixed widths, of the widest, the largest end on screen.
 */
function lineEndAutoSizeMm(markups: readonly PdfMarkup[]): number {
  const widths = markups
    .filter((markup) => lastLineEndSize(markup) !== undefined)
    .map((markup) => markup.style.lineWidthMm)
  return lineEndSizeMm(widths.length ? Math.max(...widths) : 0)
}

export interface PdfMarkupFieldStates {
  count: number
  /** Some selected markup is locked: every field but Locked is read-only. */
  anyLocked: boolean
  // Appearance
  strokeColor: PdfFieldState<string | null>
  /** Every selected markup has an area, so its stroke may be none. */
  strokeMayBeNone: boolean
  fillColor: PdfFieldState<string | null> | null
  /** The closed shapes' fill pattern; null when none has one. */
  fillPattern: PdfFillPatternFieldState | null
  /** 0 to 1: the line color's; the whole item's on a kind without colors. */
  opacity: PdfFieldState<number>
  /** 0 to 1: the fill color's; null when none has a fill. */
  fillOpacity: PdfFieldState<number> | null
  lineWidthMm: PdfFieldState<number> | null
  linePattern: PdfFieldState<PdfLinePattern> | null
  lineStart: PdfFieldState<PdfLineEnd> | null
  lineEnd: PdfFieldState<PdfLineEnd> | null
  /** The Start's and End's sizes, paper mm, null for Auto (ES4). */
  lineStartSize: PdfFieldState<PdfEndSize> | null
  lineEndSize: PdfFieldState<PdfEndSize> | null
  /** What Auto draws at those ends now (`lineEndAutoSizeMm`). */
  lineEndAutoSizeMm: number
  cloudy: PdfFieldState<boolean> | null
  arcLengthMm: PdfFieldState<number> | null
  variant: PdfFieldState<PdfTextMarkupVariant> | null
  // Text (text boxes and callouts): the whole-markup font, then the box's fitting (R7)
  family: PdfFieldState<PdfFontFamily> | null
  fontSizePt: PdfFieldState<number> | null
  bold: PdfFieldState<boolean> | null
  italic: PdfFieldState<boolean> | null
  underline: PdfFieldState<boolean> | null
  strike: PdfFieldState<boolean> | null
  fontColor: PdfFieldState<string> | null
  align: PdfFieldState<PdfTextAlign> | null
  lineSpacing: PdfFieldState<number> | null
  fit: PdfFieldState<PdfTextFit> | null
  verticalAlign: PdfFieldState<PdfTextVerticalAlign> | null
  paddingMm: PdfFieldState<number> | null
  // Review
  subject: PdfFieldState<string>
  author: PdfFieldState<string>
  statusId: PdfFieldState<string>
  layerId: PdfFieldState<string>
  locked: PdfFieldState<boolean>
  createdAt: PdfFieldState<string>
  modifiedAt: PdfFieldState<string>
}

/** The Inspector's fields over the selected markups; null when none is selected. */
export function markupFieldStates(markups: readonly PdfMarkup[]): PdfMarkupFieldStates | null {
  if (!markups.length) return null
  const always = <V>(read: (markup: PdfMarkup) => V) => fieldState(markups, read)!
  const of = <V>(kinds: ReadonlySet<PdfMarkupKind>, read: (markup: PdfMarkup) => V) =>
    fieldState(markups, (markup) => (ofKindsOrFrame(kinds, markup) ? read(markup) : undefined))
  return {
    count: markups.length,
    anyLocked: markups.some((markup) => markup.locked),
    strokeColor: always((markup) => markup.style.strokeColor),
    strokeMayBeNone: markups.every((markup) => ofKindsOrFrame(FILLED_MARKUP_KINDS, markup)),
    fillColor: of(FILLED_MARKUP_KINDS, (markup) => markup.style.fillColor),
    fillPattern: fillPatternFieldState(
      markups
        .filter((markup) => FILL_PATTERN_MARKUP_KINDS.has(markup.kind))
        .map((markup) => markup.style.fillPattern),
    ),
    opacity: always((markup) => markup.style.opacity),
    fillOpacity: of(FILLED_MARKUP_KINDS, (markup) => markup.style.fillOpacity),
    lineWidthMm: of(LINE_WIDTH_MARKUP_KINDS, (markup) => markup.style.lineWidthMm),
    linePattern: of(LINE_PATTERN_MARKUP_KINDS, (markup) => markup.style.linePattern),
    lineStart: fieldState(markups, (markup) => lineEnds(markup)?.[0]),
    lineEnd: fieldState(markups, lastLineEnd),
    lineStartSize: fieldState(markups, lineStartSize),
    lineEndSize: fieldState(markups, lastLineEndSize),
    lineEndAutoSizeMm: lineEndAutoSizeMm(markups),
    cloudy: fieldState(markups, (markup) =>
      markup.kind === 'rectangle' || markup.kind === 'ellipse' ? markup.geometry.cloudy : undefined,
    ),
    arcLengthMm: fieldState(markups, cloudArcLength),
    variant: fieldState(markups, (markup) =>
      markup.kind === 'text-markup' ? markup.geometry.variant : undefined,
    ),
    family: fieldState(markups, (markup) => fontOf(markup)?.family),
    fontSizePt: fieldState(markups, (markup) => fontOf(markup)?.sizePt),
    bold: fieldState(markups, (markup) => fontOf(markup)?.bold),
    italic: fieldState(markups, (markup) => fontOf(markup)?.italic),
    underline: fieldState(markups, (markup) => fontOf(markup)?.underline),
    strike: fieldState(markups, (markup) => fontOf(markup)?.strike),
    fontColor: fieldState(markups, (markup) => fontOf(markup)?.color),
    align: fieldState(markups, (markup) => fontOf(markup)?.align),
    lineSpacing: fieldState(markups, (markup) => fontOf(markup)?.lineSpacing),
    fit: fieldState(markups, (markup) => textFrame(markup)?.fit),
    verticalAlign: fieldState(markups, (markup) => textFrame(markup)?.verticalAlign),
    paddingMm: fieldState(markups, (markup) => textFrame(markup)?.paddingMm),
    subject: always((markup) => markup.subject),
    author: always((markup) => markup.author),
    statusId: always((markup) => markup.statusId),
    layerId: always((markup) => markup.layerId),
    locked: always((markup) => markup.locked),
    createdAt: always((markup) => markup.createdAt),
    modifiedAt: always((markup) => markup.modifiedAt),
  }
}

/** The markups of `document` with `ids`, in the document's order (unknown ids are skipped). */
export function selectedMarkups(document: PdfDocument, ids: readonly string[]): PdfMarkup[] {
  const wanted = new Set(ids)
  return document.records.markups.filter((markup) => wanted.has(markup.id))
}

// ── Values as shown and typed ────────────────────────────────────────────────────────────────

const LINE_WIDTH_DIGITS = 2

/** A line width in mm as points, rounded to 0.01 pt (1 pt is 0.353 mm). */
export const lineWidthPt = (mm: number): number =>
  Number.parseFloat((mm / MM_PER_POINT).toFixed(LINE_WIDTH_DIGITS))
/** The widest line the Inspector takes, pt. */
export const MAX_LINE_WIDTH_PT = 72
/** The largest font size the Inspector takes, pt (the saved limit of a run). */
export const MAX_FONT_SIZE_PT = RICH_TEXT_LIMITS.maxSizePt
/** A padding in mm as points, rounded to 0.01 pt. */
export const paddingPt = lineWidthPt
/** The patch of a typed padding in points. */
export const paddingPatch = (pt: number): PdfMarkupPatch => ({
  geometry: { paddingMm: Math.max(0, pt) * MM_PER_POINT },
})
/** Opacity as a whole percentage. */
export const opacityPercent = (opacity: number): number => Math.round(opacity * 100)

/** The patch of a typed line width in points. */
export const lineWidthPatch = (pt: number): PdfMarkupPatch => ({
  style: { lineWidthMm: pt * MM_PER_POINT },
})
/** A typed opacity percentage as a value from 0 to 1 (clamped to 0–100). */
export const opacityOfPercent = (percent: number): number =>
  Math.min(100, Math.max(0, percent)) / 100
/**
 * The patch of the action bar's Opacity, and of a kind without colors: line and fill together.
 */
export const opacityPatch = (percent: number): PdfMarkupPatch => ({
  style: oneOpacity(opacityOfPercent(percent)),
})
/** The patch of the line color's opacity. */
export const lineOpacityPatch = (percent: number): PdfMarkupPatch => ({
  style: { opacity: opacityOfPercent(percent) },
})
/** The patch of the fill color's opacity. */
export const fillOpacityPatch = (percent: number): PdfMarkupPatch => ({
  style: { fillOpacity: opacityOfPercent(percent) },
})

export const LINE_PATTERN_LABELS: Readonly<Record<PdfLinePattern, string>> = {
  solid: 'Solid',
  dashed: 'Dashed',
  dotted: 'Dotted',
  'dash-dot': 'Dash-dot',
  hidden: 'Hidden',
}
/** The parts of a Line row the picker sums up; a part the markups do not have is null. */
export interface PdfLineSummaryParts {
  widthPt: PdfFieldState<number> | null
  pattern: PdfFieldState<PdfLinePattern> | null
  color: PdfFieldState<string | null> | null
}

/**
 * The Line picker's text: "1 pt · Solid", each differing part "Mixed" (once when all differ), "No
 * line" for a line that draws nothing (no color, or no width).
 */
export function lineStyleSummary({ widthPt, pattern, color }: PdfLineSummaryParts): string {
  const noColor = !!color && !color.mixed && color.value === null
  const noWidth = !!widthPt && !widthPt.mixed && widthPt.value === 0
  if (noColor || noWidth) return 'No line'
  const parts: string[] = []
  if (widthPt) parts.push(widthPt.mixed ? 'Mixed' : `${widthPt.value} pt`)
  if (pattern) parts.push(pattern.mixed ? 'Mixed' : LINE_PATTERN_LABELS[pattern.value ?? 'solid'])
  return [...new Set(parts)].join(' · ')
}

const LINE_SAMPLE_WEIGHT = { min: 1, max: 4, mixed: 1.5 }

/** How heavy the Line picker draws its sample, px: the width in pt, held to what the pill fits. */
export const lineSampleWeight = (widthPt: PdfFieldState<number> | null): number =>
  !widthPt || widthPt.mixed
    ? LINE_SAMPLE_WEIGHT.mixed
    : Math.min(LINE_SAMPLE_WEIGHT.max, Math.max(LINE_SAMPLE_WEIGHT.min, widthPt.value ?? 0))

export const TEXT_MARKUP_VARIANT_LABELS: Readonly<Record<PdfTextMarkupVariant, string>> = {
  highlight: 'Highlight',
  underline: 'Underline',
  strikeout: 'Strikeout',
}
export const TEXT_ALIGN_LABELS: Readonly<Record<PdfTextAlign, string>> = {
  left: 'Left',
  center: 'Center',
  right: 'Right',
  justify: 'Justify',
}

const pad = (value: number) => String(value).padStart(2, '0')

/** An ISO 8601 time as local "2026-10-11 09:30"; the text itself when it is no date. */
export function formatMarkupTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
