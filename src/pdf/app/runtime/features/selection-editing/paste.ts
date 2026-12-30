/**
 * Paste, Copy and Cut with Base Point, and Paste Special.
 *
 * Every command reads `deps()` once when it is called. The clipboard base point commands
 * (`app-commands/clipboard-base-point.ts`) are built at call time; the tool's answer runs the
 * latest render's finish through the feature (`finishLatest`), which replaces the root's
 * `finishClipboardBasePointRef`.
 */
import type { FeatureInstance } from '../../../../../runtime/feature'
import { toast } from '../../../../../ui/components/sonner'
import type { RowListAnchor, RowListChoiceMade } from '../../../../../ui/row-list-menu'
import {
  clipboardWithAuthor,
  readMarkupClipboard,
  writeMarkupClipboard,
} from '../../../../clipboard/clipboard'
import type { PasteViewReport, PasteViewsContext } from '../../../../clipboard/paste-views'
import {
  type PdfPasteSpecialChoice,
  pasteViewKeysOf,
  pasteViewRows,
} from '../../../../clipboard/paste-special'
import {
  foreignImages,
  PASTE_REFUSALS,
  pasteSource,
  readClipboardImages,
} from '../../../../clipboard/system-clipboard'
import { insertionIndex } from '../../../../commands/pages'
import { pasteReviewOffered } from '../../../../drawing-index/copy-takeoff-levels'
import {
  canPasteMarkups,
  type MarkupEditInput,
  pasteMarkups,
  pasteMarkupsSpecial,
  type PastedPlacement,
} from '../../../../edit'
import { pdfSelectionStore } from '../../../../interaction/selection'
import type { PdfDocument } from '../../../../model/document'
import type { PdfMarkup } from '../../../../model/markup'
import type { PdfSession } from '../../../../session/pdf-session'
import { pageDocumentOf } from '../../../../store/store-index'
import { markupAuthor, refuseOr } from '../../../app-helpers'
import {
  type ClipboardBasePointDeps,
  type ClipboardBasePointKind,
  createClipboardBasePointCommands,
} from '../../../app-commands/clipboard-base-point'
import type { DialogRequests, DialogRequestSetter } from '../../../dialog-requests'
import type { usePdfLevels } from '../../../level-wiring'
import {
  isPasteViewRowId,
  PASTE_IMAGE_ROWS,
  pdfPasteSpecialMenuRows,
} from '../../../pdf-paste-special'
import type { PdfPageOperations } from '../../../ports'
import type { SheetStores } from '../../../use-sheet-stores'
import { definePdfAppFeature } from '../feature'
import type { TabPointer } from './groups-images'
import type { ClientPointer, PasteSpecialMenu } from './paste-state'
import type { PdfClipboardBasePoint } from '../../../../clipboard/clipboard'

type Levels = Pick<ReturnType<typeof usePdfLevels>, 'nav' | 'focus'>
type PasteSheetsRequest = NonNullable<DialogRequests['pasteSheets']>

/** What the paste commands read from the root's render. */
export interface PasteDeps {
  session: PdfSession | null
  sheetStores: Pick<SheetStores, 'viewOf'>
  activeId: string | null
  activePresentationId: string | null
  activePresentation: { id: string } | null | undefined
  activeDocument: PdfDocument | null
  activeStore: ClipboardBasePointDeps['activeStore']
  /** Truthy on a project's Sheets tab. */
  activeProjectTab: unknown
  activeView: () => PdfDocument | null | undefined
  levels: Levels
  tileWindow: { window: Window; document: Document }
  pageOperations: PdfPageOperations | undefined
  editInput: () => MarkupEditInput | null
  currentPageNow: () => string | null
  selectedPagesNow: () => string[]
  selectedMarkupList: () => PdfMarkup[]
  startTool: ClipboardBasePointDeps['startTool']
  setClipboardVersion: (update: (version: number) => number) => void
  goToPage: (pageId: string) => void
  reviewPastedToLevels: (
    views: readonly PasteViewReport[],
    pasted: readonly PastedPlacement[],
  ) => Promise<unknown>
  pagesBrowserSourceOf: (presentationId: string, place: 'section') => PasteSheetsRequest['pictures']
  placeImageFiles: (picked: readonly File[], at: TabPointer, pasted?: boolean) => Promise<void>
  openMarkupText: (
    presentationId: string,
    document: PdfDocument,
    markup: PdfMarkup,
    options?: { selectAll?: boolean },
  ) => boolean
  setPasteSheets: DialogRequestSetter<DialogRequests['pasteSheets']>
  setPasteLevelsTargets: DialogRequestSetter<DialogRequests['pasteLevelsTargets']>
  setPasteSpecialMenu: (menu: PasteSpecialMenu) => void
  clientPointer: { readonly current: ClientPointer }
  pasteAltHeld: { readonly current: boolean }
}

export interface PasteApi extends FeatureInstance {
  pasteAt: (at: TabPointer, keepPaperSize?: boolean) => void
  pasteFrom: (images: readonly File[], at: TabPointer, keepPaperSize?: boolean) => boolean
  pasteFromMenu: (at: TabPointer, keepPaperSize?: boolean) => Promise<void>
  clipboardViewOf: ReturnType<typeof createClipboardBasePointCommands>['clipboardViewOf']
  finishClipboardBasePoint: (
    kind: ClipboardBasePointKind,
    ids: readonly string[],
    basePoint: PdfClipboardBasePoint | null,
  ) => void
  startClipboardBasePoint: ReturnType<
    typeof createClipboardBasePointCommands
  >['startClipboardBasePoint']
  pasteViewsContext: () => PasteViewsContext
  pasteSpecialRows: (imageCount: number) => ReturnType<typeof pdfPasteSpecialMenuRows>
  pasteAnchor: () => RowListAnchor
  openPasteSpecial: (images: File[], at: TabPointer) => void
  runPasteSpecial: (choice: PdfPasteSpecialChoice) => string | null
  choosePasteSpecial: (choice: RowListChoiceMade, at: TabPointer, images?: File[]) => void
}

export const pasteFeature = definePdfAppFeature<PasteDeps, PasteApi>(
  'selection-editing.paste',
  ({ deps }) => {
    /**
     * Paste at `at` when it is a page point of the active tab, else in place on its page; real size
     * kept between pages of different scales unless `keepPaperSize` (⌥⌘/Ctrl V).
     */
    const pasteAt = (at: TabPointer, keepPaperSize = false) => {
      const { editInput, currentPageNow, activePresentationId } = deps()
      const input = editInput()
      if (!input) return
      const pageId = currentPageNow()
      const target =
        at && at.presentationId === activePresentationId
          ? { mode: 'cursor' as const, pageId: at.pageId, point: at.point, keepPaperSize }
          : pageId
            ? { mode: 'in-place' as const, pageId, keepPaperSize }
            : null
      refuseOr(target ? runPasteSpecial(target) : pasteMarkups(input, null))
    }

    /**
     * A paste: an image of the system clipboard is placed at `at`, else the app's markups are
     * pasted there. False when the clipboards hold neither.
     */
    const pasteFrom = (images: readonly File[], at: TabPointer, keepPaperSize = false): boolean => {
      const source = pasteSource({
        images: images.length,
        markups: canPasteMarkups(),
      })
      if (source === 'image') void deps().placeImageFiles(images, at, true)
      else if (source === 'markups') pasteAt(at, keepPaperSize)
      return source !== 'none'
    }

    /** Edit › Paste and the right-click Paste: no key event, so the clipboard is asked for. */
    const pasteFromMenu = async (at: TabPointer, keepPaperSize = false) => {
      const read = await readClipboardImages()
      if (
        !pasteFrom(
          read.status === 'ok' ? foreignImages(read.files, read.text) : [],
          at,
          keepPaperSize,
        )
      )
        toast.error(read.status === 'refused' ? PASTE_REFUSALS.blocked : PASTE_REFUSALS.nothing)
    }

    // ── Copy and Cut with Base Point ───────────────────────────────────────────────────
    const clipboardBasePoint = () => {
      const {
        activeStore,
        activeDocument,
        editInput,
        selectedMarkupList,
        startTool,
        setClipboardVersion,
      } = deps()
      return createClipboardBasePointCommands({
        activeStore,
        activeDocument,
        levelNav: () => deps().levels.nav,
        editInput,
        selectedMarkupList,
        startTool,
        setClipboardVersion,
        // The tool answers after a later render: the latest finish runs.
        finishLatest: () => finishClipboardBasePoint,
      })
    }
    const finishClipboardBasePoint: PasteApi['finishClipboardBasePoint'] = (kind, ids, basePoint) =>
      clipboardBasePoint().finishClipboardBasePoint(kind, ids, basePoint)

    // ── Paste Special ───────────────────────────────────────────────────────────────────
    /** Where a paste to levels reads the project's levels and its pages' documents. */
    const pasteViewsContext = (): PasteViewsContext => {
      const { levels, activeStore, session, sheetStores } = deps()
      return {
        nav: levels.nav,
        pageDocument: (pageId) => pageDocumentOf(activeStore, pageId),
        documents: (documentId) =>
          session?.openIds.includes(documentId) ? (sheetStores.viewOf(documentId) ?? null) : null,
        at: levels.focus,
      }
    }
    const pasteSpecialRows = (imageCount: number) => {
      const { currentPageNow, activeDocument, activeProjectTab } = deps()
      const pageId = currentPageNow()
      return pdfPasteSpecialMenuRows({
        views: pasteViewsContext(),
        document: activeDocument ?? null,
        clipboard: readMarkupClipboard(),
        imageCount,
        sheets: !!activeProjectTab,
        ...(pageId ? { currentPageId: pageId } : {}),
      })
    }
    /** Where the paste options open: at the pointer (else the middle of the window). */
    const pasteAnchor = (): RowListAnchor => {
      const { clientPointer, tileWindow } = deps()
      return {
        // In the window of the pointer (a popped-out tile's), in its client coordinates.
        ...(clientPointer.current ?? {
          x: tileWindow.window.innerWidth / 2,
          y: tileWindow.window.innerHeight / 2,
          document: tileWindow.document,
        }),
      }
    }
    /** Opens the paste options at the pointer (else the middle of the window). */
    const openPasteSpecial = (images: File[], at: TabPointer) => {
      if (!deps().activeDocument) return
      if (!images.length && !readMarkupClipboard()) return void toast.error(PASTE_REFUSALS.nothing)
      deps().setPasteSpecialMenu({ anchor: pasteAnchor(), at, images })
    }
    /** Runs a Paste Special choice on the clipboard's markups, in one undo step. */
    const runPasteSpecial = (choice: PdfPasteSpecialChoice): string | null => {
      const {
        editInput,
        session,
        setClipboardVersion,
        currentPageNow,
        sheetStores,
        levels,
        activeStore,
        goToPage,
        reviewPastedToLevels,
        activeId,
        activeView,
        activePresentationId,
        openMarkupText,
      } = deps()
      const input = editInput()
      if (!input || !session) return null
      // Text copied before anyone gave an author: the paste makes the markup, so it asks now.
      const copied = readMarkupClipboard()
      if (copied?.authorAtPaste) {
        void markupAuthor().then((author) => {
          writeMarkupClipboard(clipboardWithAuthor(copied, author))
          setClipboardVersion((version) => version + 1)
          refuseOr(runPasteSpecial(choice))
        })
        return null
      }
      const pageId = currentPageNow()
      const textCopy = readMarkupClipboard()?.paperSized === true
      const outcome = pasteMarkupsSpecial(
        input,
        choice,
        pageId,
        (documentId) =>
          session.openIds.includes(documentId) ? (sheetStores.viewOf(documentId) ?? null) : null,
        // Aligned to selected pages by the grid, on the pages' real documents.
        { nav: levels.nav, pageDocument: (pageId) => pageDocumentOf(activeStore, pageId) },
      )
      if (outcome.refusal !== null) return outcome.refusal
      if (outcome.shownPageId !== pageId) goToPage(outcome.shownPageId)
      const left = outcome.refusals.map((entry) => `${entry.label || 'A page'}: ${entry.reason}`)
      // The aligned pastes say where they went; a paste to levels words its own note; with takeoff
      // on two views or more the toast offers Review (PL9).
      const views = outcome.views
      if (choice.mode === 'views' && views && pasteReviewOffered(readMarkupClipboard(), views))
        toast([outcome.message, ...left].join(' '), {
          action: {
            label: 'Review',
            onClick: () => void reviewPastedToLevels(views, outcome.pasted),
          },
        })
      else if (choice.mode === 'pages' || choice.mode === 'same-pages' || choice.mode === 'views')
        toast([outcome.message, ...left].join(' '))
      // At the cursor and in place, only a real-size scaling is said.
      else if ((choice.mode === 'cursor' || choice.mode === 'in-place') && outcome.notes.length)
        toast(outcome.notes.join(' '))
      // A text selection's text box pasted once (at the cursor or in place) opens for typing, as a
      // double-click opens it, and stays selected.
      const pairs = outcome.pasted.length === 1 ? outcome.pasted[0].pairs : []
      const view = activeId ? activeView() : undefined
      const textBox =
        textCopy && pairs.length === 1
          ? view?.records.markups.find((markup) => markup.id === pairs[0].id)
          : undefined
      if (
        view &&
        textBox &&
        activePresentationId &&
        openMarkupText(activePresentationId, view, textBox)
      )
        pdfSelectionStore(activePresentationId).select([textBox.id])
      return null
    }
    /** A row of the paste menu or of the right-click submenu; `at`: where Place at cursor lands. */
    const choosePasteSpecial = (choice: RowListChoiceMade, at: TabPointer, images: File[] = []) => {
      const {
        placeImageFiles,
        pageOperations,
        activeDocument,
        currentPageNow,
        tileWindow,
        goToPage,
        pasteAltHeld,
        activePresentationId,
        setPasteLevelsTargets,
        setPasteSheets,
        selectedPagesNow,
        activePresentation,
        activeProjectTab,
        pagesBrowserSourceOf,
      } = deps()
      if (choice.id === PASTE_IMAGE_ROWS.cursor.id) return void placeImageFiles(images, at, true)
      if (choice.id === PASTE_IMAGE_ROWS.page.id) {
        if (!pageOperations || !activeDocument) return
        void pageOperations
          .insertFromImages(insertionIndex(activeDocument.pages, [], currentPageNow()), images)
          .then((ids) => {
            if (ids?.length) tileWindow.window.requestAnimationFrame(() => goToPage(ids[0]))
          })
        return
      }
      const pageId = currentPageNow()
      // ⌥ held while choosing keeps paper size.
      const keepPaperSize = pasteAltHeld.current
      if (choice.id === 'cursor') {
        const onPage = at && at.presentationId === activePresentationId
        if (onPage)
          return void refuseOr(
            runPasteSpecial({
              mode: 'cursor',
              pageId: at.pageId,
              point: at.point,
              keepPaperSize,
            }),
          )
        if (pageId) refuseOr(runPasteSpecial({ mode: 'in-place', pageId, keepPaperSize }))
        return
      }
      if (choice.id === 'in-place') {
        if (pageId) refuseOr(runPasteSpecial({ mode: 'in-place', pageId, keepPaperSize }))
        return
      }
      if (choice.id === 'current-page') {
        if (pageId) refuseOr(runPasteSpecial({ mode: 'pages', pageIds: [pageId] }))
        return
      }
      if (choice.id === 'same-pages') return void refuseOr(runPasteSpecial({ mode: 'same-pages' }))
      // Aligned to levels and disciplines.
      if (isPasteViewRowId(choice.id)) {
        const context = pasteViewsContext()
        const { targets, rows } = pasteViewRows(
          activeDocument ?? null,
          readMarkupClipboard(),
          context,
        )
        if (!targets) return void refuseOr(rows[0]?.reason ?? null)
        const viewKeys = pasteViewKeysOf(
          targets,
          choice.id,
          'ids' in choice ? choice.ids : undefined,
        )
        if (viewKeys === 'pick') return setPasteLevelsTargets(targets)
        return void refuseOr(runPasteSpecial({ mode: 'views', viewKeys, context }))
      }
      if (choice.id === 'pages' && activeDocument) {
        const clipboard = readMarkupClipboard()
        if (!clipboard) return void toast.error(PASTE_REFUSALS.nothing)
        setPasteSheets({
          anchor: pasteAnchor(),
          clipboard,
          context: pasteViewsContext(),
          selectedPageIds: selectedPagesNow(),
          currentPageId: pageId,
          pictures:
            activePresentation && !activeProjectTab
              ? pagesBrowserSourceOf(activePresentation.id, 'section')
              : null,
        })
      }
    }

    return {
      pasteAt,
      pasteFrom,
      pasteFromMenu,
      clipboardViewOf: (...args) => clipboardBasePoint().clipboardViewOf(...args),
      finishClipboardBasePoint,
      startClipboardBasePoint: (...args) => clipboardBasePoint().startClipboardBasePoint(...args),
      pasteViewsContext,
      pasteSpecialRows,
      pasteAnchor,
      openPasteSpecial,
      runPasteSpecial,
      choosePasteSpecial,
    }
  },
)
