/**
 * The board as a one-page PDF document, and the runner from PDF commands to board edits.
 *
 * - **`boardPageDocument(board)`** (BA3): a `PdfDocument` with one page, `BOARD_PAGE_ID`, sized
 *   to the board's content plus `BOARD_PAGE.marginMm`, no source bytes, the board's markups (the
 *   same objects as in its items: never change them), the default layer and statuses. Cached per
 *   board object (a board revision is a new object). PDF code that needs a document (the tool
 *   host, the markup inspector, commands) is given this one.
 * - **`runBoardMarkupCommand(store, label, mutate)`** (BA4): runs a `HistoryMutation<PdfDocument>`
 *   on a copy of the board page document, compares the markups before and after and writes the
 *   added, changed and removed markups back into the board's items as one board undo step. A
 *   mutation that changes anything but markups (pages, layers, statuses, groups, calibrations,
 *   conditions, any other record) is refused. It answers as `runPdfCommand` does
 *   (`PdfCommandResult`), so it can be the tool host's `PdfToolCommitEnv.run`; `boardRunCommand`
 *   adapts it to the inspector's `PdfRunCommand`.
 *
 * - **`boardPageStack(document)`**: the page laid out for the tools, page mm equal to board mm (and
 *   to the board camera's stack mm), and without edges (`PageSlot.unbounded`): every board point is
 *   on the page, at negative coordinates too, so a hosted PDF tool never refuses a point as off the
 *   pages. The page box itself (origin to the content's far corner plus the margin) is nominal:
 *   nothing in the markup code clips to it.
 */
import { boardItemFrame } from '../../board/connectors'
import type { BoardDocument } from '../../board/document'
import { BOARD_MARKUP_KINDS, type BoardItem } from '../../board/model'
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfCommandResult } from '../commands/history'
import type { PdfRunCommand } from '../inspector/run-command'
import { markupBounds } from '../markups/geometry/hits'
import {
  clonePdfDocument,
  DEFAULT_MARKUP_LAYERS,
  DEFAULT_MARKUP_STATUSES,
  PDF_SCHEMA_VERSION,
  type PdfDocument,
  type PdfMarkup,
} from '../model/document'
import { defaultMarkupsListSetup } from '../model/markups-list'
import { defaultMeasurementTypes } from '../model/measurement-type'
import { defaultTakeoffSummarySetup } from '../model/takeoff'
import { pdfCommandRefusal } from '../inspector/run-command'
import type { PageStack, PageSlot } from '../view/page-layout'
import { CONTINUOUS_PAGES } from '../view/page-layout'
import { BOARD_PAGE_ID, boardMarkupsOf, markupItem } from './markups'

export const BOARD_PAGE = Object.freeze({
  /** Space around the content on the board's page, board mm. */
  marginMm: 50,
  /** The smallest page side, board mm (an empty board). */
  minSideMm: 100,
  /** The page's label. */
  label: 'Board',
  /** The stand-in source of a page with no bytes: no asset is ever read for it. */
  assetId: '0'.repeat(64),
})

/** The board's content bounds, board mm (min and max corners), or null when it has none. */
export function boardPageContentBounds(
  items: readonly BoardItem[],
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const take = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  for (const item of items) {
    if (item.kind === 'connector') continue
    if (item.kind === 'markup') {
      const box = markupBounds(item.markup as unknown as PdfMarkup)
      take(box.minX, box.minY)
      take(box.maxX, box.maxY)
      continue
    }
    for (const p of boardItemFrame(item)?.outline ?? []) take(p.x, p.y)
  }
  return minX <= maxX ? { minX, minY, maxX, maxY } : null
}

const cache = new WeakMap<BoardDocument, PdfDocument>()

/**
 * `board` as a one-page PDF document (BA3): page `BOARD_PAGE_ID` sized to the content plus the
 * margin, no source bytes, the board's markups in drawing order, the default layer and statuses.
 * Cached per board object; never change what it gives (copy it with `clonePdfDocument`).
 */
export function boardPageDocument(board: BoardDocument): PdfDocument {
  const cached = cache.get(board)
  if (cached) return cached
  const bounds = boardPageContentBounds(board.items)
  const { marginMm, minSideMm } = BOARD_PAGE
  const widthMm = Math.max(minSideMm, (bounds ? Math.max(bounds.maxX, 0) : 0) + marginMm)
  const heightMm = Math.max(minSideMm, (bounds ? Math.max(bounds.maxY, 0) : 0) + marginMm)
  const document: PdfDocument = {
    documentId: board.documentId,
    name: board.name,
    kind: 'pdf',
    pdfSchemaVersion: PDF_SCHEMA_VERSION,
    revisionId: board.revisionId,
    parentRevisionId: board.parentRevisionId,
    ...(board.modifiedAt ? { modifiedAt: board.modifiedAt } : {}),
    source: { assetId: BOARD_PAGE.assetId, fileName: '', byteLength: 0, pageCount: 1 },
    pages: [
      {
        id: BOARD_PAGE_ID,
        sourceIndex: 0,
        label: BOARD_PAGE.label,
        widthMm,
        heightMm,
        rotation: 0,
        scaleRegions: [],
      },
    ],
    records: {
      markups: boardMarkupsOf(board.items),
      groups: [],
      calibrations: [],
      measurementTypes: defaultMeasurementTypes(),
      markupsList: defaultMarkupsListSetup(),
      pageAlignments: [],
      takeoffFolders: [],
      takeoffSummary: defaultTakeoffSummarySetup(),
      takeoffViews: [],
      headerFooters: [],
      fields: [],
      savedScales: [],
    },
    markupStatuses: DEFAULT_MARKUP_STATUSES.map((status) => ({ ...status })),
    layers: DEFAULT_MARKUP_LAYERS.map((layer) => ({ ...layer })),
  }
  cache.set(board, document)
  return document
}

const stacks = new WeakMap<PdfDocument, PageStack>()

/**
 * The board page of `document` (`boardPageDocument`) as a one-page stack for the PDF tools (BA5):
 * the page's lower-left corner on the stack's origin, so page mm, stack mm and board mm are one
 * frame (the board camera's `pan` and the page view's), no rotation, and no edges
 * (`PageSlot.unbounded`): the tools take every point of the board.
 */
export function boardPageStack(document: PdfDocument): PageStack {
  const cached = stacks.get(document)
  if (cached) return cached
  const page = document.pages[0]
  const widthMm = page?.widthMm ?? BOARD_PAGE.minSideMm
  const heightMm = page?.heightMm ?? BOARD_PAGE.minSideMm
  const slot: PageSlot = {
    pageId: page?.id ?? BOARD_PAGE_ID,
    index: 0,
    sourceIndex: 0,
    rotation: 0,
    pageSize: { widthMm, heightMm },
    widthMm,
    heightMm,
    left: 0,
    right: widthMm,
    top: heightMm,
    bottom: 0,
    unbounded: true,
  }
  const stack: PageStack = {
    viewRotation: 0,
    arrangement: CONTINUOUS_PAGES,
    slots: [slot],
    byId: new Map([[slot.pageId, slot]]),
    rows: [
      { index: 0, first: 0, slots: [slot], left: 0, right: widthMm, top: heightMm, bottom: 0 },
    ],
    rowOf: new Map([[slot.pageId, 0]]),
    bounds: { minX: 0, maxX: widthMm, minY: 0, maxY: heightMm },
    windowed: false,
    folds: [],
  }
  stacks.set(document, stack)
  return stack
}

/** Structural equality of plain saved data (JSON values). */
function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    const other = b as unknown[]
    return a.length === other.length && a.every((value, i) => sameData(value, other[i]))
  }
  const ak = Object.keys(a)
  const bk = Object.keys(b)
  if (ak.length !== bk.length) return false
  return ak.every(
    (key) =>
      Object.hasOwn(b, key) &&
      sameData((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
  )
}

/** The page document without its markups: what a board markup command may not change. */
const withoutMarkups = (document: PdfDocument) => ({
  ...document,
  records: { ...document.records, markups: [] },
})

/** What a markup command did to the board's markups. */
export interface BoardMarkupDiff {
  added: PdfMarkup[]
  changed: PdfMarkup[]
  removed: string[]
  /** The markups after, in their order. */
  after: PdfMarkup[]
  /** Whether the markups' order changed (draw order). */
  reordered: boolean
}

/** The markups of `after` against `before`, by id. */
export function diffBoardMarkups(
  before: readonly PdfMarkup[],
  after: readonly PdfMarkup[],
): BoardMarkupDiff {
  const old = new Map(before.map((markup) => [markup.id, markup]))
  const now = new Set(after.map((markup) => markup.id))
  const added: PdfMarkup[] = []
  const changed: PdfMarkup[] = []
  for (const markup of after) {
    const was = old.get(markup.id)
    if (!was) added.push(markup)
    else if (!sameData(was, markup)) changed.push(markup)
  }
  const removed = before.filter((markup) => !now.has(markup.id)).map((markup) => markup.id)
  const keptBefore = before.filter((markup) => now.has(markup.id)).map((markup) => markup.id)
  const keptAfter = after.filter((markup) => old.has(markup.id)).map((markup) => markup.id)
  const reordered = keptBefore.some((id, i) => keptAfter[i] !== id)
  return { added, changed, removed, after: [...after], reordered }
}

/**
 * The board edit that writes `diff` into the board's items: removed markup items dropped, the
 * surviving ones in the markups' new order in the slots markup items held (so clips and other
 * items keep their places in the drawing order), changed ones replaced, added ones on top.
 */
export const applyBoardMarkupDiff =
  (diff: BoardMarkupDiff): HistoryMutation<BoardDocument> =>
  (board) => {
    const removed = new Set(diff.removed)
    const existing = new Set(
      board.items.flatMap((item) => (item.kind === 'markup' ? [item.id] : [])),
    )
    const survivors = diff.after.filter((markup) => existing.has(markup.id))
    let next = 0
    const items: BoardItem[] = []
    for (const item of board.items) {
      if (item.kind !== 'markup') items.push(item)
      else if (!removed.has(item.id)) items.push(markupItem(structuredClone(survivors[next++])))
    }
    for (const markup of diff.added) items.push(markupItem(structuredClone(markup)))
    board.items = items
  }

const KINDS = new Set<string>(BOARD_MARKUP_KINDS)
const refused = (message: string): PdfCommandResult => ({ status: 'rejected', errors: [message] })

/** The messages of the runner's refusals. */
export const BOARD_MARKUP_COMMAND_MESSAGES = Object.freeze({
  notMarkups: 'This changes more than the board’s markups, which a board does not have.',
  notOnBoard: 'A markup on a board stays on the board.',
  kind: 'A board holds text, clouds, shapes, lines and ink only.',
})

/** The store a board markup command runs on (`BoardStore`, structurally). */
export interface BoardMarkupCommandStore {
  readonly document: BoardDocument
  run(
    mutate: HistoryMutation<BoardDocument>,
    label?: string,
    meta?: object,
    options?: { mergeTag?: string },
  ): { ok: true } | { ok: false; error: string }
}

/**
 * Runs PDF command `mutate` on the board of `store` as one board undo step named `label` (BA4):
 * on a copy of the board page document, its markups compared before and after and written back
 * (`applyBoardMarkupDiff`). Refused when it changes anything but markups, moves a markup off the
 * board's page or makes a kind a board does not hold; refused by the store when a markup is not
 * valid (`boardStoreErrors`). A mutation that throws is refused with its message, as a PDF
 * command is. `options.mergeTag` joins a run of small edits into one step (a nudge).
 */
export function runBoardMarkupCommand(
  store: BoardMarkupCommandStore,
  label: string,
  mutate: HistoryMutation<PdfDocument>,
  options: { mergeTag?: string } = {},
): PdfCommandResult {
  const base = boardPageDocument(store.document)
  const candidate = clonePdfDocument(base)
  try {
    mutate(candidate, base)
  } catch (error) {
    return refused(error instanceof Error ? error.message : String(error))
  }
  if (!sameData(withoutMarkups(base), withoutMarkups(candidate)))
    return refused(BOARD_MARKUP_COMMAND_MESSAGES.notMarkups)
  const diff = diffBoardMarkups(base.records.markups, candidate.records.markups)
  if (!diff.added.length && !diff.changed.length && !diff.removed.length && !diff.reordered)
    return { status: 'no-change' }
  for (const markup of [...diff.added, ...diff.changed]) {
    if (markup.pageId !== BOARD_PAGE_ID) return refused(BOARD_MARKUP_COMMAND_MESSAGES.notOnBoard)
    if (!KINDS.has(markup.kind)) return refused(BOARD_MARKUP_COMMAND_MESSAGES.kind)
  }
  const result = store.run(
    applyBoardMarkupDiff(diff),
    label,
    {},
    options.mergeTag !== undefined ? { mergeTag: options.mergeTag } : {},
  )
  if (!result.ok) return refused(result.error)
  return { status: 'committed', document: boardPageDocument(store.document) }
}

/** `runBoardMarkupCommand` as the inspector's `PdfRunCommand` (the refusal text, or null). */
export const boardRunCommand =
  (store: BoardMarkupCommandStore, label = 'Edit markup'): PdfRunCommand =>
  (mutate) =>
    pdfCommandRefusal(runBoardMarkupCommand(store, label, mutate))
