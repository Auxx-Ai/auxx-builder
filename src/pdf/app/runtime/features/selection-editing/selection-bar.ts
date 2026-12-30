/**
 * The selection bar's commands (pdf-app-split.md wave 2; moved out of `pdf-app.tsx`): a field the
 * bar emits, the status bar menu's narrow and hover, and the special tools of Simplify n ▾.
 *
 * The bar's resolved model and its item builders (`derive/selection-bar-items.ts`) are render
 * values: `use-selection-bar.ts` computes them. Every command here reads `deps()` once when it
 * is called.
 */
import type { FeatureInstance } from '../../../../../runtime/feature'
import type { SimplifyToolKey } from '../../../../../editor/sketch/core/simplify-meta'
import type { HistoryMutation } from '../../../../../shell/history/document-history'
import { toast } from '../../../../../ui/components/sonner'
import { pdfSimplifyPreviewStore } from '../../../../edit/simplify-preview'
import {
  openPdfSimplifyTool,
  pdfSimplifyOnPaper,
  pdfSimplifySpikes,
} from '../../../../edit/simplify-tool'
import type { pdfSelectionStore } from '../../../../interaction/selection'
import type { PdfDocument } from '../../../../model/document'
import {
  type PdfSelectionBarContext,
  type PdfTextSelectionBarInput,
  pdfSelectionBarWrite,
  pdfTextSelectionBarStyle,
} from '../../../../selection-bar/resolve'
import type { PdfSelectionStatusProps } from '../../../../selection-bar/selection-bar'
import { appMarkupStyleDefaults } from '../../../../tools/common'
import { refuseOr } from '../../../app-helpers'
import type { SheetStores } from '../../../use-sheet-stores'
import { definePdfAppFeature } from '../feature'

type SelectionStore = ReturnType<typeof pdfSelectionStore>

/** What the commands read from the root's render (and the hook's memos). */
export interface SelectionBarDeps {
  activeDocument: PdfDocument | null
  activeId: string | null
  selected: { ids: readonly string[] }
  selection: Pick<SelectionStore, 'select' | 'setHovered' | 'clear'> | null
  sheetStores: Pick<SheetStores, 'undo'>
  runCommand: (mutation: HistoryMutation<PdfDocument>) => string | null
  setTextStyleVersion: (update: (version: number) => number) => void
  editInput: () => {
    document: PdfDocument
    selection: Pick<SelectionStore, 'get'>
    run: (mutation: HistoryMutation<PdfDocument>) => string | null
  } | null
  /** The hook's memo: the bar's context (Edit group, category, edges, item mode). */
  selectionBarContext: PdfSelectionBarContext
  /** The hook's memo: the text bar's input while Select text runs, else null. */
  textBarInput: PdfTextSelectionBarInput | null
}

export interface SelectionBarApi extends FeatureInstance {
  emitSelectionBarField: PdfSelectionStatusProps['emit']
  /** Narrows the selection to markup `id` (a filter item row, SP1 mode B). */
  narrowSelection: (id: string) => void
  /** Adds or removes `ids` from the selection live inside the unified filter popover. */
  toggleSelection: (ids: readonly string[], selected: boolean) => void
  /** Replaces the selection with just `ids` (hover "Only" action). */
  onlySelection: (ids: readonly string[]) => void
  /** Clears the current selection. */
  clearSelection: () => void
  /** Pre-highlights markup `id` as hovering it in the page does (SP5); null: none. */
  hoverSelectionRow: (id: string | null) => void
  /** A special tool of Simplify n ▾: Remove spikes applies at once, the others open the bar. */
  openSimplifyTool: (tool: SimplifyToolKey) => void
}

export const selectionBarFeature = definePdfAppFeature<SelectionBarDeps, SelectionBarApi>(
  'selection-editing.selection-bar',
  ({ deps }) => {
    const emitSelectionBarField: SelectionBarApi['emitSelectionBarField'] = (field, value) => {
      const {
        textBarInput,
        activeDocument,
        selected,
        selectionBarContext,
        runCommand,
        setTextStyleVersion,
      } = deps()
      const name = 'field' in field ? field.field : null
      if (textBarInput) {
        // The text bar's Color and Opacity are the text markup tool's style, read here and not
        // from the render: a typed `#rrggbbaa` emits both in one tick.
        const current = appMarkupStyleDefaults.read('text-markup')
        const style = pdfTextSelectionBarStyle(current, name, value)
        if (!style) return
        appMarkupStyleDefaults.write('text-markup', style)
        setTextStyleVersion((version) => version + 1)
        return
      }
      const mutate =
        activeDocument &&
        pdfSelectionBarWrite(activeDocument, selected.ids, name, value, selectionBarContext)
      if (mutate) refuseOr(runCommand(mutate))
    }

    const openSimplifyTool = (tool: SimplifyToolKey) => {
      const { editInput, activeId, sheetStores } = deps()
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
      if (refusal) return void refuseOr(refusal)
      toast(spikes.message, {
        id: 'pdf-simplify',
        action: { label: 'Undo', onClick: () => sheetStores.undo(documentId) },
      })
    }

    return {
      emitSelectionBarField,
      narrowSelection: (id) => deps().selection?.select([id]),
      toggleSelection: (ids, on) => deps().selection?.select(ids, on ? 'add' : 'remove'),
      onlySelection: (ids) => deps().selection?.select(ids),
      clearSelection: () => deps().selection?.clear(),
      hoverSelectionRow: (id) => deps().selection?.setHovered(id),
      openSimplifyTool,
    }
  },
)
