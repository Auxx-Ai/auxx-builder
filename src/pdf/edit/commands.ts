/**
 * The Edit commands on markups (PDF-2 brief, P2-j; decision 5) for P2-m's menus and keys: Delete,
 * Cut, Copy, Paste (at the cursor or in place), Select all on the current page, and the start of
 * the Move, Copy, Rotate and Scale tools (`./modify-session`). Each edit is one atomic command run
 * through the `PdfRunCommand` port (`(mutate) => pdfCommandRefusal(session.run(activeId, mutate))`)
 * and answers with the refusal text, or null when it was done.
 */
import {
  CLIPBOARD_REFUSALS,
  type ClipboardStorage,
  markupClipboard,
  type PdfClipboardBasePoint,
  type PdfClipboardSourceView,
  type PdfMarkupClipboard,
  type PdfPasteTarget,
  pastedMarkups,
  pastedMarkupsOnPage,
  pastePlacementOf,
  pasteMarkupsMutation,
  placementScaleMutation,
  placementSources,
  readMarkupClipboard,
  writeMarkupClipboard,
} from '../clipboard/clipboard'
import {
  type PdfDocumentLookup,
  type PdfPastePlan,
  type PdfPasteRefusal,
  type PdfPasteSpecialChoice,
  pasteSpecialMessage,
  pasteSpecialPlan,
  pasteViewKeysOf,
  pasteViewRows,
} from '../clipboard/paste-special'
import type { PasteViewsContext } from '../clipboard/paste-views'
import {
  stitchedCentre,
  stitchedPaste,
  stitchedSelection,
  stitchFallbackClipboard,
} from '../clipboard/stitch-clipboard'
import type { SeamFrame } from '../takeoff/seam-cut'
import type { PdfPastePlanContext } from '../clipboard/paste-real-size'
import {
  convertMarkupsMutation,
  convertSkippedMessage,
  type PdfConvertOutcome,
  type PdfConvertSettings,
} from '../commands/convert'
import {
  deleteMarkupsMutation,
  LOCKED_MARKUP_MESSAGE,
  type MarkupCommandOptions,
} from '../commands/markups'
import {
  addGuideLinesMutation,
  deleteGuideLinesMutation,
  LOCKED_GUIDE_LINE_MESSAGE,
} from '../commands/guide-lines'
import {
  guideLinesCentre,
  guideLinesSkippedNote,
  pastedGuideLinesOnPage,
} from '../guide-lines/clipboard'
import { selectedGuideLines } from '../guide-lines/picking'
import type { PdfGuideLine } from '../model/guide-line'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfSelectionStore } from '../interaction/selection'
import type { PdfDocument } from '../model/document'
import { type PdfPickSkip, skipsMarkup } from '../interaction/pick-groups'
import type { PdfConvertMode, PdfConvertTarget } from './convert'
import type { PdfMarkup } from '../model/markup'
import { selectedMarkups } from './modify-target'

export interface MarkupEditInput {
  document: PdfDocument
  selection: PdfSelectionStore
  run: PdfRunCommand
  /** Storage of the clipboard (tests); default `localStorage`. */
  storage?: ClipboardStorage | null
  commandOptions?: MarkupCommandOptions
  /** The page shown: Copy takes a linked item's piece here (`copiedPieces`). */
  pageId?: string | null
  /**
   * The stitched plan of the active tab while Stitch is on: Cut and Copy hold a linked item whole
   * with each page's map to grid mm, and a paste in the plan places each piece through its sheet
   * (`../clipboard/stitch-clipboard`). Absent or null: Stitch off.
   */
  stitch?: SeamFrame | null
}

const NOTHING_SELECTED = 'Select markups first.'

/** Delete: removes the selected markups in one step (a locked one refuses the whole delete). */
export function deleteSelectedMarkups(input: MarkupEditInput): string | null {
  const ids = selectedMarkups(input.document, input.selection.get().ids).map((m) => m.id)
  if (!ids.length) return NOTHING_SELECTED
  const refusal = input.run(deleteMarkupsMutation(ids))
  if (!refusal) input.selection.clear()
  return refusal
}

/**
 * The plan view a copy's base point is in (`clipboardSourceView`, `../clipboard/paste-views`),
 * recorded on the clipboard so a paste to levels finds its source without the index.
 */
export type ClipboardSourceViewOf = (
  basePoint: PdfClipboardBasePoint,
) => PdfClipboardSourceView | null

const withSourceView = (
  clipboard: PdfMarkupClipboard | null,
  sourceViewOf: ClipboardSourceViewOf | undefined,
): PdfMarkupClipboard | null => {
  const view = clipboard && sourceViewOf ? sourceViewOf(clipboard.basePoint) : null
  return clipboard && view ? { ...clipboard, sourceView: view } : clipboard
}

/**
 * What Copy takes of `markups`: a linked item only where its pieces share a page, the page shown,
 * else its first piece's. Its pieces are in their own pages' mm, so copied together they would land
 * on one page in no right place; a piece pasted is a plain markup, every edge real.
 */
function copiedPieces(markups: readonly PdfMarkup[], pageId: string | null | undefined) {
  const pageOf = new Map<string, string>()
  for (const { seamItemId: item, pageId: page } of markups)
    if (item && (page === pageId || !pageOf.has(item))) pageOf.set(item, page)
  return markups.filter((m) => !m.seamItemId || m.pageId === pageOf.get(m.seamItemId))
}

/**
 * What a Cut or Copy of the selection holds: with Stitch on, every markup with each linked item
 * whole and the plan's maps (`stitchedSelection`); else one sheet's pieces of a linked item
 * (`copiedPieces`).
 */
function heldSelection(
  input: Pick<MarkupEditInput, 'document' | 'selection' | 'pageId' | 'stitch'>,
  basePoint?: PdfClipboardBasePoint,
) {
  const ids = input.selection.get().ids
  const selected = selectedMarkups(input.document, ids)
  const lines = selectedGuideLines(input.document, ids)
  const stitched = input.stitch
    ? stitchedSelection(input.document, selected, lines, basePoint, input.stitch)
    : null
  const markups = stitched?.markups ?? copiedPieces(selected, input.pageId)
  return { markups, lines, stitch: stitched?.stitch ?? null }
}

/** The clipboard of the selection: its markups and its guide lines. */
function selectionClipboard(input: MarkupEditInput, basePoint?: PdfClipboardBasePoint) {
  const { markups, lines, stitch } = heldSelection(input, basePoint)
  const copied = markupClipboard(
    input.document,
    markups,
    basePoint ?? (stitch ? (stitchedCentre(markups, stitch) ?? undefined) : undefined),
    null,
    lines.length ? { lines, centre: guideLinesCentre(input.document, lines) } : undefined,
  )
  const clipboard = copied && stitch ? { ...copied, stitch } : copied
  return { markups, lines, clipboard }
}

/** A step that adds `lines` (none: nothing). */
const addLines = (lines: readonly PdfGuideLine[]) =>
  lines.length ? addGuideLinesMutation(lines) : null

/**
 * Copy (⌘/Ctrl C): the selected markups onto the clipboard, with the centre of their extent as the
 * base point (Q2); Copy with Base Point (⇧⌘/Ctrl C) passes the picked one.
 */
export function copySelectedMarkups(
  input: MarkupEditInput,
  basePoint?: PdfClipboardBasePoint,
  sourceViewOf?: ClipboardSourceViewOf,
): string | null {
  const selection = selectionClipboard(input, basePoint)
  const clipboard = withSourceView(selection.clipboard, sourceViewOf)
  if (!clipboard) return CLIPBOARD_REFUSALS.nothingSelected
  writeMarkupClipboard(clipboard, input.storage)
  return null
}

/**
 * Why Copy or Cut with Base Point cannot start for the selection, or null: nothing selected; for a
 * cut, a locked markup (the clipboard then stays as it was).
 */
export function clipboardBasePointRefusal(
  input: Pick<MarkupEditInput, 'document' | 'selection' | 'stitch'>,
  kind: 'copy' | 'cut',
): string | null {
  const { markups, lines, stitch } = heldSelection(input)
  if (!markups.length && !lines.length) return CLIPBOARD_REFUSALS.nothingSelected
  if (kind === 'cut' && !stitch && markups.some((m) => m.seamItemId))
    return CLIPBOARD_REFUSALS.linkedCut
  if (kind === 'cut' && markups.some((m) => m.locked)) return LOCKED_MARKUP_MESSAGE
  if (kind === 'cut' && lines.some((line) => line.locked)) return LOCKED_GUIDE_LINE_MESSAGE
  return null
}

/**
 * Cut (⌘/Ctrl X): copies, then deletes in one step. A locked markup refuses the cut, and then the
 * clipboard is left as it was. Cut with Base Point passes the picked point. With Stitch off a
 * linked item refuses it too: Copy takes one piece, so Cut would lose the rest; with Stitch on the
 * item is held whole and cut.
 */
export function cutSelectedMarkups(
  input: MarkupEditInput,
  basePoint?: PdfClipboardBasePoint,
  sourceViewOf?: ClipboardSourceViewOf,
): string | null {
  const { markups, lines, clipboard: copied } = selectionClipboard(input, basePoint)
  const clipboard = withSourceView(copied, sourceViewOf)
  if (!clipboard) return CLIPBOARD_REFUSALS.nothingSelected
  if (!clipboard.stitch && markups.some((m) => m.seamItemId)) return CLIPBOARD_REFUSALS.linkedCut
  if (markups.some((m) => m.locked)) return LOCKED_MARKUP_MESSAGE
  if (lines.some((line) => line.locked)) return LOCKED_GUIDE_LINE_MESSAGE
  const refusal = input.run((candidate, base) => {
    if (markups.length) deleteMarkupsMutation(markups.map((m) => m.id))(candidate, base)
    if (lines.length) deleteGuideLinesMutation(lines.map((line) => line.id))(candidate, base)
  })
  if (refusal) return refusal
  writeMarkupClipboard(clipboard, input.storage)
  input.selection.clear()
  return null
}

/** Whether Paste has something to paste (menu enablement). */
export const canPasteMarkups = (storage?: ClipboardStorage | null): boolean =>
  readMarkupClipboard(storage) !== null

/**
 * Paste (⌘/Ctrl V): adds the clipboard's markups at the cursor or in place on `target`'s page in
 * one step and selects them. Refused when the clipboard is empty or the markups would leave the
 * page.
 */
export function pasteMarkups(input: MarkupEditInput, target: PdfPasteTarget | null): string | null {
  const held = readMarkupClipboard(input.storage)
  if (!held) return CLIPBOARD_REFUSALS.empty
  if (!target) return CLIPBOARD_REFUSALS.noPage
  const stitched = stitchedPaste(input.document, held, target, input.stitch, input.commandOptions)
  if (stitched) {
    if ('refusal' in stitched) return stitched.refusal
    const refusal = input.run(stitched.mutation)
    if (!refusal) input.selection.select(stitched.selectIds)
    return refusal
  }
  const clipboard = stitchFallbackClipboard(held, target.pageId)
  const markups = pastedMarkups(input.document, clipboard, target, input.commandOptions)
  if (!markups) return CLIPBOARD_REFUSALS.noPage
  const lines = pastedGuideLinesOnPage(
    input.document,
    clipboard.guideLines,
    pastePlacementOf(clipboard, target),
    input.commandOptions,
  ).lines
  if (!markups.length && !lines.length) return CLIPBOARD_REFUSALS.noPage
  const refusal = input.run((candidate, base) => {
    if (markups.length)
      pasteMarkupsMutation(markups, clipboard, input.commandOptions)(candidate, base)
    addLines(lines)?.(candidate, base)
  })
  if (!refusal) input.selection.select([...markups, ...lines].map((m) => m.id))
  return refusal
}

/** What Paste Special did: the refusal, else the pages pasted on and the message to show. */
export type PasteSpecialOutcome =
  | { refusal: string }
  | {
      refusal: null
      pageIds: string[]
      /** The page whose pasted markups are selected. */
      shownPageId: string
      message: string
      /** The plan's notes alone. */
      notes: string[]
      refusals: PdfPasteRefusal[]
      /** A paste to levels: what each target view got (`PL-4`'s Review). */
      views?: PdfPastePlan['views']
      /** Per placement, the new markups' ids by their source's (`PL-4`'s Review pairs them). */
      pasted: PastedPlacement[]
    }

/** What one placement of a paste added: each new markup's id by its clipboard source's. */
export interface PastedPlacement {
  pageId: string
  /** The target view of a paste to levels (`PdfPastePlacement.viewKey`). */
  viewKey?: string
  pairs: { sourceId: string; id: string }[]
}

/**
 * Paste Special: the clipboard's markups placed as `choice` says, on one or many pages, in one undo
 * step (Q7: each page gets its own copies and groups). The pasted markups on `currentPageId` (else
 * on the first page pasted on) are selected.
 */
export function pasteMarkupsSpecial(
  input: MarkupEditInput,
  choice: PdfPasteSpecialChoice,
  currentPageId: string | null,
  documents?: PdfDocumentLookup,
  /** The grid and the pages' real documents (Aligned to selected pages by the grid). */
  context?: PdfPastePlanContext,
  /** What to paste in place of the clipboard (Copy guide lines to level above / below). */
  given?: PdfMarkupClipboard,
): PasteSpecialOutcome {
  const held = given ?? readMarkupClipboard(input.storage)
  if (!held) return { refusal: CLIPBOARD_REFUSALS.empty }
  if (choice.mode === 'cursor' || choice.mode === 'in-place') {
    const stitched = stitchedPasteSpecial(input, held, choice, currentPageId)
    if (stitched) return stitched
  }
  // Outside its plan, one sheet's pieces of a linked item (choice 15).
  const clipboard = stitchFallbackClipboard(
    held,
    'pageId' in choice ? choice.pageId : currentPageId,
  )
  const planned = pasteSpecialPlan(input.document, clipboard, choice, documents, context)
  if (!planned.ok) return { refusal: planned.error }
  let skippedLines = 0
  const pages = planned.plan.placements.flatMap((placement) => {
    const markups =
      pastedMarkupsOnPage(input.document, clipboard, placement, input.commandOptions) ?? []
    const guides = pastedGuideLinesOnPage(
      input.document,
      clipboard.guideLines,
      placement,
      input.commandOptions,
    )
    skippedLines += guides.skipped
    return markups.length || guides.lines.length
      ? [
          {
            placement,
            markups,
            lines: guides.lines,
            sources: placementSources(clipboard, placement),
          },
        ]
      : []
  })
  if (!pages.length)
    return {
      refusal: skippedLines ? guideLinesSkippedNote(skippedLines) : CLIPBOARD_REFUSALS.noPage,
    }
  const refusal = input.run((candidate, base) => {
    for (const page of pages) {
      if (page.markups.length) {
        placementScaleMutation(page.placement, input.commandOptions)?.(candidate, base)
        pasteMarkupsMutation(
          page.markups,
          { ...clipboard, markups: page.sources },
          input.commandOptions,
        )(candidate, base)
      }
      addLines(page.lines)?.(candidate, base)
    }
  })
  if (refusal) return { refusal }
  const shownPageId = pages.some((page) => page.placement.pageId === currentPageId)
    ? currentPageId
    : pages[0].placement.pageId
  input.selection.select(
    pages
      .filter((page) => page.placement.pageId === shownPageId)
      .flatMap((page) => [...page.markups, ...page.lines].map((m) => m.id)),
  )
  const pageIds = [...new Set(pages.map((page) => page.placement.pageId))]
  const notes = skippedLines
    ? [...planned.plan.notes, guideLinesSkippedNote(skippedLines)]
    : planned.plan.notes
  return {
    refusal: null,
    pageIds,
    shownPageId: shownPageId ?? pageIds[0],
    message:
      (planned.plan.message &&
        (skippedLines
          ? `${planned.plan.message} ${guideLinesSkippedNote(skippedLines)}`
          : planned.plan.message)) ??
      pasteSpecialMessage(pageIds.length, notes),
    notes,
    refusals: planned.plan.refusals,
    ...(planned.plan.views ? { views: planned.plan.views } : {}),
    pasted: pages.map((page) => ({
      pageId: page.placement.pageId,
      ...(page.placement.viewKey ? { viewKey: page.placement.viewKey } : {}),
      pairs: page.markups.map((markup, i) => ({ sourceId: page.sources[i].id, id: markup.id })),
    })),
  }
}

/**
 * Paste at the cursor or in place with Stitch on, in the plan the copy was made in: each piece
 * through its own sheet, linked items cut again as new items, one step; everything pasted is
 * selected. Null: not a stitched paste (`stitchedPaste`).
 */
function stitchedPasteSpecial(
  input: MarkupEditInput,
  clipboard: PdfMarkupClipboard,
  choice: Extract<PdfPasteSpecialChoice, { mode: 'cursor' | 'in-place' }>,
  currentPageId: string | null,
): PasteSpecialOutcome | null {
  const target: PdfPasteTarget =
    choice.mode === 'cursor'
      ? { mode: 'cursor', pageId: choice.pageId, point: choice.point }
      : { mode: 'in-place', pageId: choice.pageId }
  const stitched = stitchedPaste(
    input.document,
    clipboard,
    target,
    input.stitch,
    input.commandOptions,
  )
  if (!stitched) return null
  if ('refusal' in stitched) return { refusal: stitched.refusal }
  if (!stitched.selectIds.length) return { refusal: CLIPBOARD_REFUSALS.noPage }
  const refusal = input.run(stitched.mutation)
  if (refusal) return { refusal }
  input.selection.select(stitched.selectIds)
  // The sheet shown stays: the pasted pieces are drawn on the plan around it.
  const shownPageId =
    currentPageId && input.stitch?.cells.some((cell) => cell.pageId === currentPageId)
      ? currentPageId
      : stitched.pageIds[0]
  return {
    refusal: null,
    pageIds: stitched.pageIds,
    shownPageId,
    message: pasteSpecialMessage(stitched.pageIds.length, []),
    notes: [],
    refusals: [],
    pasted: stitched.pasted,
  }
}

/**
 * Copy guide lines to level above / below: `lines` (the selected guide lines, else the current
 * page's) pasted on the level row's view as Paste Special's Aligned to level above / below places
 * them (each plan view's grid fit, real size kept), one undo step; the user's clipboard is left as
 * it is. Refused with the row's reason (no level there, no grid fit).
 */
export function copyGuideLinesToLevel(
  input: MarkupEditInput,
  which: 'above' | 'below',
  lines: readonly PdfGuideLine[],
  context: PasteViewsContext,
  sourceViewOf?: ClipboardSourceViewOf,
): PasteSpecialOutcome {
  if (!lines.length) return { refusal: GUIDE_LINES_TO_LEVEL_REFUSALS.none }
  const clipboard = withSourceView(
    markupClipboard(input.document, [], undefined, null, {
      lines,
      centre: guideLinesCentre(input.document, lines),
    }),
    sourceViewOf,
  )
  if (!clipboard) return { refusal: GUIDE_LINES_TO_LEVEL_REFUSALS.none }
  const rowId = which === 'above' ? 'level-above' : 'level-below'
  const { rows, targets } = pasteViewRows(input.document, clipboard, context)
  const row = rows.find((item) => item.id === rowId)
  if (!targets || !row?.enabled) return { refusal: row?.reason ?? rows[0]?.reason ?? '' }
  const viewKeys = pasteViewKeysOf(targets, rowId)
  if (viewKeys === 'pick' || !viewKeys.length)
    return { refusal: row.reason ?? GUIDE_LINES_TO_LEVEL_REFUSALS.none }
  return pasteMarkupsSpecial(
    input,
    { mode: 'views', viewKeys, context },
    null,
    undefined,
    undefined,
    clipboard,
  )
}

export const GUIDE_LINES_TO_LEVEL_REFUSALS = Object.freeze({
  none: 'Select guide lines, or show a page that has some.',
})

/**
 * Convert to and Duplicate as: the selected markups as `target` in one step; Convert keeps them
 * selected, Duplicate as selects the copies. Answers the refusal, else the note on locked markups
 * Convert left (or null).
 */
export function convertSelectedMarkups(
  input: MarkupEditInput,
  target: PdfConvertTarget,
  mode: PdfConvertMode,
  settings: PdfConvertSettings,
): { refusal: string | null; note: string | null } {
  const ids = selectedMarkups(input.document, input.selection.get().ids).map((m) => m.id)
  if (!ids.length) return { refusal: NOTHING_SELECTED, note: null }
  let outcome: PdfConvertOutcome | null = null
  const refusal = input.run(
    convertMarkupsMutation(ids, target, mode, settings, {
      ...input.commandOptions,
      onDone: (done) => (outcome = done),
    }),
  )
  if (refusal || !outcome) return { refusal, note: null }
  const { ids: chosen, skippedLocked } = outcome as PdfConvertOutcome
  input.selection.select(chosen)
  return { refusal: null, note: skippedLocked ? convertSkippedMessage(skippedLocked) : null }
}

/**
 * Select all (⌘/Ctrl A) on the current page: every markup of `pageId` whose layer shows and whose
 * pick group is on (PSO9), in draw order of the document.
 */
export function selectAllMarkupsOnPage(
  document: PdfDocument,
  selection: PdfSelectionStore,
  pageId: string,
  hiddenLayerIds: ReadonlySet<string> = new Set(),
  /** The Selection options' skip: its markups left out. */
  skip: PdfPickSkip | null = null,
): number {
  const ids = document.records.markups
    .filter((m) => m.pageId === pageId && !hiddenLayerIds.has(m.layerId) && !skipsMarkup(skip, m))
    .map((m) => m.id)
  selection.select(ids)
  return ids.length
}
