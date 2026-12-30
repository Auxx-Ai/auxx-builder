/**
 * The clipboard across the sheets of one stitched plan. With Stitch on, Cut and Copy hold every
 * markup of the selection, a linked item whole (every piece, on whatever sheet), with each page's
 * map to grid mm and the plan's `groupId` (`PdfClipboardStitch`). Paste with Stitch on in the same
 * plan puts each piece back on its own page (in place), or moves the whole set in grid mm and
 * places each markup through the fit of the sheet it lands on (at the cursor); a linked item is
 * then cut again as a new item, one undo step. Paste with Stitch off, or in another plan or
 * document, takes one sheet's pieces as before (pdf-stitch-view.md choice 15,
 * `stitchFallbackClipboard`).
 *
 * The clipboard is not saved in a design or a PDF, so this is no schema step; the field is
 * optional in the stored clipboard, which a build before it reads as a plain copy.
 */
import {
  compose,
  IDENTITY_TRANSFORM,
  inverse,
  applyPoint,
  type Transform2D,
  translation,
} from '../../editor/actions/transform'
import type { Point2 } from '../../geometry/vec2'
import type { HistoryMutation } from '../../shell/history/document-history'
import { markupCommandId, type MarkupCommandOptions, markupExtent } from '../commands/markups'
import { recutSeamItems } from '../commands/seam-items'
import { addGuideLinesMutation } from '../commands/guide-lines'
import { pastedGuideLinesOnPage } from '../guide-lines/clipboard'
import { clonePdfDocument, type PdfDocument } from '../model/document'
import type { PdfGuideLine } from '../model/guide-line'
import type { PdfMarkup } from '../model/markup'
import { seamOwnerAt, type SeamFrame } from '../takeoff/seam-cut'
import { affineOfMap, seamCellOfPage } from '../edit/stitch-modify'
import {
  markupsCentre,
  type PdfClipboardBasePoint,
  type PdfClipboardStitch,
  type PdfMarkupClipboard,
  type PdfPastePlacement,
  type PdfPasteTarget,
  pastedMarkupsOnPage,
  pasteMarkupsMutation,
  placementSources,
} from './clipboard'

/** `markups` with every piece of each linked item among them, in document order. */
function withWholeItems(document: PdfDocument, markups: readonly PdfMarkup[]): PdfMarkup[] {
  const ids = new Set(markups.map((markup) => markup.id))
  const items = new Set(markups.flatMap((markup) => (markup.seamItemId ? [markup.seamItemId] : [])))
  return document.records.markups.filter(
    (markup) => ids.has(markup.id) || (!!markup.seamItemId && items.has(markup.seamItemId)),
  )
}

/**
 * What a Cut or Copy with Stitch on holds: the selected markups with each linked item whole, and
 * the plan with each page's map to grid mm. Null when a page held is outside the plan (a sheet of
 * another plan, or of another PDF of the set): the copy is then made as with Stitch off.
 */
export function stitchedSelection(
  document: PdfDocument,
  selected: readonly PdfMarkup[],
  lines: readonly PdfGuideLine[],
  basePoint: PdfClipboardBasePoint | undefined,
  frame: SeamFrame,
): { markups: PdfMarkup[]; stitch: PdfClipboardStitch } | null {
  const markups = withWholeItems(document, selected)
  const pageIds = [
    ...new Set([
      ...markups.map((markup) => markup.pageId),
      ...lines.map((line) => line.pageId),
      ...(basePoint ? [basePoint.pageId] : []),
    ]),
  ]
  const pages: PdfClipboardStitch['pages'] = []
  for (const pageId of pageIds) {
    const cell = seamCellOfPage(frame, pageId)
    if (!cell || !document.pages.some((page) => page.id === pageId)) return null
    pages.push({ pageId, toGrid: affineOfMap(cell.toGrid) })
  }
  return { markups, stitch: { groupId: frame.groupId, pages } }
}

/**
 * The default base point of a stitched copy (Q2 across sheets): the centre of the markups' extent
 * in grid mm, on the first markup's page. Null: no markups.
 */
export function stitchedCentre(
  markups: readonly PdfMarkup[],
  stitch: PdfClipboardStitch,
): PdfClipboardBasePoint | null {
  if (!markups.length) return null
  const maps = new Map(stitch.pages.map((page) => [page.pageId, page.toGrid]))
  const corners = markups.flatMap((markup) => {
    const map = maps.get(markup.pageId)
    const e = markupExtent(markup)
    return map
      ? [
          { x: e.minX, y: e.minY },
          { x: e.maxX, y: e.minY },
          { x: e.maxX, y: e.maxY },
          { x: e.minX, y: e.maxY },
        ].map((corner) => applyPoint(map, corner))
      : []
  })
  const first = maps.get(markups[0].pageId)
  if (!first || !corners.length) return null
  const xs = corners.map((p) => p.x)
  const ys = corners.map((p) => p.y)
  const centre = {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2,
  }
  return { pageId: markups[0].pageId, point: applyPoint(inverse(first), centre) }
}

/**
 * The clipboard as a paste outside its plan takes it (choice 15): of each linked item only the
 * pieces of one page, the target page where it has some, else the first piece's. A clipboard
 * made with Stitch off is returned as it is.
 */
export function stitchFallbackClipboard<C extends Pick<PdfMarkupClipboard, 'markups' | 'stitch'>>(
  clipboard: C,
  pageId: string | null | undefined,
): C {
  if (!clipboard.stitch) return clipboard
  const pageOf = new Map<string, string>()
  for (const { seamItemId: item, pageId: page } of clipboard.markups)
    if (item && (page === pageId || !pageOf.has(item))) pageOf.set(item, page)
  const { stitch: _stitch, ...rest } = clipboard
  return {
    ...rest,
    markups: clipboard.markups.filter(
      (m) => !m.seamItemId || m.pageId === pageOf.get(m.seamItemId),
    ),
  } as C
}

/** Whether a paste of `clipboard` into `document` with `frame` is a stitched one. */
function stitchedHere(
  document: PdfDocument,
  clipboard: PdfMarkupClipboard,
  frame: SeamFrame | null | undefined,
): frame is SeamFrame {
  const stitch = clipboard.stitch
  return (
    !!frame &&
    !!stitch &&
    stitch.groupId === frame.groupId &&
    clipboard.documentId === document.documentId &&
    stitch.pages.every(
      ({ pageId }) =>
        !!seamCellOfPage(frame, pageId) && document.pages.some((page) => page.id === pageId),
    )
  )
}

const TERM_TOLERANCE = 1e-12
const snapTerm = (value: number) =>
  [0, 1, -1].find((exact) => Math.abs(value - exact) <= TERM_TOLERANCE) ?? value

/** The rounding of a composition taken off its linear terms, so a move stays a translation. */
const tidy = (t: Transform2D): Transform2D => ({
  a: snapTerm(t.a),
  b: snapTerm(t.b),
  c: snapTerm(t.c),
  d: snapTerm(t.d),
  tx: t.tx,
  ty: t.ty,
})

/**
 * From page `from`'s mm to page `to`'s mm with the move `delta` (grid mm) between: each through
 * its sheet's fit. On one page it is a pure translation, read exactly through the fit.
 */
function pageMove(frame: SeamFrame, from: string, to: string, delta: Point2): Transform2D {
  const source = seamCellOfPage(frame, from)!
  const target = seamCellOfPage(frame, to)!
  if (from === to) {
    if (!delta.x && !delta.y) return IDENTITY_TRANSFORM
    const origin = source.toGrid({ x: 0, y: 0 })
    const moved = source.toPage({ x: origin.x + delta.x, y: origin.y + delta.y })
    const back = source.toPage(origin)
    return translation({ x: moved.x - back.x, y: moved.y - back.y })
  }
  return tidy(
    compose(compose(affineOfMap(source.toGrid), translation(delta)), affineOfMap(target.toPage)),
  )
}

/** What a stitched paste does: its one step, and what it added (for the selection and Review). */
export interface StitchedPaste {
  mutation: HistoryMutation<PdfDocument>
  /** Every markup and guide line it added, read from a dry run (pieces cut again included). */
  selectIds: string[]
  /** The pages pasted on, in the order placed. */
  pageIds: string[]
  /** Per placement, each new markup's id by its clipboard source's. */
  pasted: { pageId: string; pairs: { sourceId: string; id: string }[] }[]
}

/**
 * The paste of `clipboard` with Stitch on (see the header), or null when it is not a stitched one
 * (Stitch off, no stitch held, another plan or document, or a cursor off the plan): the caller
 * pastes as before. A refusal (a piece that cannot be saved on a sheet it reaches) is the
 * `SEAM_REFUSALS` text, nothing saved.
 */
export function stitchedPaste(
  document: PdfDocument,
  clipboard: PdfMarkupClipboard,
  target: PdfPasteTarget,
  frame: SeamFrame | null | undefined,
  options?: MarkupCommandOptions,
): StitchedPaste | { refusal: string } | null {
  if (!stitchedHere(document, clipboard, frame)) return null
  const held = new Map(clipboard.stitch!.pages.map((page) => [page.pageId, page.toGrid]))
  let delta: Point2 = { x: 0, y: 0 }
  if (target.mode === 'cursor') {
    const cell = seamCellOfPage(frame, target.pageId)
    const baseMap = held.get(clipboard.basePoint.pageId)
    if (!cell || !baseMap) return null
    const at = cell.toGrid(target.point)
    const base = applyPoint(baseMap, clipboard.basePoint.point)
    delta = { x: at.x - base.x, y: at.y - base.y }
  }
  const onPage = (pageId: string) => document.pages.some((page) => page.id === pageId)
  /** The page a markup lands on: the sheet under its moved centre, else its own. */
  const landing = (markup: PdfMarkup): string => {
    if (target.mode !== 'cursor') return markup.pageId
    const centre = applyPoint(held.get(markup.pageId)!, markupsCentre([markup]))
    const owner = seamOwnerAt(frame, { x: centre.x + delta.x, y: centre.y + delta.y })
    return owner && onPage(owner.pageId) ? owner.pageId : markup.pageId
  }
  // One placement per source page and landing page.
  const groups = new Map<string, { from: string; to: string; ids: string[] }>()
  for (const markup of clipboard.markups) {
    const to = landing(markup)
    const key = `${markup.pageId}\u0000${to}`
    const group = groups.get(key) ?? { from: markup.pageId, to, ids: [] }
    group.ids.push(markup.id)
    groups.set(key, group)
  }
  const fresh = new Map<string, string>()
  for (const markup of clipboard.markups)
    if (markup.seamItemId && !fresh.has(markup.seamItemId))
      fresh.set(markup.seamItemId, markupCommandId(options))
  const pages = [...groups.values()].map(({ from, to, ids }) => {
    const placement: PdfPastePlacement = {
      pageId: to,
      transform: pageMove(frame, from, to, delta),
      sourcePageIds: [from],
      markupIds: ids,
    }
    const sources = placementSources(clipboard, placement)
    // A piece's copy keeps its cut edges, under its item's new id; `recutSeamItems` cuts it again.
    const markups = (
      pastedMarkupsOnPage(document, clipboard, placement, { ...options, seam: 'item' }) ?? []
    ).map((copy, index) => {
      const item = sources[index]?.seamItemId
      if (item) copy.seamItemId = fresh.get(item)!
      return copy
    })
    return { placement, markups, sources }
  })
  // Guide lines stay on their own page, moved with the set.
  const lineSources = [...new Set((clipboard.guideLines ?? []).map((line) => line.pageId))]
  const lines = lineSources.flatMap(
    (pageId) =>
      pastedGuideLinesOnPage(
        document,
        clipboard.guideLines,
        {
          pageId,
          transform: pageMove(frame, pageId, pageId, delta),
          sourcePageIds: [pageId],
        },
        options,
      ).lines,
  )
  const items = new Set(fresh.values())
  const pool: string[] = []
  const mutation: HistoryMutation<PdfDocument> = (candidate, base) => {
    let next = 0
    const newId = () => (pool[next++] ??= markupCommandId(options))
    for (const page of pages)
      if (page.markups.length)
        pasteMarkupsMutation(
          page.markups,
          { ...clipboard, markups: page.sources },
          options,
        )(candidate, base)
    if (lines.length) addGuideLinesMutation(lines)(candidate, base)
    recutSeamItems(candidate, frame, items, {
      newId,
      ...(options?.now ? { now: options.now } : {}),
    })
  }
  const dry = clonePdfDocument(document)
  try {
    mutation(dry, document)
  } catch (error) {
    return { refusal: error instanceof Error ? error.message : String(error) }
  }
  const plain = new Set(pages.flatMap((page) => page.markups.map((markup) => markup.id)))
  const selectIds = [
    ...dry.records.markups
      .filter(
        (markup) =>
          !document.records.markups.some((old) => old.id === markup.id) &&
          (plain.has(markup.id) || (!!markup.seamItemId && items.has(markup.seamItemId))),
      )
      .map((markup) => markup.id),
    ...lines.map((line) => line.id),
  ]
  const placed = pages.filter((page) => page.markups.length)
  return {
    mutation,
    selectIds,
    pageIds: [...new Set([...placed.map((page) => page.placement.pageId), ...lineSources])],
    pasted: placed.map((page) => ({
      pageId: page.placement.pageId,
      pairs: page.markups.map((markup, i) => ({ sourceId: page.sources[i].id, id: markup.id })),
    })),
  }
}
