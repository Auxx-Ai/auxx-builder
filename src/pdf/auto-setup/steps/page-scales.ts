/**
 * Auto-setup's page scales: each page's scale from the drawing index.
 *
 * - **The rule (AS15):** the sheet's scale (`IndexedSheet.scale`, the title block's); when the title
 *   block gives none ("As indicated", missing), the scale of the largest view on the sheet (by box
 *   area) that names one; then the file's `/VP` scale data (when the step's data has it). Nothing:
 *   skipped, "No scale found".
 * - **Where from and whether the readings agree**: each row's payload names its origin (`from`:
 *   `title-block`, `largest-view`, `vp`) and its `agreement` (`single`: one reading; `all`:
 *   several, one scale; `differ`), which intake reads to decide what it sets by itself.
 * - A page without a page scale: **add**; one Auto-setup set before (the `autoSetup` mark) that now
 *   reads otherwise: **update**; one set by hand or by the file: an unticked **replace**. A page
 *   whose scale is already the suggested one gives no row.
 * - A scale read with low confidence starts unticked.
 *
 * Applies through `setScaleMutation` (the page scale kept by id when there is one), then marks the
 * page scale. Review… opens Detect scales on the rows' pages.
 *
 * Only pages whose records the document holds get rows (`pageLoaded`): on a project's sheets tab a
 * sheet not loaded yet has scales the view cannot see, and the store would refuse Apply ("Sheet X
 * is not loaded yet"), as the links step leaves such sheets out.
 */
import type { PdfSourceViewport } from '../../../integrations/pdf/viewports'
import { unitFamily, type UnitFamily } from '../../../units/length'
import { refuse } from '../../commands/markups'
import { type PdfScaleInput, setScaleMutation } from '../../commands/calibrations'
import type { IndexConfidence, IndexedSheet, IndexedView } from '../../drawing-index/index-view'
import { measureLengthFormat, pdfScaleLabel } from '../../measure/format'
import { pageScaleOf } from '../../measure/regions'
import { ratioScaleInput, viewportScale } from '../../measure/scale-list'
import { type PdfScaleTextMatch, scalesInLine } from '../../measure/scale-text'
import { autoSetupMark, hasAutoSetupMark } from '../../model/auto-setup-mark'
import type { PdfCalibration, PdfMeasureFormat } from '../../model/calibration'
import type { PdfDocument } from '../../model/document'
import { defaultMeasureFormat } from '../../model/factory'
import { type AutoSetupRowDraft, defineAutoSetupStep } from '../step'
import { pageLoaded } from '../store-index'

export const NO_SCALE_FOUND_NOTE = 'No scale found'
export const FROM_LARGEST_VIEW_NOTE = 'From the largest view'
export const FROM_PDF_DATA_NOTE = 'From the PDF scale data'
export const LOW_CONFIDENCE_NOTE = 'Read with low confidence'

/** View kinds that never set a scale (a schedule, a legend). */
export const UNSCALED_VIEW_KINDS: ReadonlySet<IndexedView['kind']> = new Set(['schedule', 'legend'])

/** Ratios this close (relative) are one scale. */
const SAME_RATIO = 1e-5
export const sameScaleRatio = (a: number, b: number): boolean =>
  Math.abs(a - b) <= SAME_RATIO * Math.max(a, b)

/** The scale an index entry's text names ("1/4\" = 1'-0\"", "1:50"), or null ("As indicated"). */
export function indexScaleOf(text: string | null | undefined): PdfScaleTextMatch | null {
  if (!text?.trim()) return null
  return scalesInLine(/\bscale\b/i.test(text) ? text : `SCALE ${text}`)[0] ?? null
}

/** Where a page scale suggestion came from: the title block, the largest view, the file's `/VP`. */
export type PageScaleOrigin = 'title-block' | 'largest-view' | 'vp'

/**
 * Whether the readings of a suggestion's origin agree: `single`, one reading (one scaled view, one
 * `/VP` scale, a title block); `all`, several that name one scale; `differ`.
 */
export type PageScaleAgreement = 'single' | 'all' | 'differ'

export interface PageScaleSuggestion {
  scale: PdfScaleTextMatch
  from: PageScaleOrigin
  confidence: IndexConfidence
  agreement: PageScaleAgreement
}

/** The agreement of `ratios` (at least one). */
const agreementOf = (ratios: readonly number[]): PageScaleAgreement =>
  ratios.length <= 1
    ? 'single'
    : ratios.every((r) => sameScaleRatio(r, ratios[0]))
      ? 'all'
      : 'differ'

const boxArea = (view: IndexedView) =>
  Math.max(0, view.boxMm.maxX - view.boxMm.minX) * Math.max(0, view.boxMm.maxY - view.boxMm.minY)

/** The page scale AS15 suggests for `sheet` (see the file comment), or null. */
export function suggestedPageScale(
  sheet: Pick<IndexedSheet, 'scale' | 'confidence' | 'views'>,
  viewports: readonly PdfSourceViewport[] = [],
): PageScaleSuggestion | null {
  const own = indexScaleOf(sheet.scale)
  if (own)
    return { scale: own, from: 'title-block', confidence: sheet.confidence, agreement: 'single' }
  const scaled = (sheet.views ?? [])
    .filter((view) => !UNSCALED_VIEW_KINDS.has(view.kind))
    .map((view) => ({ view, scale: indexScaleOf(view.scale) }))
    .filter((entry): entry is { view: IndexedView; scale: PdfScaleTextMatch } => !!entry.scale)
    .sort((a, b) => boxArea(b.view) - boxArea(a.view))
  const largest = scaled[0]
  if (largest)
    return {
      scale: largest.scale,
      from: 'largest-view',
      confidence: largest.view.confidence,
      agreement: agreementOf(scaled.map((entry) => entry.scale.ratio)),
    }
  const fromVp = viewports.flatMap((viewport) => viewportScale(viewport) ?? [])
  if (fromVp.length)
    return {
      scale: fromVp[0],
      from: 'vp',
      confidence: 'medium',
      agreement: agreementOf(fromVp.map((scale) => scale.ratio)),
    }
  return null
}

const familyOf = (format: PdfMeasureFormat): UnitFamily =>
  unitFamily(measureLengthFormat(format).displayUnits)

/** "1/4″ = 1′-0″" of a saved calibration. */
export const calibrationScaleLabel = (calibration: PdfCalibration): string =>
  pdfScaleLabel(calibration.ratio, familyOf(calibration.format))

/** The scale input of `match`, in the units of `base` when of its family. */
export const matchScaleInput = (
  match: PdfScaleTextMatch,
  base: PdfMeasureFormat | undefined,
): PdfScaleInput =>
  ratioScaleInput(match.ratio, match.family, base ?? defaultMeasureFormat(match.family))

/** What the step reads beyond the index: the file's `/VP` viewports by source page index. */
export interface PageScalesData {
  viewports?: readonly (readonly PdfSourceViewport[])[]
}

export interface PageScaleRowPayload {
  /** Null on a skipped row. */
  scale: PdfScaleInput | null
  /** Where the suggestion came from and whether its readings agree (L1); absent on a skipped row. */
  from?: PageScaleOrigin
  agreement?: PageScaleAgreement
  /** Read with low confidence. */
  low?: boolean
}

type Row = AutoSetupRowDraft<PageScaleRowPayload>

/**
 * The page scale `pageId` has after Auto-setup as suggested (the regions step reads it): the
 * page's own when set by hand, else the suggestion, else the page's own; null for none.
 */
export function pageRatioAfterSetup(
  document: PdfDocument,
  sheet: IndexedSheet,
  data?: PageScalesData,
): number | null {
  const existing = pageScaleOf(document, sheet.pageId)
  if (existing && !hasAutoSetupMark(existing, 'page-scales')) return existing.ratio
  const page = document.pages.find((item) => item.id === sheet.pageId)
  const suggestion = suggestedPageScale(sheet, data?.viewports?.[page?.sourceIndex ?? -1] ?? [])
  return suggestion?.scale.ratio ?? existing?.ratio ?? null
}

export const pageScalesStep = defineAutoSetupStep<PageScalesData | undefined, PageScaleRowPayload>({
  kind: 'page-scales',
  name: 'Page scales',
  summary: (count) => (count === 1 ? '1 scale' : `${count} scales`),
  review: 'detect-scales',
  // The `/VP` fallback (AS15): the file is read only when a sheet's index names no scale.
  load: async ({ document, index, environment }) => {
    // Only the unscaled sheets' pages are read (each from its own file on a project tab).
    const unscaled = (index.sheets ?? []).flatMap((sheet) =>
      suggestedPageScale(sheet) || !pageLoaded(document, sheet.pageId) ? [] : [sheet.pageId],
    )
    if (!unscaled.length || !environment.viewports) return undefined
    return {
      viewports: await environment.viewports(document.documentId, unscaled).catch(() => []),
    }
  },
  rows: ({ document, index, data }) => {
    const pages = new Map(document.pages.map((page) => [page.id, page]))
    const rows: Row[] = []
    for (const sheet of index.sheets ?? []) {
      const page = pages.get(sheet.pageId)
      if (!page || !pageLoaded(document, page.id)) continue
      const existing = pageScaleOf(document, page.id)
      const current = existing ? calibrationScaleLabel(existing) : null
      const suggestion = suggestedPageScale(sheet, data?.viewports?.[page.sourceIndex] ?? [])
      if (!suggestion) {
        rows.push({
          key: page.id,
          kind: 'skipped',
          pageId: page.id,
          current,
          suggestion: null,
          note: NO_SCALE_FOUND_NOTE,
          payload: { scale: null },
        })
        continue
      }
      if (existing && sameScaleRatio(existing.ratio, suggestion.scale.ratio)) continue
      const kind = !existing
        ? 'add'
        : hasAutoSetupMark(existing, 'page-scales')
          ? 'update'
          : 'replace'
      const low = suggestion.confidence === 'low' || suggestion.confidence === 'none'
      const notes = [
        suggestion.from === 'largest-view' ? FROM_LARGEST_VIEW_NOTE : null,
        suggestion.from === 'vp' ? FROM_PDF_DATA_NOTE : null,
        low ? LOW_CONFIDENCE_NOTE : null,
      ].filter((note): note is string => !!note)
      rows.push({
        key: page.id,
        kind,
        pageId: page.id,
        current,
        suggestion: suggestion.scale.label,
        ...(notes.length ? { note: notes.join(' · ') } : {}),
        ...(low && kind !== 'replace' ? { ticked: false } : {}),
        payload: {
          scale: matchScaleInput(suggestion.scale, existing?.format),
          from: suggestion.from,
          agreement: suggestion.agreement,
          low,
        },
      })
    }
    return rows
  },
  mutation: (rows) => (candidate, base) => {
    for (const row of rows) {
      if (!row.pageId) refuse('The page is not in the document.')
      if (!row.payload.scale) continue
      setScaleMutation({ kind: 'page' }, [row.pageId], row.payload.scale)(candidate, base)
      const written = pageScaleOf(candidate, row.pageId)
      if (written) written.autoSetup = autoSetupMark('page-scales', row.key)
    }
  },
})
