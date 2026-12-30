/**
 * Batch Link's review and create (from the drawing index's callouts since
 * docs/plans/editor/pdf-links-from-index.md): the targets of a scope, the review rows of the
 * index's callouts against the links earlier runs made, and the command that writes one document's
 * checked rows as one undo step. Pure.
 *
 * - **Targets** are the scope's pages by sheet number (read from the title block by the index),
 *   else by page label (LK4). A callout names the sheets it resolved to (LK3: in its own document
 *   or another PDF of its set); each is found among the targets by sheet number, then by page
 *   label. One target: the row's. Several: the one in the callout's own document when it is the
 *   only one there, else the row offers them as a choice and cannot be checked until one is
 *   picked (`batchLinkChoose`). A callout naming its own page is left out.
 * - **The hotspot** is the reference's characters inside the callout's line (LK5,
 *   `IndexedCallout.hotspot`); the matched text is the reference as written.
 * - **Re-run.** A link earlier runs made (`generated`) is kept, updated or removed: it is matched
 *   to a callout on the same page with the same matched text and target whose box it overlaps.
 *   Matched and unchanged: Keep (nothing written); matched and moved or retargeted: Update (in
 *   place, its id kept, tagged with this run); not matched: Remove. Only pages whose callouts are
 *   current take part (a page still indexing keeps its links), and only links to the run's targets
 *   (and links whose page target is gone from a scoped document); links drawn or edited by hand
 *   carry no tag and are never touched, and a callout under one gives no row. A locked generated
 *   link is never written: when matched it is a Keep, else it is left out of the review.
 * - **Regions**: a callout with a detail links to the box of the view with that detail number on
 *   the target sheet, `from` filled; no such view (or no detail), the page, fitted. A re-run looks
 *   the view up again by the link's `from` and gives an Update when its region moved; a target
 *   whose views are not indexed keeps the link's region. A new detail callout whose target's views
 *   are still being read (its document has views on other pages, or a run reading them is going:
 *   `viewsComing`) gets no row until they are, so a run during indexing never writes a page link
 *   for it; a link to the page made earlier turns into an Update.
 * - **Style** (LK11): new links take the run's style; updated links keep theirs unless the run
 *   restyles them.
 * - **Register sheets**: a callout resolved against the register names a sheet at its current
 *   revision (`CalloutKey.pageId`). Its target is that page: the scope's page when the revision is
 *   in a scoped PDF (a page skipped there gets no link), else, for a sheet file, a target of its
 *   own (`batchLinkSheetTarget`; no index of its file is needed, its views come with the reading,
 *   `targetViews`). The link written is a `document` action naming the revision's file (`sf-…`) and
 *   page index, as to another PDF. A link an earlier run made to an older revision of the sheet is
 *   matched to the sheet's target through the register (`sheets` of a reading), so a re-run updates
 *   it to the current revision.
 * - **Spec sections**: a section number on a sheet resolved to a register spec section
 *   (`CalloutKey.spec`) is a callout like any other: its target the section's first page at its
 *   current revision, shown "Spec 09 21 16 Gypsum Board"; a section's own numbers name no link to
 *   itself.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import { ensureLinksLayer } from '../commands/layers'
import { setLinksStyleMutation } from '../commands/link-look'
import {
  addMarkupsMutation,
  deleteMarkupsMutation,
  markupById,
  type MarkupCommandOptions,
  markupCommandId,
  refuse,
  setMarkupGeometriesMutation,
} from '../commands/markups'
import { foldSheetNumber } from '../drawing/title-block'
import type { DrawingView } from '../drawing/views'
import { followPage } from '../../persistence/page-ref-resolve'
import type { ProjectSheet } from '../../persistence/project-register'
import {
  sheetFileOfDocument,
  sheetFileOfPage,
  sheetFilePageId,
} from '../../persistence/sheet-file-ref'
import type { CalloutTarget, IndexedCallout } from '../drawing-index/passes'
import { newLinkMarkup, type PdfLinkMarkup } from '../links/commands'
import {
  linkActionRegion,
  linkRegionOfView,
  sameLinkRegion,
  viewOfRegionSource,
} from '../links/link-regions'
import { linkFileName } from '../links/targets'
import { specLabel } from '../drawing-index/spec-references'
import type { PdfDocument } from '../model/document'
import type {
  PdfLinkAction,
  PdfLinkHotspot,
  PdfLinkRegion,
  PdfLinkRegionSource,
  PdfLinkStyle,
} from '../model/link'
import type { PdfMarkup, PdfMarkupBox } from '../model/markup'

/** How a callout names its target. */
export type BatchLinkPattern = 'label' | 'detail/label' | 'label/detail'

/** A page of the scope that callouts can name. */
export interface BatchLinkTarget {
  /** `documentId:pageId`. */
  key: string
  documentId: string
  documentName: string
  pageId: string
  /** The page's place in its document, from 0. */
  pageIndex: number
  /** What the page is shown by: its sheet number, else its page label. */
  label: string
  /** The sheet number the index read on the page. */
  sheetNumber?: string
  /** The page label (may be empty). */
  pageLabel: string
  /**
   * The file name a link from another document names (`PdfLinkAction.fileName`): with a set as
   * the scope the member's saved file name (S5), else the document's name with `.pdf`.
   */
  fileName?: string
}

/** One document's callouts as the index has them (`CalloutReading`): current pages only. */
export interface BatchLinkReading {
  callouts: ReadonlyMap<string, readonly IndexedCallout[]>
  /** Each page's current views by page id (LK8); a page absent: its views are not indexed. */
  views?: ReadonlyMap<string, readonly DrawingView[]>
  /** A run reading the document's views is going: a page without them yet is waited for. */
  viewsComing?: boolean
  /** The views of register target sheets in other files by `documentId:pageId`. */
  targetViews?: ReadonlyMap<string, readonly DrawingView[]>
  /** The register the callouts were resolved against; absent without one. */
  sheets?: readonly ProjectSheet[]
}

/** What a sheet file target is shown in (its "document" in the review). */
export const BATCH_LINK_SHEET_FILE_NAME = 'Project sheet'

/**
 * The target of a register key naming a sheet file's page: shown by the sheet's number, its link
 * naming the file `<number>.pdf`, opened at the page's index in its file. Null for any other key.
 */
export function batchLinkSheetTarget(key: CalloutTarget): BatchLinkTarget | null {
  if (!key.documentId || !key.pageId || key.sheetId === undefined) return null
  const file = sheetFileOfPage(key.documentId, key.pageId)
  if (!file) return null
  return {
    key: `${key.documentId}:${key.pageId}`,
    documentId: key.documentId,
    documentName: BATCH_LINK_SHEET_FILE_NAME,
    pageId: key.pageId,
    pageIndex: file.sourceIndex,
    label: key.spec ? specLabel(key.sheet, key.title) : key.sheet,
    sheetNumber: key.sheet,
    pageLabel: '',
    fileName: linkFileName(key.sheet),
  }
}

/**
 * The scope's pages with a sheet number or a label, in scope order. `fileNames`: the file name
 * links to each document name (a set's members, S5); absent or not listed, the document's name.
 * `sheetNumbers`: the sheet numbers the index read, by document id then page id.
 */
export function batchLinkTargets(
  documents: readonly PdfDocument[],
  fileNames?: ReadonlyMap<string, string>,
  sheetNumbers?: ReadonlyMap<string, ReadonlyMap<string, string>>,
): BatchLinkTarget[] {
  return documents.flatMap((document) => {
    const numbers = sheetNumbers?.get(document.documentId)
    return document.pages.flatMap((page, pageIndex): BatchLinkTarget[] => {
      const sheetNumber = numbers?.get(page.id)?.trim() || undefined
      const pageLabel = page.label.trim()
      const label = sheetNumber ?? pageLabel
      if (!label) return []
      return [
        {
          key: `${document.documentId}:${page.id}`,
          documentId: document.documentId,
          documentName: document.name,
          pageId: page.id,
          pageIndex,
          label,
          ...(sheetNumber ? { sheetNumber } : {}),
          pageLabel,
          ...(fileNames?.has(document.documentId)
            ? { fileName: fileNames.get(document.documentId) }
            : {}),
        },
      ]
    })
  })
}

/**
 * Whether a target is checked when the dialog opens: a label of digits only (the page numbers a
 * PDF without page labels shows) would link every number on the sheets, so it starts unchecked.
 */
export const batchLinkTargetCheckedByDefault = (target: Pick<BatchLinkTarget, 'label'>): boolean =>
  !/^\d+$/.test(target.label)

export type BatchLinkRowState = 'new' | 'update' | 'keep' | 'remove'

/** One line of the review. */
export interface BatchLinkRow {
  /** `new:…` for a callout without a link, else `link:<markup id>`. */
  id: string
  state: BatchLinkRowState
  documentId: string
  /** The page the link is on. */
  pageId: string
  /** The reference matched (a Remove row: the text the link was made for). */
  text: string
  /** The whole line the reference is in. */
  line?: string
  pattern?: BatchLinkPattern
  /** The target; null for a Remove row whose target is gone and for a choice not made yet. */
  target: BatchLinkTarget | null
  /** The targets an ambiguous callout names (LK4), one to pick. */
  choices?: BatchLinkTarget[]
  /** The region each choice opens at by target key (LK8); absent or null: the page, fitted. */
  choiceRegions?: Readonly<Record<string, PdfLinkRegion | null>>
  /** What the link opens after the run (a Remove row: what it opened); null until chosen. */
  action: PdfLinkAction | null
  /** The hotspot after the run; absent on a Remove row. */
  box?: PdfMarkupBox
  /** The existing link (Update, Keep, Remove). */
  linkId?: string
  /** A locked link: shown, never written. */
  locked?: boolean
}

/** The action of a link from `sourceDocumentId` to `target`, at `region` (LK6) or fitted. */
export function batchLinkAction(
  sourceDocumentId: string,
  target: BatchLinkTarget,
  region?: PdfLinkRegion | null,
): PdfLinkAction {
  const at = region ? structuredClone(region) : null
  return target.documentId === sourceDocumentId
    ? { kind: 'page', pageId: target.pageId, ...(at ? { view: at } : {}) }
    : {
        kind: 'document',
        documentId: target.documentId,
        fileName: target.fileName ?? linkFileName(target.documentName),
        ...(target.pageLabel ? { pageLabel: target.pageLabel } : {}),
        pageIndex: target.pageIndex,
        ...(at ? { region: at } : {}),
      }
}

/** `row` with the target `targetKey` picked among its choices (LK4); else `row` as it is. */
export function batchLinkChoose(row: BatchLinkRow, targetKey: string): BatchLinkRow {
  const target = row.choices?.find((choice) => choice.key === targetKey)
  if (!target) return row
  return {
    ...row,
    target,
    action: batchLinkAction(row.documentId, target, row.choiceRegions?.[target.key]),
  }
}

/**
 * The region a link to `target` opens at (LK8): the view `from` names among the target page's
 * views (a re-run: the link's `from`; a new link: the callout's detail on the target sheet), or
 * null for the page, fitted. Views not indexed: `kept` (the link's region as it is).
 */
export function batchLinkRegion(
  target: BatchLinkTarget,
  detail: string | null,
  readings: ReadonlyMap<string, BatchLinkReading>,
  kept?: PdfLinkRegion,
): PdfLinkRegion | null {
  const views = targetViewsOf(target, readings)
  if (!views) return kept ?? null
  const sheet = target.sheetNumber ?? target.label
  const from: Pick<PdfLinkRegionSource, 'detail' | 'title'> | null = kept?.from
    ? kept.from
    : detail
      ? { detail }
      : null
  const view = from ? viewOfRegionSource(views, from) : null
  return view ? linkRegionOfView(view, sheet) : null
}

/** The views of `target`'s page: its document's reading, else a reading's register target views. */
function targetViewsOf(
  target: BatchLinkTarget,
  readings: ReadonlyMap<string, BatchLinkReading>,
): readonly DrawingView[] | undefined {
  const own = readings.get(target.documentId)?.views?.get(target.pageId)
  if (own) return own
  for (const reading of readings.values()) {
    const found = reading.targetViews?.get(target.key)
    if (found) return found
  }
  return undefined
}

/**
 * Whether the views of `target` are still to come (LK8): not on the target page yet, while its
 * document has views on other pages (a run going page by page) or a run reading them is going (a
 * PDF of the set indexed in the background). A document with none indexed and no run is not waited
 * for: its links open the page.
 */
function viewsPending(
  target: BatchLinkTarget,
  readings: ReadonlyMap<string, BatchLinkReading>,
): boolean {
  const reading = readings.get(target.documentId)
  if (!reading || reading.views?.has(target.pageId)) return false
  return !!reading.views?.size || !!reading.viewsComing
}

/** The target `action` of a link in `documentId` opens, among `targets`; null when none. */
function targetOfAction(
  documentId: string,
  action: PdfLinkAction,
  targets: readonly BatchLinkTarget[],
  sheets?: readonly ProjectSheet[],
): BatchLinkTarget | null {
  const direct = directTargetOfAction(documentId, action, targets)
  if (direct || !sheets?.length) return direct
  // A link to an older revision of a register sheet: the sheet's current revision.
  let page: { documentId: string; pageId: string } | null = null
  if (action.kind === 'page') page = { documentId, pageId: action.pageId }
  else if (action.kind === 'document' && action.documentId) {
    const sha256 = sheetFileOfDocument(action.documentId)
    if (sha256)
      page = {
        documentId: action.documentId,
        pageId: sheetFilePageId(sha256, action.pageIndex ?? 0),
      }
  }
  if (!page) return null
  const followed = followPage(page.documentId, page.pageId, sheets)
  if (followed.sheetId === undefined) return null
  return (
    targets.find((t) => t.documentId === followed.documentId && t.pageId === followed.pageId) ??
    null
  )
}

function directTargetOfAction(
  documentId: string,
  action: PdfLinkAction,
  targets: readonly BatchLinkTarget[],
): BatchLinkTarget | null {
  if (action.kind === 'page')
    return targets.find((t) => t.documentId === documentId && t.pageId === action.pageId) ?? null
  if (action.kind !== 'document' || !action.documentId) return null
  const inDocument = targets.filter((t) => t.documentId === action.documentId)
  return (
    inDocument.find((t) => action.pageLabel !== undefined && t.pageLabel === action.pageLabel) ??
    inDocument.find((t) => action.pageIndex !== undefined && t.pageIndex === action.pageIndex) ??
    null
  )
}

/** Whether `action` opens a page that is gone from a scoped document (its link only misleads). */
function targetGone(
  documentId: string,
  action: PdfLinkAction,
  documents: readonly PdfDocument[],
): boolean {
  if (action.kind === 'page') {
    const own = documents.find((document) => document.documentId === documentId)
    return !!own && !own.pages.some((page) => page.id === action.pageId)
  }
  if (action.kind !== 'document' || !action.documentId) return false
  const other = documents.find((document) => document.documentId === action.documentId)
  if (!other) return false
  return !other.pages.some(
    (page, index) =>
      (action.pageLabel !== undefined && page.label.trim() === action.pageLabel) ||
      (action.pageLabel === undefined && index === action.pageIndex),
  )
}

/** Axis-aligned bounds of a turned box or a hotspot, page mm. */
function boxBounds(box: PdfMarkupBox) {
  const r = (box.rotationDeg * Math.PI) / 180
  const c = Math.abs(Math.cos(r))
  const s = Math.abs(Math.sin(r))
  const hw = (box.widthMm * c + box.heightMm * s) / 2
  const hh = (box.widthMm * s + box.heightMm * c) / 2
  return {
    minX: box.center.x - hw,
    maxX: box.center.x + hw,
    minY: box.center.y - hh,
    maxY: box.center.y + hh,
  }
}
function hotspotBounds(hotspot: PdfLinkHotspot) {
  if (hotspot.shape !== 'polygon') return boxBounds(hotspot.box)
  const xs = hotspot.points.map((p) => p.x)
  const ys = hotspot.points.map((p) => p.y)
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  }
}
const overlaps = (a: ReturnType<typeof boxBounds>, b: ReturnType<typeof boxBounds>) =>
  a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY

/** Saved points are rounded to 0.01 mm: equal within half of that. */
const near = (a: number, b: number) => Math.abs(a - b) < 0.006
function sameBox(hotspot: PdfLinkHotspot, box: PdfMarkupBox): boolean {
  return (
    hotspot.shape === 'rectangle' &&
    near(hotspot.box.center.x, box.center.x) &&
    near(hotspot.box.center.y, box.center.y) &&
    near(hotspot.box.widthMm, box.widthMm) &&
    near(hotspot.box.heightMm, box.heightMm) &&
    near(hotspot.box.rotationDeg, box.rotationDeg)
  )
}
const sameAction = (a: PdfLinkAction, b: PdfLinkAction | null) => {
  if (!b) return false
  if (!sameLinkRegion(linkActionRegion(a), linkActionRegion(b))) return false
  if (a.kind === 'page' && b.kind === 'page')
    return a.pageId === b.pageId && (!a.view || !!linkActionRegion(a))
  if (a.kind === 'document' && b.kind === 'document')
    return (
      a.documentId === b.documentId &&
      a.fileName === b.fileName &&
      a.pageLabel === b.pageLabel &&
      a.pageIndex === b.pageIndex &&
      !a.relativePath
    )
  return false
}

const isGeneratedLink = (markup: PdfMarkup): markup is PdfLinkMarkup =>
  markup.kind === 'link' && !!markup.generated

/** The targets a callout on page `pageId` of `documentId` names, among `targets` (LK4). */
function calloutCandidates(
  callout: IndexedCallout,
  documentId: string,
  pageId: string,
  targets: readonly BatchLinkTarget[],
  scoped: ReadonlySet<string> = new Set(),
): BatchLinkTarget[] {
  const out: BatchLinkTarget[] = []
  for (const named of callout.targets ?? []) {
    // A spec section's own numbers (its footer, its references to itself) name no link.
    if (named.spec && named.documentId === documentId) continue
    if (named.pageId && named.documentId) {
      // A register sheet: its current revision's page, among the scope's targets when its file is
      // scoped, else a sheet file's own target.
      const found =
        targets.find((t) => t.documentId === named.documentId && t.pageId === named.pageId) ??
        (scoped.has(named.documentId) ? null : batchLinkSheetTarget(named))
      if (
        found &&
        !out.some((t) => t.key === found.key) &&
        !(found.documentId === documentId && found.pageId === pageId)
      )
        out.push(found)
      continue
    }
    const inDocument = targets.filter((t) => t.documentId === (named.documentId ?? documentId))
    const wanted = foldSheetNumber(named.sheet)
    const bySheet = named.label
      ? []
      : inDocument.filter((t) => t.sheetNumber && foldSheetNumber(t.sheetNumber) === wanted)
    const found = bySheet.length
      ? bySheet
      : inDocument.filter((t) => t.pageLabel && foldSheetNumber(t.pageLabel) === wanted)
    for (const target of found)
      if (!out.includes(target) && !(target.documentId === documentId && target.pageId === pageId))
        out.push(target)
  }
  return out
}

/** How a callout names its target: a detail before or after the sheet, or none. */
function patternOf(callout: IndexedCallout): BatchLinkPattern {
  if (!callout.detail) return 'label'
  return callout.reference.toUpperCase().startsWith(callout.detail.toUpperCase())
    ? 'detail/label'
    : 'label/detail'
}

/**
 * The review of the index's callouts: for each scoped document (in order) its rows, the callouts'
 * targets among `targets` (the checked ones), matched against the links of earlier runs.
 * `readings` holds each document's current callouts by document id; a document without one, and
 * pages without current callouts, get no rows and keep their links.
 */
export function batchLinkReview(
  documents: readonly PdfDocument[],
  targets: readonly BatchLinkTarget[],
  readings: ReadonlyMap<string, BatchLinkReading>,
): BatchLinkRow[] {
  const rows: BatchLinkRow[] = []
  const scoped = new Set(documents.map((document) => document.documentId))
  // The register sheets the callouts name in files outside the scope, one target each, so links
  // earlier runs made to them are matched as links to the scope's targets are.
  const sheetTargets = new Map<string, BatchLinkTarget>()
  let sheets: readonly ProjectSheet[] | undefined
  for (const document of documents) {
    const reading = readings.get(document.documentId)
    if (!reading) continue
    sheets ??= reading.sheets
    for (const list of reading.callouts.values())
      for (const callout of list)
        for (const named of callout.targets ?? []) {
          if (!named.documentId || scoped.has(named.documentId)) continue
          const target = batchLinkSheetTarget(named)
          if (target && !sheetTargets.has(target.key)) sheetTargets.set(target.key, target)
        }
  }
  const all = sheetTargets.size ? [...targets, ...sheetTargets.values()] : targets
  const targetOf = (documentId: string, action: PdfLinkAction) =>
    targetOfAction(documentId, action, all, sheets)
  for (const document of documents) {
    const reading = readings.get(document.documentId)
    if (!reading) continue
    const documentId = document.documentId
    const earlier = document.records.markups.filter(isGeneratedLink).filter((link) => {
      if (!reading.callouts.has(link.pageId)) return false
      return (
        targetOf(documentId, link.geometry.action) !== null ||
        targetGone(documentId, link.geometry.action, documents)
      )
    })
    // A callout under a link drawn or edited by hand is left to that link (no second link over it).
    const handMade = document.records.markups.filter(
      (markup): markup is PdfLinkMarkup => markup.kind === 'link' && !markup.generated,
    )
    const used = new Set<string>()
    for (const page of document.pages) {
      for (const callout of reading.callouts.get(page.id) ?? []) {
        const candidates = calloutCandidates(callout, documentId, page.id, all, scoped)
        if (!candidates.length) continue
        const own = candidates.filter((t) => t.documentId === documentId)
        const single = candidates.length === 1 ? candidates[0] : own.length === 1 ? own[0] : null
        const box: PdfMarkupBox = structuredClone(callout.hotspot)
        if (!(box.widthMm > 0 && box.heightMm > 0)) continue
        const bounds = boxBounds(box)
        if (
          handMade.some((l) => l.pageId === page.id && overlaps(hotspotBounds(l.geometry), bounds))
        )
          continue
        const text = callout.reference
        const match = earlier.find((link) => {
          if (used.has(link.id) || link.pageId !== page.id) return false
          if (link.generated?.matchedText !== text) return false
          const linked = targetOf(documentId, link.geometry.action)
          return (
            !!linked &&
            (single ? linked.key === single.key : candidates.some((t) => t.key === linked.key)) &&
            overlaps(hotspotBounds(link.geometry), bounds)
          )
        })
        // An ambiguous callout already linked keeps the target its link was given.
        const target = single ?? (match ? targetOf(documentId, match.geometry.action) : null)
        const kept = match ? linkActionRegion(match.geometry.action) : undefined
        const regionOf = (to: BatchLinkTarget) =>
          batchLinkRegion(
            to,
            callout.detail,
            readings,
            match && to.key === target?.key ? kept : undefined,
          )
        const action = target ? batchLinkAction(documentId, target, regionOf(target)) : null
        const common = {
          documentId,
          pageId: page.id,
          text,
          line: callout.text,
          pattern: patternOf(callout),
          target,
          ...(single
            ? {}
            : {
                choices: candidates,
                choiceRegions: Object.fromEntries(candidates.map((t) => [t.key, regionOf(t)])),
              }),
          action,
          box,
        }
        if (!match) {
          // A detail callout whose target's views are still being read waits for them, so it is
          // never written as a link to the page when its view is about to be known.
          if (
            callout.detail &&
            (single ? [single] : candidates).some((t) => viewsPending(t, readings))
          )
            continue
          rows.push({ ...common, id: `new:${documentId}:${page.id}:${callout.id}`, state: 'new' })
          continue
        }
        used.add(match.id)
        const unchanged = sameBox(match.geometry, box) && sameAction(match.geometry.action, action)
        rows.push({
          ...common,
          id: `link:${match.id}`,
          state: unchanged || match.locked ? 'keep' : 'update',
          linkId: match.id,
          ...(match.locked ? { locked: true } : {}),
        })
      }
    }
    for (const link of earlier) {
      if (used.has(link.id) || link.locked) continue
      rows.push({
        id: `link:${link.id}`,
        state: 'remove',
        documentId,
        pageId: link.pageId,
        text: link.generated?.matchedText ?? '',
        target: targetOf(documentId, link.geometry.action),
        action: structuredClone(link.geometry.action),
        linkId: link.id,
      })
    }
  }
  return rows
}

/**
 * Whether a row can be checked: every row but a Keep (nothing to do), a locked one, and one whose
 * target is not chosen yet (LK4).
 */
export const batchLinkRowCheckable = (row: BatchLinkRow): boolean =>
  row.state !== 'keep' && !row.locked && (row.state === 'remove' || !!row.action)

export const BATCH_LINK_NOTHING_MESSAGE = 'Batch Link has nothing to change in this PDF.'

/**
 * Writes the checked `rows` of one document as one undo step: New rows become links on the Links
 * layer (seeded on first use) tagged with `runId`, Update rows get their new hotspot, action and
 * tag in place, Remove rows are deleted. Keep and locked rows are skipped.
 */
export function batchLinkMutation(
  rows: readonly BatchLinkRow[],
  runId: string,
  identity: { author: string } & MarkupCommandOptions,
  /**
   * The Batch Link dialog's Style of new links (LK11): new links take it; with `restyle`, updated
   * links too (off: they keep theirs). Absent: the default look.
   */
  style?: { look?: PdfLinkStyle; restyle?: boolean },
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const writable = rows.filter(batchLinkRowCheckable)
    if (!writable.length) refuse(BATCH_LINK_NOTHING_MESSAGE)
    const tag = (row: BatchLinkRow) => ({ batchLinkRunId: runId, matchedText: row.text })
    const now = identity.now ?? new Date().toISOString()
    const added = writable.filter((row) => row.state === 'new' && row.box)
    if (added.length) {
      const layerId = ensureLinksLayer(candidate)
      const links = added.map((row): PdfMarkup => {
        const link = newLinkMarkup(
          row.pageId,
          { shape: 'rectangle', box: row.box as PdfMarkupBox },
          row.action as PdfLinkAction,
          { id: markupCommandId(identity), author: identity.author, now },
          style?.look,
        )
        return { ...link, layerId, generated: tag(row) }
      })
      addMarkupsMutation(links, { ...identity, now })(candidate, base)
    }
    const updated = writable.filter((row) => row.state === 'update' && row.linkId && row.box)
    if (updated.length) {
      setMarkupGeometriesMutation(
        updated.map((row) => ({
          id: row.linkId as string,
          geometry: {
            shape: 'rectangle',
            box: structuredClone(row.box as PdfMarkupBox),
            action: structuredClone(row.action as PdfLinkAction),
          },
        })),
        { ...identity, now },
      )(candidate, base)
      for (const row of updated) markupById(candidate, row.linkId as string).generated = tag(row)
      if (style?.look && style.restyle)
        setLinksStyleMutation(
          updated.map((row) => row.linkId as string),
          style.look,
          { ...identity, now },
        )(candidate, base)
    }
    const removed = writable.filter((row) => row.state === 'remove' && row.linkId)
    if (removed.length)
      deleteMarkupsMutation(removed.map((row) => row.linkId as string))(candidate, base)
  }
}
