/**
 * Takeoff tabs and focus: the active tab's takeoff, category and zone filters with their updaters,
 * and activating a condition. The records are the root's per-tab state (PA-6a's), read by their
 * names; nothing here holds state.
 *
 * Plain TypeScript, no React.
 */
import { defaultMarkupStyle } from '../../../../model/markup'
import { isTakeoffKind } from '../../../../model/takeoff'
import { NO_TAKEOFF_FILTERS, type TakeoffFilters } from '../../../../takeoff'
import { type CategoryFilters, NO_CATEGORY_FILTERS } from '../../../../takeoff/category-filters'
import type { TakeoffPageScope } from '../../../../takeoff/conditions-filters'
import { appMarkupStyleDefaults } from '../../../../tools/common'
import { createSimilarRun } from '../../../measure-wiring'
import { tabRecordOf, withTabPatch } from './index-takeoff-model'
import type { PdfDocument, StartTool } from './root-types'

type Records<T> = Readonly<Record<string, T>>
type SetRecords<T> = (update: (tabs: Records<T>) => Records<T>) => void

export interface TakeoffTabsInput {
  activePresentationId: string | null
  takeoffTabs: Records<TakeoffFilters>
  setTakeoffTabs: SetRecords<TakeoffFilters>
  categoryTabs: Records<CategoryFilters>
  setCategoryTabs: SetRecords<CategoryFilters>
  zoneScopeTabs: Records<TakeoffPageScope>
  setZoneScopeTabs: SetRecords<TakeoffPageScope>
  activeConditionId: string | null
  activeDocument: PdfDocument | null
  endTool: () => void
  startTool: StartTool
}

/** Starts the tool of a condition's kind with its type, kept running after each object. */
export function startConditionTool(
  document: Pick<PdfDocument, 'records'> | null,
  typeId: string,
  startTool: StartTool,
): void {
  const type = document?.records.measurementTypes.find((t) => t.id === typeId)
  if (!type || !isTakeoffKind(type.kind)) return
  const run = createSimilarRun(
    { kind: type.kind, typeId, style: defaultMarkupStyle(type.kind) },
    appMarkupStyleDefaults,
  )
  if (run?.tool) startTool(run.toolId, { tool: run.tool, conditionId: typeId })
}

/** The active tab's filters and their updaters, and `activateCondition`, for one render. */
export function takeoffTabsOf(input: TakeoffTabsInput) {
  const { activePresentationId, activeConditionId, activeDocument } = input
  const takeoffTab = tabRecordOf(input.takeoffTabs, activePresentationId, NO_TAKEOFF_FILTERS)
  const updateTakeoffTab = (patch: Partial<TakeoffFilters>) => {
    if (!activePresentationId) return
    input.setTakeoffTabs((tabs) => withTabPatch(tabs, activePresentationId, takeoffTab, patch))
  }
  const categoryTab = tabRecordOf(input.categoryTabs, activePresentationId, NO_CATEGORY_FILTERS)
  const zoneScope = tabRecordOf<TakeoffPageScope>(input.zoneScopeTabs, activePresentationId, 'all')
  const updateZoneScope = (scope: TakeoffPageScope) => {
    if (!activePresentationId) return
    input.setZoneScopeTabs((tabs) => ({ ...tabs, [activePresentationId]: scope }))
  }
  const updateCategoryTab = (patch: Partial<CategoryFilters>) => {
    if (!activePresentationId) return
    input.setCategoryTabs((tabs) => withTabPatch(tabs, activePresentationId, categoryTab, patch))
  }
  /**
   * Makes a condition active: the tool of its kind with its type, kept running after each object
   * (Linear draws Linear objects, A14). `null`, or the active one, ends it.
   */
  const activateCondition = (typeId: string | null) => {
    if (!typeId || typeId === activeConditionId) {
      if (activeConditionId) input.endTool()
      return
    }
    startConditionTool(activeDocument, typeId, input.startTool)
  }
  return {
    takeoffTab,
    updateTakeoffTab,
    categoryTab,
    zoneScope,
    updateZoneScope,
    updateCategoryTab,
    activateCondition,
  }
}
