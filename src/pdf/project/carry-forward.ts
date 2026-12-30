/**
 * Carry markups forward across files: when an issue brings in a sheet's new revision in another
 * PDF, the older page's markups are copied to the newer page at the same page coordinates as a slip
 * sheet inside one PDF copies them (`commands/slip-sheet.ts`, C4: no links, no Compare clouds),
 * with the measurement types (conditions), groups and zone sets they use (the markup clipboard's
 * paste, `clipboard/clipboard.ts`), and the page scale and scale regions with them, so carried
 * measurements keep their values. One undoable step on the newer document.
 *
 * `findCarriedCopy` tells whether a markup already has its copy on the newer page (same kind,
 * condition and extent): What changed offers Carry forward only for markups without one, and Redraw
 * selects the copy.
 */
import { IDENTITY_TRANSFORM } from '../../editor/actions/transform'
import type { HistoryMutation } from '../../shell/history/document-history'
import { markupClipboard, pasteMarkupsMutation, pastedMarkupsOnPage } from '../clipboard/clipboard'
import { markupCommandId, type MarkupCommandOptions, markupExtent } from '../commands/markups'
import { isCarriedForward } from '../commands/slip-sheet'
import type { PdfDocument } from '../model/document'
import { withAutoSetupMarkOnPage } from '../model/auto-setup-mark'
import type { PdfMarkup } from '../model/markup'

/**
 * The step on the newer document copying `older`'s markups of `olderPageId` (all carried-forward
 * kinds, or only `markupIds`) and, unless `markupIds` is given, its calibrations, onto
 * `newerPageId`. Null when there is nothing to copy.
 */
export function carryAcrossFilesMutation(
  older: PdfDocument,
  olderPageId: string,
  newerPageId: string,
  options: MarkupCommandOptions & { markupIds?: readonly string[] } = {},
): HistoryMutation<PdfDocument> | null {
  const only = options.markupIds ? new Set(options.markupIds) : null
  const originals = older.records.markups.filter(
    (markup) =>
      markup.pageId === olderPageId && isCarriedForward(markup) && (!only || only.has(markup.id)),
  )
  const calibrations = only
    ? []
    : older.records.calibrations.filter((calibration) => calibration.pageId === olderPageId)
  if (!originals.length && !calibrations.length) return null
  const clipboard = originals.length ? markupClipboard(older, originals) : null
  return (candidate, base) => {
    if (clipboard) {
      const copies = pastedMarkupsOnPage(
        candidate,
        clipboard,
        { pageId: newerPageId, transform: IDENTITY_TRANSFORM },
        // A piece keeps its cut edges, so it measures as it did; a linked item stays in one PDF.
        { ...options, seam: 'edges' },
      )
      if (copies?.length) pasteMarkupsMutation(copies, clipboard, options)(candidate, base)
    }
    if (!candidate.pages.some((page) => page.id === newerPageId)) return
    for (const calibration of calibrations)
      candidate.records.calibrations.push({
        ...withAutoSetupMarkOnPage(structuredClone(calibration), olderPageId, newerPageId),
        id: markupCommandId(options),
        pageId: newerPageId,
      })
  }
}

const EXTENT_TOLERANCE_MM = 0.01

/** The copy of `original` on `newerPageId` of `newer` (same kind, condition, extent), or null. */
export function findCarriedCopy(
  newer: Pick<PdfDocument, 'records'>,
  newerPageId: string,
  original: PdfMarkup,
): PdfMarkup | null {
  const extent = markupExtent(original)
  const typeId = 'typeId' in original ? original.typeId : undefined
  return (
    newer.records.markups.find((markup) => {
      if (markup.pageId !== newerPageId || markup.kind !== original.kind) return false
      if (('typeId' in markup ? markup.typeId : undefined) !== typeId) return false
      const other = markupExtent(markup)
      return (
        Math.abs(other.minX - extent.minX) < EXTENT_TOLERANCE_MM &&
        Math.abs(other.minY - extent.minY) < EXTENT_TOLERANCE_MM &&
        Math.abs(other.maxX - extent.maxX) < EXTENT_TOLERANCE_MM &&
        Math.abs(other.maxY - extent.maxY) < EXTENT_TOLERANCE_MM
      )
    }) ?? null
  )
}
