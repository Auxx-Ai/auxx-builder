/**
 * Select text's commands (pdf-app-split.md wave 2): Copy, Select all, the text markups, Search,
 * Note, Callout and Replace text on the Select text tool's selection, and its Clear.
 *
 * The selection is the tool's state (`selectTextStateOf`); the hook (`use-text-selection.ts`)
 * resolves it per page in the render (`textSelectionPages`), and every command reads that render's
 * resolution through `deps()` when it runs.
 */
import { applyAffine } from '../../../../../geometry/affine2'
import type { FeatureInstance } from '../../../../../runtime/feature'
import { toast } from '../../../../../ui/components/sonner'
import { drawClipPicture } from '../../../../board/clip-pictures'
import { textSelectionClipboard, writeMarkupClipboard } from '../../../../clipboard/clipboard'
import { pdfSelectionStore } from '../../../../interaction/selection'
import {
  appMarkupTypeMemory,
  followMarkupType,
  toolMarkupTypeId,
  typedMarkupStyles,
} from '../../../../markup-types/tool-type'
import { newPdfId, type PdfDocument } from '../../../../model/document'
import type { PdfMarkup, PdfTextMarkupVariant } from '../../../../model/markup'
import { markupTypeById } from '../../../../model/markup-type'
import { pdfAuthorStore } from '../../../../settings'
import {
  appMarkupStyleDefaults,
  commitMarkupDrafts,
  markupFromDraft,
  type PdfHostedTool,
  type PdfToolCommitEnv,
} from '../../../../tools/common'
import type { PdfToolHost } from '../../../../tools/host'
import {
  backgroundColorOf,
  commitTextSelectionNote,
  notePopupEditRequest,
  type PdfPageTextPort,
  PDF_SELECT_TEXT_TOOL_ID,
  pdfCalloutToolFrom,
  type PdfSelectTextToolState,
  REPLACE_TEXT,
  REPLACE_TEXT_MESSAGES,
  REPLACE_TEXT_WHITE,
  replaceTextDrafts,
  replaceTextPlan,
  SELECT_TEXT_FIELDS,
  textMarkupDraft,
  textSelectionCalloutSeed,
  textSelectionCopyText,
  textSelectionSearchText,
  textSelectionTextBoxDraft,
} from '../../../../tools/text'
import type { PdfPageTextSelection } from '../../../../tools/text/text-selection'
import type { PdfToolId } from '../../../actions'
import { typed } from '../../../app-helpers'
import type { PdfOneOffRun } from '../../../pdf-app-support/one-off-run'
import type { SheetStores } from '../../../use-sheet-stores'
import { definePdfAppFeature } from '../feature'
import type { PdfTextEditing } from './text-commands'

/** The Select text tool's state while it runs, else null (`toolHost.state` is the tool's). */
export function selectTextStateOf(
  toolHost: Pick<PdfToolHost, 'toolId' | 'state'>,
): PdfSelectTextToolState | null {
  return toolHost.toolId === PDF_SELECT_TEXT_TOOL_ID
    ? (toolHost.state as PdfSelectTextToolState | null)
    : null
}

/** The root's values the commands read; the later-declared ones are getters (read at call time). */
export interface TextSelectionInput {
  pageText: PdfPageTextPort | null
  toolHost: Pick<PdfToolHost, 'send'>
  activeId: string | null
  activePresentationId: string | null
  activeView: () => PdfDocument | null | undefined
  activeContentOf: ReturnType<SheetStores['pageContentOf']>
  sheetStores: Pick<SheetStores, 'viewOf'>
  currentPageNow: () => string | null
  commitEnv: PdfToolCommitEnv
  setClipboardVersion: (update: (version: number) => number) => void
  setTextEditing: (editing: PdfTextEditing | null) => void
  /** Declared later in the root: a getter. */
  readonly startTool: (id: PdfToolId, run?: PdfOneOffRun | null) => void
  /** Find (the views cluster), declared right after the hook call: a getter. */
  readonly openFind: () => void
  /** Declared later in the root (`text-commands`): a getter. */
  readonly openMarkupText: (
    presentationId: string,
    document: PdfDocument,
    markup: PdfMarkup,
    options?: { selectAll?: boolean },
  ) => boolean
}

export interface TextSelectionDeps {
  root: TextSelectionInput
  /** The render's selection as parts, quads and text per page; empty without one. */
  textSelectionPages: readonly PdfPageTextSelection[]
  textSelectionChars: number
}

export interface TextSelectionApi extends FeatureInstance {
  clearTextSelection: () => void
  copyTextSelection: () => void
  selectAllText: () => void
  markupTextSelection: (variant: PdfTextMarkupVariant) => void
  searchTextSelection: () => void
  noteTextSelection: () => void
  calloutTextSelection: () => void
  replaceTextSelection: () => Promise<void>
}

export const textSelectionFeature = definePdfAppFeature<TextSelectionDeps, TextSelectionApi>(
  'selection-editing.text-selection',
  ({ deps }) => {
    const clearTextSelection = () =>
      deps().root.toolHost.send(typed(SELECT_TEXT_FIELDS.clear, true))

    /**
     * Copy on a text selection: its plain text to the system clipboard, and a text box of it to the
     * markup clipboard under a new `copyId`, as Snapshot copies its stamp, so ⌘/Ctrl V places the
     * text box and a paste in another program gives the text. The plain text carries no copy
     * marker: it is what other programs paste.
     */
    const copyTextSelection = () => {
      const { root, textSelectionPages, textSelectionChars } = deps()
      const { pageText, activeId, activeView, setClipboardVersion } = root
      if (!pageText || !textSelectionChars) return
      const runsOf = (pageId: string) => pageText.runs(pageId)
      const copied = textSelectionCopyText(textSelectionPages, runsOf)
      void navigator.clipboard
        .writeText(copied)
        .catch(() => toast.error('The text could not be copied to the clipboard.'))
      const document = activeId ? activeView() : undefined
      if (!document) return
      // The text box follows the Text box tool's last type in this document (MT9), drawn in its
      // style; what the source text sets (size, family, alignment) is the box's own (MT3).
      const typeId = toolMarkupTypeId(document, 'text-box', appMarkupTypeMemory)
      const type = typeId ? markupTypeById(document.records, typeId, 'text-box') : undefined
      const draft = textSelectionTextBoxDraft(
        textSelectionPages,
        runsOf,
        typedMarkupStyles(appMarkupStyleDefaults, document, () => type?.id ?? null).read(
          'text-box',
        ),
      )
      if (!draft) return
      // A copy makes no markup, so it asks no author: with no name yet, the paste asks.
      const name = pdfAuthorStore().getSnapshot().name
      const textBox = markupFromDraft(draft, {
        id: newPdfId(),
        author: name ?? pdfAuthorStore().current(),
        now: new Date().toISOString(),
      })
      if (type) followMarkupType(textBox, type)
      writeMarkupClipboard(
        textSelectionClipboard(document, textBox, newPdfId(), { authorAtPaste: name === null }),
      )
      setClipboardVersion((version) => version + 1)
    }
    const selectAllText = () => {
      const { currentPageNow, toolHost } = deps().root
      const pageId = currentPageNow()
      if (pageId) toolHost.send(typed(SELECT_TEXT_FIELDS.selectAll, pageId))
    }
    /** One text markup per page over the selection, one undo step; the tool stays on (T4, T9). */
    const markupTextSelection = (variant: PdfTextMarkupVariant) => {
      const { root, textSelectionPages } = deps()
      const style = appMarkupStyleDefaults.read('text-markup')
      const drafts = textSelectionPages.flatMap(
        ({ pageId, selection }) => textMarkupDraft(selection, { pageId }, variant, style) ?? [],
      )
      if (!drafts.length) return
      clearTextSelection()
      void commitMarkupDrafts({ ...root.commitEnv, styles: appMarkupStyleDefaults }, drafts).then(
        (result) => {
          if (result.status === 'refused') toast.error(result.message)
        },
      )
    }
    /**
     * Search: the left panel opens with the selection as its search text; it stays selected. As
     * Find with the selection: the field takes the focus too.
     */
    const searchTextSelection = () => {
      const { root, textSelectionPages } = deps()
      if (!textSelectionSearchText(textSelectionPages)) return
      root.openFind()
    }
    /**
     * Note on a text selection: a highlight per page over the selection in the highlight tool's
     * style, the last one carrying a note whose popup opens with the cursor in its text, one undo
     * step; the tool stays on (T9). Closing the popup empty removes them.
     */
    const noteTextSelection = () => {
      const { root, textSelectionPages } = deps()
      const { activePresentationId, activeId, commitEnv, sheetStores, setTextEditing } = root
      const presentationId = activePresentationId
      const documentId = activeId
      if (!presentationId || !documentId || !textSelectionPages.length) return
      const pages = textSelectionPages
      clearTextSelection()
      void commitTextSelectionNote(
        { ...commitEnv, styles: appMarkupStyleDefaults },
        pages,
        appMarkupStyleDefaults.read('text-markup'),
      ).then((result) => {
        if (result.status === 'refused') return void toast.error(result.message)
        const markup = sheetStores
          .viewOf(documentId)
          ?.records.markups.find((item) => item.id === result.notedId)
        const request = markup && notePopupEditRequest(markup)
        if (request)
          setTextEditing({ presentationId, markupId: result.notedId, request, fresh: result.ids })
      })
    }
    /**
     * Callout (T12): the callout tool takes over, started with its leader at the selection and the
     * selection's text, so its next click or drag places the box. Select text comes back after it.
     */
    const calloutTextSelection = () => {
      const { root, textSelectionPages } = deps()
      const { pageText } = root
      if (!pageText) return
      const seed = textSelectionCalloutSeed(textSelectionPages, (pageId) => pageText.runs(pageId))
      if (!seed) return
      root.startTool('pdf-callout', {
        tool: pdfCalloutToolFrom(seed) as unknown as PdfHostedTool<unknown>,
        returnTo: PDF_SELECT_TEXT_TOOL_ID,
      })
    }
    /**
     * Replace text: masks over the selection's lines (one over a rectangle) in the page's
     * background color, sampled from the page drawn just outside them (white when unsure), and its
     * text box in place with no fill, one group "Replaced text" in one undo step. The selection is
     * cleared and the text box opens for editing, its text selected. The PDF's own text stays under
     * the masks.
     */
    const replaceTextSelection = async () => {
      const { root, textSelectionPages } = deps()
      // The tab is the one active when the command ran (the root's closure read that render).
      const { pageText, activeId, activePresentationId, sheetStores, activeContentOf, commitEnv } =
        root
      if (!pageText) return
      const runsOf = (pageId: string) => pageText.runs(pageId)
      const pages = textSelectionPages
      if (pages.length > 1) return void toast.error(REPLACE_TEXT_MESSAGES.pages)
      const plan = replaceTextPlan(pages, runsOf)
      const id = activeId
      const document = id ? sheetStores.viewOf(id) : undefined
      const page = document?.pages.find((item) => item.id === plan?.pageId)
      if (!plan || !id || !document || !page) return void toast.error(REPLACE_TEXT_MESSAGES.nothing)
      const content = activeContentOf(plan.pageId)
      let background = REPLACE_TEXT_WHITE
      if (content)
        try {
          const { minX, minY, maxX, maxY } = plan.regionMm
          const drawn = await drawClipPicture({
            document,
            page,
            content,
            part: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
            level: REPLACE_TEXT.samplePxPerMm,
            markups: false,
          })
          const { canvas, toPx } = drawn
          const pixels = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height)
          if (pixels)
            background = backgroundColorOf(
              pixels.data,
              canvas.width,
              canvas.height,
              plan.samples.map((point) => applyAffine(toPx, point)),
            )
          canvas.width = 0
          canvas.height = 0
        } catch {
          // The page could not be drawn (a sheet file not open): the masks are white.
        }
      const drafts = replaceTextDrafts(
        pages,
        runsOf,
        plan,
        background,
        appMarkupStyleDefaults.read('text-box'),
      )
      if (!drafts) return void toast.error(REPLACE_TEXT_MESSAGES.nothing)
      clearTextSelection()
      const result = await commitMarkupDrafts(
        { ...commitEnv, styles: appMarkupStyleDefaults },
        drafts,
        // The masks' and the text box's looks are Replace text's own, not the tools' next defaults.
        { group: { name: REPLACE_TEXT.groupName }, rememberStyles: false },
      )
      if (result.status === 'refused') return void toast.error(result.message)
      // The text box (drawn last) opens as a double-click opens it, its text selected.
      const view = sheetStores.viewOf(id)
      const textBox = view?.records.markups.find((markup) => markup.id === result.ids.at(-1))
      if (
        view &&
        textBox &&
        activePresentationId &&
        root.openMarkupText(activePresentationId, view, textBox, { selectAll: true })
      )
        pdfSelectionStore(activePresentationId).select([textBox.id])
    }

    return {
      clearTextSelection,
      copyTextSelection,
      selectAllText,
      markupTextSelection,
      searchTextSelection,
      noteTextSelection,
      calloutTextSelection,
      replaceTextSelection,
    }
  },
)
