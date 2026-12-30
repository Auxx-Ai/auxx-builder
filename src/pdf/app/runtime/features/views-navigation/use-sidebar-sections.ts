/**
 * The sidebar's Takeoff, Categories and Zones sections' wiring (moved from `pdf-app.tsx`): their
 * kept handlers, the active tab's hidden set as each section reads it (`conditionsHidden`,
 * `categoryVisibility`, `zoneVisibility`) and its pick locks (`sectionLocksOf`, the three `*Locks`
 * memos folded in `PA-1`). Called where the root declared `zonesLayerOff`; the memos keep their
 * arrays, so the rows show a change exactly when they did.
 */
import { useMemo } from 'react'
import type { PdfBox } from '../../../../../integrations/pdf/page-geometry'
import { toast } from '../../../../../ui/components/sonner'
import { addFieldMutation } from '../../../../commands/field-list'
import { setZonesLayerVisibleMutation } from '../../../../commands/layers'
import type { PdfRunCommand } from '../../../../inspector/run-command'
import type { PdfSelectionStore } from '../../../../interaction/selection'
import type { PdfDocument } from '../../../../model/document'
import { ZONES_LAYER_ID } from '../../../../model/zone'
import type { PdfSidebarSections } from '../../../../panel/sidebar-sections'
import type { PinnedNoteRequest } from '../../../../project/add-note-dialog'
import type { SheetStore } from '../../../../store/types'
import type { CategoryFilters } from '../../../../takeoff/category-filters'
import type { CategoryHideIsolateRequest } from '../../../../takeoff/category-hide-isolate'
import type { ConditionPlace } from '../../../../takeoff/condition-places'
import type { TakeoffFilters, TakeoffPageScope } from '../../../../takeoff/conditions-filters'
import { fieldNameKey, projectFieldsOf } from '../../../../takeoff/field-list'
import { zoneEyeClick, zoneEyeMode } from '../../../../takeoff/zone-eyes'
import type { ZonePanelZone } from '../../../../takeoff/zone-panel'
import type { ApplyTemplateRequest } from '../../../../template/apply-dialog'
import {
  categoryMode,
  conditionMode,
  type EyeState,
  type HideIsolateState,
  hiddenConditions,
  hideConditions,
  setCategoriesEye,
  showAllConditions,
  showConditions,
} from '../../../../view/hide-isolate'
import { NO_PICK_LOCKS, type PickLocks } from '../../../../view/pick-locks'
import type { PdfPresentation } from '../../../../workspace/contracts'
import { refuseOr } from '../../../app-helpers'
import type { DialogRequestSetter } from '../../../dialog-requests'
import { useLatestHandlers } from '../../../pdf-app-support/hooks'
import { sectionLocksOf } from './views-navigation'

export interface SidebarSectionsInput {
  activeDocument: PdfDocument | null
  runCommand: PdfRunCommand
  updateTakeoffTab: (patch: Partial<TakeoffFilters>) => void
  activateCondition: (typeId: string | null) => void
  selection: PdfSelectionStore | null
  locateConditionPage: (place: ConditionPlace, box?: PdfBox) => void
  flashObjects: (pageId: string, boxes: readonly PdfBox[]) => void
  endConditionLocate: () => void
  setApplyTemplate: DialogRequestSetter<ApplyTemplateRequest | null>
  noteProjectId: string | null
  setPinnedNote: DialogRequestSetter<PinnedNoteRequest | null>
  sidebarSections: PdfSidebarSections
  activePresentation: PdfPresentation | null
  updateHideIsolate: (
    presentationId: string,
    update: (state: HideIsolateState) => HideIsolateState,
  ) => void
  updatePickLocks: (presentationId: string, update: (locks: PickLocks) => PickLocks) => void
  updateCategoryTab: (patch: Partial<CategoryFilters>) => void
  colorActiveTabBy: (setId: string | null) => void
  patternActiveTabBy: (setId: string | null) => void
  setStickyValue: (setId: string, name: string | null) => void
  openCategoriesAt: (
    setId: string,
    onValueChanged?: ((setId: string, from: string, to: string | null) => void) | undefined,
  ) => void
  hideIsolateCategory: (request: CategoryHideIsolateRequest) => void
  goToZoneById: (zoneId: string) => void
  selectZonesOf: (zones: readonly ZonePanelZone[]) => void
  showOnlySheetsOf: (value: { name: string; zones: readonly ZonePanelZone[] }) => void
  updateZoneScope: (scope: TakeoffPageScope) => void
  isolateZoneById: (zoneId: string) => void
  drawZoneFrom: (value: { fieldId: string; name: string; pageId: string | null } | null) => unknown
  activeStore: SheetStore | null
  editRefusal: string | null
  activeHideIsolate: HideIsolateState
  pickLocksOf: (presentationId: string) => PickLocks
}

export function usePdfSidebarSections(input: SidebarSectionsInput) {
  const {
    activeDocument,
    runCommand,
    updateTakeoffTab,
    activateCondition,
    selection,
    locateConditionPage,
    flashObjects,
    endConditionLocate,
    setApplyTemplate,
    noteProjectId,
    setPinnedNote,
    sidebarSections,
    activePresentation,
    updateHideIsolate,
    updatePickLocks,
    updateCategoryTab,
    colorActiveTabBy,
    patternActiveTabBy,
    setStickyValue,
    openCategoriesAt,
    hideIsolateCategory,
    goToZoneById,
    selectZonesOf,
    showOnlySheetsOf,
    updateZoneScope,
    isolateZoneById,
    drawZoneFrom,
    activeStore,
    editRefusal,
    activeHideIsolate,
    pickLocksOf,
  } = input
  // The sidebar's Takeoff and Categories, each under `memo`: their handlers kept. What reads the
  // tab's hidden set and locks is new with them, so the rows show a change.
  // Absent is not off: without the layer no eye reads hidden.
  const zonesLayerOff = !!activeDocument?.layers.some(
    (layer) => layer.id === ZONES_LAYER_ID && !layer.visible,
  )
  const sectionHandlers = useLatestHandlers({
    run: runCommand,
    onFiltersChange: updateTakeoffTab,
    onActivate: activateCondition,
    onSelectMarkups: (ids: readonly string[]) => selection?.select(ids),
    onLocatePage: locateConditionPage,
    onFlashObjects: flashObjects,
    onLocateEnd: endConditionLocate,
    onApplyTemplate: (templateId: string) =>
      setApplyTemplate({ templateId, sections: ['conditions'] }),
    onConditionsMessage: (message: string | null) => message && toast.error(message),
    onAddNote: (typeId: string, name: string) =>
      noteProjectId &&
      setPinnedNote({
        setId: noteProjectId,
        pin: { conditionId: typeId },
        what: `the condition “${name}”`,
      }),
    onToggleTakeoff: () =>
      sidebarSections.setOpen('takeoff', !sidebarSections.isOpenNow('takeoff')),
    updateHidden: (update: (state: HideIsolateState) => HideIsolateState) =>
      activePresentation && updateHideIsolate(activePresentation.id, update),
    updateLocks: (update: (locks: PickLocks) => PickLocks) =>
      activePresentation && updatePickLocks(activePresentation.id, update),
    onCategoryFiltersChange: updateCategoryTab,
    onColorBy: colorActiveTabBy,
    onPatternBy: patternActiveTabBy,
    onSticky: setStickyValue,
    onManageCategories: (setId: string) => openCategoriesAt(setId),
    onNewCategorySet: () => {
      // New field (was New category set): a choice field "Category N", the Fields dialog on it.
      const taken = new Set(
        (activeDocument ? projectFieldsOf(activeDocument) : []).map((field) =>
          fieldNameKey(field.name),
        ),
      )
      let n = 1
      while (taken.has(fieldNameKey(`Category ${n}`))) n++
      let added: string | null = null
      const refusal = runCommand(
        addFieldMutation(
          { name: `Category ${n}`, kind: 'choice', choices: [], splitRows: true },
          { onAdded: (id) => (added = id) },
        ),
      )
      refuseOr(refusal, () => {
        if (added) openCategoriesAt(added)
      })
    },
    onCategoriesMessage: (message: string | null) => message && toast.message(message),
    onHideIsolateCategory: hideIsolateCategory,
    onGoToZone: goToZoneById,
    onSelectZones: selectZonesOf,
    onShowOnlySheets: showOnlySheetsOf,
    onZoneScopeChange: updateZoneScope,
    onIsolateZone: isolateZoneById,
    onDrawZone: drawZoneFrom,
    // An eye of the Zones section (ZS3, ZS10): session only, but for the layer it may turn on.
    onZoneEye: (zoneIds: readonly string[], eye: EyeState) => {
      if (!activePresentation || !activeStore) return
      const click = {
        layerOff: zonesLayerOff,
        zoneIds,
        eye,
        everyZoneId: activeStore.query.zones().map((zone) => zone.id),
      }
      if (zonesLayerOff) {
        // Nothing is hidden when the layer cannot come on: an issued set, a setup change running.
        const refusal = editRefusal ?? runCommand(setZonesLayerVisibleMutation(true))
        if (refusal) {
          toast.error(refusal)
          return
        }
      }
      updateHideIsolate(activePresentation.id, (state) => zoneEyeClick(state, click).state)
    },
  })
  const conditionsHidden = useMemo(
    () => ({
      modeOf: (id: string) => conditionMode(activeHideIsolate, id),
      count: hiddenConditions(activeHideIsolate).length,
      hide: (ids: readonly string[]) =>
        sectionHandlers.updateHidden((state) => hideConditions(state, ids)),
      dim: (ids: readonly string[]) =>
        sectionHandlers.updateHidden((state) =>
          hideConditions(showConditions(state, ids), ids, 'dim'),
        ),
      show: (ids: readonly string[]) =>
        sectionHandlers.updateHidden((state) => showConditions(state, ids)),
      showAll: () => sectionHandlers.updateHidden(showAllConditions),
    }),
    [activeHideIsolate, sectionHandlers],
  )
  const categoryVisibility = useMemo(
    () => ({
      modeOf: (setId: string, value: string | null) =>
        categoryMode(activeHideIsolate, setId, value),
      setEye: (setId: string, values: readonly (string | null)[], eye: EyeState) =>
        sectionHandlers.updateHidden((state) => setCategoriesEye(state, setId, values, eye)),
    }),
    [activeHideIsolate, sectionHandlers],
  )
  const zoneVisibility = useMemo(
    () => ({
      modeOf: (id: string) => zoneEyeMode(activeHideIsolate, zonesLayerOff, id),
      setEye: (ids: readonly string[], eye: EyeState) => sectionHandlers.onZoneEye(ids, eye),
    }),
    [activeHideIsolate, zonesLayerOff, sectionHandlers],
  )
  const activePickLocks = activePresentation ? pickLocksOf(activePresentation.id) : NO_PICK_LOCKS
  // The sidebar sections' locks on the active tab: conditions, zones and category values.
  const { conditionLocks, zoneLocks, categoryLocks } = useMemo(
    () => sectionLocksOf(activePickLocks, sectionHandlers.updateLocks),
    [activePickLocks, sectionHandlers],
  )

  return {
    sectionHandlers,
    conditionsHidden,
    categoryVisibility,
    zoneVisibility,
    conditionLocks,
    zoneLocks,
    categoryLocks,
  }
}
