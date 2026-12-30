/**
 * The selection bar's action wiring: an action's keys, the running tool's keys, the bar's commands
 * and its Arrange, Convert, Combine and Simplify items from the action state and runtime. Moved
 * from `pdf-app.tsx` as it was (the item builders stay in `selection-bar-*`).
 */
import type { PdfTouchSelectionCommand } from '../../../views/action-bar/pdf-touch-selection'
import { toast } from '../../../../../ui/components/sonner'
import { simplifyToolMenuEntries } from '../../../../../ui/simplify-tool-bar'
import type { PdfAlignReasons } from '../../../../commands/align'
import type { PdfConvertMode } from '../../../../edit/convert'
import type { PdfSimplifyPlan } from '../../../../edit/simplify'
import { pdfSimplifyPreviewStore } from '../../../../edit/simplify-preview'
import {
  openPdfSimplifyTool,
  pdfSimplifyOnPaper,
  pdfSimplifySpikes,
} from '../../../../edit/simplify-tool'
import type { PdfRunCommand } from '../../../../inspector/run-command'
import type { PdfSelectionStore } from '../../../../interaction/selection'
import type { PdfDocument } from '../../../../model/document'
import {
  actionKeyChips,
  type PdfSelectionBarCommand,
  type PdfSelectionBarCommandView,
  selectionBarKey,
  toolActionId,
} from '../../../../selection-bar'
import type { PdfCombineKeeperChoice } from '../../../../selection-bar/combine'
import type { SeamFrame } from '../../../../takeoff/seam-cut'
import type { PdfToolStatusRow } from '../../../../tools/common'
import type { PdfToolHost } from '../../../../tools/host/use-pdf-tool-host'
import type { PdfActionDefinition, PdfActionRuntime, PdfActionState } from '../../../actions'
import {
  selectionBarArrangeItems,
  selectionBarCombineItems,
  selectionBarConvertItems,
  selectionBarSimplifyItems,
} from '../../../derive/selection-bar-items'
import type { SheetStores } from '../../../use-sheet-stores'

/** What it reads of the root's render, by the root's names. */
export interface PdfSelectionBarActionsInput {
  keyedDefinitions: readonly PdfActionDefinition[]
  sheetStores: SheetStores
  activeId: string | null
  toolHost: PdfToolHost
  runningVariant: 'highlight' | 'underline' | 'strikeout'
  editInput: () => {
    document: PdfDocument
    selection: PdfSelectionStore
    run: PdfRunCommand
    pageId: string | null
    stitch: SeamFrame | null
  } | null
  refused: (refusal: string | null) => void
  dimensionDocument: PdfDocument | null | undefined
  simplifyPlan: PdfSimplifyPlan | null
  combineKeepers: PdfCombineKeeperChoice[]
  alignReasons: PdfAlignReasons | undefined
  actionState: PdfActionState
  actionRuntime: PdfActionRuntime
  /** A module constant of `pdf-app.tsx`. */
  TEXT_BAR_LABELS: Partial<Record<PdfSelectionBarCommand, string>>
}

export function pdfSelectionBarActions(input: PdfSelectionBarActionsInput) {
  const {
    keyedDefinitions,
    sheetStores,
    activeId,
    toolHost,
    runningVariant,
    editInput,
    refused,
    dimensionDocument,
    simplifyPlan,
    combineKeepers,
    alignReasons,
    actionState,
    actionRuntime,
    TEXT_BAR_LABELS,
  } = input
  /** An action's keys in effect, as chips; none: no such action. */
  const keysOfAction = (id: string) => {
    const definition = keyedDefinitions.find((candidate) => candidate.id === id)
    if (!definition) return []
    // Length, Angle and the other dimension rows show the keys of the tool they share.
    const keysOf = definition.keysOf ?? definition.toolbar?.keysOf
    const source = keysOf && keyedDefinitions.find((candidate) => candidate.id === keysOf)
    return actionKeyChips(source || definition)
  }
  /** The running tool's row with its action's keys in effect; a tool with no action keeps its own. */
  const withRunningToolKeys = (row: PdfToolStatusRow): PdfToolStatusRow => {
    const keys = toolHost.toolId && keysOfAction(toolActionId(toolHost.toolId, runningVariant))
    return keys?.length ? { ...row, keys } : row
  }
  const selectionBarCommand = (
    id: PdfSelectionBarCommand | PdfTouchSelectionCommand,
  ): PdfSelectionBarCommandView | null => {
    const definition = keyedDefinitions.find((candidate) => candidate.id === id)
    if (!definition) return null
    return {
      label:
        // "Copy text" and "Search for text" in the menus; on the text bar the text goes without
        // saying.
        TEXT_BAR_LABELS[id as PdfSelectionBarCommand] ??
        (typeof definition.label === 'function' ? definition.label(actionState) : definition.label),
      ...selectionBarKey(id, keyedDefinitions),
      ...(definition.icon ? { icon: definition.icon } : {}),
      disabledReason: definition.disabledReason?.(actionState) ?? null,
      run: () => definition.run(actionRuntime),
    }
  }
  const selectionBarArrange = selectionBarArrangeItems({ actionState, actionRuntime, alignReasons })
  const selectionBarConvert = (mode: PdfConvertMode) =>
    selectionBarConvertItems(mode, { actionState, actionRuntime })
  // The Combine button and its ▾.
  const selectionBarCombine = selectionBarCombineItems({
    actionState,
    actionRuntime,
    combineKeepers,
  })
  // Simplify n ▾ (G6): the main part applies the safe cleanup; the ▾ lists it (`SG-4` appends the
  // special tools there).
  const selectionBarSimplify = selectionBarSimplifyItems({
    keyedDefinitions,
    actionState,
    actionRuntime,
    simplifyPlan,
    sheetDocument: dimensionDocument ?? undefined,
    toolMenuEntries: (disabledReason) =>
      // The special tools: Remove spikes applies at once, the others open the bar.
      simplifyToolMenuEntries((tool) => {
        pdfSimplifyPreviewStore.set(null)
        const input = editInput()
        if (tool !== 'spikes') {
          const paper = !!input && pdfSimplifyOnPaper(input.document, input.selection.get().ids)
          return openPdfSimplifyTool('selection', tool, { paper })
        }
        const documentId = activeId
        if (!input || !documentId) return
        const spikes = pdfSimplifySpikes(input.document, input.selection.get().ids)
        if (!spikes.mutation) return void toast(spikes.message, { id: 'pdf-simplify' })
        const refusal = input.run(spikes.mutation)
        if (refusal) return refused(refusal)
        toast(spikes.message, {
          id: 'pdf-simplify',
          action: { label: 'Undo', onClick: () => sheetStores.undo(documentId) },
        })
      }, disabledReason),
  })
  return {
    withRunningToolKeys,
    selectionBarCommand,
    keysOfAction,
    selectionBarArrange,
    selectionBarConvert,
    selectionBarCombine,
    selectionBarSimplify,
  }
}
