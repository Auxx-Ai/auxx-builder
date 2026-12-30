/**
 * Slip sheets: the new revision's pages of one member PDF in one undoable step. The new pages are
 * already appended to the document's source (`session/page-files`, as Insert pages); this step
 * takes the new source, puts each new page in the place of the page it replaces and makes the old
 * one an earlier version (`model/page-versions.ts`), and inserts the pages added as new sheets.
 *
 * - A replacing page keeps the sheet's label (links, Batch Link and Go to page find the sheet as
 *   before) and names the old page as its `previousVersionId`; the old page leaves the page order
 *   for `pageVersions` with `supersededBy`, keeping its markups and calibrations, read-only.
 * - With `carryMarkups` (C4, on by default in the dialog) the old page's markups are copied to the
 *   new page at the same page coordinates (new ids, `copiedMarkup`; their groups copied with them)
 *   except links and Compare clouds, and its page scale and scale regions are copied too, so the
 *   carried measurements keep their values. The originals stay on the old version.
 * - A piece of a linked item across a seam: the link leaves the old page with or without
 *   `carryMarkups`, as what acts on an item acts on current pieces only, and a carried copy takes
 *   it, being the same item on a new revision. Cut edges stay on both, so the numbers stay.
 * - An added page goes after `afterPageId` (a replaced page means its new page), or at the end.
 * - With `issue`, every new page, replacing or added, names the issue it came with
 *   (`PdfPage.issue`); the earlier versions keep theirs.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument, PdfPage, PdfPageIssue, PdfSource } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { withAutoSetupMarkOnPage } from '../model/auto-setup-mark'
import {
  addMarkupCopiesMutation,
  copiedMarkup,
  type MarkupCommandOptions,
  markupCommandId,
  refuse,
} from './markups'
import { PAGE_REFUSALS } from './pages'

export const SLIP_SHEET_REFUSALS = Object.freeze({
  nothing: 'There is no page to replace or add.',
  replaced: 'A page to replace is no longer in the PDF.',
  twice: 'A page is replaced twice.',
  newPage: 'A new page is missing.',
})

export interface SlipSheetReplacement {
  /** The current page the new page replaces. */
  oldPageId: string
  newPageId: string
}

export interface SlipSheetAddition {
  newPageId: string
  /** The page it follows in the order (a replaced page: its new page); null: the end. */
  afterPageId: string | null
}

/** Whether a markup is carried forward to the new version (C4: no links, no Compare clouds). */
export const isCarriedForward = (markup: PdfMarkup): boolean =>
  markup.kind !== 'link' && markup.compare === undefined

export function slipSheetMutation(input: {
  /** The source the new pages were appended to: a document whose source changed is refused. */
  previousAssetId: string
  source: PdfSource
  /** The new pages (on the new source's appended page indexes). */
  pages: readonly PdfPage[]
  replacements: readonly SlipSheetReplacement[]
  additions: readonly SlipSheetAddition[]
  carryMarkups: boolean
  /** The issue the new pages came with (VS18); absent: none named. */
  issue?: PdfPageIssue
  options?: MarkupCommandOptions
}): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    if (candidate.source.assetId !== input.previousAssetId) refuse(PAGE_REFUSALS.stale)
    if (!input.replacements.length && !input.additions.length) refuse(SLIP_SHEET_REFUSALS.nothing)
    const fresh = new Map(input.pages.map((page) => [page.id, page]))
    const take = (id: string): PdfPage => {
      const page = fresh.get(id) ?? refuse(SLIP_SHEET_REFUSALS.newPage)
      fresh.delete(id)
      const copy = structuredClone(page)
      delete copy.supersededBy
      delete copy.previousVersionId
      delete copy.issue
      if (input.issue) copy.issue = { ...input.issue }
      return copy
    }
    candidate.source = { ...input.source }
    const versions = candidate.pageVersions ?? []
    const replacedBy = new Map<string, string>()
    const carried: { oldPageId: string; newPageId: string }[] = []
    for (const { oldPageId, newPageId } of input.replacements) {
      if (replacedBy.has(oldPageId)) refuse(SLIP_SHEET_REFUSALS.twice)
      const index = candidate.pages.findIndex((page) => page.id === oldPageId)
      if (index < 0) refuse(SLIP_SHEET_REFUSALS.replaced)
      const old = candidate.pages[index]
      const next = take(newPageId)
      next.label = old.label
      next.previousVersionId = old.id
      candidate.pages[index] = next
      versions.push({ ...old, supersededBy: next.id })
      replacedBy.set(oldPageId, next.id)
      carried.push({ oldPageId, newPageId: next.id })
    }
    for (const { newPageId, afterPageId } of input.additions) {
      const after = afterPageId === null ? null : (replacedBy.get(afterPageId) ?? afterPageId)
      const at = after === null ? -1 : candidate.pages.findIndex((page) => page.id === after)
      const page = take(newPageId)
      candidate.pages.splice(at < 0 ? candidate.pages.length : at + 1, 0, page)
      if (afterPageId !== null) replacedBy.set(afterPageId, page.id)
    }
    if (versions.length) candidate.pageVersions = versions
    const archived = (markup: PdfMarkup, oldPageId: string): PdfMarkup => {
      if (markup.pageId !== oldPageId || !markup.seamItemId) return markup
      const { seamItemId: _left, ...rest } = markup
      return rest as PdfMarkup
    }
    if (!input.carryMarkups) {
      for (const { oldPageId } of carried)
        candidate.records.markups = candidate.records.markups.map((m) => archived(m, oldPageId))
      return
    }
    for (const { oldPageId, newPageId } of carried) {
      const originals = candidate.records.markups.filter(
        (markup) => markup.pageId === oldPageId && isCarriedForward(markup),
      )
      if (originals.length) {
        const copies = originals.map((markup) =>
          copiedMarkup(markup, { ...input.options, pageId: newPageId, seam: 'item' }),
        )
        addMarkupCopiesMutation(originals, copies, input.options)(candidate, base)
      }
      candidate.records.markups = candidate.records.markups.map((m) => archived(m, oldPageId))
      const calibrations = candidate.records.calibrations.filter(
        (calibration) => calibration.pageId === oldPageId,
      )
      for (const calibration of calibrations)
        candidate.records.calibrations.push({
          ...withAutoSetupMarkOnPage(structuredClone(calibration), oldPageId, newPageId),
          id: markupCommandId(input.options),
          pageId: newPageId,
        })
      // Guide lines and the rulers' settings follow the sheet.
      const guideLines = (candidate.records.guideLines ?? []).filter(
        (line) => line.pageId === oldPageId,
      )
      for (const line of guideLines)
        candidate.records.guideLines!.push({
          ...structuredClone(line),
          id: markupCommandId(input.options),
          pageId: newPageId,
        })
      const oldPage = candidate.pageVersions?.find((page) => page.id === oldPageId)
      const newPage = candidate.pages.find((page) => page.id === newPageId)
      if (oldPage && newPage) {
        if (oldPage.rulerOrigin) newPage.rulerOrigin = { ...oldPage.rulerOrigin }
        if (oldPage.rulerUnits) newPage.rulerUnits = oldPage.rulerUnits
      }
    }
  }
}
