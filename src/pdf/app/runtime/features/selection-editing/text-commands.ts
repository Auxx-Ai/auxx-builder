/**
 * The text and dimension commands (pdf-app-split.md wave 2): a markup's text opened in place (Edit
 * text, a double-click, Replace text's and a pasted text box), Edit text (`ET`), the Linear
 * dimension string commands, and the page's double-click on a markup and its in-place text commit
 * and cancel.
 *
 * Every command reads `deps()` once when it is called. The double-click and the text commit take
 * the tile's own values (its document view, presentation and document id) as arguments, as the
 * tile's handlers closed over them.
 */
import type { FeatureInstance } from '../../../../../runtime/feature'
import { hasRichTextContent } from '../../../../../model/rich-text'
import { toast } from '../../../../../ui/components/sonner'
import {
  DIMENSION_STRING_MESSAGES,
  type DimensionStringReasons,
  dimensionStringTarget,
  mergeLengthStringMutation,
  mergeLengthsMutation,
  selectStringIds,
  wholeLengthString,
} from '../../../../commands/dimension-strings'
import type { PdfImageCommand } from '../../../../commands/image'
import { deleteMarkupsMutation } from '../../../../commands/markups'
import { NOTE_POPUP_OPEN_COMMIT, setNotePopupsOpenMutation } from '../../../../commands/note-popups'
import type { PdfEdgeHoverStore } from '../../../../edit/edge-hover-store'
import { pdfCommandRefusal, type PdfRunCommand } from '../../../../inspector/run-command'
import { pdfSelectionStore, type PdfSelectionStore } from '../../../../interaction/selection'
import { markupPopupNote } from '../../../../markups/geometry/note-popup'
import { isPdfSketchMarkup } from '../../../../measure/sketch'
import type { PdfDocument } from '../../../../model/document'
import type { PdfMarkup, PdfRichText } from '../../../../model/markup'
import type { PdfToolHost } from '../../../../tools/host'
import { continueMeasureLengthTool } from '../../../../tools/measure/dimension'
import { createDimensionSplitTool } from '../../../../tools/measure/dimension/split-tool'
import { markupTextEditRequest, type PdfTextEditRequest } from '../../../../tools/text'
import type { PdfDimensionStringCommand } from '../../../actions'
import { refuseOr } from '../../../app-helpers'
import { markupTextCommit } from '../../../derive/markup-text-commit'
import type { PdfOneOffRun } from '../../../pdf-app-support/one-off-run'
import type { PdfAppFramePreferences } from '../../../preferences'
import type { SheetStores } from '../../../use-sheet-stores'
import { definePdfAppFeature } from '../feature'

/** A markup's text open in place in tab `presentationId` (the root's `textEditing`). */
export interface PdfTextEditing {
  presentationId: string
  markupId: string
  request: PdfTextEditRequest
  /**
   * The highlights Note on a text selection just made: closing the popup empty (Escape, or a commit
   * with no text) removes them with their note.
   */
  fresh?: readonly string[]
}

/** The root's values the commands read; the later-declared ones are getters (read at call time). */
export interface TextCommandsDeps {
  endTool: () => void
  sheetStores: Pick<SheetStores, 'run'>
  runFor: SheetStores['runFor']
  runCommand: PdfRunCommand
  setTextEditing: (editing: PdfTextEditing | null) => void
  selectedMarkupList: () => PdfMarkup[]
  activeDocument: PdfDocument | null
  activePresentationId: string | null
  editTextReason: string | null
  dimensionReasons: DimensionStringReasons | undefined
  dimensionDocument: PdfDocument | null | undefined
  selected: { readonly ids: readonly string[] }
  selection: Pick<PdfSelectionStore, 'select'> | null
  dimensionSplitPieces: { current: readonly string[] | null }
  startHostedTool: (tool: { id: string }, run?: Omit<PdfOneOffRun, 'tool'>) => void
  toolHost: Pick<PdfToolHost, 'toolId'>
  edgeHover: Pick<PdfEdgeHoverStore, 'get'>
  updateFrame: (patch: Partial<PdfAppFramePreferences>) => void
  openCountItems: (markup: PdfMarkup) => void
  editSketch: (markupId: string) => void
  /** Declared later in the root (`images`): a getter. */
  readonly runImageCommand: (command: PdfImageCommand, ids?: readonly string[]) => Promise<void>
}

/** The tile a double-click or a text commit is in. */
export interface MarkupTextTile {
  /** The tile's document view. */
  view: PdfDocument
  presentationId: string
}

export interface TextCommandsApi extends FeatureInstance {
  /**
   * Opens the text of the text box, callout or note `markup` in place in the tab
   * `presentationId` (Edit text, a double-click; Replace text's text box with `selectAll`, its
   * text selected); false for other kinds and a locked markup.
   */
  openMarkupText: (
    presentationId: string,
    document: PdfDocument,
    markup: PdfMarkup,
    options?: { selectAll?: boolean },
  ) => boolean
  /** Edit text (`ET`): the selected text box's, callout's or note's text opens in place. */
  editText: () => void
  /** The commands of the selected Linear dimension's string. */
  dimensionString: (command: PdfDimensionStringCommand) => void
  /** A double-click on markup `markupId` in tile `tile` (`PdfPane`'s `onMarkupDoubleClick`). */
  markupDoubleClick: (
    tile: MarkupTextTile & { isActive: boolean },
    markupId: string,
    modifiers?: { shift: boolean },
  ) => void
  /** The in-place text editor's commit: `editing`'s markup takes `value` in document `documentId`. */
  commitMarkupText: (
    view: PdfDocument,
    documentId: string,
    editing: PdfTextEditing,
    value: string | PdfRichText,
  ) => void
  /** The in-place text editor's cancel; Escape on the empty popup of a text note removes it (N10). */
  cancelMarkupText: (view: PdfDocument, documentId: string, editing: PdfTextEditing) => void
}

export const textCommandsFeature = definePdfAppFeature<TextCommandsDeps, TextCommandsApi>(
  'selection-editing.text-commands',
  ({ deps }) => {
    const openMarkupText: TextCommandsApi['openMarkupText'] = (
      presentationId,
      document,
      markup,
      options = {},
    ) => {
      const { endTool, sheetStores, setTextEditing } = deps()
      const page = document.pages.find((item) => item.id === markup.pageId)
      const request =
        page && !markup.locked
          ? markupTextEditRequest(markup, {
              pageId: page.id,
              widthMm: page.widthMm,
              heightMm: page.heightMm,
            })
          : null
      if (!request) return false
      endTool()
      // A note's text is edited in its popup, which opens (saved, no undo step).
      if (markupPopupNote(markup) && !markupPopupNote(markup)?.popup.open) {
        const refusal = pdfCommandRefusal(
          sheetStores.run(
            document.documentId,
            setNotePopupsOpenMutation({ kind: 'markups', ids: [markup.id] }, true),
            NOTE_POPUP_OPEN_COMMIT,
          ),
        )
        refuseOr(refusal)
      }
      setTextEditing({
        presentationId,
        markupId: markup.id,
        request: options.selectAll ? { ...request, selectAll: true } : request,
      })
      return true
    }

    const editText = () => {
      const { selectedMarkupList, activeDocument, activePresentationId, editTextReason } = deps()
      const [markup, ...others] = selectedMarkupList()
      const opened =
        !!markup &&
        !others.length &&
        !!activeDocument &&
        !!activePresentationId &&
        openMarkupText(activePresentationId, activeDocument, markup)
      if (!opened) toast.error(editTextReason ?? '')
    }

    const dimensionString = (command: PdfDimensionStringCommand) => {
      const {
        dimensionReasons,
        dimensionDocument,
        selected,
        selection,
        runCommand,
        dimensionSplitPieces,
        startHostedTool,
      } = deps()
      const reason = dimensionReasons?.[command]
      if (reason !== null || !dimensionDocument)
        return void toast.error(reason ?? DIMENSION_STRING_MESSAGES.selectLength)
      const ids = selected.ids
      if (command === 'selectString')
        return selection?.select(selectStringIds(dimensionDocument, ids))
      if (command === 'merge') {
        let kept = ''
        const onMerged = (id: string) => (kept = id)
        // A whole string selected merges into one segment.
        const refusal = runCommand(
          wholeLengthString(dimensionDocument, ids)
            ? mergeLengthStringMutation(ids, { onMerged })
            : mergeLengthsMutation(ids[0], ids[1], { onMerged }),
        )
        refuseOr(refusal)
        if (!refusal) selection?.select([kept])
        return
      }
      const target = dimensionStringTarget(dimensionDocument, ids, command)
      if (!target) return void toast.error(DIMENSION_STRING_MESSAGES.selectOne)
      if (command === 'split') {
        const tool = createDimensionSplitTool(target, {
          onSplit: (pieces) => (dimensionSplitPieces.current = pieces),
        })
        return startHostedTool(tool, { keepsSelection: true })
      }
      const end = command === 'continueStart' ? 'start' : 'end'
      const tool = continueMeasureLengthTool(dimensionDocument, target, end)
      if (!tool) return void toast.error('This dimension cannot be continued from that end.')
      startHostedTool(tool)
    }

    const markupDoubleClick: TextCommandsApi['markupDoubleClick'] = (
      { view, presentationId, isActive },
      markupId,
      modifiers,
    ) => {
      const { toolHost, edgeHover, openCountItems, editSketch, runImageCommand, updateFrame } =
        deps()
      // A text box, callout or note opens its text in place (Bluebeam); an area, perimeter,
      // polylength, zone, polyline, polygon, cloud or polygon link opens Edit sketch (`ED`), a
      // count its item mode (CI6); other kinds and locked markups open the Inspector.
      const markup = view.records.markups.find((item) => item.id === markupId)
      // ⇧ double-click on an edge of the selected area picks its loop instead; a plain double-click
      // on an edge opens Edit sketch as anywhere on the markup.
      if (isActive && modifiers?.shift && edgeHover.get()?.markupId === markupId) return
      if (markup && !markup.locked && !toolHost.toolId && isPdfSketchMarkup(markup)) {
        pdfSelectionStore(presentationId).select([markupId])
        editSketch(markupId)
        return
      }
      if (isActive && markup?.kind === 'measure-count' && !markup.locked && !toolHost.toolId)
        return openCountItems(markup)
      // An image opens its crop session.
      if (markup?.kind === 'image' && !markup.locked && !toolHost.toolId && isActive) {
        void runImageCommand('crop', [markupId])
        return
      }
      if (markup && !toolHost.toolId && openMarkupText(presentationId, view, markup))
        pdfSelectionStore(presentationId).select([markupId])
      else updateFrame({ rightOpen: true })
    }

    const commitMarkupText: TextCommandsApi['commitMarkupText'] = (
      view,
      documentId,
      editing,
      value,
    ) => {
      const { setTextEditing, runFor } = deps()
      setTextEditing(null)
      const commit = markupTextCommit(view.records.markups, editing, value)
      if (!commit) return
      // A text markup's note reports through `refused`, the others in a toast (as before); both
      // are `refuseOr`.
      refuseOr(runFor(documentId)(commit.mutation))
    }

    const cancelMarkupText: TextCommandsApi['cancelMarkupText'] = (view, documentId, editing) => {
      const { setTextEditing, runFor } = deps()
      setTextEditing(null)
      // Escape on the empty popup of Note on a text selection removes it (N10).
      const fresh = editing.fresh
      const markup = fresh
        ? view.records.markups.find((item) => item.id === editing.markupId)
        : null
      const note = markup?.kind === 'text-markup' ? markup.geometry.note : null
      if (fresh && note && !hasRichTextContent(note.content))
        refuseOr(runFor(documentId)(deleteMarkupsMutation(fresh)))
    }

    return {
      openMarkupText,
      editText,
      dimensionString,
      markupDoubleClick,
      commitMarkupText,
      cancelMarkupText,
    }
  },
)
