/**
 * Detect scales (PDF scales across pages) as pure functions: the review table's rows from the
 * scales each page names (since AS12 of pdf-auto-setup.md the drawing index's sheet scale and each
 * view's scale, `pageScaleMatches`, plus the file's `/VP` data) and the page scales a review
 * applies. A page the index has not read yet is an "Indexing…" row. Never creates regions: a second
 * scale found on a page is often a detail's, which the user turns into a region by hand.
 *
 * Choosing: a page with exactly one scale is ticked with it chosen; a page with several is
 * unticked with the first chosen and a "2 scales found" note; a page with none reads "None found"
 * and is unticked. A page that already has a page scale is read too but unticked. A page that
 * looks like a reduced print (S4) carries the warning.
 */
import type { PdfSourceViewport } from '../../integrations/pdf/viewports'
import { type UnitFamily, unitFamily } from '../../units/length'
import { parseScale } from '../../units/scale'
import type { PdfScaleInput } from '../commands/calibrations'
import type { PdfPageScaleEntry } from '../commands/scale-pages'
import type { PdfMeasureFormat } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import { defaultMeasureFormat } from '../model/factory'
import { isCalibrationRatio } from '../model/measure-validation'
import { measureLengthFormat, pdfScaleLabel } from './format'
import { type PdfReducedPrint, reducedPrintMessage, reducedPrintOf } from './reduced-print'
import { pageScaleOf } from './regions'
import type { DetectScalesPageReading } from './detect-scales-index'
import { SCALE_SUGGESTION_SOURCE_NOTES, ratioScaleInput, viewportScale } from './scale-list'

/** A scale found on a page, with every place it was found ("sheet scale", "view 5: PLAN"). */
export interface PdfDetectedMatch {
  ratio: number
  family: UnitFamily
  label: string
  notes: string[]
}

/** Ratios this close (relative) are one scale. */
const sameRatio = (a: number, b: number) => Math.abs(a - b) <= 1e-5 * Math.max(a, b)

export const SHEET_SCALE_NOTE = 'sheet scale'
const viewNote = (view: { number: string | null; title: string | null }): string =>
  view.number && view.title
    ? `view ${view.number}: ${view.title}`
    : view.number || view.title
      ? `view ${view.number ?? view.title}`
      : 'a view'

/**
 * A page's matches (AS12): the index's sheet scale, then each view's own scale in reading order,
 * then the file's `/VP` viewports; each scale once with every place it was found. `reading` null:
 * the page is not indexed (only `/VP` counts).
 */
export function pageScaleMatches(
  reading: DetectScalesPageReading | null,
  viewports: readonly PdfSourceViewport[] = [],
): PdfDetectedMatch[] {
  const out: PdfDetectedMatch[] = []
  const add = (
    match: { ratio: number | null; family: UnitFamily | null; label: string | null } | null,
    note: string,
  ) => {
    if (!match || match.ratio === null || !match.family || !match.label) return
    const kept = out.find((entry) => sameRatio(entry.ratio, match.ratio as number))
    if (!kept)
      out.push({ ratio: match.ratio, family: match.family, label: match.label, notes: [note] })
    else if (!kept.notes.includes(note)) kept.notes.push(note)
  }
  if (reading) {
    add(reading.sheetScale, SHEET_SCALE_NOTE)
    for (const view of reading.views)
      if (view.scale && view.scale.source === 'view') add(view.scale, viewNote(view))
  }
  for (const viewport of viewports)
    add(viewportScale(viewport), SCALE_SUGGESTION_SOURCE_NOTES['pdf-data'])
  return out
}

/** What a row sets: one of the found scales, nothing, or a typed scale. */
export type PdfDetectedChoice =
  | { kind: 'match'; index: number }
  | { kind: 'none' }
  | { kind: 'custom'; text: string }

export interface PdfDetectedScaleRow {
  pageId: string
  /** The page's label. */
  label: string
  /** The page scale it has ("1/4″ = 1′-0″"), or null. */
  current: string | null
  /** Every scale found on the page, with where. */
  matches: PdfDetectedMatch[]
  choice: PdfDetectedChoice
  ticked: boolean
  /** The drawing index has not read the page yet (its matches are `/VP` only). */
  indexing?: boolean
  /** "Indexing…", "2 scales found", "None found", or null. */
  note: string | null
  /** The reduced-print warning (S4), or null. */
  reducedWarning: string | null
}

export const NONE_FOUND_NOTE = 'None found'
export const INDEXING_NOTE = 'Indexing…'
export const scalesFoundNote = (count: number): string => `${count} scales found`

const familyOf = (format: PdfMeasureFormat): UnitFamily =>
  unitFamily(measureLengthFormat(format).displayUnits)

/**
 * The review rows of `pageIds` (document order kept as given), `found` giving each page's scales
 * (pages it lacks count as none found); pages in `indexing` are not indexed yet ("Indexing…",
 * unticked).
 */
export function detectScaleRows(
  document: PdfDocument,
  pageIds: readonly string[],
  found: ReadonlyMap<string, readonly PdfDetectedMatch[]>,
  reducedOf: (page: {
    widthMm: number
    heightMm: number
  }) => PdfReducedPrint | null = reducedPrintOf,
  indexing: ReadonlySet<string> = new Set(),
): PdfDetectedScaleRow[] {
  const rows: PdfDetectedScaleRow[] = []
  for (const pageId of pageIds) {
    const page = document.pages.find((candidate) => candidate.id === pageId)
    if (!page) continue
    const matches = [...(found.get(pageId) ?? [])].map((match) => ({
      ...match,
      notes: [...match.notes],
    }))
    const pending = indexing.has(pageId)
    const scale = pageScaleOf(document, pageId)
    const reduced = reducedOf(page)
    rows.push({
      pageId,
      label: page.label,
      current: scale ? pdfScaleLabel(scale.ratio, familyOf(scale.format)) : null,
      matches,
      choice: matches.length ? { kind: 'match', index: 0 } : { kind: 'none' },
      ticked: !pending && matches.length === 1 && !scale,
      ...(pending ? { indexing: true } : {}),
      note: pending
        ? INDEXING_NOTE
        : matches.length === 0
          ? NONE_FOUND_NOTE
          : matches.length > 1
            ? scalesFoundNote(matches.length)
            : null,
      reducedWarning: reduced ? reducedPrintMessage(reduced, page.label) : null,
    })
  }
  return rows
}

/** "1/4″ = 1′-0″ (sheet scale · view 5: PLAN)". */
export const detectedMatchLabel = (match: PdfDetectedMatch): string =>
  `${match.label} (${match.notes.join(' · ')})`

/** The scale a row sets, null for No change, or the refusal of a typed scale. */
export function detectedRowScale(
  document: PdfDocument,
  row: PdfDetectedScaleRow,
  defaultFamily: UnitFamily = 'imperial',
): { ok: true; scale: PdfScaleInput | null } | { ok: false; error: string } {
  const base = pageScaleOf(document, row.pageId)?.format
  if (row.choice.kind === 'none') return { ok: true, scale: null }
  if (row.choice.kind === 'match') {
    const match = row.matches[row.choice.index]
    if (!match) return { ok: true, scale: null }
    return {
      ok: true,
      scale: ratioScaleInput(match.ratio, match.family, base ?? defaultMeasureFormat(match.family)),
    }
  }
  const text = row.choice.text
  const family: UnitFamily = /^\s*\d+(?:\.\d+)?\s*:/.test(text)
    ? 'metric'
    : /["'″′”’]/.test(text)
      ? 'imperial'
      : base
        ? familyOf(base)
        : defaultFamily
  const parsed = parseScale(text, family)
  if (!parsed.ok) return { ok: false, error: `Page ${row.label}: ${parsed.error}` }
  if (!isCalibrationRatio(parsed.ratio))
    return { ok: false, error: `Page ${row.label}: the scale is out of range.` }
  return {
    ok: true,
    scale: ratioScaleInput(parsed.ratio, family, base ?? defaultMeasureFormat(family)),
  }
}

/** The page scales of the ticked rows that set one, or the first refusal. */
export function detectedScaleEntries(
  document: PdfDocument,
  rows: readonly PdfDetectedScaleRow[],
  defaultFamily: UnitFamily = 'imperial',
): { ok: true; entries: PdfPageScaleEntry[] } | { ok: false; error: string } {
  const entries: PdfPageScaleEntry[] = []
  for (const row of rows) {
    if (!row.ticked) continue
    const scale = detectedRowScale(document, row, defaultFamily)
    if (!scale.ok) return scale
    if (scale.scale) entries.push({ pageId: row.pageId, scale: scale.scale })
  }
  return { ok: true, entries }
}

/** "Set scales of 57 pages" (the Apply button and the toast). */
export const setScalesLabel = (count: number): string =>
  count === 1 ? 'Set the scale of 1 page' : `Set scales of ${count} pages`
