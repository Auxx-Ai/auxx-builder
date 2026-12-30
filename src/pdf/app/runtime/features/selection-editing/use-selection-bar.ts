/**
 * The selection bar, React side: last in the action bar, its commands PDF actions. Inside Edit
 * group it is the selected members' bar, shown in the Edit group bar. While the Select text tool
 * runs it is that tool's bar (`text`), with or without a selection.
 *
 * It holds the bar's category and its memos (exact dependency lists, in the root's order), the
 * item builders of `derive/selection-bar-items.ts` and the feature's commands.
 */
import { useMemo } from 'react'
import type { ActionCapability } from '../../../../../editor/actions/action-capability'
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import { selectionTreeKinds } from '../../../../../ui/selection-tree/model'
import { simplifyToolMenuEntries } from '../../../../../ui/simplify-tool-bar'
import type { PdfEdgeRef } from '../../../../model/edge-tags'
import { isTakeoffKind } from '../../../../model/takeoff'
import { pageGridsVersion } from '../../../../measure/page-grids'
import { resolvePdfSelectionBar, usePdfBarCategory } from '../../../../selection-bar'
import { pdfSelectionTreeRows } from '../../../../selection-bar/resolve'
import { markupsDragSource } from '../../../../takeoff'
import type { PdfSelectTextToolState } from '../../../../tools/text'
import type { PdfConvertMode } from '../../../../edit/convert'
import type { PdfActionRuntime, PdfActionState } from '../../../actions'
import type { SelectionReasons } from '../../../derive/selection-reasons'
import {
  selectionBarArrangeItems,
  selectionBarCombineItems,
  selectionBarConvertItems,
  selectionBarSimplifyItems,
} from '../../../derive/selection-bar-items'
import type { PdfAppRuntime } from '../../core'
import { type SelectionBarDeps, selectionBarFeature } from './selection-bar'

/** What the root passes (every name is declared above the hook call). */
export interface SelectionBarInput
  extends Omit<SelectionBarDeps, 'selectionBarContext' | 'textBarInput'> {
  editGroupState: string | null
  selectedEdges: readonly PdfEdgeRef[] | null
  /** Item mode (the root's `countItemsOpen`): truthy while it lasts. */
  countItemsOpen: unknown
  selectedCountPoints: readonly number[] | null
  selectTextState: Pick<PdfSelectTextToolState, 'message'> | null
  textMarkupStyle: NonNullable<SelectionBarDeps['textBarInput']>['style'] | null
  textSelectionChars: number
  actionState: PdfActionState
  actionRuntime: PdfActionRuntime
  alignReasons: SelectionReasons['alignReasons']
  combineKeepers: SelectionReasons['combineKeepers']
  keyedDefinitions: Parameters<typeof selectionBarSimplifyItems>[0]['keyedDefinitions']
  simplifyPlan: Parameters<typeof selectionBarSimplifyItems>[0]['simplifyPlan']
  dimensionDocument: SelectionBarDeps['activeDocument'] | undefined
}

export function useSelectionBar(runtime: PdfAppRuntime, input: SelectionBarInput) {
  const {
    activeDocument,
    selected,
    editGroupState,
    selectedEdges,
    countItemsOpen,
    selectedCountPoints,
    selectTextState,
    textMarkupStyle,
    textSelectionChars,
    actionState,
    actionRuntime,
    alignReasons,
    combineKeepers,
    keyedDefinitions,
    simplifyPlan,
    dimensionDocument,
  } = input
  const [barCategory, setBarCategory] = usePdfBarCategory(selected.ids)
  const countItemsDrilled = !!countItemsOpen
  const selectionBarContext = useMemo(
    () => ({
      editGroupId: editGroupState,
      category: barCategory,
      ...(selectedEdges?.length ? { edges: selectedEdges } : {}),
      // In item mode the bar is drilled into the picked items.
      ...(countItemsDrilled ? { countItems: true, countItemPicks: selectedCountPoints ?? [] } : {}),
    }),
    [editGroupState, barCategory, selectedEdges, countItemsDrilled, selectedCountPoints],
  )
  const textBarMessage = selectTextState?.message
  const textBarInput = useMemo(
    () =>
      selectTextState && textMarkupStyle
        ? { charCount: textSelectionChars, style: textMarkupStyle, message: textBarMessage }
        : null,
    [!!selectTextState, textMarkupStyle, textSelectionChars, textBarMessage],
  )
  // Resolved only when what it reads changes: it walks the selection and the document's fields.
  // A page's grid rounds the dimensions it shows, and arrives when the page is read.
  const selectionBar = useMemo(
    () =>
      activeDocument
        ? resolvePdfSelectionBar(activeDocument, selected.ids, {
            ...selectionBarContext,
            text: textBarInput,
          })
        : null,
    [activeDocument, selected.ids, selectionBarContext, textBarInput, pageGridsVersion()],
  )
  // The status bar's selection menu: the selection's rows by bar category. The filter's item rows
  // come with the bar.
  const selectionTreeRows = useMemo(
    () =>
      activeDocument && selected.ids.length
        ? pdfSelectionTreeRows(activeDocument, selected.ids)
        : [],
    [activeDocument, selected.ids],
  )
  // Single-kind tree kinds for the unified selection filter button when `selectionBar.filter` is absent.
  const selectionKinds = useMemo(() => {
    const byId = new Map(selectionTreeRows.map((row) => [row.id, row]))
    return selectionTreeKinds(
      selectionTreeRows.map((row) => row.id),
      {
        label: (id) => byId.get(id)?.label ?? id,
        kindLabel: (id) => byId.get(id)?.kind ?? '',
        typeLabel: (id) => byId.get(id)?.group,
      },
    )
  }, [selectionTreeRows])
  const deleteDefinition = keyedDefinitions.find((definition) => definition.id === 'delete')
  const deleteReason = deleteDefinition?.disabledReason?.(actionState) ?? null
  const selectionDeletion: ActionCapability = deleteReason
    ? { allowed: false, reason: deleteReason }
    : { allowed: true }
  const deleteSelection = deleteDefinition ? () => deleteDefinition.run(actionRuntime) : undefined
  // The bar's drag handle: the selection's takeoff objects onto a condition.
  const selectionTakeoffIds = useMemo(() => {
    if (!activeDocument) return []
    const wanted = new Set(selected.ids)
    return activeDocument.records.markups.flatMap((markup) =>
      wanted.has(markup.id) && 'typeId' in markup && isTakeoffKind(markup.kind) ? [markup.id] : [],
    )
  }, [activeDocument, selected.ids])
  const selectionBarDrag =
    activeDocument && selectionTakeoffIds.length
      ? markupsDragSource(activeDocument, selectionTakeoffIds)
      : null
  // The input is not spread: its fields are read through it, so a getter stays a getter.
  const deps: SelectionBarDeps = Object.assign(Object.create(input) as SelectionBarInput, {
    selectionBarContext,
    textBarInput,
  })
  const api = useRuntimeFeature(runtime, selectionBarFeature, deps)
  const selectionBarArrange = selectionBarArrangeItems({ actionState, actionRuntime, alignReasons })
  const selectionBarConvert = (mode: PdfConvertMode) =>
    selectionBarConvertItems(mode, { actionState, actionRuntime })
  // The Combine button and its ▾.
  const selectionBarCombine = selectionBarCombineItems({
    actionState,
    actionRuntime,
    combineKeepers,
  })
  // Simplify n ▾ (G6): the main part applies the safe cleanup; the ▾ lists it (`SG-4` appends
  // the special tools there).
  const selectionBarSimplify = selectionBarSimplifyItems({
    keyedDefinitions,
    actionState,
    actionRuntime,
    simplifyPlan,
    sheetDocument: dimensionDocument ?? undefined,
    // The special tools: Remove spikes applies at once, the others open the bar.
    toolMenuEntries: (disabledReason) =>
      simplifyToolMenuEntries(api.openSimplifyTool, disabledReason),
  })
  return {
    barCategory,
    setBarCategory,
    countItemsDrilled,
    selectionBarContext,
    textBarMessage,
    textBarInput,
    selectionBar,
    selectionTreeRows,
    selectionKinds,
    selectionDeletion,
    deleteSelection,
    selectionTakeoffIds,
    selectionBarDrag,
    emitSelectionBarField: api.emitSelectionBarField,
    narrowSelection: api.narrowSelection,
    toggleSelection: api.toggleSelection,
    onlySelection: api.onlySelection,
    clearSelection: api.clearSelection,
    hoverSelectionRow: api.hoverSelectionRow,
    selectionBarArrange,
    selectionBarConvert,
    selectionBarCombine,
    selectionBarSimplify,
  }
}
