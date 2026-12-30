/**
 * Tools, text, takeoff and the tool chest. Contributed to the PDF action runtime
 * (`./contributions.ts`), moved from `pdf-app.tsx`'s `actionRuntime` literal as it was.
 */
import {
  openTakeoffTemplateTile,
  requestTakeoffSetUp,
} from '../../../../../shell/takeoff-setup-request'
import { runBarMode, toggleFieldBarSwitch } from '../../../../../shell/ui/bar-key-fields'
import { toast } from '../../../../../ui/components/sonner'
import { activeRichTextEditor } from '../../../../../ui/rich-text-field'
import { setPdfMarkupModifySplitMode } from '../../../../edit'
import { pdfSectionShown } from '../../../../panel/sidebar-sections'
import { SCALE_REGION_SHAPE_FIELD } from '../../../../tools/calibrate'
import { createPdfCombineTool } from '../../../../tools/combine/combine-tool'
import { PDF_ARC_TOGGLE_FIELD } from '../../../../tools/common'
import { PDF_HIDE_SIMILAR_TOOL_ID } from '../../../../tools/hide-similar/hide-similar-tool'
import { PDF_INSPECT_TOOL_ID } from '../../../../tools/inspect/inspect-tool'
import { PDF_STAMP_TOOL } from '../../../../tools/stamp'
import { PDF_SELECT_TEXT_TOOL_ID } from '../../../../tools/text'
import { typed } from '../../../app-helpers'
import type { PdfActionRuntimeDeps } from './action-deps'
import { contributeActions, type PdfActionContribution } from './contributions'

export function pdfToolActions(deps: PdfActionRuntimeDeps): PdfActionContribution[] {
  const {
    operations,
    frame,
    updateFrame,
    sidebarSections,
    setSignaturesDialog,
    setConditionReuse,
    concealedIds,
    activeId,
    shownProjectId,
    templateBooks,
    openConditionDialog,
    currentPageNow,
    endTool,
    tileWindow,
    toolHost,
    selectTextState,
    textSelectionChars,
    copyTextSelection,
    selectAllText,
    markupTextSelection,
    searchTextSelection,
    noteTextSelection,
    calloutTextSelection,
    replaceTextSelection,
    modifyHost,
    startTool,
    startHostedTool,
    startMarkupTool,
    pickImages,
    setRecentImagesOpen,
    pickStampFile,
    snapshotTool,
    startSignature,
    chest,
    chestAddSelection,
    chestReport,
    selectedPagesNow,
    boards,
    setDetectRoomsOpen,
    regionPageIds,
    detectRegions,
    copyTakeoffTo,
    hostedKeyFields,
    emitHostedKeyField,
    modifyKeyRow,
    focusFirstConditionRow,
  } = deps
  return [
    contributeActions('tools', {
      select: endTool,
      selectText: () => startTool(PDF_SELECT_TEXT_TOOL_ID),
      inspect: () => startTool(PDF_INSPECT_TOOL_ID),
      hideSimilar: () => startTool(PDF_HIDE_SIMILAR_TOOL_ID),
      markup: startMarkupTool,
      stamp: () => startHostedTool(PDF_STAMP_TOOL),
      stampFromFile: () => void pickStampFile(),
      image: () => void pickImages(),
      imageFromDocument: () => setRecentImagesOpen(true),
      imageFromCamera: () => void pickImages(true),
      snapshot: () => startHostedTool(snapshotTool),
      clipToBoard: boards.startClipToBoard,
      regionShape: (shape) => toolHost.send(typed(SCALE_REGION_SHAPE_FIELD, shape)),
      splitMode: (mode) => {
        const modify = modifyHost()
        if (modify) setPdfMarkupModifySplitMode(modify, mode)
      },
      barSwitch: (name) => {
        if (activeRichTextEditor()) return
        if (hostedKeyFields) toggleFieldBarSwitch(name, hostedKeyFields, emitHostedKeyField)
        else toggleFieldBarSwitch(name, modifyKeyRow?.fields, modifyKeyRow?.emit)
      },
      barMode: (mode) => {
        if (activeRichTextEditor()) return
        if (hostedKeyFields) runBarMode(mode, hostedKeyFields, emitHostedKeyField)
        else runBarMode(mode, modifyKeyRow?.fields, modifyKeyRow?.emit)
      },
      arcToggle: () => toolHost.send(typed(PDF_ARC_TOGGLE_FIELD, true)),
      signature: startSignature,
      signatures: () => setSignaturesDialog({ request: { kind: 'list' }, armOnDone: false }),
      // `CM`: the Combine tool; markups hidden in the view are never picked.
      combine: () =>
        startHostedTool(
          createPdfCombineTool({
            hiddenMarkupIds: () => concealedIds.current,
          }),
        ),
    }),
    contributeActions('text', {
      active: () => !!selectTextState,
      hasSelection: () => textSelectionChars > 0,
      copy: copyTextSelection,
      selectAll: selectAllText,
      markup: markupTextSelection,
      search: searchTextSelection,
      note: noteTextSelection,
      callout: calloutTextSelection,
      replace: () => void replaceTextSelection(),
    }),
    contributeActions('takeoff', {
      conditions: () => {
        updateFrame({ leftOpen: true })
        sidebarSections.reveal('takeoff')
        tileWindow.window.requestAnimationFrame(() => focusFirstConditionRow.current?.())
      },
      checklist: () => {
        const shown =
          frame.leftOpen &&
          sidebarSections.isOpenNow('checklist') &&
          pdfSectionShown(sidebarSections.store.getValue(), 'checklist')
        if (!frame.leftOpen) updateFrame({ leftOpen: true })
        if (shown) sidebarSections.setOpen('checklist', false)
        else sidebarSections.reveal('checklist')
      },
      newCondition: () => openConditionDialog({ mode: 'new', folderId: null }),
      setUp: (slot) => {
        if (!shownProjectId) return
        const book = slot === undefined ? undefined : templateBooks?.[slot]
        if (book) openTakeoffTemplateTile(shownProjectId, book.bookId)
        else requestTakeoffSetUp({ projectId: shownProjectId })
      },
      addTemplate: () => {
        if (shownProjectId) requestTakeoffSetUp({ projectId: shownProjectId, another: true })
      },
      importConditions: () => setConditionReuse({ kind: 'import' }),
      newPdfConditions: () => setConditionReuse({ kind: 'new-pdfs' }),
      toggleSummary: () => operations.toggleSummary(),
      detectRegions: () => detectRegions(regionPageIds()),
      detectRooms: () => {
        if (!activeId) return void toast.error('Open a PDF first.')
        setDetectRoomsOpen(true)
      },
      copyTakeoff: () => copyTakeoffTo(selectedPagesNow(), currentPageNow() ?? undefined),
    }),
    contributeActions('toolChest', {
      toggle: () => {
        // A hidden Tool Chest is shown for now (sidebar customize plan, C9).
        const hidden = !pdfSectionShown(sidebarSections.store.getValue(), 'toolChest')
        if (frame.toolChestOpen && frame.leftOpen && !hidden) {
          updateFrame({ toolChestOpen: false })
          return
        }
        updateFrame({ toolChestOpen: true, leftOpen: true })
        if (hidden) sidebarSections.reveal('toolChest')
      },
      addSelection: () => chestReport(chestAddSelection()),
      importFromDocument: () => chestReport(chest.importFromDocument()),
      importFromPdfFile: () => chestReport(chest.importFromPdfFile()),
      importToolsFile: () => chestReport(chest.importToolsFile()),
      exportSets: () => chestReport(chest.exportSets()),
    }),
  ]
}
