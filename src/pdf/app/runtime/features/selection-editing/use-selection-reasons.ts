/**
 * Selection reasons' React side: the selected markups, the dimension string's and Simplify's memos,
 * the special tool's short bar and the wave 0 `selectionReasons` derivation, in the order the root
 * had them.
 */
import { useMemo } from 'react'
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import { dimensionStringReasons } from '../../../../commands/dimension-strings'
import { pdfSimplifyPlan } from '../../../../edit/simplify'
import { usePdfSimplifyTool } from '../../../../edit/simplify-tool'
import type { PdfModifyStore } from '../../../../edit/modify-store'
import type { PdfContextNode } from '../../../../edit/node-menu'
import type { PdfPageContext } from '../../../../interaction/page-context-pick'
import type { SeamFrame } from '../../../../takeoff/seam-cut'
import type { PdfDocument } from '../../../../model/document'
import { selectionReasons } from '../../../derive/selection-reasons'
import type { PdfAppRuntime } from '../../core'
import { type SelectionReasonsDeps, selectionReasonsFeature } from './selection-reasons'

/** What the root passes (all declared above the hook). */
export interface SelectionReasonsInput extends SelectionReasonsDeps {
  activeDocument: PdfDocument | null
  activePresentation: { readonly pageId?: string | null } | null
  /** Read during render, as the root read it. */
  stitchSeam: { readonly current: { tabId: string; frame: SeamFrame } | null }
  contextLeader: PdfPageContext['leader'] | null
  contextNode: PdfContextNode | null
  modifyStore: Pick<PdfModifyStore, 'remembered'> | null
}

export function useSelectionReasons(runtime: PdfAppRuntime, input: SelectionReasonsInput) {
  const { selectedMarkupList } = useRuntimeFeature(runtime, selectionReasonsFeature, input)
  const {
    activeId,
    activeView,
    selected,
    activeDocument,
    activePresentation,
    stitchSeam,
    contextLeader,
    contextNode,
    modifyStore,
  } = input
  const selectedMarkups = selectedMarkupList()
  // The commands of a Linear dimension's string.
  const dimensionDocument = activeId ? activeView() : undefined
  const dimensionReasons = useMemo(
    () => (dimensionDocument ? dimensionStringReasons(dimensionDocument, selected.ids) : undefined),
    [dimensionDocument, selected.ids],
  )
  // Simplify: the safe cleanup of the selection, which the bar counts and previews and the click,
  // the menus and `SN` apply.
  const simplifyPlan = useMemo(
    () => (dimensionDocument ? pdfSimplifyPlan(dimensionDocument, selected.ids) : null),
    [dimensionDocument, selected.ids],
  )
  // A special tool's short bar, on the selection or the sketch session.
  const simplifyToolOpen = usePdfSimplifyTool()
  const reasons = selectionReasons({
    selectedMarkups,
    selectedIds: selected.ids,
    activeDocument,
    sheetDocument: dimensionDocument ?? undefined,
    shownPageId: activePresentation?.pageId,
    simplifyPlan,
    stitchFrame: stitchSeam.current?.tabId === activeId ? stitchSeam.current.frame : null,
    contextLeader,
    contextNode,
    modifyStore,
  })
  return {
    selectedMarkupList,
    selectedMarkups,
    dimensionDocument,
    dimensionReasons,
    simplifyPlan,
    simplifyToolOpen,
    ...reasons,
  }
}
