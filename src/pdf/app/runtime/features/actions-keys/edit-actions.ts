/**
 * Edit: the clipboard, delete, modify, sketch, arrange and the other selection commands.
 * Contributed to the PDF action runtime (`./contributions.ts`), moved from `pdf-app.tsx`'s
 * `actionRuntime` literal as it was.
 */
import { toast } from '../../../../../ui/components/sonner'
import {
  foreignImages,
  readClipboardImages,
  writeMarkupCopy,
} from '../../../../clipboard/system-clipboard'
import { combineMarkupsMutation, type PdfCombineResult } from '../../../../commands/combine'
import { deleteGuideLinesMutation } from '../../../../commands/guide-lines'
import { deleteLeaderMutation } from '../../../../commands/leaders'
import { deleteMarkupsMutation, fitMarkupBoxesToTextMutation } from '../../../../commands/markups'
import {
  addAttachedNoteMutation,
  removeAttachedNoteMutation,
} from '../../../../commands/note-edits'
import {
  activeSheetStitch,
  beginPdfMarkupModify,
  convertSelectedMarkups,
  copySelectedMarkups,
  cutSelectedMarkups,
  deleteSelectedMarkups,
  pdfLineCommandEdit,
  selectAllMarkupsOnPage,
} from '../../../../edit'
import { pdfNodeCommandEdit } from '../../../../edit/node-menu'
import {
  PDF_SIMPLIFY_NOTHING_MESSAGE,
  pdfSimplifyMutation,
  pdfSimplifyPlan,
  pdfSimplifyToastText,
} from '../../../../edit/simplify'
import { pdfSimplifyPreviewStore } from '../../../../edit/simplify-preview'
import { skipsGroup, withLockedMarkups } from '../../../../interaction/pick-groups'
import { SKETCH_POINTS_FIELD } from '../../../../measure/sketch/sketch-points'
import { guideLinesOf } from '../../../../model/guide-line'
import { deleteCountPointsMutation } from '../../../../tools/measure/count'
import { notePopupEditRequest } from '../../../../tools/text'
import { refuseOr, typed } from '../../../app-helpers'
import { pdfCombineKeptLabel, pdfCombineResultMessage } from '../../../combine-meta'
import { sketchModeEvent, sketchModifyEvent, sketchSimplifyEvent } from '../../../sketch-routing'
import type { PdfActionRuntimeDeps } from './action-deps'
import { contributeActions, type PdfActionContribution } from './contributions'

export function pdfEditActions(deps: PdfActionRuntimeDeps): PdfActionContribution[] {
  const {
    guideLinePrefs,
    selectionOptions,
    stitchSeam,
    sheetStores,
    setTextEditing,
    setClipboardVersion,
    pointer,
    contextLeader,
    contextNode,
    countPoints,
    setCountPoints,
    lockedIdsOf,
    activeId,
    activePresentationId,
    activePresentation,
    hiddenLayerIds,
    currentPageNow,
    runFor,
    runCommand,
    endTool,
    toolHost,
    sketchRuns,
    modifyHost,
    editInput,
    refused,
    selectedMarkupList,
    guideLinesOffered,
    selectedGuides,
    sketchPiece,
    noteTarget,
    addNoteReason,
    removeNoteReason,
    nodeSettings,
    convertSettings,
    startFormatPainter,
    editSketch,
    formRuns,
    formWiring,
    editText,
    continueCount,
    dimensionString,
    turnAll,
    splitCountItems,
    moveCountItems,
    splitCountByMark,
    joinCounts,
    resetItemValues,
    createSimilar,
    startAddLeader,
    selectedCountPoints,
    countItemsOpen,
    pasteFromMenu,
    clipboardViewOf,
    startClipboardBasePoint,
    openPasteSpecial,
    choosePasteSpecial,
  } = deps
  return [
    contributeActions('edit', {
      delete: () => {
        if (formRuns) return formWiring.delete()
        // A count's selected points go first (the last point deletes the count), then a selected
        // scale region with nothing else selected, else the selected markups.
        if (selectedCountPoints?.length && countPoints) {
          refused(runCommand(deleteCountPointsMutation(countPoints)))
          setCountPoints(null)
          return
        }
        // Item mode acts on items: with none picked, Delete does not take the whole count (CI6).
        if (countItemsOpen) return
        const input = editInput()
        // Selected guide lines go with the markups, in one step (a locked one refuses it all).
        const guideIds = selectedGuides.map((line) => line.id)
        if (input && guideIds.length) {
          const ids = selectedMarkupList().map((markup) => markup.id)
          const refusal = runCommand((candidate, base) => {
            if (ids.length) deleteMarkupsMutation(ids)(candidate, base)
            deleteGuideLinesMutation(guideIds)(candidate, base)
          })
          refused(refusal)
          if (!refusal) input.selection.clear()
          return
        }
        if (input) refused(deleteSelectedMarkups(input))
      },
      // Cut and Copy also tell the system clipboard, so a later paste takes the markups (Q3).
      cut: () => {
        if (formRuns) {
          formWiring.cut()
          return
        }
        const input = editInput()
        const count = input?.selection.get().ids.length ?? 0
        const refusal = input ? cutSelectedMarkups(input, undefined, clipboardViewOf) : null
        refused(refusal)
        if (input && !refusal) writeMarkupCopy(count)
        setClipboardVersion((version) => version + 1)
      },
      copy: () => {
        if (formRuns) {
          formWiring.copy()
          return
        }
        const input = editInput()
        const refusal = input ? copySelectedMarkups(input, undefined, clipboardViewOf) : null
        refused(refusal)
        if (input && !refusal) writeMarkupCopy(input.selection.get().ids.length)
        setClipboardVersion((version) => version + 1)
      },
      copyWithBasePoint: () => startClipboardBasePoint('copy'),
      cutWithBasePoint: () => startClipboardBasePoint('cut'),
      // At the cursor when it is over a page of the active tab, else in place on its page. The
      // ⌘/Ctrl V key does not come here: its `paste` event carries the clipboard (below).
      paste: () => (formRuns ? formWiring.paste() : void pasteFromMenu(pointer.current)),
      // Edit › Paste at Paper Size (⌥⌘/Ctrl V comes through its `paste` event, below).
      pastePaperSize: () => void pasteFromMenu(pointer.current, true),
      // Edit › Paste Special… (⇧⌘/Ctrl V comes through its `paste` event, below): the system
      // clipboard is asked for an image, as Edit › Paste does.
      pasteSpecial: () => {
        const at = pointer.current
        void readClipboardImages().then((read) =>
          openPasteSpecial(read.status === 'ok' ? foreignImages(read.files, read.text) : [], at),
        )
      },
      pasteCurrentPage: () => choosePasteSpecial({ id: 'current-page' }, null),
      selectAll: () => {
        if (formRuns) return formWiring.selectAll()
        const input = editInput()
        const pageId = currentPageNow()
        if (input && activePresentation && pageId) {
          // Turned-off pick groups are left out, and the tab's locks.
          const skip = withLockedMarkups(
            selectionOptions.skip,
            lockedIdsOf(activePresentation.id, input.document),
          )
          selectAllMarkupsOnPage(input.document, input.selection, pageId, hiddenLayerIds, skip)
          // The page's guide lines too, while they show and the Guide lines group is on (PSO10).
          if (guideLinesOffered && guideLinePrefs.show && !skipsGroup(skip, 'guide-lines'))
            input.selection.select(
              guideLinesOf(input.document)
                .filter((line) => line.pageId === pageId)
                .map((line) => line.id),
              'add',
            )
        }
      },
      modify: (modifyTool) => {
        // In Edit form the modify tools act on the selected field boxes (FA21).
        if (formRuns) {
          if (!formWiring.modify(modifyTool)) toast.error('Finish or cancel Edit form first')
          return
        }
        // In a sketch session the chord or menu starts the session's own tool; the session never
        // ends for it.
        if (sketchRuns) {
          const event = sketchModifyEvent(modifyTool)
          if (event) toolHost.send(event)
          return
        }
        const modify = modifyHost()
        if (!modify) return
        endTool()
        beginPdfMarkupModify(modify, modifyTool)
      },
      // The session's Draw keys: the bar's Draw field; the session stays.
      sketchMode: (mode) => {
        if (sketchRuns) toolHost.send(sketchModeEvent(mode))
      },
      // Connect, Merge points: the session's own step.
      sketchPoints: (command) => {
        if (sketchRuns) toolHost.send(typed(SKETCH_POINTS_FIELD, command))
      },
      createSimilar,
      continueCount,
      dimensionString,
      turnAll,
      resetItemValues,
      splitCountItems,
      moveCountItems,
      splitCountByMark,
      joinCounts,
      formatPainter: () => (formRuns ? formWiring.matchProperties() : startFormatPainter()),
      editSketch: () => {
        const [first] = selectedMarkupList()
        const piece = sketchPiece ?? first
        if (piece) editSketch(piece.id)
      },
      // Simplify (G5): every selected node markup at once, one undo step, a toast with Undo.
      simplify: () => {
        // In a sketch session `SN` and the menu run the session's own Simplify.
        if (sketchRuns) {
          toolHost.send(sketchSimplifyEvent())
          return
        }
        const input = editInput()
        const documentId = activeId
        if (!input || !documentId) return
        pdfSimplifyPreviewStore.set(null)
        const plan = pdfSimplifyPlan(input.document, input.selection.get().ids)
        if (!plan.offered) return
        if (!plan.results.length) return void toast(PDF_SIMPLIFY_NOTHING_MESSAGE)
        const refusal = input.run(pdfSimplifyMutation(plan))
        if (refusal) return refused(refusal)
        toast(pdfSimplifyToastText(input.document, plan), {
          id: 'pdf-simplify',
          action: { label: 'Undo', onClick: () => sheetStores.undo(documentId) },
        })
      },
      lineCommand: (command) => {
        const input = editInput()
        if (!input) return
        const seam = stitchSeam.current
        const edit = pdfLineCommandEdit(
          command,
          input.document,
          input.selection.get().ids,
          undefined,
          activeSheetStitch(seam?.tabId === activeId ? seam.frame : null),
        )
        if ('error' in edit) return refused(edit.error)
        const refusal = input.run(edit.mutation)
        if (refusal) return refused(refusal)
        input.selection.select(edit.selectIds)
      },
      // Combine shapes: one undo step; the estimate's bound lines are not at hand here (`costs()`
      // is asynchronous), so the command names removed priced measurements instead.
      combine: (operation, keeperId) => {
        const input = editInput()
        if (!input) return
        let result: PdfCombineResult | null = null
        const refusal = input.run(
          combineMarkupsMutation(
            { operation, ids: input.selection.get().ids, ...(keeperId ? { keeperId } : {}) },
            {
              onResult: (outcome) => {
                result = outcome
              },
            },
          ),
        )
        if (refusal) return refused(refusal)
        const done = result as PdfCombineResult | null
        if (!done) return
        input.selection.select([done.kept, ...done.created])
        const kept = sheetStores
          .viewOf(activeId ?? '')
          ?.records.markups.find((markup) => markup.id === done.kept)
        const message = pdfCombineResultMessage(
          operation,
          done,
          pdfCombineKeptLabel(kept?.kind ?? 'markup'),
        )
        toast(message)
      },
      editText,
      fitBoxToText: () => {
        const input = editInput()
        if (!input) return
        refused(input.run(fitMarkupBoxesToTextMutation(input.selection.get().ids)))
      },
      addNote: () => {
        const markup = noteTarget
        if (!markup || addNoteReason || !activeId || !activePresentationId) return
        const documentId = activeId
        const presentationId = activePresentationId
        if (refuseOr(runFor(documentId)(addAttachedNoteMutation(markup.id, { open: true })))) return
        // Its popup opens with the cursor in its text (N17).
        const next = sheetStores
          .viewOf(documentId)
          ?.records.markups.find((item) => item.id === markup.id)
        const request = next && notePopupEditRequest(next)
        if (request) {
          endTool()
          setTextEditing({ presentationId, markupId: markup.id, request })
        }
      },
      removeNote: () => {
        if (noteTarget && !removeNoteReason)
          refused(runCommand(removeAttachedNoteMutation(noteTarget.id)))
      },
      addLeader: () => startAddLeader(),
      deleteLeader: () => {
        if (!contextLeader) return
        const { markupId, ...leader } = contextLeader
        refused(runCommand(deleteLeaderMutation(markupId, leader)))
      },
      node: (command) => {
        const input = editInput()
        if (!input || !contextNode) return
        const edit = pdfNodeCommandEdit(input.document, contextNode, command, nodeSettings)
        if (!edit) return
        if ('error' in edit) return refused(edit.error)
        const refusal = input.run(edit.mutation)
        if (refusal) return refused(refusal)
        input.selection.select(edit.selectIds)
      },
      convert: (target, mode) => {
        const input = editInput()
        if (!input) return
        const { refusal, note } = convertSelectedMarkups(input, target, mode, convertSettings())
        refused(refusal)
        if (note) toast(note)
      },
    }),
  ]
}
